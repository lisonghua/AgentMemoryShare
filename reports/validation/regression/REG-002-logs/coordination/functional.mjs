
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdir, mkdtemp, readdir, stat, link } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const workspace = 'D:/tmp/agentmemoryshare-REG-002/coordination';
await mkdir(workspace, {recursive: true});
const fixtureBank = await mkdtemp(path.join(workspace, 'fixtures-'));
const results = [];
const trace = [];
const cli = path.resolve('dist/index.js');
const ansi = /\x1b\[[0-9;]*m/g;

async function cliRun(caseId, fixture, ...args) {
  const started = new Date().toISOString();
  const rootOption = args[0] === 'lock' && args[1] === 'acquire' ? '-R' : '--root';
  const full = [...args, rootOption, fixture];
  const evidence = { case: caseId, command: ['node', 'dist/index.js', ...args, rootOption, '<fixtures>/' + path.basename(fixture)], started };
  trace.push(evidence);
  return await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [cli, ...full], {
      cwd: fixture,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', TEMP: fixtureBank, TMP: fixtureBank },
    }, (error, stdout, stderr) => {
      Object.assign(evidence, {
        ended: new Date().toISOString(),
        exit: error?.code ?? (error ? null : 0),
        stdout: stdout.replace(ansi, '').trimEnd(),
        stderr: stderr.replace(ansi, '').trimEnd(),
      });
      if (error && typeof error.code !== 'number') return reject(error);
      resolve(evidence);
    });
    evidence.pid = child.pid;
  });
}

function exit(result, expected = 0, pattern) {
  assert.equal(result.exit, expected, 'Expected process exit ' + expected + ', actual ' + result.exit + ': ' + (result.stderr || result.stdout));
  if (pattern) assert.match(result.stdout + '\n' + result.stderr, pattern);
  return result;
}

const data = (result) => JSON.parse(exit(result).stdout).data;
const idOf = (result, kind = 'task') => exit(result).stdout.match(new RegExp(kind + '-[a-z0-9]+-[a-z0-9]+'))?.[0] ?? assert.fail(result.stdout);

async function record(caseId, label, expected, test) {
  const fixture = path.join(fixtureBank, caseId + ' 场景 with spaces');
  await mkdir(fixture);
  const started = new Date().toISOString();
  let row;
  try {
    const observed = await test((...args) => cliRun(caseId, fixture, ...args), fixture);
    row = { status: 'PASS', observed };
  } catch (error) {
    row = { status: 'FAIL', observed: error.message };
  }
  results.push({ id: caseId, label, expected, ...row, started, ended: new Date().toISOString() });
}

await record('C01', 'Task 创建、读取、列表和 next', '新建任务为 pending，字段正确，过滤及 next 返回最旧的待处理任务', async (run) => {
  const first = idOf(await run('task', 'create', '首个任务', '-d', '测试说明', '-f', 'docs/a.md,src/b.ts'));
  const second = idOf(await run('task', 'create', '第二个任务'));
  const got = data(await run('task', 'get', first, '--json'));
  assert.equal(got.title, '首个任务');
  assert.equal(got.description, '测试说明');
  assert.equal(got.status, 'pending');
  assert.equal(got.owner, null);
  assert.deepEqual(got.files, ['docs/a.md', 'src/b.ts']);
  const rows = data(await run('task', 'list', '--status', 'pending', '--json'));
  assert.deepEqual(rows.map(r => r.id), [second, first]);
  assert.equal(data(await run('task', 'next', '--json')).id, first);
  return '两条 pending，按新到旧列表，next 为最旧，中文标题、描述、文件字段与输入一致';
});

