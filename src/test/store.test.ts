import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStore } from '../store.js';
import { atomicWriteFile, acquireStoreLock } from '../file-utils.js';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname } from 'node:path';

function freshStore(): { store: MemoryStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ams-store-'));
  const store = new MemoryStore(join(dir, '.memory'));
  store.init();
  return { store, dir };
}

function cleanup(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

test('create + get round-trips content and metadata', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Use Postgres for persistence', content: 'choice', tags: ['Architecture', 'database', 'architecture'] });
    assert.deepEqual(mem.tags, ['architecture', 'database']);
    const got = store.get(mem.id);
    assert.equal(got?.title, 'Use Postgres for persistence');
    assert.match(got!.content, /choice/);
  } finally { cleanup(dir); }
});

test('CJK titles get distinct, human-readable ids (no untitled collapse)', () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create({ title: '决策一', content: 'first' });
    const b = store.create({ title: '决策二', content: 'second' });
    const c = store.create({ title: '架构决策记录', content: 'third' });
    assert.notEqual(a.id, b.id);
    assert.notEqual(a.id, c.id);
    assert.notEqual(b.id, c.id);
    assert.ok(a.id.includes('决策一'));
    assert.ok(c.id.includes('架构决策记录'));
  } finally { cleanup(dir); }
});

test('search finds CJK content (not just browse mode)', () => {
  const { store, dir } = freshStore();
  try {
    store.create({ title: '架构决策记录', content: 'Redis 缓存策略，TTL 30 分钟', tags: ['架构'] });
    store.create({ title: 'Frontend routing', content: 'no match here', tags: ['ui'] });
    const results = store.search('架构');
    assert.equal(results.length, 1);
    assert.equal(results[0].entry.title, '架构决策记录');
    assert.ok(results[0].score > 1);
  } finally { cleanup(dir); }
});

test('duplicate titles get distinct path ids, never colliding', () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create({ title: 'Setup', content: 'first' });
    const b = store.create({ title: 'Setup', content: 'second' });
    assert.notEqual(a.id, b.id);
    assert.equal(store.get(a.id)?.content, 'first');
    assert.equal(store.get(b.id)?.content, 'second');
  } finally { cleanup(dir); }
});

test('reserved Windows base names are neutralized', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'con', content: 'x' });
    assert.notEqual(mem.id, 'con');
    assert.ok(mem.id.startsWith('memory-con'));
  } finally { cleanup(dir); }
});

test('update changes fields, keeps path/id, refuses blank title', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Old', content: 'a', tags: ['t1'] });
    const updated = store.update(mem.id, { title: 'New', tags: ['t2'] });
    assert.equal(updated.title, 'New');
    assert.deepEqual(updated.tags, ['t2']);
    assert.equal(updated.id, mem.id);
    assert.equal(store.get(mem.id)?.title, 'New');
    assert.throws(() => store.update(mem.id, { title: '   ' }), /title/i);
  } finally { cleanup(dir); }
});

test('update preserves hand-added extra frontmatter fields', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Custom', content: 'body' });
    writeFileSync(join(store.root, mem.file),
      '---\ntitle: Custom\ntags: [x]\ncreated: "2026-01-01T00:00:00.000Z"\nupdated: "2026-01-01T00:00:00.000Z"\nowner: bob\n---\n\nbody\n');
    store.update(mem.id, { content: 'new body' });
    const text = readFileSync(join(store.root, mem.file), 'utf8');
    assert.match(text, /owner: \"bob\"/);
    assert.match(text, /new body/);
  } finally { cleanup(dir); }
});

test('no partial file left behind after a simulated crash mid-write', () => {
  const { store, dir } = freshStore();
  try {
    const target = join(store.root, 'memories', 'crash-target.md');
    writeFileSync(target, 'original content');
    assert.throws(() => atomicWriteFile(target, 'broken content', { crashAt: 'write' }));
    assert.equal(readFileSync(target, 'utf8'), 'original content');
  } finally { cleanup(dir); }
});

test('delete removes the memory; missing id returns false', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Temp', content: 'a' });
    assert.equal(store.delete(mem.id), true);
    assert.equal(store.get(mem.id), undefined);
    assert.equal(store.delete(mem.id), false);
  } finally { cleanup(dir); }
});

test('malformed frontmatter surfaces as a warning, not silent loss', () => {
  const { store, dir } = freshStore();
  try {
    writeFileSync(join(store.memoriesDir, 'broken.md'), '---\ntitle: [unclosed\n---\nbody\n');
    writeFileSync(join(store.memoriesDir, 'good.md'), '---\ntitle: Good\ntags: []\n---\nbody\n');
    const all = store.readAll();
    assert.equal(all.length, 1);
    assert.equal(store.lastErrors.length, 1);
    assert.match(store.lastErrors[0].error, /frontmatter/i);
  } finally { cleanup(dir); }
});

test('lock file prevents a stuck global store lock (release frees it)', () => {
  const { store, dir } = freshStore();
  try {
    const lock = acquireStoreLock(store.lockPath, { pollMs: 10, timeoutMs: 500 });
    lock.release();
    const lock2 = acquireStoreLock(store.lockPath, { pollMs: 10, timeoutMs: 500 });
    lock2.release();
  } finally { cleanup(dir); }
});

