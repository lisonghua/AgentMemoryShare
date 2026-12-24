/**
 * AgentmemoryStore: composes the Task / Handoff / Lock subsystems onto a
 * single `.agentmemory/` state root derived from a memory store root.
 *
 * Mutations are serialized through the agentmemory store lock (`<root>/.store.lock`)
 * so two agents operating on the same project never lose each other's writes.
 */
import { existsSync } from 'node:fs';
import { TaskManager } from '../tasks/manager.js';
import { HandoffManager } from '../handoffs/manager.js';
import { LockManager } from '../locks/manager.js';
import { resolveAgentmemoryPaths, ensureAgentmemoryPaths, type AgentmemoryPaths } from './paths.js';

export { ensureAgentmemoryPaths, resolveAgentmemoryPaths, agentmemoryExists, agentmemoryRootExists, type AgentmemoryPaths } from './paths.js';
export { TaskManager } from '../tasks/manager.js';
export { HandoffManager } from '../handoffs/manager.js';
export { LockManager } from '../locks/manager.js';

export class AgentmemoryStore {
  readonly paths: AgentmemoryPaths;
  readonly tasks: TaskManager;
  readonly handoffs: HandoffManager;
  readonly locks: LockManager;

  constructor(storeRoot: string) {
    this.paths = resolveAgentmemoryPaths(storeRoot);
    this.tasks = new TaskManager(this.paths);
    this.handoffs = new HandoffManager(this.paths);
    this.locks = new LockManager(this.paths);
  }

  /** Create the `.agentmemory/` directory tree. Idempotent. */
  init(): { created: boolean } {
    const created = !existsSync(this.paths.root);
    ensureAgentmemoryPaths(this.paths);
    return { created };
  }

  /** True if the state root exists on disk. */
  exists(): boolean {
    return existsSync(this.paths.root);
  }
}