await record('C02', 'Task Claim、状态与进度、完成', '领取绑定 owner，可设 blocked 和恢复，complete 落盘为 completed / 100% 且携带结果', async (run) => {
  const id = idOf(await run('task', 'create', 'Build progress fixture'));
  exit(await run('task', 'claim', id, '-a', 'codex', '--note', 'assigned for test'), 0, /owner codex/);
  exit(await run('task', 'update', id, '--status', 'blocked', '--progress', '0.4', '--notes', 'waiting on review'), 0, /blocked, 40%/);
  const [awaiting] = data(await run('task', 'list', '--owner', 'codex', '--status', 'blocked', '--json'));
  assert.equal(awaiting.progress, 0.4);
  assert.equal(awaiting.progressNotes, 'waiting on review');
  assert.equal(awaiting.id, id);
  exit(await run('task', 'update', id, '--status', 'in-progress', '--progress', '0.75'), 0, /in-progress, 75%/);
  exit(await run('task', 'complete', id, '--summary', 'all done'));
  const got = data(await run('task', 'get', id, '--json'));
  assert.equal(got.status, 'completed');
  assert.equal(got.progress, 1);
  assert.equal(got.result, 'all done');
  assert.equal(got.history.at(-1).event, 'completed');
  return 'codex 领取，blocked/40% → in-progress/75% → completed/100%，保留完成摘要与审计历史';
});

await record('C03', 'Task 失败、重领、取消', 'fail 清除 owner；可重领；cancel 为终态且重复取消幂等', async (run) => {
  const id = idOf(await run('task', 'create', 'Failure and cancellation fixture'));
  exit(await run('task', 'claim', id, '-a', 'codex'));
  exit(await run('task', 'fail', id, '--reason', 'fixture failed'));
  const failed = data(await run('task', 'get', id, '--json'));
  assert.equal(failed.status, 'failed');
  assert.equal(failed.owner, null);
  assert.equal(failed.result, 'fixture failed');
  exit(await run('task', 'claim', id, '-a', 'claude-code'), 0, /owner claude-code/);
  exit(await run('task', 'cancel', id));
  const before = data(await run('task', 'get', id, '--json'));
  exit(await run('task', 'cancel', id));
  const after = data(await run('task', 'get', id, '--json'));
  assert.deepEqual(after, before);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.owner, null);
  exit(await run('task', 'claim', id, '-a', 'codex'), 1, /Cannot claim a cancelled task/);
  return 'failed 释放领取人，可由 claude-code 重领；取消后重复取消无改动，Claim 被拒绝';
});

await record('C04', 'Task 非法状态、非法进度和重复领取', '未知状态、越界进度、非法转换及不同代理的重复领取应拒绝且不误改记录', async (run) => {
  const id = idOf(await run('task', 'create', 'Validation fixture'));
  exit(await run('task', 'update', id, '--status', 'invalid-status'), 1, /status must be one of/);
  exit(await run('task', 'update', id, '--status', 'completed'), 1, /Invalid status transition pending/);
  exit(await run('task', 'update', id, '--progress', '1.01'), 1, /Progress must be a number between/);
  exit(await run('task', 'claim', id, '-a', 'codex'), 0, /owner codex/);
  const original = data(await run('task', 'get', id, '--json'));
  exit(await run('task', 'claim', id, '-a', 'claude-code'), 1, /already claimed by codex/);
  assert.deepEqual(data(await run('task', 'get', id, '--json')), original);
  exit(await run('task', 'claim', id, '-a', 'codex'), 0, /owner codex/);
  const renewed = data(await run('task', 'get', id, '--json'));
  assert.equal(renewed.owner, 'codex');
  assert.equal(renewed.history.at(-1).event, 'reclaimed');
  return '4 次错误调用均 exit 1；其他代理争抢未改盘；同个代理重复 Claim 成功且归属不变，历史写 reclaimed';
});

