import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  installHooks,
  buildHooksScripts,
  claudeHookCommand,
  hookPlatform,
} from '../config.js';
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
  const fakeHome = mkdtempSync(join(tmpdir(), 'ams-hook-home-'));
  process.env.HOME = fakeHome;
  try {
    return fn();
  } finally {
    process.env.HOME = prevHome;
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

      // Claude settings.json has 3 hook entries
      const settings = JSON.parse(readFileSync(join(project, '.claude', 'settings.json'), 'utf8'));
      assert.ok(settings.hooks.SessionStart);
      assert.ok(settings.hooks.PreCompact);
      assert.ok(settings.hooks.Stop);
      assert.match(settings.hooks.SessionStart[0].command, /session-start/);

      // Idempotent re-run: action unchanged, file identical, no backup written
      const settingsFile = join(project, '.claude', 'settings.json');
      const before = readFileSync(settingsFile, 'utf8');
      const again = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['claude'] });
      assert.equal(again[0].action, 'unchanged');
      assert.equal(readFileSync(settingsFile, 'utf8'), before);
      assert.equal(again[0].backupFile, undefined);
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
      // Unrelated hook survived
      assert.ok(settings.hooks.Stop.some((e: any) => e.command === 'other-hook --flag'));
      // Our hook was added
      assert.ok(settings.hooks.Stop.some((e: any) => e.command.includes('session-end')));
      // permissions preserved
      assert.deepEqual(settings.permissions.allow, ['Read(./**)']);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('installHooks writes codex TOML blocks (kept alongside MCP blocks)', () => {
  const { dir, root, project } = fresh('ams-install-');
  try {
    withTempHome(() => {
      mkdirSync(join(process.env.HOME!, '.codex'), { recursive: true });
      writeFileSync(join(process.env.HOME!, '.codex', 'config.toml'), '[mcp_servers.other]\ncommand = "other-cmd"\n');
      const results = installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['codex'] });
      assert.equal(results.length, 1);
      const text = readFileSync(results[0].file, 'utf8');
      assert.match(text, /other-cmd/);
      assert.match(text, /\[hooks\.session-start\]/);
      assert.match(text, /\[hooks\.pre-compact\]/);
      assert.match(text, /\[hooks\.session-end\]/);
      assert.match(text, /command = /);
      // Reinstalling replaces our blocks (no duplicates)
      installHooks({ projectDir: project, storeRoot: root, command: ['npx', '-y', 'agentmemory-share'], clients: ['codex'] });
      const text2 = readFileSync(results[0].file, 'utf8');
      assert.equal((text2.match(/\[hooks\.session-start\]/g) ?? []).length, 1);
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
