import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const base = 'D:/tmp/agentmemoryshare-REG-001/clients';
const repo = 'D:/tmp/ams-REG-001/checkout';
const root = fs.mkdtempSync(path.join(base, 'fixtures-'));
const cli = path.join(repo, 'dist/index.js');
const node = process.execPath;
const claude = 'D:/nvm/v23.11.1/node_modules/@anthropic-ai/claude-code/bin/claude.exe';
const codex = process.argv[2];
const git = 'C:/Program Files/Git/cmd/git.exe';
const powershell = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const results = [];
const commands = [];
const events = ['session-start', 'pre-compact', 'session-end'];
let id = 'ENV';

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function read(file) { return fs.readFileSync(file, 'utf8'); }
function json(file) { return JSON.parse(read(file)); }
function writeJson(file, value) { write(file, JSON.stringify(value, null, 2) + '\n'); }
function clean(value) {
  let output = String(value ?? '');
  for (const [real, alias] of [[repo, '<CHECKOUT>'], [root, '<FIXTURE>'], [node, '<NODE>'], [claude, '<CLAUDE>'], [codex, '<CODEX>'], [process.env.USERPROFILE, '<USER>']]) {
    if (!real) continue;
    const back = real.replaceAll('/', '\\');
    for (const variant of [back, back.replaceAll('\\', '\\\\'), real.replaceAll('\\', '/')]) output = output.replaceAll(variant, alias);
  }
  return output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}
function persist() {
  writeJson(path.join(base, 'results.json'), results);
  write(path.join(base, 'commands.jsonl'), commands.map(x => JSON.stringify(x)).join('\n') + '\n');
}
function fixture(name, projectName = 'project with spaces') {
  const box = path.join(root, name);
  const home = path.join(box, 'home');
  const project = path.join(box, projectName);
  const codexHome = path.join(home, '.codex');
  const claudeHome = path.join(home, '.claude');
  const temp = path.join(box, 'temp');
  const app = path.join(box, 'app');
  for (const dir of [home, project, codexHome, claudeHome, temp, app]) fs.mkdirSync(dir, { recursive: true });
  const env = {};
  for (const key of ['SystemRoot', 'windir', 'ComSpec', 'Path', 'PATH', 'PATHEXT', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'SystemDrive', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    HOME: home, USERPROFILE: home, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome,
    APPDATA: app, LOCALAPPDATA: app, TEMP: temp, TMP: temp,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    CLAUDE_CODE_GIT_BASH_PATH: 'C:/Program Files/Git/bin/bash.exe',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', OPENAI_BASE_URL: 'http://127.0.0.1:9',
    HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1',
  });
  return { box, home, project, codexHome, claudeHome, env,
    settings: path.join(project, '.claude/settings.json'),
    hooks: path.join(project, '.agentmemory/hooks'),
    spec: path.join(project, '.agentmemory/skills/memory-skill.md'),
    codexConfig: path.join(codexHome, 'config.toml'),
    codexHooks: path.join(codexHome, 'hooks.json'),
  };
}
function run(binary, args, f, label = binary, options = {}) {
  const started = new Date().toISOString();
  const actual = spawnSync(binary, args, {
    cwd: f.project, env: f.env, encoding: 'utf8', timeout: 30000,
    windowsHide: true, ...options,
  });
  const record = {
    id, label, command: [binary, ...args].map(x => JSON.stringify(clean(x))).join(' '),
    cwd: clean(f.project), started_utc: started, ended_utc: new Date().toISOString(),
    exit: actual.status, signal: actual.signal, error: actual.error?.code,
    stdout: clean(actual.stdout), stderr: clean(actual.stderr),
  };
  commands.push(record);
  persist();
  return record;
}
function ams(f, args, altCli = cli) { return run(node, [altCli, ...args], f, 'agentmemory'); }
function install(f, clients = ['codex'], extra = []) { return ams(f, ['install', ...clients, '--local', '--project', f.project, '--root', f.project, ...extra]); }
function hooks(f, clients = [], storeRoot = f.project, altCli = cli) { return ams(f, ['install-hooks', ...clients, '--local', '--project', f.project, '--root', storeRoot], altCli); }
function ok(record) { assert.equal(record.exit, 0, record.stdout + record.stderr + (record.error ?? '')); }
async function test(caseId, title, expected, fn) {
  id = caseId;
  const started = new Date().toISOString();
  try {
    const actual = await fn();
    results.push({ id, title, expected, status: actual?.status ?? 'PASS', actual: clean(actual?.actual ?? actual), started_utc: started, ended_utc: new Date().toISOString() });
  } catch (error) {
    results.push({ id, title, expected, status: 'FAIL', actual: clean(error.message), started_utc: started, ended_utc: new Date().toISOString() });
  }
  persist();
  console.log(id, results.at(-1).status, results.at(-1).actual);
}
function snapshots(files) {
  return files.map(file => ({ file: clean(file), content: read(file), mtime_ms: fs.statSync(file).mtimeMs }));
}
function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(file) : [file];
  }).sort();
}
function stateLog(f) {
  const file = path.join(f.hooks, 'state-log.jsonl');
  return fs.existsSync(file) ? read(file).trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : [];
}
const envFixture = fixture('versions');
ok(run(claude, ['--version'], envFixture, 'Claude version'));
const help = run(claude, ['--help'], envFixture, 'Claude help');
ok(help);
help.stdout = help.stdout.split(/\r?\n/).slice(0, 30).join('\n');
ok(run(codex, ['--version'], envFixture, 'Codex version'));
ok(run(codex, ['--help'], envFixture, 'Codex help'));
ok(run(claude, ['--help'], envFixture, 'Claude help verified'));
ok(run(powershell, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], envFixture, 'PowerShell version'));

