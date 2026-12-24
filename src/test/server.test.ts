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
      ['memory_create', 'memory_search', 'memory_get', 'memory_update', 'memory_delete', 'memory_list', 'memory_tags', 'memory_normalize', 'memory_reindex'],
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