await record('C05', 'Task 含无效后缀的进度输入', '拒绝 0.5oops 并保留原进度 0', async (run) => {
  const id = idOf(await run('task', 'create', 'Progress validation'));
  const update = await run('task', 'update', id, '--progress', '0.5oops');
  const got = data(await run('task', 'get', id, '--json'));
  assert.ok(update.exit !== 0 && got.progress === 0, 'task update exit ' + update.exit + '，stdout: ' + update.stdout + '，随后 task get 返回 progress=' + got.progress);
  assert.match(update.stderr, /progress/i);
  for (const progress of ['0', '0.5', '1']) {
    exit(await run('task', 'update', id, '--progress', progress));
    assert.equal(data(await run('task', 'get', id, '--json')).progress, Number(progress));
  }
  return '0.5oops 退出 1，原进度仍为 0；0、0.5、1 可正确写入和读取';
});

await record('C06', 'Task 由 update 标记取消后是否清理领取', '任一合法的取消路径都会返回 cancelled 并清除领取方及时间', async (run) => {
  const id = idOf(await run('task', 'create', 'Terminal state consistency'));
  exit(await run('task', 'claim', id, '-a', 'codex'));
  exit(await run('task', 'update', id, '--status', 'cancelled'));
  const got = data(await run('task', 'get', id, '--json'));
  const ownerList = data(await run('task', 'list', '--owner', 'codex', '--status', 'cancelled', '--json'));
  assert.ok(got.status === 'cancelled' && got.owner === null && !got.claimTime && ownerList.length === 0,
    'update 返回 exit 0，记录 status=' + got.status + '、owner=' + got.owner + '，claimTime ' + (got.claimTime ? '仍存在' : '已清空') + '；按 owner/status 筛选仍有 ' + ownerList.length + ' 条');
  exit(await run('task', 'claim', id, '-a', 'codex'), 1, /Cannot claim a cancelled task/);
  return '通用 update 取消后 owner=null、claimTime 缺失，原 owner 的取消列表为空，重新领取退出 1';
});

await record('D01', 'Handoff 创建、读取、更新和历史', '正文和清单完整，更新保留其他字段，历史含两次创建且按新到旧排列', async (run) => {
  exit(await run('handoff', 'create', '--agent', 'codex', '--state', '正在验证', '--tasks', 'task-fixture-a,task-fixture-b', '--completed', '调研', '--open', '交接', '--files', 'docs/a.md', '--next', '复测'));
  const first = data(await run('handoff', 'read', '--json'));
  assert.equal(first.sections.currentState, '正在验证');
  assert.deepEqual(first.sections.completed, ['调研']);
  assert.deepEqual(first.sections.open, ['交接']);
  assert.deepEqual(first.sections.files, ['docs/a.md']);
  assert.deepEqual(first.sections.next, ['复测']);
  assert.deepEqual(first.tasks, ['task-fixture-a', 'task-fixture-b']);
  exit(await run('handoff', 'update', '--status', 'paused'));
  const update = data(await run('handoff', 'read', '--json'));
  assert.equal(update.status, 'paused');
  assert.deepEqual(update.tasks, first.tasks);
  assert.deepEqual(update.sections, first.sections);
  exit(await run('handoff', 'create', '--agent', 'claude-code', '--from', 'codex', '--state', '接续验证'));
  const history = data(await run('handoff', 'history', '--json'));
  assert.equal(history.length, 2);
  assert.deepEqual(history.map(row => row.agent), ['claude-code', 'codex']);
  assert.equal(history[1].sections.currentState, '正在验证');
  assert.equal(history[0].createdFrom, 'codex');
  assert.ok(Date.parse(history[0].timestamp) > Date.parse(history[1].timestamp));
  assert.equal(data(await run('handoff', 'history', '-n', '1', '--json')).length, 1);
  return '两次创建的中英文内容可读，更新保留其他字段，history 顺序正确且支持限制';
});

