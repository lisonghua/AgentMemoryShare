import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentmemoryStore } from '../agentmemory/index.js';
import { STALE_CLAIM_MS } from '../tasks/types.js';

function fresh(): { store: AgentmemoryStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-task-'));
  const store = new AgentmemoryStore(join(dir, '.memory'));
  store.init();
  return { store, dir };
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

test('create → pending task with created history entry', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Implement feature', description: 'do it right', files: ['src/a.ts'] });
    assert.match(t.id, /^task-[a-z0-9]{8}-[a-z0-9]{12}$/);
    assert.equal(t.status, 'pending');
    assert.equal(t.owner, null);
    assert.deepEqual(t.files, ['src/a.ts']);
    assert.equal(t.history.length, 1);
    assert.equal(t.history[0].event, 'created');
  } finally { cleanup(dir); }
});

test('create rejects blank title', () => {
  const { store, dir } = fresh();
  try {
    assert.throws(() => store.tasks.create({ title: '   ' }), /Title/);
  } finally { cleanup(dir); }
});

test('claim sets in-progress + owner; conflict without staleness throws', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Work item' });
    const claimed = store.tasks.claim(t.id, 'codex');
    assert.equal(claimed.status, 'in-progress');
    assert.equal(claimed.owner, 'codex');
    assert.match(claimed.claimTime ?? '', /^\d/);
    assert.ok(claimed.history.some((h) => h.event === 'claimed'));

    assert.throws(() => store.tasks.claim(t.id, 'claude-code'), /already claimed by codex/);

    // same agent re-claims without error
    const again = store.tasks.claim(t.id, 'codex');
    assert.equal(again.owner, 'codex');
  } finally { cleanup(dir); }
});

test('stale claim is re-claimable by another agent', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Staleness check' });
    const claimed = store.tasks.claim(t.id, 'codex');
    // Simulate a stale claim by hand-editing the file's claimTime.
    const file = join(dir, '.agentmemory', 'tasks', `${claimed.id}.json`);
    const rec = JSON.parse(readFileSync(file, 'utf8'));
    rec.claimTime = new Date(Date.now() - (STALE_CLAIM_MS + 60_000)).toISOString();
    writeFileSync(file, JSON.stringify(rec, null, 2));

    const reclaimed = store.tasks.claim(claimed.id, 'claude-code');
    assert.equal(reclaimed.owner, 'claude-code');
    assert.ok(reclaimed.history.some((h) => h.event === 'reclaimed'));
  } finally { cleanup(dir); }
});

test('update validates status transitions', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Transitions' });
    assert.throws(() => store.tasks.update(t.id, { status: 'completed' }), /Invalid status transition/);
    const claimed = store.tasks.claim(t.id, 'codex');
    const updated = store.tasks.update(t.id, { status: 'blocked', progress: 0.5, notes: 'stuck on infra' });
    assert.equal(updated.status, 'blocked');
    assert.equal(updated.progress, 0.5);
    assert.equal(updated.progressNotes, 'stuck on infra');
  } finally { cleanup(dir); }
});

test('complete sets completed + full progress; pending cannot complete', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Lifecycle' });
    assert.throws(() => store.tasks.complete(t.id), /claim it first/);
    store.tasks.claim(t.id, 'codex');
    const done = store.tasks.complete(t.id, 'shipped it');
    assert.equal(done.status, 'completed');
    assert.equal(done.progress, 1);
    assert.equal(done.result, 'shipped it');
    assert.ok(done.history.some((h) => h.event === 'completed'));
  } finally { cleanup(dir); }
});

test('fail clears owner and is re-claimable', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Fail path' });
    store.tasks.claim(t.id, 'codex');
    const failed = store.tasks.fail(t.id, 'broke in prod');
    assert.equal(failed.status, 'failed');
    assert.equal(failed.owner, null);
    assert.equal(failed.result, 'broke in prod');
    const reclaimed = store.tasks.claim(failed.id, 'claude-code');
    assert.equal(reclaimed.owner, 'claude-code');
    assert.equal(reclaimed.status, 'in-progress');
  } finally { cleanup(dir); }
});