await test('BUG-011', 'install-hooks 同参数重跑幂等', '脚本、配置、备份和规范的内容及 mtime 均保持一致，改变 root 后更新脚本。', async () => {
  const f = fixture('idempotent');
  writeJson(f.settings, { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'cmd.exe /d /c exit 0' }] }] }, permissions: { deny: ['Read(./fixture-private)'] } });
  write(f.codexConfig, '# preserved comment\nmodel = "fixture-model"\n');
  writeJson(f.codexHooks, { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cmd.exe /d /c exit 0' }] }] } });
  ok(hooks(f));
  const tracked = [...filesUnder(f.project), ...filesUnder(f.codexHome)].sort();
  const before = snapshots(tracked);
  await delay(1200);
  ok(hooks(f));
  const afterFiles = [...filesUnder(f.project), ...filesUnder(f.codexHome)].sort();
  assert.deepEqual(afterFiles, tracked);
  const after = snapshots(tracked);
  commands.at(-1).observations = before.map((item, index) => ({ file: item.file, before_mtime_ms: item.mtime_ms, after_mtime_ms: after[index].mtime_ms, same_bytes: item.content === after[index].content }));
  assert.deepEqual(after, before);
  const newRoot = path.join(f.box, 'changed root');
  fs.mkdirSync(newRoot);
  ok(hooks(f, ['claude'], newRoot));
  for (const event of events) assert.ok(read(path.join(newRoot, '.agentmemory', 'hooks', event + '.ps1')).includes(newRoot));
  return `${tracked.length} 个脚本、配置、备份和规范文件经间隔 1.2 秒的重跑后字节与 mtime 全部一致。改用新 root 后三个脚本均包含新路径。`;
});

const asciiRuntime = path.join(root, 'ascii runtime');
fs.mkdirSync(asciiRuntime);
for (const item of ['dist', 'node_modules', 'package.json']) fs.cpSync(path.join(repo, item), path.join(asciiRuntime, item), { recursive: true });
const asciiCli = path.join(asciiRuntime, 'dist/index.js');
await test('BUG-012', 'PowerShell 5.1 中文空格路径', '三个实际 .ps1 退出 0，原中文目录收到三个事件与交接，兄弟目录无乱码新增。', async () => {
  const f = fixture('chinese', '中文 项目');
  ok(hooks(f, ['claude'], f.project, asciiCli));
  const before = fs.readdirSync(f.box).sort();
  for (const event of events) {
    const script = path.join(f.hooks, event + '.ps1');
    assert.equal(fs.readFileSync(script).subarray(0, 3).toString('hex'), 'efbbbf');
    ok(run(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], f, event));
  }
  const logged = stateLog(f);
  assert.deepEqual(logged.map(item => item.event), events);
  assert.ok(fs.existsSync(path.join(f.project, '.agentmemory/handoffs/current.md')));
  assert.deepEqual(fs.readdirSync(f.box).sort(), before);
  commands.at(-1).observations = { events: logged, sibling_directories_unchanged: true, utf8_bom: 'efbbbf' };
  return 'Windows PowerShell 5.1 三个脚本均退出 0，真实“中文 项目”目录按顺序记录 session-start、pre-compact、session-end，current.md 存在，未新增乱码兄弟目录。';
});

