import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentmemoryStore } from '../agentmemory/index.js';
import { MemoryStore } from '../store.js';
import { HookManager } from '../hooks/manager.js';

function fresh(): { dir: string; root: string; agentmemory: AgentmemoryStore; store: MemoryStore; hooks: HookManager } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-hooks-'));
  const root = join(dir, '.memory');
  const store = new MemoryStore(root);
  store.init();
  const agentmemory = new AgentmemoryStore(root);
  agentmemory.init();
  const hooks = new HookManager(agentmemory.paths, agentmemory, store);
  return { dir, root, agentmemory, store, hooks };
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

test('stateLog appends JSONL entries with event/ts/agent', () => {
  const { dir, hooks } = fresh();
  try {
    hooks.stateLog('session-start', 'test detail', 'codex');
    hooks.stateLog('pre-compact', 'second detail');
    const entries = hooks.logEntries();
    assert.equal(entries.length, 2);
    assert.equal(entries[0].event, 'pre-compact'); // newest first
    assert.equal(entries[1].event, 'session-start');
    assert.equal(entries[1].agent, 'codex');
    assert.match(entries[0].ts, /^\d{4}-\d{2}-\d{2}T/);
  } finally { cleanup(dir); }
});

test('logEntries respects the limit', () => {
  const { dir, hooks } = fresh();
  try {
    for (let i = 0; i < 5; i++) hooks.stateLog('session-start', `event ${i}`);
    const entries = hooks.logEntries(3);
    assert.equal(entries.length, 3);
    assert.equal(entries[0].detail, 'event 4');
  } finally { cleanup(dir); }
});

test('logHasEvent and logCount reflect the log', () => {
  const { dir, hooks } = fresh();
  try {
    hooks.stateLog('session-start', 'a');
    hooks.stateLog('session-end', 'b');
    assert.equal(hooks.logHasEvent('session-end'), true);
    assert.equal(hooks.logHasEvent('pre-compact'), false);
    assert.equal(hooks.logCount(), 2);
  } finally { cleanup(dir); }
});

test('loadOnStart returns context and logs session-start', () => {
  const { dir, hooks, agentmemory } = fresh();
  try {
    agentmemory.tasks.create({ title: 'Ship hook runtime', files: ['src/hooks/manager.ts'] });
    const out = hooks.loadOnStart('codex');
    assert.match(out, /Shared memory context/);
    assert.match(out, /Ship hook runtime/);
    assert.match(out, /Next task/);
    const entries = hooks.logEntries(1);
    assert.equal(entries[0].event, 'session-start');
    assert.equal(entries[0].agent, 'codex');
  } finally { cleanup(dir); }
});

test('loadOnStart shows current handoff and active locks', () => {
  const { dir, hooks, agentmemory } = fresh();
  try {
    agentmemory.handoffs.create({ agent: 'claude-code', currentState: 'working on hooks' });
    agentmemory.locks.acquire({ scope: 'file', target: 'x.ts', owner: 'codex', reason: 'editing' });
    const out = hooks.loadOnStart('codex');
    assert.match(out, /Current handoff/);
    assert.match(out, /claude-code/);
    assert.match(out, /Active locks/);
    assert.match(out, /x.ts/);
  } finally { cleanup(dir); }
});

test('saveOnPreCompact writes handoff + logs event', () => {
  const { dir, hooks, agentmemory } = fresh();
  try {
    const h = hooks.saveOnPreCompact('codex', 'about to compact');
    assert.equal(h.status, 'pre-compact');
    assert.equal(h.agent, 'codex');
    assert.match(h.sections.currentState, /about to compact/);
    const entries = hooks.logEntries(1);
    assert.equal(entries[0].event, 'pre-compact');
  } finally { cleanup(dir); }
});

test('saveHandoffOnEnd writes handoff + logs event', () => {
  const { dir, hooks, agentmemory } = fresh();
  try {
    const h = hooks.saveHandoffOnEnd('claude-code', 'end of session');
    assert.equal(h.status, 'session-end');
    assert.equal(h.agent, 'claude-code');
    const entries = hooks.logEntries(1);
    assert.equal(entries[0].event, 'session-end');
  } finally { cleanup(dir); }
});

test('run dispatches events; unknown event throws', () => {
  const { dir, hooks } = fresh();
  try {
    const startOut = hooks.run('session-start', 'codex');
    assert.match(startOut, /Shared memory context/);
    const pre = hooks.run('pre-compact', 'codex', 'summary');
    assert.match(pre, /pre-compact/);
    const end = hooks.run('session-end', 'codex', 'summary');
    assert.match(end, /session-end/);
    assert.throws(() => hooks.run('bogus' as never), /Unknown hook event/);
  } finally { cleanup(dir); }
});

test('loadContext includes memories from store', () => {
  const { dir, hooks, store } = fresh();
  try {
    store.create({ title: 'Fact one', content: 'body one — factual content', tags: ['t1'], source: 'test' });
    const ctx = hooks.loadContext('codex');
    assert.ok(ctx.memories.length >= 1);
    assert.equal(ctx.memories[0].title, 'Fact one');
  } finally { cleanup(dir); }
});

test('logHasEvent + hasScripts work', () => {
  const { dir, hooks } = fresh();
  try {
    assert.equal(hooks.hasScripts(), false);
    assert.equal(hooks.logHasEvent('session-start'), false);
  } finally { cleanup(dir); }
});