test('cancel is terminal; idempotent', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Cancel path' });
    const c1 = store.tasks.cancel(t.id);
    assert.equal(c1.status, 'cancelled');
    assert.equal(c1.owner, null);
    const c2 = store.tasks.cancel(t.id);
    assert.equal(c2.status, 'cancelled');
    assert.throws(() => store.tasks.claim(t.id, 'codex'), /cancelled/);
  } finally { cleanup(dir); }
});

test('next returns the oldest actionable task', () => {
  const { store, dir } = fresh();
  try {
    const t1 = store.tasks.create({ title: 'first' });
    const t2 = store.tasks.create({ title: 'second' });
    const next = store.tasks.next();
    assert.equal(next?.id, t1.id);
    store.tasks.cancel(t1.id);
    const next2 = store.tasks.next();
    assert.equal(next2?.id, t2.id);
  } finally { cleanup(dir); }
});

test('next filters by agent for owned-only tasks', () => {
  const { store, dir } = fresh();
  try {
    const claimed = store.tasks.create({ title: 'owned' });
    store.tasks.claim(claimed.id, 'codex');
    const unowned = store.tasks.create({ title: 'unowned' });
    // in-progress tasks are not actionable for anyone
    const forCodex = store.tasks.next('codex');
    assert.equal(forCodex?.id, unowned.id);
    // unowned pending task is visible to everyone, including claude-code
    const forClaude = store.tasks.next('claude-code');
    assert.equal(forClaude?.id, unowned.id);
  } finally { cleanup(dir); }
});

test('list filters by status and owner', () => {
  const { store, dir } = fresh();
  try {
    const t1 = store.tasks.create({ title: 'alpha' });
    store.tasks.claim(t1.id, 'codex');
    const t2 = store.tasks.create({ title: 'beta' });
    store.tasks.cancel(t2.id);
    const pending = store.tasks.list({ status: 'in-progress' });
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, t1.id);
    const byCodex = store.tasks.list({ owner: 'codex' });
    assert.equal(byCodex.length, 1);
    // cancelled task has owner null (terminal, but still listed)
    const unclaimed = store.tasks.list({ owner: null });
    assert.equal(unclaimed.length, 1);
    assert.equal(unclaimed[0].id, t2.id);
  } finally { cleanup(dir); }
});

test('history is bounded and recorded', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'History' });
    store.tasks.claim(t.id, 'codex', 'picking it up');
    const after = store.tasks.update(t.id, { status: 'blocked', notes: 'stuck' });
    const complete = store.tasks.complete(t.id);
    assert.ok(after.history.length >= 3);
    assert.ok(complete.history.length >= 4);
    assert.ok(complete.history.length <= 200);
  } finally { cleanup(dir); }
});

test('BUG-004: update --status cancelled clears owner/claimTime like cancel()', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Terminal state consistency' });
    store.tasks.claim(t.id, 'codex');
    const cancelled = store.tasks.update(t.id, { status: 'cancelled' });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.owner, null);
    assert.equal(cancelled.claimTime, undefined);
    // Owner-filtered listing no longer returns it; claim still refused.
    assert.equal(store.tasks.list({ owner: 'codex', status: 'cancelled' }).length, 0);
    assert.throws(() => store.tasks.claim(t.id, 'codex'), /cancelled/);
  } finally { cleanup(dir); }
});

test('BUG-004 (same root cause): update --status failed also clears the claim, like fail()', () => {
  const { store, dir } = fresh();
  try {
    const t = store.tasks.create({ title: 'Fail via update' });
    store.tasks.claim(t.id, 'codex');
    const failed = store.tasks.update(t.id, { status: 'failed' });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.owner, null);
    assert.equal(failed.claimTime, undefined);
  } finally { cleanup(dir); }
});
