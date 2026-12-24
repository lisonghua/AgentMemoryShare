import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { atomicWriteFile, acquireStoreLock } from '../file-utils.js';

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
