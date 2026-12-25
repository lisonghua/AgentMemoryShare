import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const run = 'D:/tmp/agentmemoryshare-REG-002';
const fixture = mkdtempSync(join(run, 'legacy-handoff-'));
const previous = join(run, 'previous', 'dist', 'index.js');
const current = resolve('dist/index.js');
const trace = [];
const env = { ...process.env, TEMP: join(run, 'os-temp'), TMP: join(run, 'os-temp') };
delete env.MEMORY_MCP_ROOT;
function cli(version, ...args) {
  const entry = { version, command: ['node', 'dist/index.js', ...args, '--root', '<FIXTURE>'], started: new Date().toISOString() };
  const result = spawnSync(process.execPath, [version === 'previous' ? previous : current, ...args, '--root', fixture],
    { cwd: fixture, env, encoding: 'utf8', timeout: 15000, windowsHide: true });
  Object.assign(entry, { ended: new Date().toISOString(), exit: result.status, stdout: result.stdout, stderr: result.stderr });
  trace.push(entry);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const content = version => JSON.parse(cli(version, 'handoff', 'read', '--json')).data.sections;
const history = version => JSON.parse(cli(version, 'handoff', 'history', '--json')).data[0].sections;
const fields = ['completed', 'open', 'files', 'next'];
const arrays = sections => Object.fromEntries(fields.map(field => [field, sections[field]]));

cli('previous', 'handoff', 'create', '--agent', 'codex');
const oldCurrent = arrays(content('previous'));
const oldHistory = arrays(history('previous'));
for (const field of fields) {
  assert.deepEqual(oldCurrent[field], []);
  assert.deepEqual(oldHistory[field], []);
}
const snapshot = join(fixture, '.agentmemory', 'handoffs', 'current.md');
const before = readFileSync(snapshot, 'utf8');
assert.match(before, /^- （暂无）$/m);
const upgradedCurrent = content('current');
const upgradedHistory = history('current');
const afterRead = readFileSync(snapshot, 'utf8');
cli('current', 'handoff', 'update', '--status', 'paused');
const afterUpdate = content('current');
const result = {
  expected: 'Previously empty fields stay empty after the upgrade and status-only update',
  oldCurrent, oldHistory, upgradedCurrent, upgradedHistory, afterUpdate,
  snapshotUnchangedByRead: before === afterRead, before, trace,
  status: fields.every(field => [upgradedCurrent, upgradedHistory, afterUpdate].every(row => row[field].length === 0)) ? 'PASS' : 'FAIL',
};
writeFileSync(join(run, 'legacy-handoff-results.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ status: result.status, previous: oldCurrent, current: arrays(upgradedCurrent), afterUpdate: arrays(afterUpdate) }));
if (result.status === 'FAIL') process.exitCode = 1;
