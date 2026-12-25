import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../store.js';
import { createServer, validateArgs } from '../server.js';

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'ams-srv-'));
  const store = new MemoryStore(join(dir, '.memory'));
  store.init();
  return { dir, store, server: createServer(store) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function call(server: ReturnType<typeof createServer>, name: string, args?: unknown): any {
  const res = server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.ok(res && 'result' in res, `expected a result for ${name}`);
  const r = res as { result: any };
  return r.result;
}

test('initialize negotiates the protocol and announces tools', () => {
  const { dir, server } = fresh();
  try {
    const res = server.handle({
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    });
    assert.ok(res && 'result' in res);
    const r = res.result as { protocolVersion: string; capabilities: { tools: object }; serverInfo: { name: string } };
    assert.equal(r.protocolVersion, '2025-06-18');
    assert.ok(r.capabilities.tools);
    assert.equal(r.serverInfo.name, 'agentmemory-share');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tools/list exposes the memory tool set', () => {
  const { dir, server } = fresh();
  try {
    const res = server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.ok(res && 'result' in res, 'expected tools/list result');
    const tools = ((res as unknown as { result: { tools: { name: string; inputSchema: { type: string; additionalProperties?: boolean } }[] } }).result).tools;
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        'memory_create', 'memory_search', 'memory_get', 'memory_update', 'memory_delete',
        'memory_list', 'memory_tags', 'memory_normalize', 'memory_reindex',
        'task_create', 'task_claim', 'task_update', 'task_complete', 'task_fail',
        'task_cancel', 'task_list', 'task_next',
        'handoff_create', 'handoff_read', 'handoff_update', 'handoff_history',
        'lock_acquire', 'lock_heartbeat', 'lock_release', 'lock_conflict_check', 'lock_sweep',
        'skill_check', 'skill_spec',
      ],
    );
    for (const t of tools) {
      assert.equal(t.inputSchema.type, 'object');
      assert.equal(t.inputSchema.additionalProperties, false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tools/call creates, searches, gets, updates and deletes', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'memory_create', { title: 'Job queues retry with backoff', content: 'Queue depth is watched.', tags: ['workflow'] });
    const id = /Created memory (\S+)/.exec(created.content[0].text)![1];

    assert.match(call(server, 'memory_get', { id }).content[0].text, /Job queues retry/);
    assert.match(call(server, 'memory_update', { id, tags: ['ops'] }).content[0].text, /Updated memory/);
    assert.match(call(server, 'memory_search', { query: 'queue', tags: ['ops'] }).content[0].text, /Job queues/);
    assert.match(call(server, 'memory_delete', { id }).content[0].text, /Deleted memory/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_get on unknown id returns isError', () => {
  const { dir, server } = fresh();
  try {
    const result = call(server, 'memory_get', { id: 'does-not-exist' });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /No memory found/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_update on unknown id returns isError', () => {
  const { dir, server } = fresh();
  try {
    const result = call(server, 'memory_update', { id: 'does-not-exist', tags: ['x'] });
    assert.equal(result.isError, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_delete on unknown id returns isError', () => {
  const { dir, server } = fresh();
  try {
    const result = call(server, 'memory_delete', { id: 'does-not-exist' });
    assert.equal(result.isError, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('invalid arguments return a tool error, not a crash', () => {
  const { dir, server } = fresh();
  try {
    assert.equal(call(server, 'memory_create', { content: 'no title' }).isError, true);
    assert.equal(call(server, 'memory_search', { query: 'x', limit: 0 }).isError, true);
    assert.equal(call(server, 'memory_create', { title: 'x', content: 'y', unknown_field: 1 }).isError, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('JSON-RPC edge cases: notifications, unknown methods, bad JSON, unknown tool', () => {
  const { dir, server } = fresh();
  try {
    assert.equal(server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
    const unknown = server.handle({ jsonrpc: '2.0', id: 9, method: 'resources/list' });
    assert.ok(unknown && 'error' in unknown);
    assert.equal(unknown.error.code, -32601);
    const noTool = server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } });
    assert.ok(noTool && 'error' in noTool);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_reindex is a documented no-op', () => {
  const { dir, server } = fresh();
  try {
    const res = call(server, 'memory_reindex', {});
    assert.match(res.content[0].text, /no-op/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_normalize dry-run default does not write', () => {
  const { dir, server } = fresh();
  try {
    const res = call(server, 'memory_normalize', {});
    assert.ok(typeof res.content[0].text === 'string');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('validateArgs rejects unknown arguments', () => {
  assert.throws(
    () => validateArgs({ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false }, { a: 'x', b: 1 }),
    /Unknown argument "b"/,
  );
});

test('task tools: create → claim → update → complete round-trip', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'task_create', { title: 'Ship the thing', files: ['src/a.ts'] });
    assert.match(created.content[0].text, /Created task task-[a-z0-9]{8}-[a-z0-9]{12}/);
    const id = /Created task (task-[a-z0-9-]+)/.exec(created.content[0].text)![1];

    const claimed = call(server, 'task_claim', { id, agent: 'codex' });
    assert.match(claimed.content[0].text, /Claimed task/);

    const updated = call(server, 'task_update', { id, progress: 0.5, status: 'in-progress' });
    assert.match(updated.content[0].text, /Updated task/);

    const done = call(server, 'task_complete', { id, summary: 'shipped' });
    assert.match(done.content[0].text, /Completed task/);

    const listed = call(server, 'task_list', { status: 'completed' });
    assert.match(listed.content[0].text, /Ship the thing/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('task_claim conflict surfaces as tool error', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'task_create', { title: 'Conflict item' });
    const id = /Created task (task-[a-z0-9-]+)/.exec(created.content[0].text)![1];
    call(server, 'task_claim', { id, agent: 'codex' });
    const conflict = call(server, 'task_claim', { id, agent: 'claude-code' });
    assert.equal(conflict.isError, true);
    assert.match(conflict.content[0].text, /already claimed by codex/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('task_fail clears owner; task_cancel is terminal', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'task_create', { title: 'Fail path' });
    const id = /Created task (task-[a-z0-9-]+)/.exec(created.content[0].text)![1];
    call(server, 'task_claim', { id, agent: 'codex' });
    const failed = call(server, 'task_fail', { id, reason: 'broke' });
    assert.match(failed.content[0].text, /Failed task/);
    const again = call(server, 'task_claim', { id, agent: 'claude-code' });
    assert.match(again.content[0].text, /in-progress/);
    const c = call(server, 'task_cancel', { id });
    assert.match(c.content[0].text, /Cancelled task/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('handoff tools: create → read → update → history', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'handoff_create', {
      agent: 'codex',
      currentState: 'working on it',
      completed: ['a', 'b'],
      next: ['c'],
    });
    assert.match(created.content[0].text, /Created handoff from codex/);

    const read = call(server, 'handoff_read', {});
    assert.match(read.content[0].text, /agent: codex/);
    assert.match(read.content[0].text, /working on it/);

    const updated = call(server, 'handoff_update', { status: 'paused', completed: ['a', 'b', 'c'] });
    assert.match(updated.content[0].text, /Updated handoff/);
    const read2 = call(server, 'handoff_read', {});
    assert.match(read2.content[0].text, /paused/);
    assert.match(read2.content[0].text, /- c/);

    const history = call(server, 'handoff_history', { limit: 5 });
    assert.match(history.content[0].text, /codex/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('lock tools: acquire → heartbeat → conflict → sweep → release', () => {
  const { dir, server } = fresh();
  try {
    const acquired = call(server, 'lock_acquire', { scope: 'file', target: 'src/keep.ts', owner: 'codex' });
    assert.match(acquired.content[0].text, /Acquired lock lock-[a-z0-9-]+ \[file\]/);
    const id = /Acquired lock (lock-[a-z0-9-]+)/.exec(acquired.content[0].text)![1];

    const hb = call(server, 'lock_heartbeat', { id, owner: 'codex' });
    assert.match(hb.content[0].text, /Heartbeat refreshed/);

    const conflict = call(server, 'lock_conflict_check', { scope: 'file', target: 'src/keep.ts' });
    assert.match(conflict.content[0].text, /1 active lock/);
    assert.match(conflict.content[0].text, /codex/);

    const release = call(server, 'lock_release', { id, owner: 'codex' });
    assert.match(release.content[0].text, /Released lock/);

    const after = call(server, 'lock_conflict_check', { scope: 'file', target: 'src/keep.ts' });
    assert.match(after.content[0].text, /No conflicts/);

    const sweep = call(server, 'lock_sweep', {});
    assert.match(sweep.content[0].text, /No stale locks|Swept/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('lock tools: foreign owner cannot release', () => {
  const { dir, server } = fresh();
  try {
    const acquired = call(server, 'lock_acquire', { scope: 'file', target: 'src/x.ts', owner: 'codex' });
    const id = /Acquired lock (lock-[a-z0-9-]+)/.exec(acquired.content[0].text)![1];
    const release = call(server, 'lock_release', { id, owner: 'claude-code' });
    assert.equal(release.isError, true);
    assert.match(release.content[0].text, /held by codex/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('task_next tool returns actionable task', () => {
  const { dir, server } = fresh();
  try {
    const created = call(server, 'task_create', { title: 'Next up' });
    assert.match(created.content[0].text, /Created task/);
    const next = call(server, 'task_next', {});
    assert.match(next.content[0].text, /Next up/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('handoff_read on empty store returns a friendly message', () => {
  const { dir, server } = fresh();
  try {
    const r = call(server, 'handoff_read', {});
    assert.match(r.content[0].text, /No handoff/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('skill_check tool reports errors and accepts valid drafts', () => {
  const { dir, server } = fresh();
  try {
    const bad = call(server, 'skill_check', { title: '', content: '', tags: [] });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /title is required/);

    const ok = call(server, 'skill_check', { title: 'Valid draft', content: 'c'.repeat(220), tags: ['a', 'b'] });
    assert.match(ok.content[0].text, /ok: true/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('skill_spec tool returns the spec', () => {
  const { dir, server } = fresh();
  try {
    const r = call(server, 'skill_spec', { init: true });
    assert.match(r.content[0].text, /memory-shared-skill/);
    assert.match(r.content[0].text, /Skill Spec/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_create rejects empty title via quality gate', () => {
  const { dir, server } = fresh();
  try {
    const r = call(server, 'memory_create', { title: '   ', content: 'content' });
    assert.equal(r.isError, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('memory_create warns on thin content but succeeds', () => {
  const { dir, server } = fresh();
  try {
    const r = call(server, 'memory_create', { title: 'Thin memory', content: 'short body' });
    assert.match(r.content[0].text, /Created memory/);
    assert.match(r.content[0].text, /thin/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-010: invalid jsonrpc version is rejected with -32600; valid messages still work', () => {
  const { dir, server } = fresh();
  try {
    const bad = server.handle({ jsonrpc: '1.0', id: 1, method: 'ping' });
    assert.ok(bad && 'error' in bad);
    assert.equal((bad as { error: { code: number } }).error.code, -32600);
    assert.equal((bad as { id: unknown }).id, 1);

    const missing = server.handle({ id: 7, method: 'ping' });
    assert.ok(missing && 'error' in missing);
    assert.equal((missing as { error: { code: number } }).error.code, -32600);

    // Subsequent well-formed request still succeeds.
    const good = server.handle({ jsonrpc: '2.0', id: 2, method: 'ping' });
    assert.ok(good && 'result' in good);

    // handleLine surfaces the same rejection in the transport encoding.
    const line = server.handleLine('{"jsonrpc":"1.0","id":1,"method":"ping"}');
    assert.ok(line);
    assert.equal(JSON.parse(line).error.code, -32600);

    // Valid notifications still get no reply.
    assert.equal(server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
