import {
  closeSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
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
 * On Windows, rename over an existing file may fail; in that case we remove
 * the target and rename again (non-atomic, but the write already happened).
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
    } catch (renameErr) {
      // Windows: rename over an existing file may fail. Remove target then retry.
      rmSync(path, { force: true });
      renameSync(tmp, path);
      void renameErr;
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
  try { process.kill(pid, 0); return true; } catch { return false; }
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

