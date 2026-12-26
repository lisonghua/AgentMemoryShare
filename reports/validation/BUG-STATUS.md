# Bug 状态台账

报告格式与提交流程见 [Windows 验证规范](README.md)。首次验证见 [RUN-001](test-runs/RUN-001/test-report.md)。

| Bug ID 和标题 | 严重程度 | 模块 | 当前状态 | 首次发现 | 修复 PR / SHA / 最近 REG |
| --- | --- | --- | --- | --- | --- |
| [BUG-001 · Windows 默认 cmd 下 npm clean 无法执行](test-runs/RUN-001/defects.md#bug-001) | Medium | 安装与发布 | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-002 · 记忆全损坏时 CLI 将解析错误显示为空结果](test-runs/RUN-001/defects.md#bug-002) | Medium | Memory / CLI | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-003 · Task 接受带无效后缀的进度输入](test-runs/RUN-001/defects.md#bug-003) | Low | Task / CLI | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-004 · Task 通过 update 取消后保留领取人](test-runs/RUN-001/defects.md#bug-004) | Medium | Task | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-005 · Handoff 更新状态时覆盖 frontmatter 损坏的当前快照](test-runs/RUN-001/defects.md#bug-005) | Medium | Handoff | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-006 · Handoff 对合法 Markdown 叙述静默截断二级标题以下的内容](test-runs/RUN-001/defects.md#bug-006) | Medium | Handoff | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-007 · Handoff 空清单变为含人类占位符的业务数据](test-runs/RUN-001/defects.md#bug-007) | Low | Handoff | VERIFIED | RUN-001 | 修复 `e1744802320d2cf7fe1be466599172a9995fadba`，[REG-003](regression/REG-003.md)，测试 `9052789cb1f68fc0e15411ea887524fb97b9e0ba` |
| [BUG-008 · 不同所有者可同时获得同一目标的活动锁](test-runs/RUN-001/defects.md#bug-008) | High | Lock | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-009 · Lock 查不到同一 Windows 文件的大小写或分隔符变体](test-runs/RUN-001/defects.md#bug-009) | Medium | Lock / Windows | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-010 · MCP 接受 jsonrpc 版本无效的请求](test-runs/RUN-001/defects.md#bug-010) | Low | MCP / JSON-RPC | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-011 · install-hooks 重跑改写脚本](test-runs/RUN-001/defects.md#bug-011) | Low | Hooks 安装 | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-012 · PowerShell 5.1 下中文根目录被当作乱码路径](test-runs/RUN-001/defects.md#bug-012) | High | Windows Hooks | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-013 · Claude Code 未执行安装生成的 SessionStart](test-runs/RUN-001/defects.md#bug-013) | High | Claude Code Hooks | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-014 · Codex 未发现安装生成的三个 Hooks](test-runs/RUN-001/defects.md#bug-014) | High | Codex Hooks | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-015 · Codex 安装忽略显式 CODEX_HOME](test-runs/RUN-001/defects.md#bug-015) | Medium | Codex 配置定位 | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-016 · 强制结束写入进程后下一次写入未清理遗留临时文件](test-runs/RUN-001/defects.md#bug-016) | Low | Memory / Windows | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-017 · 临时文件被 Windows 句柄占用时，更新失败并删除原记忆](test-runs/RUN-001/defects.md#bug-017) | High | Memory / Windows | VERIFIED | RUN-001 | [REG-001](regression/REG-001.md)，测试 Commit `580996d3496afda7603d6c2f1ff97cb458dd83e1` |
| [BUG-018 · 崩溃恢复时清理掉唯一原文备份](regression/REG-001.md#bug-018) | High | Memory / Windows | VERIFIED | REG-001 | 修复 `b3454c4dcd7c90a8678eec641f7a203853eb1a4e`，[REG-002](regression/REG-002.md)，测试 Commit `3a0a2c77857c7caa0a94b9c7df112af25aa52409` |
| [BUG-019 · 显式交接正文与真实文件名被按占位符过滤](regression/REG-001.md#bug-019) | Medium | Handoff | VERIFIED | REG-001 | 修复 `c6280aaf3a2de3bebdd105d283758573c8106f37`，[REG-004](regression/REG-004.md)，测试 `2a76b282a9ebe46b54af9989fc6a27fc840a8407` |

## 状态定义

| 状态 | 含义 |
| --- | --- |
| OPEN | 已发现，等待修复。修复回归仍失败时恢复此状态。 |
| INVESTIGATING | 正在分析。 |
| FIXED | Arena 已在修复 PR 提交修复和测试证据，等待本地 Windows 回归。 |
| VERIFIED | 本地 Windows 回归全部通过。由本地 Agent 登记 REG 和被测 SHA。 |
| BLOCKED | 缺少测试或修复条件。记录阻塞原因和恢复条件。 |
| WONTFIX | 用户明确决定不修复。记录决定及原因。 |

同一 Bug 按不同修复尝试统计连续 Windows 回归 `FAIL`，同一修复的重复运行或仅提交报告不重复计数。`BLOCKED` 不计入失败次数，也不清零。达到三次时在备注记录人工介入及相关 REG，并暂停该 Bug 的自动修复。计数在通过 Windows 回归后结束。

## 单条 Bug 字段

新增 Bug 时分配编号、加入上方索引，并用下方字段登记详情。字段可链接到原始 RUN 或缺陷详情。既有 Bug 保留原始详情链接，在安排修复或回归时补记 PR、SHA 和 REG。暂缺的字段可留空。

```markdown
### BUG-<编号> · <标题>

- 严重程度
- 所属模块
- 首次发现的 RUN 编号及链接
- 问题描述
- 复现步骤
- 预期结果
- 实际结果
- 验收标准
- 根因
- 修复 PR
- 修复 SHA
- 最近一次 REG 编号及链接
- 当前状态（同步索引）
- 备注（如阻塞原因、连续失败次数或人工决定）
```

## REG-001 Windows 本地回归

- 2026-12-25 在真实 Windows 10 / PowerShell 5.1 执行，分支为 `arena/c855b816-agentmemoryshare`，实际测试 Commit 为 `580996d3496afda7603d6c2f1ff97cb458dd83e1`，Arena 修复 PR 为 [#4](https://github.com/lisonghua/AgentMemoryShare/pull/4)。
- BUG-001～BUG-017 原始复现及对应修复验收全部 PASS，17 项更新为 VERIFIED。最终 `npm run build` 退出 0，`npm test` 为 154 通过、0 失败。
- 本轮整体 FAIL。扩展测试发现 BUG-018、BUG-019 两个独立问题，均为 OPEN，等待 Arena 在同一分支继续修复。G13 真实模型会话自动生命周期仍为 BLOCKED，缺少隔离登录及模型会话。
- 逐项复现、退出码、版本对照、真实 Windows 句柄及进程证据见 [REG-001](regression/REG-001.md)。下方保留 Arena 提交修复时的历史记录。

## REG-001 后续修复（Arena，BUG-018/019 待 Windows 回归）

- **来源** [REG-001](regression/REG-001.md)：BUG-001～017 全部 Windows VERIFIED（本台账上表历史行不变）；整体 FAIL 仅因扩展测试发现的新 Bug BUG-018、BUG-019。G13 仍 BLOCKED（缺少已登录模型会话触发 PreCompact/Stop/SessionEnd），非代码缺陷，云端不可验证，保持 BLOCKED 不变。
- **环境与实际执行** Arena Linux 沙箱，Node.js v22.22.3，npm 10.9.8。`npm ci` 成功 → `npm run build` 成功 → `npm test` **158 通过 / 0 失败**（154 项既有 + 4 项新增）；BUG-018 新增子进程强杀用例连跑 3 次均通过；两项均以 CLI 手工复现原夹具序列验证（云端环境验证通过，Windows 本地回归待验证）。
- **修复代码提交 SHA / PR**：`b3454c4dcd7c90a8678eec641f7a203853eb1a4e`；[PR #4](https://github.com/lisonghua/AgentMemoryShare/pull/4)（`[Fix] RUN-001 validation issues`，目标 `main`；本台账回填提交在其后）。

<a name="fix-bug-018"></a>

### BUG-018 — 崩溃恢复时清理掉唯一原文备份（FIXED，待 REG-002）

- **根因** BUG-017 的回退协议在 rename(tmp→目标）失败时先把目标移为 `.bak`；写入进程若在此窗口被强杀，`.bak` 即目标的唯一副本。BUG-016 修复引入的孤儿清扫却把死 pid 的 `.bak` 与 `.tmp` 一视同仁直接删除，下次写入获取锁时遂删掉唯一原文。
- **修复** `cleanupStaleTempFiles` 区分来源：死 pid 的 `.bak` 若目标缺失则**恢复**（rename 回目标路径）而非删除，恢复失败时原样保留备份；仅当目标已存在（替换已落地）时才删除冗余备份。活 pid 文件仍全部保留。恢复在取 store 锁时发生，故下次 mutation 读取前原文已就位（只读 get 不触发恢复，符合 REG-001 验收的“下次写入安全恢复”）。
- **修改文件** `src/file-utils.ts`。
- **新增测试** `file-utils.test.ts`：死 pid bak 在目标缺失时恢复/目标存在时删除/活 pid bak 不动；子进程夹具真实强杀完成于 backup 移动后的写入者，清理后原文逐字节恢复且无残留。`store.test.ts`：崩溃后状态经下一次 mutation 恢复原文、随后 update 成功。
- **修复提交**：`b3454c4dcd7c90a8678eec641f7a203853eb1a4e`（与 BUG-019 同一提交），PR [#4](https://github.com/lisonghua/AgentMemoryShare/pull/4)。
- **未验证风险** Windows 上真实 FileShare.Read 句柄 + 强杀时序（BACKUP-CRASH 两轮）待 REG-002 复测；pid 被复用时仍保守保留。

<a name="fix-bug-019"></a>

### BUG-019 — 显式交接正文与真实文件名被按占位符过滤（FIXED，待 REG-002）

- **根因** BUG-007 修复把序列化占位符 `（暂无）`/`（未填写）` 当作解析过滤条件，而文件格式中“空清单占位项”与“真实项同名”字节不可区分，显式真实输入被静默丢弃。
- **修复** 改为无歧义序列化：空清单渲染为空白章节、空状态渲染为空白，人类占位符仅保留在 CLI/MCP 文本渲染层（空数组时显示）；解析不再过滤任何占位符文本。旧序列化写出的占位项文件今后会被读为真实项（不丢数据），状态更新仍原样保留。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts`：显式 `（未填写）`/`（暂无）`/`(暂无)` 在 create/read/history/status-only update 全程往返；BUG-007 用例补断言文件不再含 `- （暂无）` 行且空读仍为 `[]`。
- **修复提交**：`b3454c4dcd7c90a8678eec641f7a203853eb1a4e`（与 BUG-018 同一提交），PR [#4](https://github.com/lisonghua/AgentMemoryShare/pull/4)。
- **未验证风险** 无提交流程变化；本地请按 D05（空）与 D06（显式同名）双场景回归。

## RUN-001 云端修复记录（Arena，待 Windows 本地回归）

- **环境** Arena Linux 沙箱，Node.js v22.22.3，npm 10.9.8。Windows 专属项（BUG-001/009/012/013/014/015/016/017 及真实客户端发现）为“云端环境验证通过，Windows 本地回归待验证”。
- **实际执行** `npm ci`（成功，安装 7 个包）→ `npm run build`（成功）→ `npm test`（154 项全部通过：132 项原有测试，其中 4 项按新正确协议形状同步更新断言，另新增 22 项回归测试）→ 逐项 CLI 手工冒烟（list/search、task、handoff、lock、MCP stdio、install/install-hooks 含显式 `CODEX_HOME` 与重跑幂等、`npm run clean`）。
- **修复代码提交 SHA**：`7527c1654f92855be7f9dc1e37d3e8693ca80ddc`（本台账的回填提交在其后）。
- **PR**：[lisonghua/AgentMemoryShare#4](https://github.com/lisonghua/AgentMemoryShare/pull/4)（`[Fix] RUN-001 validation issues`，目标 `main`）。

<a name="fix-bug-001"></a>

### BUG-001 — Windows 默认 cmd 下 npm clean 无法执行（FIXED）

- **根因** `package.json` 的 `clean` 使用 POSIX `rm -rf`，Windows 默认 cmd 无此命令。
- **修复** 新增跨平台 `scripts/clean.mjs`（Node `fs.rmSync`，幂等），`clean` 改为 `node scripts/clean.mjs`（`prepublishOnly` 经 `npm run clean` 连带修复）。
- **修改文件** `package.json`、`scripts/clean.mjs`。
- **新增测试** `cli.test.ts` BUG-001：断言脚本非 `rm -rf`、对临时目录真实删除且重跑成功。
- **未验证风险** Windows 默认 cmd 下 `npm run clean` 的真实回归（原 A06）待本地执行。

<a name="fix-bug-002"></a>

### BUG-002 — 记忆全损坏时 CLI 将解析错误显示为空结果（FIXED）

- **根因** `list` 在无结果/JSON 时提前返回，`search` 无诊断分支，读层已保存的 `lastErrors` 未输出。
- **修复** `index.ts` 新增 `reportStoreErrors()`，在 list/search 的文本与 JSON、空与非空全部路径上将每文件错误写 stderr（stdout 格式与退出码不变）。
- **修改文件** `src/index.ts`。
- **新增测试** `cli.test.ts` BUG-002：四种模式均断言 stdout 格式不变、stderr 含 `broken.md`，且原文件字节不变。
- **未验证风险** 无（纯 CLI 输出路径，平台无关）；仍需本地按 B05 回归确认。

<a name="fix-bug-003"></a>

### BUG-003 — Task 接受带无效后缀的进度输入（FIXED）

- **根因** Commander 回调使用 `parseFloat`，只取数字前缀。
- **修复** 严格正则全量匹配后才转 `Number`，否则抛 `InvalidOptionArgumentError`（退出非零、不写入）；0..1 范围校验仍在 `TaskManager`。
- **修改文件** `src/index.ts`。
- **新增测试** `cli.test.ts` BUG-003：`0.5oops` 被拒且进度保持 0；`0`/`0.5`/`1` 正常。
- **未验证风险** 无。

<a name="fix-bug-004"></a>

### BUG-004 — Task 通过 update 取消后保留领取人（FIXED）

- **根因** 通用 `update` 只写状态，独立 `cancel`/`fail` 才清 `owner`/`claimTime`。
- **修复** `update` 置 `cancelled`（及同根因的 `failed`）时同步清领取字段，与专用路径一致。
- **修改文件** `src/tasks/manager.ts`。
- **新增测试** `tasks.test.ts` 2 项：update 取消/失败后 `owner=null`、`claimTime` 清空、owner 过滤排除、不可重领。
- **未验证风险** 无。

<a name="fix-bug-005"></a>

### BUG-005 — Handoff 更新状态时覆盖 frontmatter 损坏的当前快照（FIXED）

- **根因** frontmatter 闭合缺失时解析器把整文件降级为普通 Markdown 并生成默认记录，`update` 遂覆盖原文件；`readLocked` 吞掉一切错误。
- **修复** 开头 `---` 无闭合、或 frontmatter 行不可解析时抛带文件名的“Malformed handoff snapshot”错误；`readLocked` 不再吞错（缺失文件仍返回 undefined），故 read 给出诊断、update/acquire 拒绝且不改字节。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts` BUG-005：损坏夹具 read/update 均抛错且文件字节不变。
- **未验证风险** 手写多行 YAML frontmatter 值会被判损坏（生成器仅写单行字段，此为有意收紧以防静默丢数据）。

<a name="fix-bug-006"></a>

### BUG-006 — Handoff 对合法 Markdown 叙述静默截断二级标题以下的内容（FIXED）

- **根因** `parseSections` 遇任意 `##` 即关当前章节，未登记标题后内容被丢弃。
- **修复** 仅五个已知契约标题作为章节边界；其余 `##` 行原样保留在当前章节缓冲中往返。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts` BUG-006：含 `## 风险记录` 的叙述 create/read/status-only update 全程完整。
- **未验证风险** 叙述内行首恰为五个已知标题之一仍会分节（文件格式固有歧义），不在本缺陷范围。

<a name="fix-bug-007"></a>

### BUG-007 — Handoff 空清单变为含人类占位符的业务数据（FIXED）

- **根因** 空清单渲染为 `- （暂无）`，读取把占位项当真实条目（`（未填写）` 同理）。
- **修复** 人类可读渲染保留占位符；解析时过滤 `（暂无）`/`(暂无)` 项、空状态归 `''`，故 API/JSON 往返为 `[]`，且兼容已写出的旧文件。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts` BUG-007：新建与状态更新后 current/history 四项均为 `[]`。
- **未验证风险** 字面项 `（暂无）` 本身成为保留占位符（取舍见代码注释）。
- **后续修正（REG-001/BUG-019）**：上述保留占位符取舍被扩展测试证实会误删显式真实内容，已改用空白渲染并移除解析过滤，见上方“REG-001 后续修复”；本节其余 007 修复结论不变（REG-001 已 VERIFIED）。
- **再次修正（REG-002）**：上述空白渲染使旧序列化空占位行（`- （暂无）`）在升级后被读为业务项，REG-002 将本 Bug 重开为 OPEN（连续 FAIL 1 次）；已通过 frontmatter `formatVersion` 标记区分新旧格式恢复旧快照空值语义，见文末“REG-002 后续修复”节。

<a name="fix-bug-008"></a>

### BUG-008 — 不同所有者可同时获得同一目标的活动锁（FIXED）

- **根因** `acquire` 在跨进程锁内直接建新锁文件，未做任何冲突检查。
- **修复** 在同一跨进程临界区先按 `lockConflictsWith`（含 BUG-009 规范化）查活动冲突锁，有则拒绝并报持有者；过期锁不阻挡（E02 路径不变），锁描述由“exclusive”得到真实保证。
- **修改文件** `src/locks/manager.ts`、`README.md`、`README.zh.md`。
- **新增测试** `locks.test.ts` 顺序双持有者/同持有者拒绝、过期后可重获；`cli.test.ts` 双进程并发恰一胜一负。
- **未验证风险** 目录锁与子路径文件锁的跨 scope 包含关系沿用既有 `conflictCheck` 语义，未在本缺陷外扩范围。

<a name="fix-bug-009"></a>

### BUG-009 — Lock 查不到同一 Windows 文件的大小写或分隔符变体（FIXED）

- **根因** 文件冲突为原始字符串精确比较。
- **修复** `normalizeLockPathTarget`：统一分隔符/`./`/尾斜杠，Windows 平台大小写折叠；管理器另以 `dev`+`ino` 判断两拼法是否同一既存文件（跨平台）。Memory id 保持精确匹配。
- **修改文件** `src/locks/types.ts`、`src/locks/manager.ts`、`src/lib.ts`（导出新增规范化函数）。
- **新增测试** `locks.test.ts`：反斜杠与 `./x//y` 变体冲突并阻挡 acquire；大小写变体在 win32 断言（Linux 以“不存在该拼写即不同文件”为准，故守卫）。
- **未验证风险** Windows 上 E05 三种拼法（大小写/反斜杠）返回同一锁 ID 待本地回归。

<a name="fix-bug-010"></a>

### BUG-010 — MCP 接受 jsonrpc 版本无效的请求（FIXED）

- **根因** 分派前未校验 `jsonrpc` 字段，`ping` 等被直接处理。
- **修复** 非 `"2.0"` 的请求（有 id）回 `-32600 Invalid Request`；无 id 通知仍不回复；后续合法消息不受影响。
- **修改文件** `src/server.ts`。
- **新增测试** `server.test.ts` BUG-010：`1.0` 与缺失字段均 -32600、合法 ping 仍成功、通知无回复。
- **未验证风险** 无（真实客户端发送 2.0）。

<a name="fix-bug-011"></a>

### BUG-011 — install-hooks 重跑改写脚本（FIXED）

- **根因** `writeHookScripts` 无条件 `atomicWriteFile`，未做内容比较（客户端配置侧有）。
- **修复** 内容相同则完全跳过写入与 chmod（mtime 不动）；内容不同仍正常更新。
- **修改文件** `src/config.ts`。
- **新增测试** `hooks-install.test.ts` 扩展幂等用例：重跑后三脚本 mtime 不变、配置 `unchanged`。
- **未验证风险** Windows 上 G04 场景（跨时间戳精度等待后比较 mtime）待本地回归。

<a name="fix-bug-012"></a>

### BUG-012 — PowerShell 5.1 下中文根目录被当作乱码路径（FIXED）

- **根因** 生成的 `.ps1` 无 BOM，PowerShell 5.1 按 ANSI 解码，非 ASCII 路径乱码。
- **修复** `renderPs1` 前缀 UTF-8 BOM（EF BB BF）；`.sh` 不加。
- **修改文件** `src/hooks/scripts.ts`。
- **新增测试** `hooks-install.test.ts` BUG-012：ps1 首字节为 BOM 且内嵌真实中文路径、sh 无 BOM。
- **未验证风险** 云端仅验证字节；PowerShell 5.1 真实执行中文空格路径（G06）待本地回归。

<a name="fix-bug-013"></a>

### BUG-013 — Claude Code 未执行安装生成的 SessionStart（FIXED）

- **根因** 安装器把 `{type, command}` 扁平对象放入事件数组，Claude Code 只执行嵌套 `{matcher, hooks:[...]}` 项（对照夹具已证实）。
- **修复** 接线改写嵌套形状（`matcher: ""`）；重跑时从嵌套/扁平两形状中剔除自有命令、保留用户既有项（含嵌套 matcher 项）。
- **修改文件** `src/config.ts`；同步更新 `src/test/hooks-install.test.ts` 中两处按扁平形状书写的断言为嵌套形状断言（加强而非放宽）。
- **新增测试** 嵌套结构与用户项保留、重跑不重复。
- **未验证风险** 真实 Claude Code `SessionStart`/`PreCompact`/`Stop` 执行（G08、G13 前置）待本地回归。

<a name="fix-bug-014"></a>

### BUG-014 — Codex 未发现安装生成的三个 Hooks（FIXED）

- **根因** 安装器写 `config.toml` 的 `[hooks.<kebab>]` 表，该版 Codex 不从此发现 hooks（对照 `hooks.json` 可枚举三事件）。
- **修复** 改写 `codexHome()/hooks.json`：`SessionStart`/`PreCompact`/`SessionEnd` 三键的嵌套 `{hooks:[{type,command}]}` 项；保留用户既有 hooks.json 项；同时从 `config.toml` 剥离旧 `[hooks.*]` 遗留块（MCP 块保留），两文件要么同成功要么回滚。
- **修改文件** `src/config.ts`、`src/index.ts`（`--print` 路径）、`src/hooks/types.ts`、`src/skills/spec.ts`、`README.md`、`README.zh.md`。
- **新增测试** `hooks-install.test.ts` BUG-014/015：hooks.json 三事件、用户项保留、遗留 TOML 块剥离、重跑无重复。
- **未验证风险** 真实 Codex `hooks/list` 枚举与信任流程（G10）待本地回归。

<a name="fix-bug-015"></a>

### BUG-015 — Codex 安装忽略显式 CODEX_HOME（FIXED）

- **根因** `codexHome()` 只取 HOME/homedir 且调用方再拼 `.codex`，从未读 `CODEX_HOME`。
- **修复** `codexHome()` 改为返回 `.codex` 目录本身：`CODEX_HOME` 优先且原样使用，否则 `$HOME/.codex`；`config.toml`、`hooks.json` 与 `--print` 全部经此定位。
- **修改文件** `src/config.ts`、`src/index.ts`。
- **新增测试** `config.test.ts` BUG-015（环境变量优先级与不重复拼 `.codex`）；`hooks-install.test.ts` 断言显式 `CODEX_HOME` 下写入、`HOME/.codex` 未被创建。
- **未验证风险** 真实 `codex mcp get memory --json` 在显式目录下成功（G11）待本地回归。

<a name="fix-bug-016"></a>

### BUG-016 — 强制结束写入进程后下一次写入未清理遗留临时文件（FIXED）

- **根因** 进程被杀后无人执行异常清理；死锁被夺取，但遗留 `.tmp` 无人清扫。
- **修复** 成功获取 store 锁后（互斥确立时）扫描锁目录，删除满足原子写命名模式且 pid 已死的 `.tmp`/`.bak` 遗留文件；活 pid（含自身在途写入）与不合命名者保留，不跟随符号链接。
- **修改文件** `src/file-utils.ts`、`src/lib.ts`（导出 `cleanupStaleTempFiles`）。
- **新增测试** `file-utils.test.ts` BUG-016（单元、嵌套目录、活/死 pid、无关文件）及 `store.test.ts` 集成场景（update 成功、死遗留被清、活临时保留、内容正确）。
- **未验证风险** Windows 上“杀进程→下次写入”真实时点（H04）待本地回归；pid 被复用的极端情形采取保守保留。
- **后续修正（REG-001/BUG-018）**：清扫 `.bak` 时误删唯一原文备份，已改为“目标缺失则恢复、目标存在才删除”，见上方“REG-001 后续修复”；H04 原场景在 REG-001 已 VERIFIED。

<a name="fix-bug-017"></a>

### BUG-017 — 临时文件被 Windows 句柄占用时，更新失败并删除原记忆（FIXED）

- **根因** rename 失败后无条件删除目标再重试；临时文件仍被占用时第二次失败，原文件已丢失。
- **修复** 数据保全式回退：先把目标 rename 到备份，成功才删备份；重试失败则把备份恢复回原路径再抛错；备份移动本身失败则原样保留并抛首次错误。被占用的临时文件仍留待 BUG-016 的死 pid 清扫。
- **修改文件** `src/file-utils.ts`。
- **新增测试** `file-utils.test.ts` BUG-017：子进程 fixture 令 tmp→目标的 rename 恒 EBUSY 时原字节完好、瞬时失败时正常替换且无残留。
- **未验证风险** 真实 FileShare.Read 句柄（H05）与目标被占用对照（H03）待 Windows 本地回归。

## REG-002 Windows 本地回归

- 2026-12-25 在真实 Windows 10 / PowerShell 5.1 执行，修复 PR #4 分支 `arena/c855b816-agentmemoryshare`，测试 Commit `3a0a2c77857c7caa0a94b9c7df112af25aa52409`。PR 仍 OPEN、未合并。
- BUG-018、BUG-019 的原始复现和 Windows 验收全部通过，更新为 VERIFIED。真实 BACKUP-CRASH、H04/H05、活动 writer 保护、D05 空清单和 D06 显式同名内容均通过。Windows `npm run build` 退出 0，`npm test` 158 通过、0 失败。
- 本轮整体 FAIL。旧快照升级后，原本为空的四个交接清单被读为 `["（暂无）"]`，仅更新状态后仍复现。恢复 BUG-007 为 OPEN，关联 BUG-019，连续 FAIL 1 次。等待 Arena 在本 PR 继续修复。
- [完整 REG-002 报告](regression/REG-002.md) · [逐命令脱敏证据](regression/REG-002-logs/inventory.json)

## REG-002 后续修复（Arena，BUG-007 待 Windows 回归）

- **来源** [REG-002](regression/REG-002.md)：BUG-018、BUG-019 在 Windows 上 PASS 并更新为 VERIFIED（本台账上表历史行不变）；整体 FAIL 仅因 BUG-007 旧快照升级兼容性回归（连续 FAIL 1 次，非 3 次停机阈值）。G13 仍 BLOCKED（缺少已登录模型会话），本轮未重跑、状态不变。
- **环境与实际执行** Arena Linux 沙箱，Node.js v22.22.3，npm 10.9.8。`npm ci` 成功 → `npm run build` 成功 → `npm test` **160 通过 / 0 失败**（158 项既有 + 2 项新增）；并以 CLI 按 REG-002 夹具序列云端复验：旧版字节快照读/history 为空、只读不改写、状态更新后仍为空且文件升级为新格式，BUG-019 D06 显式内容与 D05 新空清单均保持正确（云端环境验证通过，Windows 本地回归待验证）。

<a name="fix-bug-007-reg002"></a>

### BUG-007（REG-002 重开）— 旧快照升级后空清单重现占位符业务项（FIXED，待 REG-003）

- **根因** BUG-019 修复将空清单改为空白渲染且解析不再过滤占位符，但旧序列化写出的空清单是独占一行的 `- （暂无）`、空状态是 `（未填写）`；新旧两种编码字节相同，解析无法区分“旧自动占位”与“新真实同名内容”，旧快照升级后四个空清单被读为 `["（暂无）"]`，状态更新沿用错误数据。
- **修复** 引入格式版本标记根治歧义：新序列化在 frontmatter 写 `formatVersion: 2` 且空章节空白；解析时带标记文件按字面读取（BUG-019 显式同名正文/单项/多项完整往返），无标记旧文件恢复旧语义——独占占位项的清单读为 `[]`、独占 `（未填写）` 的状态读为 `''`，而占位文本与真实项并存的旧清单保持原样不丢数据。旧版解析器忽略未知 frontmatter 键，降级读取新文件不受影响。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts`：REG-002 原始旧快照字节在 current/history 读为空、只读不改写、状态更新后仍为空且文件含 `formatVersion: 2`；旧文件占位项与真实项并存时不丢数据；新序列化单项显式 `（暂无）` 往返。既有 BUG-007（新空清单 `[]`）与 BUG-019（显式同名全程往返）用例保持通过。
- **修复提交 / PR** `e1744802320d2cf7fe1be466599172a9995fadba`；[PR #4](https://github.com/lisonghua/AgentMemoryShare/pull/4)（`[Fix] RUN-001 validation issues`，目标 `main`；本台账回填提交在其后）。
- **未验证风险** Windows 上 REG-003 需复测：旧 CLI（`4b61bb9`）创建空快照 → 新版读/history/状态更新仍为空；D05 新空清单；D06 显式同名内容（含正文）往返。由 `b3454c4` 新空白格式写入且未带标记的单项显式占位文件与旧空占位字节不可区分，按旧语义读空，此为无标记格式的固有边界（带标记新文件无此问题）。

## REG-003 后续修复（Arena，BUG-019 待 Windows 回归）

- **来源** [REG-003](regression/REG-003.md)：BUG-007 在 Windows 上 PASS 并更新为 VERIFIED（本台账上表历史行不变）；整体 FAIL 仅因 BUG-019 升级场景——由紧邻上一版 `3a0a2c7` 写出的显式同名内容（无格式标记的空白格式）升级后丢失，连续 FAIL 1 次。G13 仍 BLOCKED（缺少已登录模型会话），本轮未重测、状态不变。
- **环境与实际执行** Arena Linux 沙箱，Node.js v22.22.3，npm 10.9.8。`npm ci` 成功 → `npm run build` 成功 → `npm test` **162 通过 / 0 失败**（160 项既有 + 2 项新增）；并以 CLI 按 REG-003 探针七场景云端复验（旧空快照、升级 SOLE/MIXED、新建 D05/D06、D01、旧格式部分填充）全部通过（云端环境验证通过，Windows 本地回归待验证）。

<a name="fix-bug-019-reg003"></a>

### BUG-019（REG-003 重开）— 上一版显式同名内容升级后丢失（FIXED，待 REG-004）

- **根因** `e174480` 的解析对所有无标记文件统一套用占位语义，但无标记文件有两个来源：占位符年代序列化（空清单写独占占位行、永不产生空白章节）与上一版 `b3454c4` 的空白格式序列化（空清单写空白章节、占位文本仅来自显式输入，且同样无标记）。逐章节看不可区分，整文件看可区分：上一版显式快照含空白章节，旧空快照无空白章节。上一版按单节规则把显式 `（未填写）` 与单项 `（暂无）` 误判为空值。
- **修复** 解析增加整文件来源门控：无标记文件若任一清单章节为空白 → 证明空白格式来源 → 全部按字面解析（显式正文与单项/多项同名项完整保留，BUG-019）；若无空白章节 → 占位符年代签名 → 仅独占占位形态恢复旧语义（清单 `[]`、状态 `''`，BUG-007），占位项与真实项并存时保留。带 `formatVersion: 2` 标记的文件始终字面解析，不受门控影响。
- **修改文件** `src/handoffs/manager.ts`。
- **新增测试** `handoffs.test.ts`：无标记空白格式快照（SOLE 与 MIXED 两种显式文件清单、显式 `（未填写）` 正文）在 current/history 与状态更新后完整保留且只读不改写；占位符年代部分填充快照（仅文件清单有真实项、其余独占占位）仍读空。既有 BUG-007 旧空快照、BUG-019 新建往返用例保持通过。
- **修复提交 / PR** `c6280aaf3a2de3bebdd105d283758573c8106f37`；[PR #4](https://github.com/lisonghua/AgentMemoryShare/pull/4)（`[Fix] RUN-001 validation issues`，目标 `main`；本台账回填提交在其后）。
- **未验证风险** Windows 上 REG-004 需同时覆盖三类：旧空快照（`4b61bb9` 创建）、上一版已有显式同名内容（`3a0a2c7` 创建，SOLE/MIXED）、受测版新建同名内容。残余固有边界：无标记空白格式文件若四项清单全部显式填满（无空白章节），与占位符年代文件字节不可区分，独占占位项仍按旧语义读空；带标记新文件无此问题。

## REG-004 Windows 本地回归

- 2026-12-25 在 Windows 10 / PowerShell 5.1 实测。PR #4 分支 `arena/c855b816-agentmemoryshare`，完整测试 SHA `2a76b282a9ebe46b54af9989fc6a27fc840a8407`。
- BUG-019 原始复现、current/history、状态更新、新建同名内容及已保存显式快照升级均通过。BUG-007 D05 和旧空快照升级通过。
- `npm run build` 退出 0，`npm test` 为 162 通过、0 失败。10 个 Windows CLI 场景 PASS，无新 Bug。
- [REG-004 报告](regression/REG-004.md) · [执行证据](regression/REG-004-logs/handoff-results.json)
