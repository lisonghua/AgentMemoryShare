#!/usr/bin/env python3
"""Render an animated MP4 from the capability poster + narration audio.

Animation (synced to the narration's detected sentence pauses):
- intro: floating particles + popping caption cards
- each capability: spotlight (others dimmed), pulsing coloured frame,
  numbered badge, popping caption card, progress dots
- outro: spotlight fades out, particles burst, final caption fades
  away to reveal the poster's own closing line
"""
import math
import random
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont
import imageio_ffmpeg

ROOT = Path(__file__).resolve().parent.parent
SRC_IMG = ROOT / "images" / "arena-capabilities.png"
SRC_AUDIO = ROOT / "audio" / "arena-self-introduction.mp3"
OUT = ROOT / "video" / "arena-capabilities.mp4"
OUT.parent.mkdir(parents=True, exist_ok=True)

W, H = 720, 1080
FPS = 30
DURATION = 32.03  # measured from the mp3 (mutagen)

TEAL = (13, 181, 164)
CORAL = (255, 111, 87)
BLUE = (59, 130, 246)
VIOLET = (139, 92, 246)
NAVY = (15, 42, 67)
SLATE = (71, 85, 105)

FONT_CANDIDATES = [
    "/tmp/google-fonts/ofl/notosanssc/NotoSansSC[wght].ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]
FONT_PATH = next((p for p in FONT_CANDIDATES if Path(p).exists()), None)
if not FONT_PATH:
    sys.exit("No usable font found")


def load_font(size, weight=400):
    f = ImageFont.truetype(FONT_PATH, int(size))
    try:
        f.set_variation_by_axes([weight])
    except Exception:
        pass
    return f


def fit_font(draw, text, max_w, start_size, weight=700):
    size = start_size
    while size > 12:
        f = load_font(size, weight)
        if draw.textlength(text, font=f) <= max_w:
            return f
        size -= 2
    return load_font(12, weight)


# x0, y0, x1, y1 fractions of the poster for the 4 capability boxes
BOXES = [
    (0.055, 0.262, 0.485, 0.538),  # programming
    (0.515, 0.262, 0.945, 0.538),  # image & voice
    (0.055, 0.552, 0.485, 0.815),  # research
    (0.515, 0.552, 0.945, 0.815),  # video & docs
]

# start, end, box index (None = full poster), badge, title, desc, accent, progress
SEGMENTS = [
    (0.00, 3.06, None, "AI", "你好，我是 Arena 智能助手", "一句话介绍我自己", TEAL, -1),
    (3.06, 7.47, None, "AI", "我能帮你做什么", "主要分四类能力", CORAL, -1),
    (7.47, 11.88, 0, "1", "编程开发", "写代码 · 修复问题 · 建网站", TEAL, 0),
    (11.88, 17.14, 1, "2", "图片与语音", "生成图片 · 生成专业旁白", CORAL, 1),
    (17.14, 22.32, 2, "3", "查资料", "搜索 · 总结 · 翻译", BLUE, 2),
    (22.32, 26.95, 3, "4", "视频与文档", "图文视频 · 报告 · 网页", VIOLET, 3),
    (26.95, 32.03, None, "开始", "把任务交给我，马上开始！", "你现在就可以开始一个任务", CORAL, 3),
]


def make_card(badge, title, desc, accent, progress):
    """Pre-render a caption card (2x supersampled, with soft shadow)."""
    S = 2
    cw, ch, pad = 640 * S, 136 * S, 30 * S
    img = Image.new("RGBA", (cw + 2 * pad, ch + 2 * pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # shadow
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.rounded_rectangle([pad + 4 * S, pad + 12 * S, pad + cw + 4 * S, pad + ch + 12 * S],
                         radius=34 * S, fill=(15, 42, 67, 70))
    sh = sh.filter(ImageFilter.GaussianBlur(10 * S))
    img.alpha_composite(sh)
    # card body
    d.rounded_rectangle([pad, pad, pad + cw, pad + ch], radius=34 * S,
                        fill=(255, 255, 255, 248), outline=accent + (255,), width=3 * S)
    # badge
    bcx, bcy, br = pad + 64 * S, pad + ch // 2, 37 * S
    d.ellipse([bcx - br, bcy - br, bcx + br, bcy + br], fill=accent + (255,))
    bf = fit_font(d, badge, 2 * br - 14 * S, 38 * S if len(badge) == 1 else 30 * S, 700)
    d.text((bcx, bcy), badge, font=bf, fill=(255, 255, 255, 255), anchor="mm")
    # title + description
    tx = pad + 122 * S
    max_w = cw - 122 * S - 20 * S
    tf = fit_font(d, title, max_w, 41 * S, 700)
    d.text((tx, pad + 26 * S), title, font=tf, fill=NAVY + (255,))
    df = fit_font(d, desc, max_w, 28 * S, 400)
    d.text((tx, pad + 80 * S), desc, font=df, fill=SLATE + (255,))
    # progress dots, bottom-right
    for i in range(4):
        cx = pad + cw - 30 * S - (3 - i) * 24 * S
        cy = pad + ch - 22 * S
        r = 7 * S
        col = accent if i <= progress else (203, 213, 225)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col + (255,))
    return img.resize((img.size[0] // S, img.size[1] // S), Image.LANCZOS)


CARDS = [make_card(s[3], s[4], s[5], s[6], s[7]) for s in SEGMENTS]
BADGE_FONTS = {str(i): load_font(26, 700) for i in range(1, 5)}

# deterministic floating particles
_rng = random.Random(42)
PARTICLES = []
for _ in range(28):
    PARTICLES.append((
        _rng.random(),            # x fraction
        _rng.random(),            # y fraction
        _rng.uniform(0.012, 0.035),  # rise speed (fraction/sec)
        _rng.uniform(3, 7),       # radius px
        _rng.choice([TEAL, CORAL, BLUE, (250, 195, 80)]),
        _rng.uniform(0, 6.28),    # phase
    ))


def ease_out_back(x):
    x = min(max(x, 0.0), 1.0)
    c1, c3 = 1.70158, 2.70158
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2


def ease_in_out(x):
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def main():
    base = Image.open(SRC_IMG).convert("RGB").resize((W, H), Image.LANCZOS)

    # dimmed version used for the spotlight effect
    dim = Image.new("RGBA", (W, H), (10, 25, 40, 110))
    dimmed = base.convert("RGBA")
    dimmed.alpha_composite(dim)
    dimmed = dimmed.convert("RGB")

    # one composition per segment (spotlight applied)
    comps = []
    for seg in SEGMENTS:
        box = seg[2]
        if box is None:
            comps.append(base.copy())
        else:
            c = dimmed.copy()
            x0, y0, x1, y1 = BOXES[box]
            px0, py0 = int((x0 - 0.006) * W), int((y0 - 0.006) * H)
            px1, py1 = int((x1 + 0.006) * W), int((y1 + 0.006) * H)
            c.paste(base.crop((px0, py0, px1, py1)), (px0, py0))
            comps.append(c)

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg, "-y", "-f", "rawvideo", "-vcodec", "rawvideo",
        "-pixel_format", "rgb24", "-video_size", f"{W}x{H}",
        "-framerate", str(FPS), "-i", "-",
        "-i", str(SRC_AUDIO),
        "-map", "0:v", "-map", "1:a",
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-preset", "medium", "-crf", "21",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart", "-shortest", str(OUT),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    n_frames = int(DURATION * FPS)
    for fi in range(n_frames):
        t = fi / FPS
        # current segment
        si = next(i for i, s in enumerate(SEGMENTS) if s[0] <= t < s[1] or
                  (i == len(SEGMENTS) - 1 and t >= s[0]))
        seg = SEGMENTS[si]
        local = t - seg[0]
        seg_len = seg[1] - seg[0]
        box, accent = seg[2], seg[6]

        # --- base composition, cross-fading at segment boundaries ---
        trans = 0.55
        if si > 0 and local < trans:
            a = ease_in_out(local / trans)
            frame = Image.blend(comps[si - 1], comps[si], a)
        else:
            frame = comps[si].copy()
        frame = frame.convert("RGBA")

        overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)

        # --- floating particles ---
        strong = box is None
        p_alpha = 210 if strong else 95
        for (px, py, speed, r, col, phase) in PARTICLES:
            yy = ((py - t * speed) % 1.04) - 0.02
            xx = px * W + 12 * math.sin(t * 0.9 + phase)
            od.ellipse([xx - r, yy * H - r, xx + r, yy * H + r], fill=col + (p_alpha,))

        # --- pulsing frame + badge on the active box ---
        if box is not None:
            x0, y0, x1, y1 = BOXES[box]
            px0, py0 = int(x0 * W) - 10, int(y0 * H) - 10
            px1, py1 = int(x1 * W) + 10, int(y1 * H) + 10
            pulse = math.sin(local * math.pi * 3)  # ~1.5 cycles/sec feel
            for gi, ga in ((3, 26), (2, 44), (1, 70)):
                e = gi * 5 + int(2 * pulse)
                od.rounded_rectangle([px0 - e, py0 - e, px1 + e, py1 + e],
                                     radius=26, outline=accent + (ga,), width=4)
            od.rounded_rectangle([px0, py0, px1, py1], radius=22,
                                 outline=accent + (255,), width=7)
            br = 21 + int(2 * pulse)
            bcx, bcy = px0, py0
            od.ellipse([bcx - br, bcy - br, bcx + br, bcy + br],
                       fill=accent + (255,), outline=(255, 255, 255, 255), width=3)
            od.text((bcx, bcy), str(box + 1), font=BADGE_FONTS[str(box + 1)],
                    fill=(255, 255, 255, 255), anchor="mm")

        frame.alpha_composite(overlay)

        # --- caption card (pop-in / pop-out) ---
        scale = ease_out_back(local / 0.45)
        alpha_f = 1.0
        remaining = seg_len - local
        if si == len(SEGMENTS) - 1 and remaining < 1.4:
            # outro: fade away to reveal the poster's closing line
            p = max(remaining / 1.4, 0.0)
            alpha_f = p
            scale *= 0.86 + 0.14 * p
        elif remaining < 0.32:
            p = max(remaining / 0.32, 0.0)
            alpha_f = p
            scale *= 0.92 + 0.08 * p
        if scale > 0.02 and alpha_f > 0.01:
            card = CARDS[si]
            nw, nh = max(int(card.size[0] * scale), 2), max(int(card.size[1] * scale), 2)
            cimg = card.resize((nw, nh), Image.LANCZOS)
            if alpha_f < 1.0:
                cimg.putalpha(cimg.split()[3].point(lambda v: int(v * alpha_f)))
            cx = (W - nw) // 2
            cy = int(H * 0.888) - nh // 2
            frame.alpha_composite(cimg, (cx, cy))

        # --- top progress bar ---
        od2 = ImageDraw.Draw(frame)
        od2.rectangle([0, 0, W, 10], fill=(15, 42, 67, 110))
        pw = int(W * min(t / DURATION, 1.0))
        if pw > 0:
            od2.rectangle([0, 0, pw, 10], fill=accent + (255,))
            od2.ellipse([pw - 9, -4, pw + 9, 14], fill=accent + (255,))

        proc.stdin.write(frame.convert("RGB").tobytes())
        if fi % 120 == 0:
            print(f"frame {fi}/{n_frames} t={t:.1f}s seg={si}", flush=True)

    proc.stdin.close()
    proc.wait()
    if proc.returncode != 0:
        sys.exit(f"ffmpeg failed rc={proc.returncode}")
    print("wrote", OUT)


if __name__ == "__main__":
    main()
