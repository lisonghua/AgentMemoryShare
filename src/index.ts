#!/usr/bin/env node
import { Command, InvalidOptionArgumentError } from 'commander';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MemoryStore } from './store.js';
import { AgentmemoryStore } from './agentmemory/index.js';
import { resolveAgentmemoryPaths } from './agentmemory/paths.js';
import { serveStdio } from './server.js';
import { HookManager } from './hooks/manager.js';
import { renderSkillSpec } from './skills/spec.js';
import { ensureSkillSpec, loadSkillSpec } from './skills/paths.js';
import { skillQualityChecker } from './skills/checker.js';
import {
  installHooks as installHooksCore,
  hookPlatform as hookPlatformCore,
  HOOK_EVENTS as HOOK_EVENT_LIST,
  type HookInstallOptions,
} from './config.js';
import { resolveStoreDir } from './util.js';
import { pkgInfo } from './pkg.js';
import {
  ALL_CLIENTS,
  CLIENT_LABELS,
  codexHome,
  configPathFor,
  defaultInvocation,
  installClients,
  type ClientId,
  type InstallOptions,
} from './config.js';

const VERSION = pkgInfo().version;

function storeFor(opts: { root?: string }): MemoryStore {
  return new MemoryStore(resolveStoreDir(opts.root));
}

function agentmemoryFor(opts: { root?: string }): AgentmemoryStore {
  const store = storeFor(opts);
  return new AgentmemoryStore(store.root);
}