await record('D02', 'Handoff 缺失时读取、更新和查看历史', 'read 说明无快照，update 失败，history 返回空', async (run) => {
  exit(await run('handoff', 'read'), 0, /No handoff recorded yet/);
  exit(await run('handoff', 'update', '--status', 'paused'), 1, /No handoff found/);
  assert.deepEqual(data(await run('handoff', 'history', '--json')), []);
  return 'read exit 0 并提示无记录，update exit 1，history 返回空数组';
});

await record('D03', 'Handoff 异常 Markdown 的读取与更新', '无法根据损坏的快照安全更新时给出明确错误，原文件与正文被保留', async (run, fixture) => {
  exit(await run('handoff', 'create', '--agent', 'codex', '--state', 'original session state'));
  const current = path.join(fixture, '.agentmemory', 'handoffs', 'current.md');
  const malformed = '---\nagent: codex\nstatus: in-progress\n\noriginal session state without closing fence\n';
  await writeFile(current, malformed, 'utf8');
  trace.push({case:'D03', fixtureEdit:'.agentmemory/handoffs/current.md', content: malformed});
  const read = await run('handoff', 'read', '--json');
  const update = await run('handoff', 'update', '--status', 'paused');
  const after = await readFile(current, 'utf8');
  trace.push({case:'D03', afterUpdate:after});
  assert.ok(read.exit !== 0 && update.exit !== 0 && after === malformed,
    '损坏的快照 read exit ' + read.exit + '、update exit ' + update.exit + '，原正文' + (after.includes('original session state') ? '保留' : '被丢弃') + '，stderr: ' + (read.stderr || update.stderr || '(空)'));
  assert.match(read.stderr, /Malformed handoff snapshot in handoffs\/current\.md/);
  assert.match(update.stderr, /Malformed handoff snapshot in handoffs\/current\.md/);
  return '读取和更新均退出 1，stderr 指向 handoffs/current.md，损坏输入字节不变';
});

await record('D04', 'Handoff 中文正文中的二级 Markdown 标题', '创建、读取和仅更新状态均保留 --state 的完整 Markdown', async (run) => {
  const markdown = '第一段内容\n\n## 风险记录\n\n需要保持此段';
  exit(await run('handoff', 'create', '--agent', 'codex', '--state', markdown));
  const first = data(await run('handoff', 'read', '--json'));
  exit(await run('handoff', 'update', '--status', 'paused'));
  const after = data(await run('handoff', 'read', '--json'));
  assert.ok(first.sections.currentState === markdown && after.sections.currentState === markdown,
    'create、update、两次 read 均 exit 0；两次 currentState 都为 ' + JSON.stringify(first.sections.currentState) + '，标题及下方正文丢失');
  return '标题与段落全量往返';
});

await record('D05', 'Handoff 空清单往返', '未传 completed/open/files/next 时，四项均返回空数组', async (run) => {
  exit(await run('handoff', 'create', '--agent', 'codex', '--state', 'No list values supplied'));
  const got = data(await run('handoff', 'read', '--json'));
  const history = data(await run('handoff', 'history', '--json'));
  const fields = ['completed', 'open', 'files', 'next'];
  assert.ok(fields.every(field => got.sections[field].length === 0 && history[0].sections[field].length === 0),
    '读取 current 和 history 均 exit 0；空清单被解析为 ' + JSON.stringify(Object.fromEntries(fields.map(field => [field, got.sections[field]]))));
  exit(await run('handoff', 'update', '--status', 'paused'));
  const updated = data(await run('handoff', 'read', '--json'));
  const updatedHistory = data(await run('handoff', 'history', '--json'));
  assert.ok(fields.every(field => updated.sections[field].length === 0 && updatedHistory[0].sections[field].length === 0));
  return '创建后及仅更新状态后，当前快照和历史四个清单均为 []';
});

