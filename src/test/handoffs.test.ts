import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentmemoryStore } from '../agentmemory/index.js';

function fresh(): { store: AgentmemoryStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-hand-'));
  const store = new AgentmemoryStore(join(dir, '.memory'));
  store.init();
  return { store, dir };
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

test('create → current.md + history snapshot', () => {
  const { store, dir } = fresh();
  try {
    const h = store.handoffs.create({
      agent: 'codex',
      status: 'in-progress',
      tasks: ['task-aaaaaaaa-bbbbbbbbbbbb'],
      currentState: 'Implementing TaskManager.claim()',
      completed: ['Reviewed src/store.ts', 'Fixed schema whitelist'],
      open: ['tasks/claim lock'],
      files: ['src/tasks/manager.ts'],
      next: ['Add claim-path test', 'Wire MCP tool'],
    });
    assert.equal(h.agent, 'codex');
    assert.match(h.timestamp, /^\d/);
    assert.match(readFileSync(join(dir, '.agentmemory', 'handoffs', 'current.md'), 'utf8'), /agent: codex/);
    assert.equal(h.sections.currentState, 'Implementing TaskManager.claim()');
    assert.deepEqual(h.sections.completed, ['Reviewed src/store.ts', 'Fixed schema whitelist']);
    assert.deepEqual(h.sections.open, ['tasks/claim lock']);
    assert.deepEqual(h.sections.files, ['src/tasks/manager.ts']);
    assert.deepEqual(h.sections.next, ['Add claim-path test', 'Wire MCP tool']);
    // history/<ts>.md was written
    assert.ok(existsSync(join(dir, '.agentmemory', 'handoffs', 'history')));
  } finally { cleanup(dir); }
});

test('create without agent throws', () => {
  const { store, dir } = fresh();
  try {
    assert.throws(() => store.handoffs.create({ agent: '' as never }), /agent/);
  } finally { cleanup(dir); }
});

test('read round-trips the current snapshot', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({
      agent: 'claude-code',
      status: 'paused',
      currentState: 'paused at test step',
      completed: ['unit tests'],
      open: ['integration tests'],
    });
    const h = store.handoffs.read();
    assert.ok(h);
    assert.equal(h.agent, 'claude-code');
    assert.equal(h.status, 'paused');
    assert.equal(h.sections.currentState, 'paused at test step');
    assert.deepEqual(h.sections.completed, ['unit tests']);
  } finally { cleanup(dir); }
});

test('read returns undefined when no handoff exists', () => {
  const { store, dir } = fresh();
  try {
    assert.equal(store.handoffs.read(), undefined);
  } finally { cleanup(dir); }
});

test('update preserves unspecified fields and timestamps update', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({
      agent: 'codex',
      currentState: 'before',
      completed: ['a'],
      open: ['b'],
      files: ['f1'],
      next: ['n1'],
    });
    const updated = store.handoffs.update({ completed: ['a', 'b'], status: 'paused' });
    assert.equal(updated.agent, 'codex'); // preserved
    assert.equal(updated.status, 'paused'); // changed
    assert.equal(updated.sections.currentState, 'before'); // preserved
    assert.deepEqual(updated.sections.completed, ['a', 'b']); // replaced
    assert.deepEqual(updated.sections.open, ['b']); // preserved
    assert.deepEqual(updated.sections.next, ['n1']); // preserved
  } finally { cleanup(dir); }
});

test('acquire replaces current and records createdFrom', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({ agent: 'codex', currentState: 'prev state', tasks: ['task-aaaaaaaa-bbbbbbbbbbbb'] });
    const h = store.handoffs.acquire('claude-code', 'picking up from codex', {
      tasks: ['task-aaaaaaaa-bbbbbbbbbbbb'],
      currentState: 'now in progress',
    });
    assert.equal(h.agent, 'claude-code');
    assert.equal(h.createdFrom, 'codex');
    assert.match(h.sections.currentState, /picking up from codex/);
    assert.match(h.sections.currentState, /now in progress/);
    assert.deepEqual(h.tasks, ['task-aaaaaaaa-bbbbbbbbbbbb']);
  } finally { cleanup(dir); }
});

test('history lists snapshots newest first', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({ agent: 'codex', status: 's1' });
    store.handoffs.create({ agent: 'claude-code', status: 's2' });
    store.handoffs.create({ agent: 'codex', status: 's3' });
    const history = store.handoffs.history(10);
    assert.equal(history.length, 3);
    assert.equal(history[0].status, 's3'); // newest first
    assert.equal(history[history.length - 1].status, 's1');
  } finally { cleanup(dir); }
});

test('clear removes current but keeps history', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({ agent: 'codex' });
    assert.ok(existsSync(join(dir, '.agentmemory', 'handoffs', 'current.md')));
    assert.equal(store.handoffs.clear(), true);
    assert.equal(store.handoffs.clear(), false);
    assert.equal(store.handoffs.read(), undefined);
  } finally { cleanup(dir); }
});