/** Read piped stdin if available, else return ''. */
function readStdin(): string {
  try {
    if (process.stdin.isTTY) return '';
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function splitList(value?: string): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function jsonResult(data: unknown): Record<string, unknown> {
  return { ok: true, data };
}

function fail(message: string): never {
  console.error(`[ams] ${message}`);
  process.exit(1);
}

function fatalLog(context: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[ams] ${context}: ${msg}`);
}

/**
 * Surface memory read errors (e.g. malformed frontmatter) on stderr.
 * Called for every list/search output shape — including empty results and
 * `--json`, where stdout must stay machine-readable — so a store whose
 * files are all damaged never looks like a legitimately empty store.
 */
function reportStoreErrors(store: MemoryStore): void {
  if (!store.lastErrors.length) return;
  console.error(`[ams] warning: ${store.lastErrors.length} file(s) could not be read`);
  for (const e of store.lastErrors) console.error(`[ams]   - ${e.file}: ${e.error}`);
}

/**
 * Strict progress parsing for `task update --progress`: the whole input
 * must be a number (`parseFloat` would silently accept `0.5oops` as 0.5).
 * Range checking (0..1) stays in TaskManager.assertProgress.
 */
function parseProgressOption(value: string): number {
  const text = value.trim();
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) {
    throw new InvalidOptionArgumentError(`Progress must be a number between 0.0 and 1.0, got "${value}"`);
  }
  return Number(text);
}

const program = new Command();

program
  .name('agentmemory')
  .description('Portable, local-first, markdown-based project memory (MCP server + CLI).')
  .version(VERSION);

// --- serve (MCP over stdio) -------------------------------------------------
program
  .command('serve')
  .description('Run the MCP server over stdio (for Codex, Claude Code, Cursor, Copilot).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action(async (opts) => {
    try {
      const store = storeFor(opts);
      store.init();
      // NOTE: stdout is reserved for the MCP protocol; log to stderr only.
      process.stderr.write(`[ams] serving store at ${store.root}\n`);
      await serveStdio(store);
    } catch (err) {
      fatalLog('serve', err);
      process.exit(1);
    }
  });

// --- init -------------------------------------------------------------------
program
  .command('init')
  .description('Create the .memory store in the current (or given) directory.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const store = storeFor(opts);
      store.init();
      console.log(`Initialized memory store at ${store.root}`);
    } catch (err) {
      fatalLog('init', err);
      process.exit(1);
    }
  });

// --- add --------------------------------------------------------------------
program
  .command('add')
  .description('Add a memory. Content comes from --content, --file, or piped stdin.')
  .argument('<title>', 'Title of the memory.')
  .option('-c, --content <text>', 'Memory body text.')
  .option('-f, --file <path>', 'Read the body from a file.')
  .option('-t, --tags <list>', 'Comma-separated tags.')
  .option('-l, --links <list>', 'Comma-separated related memory ids.')
  .option('-d, --dir <subfolder>', 'Subfolder under .memory/memories/ to store the file in.')
  .option('-s, --source <source>', 'Provenance label.', 'cli')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((title: string, opts) => {
    let content = opts.content as string | undefined;
    if (!content && opts.file) {
      try {
        content = readFileSync(resolve(opts.file), 'utf8');
      } catch (err) {
        fail(`Cannot read file ${opts.file}: ${(err as Error).message}`);
      }
    }
    if (!content) content = readStdin();
    if (!content || !content.trim()) {
      fail('No content provided. Use --content, --file, or pipe via stdin.');
    }
    try {
      const store = storeFor(opts);
      const mem = store.create({
        title,
        content,
        tags: splitList(opts.tags),
        links: splitList(opts.links),
        source: opts.source,
        folder: opts.dir,
      });
      console.log(`Added memory ${mem.id}\n${mem.file}`);
    } catch (err) {
      fatalLog('add', err);
      process.exit(1);
    }
  });

// --- list -------------------------------------------------------------------
program
  .command('list')
  .description('List memories, newest first.')
  .option('-t, --tag <tag>', 'Filter by tag.')
  .option('-n, --limit <n>', 'Max results.', (v) => parseInt(v, 10))
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const store = storeFor(opts);
      const entries = store.list({ tag: opts.tag, limit: opts.limit });
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(entries), null, 2));
        reportStoreErrors(store);
        return;
      }
      if (entries.length === 0) {
        console.log('No memories yet.');
        reportStoreErrors(store);
        return;
      }
      for (const e of entries) {
        const tags = e.tags.length ? ` [${e.tags.join(', ')}]` : '';
        console.log(`${e.id}  ${e.title}${tags}`);
        console.log(`    ${e.excerpt}`);
      }
      reportStoreErrors(store);
    } catch (err) {
      fatalLog('list', err);
      process.exit(1);
    }
  });

// --- search -----------------------------------------------------------------
program
  .command('search')
  .description('Search memories by text and/or tags.')
  .argument('[query...]', 'Search terms.')
  .option('-t, --tag <list>', 'Comma-separated tags that must all match.')
  .option('-n, --limit <n>', 'Max results.', (v) => parseInt(v, 10))
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((query: string[], opts) => {
    try {
      const store = storeFor(opts);
      const results = store.search((query ?? []).join(' '), {
        tags: splitList(opts.tag),
        limit: opts.limit,
      });
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(results), null, 2));
        reportStoreErrors(store);
        return;
      }
      if (results.length === 0) {
        console.log('No matching memories.');
        reportStoreErrors(store);
        return;
      }
      for (const r of results) {
        const tags = r.entry.tags.length ? ` [${r.entry.tags.join(', ')}]` : '';
        console.log(`${r.entry.id}  ${r.entry.title}${tags}  (score ${r.score}; ${r.matchedOn.join(', ')})`);
        console.log(`    ${r.entry.excerpt}`);
      }
      reportStoreErrors(store);
    } catch (err) {
      fatalLog('search', err);
      process.exit(1);
    }
  });

// --- get --------------------------------------------------------------------
program
  .command('get')
  .description('Show a memory in full by id.')
  .argument('<id>', 'Memory id.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const store = storeFor(opts);
      const mem = store.get(id);
      if (!mem) {
        console.error(`[ams] No memory found with id "${id}".`);
        process.exit(1);
      }
      console.log(opts.json ? JSON.stringify(jsonResult(mem), null, 2) : readFileSync(resolve(store.root, mem.file), 'utf8'));
    } catch (err) {
      fatalLog('get', err);
      process.exit(1);
    }
  });

// --- update -----------------------------------------------------------------
program
  .command('update')
  .description('Update fields of an existing memory.')
  .argument('<id>', 'Memory id.')
  .option('--title <title>', 'New title.')
  .option('-c, --content <text>', 'New body.')
  .option('-f, --file <path>', 'Read new body from a file.')
  .option('-t, --tags <list>', 'Replace tags (comma-separated).')
  .option('-l, --links <list>', 'Replace links (comma-separated).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const store = storeFor(opts);
      let content = opts.content as string | undefined;
      if (!content && opts.file) {
        try { content = readFileSync(resolve(opts.file), 'utf8'); }
        catch (err) { fail(`Cannot read file ${opts.file}: ${(err as Error).message}`); }
      }
      const mem = store.update(id, {
        title: opts.title,
        content,
        tags: opts.tags !== undefined ? splitList(opts.tags) : undefined,
        links: opts.links !== undefined ? splitList(opts.links) : undefined,
      });
      console.log(`Updated memory ${mem.id}\n${mem.file}`);
    } catch (err) {
      fatalLog('update', err);
      process.exit(1);
    }
  });

// --- delete -----------------------------------------------------------------
program
  .command('delete')
  .alias('rm')
  .description('Delete a memory by id.')
  .argument('<id>', 'Memory id.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const store = storeFor(opts);
      const ok = store.delete(id);
      if (!ok) {
        console.error(`[ams] No memory found with id "${id}".`);
        process.exit(1);
      }
      console.log(`Deleted ${id}.`);
    } catch (err) {
      fatalLog('delete', err);
      process.exit(1);
    }
  });

// --- tags -------------------------------------------------------------------
program
  .command('tags')
  .description('List all tags with usage counts.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const store = storeFor(opts);
      const tags = store.tags();
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(tags), null, 2));
        return;
      }
      if (tags.length === 0) {
        console.log('No tags yet.');
        return;
      }
      for (const { tag, count } of tags) console.log(`${String(count).padStart(4)}  ${tag}`);
    } catch (err) {
      fatalLog('tags', err);
      process.exit(1);
    }
  });

// --- reindex (deprecated no-op) --------------------------------------------
program
  .command('reindex')
  .description('Deprecated no-op: memories are read directly from the markdown files (index removed in P1).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action(() => {
    console.log('reindex: no-op. Markdown files are the source of truth; index.json was removed in P1.');
  });

// --- normalize --------------------------------------------------------------
program
  .command('normalize')
  .description('Backfill canonical frontmatter (id, title, dates) into ad-hoc dropped-in files.')
  .option('-w, --write', 'Write changes to disk (default is a dry run / preview).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const store = storeFor(opts);
      const report = store.normalize({ write: !!opts.write });
      if (report.length === 0) {
        console.log('All memories already have canonical frontmatter. Nothing to do.');
        return;
      }
      console.log(opts.write ? 'Normalized:' : 'Would normalize (dry run — pass --write to apply):');
      for (const r of report) {
        console.log(`  ${r.file}\n    + ${r.filledFields.join(', ')}  →  id ${r.id} "${r.title}"`);
      }
      if (!opts.write) console.log('\nRe-run with --write to apply.');
    } catch (err) {
      fatalLog('normalize', err);
      process.exit(1);
    }
  });

// --- path -------------------------------------------------------------------
program
  .command('path')
  .description('Print the resolved .memory store directory.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    console.log(resolveStoreDir(opts.root));
  });

// --- install ----------------------------------------------------------------
program
  .command('install')
  .description('Configure MCP clients to use this memory server.')
  .argument('[clients...]', `Clients to configure: ${ALL_CLIENTS.join(', ')} (default: all).`)
  .option('--all', 'Configure all supported clients.')
  .option('--name <name>', 'Server name/key in the client config.', 'memory')
  .option('--command <cmd>', 'Override the launch command.')
  .option('--arg <arg>', 'Append a launch argument (repeatable).', (v: string, acc: string[]) => [...acc, v], [])
  .option('--local', 'Use this installed binary directly instead of "npx -y <package>".')
  .option('--root <dir>', 'Bind the server to a specific .memory store (sets MEMORY_MCP_ROOT).')
  .option('--project <dir>', 'Project directory to write client configs into.', process.cwd())
  .option('--print', 'Show what would be written without modifying files.')
  .action((clientsArg: string[], opts) => {
    const requested = opts.all || clientsArg.length === 0 ? ALL_CLIENTS : (clientsArg as ClientId[]);
    const invalid = requested.filter((c) => !ALL_CLIENTS.includes(c));
    if (invalid.length) {
      console.error(`[ams] Unknown client(s): ${invalid.join(', ')}. Valid: ${ALL_CLIENTS.join(', ')}`);
      process.exit(1);
    }

    const storeRoot = opts.root ? resolveStoreDir(opts.root) : undefined;
    const base = defaultInvocation(storeRoot);
    let command = base.command;
    let args = base.args;
    if (opts.local) {
      command = process.execPath;
      args = [resolve(process.argv[1]), 'serve'];
    }
    if (opts.command) {
      command = opts.command;
      args = [];
    }
    if (opts.arg && opts.arg.length) args = [...args, ...opts.arg];

    const installOpts: InstallOptions = {
      projectDir: resolve(opts.project),
      serverName: opts.name,
      command,
      args,
      env: base.env,
    };

    if (opts.print) {
      console.log('Would configure:');
      for (const client of requested) {
        console.log(`  ${CLIENT_LABELS[client]} → ${configPathFor(client, installOpts.projectDir)}`);
      }
      console.log('\nServer invocation:');
      console.log(`  command: ${command}`);
      console.log(`  args: ${JSON.stringify(args)}`);
      if (base.env) console.log(`  env: ${JSON.stringify(base.env)}`);
      return;
    }

    try {
      const results = installClients(requested as ClientId[], installOpts);
      for (const r of results) {
        console.log(`${r.action.padEnd(9)} ${CLIENT_LABELS[r.client].padEnd(28)} ${r.file}`);
        if (r.backupFile) console.log(`           backed up → ${r.backupFile}`);
      }
      console.log('\nDone. Restart your AI tools to pick up the new MCP server.');
    } catch (err) {
      fatalLog('install', err);
      process.exit(1);
    }
  });


// --- task -------------------------------------------------------------------
const task = new Command('task').description('Manage project tasks (claim/update/complete/fail/cancel).');

task
  .command('create')
  .description('Create a new task (pending).')
  .argument('<title>', 'Task title.')
  .option('-d, --description <text>', 'Longer description.')
  .option('-f, --files <list>', 'Comma-separated files this task touches.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((title: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.create({
        title,
        description: opts.description,
        files: splitList(opts.files),
      });
      console.log(`Created task ${task.id} → "${task.title}" (${task.status})`);
    } catch (err) {
      fatalLog('task create', err);
      process.exit(1);
    }
  });

task
  .command('claim')
  .description('Claim an actionable task.')
  .argument('<id>', 'Task id.')
  .option('-a, --agent <agent>', 'Agent claiming the task (codex|claude-code|unknown).', 'codex')
  .option('-n, --note <note>', 'Optional history note.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.claim(id, opts.agent, opts.note);
      console.log(`Claimed task ${task.id} → "${task.title}" (${task.status}, owner ${task.owner})`);
    } catch (err) {
      fatalLog('task claim', err);
      process.exit(1);
    }
  });

task
  .command('update')
  .description('Update a task (status / progress / notes / files / result).')
  .argument('<id>', 'Task id.')
  .option('--status <status>', 'New status.')
  .option('--progress <0..1>', 'Progress 0.0–1.0.', parseProgressOption)
  .option('--notes <text>', 'Progress notes (replace).')
  .option('--files <list>', 'Comma-separated file list (replace).')
  .option('--result <text>', 'Result / note (replace).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.update(id, {
        status: opts.status,
        progress: opts.progress,
        notes: opts.notes,
        files: opts.files !== undefined ? splitList(opts.files) : undefined,
        result: opts.result,
      });
      console.log(`Updated task ${task.id} (${task.status}, ${Math.round(task.progress * 100)}%)`);
    } catch (err) {
      fatalLog('task update', err);
      process.exit(1);
    }
  });

task
  .command('complete')
  .description('Mark a task completed.')
  .argument('<id>', 'Task id.')
  .option('--summary <text>', 'Optional result summary.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.complete(id, opts.summary);
      console.log(`Completed task ${task.id} (${task.title}).`);
      if (task.result) console.log(`  result: ${task.result}`);
    } catch (err) {
      fatalLog('task complete', err);
      process.exit(1);
    }
  });

task
  .command('fail')
  .description('Mark a task failed (re-claimable).')
  .argument('<id>', 'Task id.')
  .option('--reason <text>', 'Reason.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.fail(id, opts.reason);
      console.log(`Failed task ${task.id} (${task.title}).`);
    } catch (err) {
      fatalLog('task fail', err);
      process.exit(1);
    }
  });

task
  .command('cancel')
  .description('Cancel a task.')
  .argument('<id>', 'Task id.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.cancel(id);
      console.log(`Cancelled task ${task.id} (${task.title}).`);
    } catch (err) {
      fatalLog('task cancel', err);
      process.exit(1);
    }
  });

task
  .command('get')
  .description('Show a task in full.')
  .argument('<id>', 'Task id.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const task = agentmemory.tasks.get(id);
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(task), null, 2));
        return;
      }
      console.log(`${task.id}  [${task.status}]  ${task.title}`);
      console.log(`  owner: ${task.owner ?? '(unclaimed)'}   progress: ${Math.round(task.progress * 100)}%`);
      if (task.description) console.log(`  ${task.description}`);
      if (task.progressNotes) console.log(`  notes: ${task.progressNotes}`);
      if (task.files?.length) console.log(`  files: ${task.files.join(', ')}`);
      if (task.result) console.log(`  result: ${task.result}`);
      console.log(task.history.slice(-5).map((h) => `  ${h.ts}  ${h.event}${h.by ? ` (${h.by})` : ''}`).join('\n'));
    } catch (err) {
      fatalLog('task get', err);
      process.exit(1);
    }
  });

task
  .command('list')
  .description('List tasks.')
  .option('--status <status>', 'Filter by status.')
  .option('--owner <owner>', 'Filter by owner.')
  .option('-n, --limit <n>', 'Max results.', (v) => parseInt(v, 10))
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const tasks = agentmemory.tasks.list({ status: opts.status, owner: opts.owner, limit: opts.limit });
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(tasks), null, 2));
        return;
      }
      if (tasks.length === 0) {
        console.log('No tasks.');
        return;
      }
      for (const t of tasks) console.log(`${t.id}  [${t.status}] ${Math.round(t.progress * 100).toString().padStart(3)}%  ${t.title}${t.owner ? `  (${t.owner})` : ''}`);
    } catch (err) {
      fatalLog('task list', err);
      process.exit(1);
    }
  });

task
  .command('next')
  .description('Show the oldest actionable task.')
  .option('-a, --agent <agent>', 'Agent to filter for.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const t = agentmemory.tasks.next(opts.agent);
      if (!t) {
        console.log('No actionable tasks.');
        return;
      }
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(t), null, 2));
        return;
      }
      console.log(`${t.id}  [${t.status}]  ${t.title}`);
      console.log(`  owner: ${t.owner ?? '(unclaimed)'}   progress: ${Math.round(t.progress * 100)}%`);
    } catch (err) {
      fatalLog('task next', err);
      process.exit(1);
    }
  });

program.addCommand(task);

// --- handoff -----------------------------------------------------------------
const handoff = new Command('handoff').description('Create/read/update handoff snapshots (agent contracts).');

handoff
  .command('create')
  .description('Create a handoff snapshot.')
  .option('-a, --agent <agent>', 'Agent creating the handoff.', 'codex')
  .option('--from <agent>', 'Agent being replaced.')
  .option('--status <status>', 'Status note.', 'in-progress')
  .option('--tasks <list>', 'Comma-separated related task ids.')
  .option('--state <text>', 'Current state narrative.')
  .option('--completed <list>', 'Comma-separated completed items.')
  .option('--open <list>', 'Comma-separated open items.')
  .option('--files <list>', 'Comma-separated files touched.')
  .option('--next <list>', 'Comma-separated next steps.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const h = agentmemory.handoffs.create({
        agent: opts.agent,
        createdFrom: opts.from,
        status: opts.status,
        tasks: splitList(opts.tasks),
        currentState: opts.state,
        completed: splitList(opts.completed),
        open: splitList(opts.open),
        files: splitList(opts.files),
        next: splitList(opts.next),
      });
      console.log(`Created handoff from ${h.agent} (${h.timestamp})`);
    } catch (err) {
      fatalLog('handoff create', err);
      process.exit(1);
    }
  });

handoff
  .command('read')
  .description('Read the current handoff (or "No handoff recorded yet.").')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const h = agentmemory.handoffs.read();
      if (!h) {
        console.log('No handoff recorded yet.');
        return;
      }
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(h), null, 2));
        return;
      }
      console.log(`agent: ${h.agent}`);
      if (h.createdFrom) console.log(`createdFrom: ${h.createdFrom}`);
      console.log(`timestamp: ${h.timestamp}`);
      console.log(`status: ${h.status}`);
      if (h.tasks?.length) console.log(`tasks: ${h.tasks.join(', ')}`);
      console.log('');
      console.log('## 当前状态');
      console.log(h.sections.currentState || '(未填写)');
      console.log('');
      console.log('## 已完成');
      console.log(h.sections.completed.length ? h.sections.completed.map((x) => `- ${x}`).join('\n') : '(暂无)');
      console.log('');
      console.log('## 未完成');
      console.log(h.sections.open.length ? h.sections.open.map((x) => `- ${x}`).join('\n') : '(暂无)');
      console.log('');
      console.log('## 修改文件');
      console.log(h.sections.files.length ? h.sections.files.map((x) => `- ${x}`).join('\n') : '(暂无)');
      console.log('');
      console.log('## 下一步');
      console.log(h.sections.next.length ? h.sections.next.map((x) => `- ${x}`).join('\n') : '(暂无)');
    } catch (err) {
      fatalLog('handoff read', err);
      process.exit(1);
    }
  });

handoff
  .command('update')
  .description('Update the current handoff.')
  .option('-a, --agent <agent>', 'Agent updating.')
  .option('--status <status>', 'Status note.')
  .option('--tasks <list>', 'Comma-separated task ids (replace).')
  .option('--state <text>', 'Current state (replace).')
  .option('--completed <list>', 'Comma-separated completed items (replace).')
  .option('--open <list>', 'Comma-separated open items (replace).')
  .option('--files <list>', 'Comma-separated files (replace).')
  .option('--next <list>', 'Comma-separated next steps (replace).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const h = agentmemory.handoffs.update({
        agent: opts.agent,
        status: opts.status,
        tasks: opts.tasks !== undefined ? splitList(opts.tasks) : undefined,
        currentState: opts.state,
        completed: opts.completed !== undefined ? splitList(opts.completed) : undefined,
        open: opts.open !== undefined ? splitList(opts.open) : undefined,
        files: opts.files !== undefined ? splitList(opts.files) : undefined,
        next: opts.next !== undefined ? splitList(opts.next) : undefined,
      });
      console.log(`Updated handoff (${h.agent}, ${h.timestamp}).`);
    } catch (err) {
      fatalLog('handoff update', err);
      process.exit(1);
    }
  });

handoff
  .command('history')
  .description('List handoff snapshot history (newest first).')
  .option('-n, --limit <n>', 'Max snapshots.', (v) => parseInt(v, 10))
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const history = agentmemory.handoffs.history(opts.limit ?? 10);
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(history), null, 2));
        return;
      }
      if (history.length === 0) {
        console.log('No handoff history.');
        return;
      }
      for (const h of history) {
        console.log(`${h.timestamp}  ${h.agent}${h.createdFrom ? ` (from ${h.createdFrom})` : ''}  [${h.status}]`);
      }
    } catch (err) {
      fatalLog('handoff history', err);
      process.exit(1);
    }
  });

program.addCommand(handoff);

// --- lock --------------------------------------------------------------------
const lock = new Command('lock').description('Manage file/directory/memory locks between agents.');

lock
  .command('acquire')
  .description('Acquire a lock.')
  .argument('<target>', 'Target (file path, directory path, or memory id).')
  .option('-s, --scope <scope>', 'file | directory | memory', 'file')
  .option('-a, --agent <agent>', 'Owner agent.', 'codex')
  .option('-r, --reason <text>', 'Why this lock is needed.')
  .option('--ttl <ms>', 'TTL in ms (default 300000).', (v) => parseInt(v, 10))
  .option('-R, --root <dir>', 'Path to the project or .memory directory.')
  .action((target: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const rec = agentmemory.locks.acquire({
        scope: opts.scope,
        target,
        owner: opts.agent,
        reason: opts.reason,
        ttlMs: opts.ttl,
      });
      console.log(`Acquired lock ${rec.id} [${rec.scope}] ${rec.target} — owner ${rec.owner} (ttl ${rec.ttlMs}ms).`);
    } catch (err) {
      fatalLog('lock acquire', err);
      process.exit(1);
    }
  });

lock
  .command('heartbeat')
  .description('Refresh a lock heartbeat.')
  .argument('<id>', 'Lock id.')
  .option('-a, --agent <agent>', 'Owner agent (verified).', 'codex')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const rec = agentmemory.locks.heartbeat(id, opts.agent);
      console.log(`Heartbeat refreshed for lock ${rec.id} (${rec.target}).`);
    } catch (err) {
      fatalLog('lock heartbeat', err);
      process.exit(1);
    }
  });

lock
  .command('release')
  .description('Release a lock.')
  .argument('<id>', 'Lock id.')
  .option('-a, --agent <agent>', 'Owner agent (verified).', 'codex')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((id: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      agentmemory.locks.release(id, opts.agent);
      console.log(`Released lock ${id}.`);
    } catch (err) {
      fatalLog('lock release', err);
      process.exit(1);
    }
  });

lock
  .command('check')
  .description('Check for conflicts with a target.')
  .argument('<target>', 'Target (file path, directory path, or memory id).')
  .option('-s, --scope <scope>', 'file | directory | memory', 'file')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((target: string, opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const conflicts = agentmemory.locks.conflictCheck(opts.scope, target);
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(conflicts), null, 2));
        return;
      }
      if (conflicts.length === 0) {
        console.log('No conflicts — the target is free.');
        return;
      }
      console.log(`${conflicts.length} active lock(s) conflict:`);
      for (const c of conflicts) console.log(`  ${c.id}  [${c.scope}]  ${c.target}  — owner ${c.owner}`);
    } catch (err) {
      fatalLog('lock check', err);
      process.exit(1);
    }
  });

lock
  .command('sweep')
  .description('Delete expired locks.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const deleted = agentmemory.locks.sweep();
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(deleted), null, 2));
        return;
      }
      if (deleted.length === 0) return console.log('No stale locks.');
      console.log(`Swept ${deleted.length} stale lock(s):`);
      for (const id of deleted) console.log(`  - ${id}`);
    } catch (err) {
      fatalLog('lock sweep', err);
      process.exit(1);
    }
  });

lock
  .command('list')
  .description('List active locks.')
  .option('-s, --scope <scope>', 'Filter by scope.')
  .option('--owner <owner>', 'Filter by owner.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      const active = agentmemory.locks.list({ scope: opts.scope, owner: opts.owner });
      if (opts.json) {
        console.log(JSON.stringify(jsonResult(active), null, 2));
        return;
      }
      if (active.length === 0) {
        console.log('No active locks.');
        return;
      }
      for (const l of active) console.log(`${l.id}  [${l.scope}]  ${l.target}  — owner ${l.owner} (${l.ttlMs}ms ttl)`);
    } catch (err) {
      fatalLog('lock list', err);
      process.exit(1);
    }
  });

program.addCommand(lock);



// --- hooks -------------------------------------------------------------------
program
  .command('hook')
  .description('Run a lifecycle hook event (used by lifecycle hook scripts).')
  .argument('<event>', `One of: ${HOOK_EVENT_LIST.join(', ')}`)
  .option('-a, --agent <agent>', 'Agent running the hook (codex | claude-code | unknown).')
  .option('-s, --summary <text>', 'Optional summary / current-state note.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((event: string, opts) => {
    const normalized = event.trim();
    const allowed = HOOK_EVENT_LIST as readonly string[];
    if (!allowed.includes(normalized)) {
      console.error(`[ams] Unknown hook event "${normalized}" — valid: ${allowed.join(', ')}`);
      process.exit(1);
    }
    try {
      const store = storeFor(opts);
      const agentmemory = new AgentmemoryStore(store.root);
      agentmemory.init();
      const hooks = new HookManager(agentmemory.paths, agentmemory, store);
      const out = hooks.run(normalized as any, opts.agent, opts.summary);
      process.stdout.write(out.endsWith('\n') ? out : out + '\n');
    } catch (err) {
      fatalLog('hook', err);
      process.exit(1);
    }
  });

// --- install-hooks -----------------------------------------------------------
program
  .command('install-hooks')
  .description('Install lifecycle hook scripts and wire Codex/Claude Code configs.')
  .argument('[clients...]', 'Clients to wire (claude, codex; default: both).')
  .option('--all', 'Wire every supported client (claude, codex).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .option('--project <dir>', 'Project directory to write client configs into.', process.cwd())
  .option('--local', 'Use this installed binary directly instead of "npx -y <package>".')
  .option('--print', 'Show what would be written without modifying files.')
  .action((clientsArg: string[], opts) => {
    const requested = opts.all || clientsArg.length === 0 ? ['claude', 'codex'] : clientsArg;
    const valid = ['claude', 'codex'];
    const invalid = requested.filter((c) => !valid.includes(c));
    if (invalid.length) {
      console.error(`[ams] Unknown hook client(s): ${invalid.join(', ')}. Valid: ${valid.join(', ')}`);
      process.exit(1);
    }

    const storeRoot = resolveStoreDir(opts.root);
    const command = opts.local
      ? [process.execPath, resolve(process.argv[1])]
      : ['npx', '-y', pkgInfo().name];
    const installOpts: HookInstallOptions = {
      projectDir: resolve(opts.project),
      storeRoot,
      command,
      clients: requested as HookInstallOptions['clients'],
    };

    if (opts.print) {
      const plat = hookPlatformCore();
      console.log(`Would install ${requested.length} hook config(s):`);
      for (const client of requested) {
        console.log(`  ${client} → ${client === 'claude' ? '.claude/settings.json' : join(codexHome(), 'hooks.json')} (${plat})`);
      }
      console.log(`Scripts → ${resolveAgentmemoryPaths(storeRoot).hooksDir}`);
      console.log(`Skill spec → ${resolveAgentmemoryPaths(storeRoot).skillSpecFile}`);
      return;
    }

    try {
      const results = installHooksCore({ ...installOpts, command: installOpts.command });
      for (const r of results) {
        console.log(`${r.action.padEnd(9)} ${r.client.padEnd(8)} ${r.file}`);
        if (r.backupFile) console.log(`           backed up → ${r.backupFile}`);
      }
      const agentmemory = new AgentmemoryStore(storeRoot);
      agentmemory.init();
      const skillFile = ensureSkillSpec(agentmemory.paths, renderSkillSpec(agentmemory.paths), false);
      console.log(`\nSkill spec: ${skillFile}`);
      console.log('Done. Restart your AI tools to pick up the new lifecycle hooks.');
    } catch (err) {
      fatalLog('install-hooks', err);
      process.exit(1);
    }
  });

// --- skills -------------------------------------------------------------------
const skills = new Command('skills').description('Shared memory skill spec (quality gate + spec file).');

skills
  .command('show')
  .description('Print the shared memory skill spec (defaults to .agentmemory/skills/memory-skill.md).')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      agentmemory.init();
      const content = loadSkillSpec(agentmemory.paths);
      if (!content) {
        console.log('Skill spec not present. Use: agentmemory install-hooks (or skills check --init) to create it.');
        process.exit(1);
      }
      console.log(content);
    } catch (err) {
      fatalLog('skills show', err);
      process.exit(1);
    }
  });

skills
  .command('check')
  .description('Quality-check a draft (title / content / tags).')
  .option('--title <text>', 'Draft title.')
  .option('--content <text>', 'Draft content (or pipe via stdin).')
  .option('--tags <list>', 'Comma-separated draft tags.')
  .option('--json', 'Output JSON.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const title = opts.title ?? '';
      const content = opts.content ?? readStdin();
      const tags = splitList(opts.tags);
      const check = skillQualityChecker.check({ title, content, tags });
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, data: check }, null, 2));
        return;
      }
      if (check.ok) {
        console.log('✓ Quality check passed');
        if (check.warnings.length) for (const w of check.warnings) console.log(`  ⚠ ${w}`);
        return;
      }
      console.log('✗ Quality check failed:');
      for (const e of check.errors) console.log(`  ✗ ${e}`);
      if (check.warnings.length) for (const w of check.warnings) console.log(`  ⚠ ${w}`);
      process.exit(1);
    } catch (err) {
      fatalLog('skills check', err);
      process.exit(1);
    }
  });

skills
  .command('spec')
  .description('Write or overwrite the shared skill spec file.')
  .option('--force', 'Overwrite an existing spec.')
  .option('-r, --root <dir>', 'Path to the project or .memory directory.')
  .action((opts) => {
    try {
      const agentmemory = agentmemoryFor(opts);
      agentmemory.init();
      const file = ensureSkillSpec(agentmemory.paths, renderSkillSpec(agentmemory.paths), !!opts.force);
      console.log(`Skill spec: ${file}`);
    } catch (err) {
      fatalLog('skills spec', err);
      process.exit(1);
    }
  });

program.addCommand(skills);




program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