await record('E01', 'Lock 获取、检查、续期、释放与所有者校验', '允许持有者续期、释放；不同所有者操作失败且不改盘；释放后无冲突', async (run) => {
  const id = idOf(await run('lock', 'acquire', 'docs/a.md', '-s', 'file', '-a', 'codex', '--reason', 'editing intentionally'), 'lock');
  const [first] = data(await run('lock', 'check', 'docs/a.md', '-s', 'file', '--json'));
  assert.equal(first.id, id);
  assert.equal(first.owner, 'codex');
  assert.equal(first.reason, 'editing intentionally');
  exit(await run('lock', 'heartbeat', id, '-a', 'claude-code'), 1, /held by codex, not claude-code/);
  exit(await run('lock', 'release', id, '-a', 'claude-code'), 1, /held by codex, not claude-code/);
  const [unchanged] = data(await run('lock', 'check', 'docs/a.md', '--json'));
  assert.deepEqual(first, unchanged);
  exit(await run('lock', 'heartbeat', id, '-a', 'codex'));
  const [renewed] = data(await run('lock', 'check', 'docs/a.md', '--json'));
  assert.ok(Date.parse(renewed.heartbeatAt) > Date.parse(first.heartbeatAt));
  exit(await run('lock', 'release', id, '-a', 'codex'));
  assert.deepEqual(data(await run('lock', 'check', 'docs/a.md', '--json')), []);
  return '文件锁可查、成功续期、释放；其他代理两次被拒，持有记录不变';
});

await record('E02', 'Lock TTL 到期、回收及重新获得', '短 TTL 自动退出活动集，拒绝续期，sweep 删除过期项并保留其他锁，可用同目标再获锁', async (run, fixture) => {
  const expired = idOf(await run('lock', 'acquire', 'docs/stale.md', '--ttl', '275'), 'lock');
  const valid = idOf(await run('lock', 'acquire', 'docs/live.md', '--ttl', '60000'), 'lock');
  await delay(325);
  assert.deepEqual(data(await run('lock', 'check', 'docs/stale.md', '--json')), []);
  exit(await run('lock', 'heartbeat', expired, '-a', 'codex'), 1, /already expired/);
  assert.deepEqual(data(await run('lock', 'sweep', '--json')), [expired]);
  const lockDir = path.join(fixture, '.agentmemory', 'locks');
  assert.deepEqual(await readdir(lockDir), [valid + '.lock.json']);
  assert.ok(idOf(await run('lock', 'acquire', 'docs/stale.md', '-a', 'claude-code'), 'lock') !== expired);
  return '过期项不再冲突，也不能续期；sweep 实际删掉过期 JSON，保留其他记录，同目标可重新获锁';
});

await record('E03', 'Lock 同一目标的顺序冲突', '持有者已有文件锁时，其他所有者 acquire 同目标应被拒绝，只保留原锁', async (run) => {
  const first = idOf(await run('lock', 'acquire', 'docs/shared.md', '-a', 'codex'), 'lock');
  const before = data(await run('lock', 'check', 'docs/shared.md', '--json'));
  assert.deepEqual(before.map(x => x.id), [first]);
  const second = await run('lock', 'acquire', 'docs/shared.md', '-a', 'claude-code');
  const after = data(await run('lock', 'check', 'docs/shared.md', '--json'));
  assert.ok(second.exit !== 0 && after.length === 1 && after[0].id === first,
    'check 先报告 1 个冲突，第二个 acquire exit ' + second.exit + '，随后同目标活动锁 ' + after.length + ' 个，所有者 ' + after.map(x => x.owner).join(', '));
  exit(second, 1, /conflict/i);
  return '第一次获取退出 0，第二次退出 1 并诊断冲突，原锁 ID 唯一保留';
});

