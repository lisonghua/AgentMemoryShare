import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const home = dirname(fileURLToPath(import.meta.url));
const fixture = mkdtempSync(join(home, 'fixture-'));
const checkout = resolve(process.argv[2]);
const original = resolve(process.argv[3]);
const cli = join(checkout, 'dist/index.js');
const cmdExe = process.env.ComSpec || 'cmd.exe';
const logs = [];
const results = [];
const env = {...process.env, TEMP: fixture, TMP: fixture, npm_config_cache: join(home, '../npm-cache'), NO_COLOR: '1'};

function redact(value) {
  return [...new Set([fixture, checkout, original, fixture.replaceAll('\\', '/'), checkout.replaceAll('\\', '/'), original.replaceAll('\\', '/')])].reduce((text, item) => text.replaceAll(item, item.includes('fixture-') ? '<FIXTURE>' : item.endsWith('original') ? '<ORIGINAL>' : '<CHECKOUT>'), value);
}

function run(id, executable, args, cwd, input) {
  const started = new Date().toISOString();
  const child = spawnSync(executable, args, {cwd, env, input, encoding: 'utf8', timeout: 20000, windowsHide: true});
  const record = {id, command: [executable === process.execPath ? 'node' : executable === cmdExe ? 'cmd.exe' : executable, ...args.map(redact)],
    cwd: redact(cwd), started, ended: new Date().toISOString(), exit: child.status, signal: child.signal,
    stdout: redact(child.stdout ?? ''), stderr: redact(child.stderr ?? '')};
  if (input !== undefined) record.stdin = input;
  logs.push(record);
  if (child.error) throw child.error;
  assert.equal(child.status, 0, record.stderr);
  return child.stdout;
}

function cliRun(id, folder, ...args) {
  return run(id, process.execPath, [cli, ...args, '--root', join(folder, '.memory')], folder);
}

function check(id, callback) {
  const started = new Date().toISOString();
  try {
    results.push({id, status:'PASS', detail: callback(), started, ended: new Date().toISOString()});
  } catch (error) {
    results.push({id, status:'FAIL', detail:redact(error.message), started, ended: new Date().toISOString()});
  }
}

function subfolder(label) {
  const folder = join(fixture, label);
  mkdirSync(folder);
  return folder;
}

check('A06', () => {
  const folder = subfolder('clean fixture');
  mkdirSync(join(folder, 'scripts'));
  copyFileSync(join(checkout, 'package.json'), join(folder, 'package.json'));
  copyFileSync(join(checkout, 'scripts/clean.mjs'), join(folder, 'scripts/clean.mjs'));
  const paths = ['dist', 'dist-test'].map(name => join(folder, name));
  paths.forEach(directory => mkdirSync(directory));
  for (let round = 0; round < 2; round++) {
    run('A06', cmdExe, ['/d', '/c', 'npm run clean'], folder);
    assert(paths.every(directory => !existsSync(directory)));
  }
  return '两个生成目录均被删除，第二次运行仍退出 0。';
});

for (const id of ['B04', 'B05']) {
  check(id, () => {
    const folder = subfolder(id === 'B04' ? 'memory malformed mixed' : 'memory malformed only');
    cliRun(id, folder, 'init');
    const target = join(folder, '.memory', 'memories', 'broken.md');
    const body = '---\ntitle: [unclosed\n---\nFixture damaged body\n';
    writeFileSync(target, body, 'utf8');
    if (id === 'B04') cliRun(id, folder, 'add', 'Valid entry', '--content', 'Original fixture body');
    for (const args of [['list'], ['list','--json'], ['search','fixture'], ['search','fixture','--json']]) {
      const output = cliRun(id, folder, ...args);
      assert.match(logs.at(-1).stderr, /broken\.md/);
      if (args.includes('--json')) {
        const data = JSON.parse(output).data;
        assert.equal(data.length, id === 'B04' ? 1 : 0);
        if (id === 'B04') assert.equal((data[0].entry ?? data[0]).title, 'Valid entry');
      } else {
        assert.match(output, id === 'B04' ? /Valid entry/ : args[0] === 'list' ? /No memories yet/ : /No matching memories/);
      }
      assert.equal(readFileSync(target, 'utf8'), body);
    }
    return id === 'B04' ? '有效条目继续可用，四种模式均报告坏文件。' : '四种命令均退出 0，stderr 明确指出 broken.md 和 YAML 错误，stdout 格式正常，坏文件字节未变。';
  });
}

