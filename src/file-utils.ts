import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Write `content` to `path` atomically: write to a temp file in the same
 * directory, fsync, then rename over the target. A crash can never leave a
 * half-written target file — worst case is a stray temp file that the next
 * run cleans up.
 *
 * On Windows, rename over an existing file may fail (target or temp held by
 * another handle). The fallback then moves the target aside to a backup,
 * retries, and restores the original if the retry also fails — the target
 * is never deleted before a successful replacement rename, so a failed
 * update preserves the original bytes.
 */
export function atomicWriteFile(
  path: string,
  content: string,
  opts: { crashAt?: 'write' | 'fsync' | 'rename' } = {},
): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmp = join(
    dir,
    `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  let fd: number | undefined;
  try {
    fd = openSync(tmp, 'w');
    if (opts.crashAt === 'write') throw new Error('simulated crash at write');
    writeSync(fd, Buffer.from(content, 'utf8'), 0, Buffer.byteLength(content, 'utf8'), 0);
    if (opts.crashAt === 'fsync') throw new Error('simulated crash at fsync');
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    if (opts.crashAt === 'rename') throw new Error('simulated crash at rename');
    try {
      renameSync(tmp, path);
    } catch (firstErr) {
      // Windows fallback, data-preserving: move the target aside first.
      // If even that fails (e.g. the target itself is held open), the
      // original is untouched. If the retry fails (e.g. the *temp* file is
      // held open), restore the original from the backup before throwing.
      const backup = join(
        dir,
        `.${basename(path)}.${process.pid}.${randomBytes(6).toString('hex')}.bak`,
      );
      try {
        renameSync(path, backup);
      } catch {
        throw firstErr;
      }
      try {
        renameSync(tmp, path);
      } catch (secondErr) {
        try { renameSync(backup, path); } catch { /* nothing more we can do */ }
        throw secondErr;
      }
      try { rmSync(backup, { force: true }); } catch { /* ignore */ }
    }
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

export interface LockHandle {
  release(): void;
}

function sleepMs(ms: number): void {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { /* busy-spin: store API is synchronous */ }
}

function readPid(file: string): number | undefined {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return typeof parsed?.pid === 'number' ? parsed.pid : undefined;
  } catch {
    return undefined;
  }
}

function isPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err: any) {
    // EPERM means the process exists but belongs to another user.
    return !!err && err.code === 'EPERM';
  }
}

const STALE_TEMP_RE = /^\.(.+)\.(\d+)\.([0-9a-f]+)\.(tmp|bak)$/i;

/**
 * Recover/clean orphaned atomic-write files (`'.<name>.<pid>.<rand>.(tmp|bak)'`)
 * whose owning pid is dead, recursively under `rootDir` (symlinked dirs are
 * not followed). Files belonging to live pids — including our own in-flight
 * writes — and files that don't match the naming scheme are preserved.
 *
 * A `.tmp` from a dead pid is a disposable partial write and is deleted.
 * A `.bak` is different: it is the old target moved aside by the rename
 * fallback, so if its writer was killed mid-replacement it may be the
 * *only* surviving copy of the target. Therefore a dead-pid `.bak` whose
 * target is missing is **restored** (renamed back to the target path)
 * instead of deleted; only when the target exists (the replacement had
 * already landed before the kill) is the `.bak` redundant and removed.
 * If restoration fails, the backup is left in place — never destroy the
 * sole copy. Returns the number of files removed or restored.
 * Best-effort: never throws.
 */
export function cleanupStaleTempFiles(rootDir: string): number {
  let handled = 0;
  const visit = (dir: string, depth: number): void => {
    if (depth > 32) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const abs = join(dir, entry.name);
      try {
        if (entry.isDirectory()) {
          visit(abs, depth + 1);
        } else if (entry.isFile()) {
          const m = entry.name.match(STALE_TEMP_RE);
          if (!m) continue;
          const pid = Number(m[2]);
          if (!Number.isSafeInteger(pid) || pid <= 0) continue;
          if (isPidAlive(pid)) continue;
          if (m[4].toLowerCase() === 'bak') {
            const target = join(dir, m[1]);
            if (!existsSync(target)) {
              try {
                renameSync(abs, target);
                handled++;
              } catch { /* keep the sole backup in place */ }
              continue;
            }
          }
          rmSync(abs, { force: true });
          handled++;
        }
      } catch { /* ignore broken entries */ }
    }
  };
  try { visit(rootDir, 0); } catch { /* ignore */ }
  return handled;
}

/**
 * Acquire an exclusive lock on the memory store: the lock file is created by
 * atomically hard-linking a fully-written temp file into place ('wx'
 * semantics via linkSync) — the lock is never observable as empty/corrupt.
 * Stale locks whose pid is dead are stolen. Holds until `release()` is called.
 *
 * This is the cross-process guard for the store's mutation path; it is NOT a
 * general-purpose lock (e.g. it does not protect reads).
 */
export function acquireStoreLock(
  lockPath: string,
  opts: { timeoutMs?: number; pollMs?: number } = {},
): LockHandle {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const pollMs = opts.pollMs ?? 25;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    // 1) Create the lock content atomically in a private temp file, then
    //    hard-link it into place. linkSync fails with EEXIST if the store is
    //    already locked, and the lock file is never observable as empty.
    const tmp = `${lockPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    let fd: number | undefined;
    let acquired = false;
    try {
      const lockContent = JSON.stringify({ pid: process.pid, created: new Date().toISOString() });
      fd = openSync(tmp, 'w');
      writeSync(fd, Buffer.from(lockContent, 'utf8'), 0, Buffer.byteLength(lockContent, 'utf8'), 0);
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
      try {
        linkSync(tmp, lockPath);
        acquired = true;
        try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      } catch (linkErr: any) {
        if (linkErr && linkErr.code === 'EEXIST') {
          // Another process holds the store; keep the tmp out of the way.
          try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
        } else {
          throw linkErr;
        }
      }
    } catch (err) {
      if (fd !== undefined) {
        try { closeSync(fd); } catch { /* ignore */ }
      }
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      throw err;
    }
    if (acquired) {
      // Now that we hold the exclusive store lock, no other writer is
      // active: recover/clean orphans left by killed writers (their pids
      // are dead) so the next write starts clean and a sole surviving
      // backup is restored to its target. Live writers' files are
      // preserved by the pid check. Best-effort.
      try { cleanupStaleTempFiles(dirname(lockPath)); } catch { /* ignore */ }
      return {
        release: () => {
          try { rmSync(lockPath); } catch { /* ignore */ }
        },
      };
    }

    // 2) Locked: poll, or steal a lock whose holder is gone.
    let pid: number | undefined;
    try {
      pid = readPid(lockPath);
    } catch { pid = undefined; }
    const pidAlive = pid !== undefined && isPidAlive(pid);
    if (!pidAlive) {
      // Dead or unreadable: steal it.
      try { rmSync(lockPath); } catch { /* ignore */ }
      continue;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out acquiring store lock ${lockPath} after ${timeoutMs}ms — another process holds it`,
      );
    }
    sleepMs(pollMs);
  }
}