await record('E04', 'Lock 多进程并发争抢同一目标', '独立的两个 Node 进程同时申请，只允许一方成功，另一方得到冲突错误', async (run) => {
  const rounds = [];
  for (let i = 1; i <= 3; i++) {
    const target = 'docs/race-' + i + '.md';
    const a = run('lock', 'acquire', target, '-a', 'codex');
    const b = run('lock', 'acquire', target, '-a', 'claude-code');
    const acquisitions = await Promise.all([a, b]);
    const active = data(await run('lock', 'check', target, '--json'));
    assert.notEqual(acquisitions[0].pid, acquisitions[1].pid);
    assert.ok(Date.parse(acquisitions[1].started) <= Date.parse(acquisitions[0].ended), 'Expected overlapping executions');
    const outcomes = acquisitions.map(x => x.exit).sort();
    assert.deepEqual(outcomes, [0, 1]);
    assert.match(acquisitions.find(x => x.exit === 1).stderr, /conflict/i);
    assert.equal(active.length, 1);
    rounds.push({ exits: acquisitions.map(x => x.exit), active: active.length });
  }
  assert.ok(rounds.every(round => round.exits.filter(code => code === 0).length === 1 && round.active === 1),
    '3 轮独立进程均重叠执行，退出码及活动锁分别为 ' + JSON.stringify(rounds));
  return '3 轮都只允许一方取得锁';
});

await record('E05', 'Lock 识别 Windows 同一个文件的两种实际路径拼法', '既有锁能通过大小写及分隔符变化的等价路径查到', async (run, fixture) => {
  await mkdir(path.join(fixture, 'docs'));
  await writeFile(path.join(fixture, 'docs', 'Shared.md'), 'fixture', 'utf8');
  const actual = await stat(path.join(fixture, 'docs', 'Shared.md'), {bigint: true});
  const alias = await stat(path.join(fixture, 'DOCS', 'shared.md'), {bigint: true});
  assert.equal(alias.ino, actual.ino);
  assert.equal(alias.dev, actual.dev);
  trace.push({case:'E05', fixtureStat:{actual:{dev:String(actual.dev),ino:String(actual.ino)},alias:{dev:String(alias.dev),ino:String(alias.ino)}}, sameFile:true});
  const id = idOf(await run('lock', 'acquire', 'docs/Shared.md', '-a', 'codex'), 'lock');
  const caseOnly = data(await run('lock', 'check', 'DOCS/shared.md', '--json'));
  const sepOnly = data(await run('lock', 'check', 'docs\\Shared.md', '--json'));
  const exact = data(await run('lock', 'check', 'docs/Shared.md', '--json'));
  assert.ok(exact.length === 1 && exact[0].id === id && caseOnly.length === 1 && sepOnly.length === 1,
    '真实文件标识相同，精确拼法查到 ' + exact.length + ' 个，大小写变体 ' + caseOnly.length + ' 个，反斜杠变体 ' + sepOnly.length + ' 个');
  assert.equal(caseOnly[0].id, id);
  assert.equal(sepOnly[0].id, id);
  await writeFile(path.join(fixture, 'docs', 'other.md'), 'fixture', 'utf8');
  assert.deepEqual(data(await run('lock', 'check', 'docs/other.md', '--json')), []);
  idOf(await run('lock', 'acquire', 'docs/other.md', '-a', 'claude-code'), 'lock');
  const fixtureMemory = idOf(await run('lock', 'acquire', 'MemoFixture', '-s', 'memory'), 'lock');
  assert.deepEqual(data(await run('lock', 'check', 'memofixture', '-s', 'memory', '--json')), []);
  assert.equal(data(await run('lock', 'check', 'MemoFixture', '-s', 'memory', '--json'))[0].id, fixtureMemory);
  return '精确、大小写变体和反斜杠变体返回同一锁 ID；不同文件及不同大小写记忆 ID 保持独立';
});