await test('BUG-013', 'Claude Code 生成配置实际 SessionStart', '未经手改的生成 hooks 配置触发真实客户端 SessionStart，并保留用户 matcher 项及配置。', async () => {
  const f = fixture('claude-start');
  ok(run(git, ['init', '-q'], f, 'git init'));
  const userEntry = { matcher: 'startup', hooks: [{ type: 'command', command: 'cmd.exe /d /c echo USER-HOOK-RETAINED' }] };
  writeJson(f.settings, { permissions: { deny: ['Read(./fixture-private)'] }, hooks: { SessionStart: [userEntry] } });
  ok(hooks(f, ['claude']));
  ok(hooks(f, ['claude']));
  const settings = json(f.settings);
  assert.deepEqual(settings.hooks.SessionStart[0], userEntry);
  assert.equal(settings.hooks.SessionStart.length, 2);
  assert.deepEqual(settings.permissions, { deny: ['Read(./fixture-private)'] });
  for (const event of ['SessionStart', 'PreCompact', 'Stop']) assert.ok(settings.hooks[event].some(entry => entry.hooks.some(hook => hook.type === 'command' && hook.command.includes('.ps1'))));
  writeJson(path.join(f.claudeHome, '.claude.json'), { hasCompletedOnboarding: true, projects: { [f.project.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true } } });
  const debug = path.join(f.box, 'claude-init.log');
  const launched = run(claude, ['--init-only', '--setting-sources', 'project,local', '--debug-file', debug], f, 'Claude generated config init-only');
  ok(launched);
  const observations = fs.existsSync(debug) ? read(debug).split(/\r?\n/).filter(line => /SessionStart|PreCompact|Stop|hooks for|validation|matching hook|USER-HOOK-RETAINED/i.test(line)).filter(line => !/secret|credential|token|api.key/i.test(line)).slice(-35).map(clean) : [];
  launched.observations = observations;
  write(path.join(base, 'claude-init-evidence.log'), observations.join('\n') + '\n');
  const logged = stateLog(f);
  assert.equal(logged.length, 1, '真实 Claude init-only 未记录唯一 SessionStart 事件。');
  assert.equal(logged[0].event, 'session-start');
  assert.ok(observations.some(line => /session-start.ps1/.test(line) && /status 0|success/.test(line)), '调试证据未包含产品 hook 成功。');
  assert.deepEqual(json(f.settings), settings);
  launched.state_events = logged;
  return 'Claude Code 2.1.353 通过未经手改的安装配置实际执行 SessionStart，产品脚本退出 0，生成 1 条 session-start。已有 startup matcher 和权限配置保留，重跑无重复，PreCompact/Stop 均为客户端嵌套结构。';
});

async function rpcCodex(f, label, method, params) {
  const started = new Date().toISOString();
  const child = spawn(codex, ['app-server', '--stdio'], { cwd: f.project, env: f.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '';
  let stderr = '';
  let pending = '';
  let response;
  let error;
  const sent = [];
  const send = value => { sent.push(value); child.stdin.write(JSON.stringify(value) + '\n'); };
  const exit = await new Promise(resolve => {
    const timer = setTimeout(() => { error = 'ETIMEDOUT'; child.kill(); }, 20000);
    child.on('error', event => { error = event.code; });
    child.stdin.on('error', event => { error = event.code; });
    child.once('close', code => { clearTimeout(timer); resolve(code); });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      pending += chunk;
      let end;
      while ((end = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.id !== 1 && message.id !== 2) continue;
        stdout += line + '\n';
        if (message.id === 1) {
          send({ method: 'initialized' });
          send({ id: 2, method, params });
        }
        if (message.id === 2) { response = message; child.stdin.end(); }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'ams-regression', version: '1.0.0' }, capabilities: { experimentalApi: true } } });
  });
  const record = { id, label, command: '<CODEX> app-server --stdio', requests: JSON.parse(clean(JSON.stringify(sent))), cwd: clean(f.project), started_utc: started, ended_utc: new Date().toISOString(), exit, error, stdout: clean(stdout), stderr: clean(stderr) };
  commands.push(record);
  persist();
  return { response, record };
}

