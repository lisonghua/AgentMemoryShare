import type { MemoryStore } from './store.js';
import type { IndexEntry, Memory, SearchResult } from './types.js';
import { AgentmemoryStore } from './agentmemory/index.js';
import { TASK_STATUSES, type TaskRecord } from './tasks/types.js';
import { LOCK_SCOPES, type LockRecord } from './locks/types.js';
import { pkgInfo } from './pkg.js';
import { skillQualityChecker } from './skills/checker.js';
import { loadSkillSpec, ensureSkillSpec } from './skills/paths.js';
import { renderSkillSpec } from './skills/spec.js';

/*
 * A minimal MCP server over stdio. MCP's stdio transport is newline-delimited
 * JSON-RPC 2.0, and this server only needs `initialize`, `ping`, `tools/list`
 * and `tools/call`. Speaking it directly (instead of through the official SDK)
 * keeps the idle process at roughly Node's own baseline.
 *
 * stdout is reserved for the MCP protocol — all diagnostics go to stderr.
 */

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05', '2024-10-07'];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const INSTRUCTIONS =
  'Shared project memory for Codex and Claude Code. Use these tools to remember durable facts, ' +
  'decisions, conventions, and context across sessions and tools. ' +
  'Memories are markdown files committed in the repo under .memory/. ' +
  'Search before creating to avoid duplicates; tag memories so they are ' +
  'easy to recall.';

// --- tool result helpers ----------------------------------------------------

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

function text(value: string): ToolResult {
  return { content: [{ type: 'text', text: value }] };
}

function json(value: unknown): ToolResult {
  return text(JSON.stringify(value, null, 2));
}