await record('E06', 'Lock 目录范围与 Memory 范围检查', '目录自身与子目录匹配，另目录不匹配；同名 Memory 锁独立于文件锁', async (run) => {
  const dirId = idOf(await run('lock', 'acquire', 'src\\组件', '-s', 'directory'), 'lock');
  assert.equal(data(await run('lock', 'check', 'src/组件/子目录', '-s', 'directory', '--json'))[0].id, dirId);
  assert.deepEqual(data(await run('lock', 'check', 'src/组件2', '-s', 'directory', '--json')), []);
  const memId = idOf(await run('lock', 'acquire', 'memo-fixture', '-s', 'memory'), 'lock');
  assert.equal(data(await run('lock', 'check', 'memo-fixture', '-s', 'memory', '--json'))[0].id, memId);
  assert.deepEqual(data(await run('lock', 'check', 'memo-fixture', '-s', 'file', '--json')), []);
  return '同范围目录匹配识别中文和斜杠；不同目录及 Memory/文件范围隔离符合实现';
});

await record('D06', 'Handoff 显式填写与占位符相同的真实内容', '保留用户传入的交接正文和实际文件名，仅在未传值时展示占位符', async (run, fixture) => {
  await writeFile(path.join(fixture, '（暂无）'), 'this is a real fixture file', 'utf8');
  trace.push({case:'D06', fixtureEdit:'（暂无）', content:'this is a real fixture file'});
  exit(await run('handoff', 'create', '--agent', 'codex', '--state', '（未填写）', '--files', '（暂无）,docs/keep.txt'));
  const current = path.join(fixture, '.agentmemory', 'handoffs', 'current.md');
  const before = await readFile(current, 'utf8');
  const read = data(await run('handoff', 'read', '--json'));
  const history = data(await run('handoff', 'history', '--json'));
  exit(await run('handoff', 'update', '--status', 'paused'));
  const after = await readFile(current, 'utf8');
  const reread = data(await run('handoff', 'read', '--json'));
  trace.push({case:'D06', beforeUpdate:before, afterUpdate:after});
  assert.ok([read, history[0], reread].every(record =>
    record.sections.currentState === '（未填写）'
    && JSON.stringify(record.sections.files) === JSON.stringify(['（暂无）', 'docs/keep.txt'])),
  '显式输入 currentState=（未填写）、files=[（暂无）,docs/keep.txt]；读取和历史 currentState='
  + JSON.stringify(read.sections.currentState) + '、files=' + JSON.stringify(read.sections.files)
  + '；状态更新后保留真实文件名=' + after.includes('- （暂无）'));
  return '显式正文和真实文件名完整保留';
});

await record('E07', 'Windows NTFS 硬链接双名称锁冲突', '不同路径指向同一文件时应识别既有锁并拒绝第二次申请', async (run, fixture) => {
  await mkdir(path.join(fixture, 'docs'));
  await writeFile(path.join(fixture, 'docs', 'actual.md'), 'hard link fixture', 'utf8');
  await link(path.join(fixture, 'docs', 'actual.md'), path.join(fixture, 'docs', 'alias.md'));
  const original = await stat(path.join(fixture, 'docs', 'actual.md'), {bigint:true});
  const alias = await stat(path.join(fixture, 'docs', 'alias.md'), {bigint:true});
  assert.equal(alias.ino, original.ino);
  assert.equal(alias.dev, original.dev);
  trace.push({case:'E07', fixtureHardLink:['docs/actual.md','docs/alias.md'], sameFile:true});
  const id = idOf(await run('lock', 'acquire', 'docs/actual.md', '-a', 'codex'), 'lock');
  assert.deepEqual(data(await run('lock', 'check', 'docs/alias.md', '--json')).map(entry => entry.id), [id]);
  exit(await run('lock', 'acquire', 'docs/alias.md', '-a', 'claude-code'), 1, /conflict/i);
  return 'fs.link 创建的两个名称映射同一文件；检查返回原锁，第二次获取报冲突';
});