await test('BUG-014', 'Codex 实际 Hooks 发现与保留', '真实 Codex hooks/list 列出三个安装事件及脚本，既有 Hooks 保留，旧 TOML 块迁移且 MCP 保留。', async () => {
  const f = fixture('codex-discovery');
  const userEntry = { hooks: [{ type: 'command', command: 'cmd.exe /d /c exit 0' }] };
  writeJson(f.codexHooks, { hooks: { SessionStart: [userEntry] } });
  const originalToml = '# fixture preserved\n[mcp_servers.existing]\ncommand = "node"\nargs = ["other.js"]\n\n[hooks.session-start]\ncommand = "legacy-start"\n\n[hooks.pre-compact]\ncommand = "legacy-compact"\n\n[hooks.session-end]\ncommand = "legacy-end"\n';
  write(f.codexConfig, originalToml);
  ok(hooks(f, ['codex']));
  assert.equal(read(f.codexConfig + '.bak'), originalToml);
  assert.ok(read(f.codexConfig).includes('[mcp_servers.existing]'));
  assert.ok(!read(f.codexConfig).includes('[hooks.'));
  assert.deepEqual(json(f.codexHooks).hooks.SessionStart[0], userEntry);
  ok(hooks(f, ['codex']));
  const strict = run(codex, ['app-server', '--strict-config', '--print-startup-config'], f, 'Codex strict config');
  ok(strict);
  const probe = await rpcCodex(f, 'Codex generated hooks/list', 'hooks/list', { cwds: [f.project] });
  ok(probe.record);
  assert.ok(probe.response?.result, probe.record.stdout + probe.record.stderr);
  const entries = probe.response.result.data[0];
  assert.deepEqual(entries.errors, []);
  const installed = entries.hooks.filter(hook => hook.command.includes('.agentmemory'));
  assert.equal(installed.length, 3);
  assert.deepEqual(installed.map(hook => hook.eventName).sort(), ['preCompact', 'sessionEnd', 'sessionStart']);
  for (const event of events) assert.ok(installed.some(hook => hook.command.includes(event + '.ps1')));
  assert.ok(entries.hooks.some(hook => hook.command === 'cmd.exe /d /c exit 0'));
  probe.record.observations = { product_hooks: installed.length, preserved_user_hooks: entries.hooks.length - installed.length, trust_statuses: installed.map(hook => hook.trustStatus), warnings: entries.warnings };
  return `Codex ${entries.hooks.length} 条 Hooks 中包含三个产品事件及原有用户命令，三个产品事件均可从 hooks.json 发现，信任状态为 ${installed.map(hook => hook.trustStatus).join('/')}。旧 TOML Hooks 块清除，MCP 保留，原配置备份逐字节一致，重跑无重复。`;
});

await test('BUG-015', '显式 CODEX_HOME 安装/预览/备份/客户端', '所有 Codex 安装入口使用显式目录，真实客户端读取成功，默认目录保持原样，未设时默认路径有效。', async () => {
  const f = fixture('explicit-home');
  const explicit = path.join(f.box, 'explicit codex data');
  fs.mkdirSync(explicit);
  f.env.CODEX_HOME = explicit;
  const config = path.join(explicit, 'config.toml');
  const hookConfig = path.join(explicit, 'hooks.json');
  const original = '# explicit fixture\nmodel = "fixture-model"\n';
  write(config, original);
  writeJson(hookConfig, { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'cmd.exe /d /c exit 0' }] }] } });
  const initialFiles = filesUnder(f.box);
  const before = snapshots(initialFiles);
  const print = install(f, ['codex'], ['--print']);
  ok(print);
  assert.ok(print.stdout.includes('explicit codex data'));
  assert.deepEqual(filesUnder(f.box), initialFiles);
  assert.deepEqual(snapshots(initialFiles), before);
  const printHooks = ams(f, ['install-hooks', 'codex', '--local', '--project', f.project, '--root', f.project, '--print']);
  ok(printHooks);
  assert.ok(printHooks.stdout.includes('explicit codex data'));
  assert.deepEqual(filesUnder(f.box), initialFiles);
  assert.deepEqual(snapshots(initialFiles), before);
  ok(install(f));
  assert.equal(read(config + '.bak'), original);
  ok(run(codex, ['mcp', 'get', 'memory', '--json'], f, 'Codex explicit home mcp get'));
  ok(hooks(f, ['codex']));
  assert.ok(fs.existsSync(hookConfig + '.bak'));
  assert.ok(fs.existsSync(config));
  assert.deepEqual(filesUnder(f.codexHome), []);
  const rerunFiles = [...filesUnder(f.project), ...filesUnder(explicit)].sort();
  const snapshot = snapshots(rerunFiles);
  await delay(1100);
  ok(install(f));
  ok(hooks(f, ['codex']));
  assert.deepEqual(snapshots(rerunFiles), snapshot);
  return '显式 CODEX_HOME 下的预览无写入，MCP 安装、Hooks 安装和备份均落在指定目录，真实 Codex mcp get 退出 0，备用 HOME/.codex 无文件。重跑字节及 mtime 不变。';
});

