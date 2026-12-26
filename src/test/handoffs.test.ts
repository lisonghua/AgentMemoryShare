import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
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

test('BUG-007: empty lists round-trip as [] in current and history (placeholder is not data)', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({ agent: 'codex', currentState: 'No list values supplied' });
    const h = store.handoffs.read();
    assert.ok(h);
    assert.deepEqual(h.sections.completed, []);
    assert.deepEqual(h.sections.open, []);
    assert.deepEqual(h.sections.files, []);
    assert.deepEqual(h.sections.next, []);
    const history = store.handoffs.history(10);
    assert.equal(history.length, 1);
    assert.deepEqual(history[0].sections.completed, []);
    assert.deepEqual(history[0].sections.next, []);
    // The file itself carries no placeholder item (BUG-019): empty
    // sections are blank, so real items named '（暂无）' stay unambiguous.
    const text = readFileSync(join(dir, '.agentmemory', 'handoffs', 'current.md'), 'utf8');
    assert.ok(!text.includes('- （暂无）'), text);
    // And after a status-only update, still [].
    store.handoffs.update({ status: 'paused' });
    const after = store.handoffs.read();
    assert.ok(after);
    assert.deepEqual(after.sections.files, []);
    assert.equal(after.status, 'paused');
  } finally { cleanup(dir); }
});

test('BUG-006: unknown ## headings inside currentState narrative are preserved verbatim', () => {
  const { store, dir } = fresh();
  try {
    const state = '第一段内容\n\n## 风险记录\n\n需要保持此段';
    store.handoffs.create({ agent: 'codex', currentState: state });
    const h = store.handoffs.read();
    assert.ok(h);
    assert.equal(h.sections.currentState, state);
    // A status-only update must not truncate the narrative either.
    store.handoffs.update({ status: 'paused' });
    const after = store.handoffs.read();
    assert.ok(after);
    assert.equal(after.sections.currentState, state);
    assert.equal(after.status, 'paused');
    // History snapshot carries it too.
    const history = store.handoffs.history(10);
    assert.equal(history[0].sections.currentState, state);
  } finally { cleanup(dir); }
});

test('BUG-005: malformed frontmatter snapshot is diagnosed; update refuses and preserves bytes', () => {
  const { store, dir } = fresh();
  try {
    store.handoffs.create({ agent: 'codex', currentState: 'original session state' });
    const currentFile = join(dir, '.agentmemory', 'handoffs', 'current.md');
    const corrupt = '---\nagent: codex\nstatus: in-progress\n\noriginal session state without closing fence\n';
    writeFileSync(currentFile, corrupt);
    assert.throws(() => store.handoffs.read(), /Malformed handoff snapshot/);
    assert.throws(() => store.handoffs.update({ status: 'paused' }), /Malformed handoff snapshot/);
    assert.equal(readFileSync(currentFile, 'utf8'), corrupt); // bytes untouched
  } finally { cleanup(dir); }
});

test('BUG-019: explicit content identical to the old placeholders round-trips verbatim', () => {
  const { store, dir } = fresh();
  try {
    const h = store.handoffs.create({
      agent: 'codex',
      currentState: '（未填写）',
      completed: ['（暂无）'],
      open: ['(暂无)'],
      files: ['（暂无）', 'docs/keep.txt'],
      next: ['（未填写）'],
    });
    assert.equal(h.sections.currentState, '（未填写）');

    const read = store.handoffs.read();
    assert.ok(read);
    assert.equal(read.sections.currentState, '（未填写）');
    assert.deepEqual(read.sections.completed, ['（暂无）']);
    assert.deepEqual(read.sections.open, ['(暂无)']);
    assert.deepEqual(read.sections.files, ['（暂无）', 'docs/keep.txt']);
    assert.deepEqual(read.sections.next, ['（未填写）']);

    const history = store.handoffs.history(10);
    assert.equal(history[0].sections.currentState, '（未填写）');
    assert.deepEqual(history[0].sections.files, ['（暂无）', 'docs/keep.txt']);

    // A status-only update must not drop the real items either.
    store.handoffs.update({ status: 'paused' });
    const after = store.handoffs.read();
    assert.ok(after);
    assert.equal(after.sections.currentState, '（未填写）');
    assert.deepEqual(after.sections.files, ['（暂无）', 'docs/keep.txt']);
    assert.match(
      readFileSync(join(dir, '.agentmemory', 'handoffs', 'current.md'), 'utf8'),
      /^- （暂无）$/m,
    );
  } finally { cleanup(dir); }
});

