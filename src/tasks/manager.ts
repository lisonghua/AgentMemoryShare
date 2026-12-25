/**
 * Task Manager: create / claim / update / complete / fail / cancel / list / next.
 *
 * Tasks live in `<agentmemory>/tasks/<id>.json`, written atomically (tmp + rename).
 * All mutations are serialized through the agentmemory store lock (`<root>/.store.lock`)
 * so two agents operating on the same project never lose each other's writes.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { atomicWriteFile, acquireStoreLock } from '../file-utils.js';
import {
  TASK_TRANSITIONS,
  STALE_CLAIM_MS,
  MAX_TASK_TITLE_CHARS,
  MAX_TASK_DESCRIPTION_CHARS,
  MAX_TASK_FILES,
  MAX_TASK_HISTORY,
  type AgentId,
  type CreateTaskInput,
  type TaskHistoryEntry,
  type TaskRecord,
  type TaskStatus,
  type UpdateTaskInput,
} from './types.js';
import { TASK_STATUSES } from './types.js';
import type { AgentmemoryPaths } from '../agentmemory/paths.js';

function isValidTaskId(id: string): boolean {
  return /^task-[a-z0-9]{8}-[a-z0-9]{12}$/.test(id);
}

export class TaskManager {
  constructor(readonly paths: AgentmemoryPaths) {}

  private taskFile(id: string): string {
    if (!isValidTaskId(id)) throw new Error(`Invalid task id "${id}"`);
    return join(this.paths.tasksDir, `${id}.json`);
  }

  private newId(): string {
    const ts = Date.now().toString(36).padStart(8, '0');
    const rand = randomBytes(6).toString('hex').slice(0, 12);
    return `task-${ts}-${rand}`;
  }

  private readLocked(id: string): TaskRecord {
    const file = this.taskFile(id);
    if (!existsSync(file)) throw new Error(`No task found with id "${id}"`);
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as TaskRecord;
    } catch (err) {
      throw new Error(`Failed to read task "${id}": ${(err as Error).message}`);
    }
  }

  private writeLocked(task: TaskRecord): void {
    atomicWriteFile(this.taskFile(task.id), JSON.stringify(task, null, 2) + '\n');
  }

  /** All tasks, newest first. No lock — call with an existing lock held. */
  private listInternal(opts: { status?: TaskStatus; owner?: AgentId | null; limit?: number } = {}): TaskRecord[] {
    let out: TaskRecord[] = [];
    let entries: string[];
    try {
      entries = readdirSync(this.paths.tasksDir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
    for (const f of entries) {
      try {
        out.push(JSON.parse(readFileSync(join(this.paths.tasksDir, f), 'utf8')) as TaskRecord);
      } catch { /* skip unreadable */ }
    }
    if (opts.status) out = out.filter((t) => t.status === opts.status);
    if (opts.owner !== undefined) out = out.filter((t) => t.owner === opts.owner);
    out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (opts.limit && opts.limit > 0) out = out.slice(0, opts.limit);
    return out;
  }

  private ensureDirs(): void {
    for (const d of [this.paths.tasksDir, this.paths.handoffsDir, this.paths.historyDir, this.paths.locksDir]) {
      mkdirSync(d, { recursive: true });
    }
  }

  private withLock<T>(fn: () => T): T {
    this.ensureDirs();
    const lock = acquireStoreLock(this.paths.lockPath);
    try {
      return fn();
    } finally {
      lock.release();
    }
  }

  private assertStatus(status: unknown, field: string): asserts status is TaskStatus {
    if (!TASK_STATUSES.includes(status as TaskStatus)) {
      throw new Error(`${field} must be one of ${TASK_STATUSES.join(', ')}`);
    }
  }

  private assertAgent(agent: unknown): asserts agent is AgentId {
    if (agent !== 'codex' && agent !== 'claude-code' && agent !== 'unknown') {
      throw new Error('Agent must be one of: codex, claude-code, unknown');
    }
  }

  private assertTitle(title: unknown): asserts title is string {
    if (typeof title !== 'string' || !title.trim()) throw new Error('Title is required and must not be empty');
    if (title.trim().length > MAX_TASK_TITLE_CHARS) {
      throw new Error(`Title exceeds ${MAX_TASK_TITLE_CHARS} characters`);
    }
  }

  private assertProgress(p: unknown): asserts p is number {
    if (typeof p !== 'number' || Number.isNaN(p) || p < 0 || p > 1) {
      throw new Error('Progress must be a number between 0.0 and 1.0');
    }
  }

  private pushHistory(task: TaskRecord, event: string, by?: string, note?: string): void {
    const entry: TaskHistoryEntry = { ts: new Date().toISOString(), event };
    if (by) entry.by = by;
    if (note !== undefined && note !== '') entry.note = note;
    task.history.push(entry);
    if (task.history.length > MAX_TASK_HISTORY) task.history = task.history.slice(-MAX_TASK_HISTORY);
  }

  /** Create a new task (status pending, unclaimed). */
  create(input: CreateTaskInput): TaskRecord {
    this.assertTitle(input.title);
    if (input.description !== undefined && typeof input.description !== 'string') {
      throw new Error('Description must be a string');
    }
    if (typeof input.description === 'string' && input.description.length > MAX_TASK_DESCRIPTION_CHARS) {
      throw new Error(`Description exceeds ${MAX_TASK_DESCRIPTION_CHARS} characters`);
    }
    if (input.files !== undefined && (!Array.isArray(input.files) || input.files.length > MAX_TASK_FILES)) {
      throw new Error(`Files must be an array of at most ${MAX_TASK_FILES} paths`);
    }
    return this.withLock(() => {
      const now = new Date().toISOString();
      const task: TaskRecord = {
        id: this.newId(),
        title: input.title.trim(),
        description: input.description?.trim() || undefined,
        status: 'pending',
        owner: null,
        createdAt: now,
        updatedAt: now,
        progress: 0,
        files: input.files && input.files.length ? [...input.files] : undefined,
        history: [],
      };
      this.pushHistory(task, 'created', 'unknown');
      this.writeLocked(task);
      return task;
    });
  }

  /** Claim a task for an agent. Stale claims are re-claimable. */
  claim(id: string, agent: AgentId, note?: string): TaskRecord {
    this.assertAgent(agent);
    return this.withLock(() => {
      const task = this.readLocked(id);
      if (task.status === 'cancelled') throw new Error(`Cannot claim a cancelled task "${id}"`);
      if (task.status === 'completed') throw new Error(`Cannot claim a completed task "${id}"`);

      const claimIsStale =
        task.claimTime !== undefined && Date.now() - Date.parse(task.claimTime) > STALE_CLAIM_MS;
      if (task.owner && task.owner !== agent && !claimIsStale) {
        throw new Error(
          `Task "${id}" is already claimed by ${task.owner} (since ${task.claimTime}) — ` +
            'the claim is still fresh; re-claim only when the previous claim is stale',
        );
      }

      const now = new Date().toISOString();
      const prev = task.owner;
      task.owner = agent;
      task.status = 'in-progress';
      task.claimTime = now;
      task.updatedAt = now;
      this.pushHistory(task, prev ? 'reclaimed' : 'claimed', agent, note);
      this.writeLocked(task);
      return task;
    });
  }

  /** Update fields of an existing task (status transitions validated). */
  update(id: string, patch: UpdateTaskInput): TaskRecord {
    if (patch.status !== undefined) this.assertStatus(patch.status, 'status');
    if (patch.progress !== undefined) this.assertProgress(patch.progress);
    if (patch.notes !== undefined && typeof patch.notes !== 'string') {
      throw new Error('notes must be a string');
    }
    if (patch.files !== undefined && (!Array.isArray(patch.files) || patch.files.length > MAX_TASK_FILES)) {
      throw new Error(`Files must be an array of at most ${MAX_TASK_FILES} paths`);
    }
    if (patch.result !== undefined && typeof patch.result !== 'string') {
      throw new Error('result must be a string');
    }
    return this.withLock(() => {
      const task = this.readLocked(id);

      if (patch.status !== undefined && patch.status !== task.status) {
        const allowed = TASK_TRANSITIONS[task.status];
        if (!allowed.includes(patch.status)) {
          throw new Error(
            `Invalid status transition ${task.status} → ${patch.status} for task "${id}" (allowed: ${allowed.join(', ') || 'none'})`,
          );
        }
      }

      const now = new Date().toISOString();
      if (patch.status !== undefined) {
        task.status = patch.status;
        // Terminal transitions clear the claim, exactly like the dedicated
        // cancel()/fail() paths — a task cancelled (or failed) through the
        // generic update must not keep (or resurrect) its previous owner.
        if (patch.status === 'cancelled' || patch.status === 'failed') {
          task.owner = null;
          task.claimTime = undefined;
        }
        this.pushHistory(task, `status:${patch.status}`, task.owner ?? undefined);
      }
      if (patch.progress !== undefined) task.progress = patch.progress;
      if (patch.notes !== undefined) task.progressNotes = patch.notes.trim() || undefined;
      if (patch.files !== undefined) task.files = patch.files.length ? [...patch.files] : undefined;
      if (patch.result !== undefined) task.result = patch.result.trim() || undefined;
      task.updatedAt = now;
      this.writeLocked(task);
      return task;
    });
  }

  /** Mark a task completed (claim first; cannot complete pending/failed/completed/cancelled). */
  complete(id: string, summary?: string): TaskRecord {
    if (summary !== undefined && typeof summary !== 'string') throw new Error('summary must be a string');
    return this.withLock(() => {
      const task = this.readLocked(id);
      if (task.status === 'pending') throw new Error(`Cannot complete a pending task "${id}" — claim it first`);
      if (task.status === 'failed') throw new Error(`Cannot complete a failed task "${id}" — re-claim it first`);
      if (task.status === 'completed' || task.status === 'cancelled') {
        throw new Error(`Cannot complete a ${task.status} task "${id}"`);
      }
      const now = new Date().toISOString();
      task.status = 'completed';
      task.progress = 1;
      task.result = summary?.trim() || task.result;
      task.updatedAt = now;
      this.pushHistory(task, 'completed', task.owner ?? undefined, summary);
      this.writeLocked(task);
      return task;
    });
  }

  /** Mark a task failed (re-claimable by another agent). */
  fail(id: string, reason?: string): TaskRecord {
    if (reason !== undefined && typeof reason !== 'string') throw new Error('reason must be a string');
    return this.withLock(() => {
      const task = this.readLocked(id);
      if (task.status === 'cancelled' || task.status === 'completed') {
        throw new Error(`Cannot fail a ${task.status} task "${id}"`);
      }
      const now = new Date().toISOString();
      task.status = 'failed';
      task.result = reason?.trim() || task.result;
      task.owner = null;
      task.claimTime = undefined;
      task.updatedAt = now;
      this.pushHistory(task, 'failed', undefined, reason);
      this.writeLocked(task);
      return task;
    });
  }

  /** Cancel a task (terminal). */
  cancel(id: string): TaskRecord {
    return this.withLock(() => {
      const task = this.readLocked(id);
      if (task.status === 'cancelled') return task; // idempotent, already terminal
      if (task.status === 'completed') throw new Error(`Cannot cancel a completed task "${id}"`);
      const allowed = TASK_TRANSITIONS[task.status];
      if (!allowed.includes('cancelled')) {
        throw new Error(`Cannot cancel a ${task.status} task "${id}"`);
      }
      const now = new Date().toISOString();
      task.status = 'cancelled';
      task.owner = null;
      task.claimTime = undefined;
      task.updatedAt = now;
      this.pushHistory(task, 'cancelled');
      this.writeLocked(task);
      return task;
    });
  }

  /** Get a single task. */
  get(id: string): TaskRecord {
    return this.withLock(() => this.readLocked(id));
  }

  /** List tasks (newest first), optionally filtered by status and/or owner. */
  list(opts: { status?: TaskStatus; owner?: AgentId | null; limit?: number } = {}): TaskRecord[] {
    return this.withLock(() => this.listInternal(opts));
  }

  /** The oldest actionable pending/assigned task (oldest first). */
  next(agent?: AgentId): TaskRecord | undefined {
    return this.withLock(() => {
      const candidates = this.listInternal({})
        .filter((t) => t.status === 'pending' || t.status === 'assigned')
        .filter((t) => agent === undefined || t.owner === null || t.owner === agent);
      candidates.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return candidates[0];
    });
  }

  /** Delete a task outright (used by tests and maintenance). */
  delete(id: string): boolean {
    return this.withLock(() => {
      const file = this.taskFile(id);
      if (!existsSync(file)) return false;
      rmSync(file);
      return true;
    });
  }
}
