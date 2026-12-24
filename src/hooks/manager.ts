/**
 * Hook Manager — the runtime behind the generated hook scripts.
 *
 * - `loadOnStart(agent?)` builds the context block printed on session start.
 * - `saveOnPreCompact(agent?, summary?)` / `saveHandoffOnEnd(agent?, summary?)`
 *   write a handoff snapshot + log the event.
 * - `stateLog(event, detail, agent?)` appends to `state-log.jsonl` (JSONL).
 * - `logEntries(limit?)` reads the log back, newest first.
 */
import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import type { AgentmemoryStore } from '../agentmemory/index.js';
import type { MemoryStore } from '../store.js';
import type { HandoffRecord } from '../handoffs/types.js';
import type { AgentId } from '../tasks/types.js';
import { HOOK_EVENTS, type HookEvent, type SessionStartContext, type StateLogEntry } from './types.js';

export class HookManager {
  constructor(
    readonly paths: AgentmemoryStore['paths'],
    readonly agentmemory: AgentmemoryStore,
    readonly store: MemoryStore | null = null,
  ) {}

  private ensureHooksDir(): void {
    mkdirSync(this.paths.hooksDir, { recursive: true });
  }

  /** Append one line to the state log. */
  stateLog(event: HookEvent | string, detail: string, agent?: string): void {
    this.ensureHooksDir();
    const entry: StateLogEntry = {
      event,
      ts: new Date().toISOString(),
      detail: detail.length > 500 ? `${detail.slice(0, 500)}…` : detail,
    };
    if (agent) entry.agent = agent;
    appendFileSync(this.paths.stateLogPath, JSON.stringify(entry) + '\n', 'utf8');
  }

  /** Read the state log, newest first. */
  logEntries(limit = 20): StateLogEntry[] {
    if (!existsSync(this.paths.stateLogPath)) return [];
    const lines = readFileSync(this.paths.stateLogPath, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);
    const out: StateLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        out.push(JSON.parse(lines[i]) as StateLogEntry);
      } catch { /* skip unreadable lines */ }
    }
    return out;
  }

  /** True if the state log contains a line with this event. */
  logHasEvent(event: string): boolean {
    return this.logEntries(500).some((e) => e.event === event);
  }

  /** Total number of state-log lines (across all events). */
  logCount(): number {
    if (!existsSync(this.paths.stateLogPath)) return 0;
    return readFileSync(this.paths.stateLogPath, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean).length;
  }

  /** Build the session-start context: current memories + handoff + tasks + locks. */
  loadContext(agent?: AgentId | string): SessionStartContext {
    const mem = this.store?.list({ limit: 5 }) ?? [];
    const memories = mem.map((m) => ({ title: m.title, excerpt: (m.excerpt ?? '').slice(0, 200), id: m.id }));

    const task = this.agentmemory.tasks.next(agent as AgentId | undefined);
    const handoffRecord = this.agentmemory.handoffs.read();
    const activeLocks = this.agentmemory.locks.list();

    return {
      markdown: '',
      memories,
      task: task ? { title: task.title, id: task.id, status: task.status } : undefined,
      handoff: handoffRecord
        ? {
            agent: handoffRecord.agent,
            timestamp: handoffRecord.timestamp,
            status: handoffRecord.status,
            currentState: (handoffRecord.sections.currentState ?? '').slice(0, 300),
          }
        : undefined,
      activeLocks: activeLocks.map((l) => ({ id: l.id, scope: l.scope, target: l.target, owner: l.owner })),
    };
  }

  /** Render the context as a markdown block (printed on session start). */
  contextMarkdown(agent?: AgentId | string): string {
    const ctx = this.loadContext(agent);
    const lines: string[] = ['## Shared memory context', ''];

    if (ctx.memories.length) {
      lines.push('### Recent memories');
      for (const m of ctx.memories) lines.push(`• ${m.title} — ${m.excerpt}`);
      lines.push('');
    }

    if (ctx.task) {
      lines.push('### Next task');
      lines.push(`• (${ctx.task.id}) [${ctx.task.status}] ${ctx.task.title}`);
      lines.push('');
    }

    if (ctx.handoff) {
      lines.push('### Current handoff');
      lines.push(`• agent: ${ctx.handoff.agent} (${ctx.handoff.status}) — ${ctx.handoff.timestamp}`);
      if (ctx.handoff.currentState) lines.push(`  ${ctx.handoff.currentState}`);
      lines.push('');
    }

    if (ctx.activeLocks.length) {
      lines.push('### Active locks');
      for (const l of ctx.activeLocks) lines.push(`• (${l.id}) [${l.scope}] ${l.target} — owner ${l.owner}`);
      lines.push('');
    }

    if (!ctx.memories.length && !ctx.task && !ctx.handoff && !ctx.activeLocks.length) {
      lines.push('(empty — no memories, tasks, handoff or locks yet)');
    }

    return lines.join('\n');
  }

  /** Session start: log the event and return the context block. */
  loadOnStart(agent?: AgentId | string): string {
    const markdown = this.contextMarkdown(agent);
    const ctx = this.loadContext(agent);
    this.stateLog('session-start', `memories=${ctx.memories.length} task=${ctx.task?.id ?? 'none'} handoff=${ctx.handoff ? ctx.handoff.agent : 'none'} locks=${ctx.activeLocks.length}`, agent);
    return markdown;
  }

  /** Build a handoff snapshot from the current session and log the event. */
  private saveHandoff(event: HookEvent, agent: AgentId | string | undefined, summary?: string): HandoffRecord {
    const handoff = this.agentmemory.handoffs.create({
      agent: agent ?? 'unknown',
      status: event === 'pre-compact' ? 'pre-compact' : 'session-end',
      currentState: summary ?? `[${event}] Agent session ended`,
      next: summary
        ? [`next: ${summary.slice(0, 200)}`]
        : ['next: resume where the previous agent left off'],
    });
    this.stateLog(event, `handoff=${handoff.timestamp} agent=${handoff.agent}`, handoff.agent);
    return handoff;
  }

  /** Save a handoff snapshot on pre-compact. */
  saveOnPreCompact(agent?: AgentId | string, summary?: string): HandoffRecord {
    return this.saveHandoff('pre-compact', agent, summary);
  }

  /** Save a handoff snapshot at session end. */
  saveHandoffOnEnd(agent?: AgentId | string, summary?: string): HandoffRecord {
    return this.saveHandoff('session-end', agent, summary);
  }

  /** Dispatch a hook event by name. Returns the context markdown (for session-start)
   *  or a short confirmation line (for save-type events). */
  run(event: HookEvent, agent?: AgentId | string, summary?: string): string {
    switch (event) {
      case 'session-start':
        return this.loadOnStart(agent);
      case 'pre-compact':
        return 'Saved handoff on pre-compact — ' + this.saveOnPreCompact(agent, summary).timestamp;
      case 'session-end':
        return 'Saved handoff on session-end — ' + this.saveHandoffOnEnd(agent, summary).timestamp;
      default:
        throw new Error(`Unknown hook event "${event}" — valid: ${HOOK_EVENTS.join(', ')}`);
    }
  }

  /** True if every expected hook script exists on disk. */
  hasScripts(): boolean {
    for (const event of HOOK_EVENTS) {
      const file = `${this.paths.hooksDir}/${event}.sh`;
      if (!existsSync(file)) return false;
    }
    return true;
  }
}
