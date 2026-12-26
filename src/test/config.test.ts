import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installClients, codexHome, configPathFor, type InstallOptions } from '../config.js';

function freshProject(): { project: string } {
  const project = mkdtempSync(join(tmpdir(), 'ams-install-'));
  return { project };
}

function opts(project: string, staticHome?: string): InstallOptions {
  void staticHome;
  return {
    projectDir: project,
    serverName: 'memory',
    command: 'npx',
    args: ['-y', 'agentmemory-share', 'serve'],
  };
}

test('claude: created and idempotent on re-run', () => {
  const { project } = freshProject();
  try {
    const [r1] = installClients(['claude'], opts(project));
    assert.equal(r1.action, 'created');
    const before = readFileSync(r1.file, 'utf8');
    const fileText = JSON.parse(before);
    assert.equal(fileText.mcpServers.memory.command, 'npx');
    const [r2] = installClients(['claude'], opts(project));
    assert.equal(r2.action, 'unchanged');
    assert.equal(readFileSync(r1.file, 'utf8'), before);
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test('claude: preserves unrelated servers and other keys', () => {
  const { project } = freshProject();
  try {
    writeFileSync(join(project, '.mcp.json'), JSON.stringify({
      mcpServers: { other: { command: 'x', args: ['y'] } },
      otherRoot: true,
    }, null, 2));
    const [r] = installClients(['claude'], opts(project));
    assert.equal(r.action, 'updated');
    const text = JSON.parse(readFileSync(r.file, 'utf8'));
    assert.equal(text.otherRoot, true);
    assert.equal(text.mcpServers.other.command, 'x');
    assert.equal(text.mcpServers.memory.command, 'npx');
    // backup exists before the write
    assert.ok(existsSync(r.file + '.bak'));
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test('cursor + copilot: mcpServers vs servers shape', () => {
  const { project } = freshProject();
  try {
    const [rc] = installClients(['cursor'], opts(project));
    const cursor = JSON.parse(readFileSync(rc.file, 'utf8'));
    assert.ok(cursor.mcpServers.memory);

    const [rp] = installClients(['copilot'], opts(project));
    const copilot = JSON.parse(readFileSync(rp.file, 'utf8'));
    assert.ok(copilot.servers.memory);
    assert.equal(copilot.servers.memory.type, 'stdio');
    assert.equal(copilot.servers.memory.command, 'npx');
  } finally { rmSync(project, { recursive: true, force: true }); }
});

test('codex: writes [mcp_servers.memory] and skips when unchanged', () => {
  const { project } = freshProject();
  const fakeHome = mkdtempSync(join(tmpdir(), 'ams-codex-home-'));
  try {
    mkdirSync(join(fakeHome, '.codex'), { recursive: true });
    writeFileSync(join(fakeHome, '.codex', 'config.toml'), '[mcp_servers.other]\ncommand = "other-cmd"\nargs = ["x"]\n');
    const prevHome = process.env.HOME;
    const prevCodexHome = process.env.CODEX_HOME;
    process.env.HOME = fakeHome;
    delete process.env.CODEX_HOME;
    try {
      // Install the codex client.
      const [r1] = installClients(['codex'], opts(project));
      assert.equal(r1.action, 'updated');
      const text = readFileSync(r1.file, 'utf8');
      assert.match(text, /other-cmd/);
      assert.match(text, /\[mcp_servers\.memory\]/);

      const backupAfterFirst = readFileSync(r1.file + '.bak', 'utf8');

      // Re-running is a no-op: the file is identical, and no new backup is made.
      const [r2] = installClients(['codex'], opts(project));
      assert.equal(r2.action, 'unchanged');
      assert.equal(readFileSync(r1.file, 'utf8'), text);
      assert.equal(readFileSync(r1.file + '.bak', 'utf8'), backupAfterFirst);
    } finally {
      process.env.HOME = prevHome;
      if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
      else delete process.env.CODEX_HOME;
    }
  } finally { rmSync(project, { recursive: true, force: true }); rmSync(fakeHome, { recursive: true, force: true }); }
});

test('codexHome respects the HOME env override (Windows-safe)', () => {
  const prevHome = process.env.HOME;
  const prevCodexHome = process.env.CODEX_HOME;
  try {
    delete process.env.CODEX_HOME;
    process.env.HOME = '/tmp/some-fake-home';
    // codexHome() is the ".codex" directory itself, not the home directory.
    assert.equal(codexHome(), join('/tmp/some-fake-home', '.codex'));
    delete process.env.HOME;
    // falls back to os.homedir() — must be a non-empty string
    assert.ok(typeof codexHome() === 'string' && codexHome().length > 0);
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    else delete process.env.HOME;
    if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
    else delete process.env.CODEX_HOME;
  }
});

test('BUG-015: codexHome honours an explicit CODEX_HOME as the .codex directory', () => {
  const prevHome = process.env.HOME;
  const prevCodexHome = process.env.CODEX_HOME;
  try {
    process.env.HOME = '/tmp/some-fake-home';
    process.env.CODEX_HOME = '/tmp/explicit-codex-home';
    // Used as-is: no extra ".codex" segment is appended.
    assert.equal(codexHome(), '/tmp/explicit-codex-home');

    const project = freshProject().project;
    assert.equal(configPathFor('codex', project), join('/tmp/explicit-codex-home', 'config.toml'));
    rmSync(project, { recursive: true, force: true });
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    else delete process.env.HOME;
    if (prevCodexHome !== undefined) process.env.CODEX_HOME = prevCodexHome;
    else delete process.env.CODEX_HOME;
  }
});
