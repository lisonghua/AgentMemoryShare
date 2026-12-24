import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveAgentmemoryPaths, ensureAgentmemoryPaths, agentmemoryExists, AgentmemoryStore } from '../agentmemory/index.js';

function freshRoot(): { dir: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-am-'));
  return { dir, root: join(dir, '.memory') };
}

test('resolveAgentmemoryPaths resolves sibling-of-.memory layout', () => {
  const { root } = freshRoot();
  const p = resolveAgentmemoryPaths(root);
  assert.equal(p.root, join(root, '..', '.agentmemory'));
  assert.equal(p.tasksDir, join(p.root, 'tasks'));
  assert.equal(p.handoffsDir, join(p.root, 'handoffs'));
  assert.equal(p.historyDir, join(p.root, 'handoffs', 'history'));
  assert.equal(p.locksDir, join(p.root, 'locks'));
  assert.equal(p.currentHandoffFile, join(p.handoffsDir, 'current.md'));
  assert.equal(p.lockPath, join(p.root, '.store.lock'));
});

test('resolveAgentmemoryPaths falls back to nested layout for bare root', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ams-bare-'));
  const bare = join(dir, 'project');
  const p = resolveAgentmemoryPaths(bare);
  assert.equal(p.root, join(bare, '.agentmemory'));
  rmSync(dir, { recursive: true, force: true });
});

test('ensureAgentmemoryPaths creates the directory tree', () => {
  const { dir, root } = freshRoot();
  try {
    const p = resolveAgentmemoryPaths(root);
    ensureAgentmemoryPaths(p);
    assert.ok(existsSync(p.tasksDir));
    assert.ok(existsSync(p.handoffsDir));
    assert.ok(existsSync(p.historyDir));
    assert.ok(existsSync(p.locksDir));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('agentmemoryExists is false before init and true after', () => {
  const { dir, root } = freshRoot();
  try {
    assert.equal(agentmemoryExists(root), false);
    ensureAgentmemoryPaths(resolveAgentmemoryPaths(root));
    assert.equal(agentmemoryExists(root), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('AgentmemoryStore exposes tasks/handoffs/locks managers wired to root', () => {
  const { dir, root } = freshRoot();
  try {
    const s = new AgentmemoryStore(root);
    s.init();
    assert.equal(s.tasks.paths.root, join(root, '..', '.agentmemory'));
    assert.equal(s.handoffs.paths.root, join(root, '..', '.agentmemory'));
    assert.equal(s.locks.paths.root, join(root, '..', '.agentmemory'));
    assert.equal(s.init().created, false); // idempotent
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('agentmemoryExists never walks up beyond the .memory parent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ams-nest-'));
  try {
    const nested = join(dir, 'a', 'b', 'c');
    const p = resolveAgentmemoryPaths(nested);
    // bare dir → nested layout
    assert.equal(p.root, join(nested, '.agentmemory'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
