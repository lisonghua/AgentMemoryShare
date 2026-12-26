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

await test('H02', 'Windows ACL write denial and recovery', () => {
  const root = create('acl fixture'); ok(cli(root, 'init'));
  const store = path.join(root, '.memory');
  const permission = psRun([
    "$ErrorActionPreference = 'Stop'",
    '$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
    '$store = ' + q(store),
    '& icacls.exe $store /deny ("*" + $sid + ":(WD)")',
    'exit $LASTEXITCODE',
  ].join('\n'));
  try {
    ok(permission);
    bad(cli(root, 'add', 'ACL fixture', '-c', 'Fixture write should fail'), /EACCES|EPERM/u);
    assert.deepEqual(fs.readdirSync(memdir(root)), []);
    assert.ok(!fs.existsSync(path.join(store, '.store.lock')));
  } finally {
    ok(psRun([
      "$ErrorActionPreference = 'Stop'",
      '$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
      '& icacls.exe ' + q(store) + ' /remove:d ("*" + $sid)',
      'exit $LASTEXITCODE',
    ].join('\n')));
  }
  add(root, 'ACL recovery');
  return 'Explicit NTFS write denial produced a CLI failure with no memory or lock residue; retry succeeded after removing fixture ACL.';
});
await test('H03', 'File sharing conflict on an existing target', () => {
  const root = create('target sharing'); ok(cli(root, 'init')); const id = add(root, 'Locked title');
  const target = path.join(memdir(root), id + '.md'); const before = fs.readFileSync(target, 'utf8'); observe({ originalSha256: createHash('sha256').update(before).digest('hex') });
  const r = psRun([
    "$ErrorActionPreference = 'Stop'",
    '$file = [IO.File]::Open(' + q(target) + ', [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
    'try {',
    '  & ' + q(process.execPath) + ' ' + q(bin) + ' update ' + q(id) + ' -c "Fixture blocked update" --root ' + q(root),
    '  exit $LASTEXITCODE',
    '} finally { $file.Dispose() }',
  ].join('\n'));
  bad(r, /E[A-Z]+/u);
  assert.equal(fs.readFileSync(target, 'utf8'), before);
  assert.deepEqual(tmpfiles(root), []);
  ok(cli(root, 'update', id, '-c', 'Updated after releasing the OS handle.'));
  return 'Windows denied replacement while a FileShare.Read handle was open; original remained byte-identical and retry passed.';
});
await test('H04', 'Forced termination after temp write and store-lock recovery', async () => {
  const root = create('interrupt fixture'); ok(cli(root, 'init')); const id = add(root, 'Interrupt me');
  const target = path.join(memdir(root), id + '.md'); const before = fs.readFileSync(target, 'utf8'); observe({ originalSha256: createHash('sha256').update(before).digest('hex') });
  const hook = path.join(root, 'pause-write.mjs');
  fs.writeFileSync(hook, [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const original = fs.fsyncSync; let count = 0;",
    "fs.fsyncSync = fd => { original(fd); if (++count === 2) { fs.writeSync(1, 'MEMORY_TEMP_SYNCED\\n'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000); } };",
    "syncBuiltinESMExports();",
  ].join('\n'));
  const started = new Date().toISOString();
  const child = spawn(process.execPath, ['--import', pathToFileURL(hook).href, bin, 'update', id, '-c', 'Candidate contents after crash', '--root', root], { env, cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] });
  const close = once(child, 'close');
  let stdout = '', stderr = '';
  child.stderr.setEncoding('utf8').on('data', data => stderr += data);
  const reached = new Promise(resolve => child.stdout.setEncoding('utf8').on('data', data => {
    stdout += data; if (stdout.includes('MEMORY_TEMP_SYNCED')) resolve(true);
  }));
  let marker;
  const timer = setTimeout(() => child.kill(), 6500);
  try {
    marker = await Promise.race([reached, close.then(() => false)]);
    assert.equal(marker, true);
    assert.equal(tmpfiles(root).length, 1);
    assert.ok(fs.existsSync(path.join(root, '.memory', '.store.lock')));
  } finally {
    child.kill();
    const [code, signal] = await close;
    clearTimeout(timer);
    entry('node --import <FIXTURE>/pause-write.mjs dist/index.js update ...; terminate at second fsync', started, code, stdout, stderr, { signal });
  }
  assert.equal(fs.readFileSync(target, 'utf8'), before);
  let childAlive = false; try { process.kill(child.pid, 0); childAlive = true; } catch {}
  observe({ terminatedPid: child.pid, terminatedPidAliveAfterClose: childAlive, originalSha256AfterTermination: createHash('sha256').update(fs.readFileSync(target)).digest('hex') });
  assert.equal(childAlive, false);
  ok(cli(root, 'update', id, '-c', 'Write after real child process exit.'));
  assert.equal(json(cli(root, 'get', id, '--json')).content.trim(), 'Write after real child process exit.');
  assert.ok(!fs.existsSync(path.join(root, '.memory', '.store.lock')));
  observe({ originalAfterKill: 'byte-identical', writeAfterKill: 'success', lockReclaimed: true, tempCountAfterRetry: tmpfiles(root).length });
  assert.equal(tmpfiles(root).length, 0, 'Orphaned temp file remains after successful retry');
  return 'Store lock recovered and a subsequent write cleaned the abandoned temp.';
});