await record('D04PS', 'PowerShell 原样构造中文 Markdown state', 'Windows PowerShell 中构造的多行正文通过 CLI 创建、读取和更新后完整保留', async (run, fixture) => {
  const script = path.join(workspace, 'original-d04.ps1');
  const scriptContent = '\ufeff' + [
    'param([string]$Cli,[string]$Fixture)',
    "$state = ('第一段内容', '', '## 风险记录', '', '需要保持此段') -join [char]10",
    '& node $Cli handoff create --agent codex --state $state --root $Fixture',
    'exit $LASTEXITCODE',
    '',
  ].join('\r\n');
  await writeFile(script, scriptContent, 'utf8');
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, cli, fixture];
  const evidence = {case:'D04PS', command:['powershell.exe', ...args], started:new Date().toISOString(), scriptContent:scriptContent.slice(1)};
  trace.push(evidence);
  const created = await new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', args, {cwd:fixture,encoding:'utf8',timeout:20000}, (error, stdout, stderr) => {
      Object.assign(evidence, {ended:new Date().toISOString(),exit:error?.code ?? (error ? null : 0),stdout,stderr});
      if(error && typeof error.code !== 'number') return reject(error);
      resolve(evidence);
    });
    evidence.pid = child.pid;
  });
  exit(created);
  const expected = '第一段内容\n\n## 风险记录\n\n需要保持此段';
  const original = data(await run('handoff','read','--json'));
  assert.equal(original.sections.currentState.replace(/\r\n/g,'\n'), expected);
  exit(await run('handoff','update','--status','paused'));
  const updated = data(await run('handoff','read','--json'));
  assert.equal(updated.sections.currentState.replace(/\r\n/g,'\n'), expected);
  return '真实 Windows PowerShell 5.1 由原始 join 表达式构造多行中文正文，创建、读取和仅更新状态后正文完整';
});

await record('F02', 'MCP 真实 stdio 无效版本及初始化恢复', '1.0 返回 -32600，2.0 ping、初始化、通知、工具枚举成功，EOF 退出 0', async (run, fixture) => {
  const messages = [
    {jsonrpc:'1.0',id:1,method:'ping'},
    {jsonrpc:'2.0',id:2,method:'ping'},
    {jsonrpc:'2.0',id:3,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'REG-001',version:'1'}}},
    {jsonrpc:'2.0',method:'notifications/initialized'},
    {jsonrpc:'2.0',id:4,method:'tools/list'},
  ];
  const args = [cli,'serve','--root',path.join(fixture,'.memory')];
  const evidence={case:'F02',command:[process.execPath,...args],stdin:messages,started:new Date().toISOString()};
  trace.push(evidence);
  const result=await new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,args,{cwd:fixture,encoding:'utf8',timeout:20000},(error,stdout,stderr)=>{
      Object.assign(evidence,{ended:new Date().toISOString(),exit:error?.code??(error?null:0),stdout,stderr});
      if(error&&typeof error.code!=='number') return reject(error);
      resolve(evidence);
    });
    evidence.pid=child.pid;
    child.stdin.end(messages.map(message=>JSON.stringify(message)).join('\n')+'\n');
  });
  exit(result);
  const responses=result.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  assert.equal(responses.length,4);
  assert.equal(responses.find(row=>row.id===1).error.code,-32600);
  assert.deepEqual(responses.find(row=>row.id===2).result,{});
  assert.equal(responses.find(row=>row.id===3).result.protocolVersion,'2025-11-25');
  assert.equal(responses.find(row=>row.id===4).result.tools.length,28);
  return '真实独立 serve 进程拒绝 1.0 包，随后有效 ping、初始化和 28 个工具枚举成功，通知无响应，EOF exit 0';
});

const ndjson = (items) => items.map(item => JSON.stringify(item)).join('\n') + '\n';
const basename = path.basename(fixtureBank);
await writeFile(path.join(workspace, 'commands.jsonl'), ndjson(trace), 'utf8');
await writeFile(path.join(workspace, 'results.json'), JSON.stringify(results, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({basename, results, commands: trace.length}, null, 2));
process.exitCode = results.some(row => row.status === 'FAIL') ? 1 : 0;
