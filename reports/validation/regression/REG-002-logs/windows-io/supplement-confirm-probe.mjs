import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const repo = process.cwd(), bin = path.join(repo, 'dist', 'index.js');
const run = path.join('D:', 'tmp', 'agentmemoryshare-REG-002', 'windows-io');
fs.mkdirSync(run, { recursive: true });
const base = fs.mkdtempSync(path.join(run, 'fixtures-'));
const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const env = { ...process.env, TEMP: run, TMP: run, npm_config_cache: 'D:/tmp/agentmemoryshare-REG-002/npm-cache' };
delete env.MEMORY_MCP_ROOT;
const results = [], output = [];
const redact = value => String(value ?? '').replaceAll(repo, '<REPO>').replaceAll(process.execPath, 'node.exe')
  .replaceAll(base, '<FIXTURE>').replaceAll(base.replaceAll('\\', '/'), '<FIXTURE>').replaceAll(pathToFileURL(base).href, 'file:///<FIXTURE>').replaceAll(ps, 'powershell.exe');

function entry(command, started, status, stdout = '', stderr = '', extra = {}) {
  output.push({ command: redact(command), started, ended: new Date().toISOString(), exit: status,
    stdout: redact(stdout).trim(), stderr: redact(stderr).trim(), ...extra });
}
function sync(exe, args, opts = {}) {
  const started = new Date().toISOString();
  const proc = spawnSync(exe, args, { cwd: repo, env, encoding: 'utf8', timeout: 20000, ...opts });
  entry([exe, ...args].map(a => JSON.stringify(redact(a))).join(' '), started, proc.status, proc.stdout, proc.stderr,
    proc.error ? { spawnError: redact(proc.error) } : {});
  return proc;
}
const invoke = (args, opts) => sync(process.execPath, [bin, ...args], opts);
const cli = (root, ...args) => invoke([...args, '--root', root]);
function ok(r) { assert.equal(r.status, 0, r.stderr); return r.stdout; }
function bad(r, re) { assert.equal(r.status, 1); assert.match(r.stderr, re); }
function json(r) { return JSON.parse(ok(r)).data; }
function add(root, title, ...more) {
  return ok(cli(root, 'add', title, '--content', 'Original fixture body', ...more)).match(/Added memory ([^\r\n]+)/u)[1];
}
const create = label => { const target = path.join(base, label); fs.mkdirSync(path.join(target, '.memory'), { recursive: true }); return target; };
const memdir = root => path.join(root, '.memory', 'memories');
const tmpfiles = root => fs.readdirSync(memdir(root)).filter(name => name.endsWith('.tmp'));
const psRun = (source, opts) => {
  const result = sync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], opts);
  output.at(-1).command = 'powershell.exe -NoLogo -NoProfile -NonInteractive (script below)';
  output.at(-1).script = redact(source);
  return result;
};
const q = s => "'" + s.replaceAll("'", "''") + "'";
function observe(data) { output.push(data); }
async function test(id, title, body) {
  const first = output.length, started = new Date().toISOString();
  let status = 'PASS', detail = '';
  try { detail = await body(); } catch (err) { status = 'FAIL'; detail = redact(err.message); }
  results.push({ id, title, status, detail, started, ended: new Date().toISOString(), evidence: output.slice(first) });
  console.log(id, status, detail);
}
async function parallelNode(args) {
  const started = new Date().toISOString(), child = spawn(process.execPath, args, { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', chunk => out += chunk);
  child.stderr.setEncoding('utf8').on('data', chunk => err += chunk);
  const timer = setTimeout(() => child.kill(), 15000);
  try {
    const [status, signal] = await once(child, 'close');
    entry(['node.exe', ...args].map(a => JSON.stringify(redact(a))).join(' '), started, status, out, err, { signal });
    return { status, stdout: out, stderr: err };
  } finally { clearTimeout(timer); }
}


const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, name, timeout = 7000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Fixture prerequisite unavailable: " + name);
    await delay(25);
  }
}

