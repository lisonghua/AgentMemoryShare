/**
 * Lock Manager: file/directory/memory protection between agents.
 *
 * Locks live at `.agentmemory/locks/<lock-id>.lock.json`, acquired with an
 * atomic `wx` create and written atomically (tmp + rename). Ownership is
 * recorded in the lock; heartbeats and releases verify the owner so that one
 * agent never deletes another agent's lock.
 */
import { mkdirSync, readFileSync, readdirSync, existsSync, rmSync, openSync, fsyncSync, closeSync, writeSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { atomicWriteFile, acquireStoreLock } from '../file-utils.js';
import {
  LOCK_SCOPES,
  DEFAULT_LOCK_TTL_MS,
  MAX_LOCK_TARGET_CHARS,
  MAX_LOCK_REASON_CHARS,
  MAX_LOCK_METADATA_BYTES,
  isLockExpired,
  lockConflictsWith,
  type AcquireLockInput,
  type LockRecord,
  type LockScope,
} from './types.js';
import type { AgentmemoryPaths } from '../agentmemory/paths.js';

function isValidLockId(id: string): boolean {
  return /^lock-[a-z0-9]{8}-[a-z0-9]{12}$/.test(id);
}

export class LockManager {
  constructor(readonly paths: AgentmemoryPaths) {}

  private lockFile(id: string): string {
    if (!isValidLockId(id)) throw new Error(`Invalid lock id "${id}"`);
    return join(this.paths.locksDir, `${id}.lock.json`);
  }

  private newId(): string {
    const ts = Date.now().toString(36).padStart(8, '0');
    const rand = randomBytes(6).toString('hex').slice(0, 12);
    return `lock-${ts}-${rand}`;
  }

  private readLocked(id: string): LockRecord {
    const file = this.lockFile(id);
    if (!existsSync(file)) throw new Error(`No lock found with id "${id}"`);
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as LockRecord;
    } catch (err) {
      throw new Error(`Failed to read lock "${id}": ${(err as Error).message}`);
    }
  }

  private ensureDirs(): void {
    for (const d of [this.paths.tasksDir, this.paths.handoffsDir, this.paths.historyDir, this.paths.locksDir]) {
      mkdirSync(d, { recursive: true });
    }
  }

  private withLock<T>(fn: () => T): T {
    this.ensureDirs();
    const storeLock = acquireStoreLock(this.paths.lockPath);
    try {
      return fn();
    } finally {
      storeLock.release();
    }
  }

  /** All locks on disk (including stale ones), sorted by acquisition time. */
  listAll(): LockRecord[] {
    const out: LockRecord[] = [];
    let entries: string[];
    try {
      entries = readdirSync(this.paths.locksDir).filter((f) => f.endsWith('.lock.json'));
    } catch {
      return [];
    }
    for (const f of entries) {
      try {
        out.push(JSON.parse(readFileSync(join(this.paths.locksDir, f), 'utf8')) as LockRecord);
      } catch { /* skip unreadable */ }
    }
    out.sort((a, b) => a.acquiredAt.localeCompare(b.acquiredAt));
    return out;
  }

  /** Active (non-expired) locks only. */
  list(opts: { scope?: LockScope; owner?: string } = {}): LockRecord[] {
    return this.withLock(() =>
      this.listAll().filter(
        (l) =>
          !isLockExpired(l) &&
          (!opts.scope || l.scope === opts.scope) &&
          (!opts.owner || l.owner === opts.owner),
      ),
    );
  }

  /**
   * Two file/directory targets conflict when they are the same target under
   * lockConflictsWith (separator/case normalization) or — on any platform —
   * when both resolve to the same existing filesystem entry (dev+ino),
   * e.g. a case-variant spelling on a case-insensitive filesystem.
   * Call with the store lock held.
   */
  private conflictsLocked(scope: LockScope, target: string): LockRecord[] {
    return this.listAll().filter((l) => {
      if (isLockExpired(l) || l.scope !== scope) return false;
      if (lockConflictsWith(l, scope, target)) return true;
      if (scope === 'memory') return false;
      const projectRoot = dirname(this.paths.root);
      const resolveTarget = (t: string) => (isAbsolute(t) ? t : join(projectRoot, t));
      try {
        const a = statSync(resolveTarget(l.target));
        const b = statSync(resolveTarget(target));
        return a.dev === b.dev && a.ino !== 0 && a.ino === b.ino;
      } catch {
        return false;
      }
    });
  }

  /**
   * Acquire a lock. Locks are exclusive: inside the cross-process store lock
   * (which serializes check-and-create across agents/processes) an active
   * conflicting lock rejects the acquire. Uses a unique id (random), so the
   * lock file itself can never collide; creation is atomic via 'wx'.
   */
  acquire(input: AcquireLockInput): LockRecord {
    const scope = input.scope;
    if (!LOCK_SCOPES.includes(scope)) throw new Error(`scope must be one of ${LOCK_SCOPES.join(', ')}`);
    const target = input.target?.trim();
    if (!target) throw new Error('target is required');
    if (target.length > MAX_LOCK_TARGET_CHARS) throw new Error(`target exceeds ${MAX_LOCK_TARGET_CHARS} characters`);
    const owner = input.owner?.trim();
    if (!owner) throw new Error('owner is required');
    if (input.reason !== undefined && typeof input.reason !== 'string') throw new Error('reason must be a string');
    if (typeof input.reason === 'string' && input.reason.length > MAX_LOCK_REASON_CHARS) {
      throw new Error(`reason exceeds ${MAX_LOCK_REASON_CHARS} characters`);
    }
    const ttlMs = input.ttlMs ?? DEFAULT_LOCK_TTL_MS;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('ttlMs must be a positive number');
    if (input.metadata !== undefined && (typeof input.metadata !== 'object' || Array.isArray(input.metadata))) {
      throw new Error('metadata must be an object');
    }
    if (input.metadata !== undefined && JSON.stringify(input.metadata).length > MAX_LOCK_METADATA_BYTES) {
      throw new Error(`metadata exceeds ${MAX_LOCK_METADATA_BYTES} bytes`);
    }
    return this.withLock(() => {
      const conflicts = this.conflictsLocked(scope, target);
      if (conflicts.length > 0) {
        const held = conflicts[0];
        throw new Error(
          `Lock conflict: ${scope} target "${target}" is already locked by ${held.owner} ` +
            `(lock ${held.id}, since ${held.acquiredAt})`,
        );
      }
      const now = new Date().toISOString();
      const record: LockRecord = {
        id: this.newId(),
        scope,
        target,
        owner,
        acquiredAt: now,
        heartbeatAt: now,
        ttlMs,
        reason: input.reason?.trim() || undefined,
        metadata: input.metadata,
      };
      // Atomic creation: wx fails if someone else created the same file.
      const file = this.lockFile(record.id);
      const content = JSON.stringify(record, null, 2) + '\n';
      const fd = openSync(file, 'wx');
      try {
        const buf = Buffer.from(content, 'utf8');
        writeSync(fd, buf, 0, buf.length, 0);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      return record;
    });
  }

  /** Renew the heartbeat. Ownership is verified — no one refreshes another agent's lock. */
  heartbeat(id: string, owner: string): LockRecord {
    return this.withLock(() => {
      const record = this.readLocked(id);
      if (record.owner !== owner) {
        throw new Error(`Lock "${id}" is held by ${record.owner}, not ${owner}`);
      }
      if (isLockExpired(record)) {
        throw new Error(`Lock "${id}" is already expired — release it and re-acquire`);
      }
      record.heartbeatAt = new Date().toISOString();
      atomicWriteFile(this.lockFile(id), JSON.stringify(record, null, 2) + '\n');
      return record;
    });
  }

  /** Release a lock (verifying ownership). */
  release(id: string, owner: string): boolean {
    return this.withLock(() => {
      const file = this.lockFile(id);
      if (!existsSync(file)) throw new Error(`No lock found with id "${id}"`);
      const record = this.readLocked(id);
      if (record.owner !== owner) {
        throw new Error(`Lock "${id}" is held by ${record.owner}, not ${owner}`);
      }
      rmSync(file);
      return true;
    });
  }

  /** Delete stale locks (heartbeatAt + ttlMs < now). Returns the deleted ids. */
  sweep(): string[] {
    return this.withLock(() => {
      const deleted: string[] = [];
      for (const lock of this.listAll()) {
        if (isLockExpired(lock)) {
          const file = this.lockFile(lock.id);
          try {
            rmSync(file);
            deleted.push(lock.id);
          } catch { /* ignore */ }
        }
      }
      return deleted;
    });
  }

  /** Active locks conflicting with (scope, target). Empty array = free. */
  conflictCheck(scope: LockScope, target: string): LockRecord[] {
    if (!LOCK_SCOPES.includes(scope)) throw new Error(`scope must be one of ${LOCK_SCOPES.join(', ')}`);
    const t = target?.trim();
    if (!t) throw new Error('target is required');
    return this.withLock(() => this.conflictsLocked(scope, t));
  }
}