function err(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function entryLine(e: IndexEntry): string {
  const tags = e.tags.length ? ` [${e.tags.join(', ')}]` : '';
  return `• (${e.id}) ${e.title}${tags}\n  ${e.excerpt}`;
}

function taskLine(t: TaskRecord): string {
  const owner = t.owner ? ` by ${t.owner}` : '';
  const progress = ` [${Math.round(t.progress * 100)}%]`;
  return `• (${t.id}) [${t.status}]${progress} ${t.title}${owner}`;
}

function lockLine(l: LockRecord): string {
  const age = Math.round((Date.now() - Date.parse(l.heartbeatAt)) / 1000);
  return `• (${l.id}) [${l.scope}] ${l.target} — owner ${l.owner} (${age}s since heartbeat, ${l.ttlMs}ms ttl)`;
}

function taskHistoryLine(t: TaskRecord): string {
  if (!t.history.length) return '';
  const rows = t.history
    .slice(-5)
    .map((h) => `  - ${h.ts} ${h.event}${h.by ? ` (by ${h.by})` : ''}${h.note ? ` — ${h.note}` : ''}`);
  return `
  history:
${rows.join('\n')}`;
}

function fullTask(t: ReturnType<import('./tasks/manager.js').TaskManager['get']>): string {
  const lines = [
    `id: ${t.id}`,
    `title: ${t.title}`,
    `status: ${t.status}`,
    `owner: ${t.owner ?? '(unclaimed)'}`,
    `progress: ${Math.round(t.progress * 100)}%`,
    t.claimTime ? `claimTime: ${t.claimTime}` : undefined,
    t.description ? `description: ${t.description}` : undefined,
    t.progressNotes ? `progressNotes: ${t.progressNotes}` : undefined,
    t.files?.length ? `files: ${t.files.join(', ')}` : undefined,
    t.result ? `result: ${t.result}` : undefined,
    `created: ${t.createdAt}`,
    `updated: ${t.updatedAt}`,
  ].filter((l) => l !== undefined);
  return lines.join('\n') + taskHistoryLine(t);
}

function handoffLine(h: ReturnType<import('./handoffs/manager.js').HandoffManager['read']> | undefined): string {
  if (!h) return 'No handoff recorded yet.';
  return [
    `agent: ${h.agent}`,
    h.createdFrom ? `createdFrom: ${h.createdFrom}` : undefined,
    `timestamp: ${h.timestamp}`,
    h.tasks?.length ? `tasks: ${h.tasks.join(', ')}` : undefined,
    `status: ${h.status}`,
    '',
    '## 当前状态',
    h.sections.currentState || '（未填写）',
    '',
    '## 已完成',
    (h.sections.completed ?? []).length ? h.sections.completed.map((x) => `- ${x}`).join('\n') : '（暂无）',
    '',
    '## 未完成',
    (h.sections.open ?? []).length ? h.sections.open.map((x) => `- ${x}`).join('\n') : '（暂无）',
    '',
    '## 修改文件',
    (h.sections.files ?? []).length ? h.sections.files.map((x) => `- ${x}`).join('\n') : '（暂无）',
    '',
    '## 下一步',
    (h.sections.next ?? []).length ? h.sections.next.map((x) => `- ${x}`).join('\n') : '（暂无）',
  ].filter((l) => l !== undefined).join('\n');
}

function fullMemory(m: Memory): string {
  const tags = m.tags.length ? m.tags.join(', ') : '(none)';
  const links = m.links?.length ? m.links.join(', ') : '(none)';
  return [
    `id: ${m.id}`,
    `title: ${m.title}`,
    `tags: ${tags}`,
    `links: ${links}`,
    `created: ${m.created}`,
    `updated: ${m.updated}`,
    m.source ? `source: ${m.source}` : undefined,
    `file: ${m.file}`,
    '',
    m.content,
  ]
    .filter((l) => l !== undefined)
    .join('\n');
}

// --- input schemas (JSON Schema subset) + validation --------------------------

type Prop =
  | { type: 'string'; description?: string; minLength?: number; maxLength?: number; default?: string; enum?: string[] }
  | { type: 'integer'; description?: string; exclusiveMinimum?: number; maximum?: number; default?: number }
  | { type: 'number'; description?: string; minimum?: number; maximum?: number; default?: number }
  | { type: 'boolean'; description?: string; default?: boolean }
  | { type: 'array'; items: { type: 'string' }; description?: string; maxItems?: number };

export interface InputSchema {
  type: 'object';
  properties: Record<string, Prop>;
  required?: string[];
  additionalProperties?: boolean;
}

const str = (description?: string, extra: { minLength?: number; maxLength?: number; default?: string; enum?: string[] } = {}): Prop => ({
  type: 'string',
  ...(description ? { description } : {}),
  ...extra,
});
const strList = (description?: string, extra: { maxItems?: number } = {}): Prop => ({
  type: 'array',
  items: { type: 'string' },
  ...(description ? { description } : {}),
  ...extra,
});
const posInt = (max: number, description: string): Prop => ({
  type: 'integer',
  exclusiveMinimum: 0,
  maximum: max,
  description,
});
const num = (min: number, max: number, description: string, extra: { default?: number } = {}): Prop => ({
  type: 'number',
  minimum: min,
  maximum: max,
  description,
  ...extra,
});

function schema(properties: Record<string, Prop>, required: string[] = []): InputSchema {
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}

/**
 * Validate tool arguments against a schema and apply defaults.
 * Throws a readable message on any violation — unknown arguments are rejected.
 */
export function validateArgs(s: InputSchema, input: unknown): Record<string, unknown> {
  const args = input ?? {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object');
  const src = args as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (!(key in s.properties)) throw new Error(`Unknown argument "${key}"`);
  }
  for (const [key, prop] of Object.entries(s.properties)) {
    let v = src[key];
    if (v === undefined || v === null) {
      if ('default' in prop && prop.default !== undefined) v = prop.default;
      else if (s.required?.includes(key)) throw new Error(`"${key}" is required`);
      else continue;
    }
    switch (prop.type) {
      case 'string':
        if (typeof v !== 'string') throw new Error(`"${key}" must be a string`);
        if (prop.minLength && v.length < prop.minLength) throw new Error(`"${key}" must not be empty`);
        if (prop.maxLength && v.length > prop.maxLength) throw new Error(`"${key}" must be at most ${prop.maxLength} characters`);
        if (prop.enum && !prop.enum.includes(v)) throw new Error(`"${key}" must be one of ${prop.enum.join(', ')}`);
        break;
      case 'integer':
        if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`"${key}" must be an integer`);
        if (prop.exclusiveMinimum !== undefined && v <= prop.exclusiveMinimum) throw new Error(`"${key}" must be positive`);
        if (prop.maximum !== undefined && v > prop.maximum) throw new Error(`"${key}" must be at most ${prop.maximum}`);
        break;
      case 'number':
        if (typeof v !== 'number' || Number.isNaN(v)) throw new Error(`"${key}" must be a number`);
        if (prop.minimum !== undefined && v < prop.minimum) throw new Error(`"${key}" must be at least ${prop.minimum}`);
        if (prop.maximum !== undefined && v > prop.maximum) throw new Error(`"${key}" must be at most ${prop.maximum}`);
        break;
      case 'boolean':
        if (typeof v !== 'boolean') throw new Error(`"${key}" must be true or false`);
        break;
      case 'array':
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error(`"${key}" must be an array of strings`);
        if (prop.maxItems !== undefined && v.length > prop.maxItems) throw new Error(`"${key}" must have at most ${prop.maxItems} items`);
        break;
    }
    out[key] = v;
  }
  return out;
}

