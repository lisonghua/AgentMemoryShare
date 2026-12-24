import { existsSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { MEMORIES_SUBDIR, STORE_DIR_NAME } from './types.js';

/**
 * A memory's id IS its location: the path under `.memory/memories/` with the
 * `.md` extension dropped and separators normalized to `/`.
 *
 * @param storeRelFile path relative to the store root, e.g. `memories/foo/bar.md`
 */
export function fileToId(storeRelFile: string): string {
  let p = storeRelFile.replace(/\\/g, '/');
  const prefix = `${MEMORIES_SUBDIR}/`;
  if (p.startsWith(prefix)) p = p.slice(prefix.length);
  return p.replace(/\.md$/i, '');
}

/**
 * Best-effort human title for a file that lacks a frontmatter `title`:
 * use the first markdown H1 heading, else a prettified filename.
 */
export function deriveTitle(content: string, file: string): string {
  const heading = content.match(/^\s*#\s+(.+?)\s*$/m);
  if (heading) return heading[1].trim();
  const name = basename(file).replace(/\.md$/i, '');
  const pretty = name
    .replace(/-[a-z0-9]{6,}$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  if (!pretty) return 'Untitled';
  return pretty.charAt(0).toUpperCase() + pretty.slice(1);
}

/** Reserved Windows base names (case-insensitive, extension stripped). */
const WINDOWS_RESERVED = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
]);

/**
 * Turn a title into a filesystem-friendly slug.
 *
 * - ASCII letters/digits are kept (lower-cased, diacritics stripped).
 * - CJK / non-ASCII letters are kept as-is (filesystem-safe on Windows,
 *   Linux and macOS) — this is what makes Chinese titles usable.
 * - Everything else becomes '-'. Runs collapse, edges are trimmed.
 * - Reserved Windows base names are prefixed so the file can be written.
 * - Result is capped at 60 characters; empty input falls back to 'untitled'.
 */
export function slugify(input: string): string {
  const s = input.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const out: string[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (/[a-z0-9]/.test(ch) || cp > 0x7f) {
      out.push(ch);
    } else {
      out.push('-');
    }
  }
  let slug = out
    .join('')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  if (!slug) slug = 'untitled';
  if (WINDOWS_RESERVED.has(slug.toLowerCase())) slug = `memory-${slug}`;
  return slug;
}

/** Normalize tags: trim, lower-case, drop empties, de-duplicate, keep order. */
export function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = String(raw).trim().toLowerCase().replace(/^#/, '');
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolve the store directory (the `.memory` folder).
 *
 * Precedence:
 *  1. An explicit path (CLI flag / function arg).
 *  2. The `MEMORY_MCP_ROOT` environment variable.
 *  3. The nearest existing `.memory` directory walking up from `cwd`.
 *  4. `<cwd>/.memory` (created on first write).
 */
export function resolveStoreDir(explicit?: string, cwd = process.cwd()): string {
  if (explicit) {
    // Allow pointing either at the store dir itself or its parent.
    const abs = resolve(cwd, explicit);
    if (abs.endsWith(STORE_DIR_NAME)) return abs;
    const nested = join(abs, STORE_DIR_NAME);
    if (isDir(nested)) return nested;
    return abs;
  }

  const env = process.env.MEMORY_MCP_ROOT;
  if (env) {
    const abs = resolve(cwd, env);
    return abs.endsWith(STORE_DIR_NAME) ? abs : join(abs, STORE_DIR_NAME);
  }

  let dir = resolve(cwd);
  for (;;) {
    const candidate = join(dir, STORE_DIR_NAME);
    if (isDir(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return join(resolve(cwd), STORE_DIR_NAME);
}

/**
 * CJK / kana / hangul-ish ranges used for whole-word detection and tokenization.
 * (CJK ideographs are surrogate pairs, so we use a broad private-use range.)
 */
export const CJK_RE = /[\u3040-\u309f\u30a0-\u30ff\u2e80-\u9fff\u3400-\u4dbf\uf900-\ufaff\u{20000}-\u{2ffff}]/gu;

const ASCII_WORD_RE = /[a-z0-9]{2,}/g;
const CJK_RUN_RE = new RegExp('[\u2e80-\u9fff\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\uf900-\ufaff\u{20000}-\u{2ffff}]+', 'gu');

/**
 * Tokenize text into lower-case word tokens for the search index.
 *
 * - ASCII words: `[a-z0-9]+` (length >= 2).
 * - CJK runs: the whole run plus every 2-gram (length 2, e.g. "架构"). Single
 *   CJK characters are emitted as-is.
 *
 * Used both for query tokenization (search input) and memory content.
 */
export function tokenize(text: string): string[] {
  const t = text.toLowerCase();
  const out = new Set<string>();
  for (const match of t.matchAll(CJK_RUN_RE)) {
    const run = match[0];
    out.add(run);
    for (let k = 0; k + 1 < run.length; k++) out.add(run.slice(k, k + 2));
  }
  for (const match of t.matchAll(ASCII_WORD_RE)) {
    const word = match[0];
    if (word.length > 1) out.add(word);
  }
  return [...out];
}

/** True if `text` contains `token` as a whole word (not embedded in longer word). */
const WORD_CHAR_RE = /[a-z0-9\u3040-\u309f\u30a0-\u30ff\u2e80-\u9fff\u3400-\u4dbf\uf900-\ufaff\u{20000}-\u{2ffff}]/iu;

/** True if `text` contains `token` as a whole word (not embedded in longer word). */
export function containsWholeToken(text: string, token: string): boolean {
  if (!token) return false;
  const re = new RegExp(escapeRegExp(token), 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = m.index > 0 ? text[m.index - 1] : '';
    const after = text[m.index + m[0].length] ?? '';
    if (!(before && WORD_CHAR_RE.test(before)) && !(after && WORD_CHAR_RE.test(after))) {
      return true;
    }
  }
  return false;
}

/** Count whole-token occurrences of `token` in `text`, capped at `cap`. */
export function countWholeToken(text: string, token: string, cap = 3): number {
  if (!token) return 0;
  const re = new RegExp(escapeRegExp(token), 'gi');
  let hits = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const before = m.index > 0 ? text[m.index - 1] : '';
    const after = text[m.index + m[0].length] ?? '';
    if (!(before && WORD_CHAR_RE.test(before)) && !(after && WORD_CHAR_RE.test(after))) {
      if (++hits >= cap) return hits;
    }
  }
  return hits;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function pathExists(p: string): boolean {
  return existsSync(p);
}