const LEGACY_EMPTY_SNAPSHOT = [
  '---',
  'agent: codex',
  'timestamp: "2026-12-25T08:16:14.179Z"',
  'status: "in-progress"',
  '---',
  '',
  '## 当前状态',
  '（未填写）',
  '',
  '## 已完成',
  '- （暂无）',
  '',
  '## 未完成',
  '- （暂无）',
  '',
  '## 修改文件',
  '- （暂无）',
  '',
  '## 下一步',
  '- （暂无）',
  '',
].join('\n');

test('BUG-007 (REG-002): legacy snapshot with placeholder-encoded empties still reads as empty after upgrade', () => {
  const { store, dir } = fresh();
  try {
    const hoDir = join(dir, '.agentmemory', 'handoffs');
    const histDir = join(hoDir, 'history');
    mkdirSync(histDir, { recursive: true });
    writeFileSync(join(hoDir, 'current.md'), LEGACY_EMPTY_SNAPSHOT);
    writeFileSync(join(histDir, '2026-12-25T08-16-14-179Z.md'), LEGACY_EMPTY_SNAPSHOT);

    const h = store.handoffs.read();
    assert.ok(h);
    assert.equal(h.sections.currentState, '');
    assert.deepEqual(h.sections.completed, []);
    assert.deepEqual(h.sections.open, []);
    assert.deepEqual(h.sections.files, []);
    assert.deepEqual(h.sections.next, []);

    const history = store.handoffs.history(10);
    assert.equal(history.length, 1);
    assert.equal(history[0].sections.currentState, '');
    assert.deepEqual(history[0].sections.completed, []);
    assert.deepEqual(history[0].sections.files, []);

    // A status-only update re-serializes as the new format and stays empty.
    store.handoffs.update({ status: 'paused' });
    const after = store.handoffs.read();
    assert.ok(after);
    assert.equal(after.sections.currentState, '');
    assert.deepEqual(after.sections.completed, []);
    assert.deepEqual(after.sections.files, []);
    const text = readFileSync(join(hoDir, 'current.md'), 'utf8');
    assert.match(text, /^formatVersion: 2$/m);
    assert.ok(!text.includes('- （暂无）'), text);
  } finally { cleanup(dir); }
});

test('BUG-007/BUG-019 boundary: legacy placeholder among real items is kept; new sole placeholder item round-trips', () => {
  const { store, dir } = fresh();
  try {
    const hoDir = join(dir, '.agentmemory', 'handoffs');
    mkdirSync(hoDir, { recursive: true });
    // A legacy file whose list has a placeholder-named real item alongside
    // other items (explicit input to an old serializer): no data loss.
    const legacyMixed = [
      '---',
      'agent: codex',
      'timestamp: "2026-12-25T08:16:14.179Z"',
      'status: "in-progress"',
      '---',
      '',
      '## 当前状态',
      'working',
      '',
      '## 已完成',
      '- （暂无）',
      '- docs/keep.txt',
      '',
    ].join('\n');
    writeFileSync(join(hoDir, 'current.md'), legacyMixed);
    const legacy = store.handoffs.read();
    assert.ok(legacy);
    assert.deepEqual(legacy.sections.completed, ['（暂无）', 'docs/keep.txt']);

    // A sole placeholder-named item created by the current serializer is
    // version-marked and round-trips literally (unlike the legacy encoding).
    store.handoffs.create({ agent: 'codex', currentState: 'x', files: ['（暂无）'] });
    const created = store.handoffs.read();
    assert.ok(created);
    assert.deepEqual(created.sections.files, ['（暂无）']);
    assert.match(readFileSync(join(hoDir, 'current.md'), 'utf8'), /^formatVersion: 2$/m);
    const history = store.handoffs.history(10);
    assert.deepEqual(history[0].sections.files, ['（暂无）']);
  } finally { cleanup(dir); }
});