// --- tools ------------------------------------------------------------------

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: InputSchema;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handler: (args: Record<string, any>) => ToolResult;
}

function buildTools(store: MemoryStore, agentmemory: AgentmemoryStore): ToolDef[] {
  const agent = agentmemory;
  return [
    {
      name: 'memory_create',
      title: 'Create memory',
      description:
        'Store a durable project memory (a fact, decision, convention, or piece ' +
        'of context) as a markdown file. Returns the created memory id. Search ' +
        'first to avoid duplicates.',
      inputSchema: schema(
        {
          title: str('Short, descriptive title (max 200 chars).', { minLength: 1, maxLength: 200 }),
          content: str('Markdown body of the memory (max 256 KB).', { minLength: 1 }),
          tags: strList('Tags for recall, e.g. ["architecture","api"].', { maxItems: 20 }),
          links: strList('Ids of related memories.', { maxItems: 50 }),
          folder: str('Subfolder under .memory/memories/ to organize the file into, e.g. "architecture".'),
          source: str('Optional provenance (tool, url, file path).', { maxLength: 200 }),
        },
        ['title', 'content'],
      ),
      handler: (args) => {
        const check = skillQualityChecker.check({ title: args.title, content: args.content, tags: args.tags });
        if (!check.ok) return { content: [{ type: 'text', text: `Quality check failed: ${check.errors.join('; ')}` }], isError: true };
        const mem = store.create({
          title: args.title,
          content: args.content,
          tags: args.tags,
          links: args.links,
          folder: args.folder,
          source: args.source ?? 'mcp',
        });
        const warnings = check.warnings.length ? `\n⚠ ${check.warnings.join('; ')}` : '';
        return text(`Created memory ${mem.id} → ${mem.file}${warnings}`);
      },
    },
    {
      name: 'memory_search',
      title: 'Search memories',
      description:
        'Full-text + tag search over project memories. Returns ranked matches ' +
        'with ids and excerpts. Pass an empty query with tags to browse by tag.',
      inputSchema: schema({
        query: str('Free-text query.', { default: '' }),
        tags: strList('Restrict to memories having all these tags.'),
        limit: posInt(100, 'Max results (default 20).'),
      }),
      handler: (args) => {
        const results: SearchResult[] = store.search(args.query ?? '', {
          tags: args.tags,
          limit: args.limit,
        });
        if (results.length === 0) return text('No matching memories.');
        const body = results
          .map((r) => `${entryLine(r.entry)}\n  ↳ score ${r.score} (${r.matchedOn.join(', ')})`)
          .join('\n\n');
        return text(body);
      },
    },
    {
      name: 'memory_get',
      title: 'Get memory',
      description: 'Fetch a single memory in full by its id.',
      inputSchema: schema({ id: str('The memory id.', { minLength: 1 }) }, ['id']),
      handler: (args) => {
        const mem = store.get(args.id);
        if (!mem) return err(`No memory found with id "${args.id}".`);
        return text(fullMemory(mem));
      },
    },
    {
      name: 'memory_update',
      title: 'Update memory',
      description:
        'Update an existing memory by id. Only provided fields change. ' +
        'Tags and links replace the previous values when supplied.',
      inputSchema: schema(
        {
          id: str('The memory id to update.', { minLength: 1 }),
          title: str('New title.', { maxLength: 200 }),
          content: str('New body.'),
          tags: strList(),
          links: strList(),
          source: str(),
        },
        ['id'],
      ),
      handler: (args) => {
        const existing = store.get(args.id);
        if (!existing) return err(`No memory found with id "${args.id}".`);
        const mem = store.update(args.id, {
          title: args.title,
          content: args.content,
          tags: args.tags,
          links: args.links,
          source: args.source,
        });
        return text(`Updated memory ${mem.id} → ${mem.file}`);
      },
    },
    {
      name: 'memory_delete',
      title: 'Delete memory',
      description: 'Delete a memory by id. This removes the markdown file.',
      inputSchema: schema({ id: str('The memory id to delete.', { minLength: 1 }) }, ['id']),
      handler: (args) => {
        const ok = store.delete(args.id);
        if (!ok) return err(`No memory found with id "${args.id}".`);
        return text(`Deleted memory ${args.id}.`);
      },
    },
    {
      name: 'memory_list',
      title: 'List memories',
      description: 'List memories (most recently updated first), optionally filtered by a tag.',
      inputSchema: schema({
        tag: str('Only memories with this tag.'),
        limit: posInt(200, 'Max results (default all).'),
      }),
      handler: (args) => {
        const entries = store.list({ tag: args.tag, limit: args.limit });
        const errorsNote = store.lastErrors.length
          ? `\n\n⚠ ${store.lastErrors.length} file(s) could not be read (see CLI or stderr):\n${store.lastErrors.map((e) => `  - ${e.file}: ${e.error}`).join('\n')}`
          : '';
        if (entries.length === 0) return text(`No memories yet.${errorsNote}`.trim());
        return text(entries.map(entryLine).join('\n\n') + errorsNote);
      },
    },
    {
      name: 'memory_tags',
      title: 'List tags',
      description: 'List all tags in the store with their usage counts.',
      inputSchema: schema({}),
      handler: () => {
        const tags = store.tags();
        if (tags.length === 0) return text('No tags yet.');
        return json(tags);
      },
    },
    {
      name: 'memory_normalize',
      title: 'Normalize',
      description:
        'Adopt hand-dropped markdown files that lack proper frontmatter: backfill ' +
        'missing title/created/updated in place (no renaming). Pass write=false ' +
        'for a dry run.',
      inputSchema: schema({
        write: { type: 'boolean', default: false, description: 'Apply changes (true) or preview only (false).' },
      }),
      handler: (args) => {
        const report = store.normalize({ write: args.write });
        if (report.length === 0) return text('All memories already canonical. Nothing to do.');
        const verb = args.write ? 'Normalized' : 'Would normalize';
        const lines = report.map((r) => `${r.file} → id ${r.id} (+${r.filledFields.join(', ')})`);
        return text(`${verb} ${report.length} file(s):\n${lines.join('\n')}`);
      },
    },
    {
      name: 'memory_reindex',
      title: 'Reindex (deprecated)',
      description:
        'Deprecated and a no-op: the JSON index was removed in the P1 redesign. ' +
        'Reads always scan the markdown files.',
      inputSchema: schema({}),
      handler: () => {
        return text('Reindex is a no-op: memories are read directly from the markdown files (index removed in P1).');
      },
    },
    {
      name: 'task_create',
      title: 'Create task',
      description: 'Create a new project task (status pending) that either agent can claim.',
      inputSchema: schema(
        {
          title: str('Short, descriptive title of the task (max 200 chars).', { minLength: 1, maxLength: 200 }),
          description: str('Longer description (max 4000 chars).', { maxLength: 4000 }),
          files: strList('Files this task touches, e.g. ["src/store.ts"].', { maxItems: 50 }),
        },
        ['title'],
      ),
      handler: (args) => {
        const task = agent.tasks.create({
          title: args.title,
          description: args.description,
          files: args.files,
        });
        return text(`Created task ${task.id} → "${task.title}" (pending)`);
      },
    },
    {
      name: 'task_claim',
      title: 'Claim task',
      description: 'Claim an actionable task for an agent. A stale claim (>5 min) can be re-claimed.',
      inputSchema: schema(
        {
          id: str('The task id.', { minLength: 1 }),
          agent: str('Agent claiming the task.', { enum: ['codex', 'claude-code', 'unknown'] }),
          note: str('Optional note recorded in history.', { maxLength: 500 }),
        },
        ['id', 'agent'],
      ),
      handler: (args) => {
        const task = agent.tasks.claim(args.id, args.agent, args.note);
        return text(`Claimed task ${task.id} → "${task.title}" (status ${task.status}, owner ${task.owner})`);
      },
    },
    {
      name: 'task_update',
      title: 'Update task',
      description:
        'Update a task: change status (validated against legal transitions), progress (0..1), ' +
        'progress notes, files, or result.',
      inputSchema: schema(
        {
          id: str('The task id.', { minLength: 1 }),
          status: str('New status.', { enum: TASK_STATUSES }),
          progress: num(0, 1, '0.0..1.0'),
          notes: str('Progress notes (replaces previous).', { maxLength: 4000 }),
          files: strList('Replace the file list.', { maxItems: 50 }),
          result: str('Result / note (replaces previous).', { maxLength: 2000 }),
        },
        ['id'],
      ),
      handler: (args) => {
        const task = agent.tasks.update(args.id, {
          status: args.status,
          progress: args.progress,
          notes: args.notes,
          files: args.files,
          result: args.result,
        });
        return text(`Updated task ${task.id} → status ${task.status}, progress ${Math.round(task.progress * 100)}%`);
      },
    },
    {
      name: 'task_complete',
      title: 'Complete task',
      description: 'Mark a task completed (claim it first). Cannot complete pending/failed/completed/cancelled tasks.',
      inputSchema: schema(
        {
          id: str('The task id.', { minLength: 1 }),
          summary: str('Optional result summary.', { maxLength: 2000 }),
        },
        ['id'],
      ),
      handler: (args) => {
        const task = agent.tasks.complete(args.id, args.summary);
        return text(`Completed task ${task.id} (${task.title}).`);
      },
    },
    {
      name: 'task_fail',
      title: 'Fail task',
      description: 'Mark a task failed (re-claimable by another agent).',
      inputSchema: schema(
        {
          id: str('The task id.', { minLength: 1 }),
          reason: str('Reason the task was failed.', { maxLength: 2000 }),
        },
        ['id'],
      ),
      handler: (args) => {
        const task = agent.tasks.fail(args.id, args.reason);
        return text(`Failed task ${task.id} (${task.title}).`);
      },
    },
    {
      name: 'task_cancel',
      title: 'Cancel task',
      description: 'Cancel a task (terminal, cannot complete/fail it afterwards).',
      inputSchema: schema({ id: str('The task id.', { minLength: 1 }) }, ['id']),
      handler: (args) => {
        const task = agent.tasks.cancel(args.id);
        return text(`Cancelled task ${task.id} (${task.title}).`);
      },
    },
    {
      name: 'task_list',
      title: 'List tasks',
      description: 'List tasks (newest first), optionally filtered by status and owner.',
      inputSchema: schema(
        {
          status: str('Only this status.', { enum: TASK_STATUSES }),
          owner: str('Only tasks owned by this agent.', { enum: ['codex', 'claude-code', 'unknown'] }),
          limit: posInt(200, 'Max results.'),
        },
      ),
      handler: (args) => {
        const tasks = agent.tasks.list({ status: args.status, owner: args.owner ?? undefined, limit: args.limit });
        if (tasks.length === 0) return text('No tasks.');
        return text(tasks.map(taskLine).join('\n'));
      },
    },
    {
      name: 'task_next',
      title: 'Next task',
      description: 'Return the oldest actionable (pending/assigned) task for an agent.',
      inputSchema: schema({
        agent: str('Only tasks this agent can work on.', { enum: ['codex', 'claude-code', 'unknown'] }),
      }),
      handler: (args) => {
        const task = agent.tasks.next(args.agent);
        if (!task) return text('No actionable tasks.');
        return text(fullTask(task));
      },
    },
    {
      name: 'handoff_create',
      title: 'Create handoff',
      description: 'Create a handoff snapshot (session state, progress, next steps). Also writes a timestamped history copy.',
      inputSchema: schema(
        {
          agent: str('Agent creating the handoff.', { minLength: 1, maxLength: 100 }),
          createdFrom: str('Agent this handoff replaces.', { maxLength: 100 }),
          status: str('Status note.', { default: 'in-progress', maxLength: 100 }),
          tasks: strList('Related task ids.', { maxItems: 50 }),
          currentState: str('Current state narrative.', { maxLength: 4000 }),
          completed: strList('Completed items.', { maxItems: 50 }),
          open: strList('Open/unfinished items.', { maxItems: 50 }),
          files: strList('Files touched.', { maxItems: 50 }),
          next: strList('Next steps (ordered).', { maxItems: 50 }),
        },
        ['agent'],
      ),
      handler: (args) => {
        const h = agent.handoffs.create({
          agent: args.agent,
          createdFrom: args.createdFrom,
          status: args.status,
          tasks: args.tasks,
          currentState: args.currentState,
          completed: args.completed,
          open: args.open,
          files: args.files,
          next: args.next,
        });
        return text(`Created handoff from ${h.agent} (snapshot ${h.timestamp}).`);
      },
    },
    {
      name: 'handoff_read',
      title: 'Read handoff',
      description: 'Read the current handoff snapshot.',
      inputSchema: schema({}),
      handler: () => text(handoffLine(agent.handoffs.read())),
    },
    {
      name: 'handoff_update',
      title: 'Update handoff',
      description: 'Update the current handoff (read-modify-write).',
      inputSchema: schema(
        {
          agent: str('Agent updating.', { maxLength: 100 }),
          status: str('Status note.', { maxLength: 100 }),
          tasks: strList('Related task ids.', { maxItems: 50 }),
          currentState: str('Current state narrative.', { maxLength: 4000 }),
          completed: strList('Completed items (replaces previous).', { maxItems: 50 }),
          open: strList('Open items (replaces previous).', { maxItems: 50 }),
          files: strList('Files touched (replaces previous).', { maxItems: 50 }),
          next: strList('Next steps (replaces previous).', { maxItems: 50 }),
        },
      ),
      handler: (args) => {
        const h = agent.handoffs.update({
          agent: args.agent,
          status: args.status,
          tasks: args.tasks,
          currentState: args.currentState,
          completed: args.completed,
          open: args.open,
          files: args.files,
          next: args.next,
        });
        return text(`Updated handoff (${h.agent}, ${h.timestamp}).`);
      },
    },
    {
      name: 'handoff_history',
      title: 'Handoff history',
      description: 'List the most recent handoff snapshots (newest first).',
      inputSchema: schema({ limit: posInt(50, 'Max snapshots (default 5).') }),
      handler: (args) => {
        const history = agent.handoffs.history(args.limit ?? 5);
        if (history.length === 0) return text('No handoff history.');
        return text(
          history
            .map((h) => `${h.timestamp} — ${h.agent}${h.createdFrom ? ` (from ${h.createdFrom})` : ''} — status ${h.status}`)
            .join('\n'),
        );
      },
    },
    {
      name: 'lock_acquire',
      title: 'Acquire lock',
      description:
        'Acquire a file/directory/memory lock for an agent. The lock expires after its TTL; ' +
        'heartbeat to extend it. Creation is atomic; ownership is recorded for release verification.',
      inputSchema: schema(
        {
          scope: str('Lock scope.', { enum: LOCK_SCOPES }),
          target: str('Target (file path, directory path, or memory id).', { minLength: 1, maxLength: 1000 }),
          owner: str('Agent holding the lock.', { minLength: 1, maxLength: 100 }),
          reason: str('Why this lock is needed.', { maxLength: 500 }),
          ttlMs: { type: 'integer', exclusiveMinimum: 0, maximum: 3_600_000, default: 300_000, description: 'TTL in ms (default 300000).' },
        },
        ['scope', 'target', 'owner'],
      ),
      handler: (args) => {
        const lock = agent.locks.acquire({
          scope: args.scope,
          target: args.target,
          owner: args.owner,
          reason: args.reason,
          ttlMs: args.ttlMs,
        });
        return text(`Acquired lock ${lock.id} [${lock.scope}] ${lock.target} — owner ${lock.owner} (ttl ${lock.ttlMs}ms).`);
      },
    },
    {
      name: 'lock_heartbeat',
      title: 'Lock heartbeat',
      description: 'Refresh the heartbeat of a lock you own (extends its TTL window).',
      inputSchema: schema(
        {
          id: str('The lock id.', { minLength: 1 }),
          owner: str('The agent owning the lock (verified).', { minLength: 1 }),
        },
        ['id', 'owner'],
      ),
      handler: (args) => {
        const lock = agent.locks.heartbeat(args.id, args.owner);
        return text(`Heartbeat refreshed for lock ${lock.id} (${lock.target}).`);
      },
    },
    {
      name: 'lock_release',
      title: 'Release lock',
      description: 'Release a lock you own (verified).',
      inputSchema: schema(
        {
          id: str('The lock id.', { minLength: 1 }),
          owner: str('The agent owning the lock (verified).', { minLength: 1 }),
        },
        ['id', 'owner'],
      ),
      handler: (args) => {
        agent.locks.release(args.id, args.owner);
        return text(`Released lock ${args.id}.`);
      },
    },
    {
      name: 'lock_conflict_check',
      title: 'Lock conflict check',
      description: 'List active locks conflicting with (scope, target). Empty = free.',
      inputSchema: schema(
        {
          scope: str('Lock scope.', { enum: LOCK_SCOPES }),
          target: str('Target (file path, directory path, or memory id).', { minLength: 1, maxLength: 1000 }),
        },
        ['scope', 'target'],
      ),
      handler: (args) => {
        const conflicts = agent.locks.conflictCheck(args.scope, args.target);
        if (conflicts.length === 0) return text('No conflicts — the target is free.');
        return text(`${conflicts.length} active lock(s) conflict:\n${conflicts.map(lockLine).join('\n')}`);
      },
    },
    {
      name: 'lock_sweep',
      title: 'Lock sweep',
      description: 'Delete expired locks (heartbeatAt + ttlMs < now). Returns the deleted ids.',
      inputSchema: schema({}),
      handler: () => {
        const deleted = agent.locks.sweep();
        return deleted.length ? text(`Swept ${deleted.length} stale lock(s):\n${deleted.map((id) => `- ${id}`).join('\n')}`) : text('No stale locks.');
      },
    },
    {
      name: 'skill_check',
      title: 'Skill quality check',
      description:
        'Check a draft skill/memory draft (title, content, tags) for quality. ' +
        'Errors (empty title, empty/too-long content, invalid tags) are rejected; ' +
        'thin content and missing tags are warnings.',
      inputSchema: schema(
        {
          title: str('Draft title.', { maxLength: 200 }),
          content: str('Draft content.', { maxLength: 10000 }),
          tags: strList('Draft tags.', { maxItems: 20 }),
        },
        ['content'],
      ),
      handler: (args) => {
        const check = skillQualityChecker.check({ title: args.title, content: args.content, tags: args.tags });
        let body = `ok: ${check.ok}\n`;
        if (check.errors.length) body += `Errors:\n${check.errors.map((e) => `  ✗ ${e}`).join('\n')}\n`;
        if (check.warnings.length) body += `Warnings:\n${check.warnings.map((w) => `  ⚠ ${w}`).join('\n')}\n`;
        if (check.ok && !check.warnings.length) body += 'No issues found.';
        if (!check.ok) return { content: [{ type: 'text', text: body }], isError: true };
        return text(body);
      },
    },
    {
      name: 'skill_spec',
      title: 'Shared skill spec',
      description:
        'Return the shared memory skill spec (.agentmemory/skills/memory-skill.md). ' +
        'Pass "init": true to create a missing spec file (idempotent).',
      inputSchema: schema(
        {
          init: { type: 'boolean', default: false, description: 'Write the default spec if missing.' },
        },
      ),
      handler: (args) => {
        if (args.init) ensureSkillSpec(agent.paths, renderSkillSpec(agent.paths), false);
        const content = loadSkillSpec(agent.paths);
        if (!content) {
          return { content: [{ type: 'text', text: `Skill spec missing (${agent.paths.skillSpecFile}) — pass init: true to create it` }], isError: true };
        }
        return text(content);
      },
    },
  ];
}

