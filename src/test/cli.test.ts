import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * CLI-level regressions (RUN-001). These spawn the compiled CLI
 * (dist-test/index.js) as a real child process, the same way the Windows
 * validation harness invoked `node dist/index.js`.
 */
const here = dirname(fileURLToPath(import.meta.url)); // <repo>/dist-test/test
const cliJs = join(here, '..', 'index.js');
const repoRoot = join(here, '..', '..');

function freshDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function runCli(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [cliJs, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

test('BUG-002: CLI surfaces frontmatter errors in all list/search modes even when every memory is broken', () => {
  const dir = freshDir('ams-cli-broken-');
  try {
    const root = join(dir, 'proj');
    assert.equal(runCli(['init', '--root', root]).status, 0);
    const broken = join(root, '.memory', 'memories', 'broken.md');
    const brokenBytes = '---\ntitle: [unclosed\n---\nFixture damaged body\n';
    mkdirSync(dirname(broken), { recursive: true });
    writeFileSync(broken, brokenBytes);

    const modes: Array<{ args: string[]; stdoutMustMatch: RegExp }> = [
      { args: ['list'], stdoutMustMatch: /No memories yet\./ },
      { args: ['list', '--json'], stdoutMustMatch: /"data": \[\]/ },
      { args: ['search', 'fixture'], stdoutMustMatch: /No matching memories\./ },
      { args: ['search', 'fixture', '--json'], stdoutMustMatch: /"data": \[\]/ },
    ];
    for (const mode of modes) {
      const r = runCli([...mode.args, '--root', root]);
      assert.equal(r.status, 0, `${mode.args.join(' ')}: ${r.stderr}`);
      assert.match(r.stdout, mode.stdoutMustMatch, `${mode.args.join(' ')} keeps its result format`);
      assert.match(r.stderr, /broken\.md/, `${mode.args.join(' ')} must diagnose broken.md on stderr`);
      assert.match(r.stderr, /could not be read|frontmatter|YAML/i);
      if (mode.args.includes('--json')) {
        // stdout stays parseable JSON (diagnostics belong on stderr).
        assert.equal(JSON.parse(r.stdout).ok, true);
      }
    }
    // The damaged file itself is preserved byte-for-byte.
    assert.equal(readFileSync(broken, 'utf8'), brokenBytes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-003: task update --progress rejects a numeric prefix with trailing junk; valid values still work', () => {
  const dir = freshDir('ams-cli-progress-');
  try {
    const root = join(dir, 'proj');
    const created = runCli(['task', 'create', 'Progress validation', '--root', root]);
    assert.equal(created.status, 0, created.stderr);
    const id = /task-[a-z0-9]+-[a-z0-9]+/.exec(created.stdout)![0];

    const bad = runCli(['task', 'update', id, '--progress', '0.5oops', '--root', root]);
    assert.notEqual(bad.status, 0, '0.5oops must be rejected');
    assert.match(bad.stderr + bad.stdout, /progress/i);
    const after = JSON.parse(runCli(['task', 'get', id, '--json', '--root', root]).stdout);
    assert.equal(after.data.progress, 0); // unchanged

    for (const [input, expected] of [['0', 0], ['0.5', 0.5], ['1', 1]] as const) {
      const ok = runCli(['task', 'update', id, '--progress', input, '--root', root]);
      assert.equal(ok.status, 0, `progress ${input}: ${ok.stderr}`);
      const got = JSON.parse(runCli(['task', 'get', id, '--json', '--root', root]).stdout);
      assert.equal(got.data.progress, expected);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-008: two concurrent CLI lock acquires for one target produce exactly one winner', async () => {
  const dir = freshDir('ams-cli-lockrace-');
  try {
    const root = join(dir, 'proj');
    mkdirSync(root, { recursive: true });
    const runAcquire = (agent: string) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [cliJs, 'lock', 'acquire', 'docs/shared.md', '-a', agent, '-R', root]);
      let stdout = '';
      let stderr = '';
      child.stdout!.on('data', (d: Buffer) => { stdout += d; });
      child.stderr!.on('data', (d: Buffer) => { stderr += d; });
      child.on('exit', (status: number | null) => resolve({ status, stdout, stderr }));
    });
    const [a, b] = await Promise.all([runAcquire('codex'), runAcquire('claude-code')]);
    assert.deepEqual([a.status, b.status].sort(), [0, 1], `codex=${a.stdout}${a.stderr} claude=${b.stdout}${b.stderr}`);
    const loser = a.status === 0 ? b : a;
    assert.match(loser.stderr, /already locked by/);
    const lockFiles = readdirSync(join(root, '.agentmemory', 'locks')).filter((f) => f.endsWith('.lock.json'));
    assert.equal(lockFiles.length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-001: npm clean runs a cross-platform Node script (no POSIX rm), idempotently', () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.clean, 'node scripts/clean.mjs');
  assert.ok(!String(pkg.scripts.clean).includes('rm -rf'));

  const dir = freshDir('ams-cli-clean-');
  try {
    const target = join(dir, 'dist');
    mkdirSync(join(target, 'nested'), { recursive: true });
    writeFileSync(join(target, 'nested', 'file.txt'), 'x');
    const cleanScript = join(repoRoot, 'scripts', 'clean.mjs');
    const first = spawnSync(process.execPath, [cleanScript, target], { encoding: 'utf8' });
    assert.equal(first.status, 0, first.stderr ?? '');
    assert.equal(existsSync(target), false);
    // Idempotent: running again (already gone) still succeeds.
    const second = spawnSync(process.execPath, [cleanScript, target], { encoding: 'utf8' });
    assert.equal(second.status, 0, second.stderr ?? '');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