await test('H05', 'Temporary-file sharing conflict must preserve original memory', async () => {
  const root = create('source sharing'); ok(cli(root, 'init')); const id = add(root, 'Sharing fixture');
  const target = path.join(memdir(root), id + '.md');
  const before = fs.readFileSync(target, 'utf8'); observe({ originalSha256: createHash('sha256').update(before).digest('hex') });
  const hook = path.join(root, 'pause-rename.mjs');
  const locker = path.join(root, 'hold-source.ps1');
  const candidate = path.join(root, 'candidate.txt');
  const ready = path.join(root, 'ready.txt');
  const release = path.join(root, 'release.txt');
  fs.writeFileSync(hook, [
    "import fs from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "const rename = fs.renameSync; let first = true;",
    'fs.renameSync = (source, target) => {',
    "  if (first && String(source).endsWith('.tmp') && String(target).endsWith('.md')) {",
    '    first = false;',
    "    fs.writeFileSync(process.env.AMS_CANDIDATE, source, 'utf8');",
    '    const cell = new Int32Array(new SharedArrayBuffer(4));',
    '    const end = Date.now() + 8000;',
    '    while (!fs.existsSync(process.env.AMS_READY) && Date.now() < end) Atomics.wait(cell, 0, 0, 20);',
    '    if (!fs.existsSync(process.env.AMS_READY)) throw new Error("fixture file handle unavailable");',
    '  }',
    "  try { return rename(source, target); } catch (err) { fs.writeSync(2, 'Native rename: ' + err.code + '\\n'); throw err; }",
    '};',
    "syncBuiltinESMExports();",
  ].join('\n'));
  fs.writeFileSync(locker, [
    "$ErrorActionPreference = 'Stop'",
    '$end = (Get-Date).AddSeconds(9)',
    'while (!(Test-Path -LiteralPath $env:AMS_CANDIDATE) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 25 }',
    '$source = [IO.File]::ReadAllText($env:AMS_CANDIDATE)',
    '$file = [IO.File]::Open($source, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
    "try { [IO.File]::WriteAllText($env:AMS_READY, 'FILESHARE_READ'); Write-Output 'FILESHARE_READ';",
    '  while (!(Test-Path -LiteralPath $env:AMS_RELEASE) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 25 }',
    '} finally { $file.Dispose() }',
  ].join('\n'));
  const childEnv = { ...env, AMS_CANDIDATE: candidate, AMS_READY: ready, AMS_RELEASE: release };
  const started = new Date().toISOString();
  const holder = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', locker], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  const holderClosed = once(holder, 'close');
  let holderOut = '', holderErr = '';
  holder.stdout.setEncoding('utf8').on('data', data => holderOut += data);
  holder.stderr.setEncoding('utf8').on('data', data => holderErr += data);
  let r;
  try {
    r = sync(process.execPath, ['--import', pathToFileURL(hook).href, bin, 'update', id, '-c', 'Fixture blocked update', '--root', root], { env: childEnv, timeout: 13000 });
  } finally {
    fs.writeFileSync(release, 'release');
    const [exit] = await holderClosed;
    entry('powershell.exe -NoProfile -ExecutionPolicy Bypass -File <FIXTURE>/hold-source.ps1', started, exit, holderOut, holderErr);
  }
  assert.match(holderOut, /FILESHARE_READ/u, holderErr);
  assert.equal((r.stderr.match(/Native rename: EBUSY/gu) ?? []).length, 2);
  bad(r, /E[A-Z]+/u);
  const present = fs.existsSync(target);
  const originalIntact = present && fs.readFileSync(target, 'utf8') === before;
  const followup = cli(root, 'get', id, '--json');
  observe({ targetPresentAfterFailure: present, originalIntact, getExit: followup.status, tempCount: tmpfiles(root).length });
  assert.ok(originalIntact, 'CLI update failed after sharing conflict on the temporary file and original memory is missing or changed');
  assert.equal(json(followup).content.trim(), 'Original fixture body');
  const recoveredContent = 'Updated after releasing the OS handle.';
  ok(cli(root, 'update', id, '-c', recoveredContent));
  assert.equal(json(cli(root, 'get', id, '--json')).content.trim(), recoveredContent);
  assert.deepEqual(fs.readdirSync(memdir(root)).filter(name => /\.(tmp|bak)$/u.test(name)), []);
  assert.ok(!fs.existsSync(path.join(root, '.memory', '.store.lock')));
  observe({ nativeBusyAttempts: 2, originalReadable: true, updateAfterRelease: true, remainingTempOrBackup: 0 });
  return 'Two native EBUSY errors preserved original bytes and content. Update and get passed after releasing the source handle; no temp or backup remained.';
});

fs.writeFileSync(path.join(run, 'original-confirm-results.json'), JSON.stringify(results, null, 2) + '\n');


process.exitCode = results.some(result => result.status === 'FAIL') ? 1 : 0;
