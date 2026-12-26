/**
 * Lock record: a file/directory/memory protection between two agents.
 * Stored at `.agentmemory/locks/<lock-id>.lock.json` (JSON + atomic create).
 * A lock is binary: present = held, absent = free.
 */
export type LockScope = 'file' | 'directory' | 'memory';

export const LOCK_SCOPES: LockScope[] = ['file', 'directory', 'memory'];

export const DEFAULT_LOCK_TTL_MS = 300_000;

export interface LockRecord {
  id: string;
  scope: LockScope;
  /** File path, directory path, or memory id this lock protects. */
  target: string;
  /** Agent that holds the lock. */
  owner: string;
  acquiredAt: string;
  heartbeatAt: string;
  /** TTL in ms after heartbeatAt. Lock is stale when heartbeatAt + ttlMs < now. */
  ttlMs: number;
  reason?: string;
  metadata?: Record<string, unknown>;
}

export interface AcquireLockInput {
  scope: LockScope;
  target: string;
  owner: string;
  reason?: string;
  ttlMs?: number;
  metadata?: Record<string, unknown>;
}

export const MAX_LOCK_TARGET_CHARS = 1_000;
export const MAX_LOCK_REASON_CHARS = 500;
export const MAX_LOCK_METADATA_BYTES = 4_096;

export function isLockExpired(record: LockRecord, now = Date.now()): boolean {
  return Date.parse(record.heartbeatAt) + record.ttlMs < now;
}

/**
 * Normalize a file/directory lock target for comparison.
 * Separators are unified (`\` → `/`, duplicate slashes collapsed, leading
 * `./` and trailing `/` dropped) on every platform. Case folding is applied
 * only on Windows, where the filesystem is case-insensitive — on
 * case-sensitive filesystems `Src/A.ts` and `src/a.ts` are different files
 * and must stay independent. (LockManager additionally recognizes two
 * spellings that resolve to the same existing file, on any platform.)
 */
export function normalizeLockPathTarget(path: string): string {
  let norm = path
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '');
  while (norm.startsWith('./')) norm = norm.slice(2);
  if (!norm) norm = '.';
  if (process.platform === 'win32') norm = norm.toLowerCase();
  return norm;
}

/** A path is `contained` by a `directory` lock if it lies under it. */
export function pathMatchesDirectoryTarget(path: string, directoryTarget: string): boolean {
  const target = normalizeLockPathTarget(directoryTarget);
  const candidate = normalizeLockPathTarget(path);
  return candidate === target || candidate.startsWith(target + '/');
}

export function lockConflictsWith(lock: LockRecord, scope: LockScope, target: string): boolean {
  if (lock.scope !== scope) return false;
  if (scope === 'directory') return pathMatchesDirectoryTarget(target, lock.target);
  if (scope === 'file') return normalizeLockPathTarget(lock.target) === normalizeLockPathTarget(target);
  // Memory ids are identifiers, not paths: keep the exact comparison so
  // differently-cased ids stay independent.
  return lock.target === target;
}