await test('BUG-015-default', '未设置 CODEX_HOME 的默认目录', '安装、预览和 Hooks 写入隔离 HOME/.codex，Codex 使用相同默认目录。', async () => {
  const f = fixture('default-home');
  delete f.env.CODEX_HOME;
  const original = '# default fixture\nmodel = "fixture-model"\n';
  write(f.codexConfig, original);
  const preview = install(f, ['codex'], ['--print']);
  ok(preview);
  assert.ok(preview.stdout.includes('.codex'));
  assert.equal(read(f.codexConfig), original);
  assert.deepEqual(filesUnder(f.project), []);
  ok(install(f));
  assert.equal(read(f.codexConfig + '.bak'), original);
  ok(hooks(f, ['codex']));
  assert.ok(fs.existsSync(f.codexHooks));
  const content = json(f.codexHooks);
  assert.deepEqual(Object.keys(content.hooks).sort(), ['PreCompact', 'SessionEnd', 'SessionStart']);
  ok(run(codex, ['mcp', 'get', 'memory', '--json'], f, 'Codex default home mcp get'));
  return '未设置 CODEX_HOME 时 MCP 安装及 Hooks 使用隔离 HOME/.codex，原配置备份一致，真实 Codex mcp get 退出 0。';
});
await test('G12', 'Codex 实际连接本地 MCP', '真实 app-server 枚举 28 个工具。', async () => {
  const f = fixture('codex-mcp');
  ok(install(f));
  const probe = await rpcCodex(f, 'Codex actual MCP tool discovery', 'mcpServerStatus/list', { serverName: 'memory', detail: 'toolsAndAuthOnly' });
  ok(probe.record);
  const server = probe.response?.result?.data.find(entry => entry.name === 'memory');
  assert.ok(server, probe.record.stdout);
  const tools = Object.keys(server.tools);
  for (const tool of ['memory_create', 'task_create', 'handoff_read', 'lock_acquire', 'skill_check']) assert.ok(tools.includes(tool));
  assert.equal(tools.length, 28);
  probe.record.stdout = JSON.stringify({ name: server.name, tool_count: tools.length, tools, connectionStatus: server.connectionStatus });
  return `Codex app-server 启动本地 MCP 并枚举 ${tools.length} 个工具。`;
});

await test('G13', '客户端模型会话生命周期触发', '真实客户端自动触发 PreCompact 与 Stop/SessionEnd。', async () => ({ status: 'BLOCKED', actual: '隔离客户端配置没有登录状态，未建立模型会话，缺少真实 PreCompact 与 Stop/SessionEnd 自动触发条件。BUG-012 已验证直接执行三个脚本，BUG-013 已验证实际 Claude SessionStart，BUG-014 已验证实际 Codex 发现三个事件。' }));

const summary = ['# REG-001 客户端验证', '', ...results.map(result => `- ${result.id} ${result.status}。${result.actual}`), '', '日志 commands.jsonl 记录命令、退出码、起止时间和输出。Claude 调试证据仅保留相关 Hooks 行。环境变量仅在测试子进程生效，未复制凭据，客户端网络端点与代理设为隔离回环地址。', `夹具根目录 ${clean(root)}`, ''].join('\n');
write(path.join(base, 'summary.md'), summary);
persist();
console.log(JSON.stringify({ root, results: results.map(result => ({ id: result.id, status: result.status })) }));
process.exitCode = results.some(result => result.status === 'FAIL') ? 1 : 0;
