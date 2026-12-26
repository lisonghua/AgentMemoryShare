import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentmemoryStore } from '../agentmemory/index.js';
import { isLockExpired, lockConflictsWith } from '../locks/types.js';

function fresh(): { store: AgentmemoryStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-lock-'));
  const store = new AgentmemoryStore(join(dir, '.memory'));
  store.init();
  return { store, dir };
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

test('acquire creates a lock file; release deletes it', () => {
  const { store, dir } = fresh();
  try {
    const lock = store.locks.acquire({ scope: 'file', target: 'src/store.ts', owner: 'codex', reason: 'editing' });
    assert.match(lock.id, /^lock-[a-z0-9]{8}-[a-z0-9]{12}$/);
    assert.equal(lock.owner, 'codex');
    assert.equal(lock.target, 'src/store.ts');
    assert.equal(lock.scope, 'file');
    assert.equal(lock.ttlMs, 300_000);

    const active = store.locks.list();
    assert.equal(active.length, 1);

    assert.equal(store.locks.release(lock.id, 'codex'), true);
    assert.equal(store.locks.list().length, 0);
  } finally { cleanup(dir); }
});

test('acquire rejects invalid input', () => {
  const { store, dir } = fresh();
  try {
    assert.throws(() => store.locks.acquire({ scope: 'file' as never, target: '', owner: 'x' }), /target/);
    assert.throws(() => store.locks.acquire({ scope: 'bogus' as never, target: 'x', owner: 'x' }), /scope/);
    assert.throws(() => store.locks.acquire({ scope: 'file', target: 'x', owner: '' }), /owner/);
    assert.throws(() => store.locks.acquire({ scope: 'file', target: 'x', owner: 'x', ttlMs: 0 }), /ttlMs/);
  } finally { cleanup(dir); }
});

test('heartbeat refreshes heartbeatAt; only the owner can heartbeat', () => {
  const { store, dir } = fresh();
  try {
    const lock = store.locks.acquire({ scope: 'file', target: 'src/a.ts', owner: 'codex', ttlMs: 60_000 });
    const hb = store.locks.heartbeat(lock.id, 'codex');
    assert.equal(hb.id, lock.id);
    assert.ok(Date.parse(hb.heartbeatAt) >= Date.parse(lock.heartbeatAt));

    assert.throws(() => store.locks.heartbeat(lock.id, 'claude-code'), /held by codex/);
  } finally { cleanup(dir); }
});

test('release verifies ownership — cannot delete another agent’s lock', () => {
  const { store, dir } = fresh();
  try {
    const lock = store.locks.acquire({ scope: 'file', target: 'src/b.ts', owner: 'codex' });
    assert.throws(() => store.locks.release(lock.id, 'claude-code'), /held by codex/);
    assert.equal(store.locks.list().length, 1); // still held
  } finally { cleanup(dir); }
});

test('conflictCheck detects file and directory conflicts', () => {
  const { store, dir } = fresh();
  try {
    store.locks.acquire({ scope: 'file', target: 'src/store.ts', owner: 'codex' });
    store.locks.acquire({ scope: 'directory', target: 'src/a', owner: 'claude-code' });

    const sameFile = store.locks.conflictCheck('file', 'src/store.ts');
    assert.equal(sameFile.length, 1);
    assert.equal(sameFile[0].owner, 'codex');

    // directory lock covers the file target under its subtree
    const sameDir = store.locks.conflictCheck('directory', 'src/a/b.ts');
    assert.equal(sameDir.length, 1);
    assert.equal(sameDir[0].owner, 'claude-code');

    // different scope does not conflict
    const otherScope = store.locks.conflictCheck('memory', 'src/store.ts');
    assert.equal(otherScope.length, 0);
  } finally { cleanup(dir); }
});

test('sweep deletes expired locks, keeps live ones', () => {
  const { store, dir } = fresh();
  try {
    const expired = store.locks.acquire({ scope: 'file', target: 'stale.ts', owner: 'codex', ttlMs: 1 });
    const live = store.locks.acquire({ scope: 'file', target: 'live.ts', owner: 'codex', ttlMs: 60_000 });
    // wait past expiry of the 1ms lock
    const until = Date.now() + 5;
    while (Date.now() < until) { /* busy wait */ }
    const deleted = store.locks.sweep();
    assert.ok(deleted.includes(expired.id));
    assert.ok(!deleted.includes(live.id));
    assert.equal(store.locks.list().length, 1);
  } finally { cleanup(dir); }
});

test('isLockExpired + lockConflictsWith match docs', () => {
  const now = Date.parse('2026-12-24T08:00:00.000Z');
  const rec = { id: 'lock-aaaaaaaa-bbbbbbbbbbbb', scope: 'file' as const, target: 'x', owner: 'o', acquiredAt: '', heartbeatAt: '2026-12-24T08:00:00.000Z', ttlMs: 1000 };
  assert.equal(isLockExpired(rec, now + 2000), true);
  assert.equal(isLockExpired(rec, now + 500), false);
  assert.equal(lockConflictsWith({ ...rec, scope: 'file', target: 'x' }, 'file', 'x'), true);
  assert.equal(lockConflictsWith({ ...rec, scope: 'file', target: 'x' }, 'file', 'y'), false);
  assert.equal(lockConflictsWith({ ...rec, scope: 'directory', target: 'src/a' }, 'directory', 'src/a/b.ts'), true);
  assert.equal(lockConflictsWith({ ...rec, scope: 'directory', target: 'src/a' }, 'directory', 'src/x.ts'), false);
});

test('release of a nonexistent lock throws', () => {
  const { store, dir } = fresh();
  try {
    assert.throws(() => store.locks.release('lock-aaaaaaaa-bbbbbbbbbbbb', 'codex'), /No lock found/);
  } finally { cleanup(dir); }
});

test('BUG-008: second acquire of an actively locked target is rejected (any owner)', () => {
  const { store, dir } = fresh();
  try {
    store.locks.acquire({ scope: 'file', target: 'docs/shared.md', owner: 'codex' });
    assert.throws(
      () => store.locks.acquire({ scope: 'file', target: 'docs/shared.md', owner: 'claude-code' }),
      /already locked by codex/,
    );
    // Even the same owner gets a fresh exclusive lock refused (exclusive scope).
    assert.throws(
      () => store.locks.acquire({ scope: 'file', target: 'docs/shared.md', owner: 'codex' }),
      /already locked by codex/,
    );
    const active = store.locks.list();
    assert.equal(active.length, 1); // only the original lock remains
    assert.equal(active[0].owner, 'codex');
    // A different target is unaffected.
    store.locks.acquire({ scope: 'file', target: 'docs/other.md', owner: 'claude-code' });
    assert.equal(store.locks.list().length, 2);
  } finally { cleanup(dir); }
});

test('BUG-008: expired locks do not block re-acquire', () => {
  const { store, dir } = fresh();
  try {
    store.locks.acquire({ scope: 'file', target: 'docs/stale.md', owner: 'codex', ttlMs: 1 });
    const until = Date.now() + 20;
    while (Date.now() < until) { /* busy wait past expiry */ }
    const rec = store.locks.acquire({ scope: 'file', target: 'docs/stale.md', owner: 'claude-code' });
    assert.equal(rec.owner, 'claude-code');
  } finally { cleanup(dir); }
});

test('BUG-009: backslash spelling of the same file conflicts and blocks acquire', () => {
  const { store, dir } = fresh();
  try {
    const lock = store.locks.acquire({ scope: 'file', target: 'docs/Shared.md', owner: 'codex' });
    const conflicts = store.locks.conflictCheck('file', 'docs\\Shared.md');
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].id, lock.id);
    assert.throws(
      () => store.locks.acquire({ scope: 'file', target: 'docs\\Shared.md', owner: 'claude-code' }),
      /already locked by codex/,
    );
    // Pure-function level: separators normalized on every platform.
    assert.equal(lockConflictsWith({ ...lock, scope: 'file', target: 'docs/Shared.md' }, 'file', 'docs\\Shared.md'), true);
    assert.equal(lockConflictsWith({ ...lock, scope: 'file', target: 'docs/Shared.md' }, 'file', './docs//Shared.md'), true);
  } finally { cleanup(dir); }
});

test('BUG-009: case-variant spelling conflicts on Windows; memory ids stay case-sensitive', () => {
  const { store, dir } = fresh();
  try {
    if (process.platform === 'win32') {
      const lock = store.locks.acquire({ scope: 'file', target: 'docs/Shared.md', owner: 'codex' });
      const conflicts = store.locks.conflictCheck('file', 'DOCS/shared.md');
      assert.equal(conflicts.length, 1);
      assert.equal(conflicts[0].id, lock.id);
      assert.equal(
        lockConflictsWith({ ...lock, scope: 'file', target: 'docs/Shared.md' }, 'file', 'DOCS/SHARED.MD'),
        true,
      );
    }
    // Memory scope is identifiers, not paths: case variants are independent
    // on every platform.
    store.locks.acquire({ scope: 'memory', target: 'AbcId', owner: 'codex' });
    assert.equal(store.locks.conflictCheck('memory', 'abcid').length, 0);
    assert.equal(store.locks.conflictCheck('memory', 'AbcId').length, 1);
  } finally { cleanup(dir); }
});
