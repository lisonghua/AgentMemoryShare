import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  installHooks,
  buildHooksScripts,
  claudeHookCommand,
  hookPlatform,
} from '../config.js';
import { hookScripts } from '../hooks/scripts.js';
import { renderSkillSpec } from '../skills/spec.js';
import { resolveAgentmemoryPaths } from '../agentmemory/paths.js';

function fresh(prefix: string): { dir: string; root: string; project: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const project = dir;
  const root = join(project, '.memory');
  mkdirSync(root, { recursive: true });
  return { dir, root, project };
}

function withTempHome<T>(fn: () => T): T {
  const prevHome = process.env.HOME;
  const prevCodexHome = process.env.CODEX_HOME;
  const fakeHome = mkdtempSync(join(tmpdir(), 'ams-hook-home-'));
  process.env.HOME = fakeHome;
  // An ambient CODEX_HOME must not leak into HOME-isolated tests (codexHome
  // now honours it first).
  delete process.env.CODEX_HOME;
  try {
    return fn();
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    else delete process.env.HOME;
    if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
    else delete process.env.CODEX_HOME;
    rmSync(fakeHome, { recursive: true, force: true });
  }
}

test('buildHooksScripts renders session-start/pre-compact/session-end', () => {
  const { dir, root } = fresh('ams-sh-');
  try {
    const paths = resolveAgentmemoryPaths(root);
    const scripts = buildHooksScripts({ hooksDir: paths.hooksDir, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'] });
    const events = scripts.map((s) => s.file.replace(/\.(sh|ps1)$/, ''));
    assert.deepEqual([...new Set(events)].sort(), ['pre-compact', 'session-end', 'session-start']);
    for (const s of scripts) {
      assert.match(s.content, new RegExp(`hook ${s.file.replace(/\.(sh|ps1)$/, '')}`));
      assert.match(s.content, new RegExp(`--root`));
      assert.ok(!s.content.includes('undefined'));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('claudeHookCommand picks POSIX or PowerShell', () => {
  const cmd = claudeHookCommand('/abs/path/session-start.sh');
  if (process.platform === 'win32') assert.match(cmd, /^powershell\.exe/);
  else assert.match(cmd, /^sh "/);
});

test('hookPlatform tracks the host OS', () => {
  const p = hookPlatform();
  if (process.platform === 'win32') assert.equal(p, 'ps1');
  else assert.equal(p, 'sh');
});

test('installHooks writes scripts + claude settings + skill spec (and is idempotent)', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    withTempHome(() => {
      const results = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      assert.equal(results.length, 1);
      assert.equal(results[0].client, 'claude');
      assert.equal(results[0].action, 'created');

      // Scripts written
      const paths = resolveAgentmemoryPaths(root);
      for (const event of ['session-start', 'pre-compact', 'session-end']) {
        const ext = hookPlatform() === 'sh' ? '.sh' : '.ps1';
        const file = join(paths.hooksDir, `${event}${ext}`);
        assert.ok(existsSync(file), file);
        const text = readFileSync(file, 'utf8');
        assert.match(text, new RegExp(`hook ${event}`));
        assert.match(text, /--root/);
      }

      // Claude settings.json has 3 hook entries in the nested
      // matcher/hooks shape Claude Code actually executes (BUG-013).
      const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8'));
      assert.ok(settings.hooks.SessionStart);
      assert.ok(settings.hooks.PreCompact);
      assert.ok(settings.hooks.Stop);
      for (const eventName of ['SessionStart', 'PreCompact', 'Stop']) {
        const entry = settings.hooks[eventName][0];
        assert.equal(entry.matcher, '');
        assert.equal(entry.hooks.length, 1);
        assert.equal(entry.hooks[0].type, 'command');
      }
      assert.match(settings.hooks.SessionStart[0].hooks[0].command, /session-start/);

      // Idempotent re-run: action unchanged, file identical, no backup
      // written, and the generated scripts are not even rewritten
      // (their mtimes must not move — BUG-011).
      const settingsFile = join(project, '.claude', 'settings.json');
      const before = readFileSync(settingsFile, 'utf8');
      const scriptMtimes = new Map<string, number>();
      for (const event of ['session-start', 'pre-compact', 'session-end']) {
        const ext = hookPlatform() === 'sh' ? '.sh' : '.ps1';
        const file = join(paths.hooksDir, `${event}${ext}`);
        scriptMtimes.set(file, statSync(file).mtimeMs);
      }
      const until = Date.now() + 50;
      while (Date.now() < until) { /* let mtime granularity pass */ }
      const again = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      assert.equal(again[0].action, 'unchanged');
      assert.equal(readFileSync(settingsFile, 'utf8'), before);
      assert.equal(again[0].backupFile, undefined);
      for (const [file, mtime] of scriptMtimes) {
        assert.equal(statSync(file).mtimeMs, mtime, `${file} must not be rewritten on an idempotent re-run`);
      }
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('installHooks updates an existing settings.json without destroying unrelated hooks', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    // Existing settings.json with another hook we must keep
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({
      hooks: { Stop: [{ type: 'command', command: 'other-hook --flag' }] },
      permissions: { allow: ['Read(./**)'] },
    }, null, 2));
    withTempHome(() => {
      const results = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      assert.equal(results[0].action, 'updated');
      const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8'));
      // Unrelated hook survived (in whatever shape the user wrote it)
      assert.ok(settings.hooks.Stop.some((e: any) => e.command === 'other-hook --flag'));
      // Our hook was added in the nested matcher/hooks shape (BUG-013)
      assert.ok(settings.hooks.Stop.some((e: any) =>
        Array.isArray(e.hooks) && e.hooks.some((h: any) => typeof h.command === 'string' && h.command.includes('session-end'))));
      // permissions preserved
      assert.deepEqual(settings.permissions.allow, ['Read(./**)']);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-014/015: installHooks writes Codex hooks.json (honouring CODEX_HOME) and strips legacy TOML hook blocks', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    withTempHome(() => {
      // Explicit CODEX_HOME distinct from HOME/.codex.
      const explicitCodexHome = mkdtempSync(join(tmpdir(), 'ams-codex-explicit-'));
      const prevCodexHome = process.env.CODEX_HOME;
      process.env.CODEX_HOME = explicitCodexHome;
      try {
        // Pre-existing MCP config (must be preserved, minus our legacy
        // [hooks.session-start] block) and a user hooks.json entry.
        writeFileSync(join(explicitCodexHome, 'config.toml'),
          '[mcp_servers.other]\ncommand = "other-cmd"\nargs = ["x"]\n\n[hooks.session-start]\ncommand = "legacy-ignored"\n');
        writeFileSync(join(explicitCodexHome, 'hooks.json'), JSON.stringify({
          hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'user-hook --keep' }] }] },
        }, null, 2) + '\n');

        const results = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['codex'] });
        assert.equal(results.length, 1);
        assert.equal(results[0].client, 'codex');
        assert.equal(results[0].file, join(explicitCodexHome, 'hooks.json'));

        const hooksJson = JSON.parse(readFileSync(results[0].file, 'utf8'));
        // User entry preserved; ours appended in nested hooks shape.
        const sessionStartCommands = hooksJson.hooks.SessionStart.flatMap((e: any) => e.hooks.map((h: any) => h.command));
        assert.ok(sessionStartCommands.includes('user-hook --keep'));
        assert.ok(sessionStartCommands.some((c: string) => c.includes('session-start')));
        for (const name of ['PreCompact', 'SessionEnd']) {
          const cmds = hooksJson.hooks[name].flatMap((e: any) => e.hooks.map((h: any) => h.command));
          assert.equal(cmds.length, 1, name);
        }
        assert.match(hooksJson.hooks.PreCompact[0].hooks[0].command, /pre-compact/);
        assert.match(hooksJson.hooks.SessionEnd[0].hooks[0].command, /session-end/);

        // Legacy TOML hook blocks stripped; MCP block preserved.
        const toml = readFileSync(join(explicitCodexHome, 'config.toml'), 'utf8');
        assert.match(toml, /other-cmd/);
        assert.ok(!toml.includes('[hooks.session-start]'));

        // Nothing was written under HOME/.codex (BUG-015).
        assert.equal(existsSync(join(process.env.HOME!, '.codex')), false);

        // Reinstalling is idempotent: no duplicate hooks.
        const again = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['codex'] });
        assert.equal(again[0].action, 'unchanged');
        const hooksJson2 = JSON.parse(readFileSync(results[0].file, 'utf8'));
        assert.equal(hooksJson2.hooks.SessionStart.length, 2); // user + ours, no dupes
        assert.equal(hooksJson2.hooks.PreCompact.length, 1);
        assert.equal(hooksJson2.hooks.SessionEnd.length, 1);
      } finally {
        if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
        else delete process.env.CODEX_HOME;
        rmSync(explicitCodexHome, { recursive: true, force: true });
      }
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('BUG-012: generated PowerShell scripts carry a UTF-8 BOM; shell scripts do not', () => {
  const ps1 = hookScripts({
    hooksDir: '/tmp/hooks', storeRoot: '/tmp/中文 项目/.memory',
    command: ['node', 'cli.js'], platform: 'ps1',
  });
  assert.equal(ps1.length, 3);
  for (const s of ps1) {
    assert.equal(s.content.charCodeAt(0), 0xFEFF, `${s.file} must start with a UTF-8 BOM`);
    assert.equal(Buffer.from(s.content, 'utf8').subarray(0, 3).toString('hex'), 'efbbbf');
    assert.ok(s.content.includes('中文 项目'), `${s.file} embeds the real (non-mojibake) root`);
  }
  const sh = hookScripts({
    hooksDir: '/tmp/hooks', storeRoot: '/tmp/中文 项目/.memory',
    command: ['node', 'cli.js'], platform: 'sh',
  });
  for (const s of sh) assert.notEqual(s.content.charCodeAt(0), 0xFEFF);
});

test('BUG-013: installHooks preserves existing nested Claude matcher entries', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(project, '.claude', 'settings.json'), JSON.stringify({
      hooks: {
        SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'user-start --keep' }] }],
      },
    }, null, 2));
    withTempHome(() => {
      installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8'));
      const flat = settings.hooks.SessionStart.flatMap((e: any) =>
        Array.isArray(e.hooks) ? e.hooks.map((h: any) => h.command) : [e.command]);
      assert.ok(flat.includes('user-start --keep')); // nested user entry preserved
      assert.ok(flat.some((c: string) => c.includes('session-start'))); // ours added, nested
      assert.ok(settings.hooks.SessionStart.some((e: any) => e.matcher === 'startup'));
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('backup file is written when overwriting existing .claude/settings.json', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    mkdirSync(join(project, '.claude'), { recursive: true });
    writeFileSync(join(project, '.claude', 'settings.json'), '{"hooks":{}}\n');
    withTempHome(() => {
      const [r] = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      assert.ok(r.backupFile);
      assert.ok(existsSync(r.backupFile!));
      assert.match(readFileSync(r.backupFile!, 'utf8'), /hooks/);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('installHooks binds store root + does not wire wrong clients', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    withTempHome(() => {
      const results = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude', 'codex'] });
      const clients = results.map((r) => r.client).sort();
      assert.deepEqual(clients, ['claude', 'codex']);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