// --- JSON-RPC dispatch ------------------------------------------------------

type JsonRpcId = string | number;
interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId | null;
  method?: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params?: any;
}
export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId | null; error: { code: number; message: string } };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

export interface MemoryServer {
  readonly tools: ToolDef[];
  /** Handle one decoded JSON-RPC message; returns the response, or undefined for notifications. */
  handle(message: unknown): JsonRpcResponse | undefined;
  /** Handle one raw line from the transport; returns the serialized response, if any. */
  handleLine(line: string): string | undefined;
}

function stderrLog(message: string): void {
  process.stderr.write(`[memory-mcp] ${message}\n`);
}

/**
 * Build an MCP server exposing the memory store as tools. Transport-agnostic:
 * feed it messages with `handle`/`handleLine`, or use `serveStdio`.
 */
export function createServer(store: MemoryStore, agentmemory?: AgentmemoryStore): MemoryServer {
  const { name, version } = pkgInfo();
  const resolved = agentmemory ?? new AgentmemoryStore(store.root);
  const tools = buildTools(store, resolved);
  const byName = new Map(tools.map((t) => [t.name, t]));

  const ok = (id: JsonRpcId | null, result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
  const fail = (id: JsonRpcId | null, code: number, message: string): JsonRpcResponse => ({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  });

  function handle(message: unknown): JsonRpcResponse | undefined {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return fail(null, INVALID_REQUEST, 'Invalid request');
    }
    const req = message as JsonRpcRequest;
    // JSON-RPC 2.0 envelope: anything other than jsonrpc:"2.0" is an
    // Invalid Request (-32600), not a dispatchable call. Notifications
    // (no id) still get no reply, per the protocol.
    if ((req as { jsonrpc?: unknown }).jsonrpc !== '2.0') {
      if (req.id === undefined) return undefined;
      const errId = typeof req.id === 'string' || typeof req.id === 'number' ? req.id : null;
      return fail(errId, INVALID_REQUEST, 'Invalid Request');
    }
    const isNotification = req.id === undefined;
    // Notifications (notifications/initialized, notifications/cancelled, …) and
    // client responses need no reply.
    if (isNotification) return undefined;
    const id = req.id ?? null;
    if (typeof req.method !== 'string') return fail(id, INVALID_REQUEST, 'Invalid request');

    switch (req.method) {
      case 'initialize': {
        const requested = req.params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
        return ok(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name, version },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, {
          tools: tools.map(({ name: n, title, description, inputSchema }) => ({ name: n, title, description, inputSchema })),
        });
      case 'tools/call': {
        const tool = byName.get(req.params?.name);
        if (!tool) return fail(id, INVALID_PARAMS, `Tool ${String(req.params?.name)} not found`);
        let args: Record<string, unknown>;
        try {
          args = validateArgs(tool.inputSchema, req.params?.arguments);
        } catch (err) {
          return ok(id, {
            content: [{ type: 'text', text: `Invalid arguments for tool ${tool.name}: ${(err as Error).message}` }],
            isError: true,
          });
        }
        try {
          return ok(id, tool.handler(args));
        } catch (err) {
          const msg = (err as Error).message;
          stderrLog(`tool ${tool.name} failed: ${msg}\n${(err as Error).stack ?? ''}`);
          return ok(id, { content: [{ type: 'text', text: msg || 'Unknown error' }], isError: true });
        }
      }
      default:
        return fail(id, METHOD_NOT_FOUND, `Method not found: ${req.method}`);
    }
  }

  function handleLine(line: string): string | undefined {
    if (!line.trim()) return undefined;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return JSON.stringify(fail(null, PARSE_ERROR, 'Parse error'));
    }
    if (Array.isArray(parsed)) {
      // Batch requests are deprecated in MCP 2025; answer each and return the array.
      const responses = parsed.map(handle).filter((r): r is JsonRpcResponse => r !== undefined);
      return responses.length ? JSON.stringify(responses) : undefined;
    }
    const res = handle(parsed);
    return res ? JSON.stringify(res) : undefined;
  }

  return { tools, handle, handleLine };
}

/** Start the MCP server over stdio and resolve when stdin closes. */
export function serveStdio(store: MemoryStore): Promise<void> {
  const server = createServer(store);
  const { stdin, stdout } = process;
  stdin.setEncoding('utf8');
  let buffer = '';
  return new Promise((resolve) => {
    stdin.on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        const out = server.handleLine(line);
        if (out !== undefined) stdout.write(`${out}\n`);
      }
    });
    stdin.on('end', () => resolve());
    stdin.on('close', () => resolve());
  });
}
