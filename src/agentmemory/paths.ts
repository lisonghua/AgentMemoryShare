/**
 * Path resolution for the `.agentmemory/` state root.
 *
 * The memory store (`.memory/`) holds durable memories as markdown; the
 * `.agentmemory/` root holds machine-managed state (tasks, handoffs, locks) —
 * deliberately not markdown, because it changes constantly and is driven by
 * agents, not humans.
 *
 * Resolution:
 *  - store dir `<parent>/.memory`  → state root sibling `<parent>/.agentmemory`
 *  - store dir `<parent>` (bare)    → state root `<parent>/.agentmemory`
 */
import { dirname, join, resolve } from 'node:path';
import { mkdirSync, existsSync } from 'node:fs';

export const AGENTMEMORY_DIR_NAME = '.agentmemory';
export const TASKS_SUBDIR = 'tasks';
export const HANDLERS_SUBDIR = 'handoffs';
export const HANDLERS_HISTORY_SUBDIR = 'history';
export const LOCKS_SUBDIR = 'locks';
export const HOOKS_SUBDIR = 'hooks';
export const SKILLS_SUBDIR = 'skills';
export const STATE_LOG_FILE = 'state-log.jsonl';
export const SKILL_SPEC_FILE = 'memory-skill.md';

export interface AgentmemoryPaths {
  /** Root dir: `<project>/.agentmemory/` */
  root: string;
  /** `<root>/tasks/` */
  tasksDir: string;
  /** `<root>/handoffs/` */
  handoffsDir: string;
  /** `<root>/handoffs/current.md` — latest handoff snapshot */
  currentHandoffFile: string;
  /** `<root>/handoffs/history/` */
  historyDir: string;
  /** `<root>/locks/` */
  locksDir: string;
  /** Cross-process lock for all agentmemory mutations: `<root>/.store.lock` */
  lockPath: string;
  /** `<root>/hooks/` */
  hooksDir: string;
  /** `<root>/skills/` */
  skillsDir: string;
  /** `<root>/hooks/state-log.jsonl` — append-only lifecycle event log */
  stateLogPath: string;
  /** `<root>/skills/memory-skill.md` — shared skill spec */
  skillSpecFile: string;
}

export function resolveAgentmemoryPaths(storeRoot: string): AgentmemoryPaths {
  const root = resolve(storeRoot);
  // If the store root is the .memory dir, the state root is its sibling.
  // Otherwise the store root is the project parent and we nest under it.
  const base = root.endsWith('.memory') ? dirname(root) : root;
  const stateRoot = join(base, AGENTMEMORY_DIR_NAME);
  return {
    root: stateRoot,
    tasksDir: join(stateRoot, TASKS_SUBDIR),
    handoffsDir: join(stateRoot, HANDLERS_SUBDIR),
    currentHandoffFile: join(stateRoot, HANDLERS_SUBDIR, 'current.md'),
    historyDir: join(stateRoot, HANDLERS_SUBDIR, HANDLERS_HISTORY_SUBDIR),
    locksDir: join(stateRoot, LOCKS_SUBDIR),
    lockPath: join(stateRoot, '.store.lock'),
    hooksDir: join(stateRoot, HOOKS_SUBDIR),
    skillsDir: join(stateRoot, SKILLS_SUBDIR),
    stateLogPath: join(stateRoot, HOOKS_SUBDIR, STATE_LOG_FILE),
    skillSpecFile: join(stateRoot, SKILLS_SUBDIR, SKILL_SPEC_FILE),
  };
}

/** Create every agentmemory directory. Idempotent. */
export function ensureAgentmemoryPaths(paths: AgentmemoryPaths): void {
  for (const d of [paths.tasksDir, paths.handoffsDir, paths.historyDir, paths.locksDir, paths.hooksDir, paths.skillsDir]) {
    mkdirSync(d, { recursive: true });
  }
}

/** True if the state root exists on disk. */
export function agentmemoryExists(root: string): boolean {
  return existsSync(resolveAgentmemoryPaths(root).root);
}

/** True if the state root exists on disk (deprecated alias). */
export function agentmemoryRootExists(paths: AgentmemoryPaths): boolean {
  return existsSync(paths.root);
}
