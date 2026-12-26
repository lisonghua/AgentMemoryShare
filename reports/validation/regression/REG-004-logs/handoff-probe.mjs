import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = fileURLToPath(new URL('.', import.meta.url));
const cliPaths = {
  candidate: resolve('dist/index.js'),
  'REG-003-intermediate': join(run, 'intermediate/dist/index.js'),
  'REG-002': 'D:/tmp/agentmemoryshare-REG-003/previous/dist/index.js',
  'REG-001-report': 'D:/tmp/agentmemoryshare-REG-002/previous/dist/index.js',
};
const env = { ...process.env, TEMP: join(run, 'os-temp'), TMP: join(run, 'os-temp') };
delete env.MEMORY_MCP_ROOT;
const fields = ['completed', 'open', 'files', 'next'];
const results = [];
let commands;
let root;
function call(version, ...args) {
  const started = new Date().toISOString();
  const result = spawnSync(process.execPath, [cliPaths[version], 'handoff', ...args, '--root', root],
    { cwd: root, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  commands.push({ version, command: ['node', 'dist/index.js', 'handoff', ...args, '--root', '<FIXTURE>'],
    started, ended: new Date().toISOString(), exit: result.status, stdout: result.stdout, stderr: result.stderr });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const inspect = version => ({
  current: JSON.parse(call(version, 'read', '--json')).data,
  history: JSON.parse(call(version, 'history', '--json')).data[0],
});
function phaseChecks(expected, ...phases) {
  for (const phase of phases) for (const record of [phase.current, phase.history]) {
    assert.deepEqual(record.sections, expected);
  }
}
function scenario(id, description, exercise) {
  const started = new Date().toISOString();
  root = mkdtempSync(join(run, id + '-'));
  commands = [];
  const evidence = {};
  let status = 'PASS';
  let error;
  try { exercise(evidence); } catch (err) { status = 'FAIL'; error = err.message; }
  results.push({ id, description, status, started, ended: new Date().toISOString(), evidence, commands, error });
  console.log(`${id} ${status}${error ? '\n' + error : ''}`);
}
const empties = Object.fromEntries(fields.map(field => [field, []]));
const snapshot = () => readFileSync(join(root, '.agentmemory/handoffs/current.md'), 'utf8');
function createFiles() {
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs/keep.txt'), 'Fixture item');
  writeFileSync(join(root, '（暂无）'), 'A real file');
}
scenario('D05', 'Fresh handoff with no list values', evidence => {
  call('candidate', 'create', '--agent', 'codex', '--state', 'No list values supplied');
  evidence.before = inspect('candidate');
  call('candidate', 'update', '--status', 'paused');
  evidence.after = inspect('candidate');
  phaseChecks({ currentState: 'No list values supplied', ...empties }, evidence.before, evidence.after);
  assert.equal(evidence.after.current.status, 'paused');
});
scenario('D01', 'Ordinary list item and narrative survive status-only update', evidence => {
  createFiles();
  call('candidate', 'create', '--agent', 'codex', '--state', 'Ordinary note', '--files', 'docs/keep.txt');
  evidence.before = inspect('candidate');
  call('candidate', 'update', '--status', 'paused');
  evidence.after = inspect('candidate');
  phaseChecks({ currentState: 'Ordinary note', ...empties, files: ['docs/keep.txt'] }, evidence.before, evidence.after);
});
scenario('LEGACY-EMPTY', 'REG-002 reproduction with old CLI generating placeholder-encoded empty sections', evidence => {
  call('REG-001-report', 'create', '--agent', 'codex');
  evidence.old = inspect('REG-001-report');
  evidence.diskBefore = snapshot();
  assert.match(evidence.diskBefore, /^- （暂无）$/m);
  evidence.upgrade = inspect('candidate');
  evidence.diskAfterRead = snapshot();
  call('candidate', 'update', '--status', 'paused');
  evidence.diskAfterUpdate = snapshot();
  evidence.after = inspect('candidate');
  assert.equal(evidence.diskBefore, evidence.diskAfterRead);
  assert.match(evidence.diskAfterUpdate, /^formatVersion: 2$/m);
  phaseChecks({ currentState: '', ...empties }, evidence.old, evidence.upgrade, evidence.after);
});
for (const [version, label] of [['candidate', 'D06'], ['REG-002', 'UPGRADE-D06'], ['REG-003-intermediate', 'UPGRADE-REG-003']]) {
  for (const files of [['（暂无）', 'docs/keep.txt'], ['（暂无）']]) {
    scenario(label + (files.length === 1 ? '-SOLE' : '-MIXED'), 'Explicit placeholder-identical text and files from ' + version, evidence => {
      createFiles();
      call(version, 'create', '--agent', 'codex', '--state', '（未填写）', '--files', files.join(','));
      evidence.producer = inspect(version);
      evidence.diskBefore = snapshot();
      const expected = { currentState: '（未填写）', ...empties, files };
      phaseChecks(expected, evidence.producer);
      evidence.upgrade = inspect('candidate');
      evidence.diskAfterRead = snapshot();
      call('candidate', 'update', '--status', 'paused');
      evidence.after = inspect('candidate');
      evidence.diskAfterUpdate = snapshot();
      assert.equal(evidence.diskAfterRead, evidence.diskBefore);
      assert.match(evidence.diskAfterUpdate, /^formatVersion: 2$/m);
      phaseChecks(expected, evidence.upgrade, evidence.after);
    });
  }
}
scenario('UPGRADE-REG-003-FULL-LISTS', 'Explicit placeholder items in a version-marked full-list snapshot survive upgrade', evidence => {
  createFiles();
  const completed = ['（暂无）'];
  const open = ['currently blocked'];
  const files = ['（暂无）'];
  const next = ['resume this task'];
  call('REG-003-intermediate', 'create', '--agent', 'codex', '--state', '（未填写）',
    '--completed', completed.join(','), '--open', open.join(','), '--files', files.join(','), '--next', next.join(','));
  evidence.producer = inspect('REG-003-intermediate');
  const expected = { currentState: '（未填写）', completed, open, files, next };
  phaseChecks(expected, evidence.producer);
  evidence.diskBefore = snapshot();
  evidence.upgrade = inspect('candidate');
  evidence.diskAfterRead = snapshot();
  call('candidate', 'update', '--status', 'paused');
  evidence.after = inspect('candidate');
  evidence.diskAfterUpdate = snapshot();
  assert.equal(evidence.diskBefore, evidence.diskAfterRead);
  assert.match(evidence.diskAfterUpdate, /^formatVersion: 2$/m);
  phaseChecks(expected, evidence.upgrade, evidence.after);
});
writeFileSync(join(run, 'handoff-results.json'), JSON.stringify({ cliPaths, results }, null, 2) + '\n');
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