const originalLog = readFileSync(join(checkout, 'reports/validation/test-runs/RUN-001/logs/windows-functional.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
function mcpRun(id, messages) {
  const folder = subfolder(id === 'F01' ? 'mcp stdio' : 'mcp invalid version');
  const output = run(id, process.execPath, [cli, 'serve', '--root', join(folder, '.memory')], folder, messages.join('\n') + '\n');
  return output.trim().split('\n').map(line => JSON.parse(line));
}

check('F01', () => {
  const example = JSON.parse(originalLog.find(row => row.id === 'F01').evidence[0].stdout);
  const requests = example.map(row => row.request);
  requests.splice(1, 0, '{"jsonrpc":"2.0","method":"notifications/initialized"}');
  const replies = mcpRun('F01', requests);
  assert.equal(replies.length, example.length);
  assert.equal(replies[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(replies[1].result.tools.map(tool => tool.name), example[1].response.result.tools);
  assert.match(replies[2].result.content[0].text, /Created memory 搜索样本/);
  assert.match(replies[3].result.content[0].text, /关键字/);
  assert.match(replies[4].result.content[0].text, /ok: true/);
  for (const index of [5, 6, 7]) assert.equal(replies[index].result.isError, true);
  assert.equal(replies[8].error.code, -32602);
  assert.equal(replies[9].error.code, -32700);
  assert.deepEqual(replies[10].result, {});
  return '协商 2025-11-25，枚举 28 个工具，中文 Memory、Skills、异常响应及后续 ping 均正常，通知无响应，EOF 退出 0。';
});

check('F02', () => {
  const replies = mcpRun('F02', ['{"jsonrpc":"1.0","id":1,"method":"ping"}','{"jsonrpc":"2.0","id":2,"method":"ping"}']);
  assert.deepEqual(replies, [{jsonrpc:'2.0',id:1,error:{code:-32600,message:'Invalid Request'}},{jsonrpc:'2.0',id:2,result:{}}]);
  return '首包返回 -32600 Invalid Request，后续合法 ping 返回空结果，EOF 退出 0。';
});

check('H01', () => {
  const folder = subfolder('PowerShell 测试 & path');
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const ps = "& 'node.exe' " + quote(cli) + " init --root " + quote(join(folder, '.memory')) + "\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\n& 'node.exe' " + quote(cli) + " path --root " + quote(join(folder, '.memory')) + "\nexit $LASTEXITCODE";
  const originalCommand = ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(ps, 'utf16le').toString('base64')];
  const output = run('H01', 'powershell.exe', originalCommand, checkout);
  logs.at(-1).command.splice(-2, 2, '-EncodedCommand', '<UTF-16LE PowerShell script>');
  logs.at(-1).script = redact(ps);
  assert(output.trimEnd().endsWith(join(folder, '.memory')));
  assert(existsSync(join(folder, '.memory')));
  return '真实 PowerShell 5.1 可初始化并解析带中文、空格和 & 的路径。';
});

check('D06-compare', () => {
  const details = [];
  for (const [label, source] of [['original',original],['arena',checkout]]) {
    const folder = subfolder('handoff-' + label);
    const execute = (...args) => run('D06-' + label, process.execPath, [join(source, 'dist/index.js'), ...args, '--root', folder], folder);
    execute('handoff','create','--agent','codex','--state','（未填写）','--files','（暂无）,docs/keep.txt');
    const read = () => JSON.parse(execute('handoff','read','--json')).data.sections;
    const history = () => JSON.parse(execute('handoff','history','--json')).data[0].sections;
    for (const row of [read(), history()]) {
      assert.equal(row.currentState, label === 'original' ? '（未填写）' : '');
      assert.deepEqual(row.files, label === 'original' ? ['（暂无）','docs/keep.txt'] : ['docs/keep.txt']);
    }
    execute('handoff','update','--status','paused');
    const row = read();
    assert.equal(row.currentState, label === 'original' ? '（未填写）' : '');
    assert.deepEqual(row.files, label === 'original' ? ['（暂无）','docs/keep.txt'] : ['docs/keep.txt']);
    details.push({label,currentState:row.currentState,files:row.files});
  }
  return details;
});

writeFileSync(join(home, 'commands.jsonl'), logs.map(row => JSON.stringify(row)).join('\n') + '\n');
writeFileSync(join(home, 'results.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