test('init idempotently reports created=false on second call', () => {
  const { store, dir } = freshStore();
  try {
    assert.equal(store.init().created, false); // memories exist already
  } finally { cleanup(dir); }
});

test('concurrent create in two processes never loses a memory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ams-race-'));
  const storeDir = join(dir, '.memory');
  const goFile = join(dir, 'go');
  const doneA = join(dir, 'done-A');
  const doneB = join(dir, 'done-B');
  const here = dirname(fileURLToPath(import.meta.url)); // <repo>/dist/test
  const storeJsUrl = pathToFileURL(join(here, '..', 'store.js')).href;

  const harness = `
import { MemoryStore } from ${JSON.stringify(storeJsUrl)};
import { existsSync, writeFileSync } from 'node:fs';
const me = process.argv[2];
const go = process.env.RACE_GO;
while (!existsSync(go)) await new Promise((r) => setTimeout(r, 5));
const store = new MemoryStore(process.env.RACE_STORE);
store.init();
const mem = store.create({ title: 'Race Title', content: 'from ' + me });
writeFileSync(me === 'A' ? process.env.RACE_DONE_A : process.env.RACE_DONE_B, mem.id);
`;
  const harnessPath = join(dir, 'harness.mjs');
  writeFileSync(harnessPath, harness);

  const runChild = (me: 'A' | 'B') => new Promise<void>((resolve) => {
    const child = spawn(process.execPath, [harnessPath, me], {
      stdio: 'ignore',
      env: {
        ...process.env,
        RACE_GO: goFile,
        RACE_STORE: storeDir,
        RACE_DONE_A: doneA,
        RACE_DONE_B: doneB,
      },
    });
    child.on('exit', () => resolve());
  });

  const a = runChild('A');
  const b = runChild('B');
  await new Promise((r) => setTimeout(r, 300));
  writeFileSync(goFile, 'go');
  await Promise.all([a, b]);

  const idA = readFileSync(doneA, 'utf8').trim();
  const idB = readFileSync(doneB, 'utf8').trim();
  assert.notEqual(idA, idB, `expected distinct ids, got ${idA} and ${idB}`);
  const store = new MemoryStore(storeDir);
  assert.ok(store.get(idA), 'memory from A must exist');
  assert.ok(store.get(idB), 'memory from B must exist');
  cleanup(dir);
});

test('BUG-016: next store write after a killed writer cleans its orphan temp, keeps live temps and content', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Interrupt me', content: 'Original fixture body' });
    const base = mem.file.split(/[\\/]/).pop();
    const orphan = join(store.memoriesDir, `.${base}.999999.abcdef012345.tmp`);
    const inFlight = join(store.memoriesDir, `.${base}.${process.pid}.abcdef012345.tmp`);
    writeFileSync(orphan, 'partial write from killed process');
    writeFileSync(inFlight, 'temp of a live writer');

    const updated = store.update(mem.id, { content: 'Write after real child process exit.' });
    assert.equal(updated.content, 'Write after real child process exit.');
    assert.equal(store.get(mem.id)?.content, 'Write after real child process exit.');
    assert.equal(existsSync(orphan), false); // dead writer's temp swept on lock acquisition
    assert.equal(existsSync(inFlight), true); // live writer's temp preserved
  } finally { cleanup(dir); }
});

test('BUG-018: next mutation after a crash mid-replacement restores the sole backup, then updates work', () => {
  const { store, dir } = freshStore();
  try {
    const mem = store.create({ title: 'Backup crash', content: 'Original fixture body' });
    const target = join(store.root, mem.file);
    const originalBytes = readFileSync(target);
    // Simulate the kill after rename(target -> .bak) completed (REG-001
    // BACKUP-CRASH post-crash state: target missing, dead-pid bak + tmp).
    const base = mem.file.split(/[\\/]/).pop();
    const bak = join(store.memoriesDir, `.${base}.999999.abcdef012345.bak`);
    const tmp = join(store.memoriesDir, `.${base}.999999.abcdef012345.tmp`);
    renameSync(target, bak);
    writeFileSync(tmp, 'partial replacement');

    // Read-only path does not take the lock, so recovery has not run yet.
    assert.equal(store.get(mem.id), undefined);

    // The next mutation takes the store lock; cleanup restores the backup
    // before the operation reads, so the original record is intact...
    store.create({ title: 'Unrelated write', content: 'trigger recovery' });
    assert.equal(store.get(mem.id)?.content, 'Original fixture body');
    assert.ok(readFileSync(target).equals(originalBytes)); // byte-identical restore
    assert.equal(existsSync(bak), false);
    assert.equal(existsSync(tmp), false);

    // ...and a normal update of the recovered memory succeeds.
    const updated = store.update(mem.id, { content: 'Recovery update' });
    assert.equal(updated.content, 'Recovery update');
    assert.equal(store.get(mem.id)?.content, 'Recovery update');
  } finally { cleanup(dir); }
});
