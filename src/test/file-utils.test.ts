import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { atomicWriteFile, acquireStoreLock, cleanupStaleTempFiles } from '../file-utils.js';

function fresh(): { dir: string } {
  return { dir: mkdtempSync(join(tmpdir(), 'ams-fileutils-')) };
}

test('atomicWriteFile writes the file and cleans up', () => {
  const dir = fresh().dir;
  try {
    const target = join(dir, 'out.txt');
    atomicWriteFile(target, 'hello');
    assert.equal(readFileSync(target, 'utf8'), 'hello');
    // no stray temp files
    assert.equal(existsSync(target + '.tmp'), false);
    const files = readdirSync(dir);
    assert.deepEqual(files.filter((f) => f.endsWith('.tmp')).length, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('atomicWriteFile crash at fsync leaves the original intact', () => {
  const dir = fresh().dir;
  try {
    const target = join(dir, 'out.txt');
    writeFileSync(target, 'original');
    assert.throws(() => atomicWriteFile(target, 'broken', { crashAt: 'fsync' }));
    assert.equal(readFileSync(target, 'utf8'), 'original');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('store lock is exclusive and releases', () => {
  const dir = fresh().dir;
  try {
    const lockPath = join(dir, 'store.lock');
    const a = acquireStoreLock(lockPath, { pollMs: 10, timeoutMs: 500 });
    assert.ok(existsSync(lockPath));
    a.release();
    const b = acquireStoreLock(lockPath, { pollMs: 10, timeoutMs: 500 });
    b.release();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('stale lock is stolen', () => {
  const dir = fresh().dir;
  try {
    const lockPath = join(dir, 'store.lock');
    writeFileSync(lockPath, JSON.stringify({ pid: 999999, created: new Date().toISOString() }));
    const lock = acquireStoreLock(lockPath, { pollMs: 10, timeoutMs: 500 });
    lock.release();
    assert.equal(existsSync(lockPath), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('lock never observable as empty', () => {
  // Immediately after acquisition the file must already contain a PID JSON.
  const dir = fresh().dir;
  try {
    const lockPath = join(dir, 'store.lock');
    const lock = acquireStoreLock(lockPath, { pollMs: 10, timeoutMs: 500 });
    const raw = readFileSync(lockPath, 'utf8');
    assert.equal(JSON.parse(raw).pid, process.pid);
    lock.release();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-016: cleanupStaleTempFiles removes dead-pid orphans, preserves live and unrelated files', () => {
  const dir = fresh().dir;
  try {
    const sub = join(dir, 'memories');
    mkdirSync(sub, { recursive: true });
    const deadTmp = join(sub, '.note.md.999999.abcdef012345.tmp');
    const deadBak = join(sub, '.note.md.999999.abcdef012345.bak');
    const liveTmp = join(sub, `.note.md.${process.pid}.abcdef012345.tmp`);
    const unrelated = join(sub, 'manual.tmp');
    const configBak = join(dir, 'config.toml.bak');
    for (const f of [deadTmp, deadBak, liveTmp, unrelated, configBak]) writeFileSync(f, 'x');

    const handled = cleanupStaleTempFiles(dir);
    assert.equal(handled, 2); // dead tmp removed + dead bak recovered (see BUG-018)
    assert.equal(existsSync(deadTmp), false);
    assert.equal(existsSync(deadBak), false);
    // BUG-018: with no target in place, the dead writer's backup held the
    // only copy, so it is restored to the target path — never deleted.
    assert.equal(readFileSync(join(sub, 'note.md'), 'utf8'), 'x');
    assert.equal(existsSync(liveTmp), true); // our own pid: in-flight, preserved
    assert.equal(existsSync(unrelated), true);
    assert.equal(existsSync(configBak), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-018: dead-pid backup is deleted only when the target exists; live-pid backup is untouched', () => {
  const dir = fresh().dir;
  try {
    // Target present (replacement had landed before the kill): bak obsolete.
    const target = join(dir, 'note.md');
    writeFileSync(target, 'current content');
    const deadBak = join(dir, '.note.md.999999.abcdef012345.bak');
    writeFileSync(deadBak, 'stale content');
    assert.equal(cleanupStaleTempFiles(dir), 1);
    assert.equal(existsSync(deadBak), false);
    assert.equal(readFileSync(target, 'utf8'), 'current content');

    // Live pid backup with missing target: mid-fallback writer may still
    // complete — neither restore nor delete.
    const liveBak = join(dir, `.other.md.${process.pid}.abcdef012345.bak`);
    writeFileSync(liveBak, 'in-flight backup');
    assert.equal(cleanupStaleTempFiles(dir), 0);
    assert.equal(existsSync(liveBak), true);
    assert.equal(existsSync(join(dir, 'other.md')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-016: acquiring the store lock sweeps orphans left by a killed writer', () => {
  const dir = fresh().dir;
  try {
    const sub = join(dir, 'memories');
    mkdirSync(sub, { recursive: true });
    const orphan = join(sub, '.note.md.999999.abcdef012345.tmp');
    writeFileSync(orphan, 'partial');
    const lock = acquireStoreLock(join(dir, '.store.lock'), { pollMs: 10, timeoutMs: 500 });
    try {
      assert.equal(existsSync(orphan), false);
    } finally { lock.release(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('atomicWriteFile overwrites an existing file and leaves no temp/backup behind', () => {
  const dir = fresh().dir;
  try {
    const target = join(dir, 'out.txt');
    writeFileSync(target, 'before');
    atomicWriteFile(target, 'after');
    assert.equal(readFileSync(target, 'utf8'), 'after');
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.bak')), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-017: rename failure with the temp held preserves the original; transient failure still replaces', () => {
  const dir = fresh().dir;
  try {
    const here = dirname(fileURLToPath(import.meta.url)); // <repo>/dist-test/test
    const fileUtilsUrl = pathToFileURL(join(here, '..', 'file-utils.js')).href;

    // Fixture (pattern from RUN-001 H05): wrap fs.renameSync so renames of
    // the atomic-write temp onto the target fail with EBUSY — always, or
    // only on the first attempt, depending on BLOCK_RENAME_TIMES.
    const fixture = join(dir, 'block-rename.mjs');
    writeFileSync(fixture, [
      "import fs from 'node:fs';",
      "import { syncBuiltinESMExports } from 'node:module';",
      'const orig = fs.renameSync;',
      'let blocked = 0;',
      "const limit = Number(process.env.BLOCK_RENAME_TIMES || '99');",
      'fs.renameSync = (src, dest, ...rest) => {',
      '  const s = String(src); const d = String(dest);',
      "  if (s.endsWith('.tmp') && d.endsWith('out.txt') && blocked < limit) {",
      '    blocked++;',
      "    const e = new Error('EBUSY: resource busy or locked'); e.code = 'EBUSY'; throw e;",
      '  }',
      '  return orig(src, dest, ...rest);',
      '};',
      'syncBuiltinESMExports();',
      '',
    ].join('\n'));
    const harness = join(dir, 'harness.mjs');
    writeFileSync(harness, [
      `import { atomicWriteFile } from ${JSON.stringify(fileUtilsUrl)};`,
      'try {',
      "  atomicWriteFile(process.argv[2], 'replacement');",
      "  console.log('RESULT ok');",
      '} catch (e) {',
      "  console.log('RESULT error ' + (e.code || e.message));",
      '}',
      '',
    ].join('\n'));
    const target = join(dir, 'out.txt');
    const runHarness = (times: string) => spawnSync(
      process.execPath,
      ['--import', pathToFileURL(fixture).href, harness, target],
      { encoding: 'utf8', env: { ...process.env, BLOCK_RENAME_TIMES: times } },
    );

    // Temp held on every attempt (H05): update fails, original bytes intact.
    writeFileSync(target, 'original bytes');
    const held = runHarness('99');
    assert.equal(held.status, 0, held.stderr);
    assert.match(held.stdout, /RESULT error EBUSY/);
    assert.equal(readFileSync(target, 'utf8'), 'original bytes');

    // Transient failure: fallback moves target aside, retry succeeds.
    writeFileSync(target, 'original bytes');
    const transient = runHarness('1');
    assert.equal(transient.status, 0, transient.stderr);
    assert.match(transient.stdout, /RESULT ok/);
    assert.equal(readFileSync(target, 'utf8'), 'replacement');
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.bak')), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-018: writer killed after moving target to backup — next cleanup restores the sole copy', async () => {
  const dir = fresh().dir;
  try {
    const here = dirname(fileURLToPath(import.meta.url)); // <repo>/dist-test/test
    const fileUtilsUrl = pathToFileURL(join(here, '..', 'file-utils.js')).href;
    const target = join(dir, 'out.txt');
    writeFileSync(target, 'original bytes');
    const readyFile = join(dir, 'backup-moved.ready');

    // Fixture (pattern from RUN-001 H05 / REG-001 BACKUP-CRASH): make
    // tmp->target fail with EBUSY so atomicWriteFile enters its backup
    // fallback, let the real rename(target -> .bak) happen, signal, then
    // block so the parent can kill the writer mid-replacement.
    const fixture = join(dir, 'pause-backup.mjs');
    writeFileSync(fixture, [
      "import fs from 'node:fs';",
      "import { syncBuiltinESMExports } from 'node:module';",
      'const orig = fs.renameSync;',
      'fs.renameSync = (src, dest, ...rest) => {',
      '  const s = String(src); const d = String(dest);',
      "  if (s.endsWith('.tmp') && d.endsWith('out.txt')) {",
      "    const e = new Error('EBUSY: resource busy or locked'); e.code = 'EBUSY'; throw e;",
      '  }',
      '  const out = orig(src, dest, ...rest);',
      "  if (d.endsWith('.bak')) {",
      "    fs.writeFileSync(process.env.READY_FILE, '1');",
      '    const until = Date.now() + 10000;',
      '    while (Date.now() < until) { /* paused mid-replacement */ }',
      '  }',
      '  return out;',
      '};',
      'syncBuiltinESMExports();',
      '',
    ].join('\n'));
    const harness = join(dir, 'harness.mjs');
    writeFileSync(harness, [
      `import { atomicWriteFile } from ${JSON.stringify(fileUtilsUrl)};`,
      'try { atomicWriteFile(process.argv[2], \'replacement\'); console.log(\'RESULT ok\'); }',
      "catch (e) { console.log('RESULT error ' + (e.code || e.message)); }",
      '',
    ].join('\n'));

    const child = spawn(
      process.execPath,
      ['--import', pathToFileURL(fixture).href, harness, target],
      { env: { ...process.env, READY_FILE: readyFile }, stdio: 'ignore' },
    );
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const deadline = Date.now() + 5000;
    while (!existsSync(readyFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(existsSync(readyFile), 'child reached the backup-move pause point');
    // Post-crash state, exactly as REG-001 BACKUP-CRASH: target missing,
    // one .bak holding the original bytes, one .tmp with the new content.
    assert.equal(existsSync(target), false);
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.bak')).length, 1);
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 1);

    child.kill('SIGKILL');
    await exited;

    // Next lock-acquisition cleanup recovers instead of deleting the bak.
    const handled = cleanupStaleTempFiles(dir);
    assert.equal(handled, 2); // tmp removed + bak restored
    assert.equal(readFileSync(target, 'utf8'), 'original bytes');
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.bak')), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
