/**
 * Task state machine. A task is a small piece of work an agent is responsible
 * for. Tasks live in `.agentmemory/tasks/<task-id>.json` (JSON + atomic write)
 * because they change constantly and are machine-driven.
 */

export type TaskStatus =
  | 'pending'
  | 'assigned'
  | 'in-progress'
  | 'blocked'
  | 'completed'
  | 'failed'
  | 'cancelled';

export const TASK_STATUSES: TaskStatus[] = [
  'pending',
  'assigned',
  'in-progress',
  'blocked',
  'completed',
  'failed',
  'cancelled',
];

export const TERMINAL_STATUSES: TaskStatus[] = ['completed', 'failed', 'cancelled'];

export type AgentId = 'codex' | 'claude-code' | 'unknown';

export const AGENT_IDS: AgentId[] = ['codex', 'claude-code', 'unknown'];

export const TASK_ID_PATTERN = /^task-[a-z0-9]{8}-[a-z0-9]{12}$/;

export interface TaskHistoryEntry {
  ts: string;
  event: string;
  by?: string;
  note?: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  /** Agent currently holding the task (null = unclaimed). */
  owner: AgentId | null;
  /** ISO timestamp of the last claim. */
  claimTime?: string;
  createdAt: string;
  updatedAt: string;
  /** 0.0 – 1.0 */
  progress: number;
  progressNotes?: string;
  files?: string[];
  history: TaskHistoryEntry[];
  /** Free-form result / failure reason. */
  result?: string;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  files?: string[];
}

export interface UpdateTaskInput {
  status?: TaskStatus;
  progress?: number;
  notes?: string;
  files?: string[];
  /** Assignment is moved only via claim(); kept here for completeness. */
  owner?: AgentId | null;
  result?: string;
}

/**
 * Legal status transitions (by the claiming/acting agent).
 * - pending → assigned / in-progress / cancelled
 * - assigned → in-progress / blocked / cancelled
 * - in-progress → blocked / completed / failed / cancelled
 * - blocked → in-progress / cancelled
 * - failed → pending (re-claim) / cancelled
 * - completed / cancelled → terminal (no transitions)
 */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  pending:   ['assigned', 'in-progress', 'cancelled'],
  assigned:  ['in-progress', 'blocked', 'cancelled'],
  'in-progress': ['blocked', 'completed', 'failed', 'cancelled'],
  blocked:   ['in-progress', 'cancelled'],
  failed:    ['pending', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** A claim older than this (with no heartbeat) is considered stale and can be re-claimed. */
export const STALE_CLAIM_MS = 5 * 60 * 1000;

export const MAX_TASK_TITLE_CHARS = 200;
export const MAX_TASK_DESCRIPTION_CHARS = 4_000;
export const MAX_TASK_FILES = 50;
export const MAX_TASK_HISTORY = 200;