test('BUG-019 (REG-003): unmarked blank-format snapshot with explicit placeholder-identical content survives upgrade', () => {
  const { store, dir } = fresh();
  try {
    const hoDir = join(dir, '.agentmemory', 'handoffs');
    const histDir = join(hoDir, 'history');
    mkdirSync(histDir, { recursive: true });
    const current = join(hoDir, 'current.md');
    const histFile = join(histDir, '2026-12-25T08-16-14-179Z.md');
    // Bytes as written by the intermediate blank-section serializer
    // (no formatVersion marker): explicit state and files, other lists blank.
    const blankFormat = (filesLines: string[]): string => [
      '---',
      'agent: codex',
      'timestamp: "2026-12-25T08:16:14.179Z"',
      'status: "in-progress"',
      '---',
      '',
      '## 当前状态',
      '（未填写）',
      '',
      '## 已完成',
      '',
      '',
      '## 未完成',
      '',
      '',
      '## 修改文件',
      ...filesLines,
      '',
      '## 下一步',
      '',
      '',
    ].join('\n');

    for (const [lines, expectedFiles] of [
      [['- （暂无）'], ['（暂无）']],
      [['- （暂无）', '- docs/keep.txt'], ['（暂无）', 'docs/keep.txt']],
    ] as Array<[string[], string[]]>) {
      const text = blankFormat(lines);
      writeFileSync(current, text);
      writeFileSync(histFile, text);

      const before = store.handoffs.read();
      assert.ok(before);
      assert.equal(before.sections.currentState, '（未填写）');
      assert.deepEqual(before.sections.files, expectedFiles);
      assert.deepEqual(before.sections.completed, []);
      const history = store.handoffs.history(10);
      assert.equal(history[0].sections.currentState, '（未填写）');
      assert.deepEqual(history[0].sections.files, expectedFiles);
      assert.equal(readFileSync(current, 'utf8'), text); // read does not rewrite

      store.handoffs.update({ status: 'paused' });
      const after = store.handoffs.read();
      assert.ok(after);
      assert.equal(after.sections.currentState, '（未填写）');
      assert.deepEqual(after.sections.files, expectedFiles);
      assert.match(readFileSync(current, 'utf8'), /^formatVersion: 2$/m);
    }
  } finally { cleanup(dir); }
});

test('BUG-007: placeholder-era partial snapshot (no blank sections) still reads lone placeholders as empty', () => {
  const { store, dir } = fresh();
  try {
    const hoDir = join(dir, '.agentmemory', 'handoffs');
    mkdirSync(hoDir, { recursive: true });
    // Placeholder-era bytes with only files filled: every section is
    // non-blank (empties are lone placeholders), the legacy signature.
    const legacyPartial = [
      '---',
      'agent: codex',
      'timestamp: "2026-12-25T08:16:14.179Z"',
      'status: "in-progress"',
      '---',
      '',
      '## 当前状态',
      'working',
      '',
      '## 已完成',
      '- （暂无）',
      '',
      '## 未完成',
      '- （暂无）',
      '',
      '## 修改文件',
      '- docs/keep.txt',
      '',
      '## 下一步',
      '- （暂无）',
      '',
    ].join('\n');
    const current = join(hoDir, 'current.md');
    writeFileSync(current, legacyPartial);

    const h = store.handoffs.read();
    assert.ok(h);
    assert.equal(h.sections.currentState, 'working');
    assert.deepEqual(h.sections.completed, []);
    assert.deepEqual(h.sections.open, []);
    assert.deepEqual(h.sections.files, ['docs/keep.txt']);
    assert.deepEqual(h.sections.next, []);

    store.handoffs.update({ status: 'paused' });
    const after = store.handoffs.read();
    assert.ok(after);
    assert.deepEqual(after.sections.completed, []);
    assert.deepEqual(after.sections.files, ['docs/keep.txt']);
    assert.match(readFileSync(current, 'utf8'), /^formatVersion: 2$/m);
  } finally { cleanup(dir); }
});