function launch(exe, args, options = {}) {
  const started = new Date().toISOString();
  const child = spawn(exe, args, { cwd: repo, env, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => stdout += chunk);
  child.stderr.setEncoding('utf8').on('data', chunk => stderr += chunk);
  const done = new Promise(resolve => {
    let spawnError;
    child.on('error', err => spawnError = redact(err));
    child.once('close', (status, signal) => {
      entry([exe, ...args].map(a => JSON.stringify(redact(a))).join(' '), started, status, stdout, stderr,
        { signal, pid: child.pid, ...(spawnError ? { spawnError } : {}) });
      resolve({ status, signal, stdout, stderr });
    });
  });
  return { child, done, stdout: () => stdout, stderr: () => stderr };
}

await test('H04-live', 'Live atomic-write temp survived subsequent CLI mutation', async () => {
  const root = create('live writer fixture');
  ok(cli(root, 'init'));
  const id = add(root, 'Original beside live write');
  const memory = path.join(memdir(root), id + '.md');
  const before = fs.readFileSync(memory);
  const script = path.join(root, 'live-writer.mjs');
  const flag = path.join(root, 'writer-release.txt');
  const target = path.join(memdir(root), '.sidecar');
  fs.writeFileSync(script, [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const fsync = fs.fsyncSync;",
    "fs.fsyncSync = fd => {",
    "  fsync(fd); fs.writeSync(1, 'LIVE_TEMP_SYNCED\\n');",
    "  const wait = new Int32Array(new SharedArrayBuffer(4));",
    "  const deadline = Date.now() + 10000;",
    "  while (!fs.existsSync(process.env.AMS_WRITER_RELEASE) && Date.now() < deadline) Atomics.wait(wait, 0, 0, 25);",
    "  if (!fs.existsSync(process.env.AMS_WRITER_RELEASE)) throw new Error('fixture release not received');",
    "};",
    "syncBuiltinESMExports();",
    "const { atomicWriteFile } = await import(process.argv[2]);",
    "atomicWriteFile(process.argv[3], 'live writer bytes');",
  ].join('\n'));
  const writer = launch(process.execPath, [script, pathToFileURL(path.join(repo, 'dist', 'file-utils.js')).href, target],
    { env: { ...env, AMS_WRITER_RELEASE: flag } });
  let after;
  try {
    await waitFor(() => writer.stdout().includes('LIVE_TEMP_SYNCED'), 'live writer temp fsync marker');
    const files = tmpfiles(root);
    assert.equal(files.length, 1);
    assert.ok(files[0].includes('.' + writer.child.pid + '.'));
    const file = path.join(memdir(root), files[0]);
    assert.equal(fs.readFileSync(file, 'utf8'), 'live writer bytes');
    process.kill(writer.child.pid, 0);
    add(root, 'Independent store mutation');
    assert.ok(fs.existsSync(file), 'live writer temp was deleted by another store writer');
    assert.equal(fs.readFileSync(file, 'utf8'), 'live writer bytes');
    assert.ok(fs.readFileSync(memory).equals(before), 'unrelated memory changed');
    observe({ writerPid: writer.child.pid, liveTempRetainedAfterCliMutation: true, existingMemoryByteIdentical: true });
  } finally {
    fs.writeFileSync(flag, 'release');
    const timer = setTimeout(() => writer.child.kill(), 12000);
    try { after = await writer.done; } finally { clearTimeout(timer); }
  }
  ok(after);
  assert.equal(fs.readFileSync(target, 'utf8'), 'live writer bytes');
  assert.deepEqual(tmpfiles(root), []);
  return 'Real independent Node native fsync paused with matching live PID. Store add returned 0, retained live temp and existing record, then writer resumed and committed.';
});

await test('BACKUP-CRASH', 'Crash after moving an original to backup must survive the next mutation', async () => {
  const root = create('backup crash fixture');
  ok(cli(root, 'init'));
  const id = add(root, 'Backup crash');
  const target = path.join(memdir(root), id + '.md');
  const oldBytes = fs.readFileSync(target); observe({ originalSha256: createHash('sha256').update(oldBytes).digest('hex') });
  const hook = path.join(root, 'pause-backup-rename.mjs');
  const locker = path.join(root, 'hold-temp.ps1');
  const candidate = path.join(root, 'candidate.txt');
  const ready = path.join(root, 'ready.txt');
  const release = path.join(root, 'release.txt');
  fs.writeFileSync(hook, [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const rename = fs.renameSync; let first = true;",
    "const cell = new Int32Array(new SharedArrayBuffer(4));",
    "fs.renameSync = (source, target) => {",
    "  if (first && String(source).endsWith('.tmp') && String(target).endsWith('.md')) {",
    "    first = false;",
    "    fs.writeFileSync(process.env.AMS_CANDIDATE, source, 'utf8');",
    "    const end = Date.now() + 10000;",
    "    while (!fs.existsSync(process.env.AMS_READY) && Date.now() < end) Atomics.wait(cell, 0, 0, 25);",
    "    if (!fs.existsSync(process.env.AMS_READY)) throw new Error('fixture file handle unavailable');",
    "  }",
    "  let result;",
    "  try { result = rename(source, target); }",
    "  catch (err) { fs.writeSync(2, 'Native rename: ' + err.code + '\\n'); throw err; }",
    "  if (String(source).endsWith('.md') && String(target).endsWith('.bak')) {",
    "    fs.writeSync(1, 'NATIVE_BACKUP_MOVE_COMPLETED\\n');",
    "    Atomics.wait(cell, 0, 0, 15000);",
    "  }",
    "  return result;",
    "};",
    "syncBuiltinESMExports();",
  ].join('\n'));
  fs.writeFileSync(locker, [
    "$ErrorActionPreference = 'Stop'",
    '$end = (Get-Date).AddSeconds(15)',
    'while (!(Test-Path -LiteralPath $env:AMS_CANDIDATE) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 25 }',
    '$source = [IO.File]::ReadAllText($env:AMS_CANDIDATE)',
    '$file = [IO.File]::Open($source, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
    "try { [IO.File]::WriteAllText($env:AMS_READY, 'FILESHARE_READ'); Write-Output 'FILESHARE_READ';",
    '  while (!(Test-Path -LiteralPath $env:AMS_RELEASE) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 25 }',
    '} finally { $file.Dispose() }',
  ].join('\n'));
  const childEnv = { ...env, AMS_CANDIDATE: candidate, AMS_READY: ready, AMS_RELEASE: release };
  const holder = launch(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', locker],
    { env: childEnv });
  const updater = launch(process.execPath,
    ['--import', pathToFileURL(hook).href, bin, 'update', id, '-c', 'Interrupted replacement', '--root', root],
    { env: childEnv });
  let backup, interrupted, handle;
  try {
    await waitFor(() => updater.stdout().includes('NATIVE_BACKUP_MOVE_COMPLETED'), 'native backup move after sharing fault');
    assert.match(updater.stderr(), /Native rename: EBUSY/u);
    assert.equal(fs.readFileSync(ready, 'utf8'), 'FILESHARE_READ');
    const backups = fs.readdirSync(memdir(root)).filter(file => file.endsWith('.bak'));
    assert.equal(backups.length, 1);
    backup = path.join(memdir(root), backups[0]);
    assert.ok(fs.readFileSync(backup).equals(oldBytes));
    assert.ok(!fs.existsSync(target));
    observe({ actualNativeRenameError: 'EBUSY', backupByteIdenticalBeforeTermination: true, targetMissingBeforeTermination: true,
      ownerPid: updater.child.pid, backup: path.basename(backup), tempCountBeforeTermination: tmpfiles(root).length });
  } finally {
    updater.child.kill('SIGTERM');
    interrupted = await updater.done;
    fs.writeFileSync(release, 'release');
    handle = await holder.done;
  }
  assert.equal(interrupted.signal, 'SIGTERM');
  let updaterAlive = false; try { process.kill(updater.child.pid, 0); updaterAlive = true; } catch {}
  observe({ interruptedPid: updater.child.pid, interruptedPidAliveAfterClose: updaterAlive });
  assert.equal(updaterAlive, false, 'interrupted updater remains alive');
  assert.ok(fs.readFileSync(backup).equals(oldBytes), 'backup changed after updater termination');
  observe({ backupSha256AfterTermination: createHash('sha256').update(fs.readFileSync(backup)).digest('hex'), backupBytesAfterTermination: fs.readFileSync(backup, 'utf8') });
  ok(handle);
  assert.match(handle.stdout, /FILESHARE_READ/u);
  const readBeforeMutation = cli(root, 'get', id, '--json');
  const update = cli(root, 'update', id, '-c', 'Recovery update');
  const readAfterMutation = cli(root, 'get', id, '--json');
  const recovered = fs.existsSync(target);
  const backupSurvived = fs.existsSync(backup);
  observe({ getAfterCrashExit: readBeforeMutation.status, updateAfterCrashExit: update.status,
    getAfterMutationExit: readAfterMutation.status, originalPathPresent: recovered,
    originalBackupPresentAfterMutation: backupSurvived, temporaryFilesAfterMutation: tmpfiles(root).length,
    storeLockPresentAfterMutation: fs.existsSync(path.join(root, '.memory', '.store.lock')) });
  assert.ok(recovered || backupSurvived, 'CLI get and update failed after restart, and lock cleanup deleted the sole byte-identical backup');
  return 'The interrupted fallback retained or recovered the original memory.';
});

fs.writeFileSync(path.join(run, 'supplement-confirm-results.json'), JSON.stringify(results, null, 2) + '\n');

process.exitCode = results.some(result => result.status === 'FAIL') ? 1 : 0;
