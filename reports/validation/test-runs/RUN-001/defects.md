# RUN-001 缺陷复现与验收

先从仓库根目录执行 `npm ci` 与 `npm run build`。下文 CLI 子命令通过 `node dist/index.js` 启动。所有测试路径和输入均来自隔离夹具。

<a name="bug-001"></a>

## BUG-001 — Windows 默认 cmd 下 npm clean 无法执行

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [windows-functional.jsonl](logs/windows-functional.jsonl) 中的 A06。
- **严重程度** Medium。**模块** 安装与发布。**用例** A06。
- **代码位置** `package.json:47`、`package.json:48`。
- **复现** 在 Windows 上把受测 `package.json` 复制到临时项目，建两个空目录 `dist`、`dist-test`。用默认 npm script shell 运行 `cmd.exe /d /c npm run clean`。
- **预期** 命令退出 0，清除两个生成目录。
- **实际** 退出 1，报 `'rm' is not recognized as an internal or external command, operable program or batch file.`，两个目录仍存在。
- **初步分析（已确认）** npm 脚本调用 POSIX `rm -rf`；Windows 默认 cmd 与当前 PATH 下没有 `rm`。同一命令也位于 `prepublishOnly` 的首步。
- **验收** 在原生 Windows 默认 cmd 中退出 0，两个生成目录被清理，清理入口可重复运行；构建和现有测试随后正常执行。

<a name="bug-002"></a>

## BUG-002 — 记忆全损坏时 CLI 将解析错误显示为空结果

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [windows-functional.jsonl](logs/windows-functional.jsonl) 中的 B05。
- **严重程度** Medium。**模块** Memory / CLI。**用例** B05，B04 为有正常记录时的对照。
- **代码位置** `src/index.ts:169`、`src/index.ts:173`、`src/index.ts:182`、`src/index.ts:204`、`src/store.ts:94`。
- **复现** 初始化隔离项目；在 `.memory/memories/broken.md` 写入 UTF-8 的 `---\ntitle: [unclosed\n---\nFixture damaged body\n`（把 `\n` 替换成换行）。分别执行 `list`、`list --json`、`search fixture`、`search fixture --json`。
- **预期** 对四种命令格式均提供可定位的诊断，说明 `broken.md` 的 YAML 无法解析。
- **实际** 四个命令均退出 0，无 stderr。文本分别输出 `No memories yet.` 或 `No matching memories.`，JSON 返回空 `data`。B04 添加一条正常记录后，文本 `list` 会告警。
- **初步分析（已确认）** 读取层保存了解析错误。文本 `list` 在空结果时提前返回，JSON 分支也提前返回，搜索没有输出这类诊断的分支。
- **验收** 四种用例均保留原有结果格式并提供可定位的错误信息，例如通过 stderr；问题文件保留原始内容，正常结果继续可用。

<a name="bug-003"></a>

## BUG-003 — Task 接受带无效后缀的进度输入

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 C05。
- **严重程度** Low。**模块** Task / CLI。**用例** C05。
- **代码位置** `src/index.ts:488`，`src/tasks/manager.ts:119`。
- **复现** 运行 `task create "Progress validation" --root <root>`，从输出获取 ID。运行 `task update <id> --progress 0.5oops --root <root>`，再执行 `task get <id> --json --root <root>`。
- **预期** 整个输入必须是有效的 0 到 1 之间的数。该命令应提示进度格式错误且不写入。
- **实际** update 返回 exit 0，stdout 含 `(pending, 50%)`，读取确认 `progress: 0.5`，stderr 为空。
- **初步分析（已确认）** Commander 回调使用 `parseFloat`，只读取数字前缀，再把解析完成的数值传给任务进度校验。
- **验收** `0.5oops` 返回非零，原进度保持 0。合法的 `0`、`0.5`、`1` 仍能保留正确的数值。

<a name="bug-004"></a>

## BUG-004 — Task 通过 update 取消后保留领取人

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 C06。
- **严重程度** Medium。**模块** Task。**用例** C06，C03 是 `cancel` 操作的对照。
- **代码位置** `src/tasks/manager.ts:193`、`src/tasks/manager.ts:219`、`src/tasks/manager.ts:274`。
- **复现** 依次运行 `task create "Terminal state consistency"`、`task claim <id> -a codex`、`task update <id> --status cancelled`、`task get <id> --json` 和 `task list --owner codex --status cancelled --json`，每条命令带相同的 `--root <root>`。
- **预期** 成功取消后，记录处于 `cancelled`，清空 `owner` 与 `claimTime`，按原领取者过滤时不再返回该任务。
- **实际** update exit 0，读取到 `status=cancelled`、`owner=codex`、`claimTime` 仍存在，按领取者筛选仍有一条记录。C03 对照路径使用 `task cancel`，成功清空领取人。
- **初步分析（已确认）** 通用 `update` 分支只写 `status` 及历史记录。独立 `cancel` 执行状态切换时另行清空领取字段。
- **验收** 上述两条取消路径得到相同的终态和领取字段，`task list --owner codex --status cancelled --json` 排除该任务，取消后不能重新领取。

<a name="bug-005"></a>

## BUG-005 — Handoff 更新状态时覆盖 frontmatter 损坏的当前快照

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 D03。
- **严重程度** Medium。**模块** Handoff。**用例** D03。
- **代码位置** `src/handoffs/manager.ts:22`、`src/handoffs/manager.ts:157`、`src/handoffs/manager.ts:227`、`src/handoffs/manager.ts:320`。
- **复现** 执行 `handoff create --agent codex --state "original session state" --root <root>`。在隔离项目中将 `.agentmemory/handoffs/current.md` 写入以下带开头但无结束分隔符的 UTF-8 测试正文。

      ---
      agent: codex
      status: in-progress

      original session state without closing fence

  执行 `handoff read --json --root <root>`、`handoff update --status paused --root <root>`，再检查 `current.md`。
- **预期** 说明快照损坏并拒绝覆盖，原内容保留，用户可以诊断和恢复。
- **实际** 两条命令均 exit 0，stderr 为空。读取用默认 agent/status 且无活动正文；更新把当前文件改写，原正文被丢弃。日志保留故障输入和更新后的文件内容。
- **初步分析（已确认）** frontmatter 正则匹配失败时，解析器把整个文档降级为普通 Markdown。缺少识别的章节标题时生成默认记录，`update` 随后将该记录覆盖到原文件。
- **验收** 损坏 fixture 有可定位的诊断，`update` 返回非零且当前文件字节不变；D02 的缺失文件体验和 D01 的合法创建、读取、更新仍成立。

<a name="bug-006"></a>

## BUG-006 — Handoff 对合法 Markdown 叙述静默截断二级标题以下的内容

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 D04。
- **严重程度** Medium。**模块** Handoff。**用例** D04。
- **代码位置** `src/handoffs/manager.ts:63`、`src/handoffs/manager.ts:84`、`src/handoffs/manager.ts:227`。
- **复现** PowerShell 中执行 `$state = ('第一段内容', '', '## 风险记录', '', '需要保持此段') -join [char]10`，把 `$state` 传给 `handoff create --agent codex --state $state --root <root>`。执行 `handoff read --json --root <root>`，再 `handoff update --status paused --root <root>` 并重复读取。
- **预期** 只有状态改变。当前叙述中的 Markdown 标题及其后的正文完整返回，并保存在当前快照中。
- **实际** 四条命令均 exit 0，前后两次读取都仅返回 `第一段内容`。日志记录完整输入及两次输出。
- **初步分析（已确认）** `parseSections` 处理任意 `##` 标题，遇到未登记标题也先关闭当前章节，后续行丢弃。状态更新使用解析后的对象重写当前快照。
- **验收** 示例叙述完整往返，更新状态后正文原样。正常的交接文件章节与历史读取继续可用。

<a name="bug-007"></a>

## BUG-007 — Handoff 空清单变为含人类占位符的业务数据

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 D05。
- **严重程度** Low。**模块** Handoff。**用例** D05。
- **代码位置** `src/handoffs/manager.ts:98`、`src/handoffs/manager.ts:111`、`src/handoffs/manager.ts:157`。
- **复现** `handoff create --agent codex --state "No list values supplied" --root <root>`，执行 `handoff read --json --root <root>` 和 `handoff history --json --root <root>`。
- **预期** 未填写的 `completed`、`open`、`files`、`next` 都是 `[]`。
- **实际** 当前快照和历史命令均 exit 0，四项均为 `["（暂无）"]`，会被程序当作真实事项或文件。
- **初步分析（已确认）** 写入时空清单被渲染成一个占位列表项，读取时该项被当作普通列表内容。
- **验收** 新建和只更新状态的空清单在当前快照和历史中均读为 `[]`，D01 的实际清单项仍完整保留。

<a name="bug-008"></a>

## BUG-008 — 不同所有者可同时获得同一目标的活动锁

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 E03、E04。
- **严重程度** High。**模块** Lock。**用例** E03、E04。
- **代码位置** `src/locks/manager.ts:106`、`src/locks/manager.ts:126`、`src/locks/manager.ts:201`，README 的 exclusive scopes 说明。
- **复现** 在空项目运行 `lock acquire docs/shared.md -a codex -R <root>`，再 `lock check docs/shared.md --json --root <root>`。确认已有一条记录后，运行 `lock acquire docs/shared.md -a claude-code -R <root>`，重复 check。并发验证每轮为一个新目标，以两个独立 Node 进程同时执行各自的 acquire，再 check；共运行三轮。
- **预期** 已持有同目标的活动锁时，第二个 acquire 返回冲突错误。并发时只有一个进程成功，最终只存在一个记录。
- **实际** 顺序情况下 check 先报告 1 条，第二次 acquire 仍 exit 0，随后 check 返回 2 条。并发 3 轮的两个进程启动与结束区间均重叠，六次 acquire 全部 exit 0，每轮都存在 2 条记录。日志包含各命令 PID、起止时间与退出码。
- **初步分析（已确认）** `acquire` 跨进程互斥保护的是写入流程，进入后直接创建独立随机 ID 的文件。没有在创建前检查目标的活动锁；独立的 `check` 无法使竞争方的检查与创建合为一个操作。
- **验收** E03 第二个申请返回非零且保留第一条活动锁；E04 每轮恰好一次 exit 0 且只有一条活动锁；E02 过期回收后仍能重新申请。

<a name="bug-009"></a>

## BUG-009 — Lock 查不到同一 Windows 文件的大小写或分隔符变体

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [coordination-commands.jsonl](logs/coordination-commands.jsonl) 中的 E05。
- **严重程度** Medium。**模块** Lock / Windows。**用例** E05。
- **代码位置** `src/locks/types.ts:52`、`src/locks/types.ts:55`、`src/locks/manager.ts:201`。
- **复现** 在 `<root>` 建立 `docs/Shared.md`。验证 Windows W32 文件系统可通过 `DOCS/shared.md` 打开同一个文件。以 `lock acquire docs/Shared.md -a codex -R <root>` 获锁，分别对 `docs/Shared.md`、`DOCS/shared.md` 和 `docs\Shared.md` 执行 `lock check <target> --json --root <root>`。
- **预期** 在该实际大小写不敏感的测试目录中，三种拼法均查到同一文件锁记录。
- **实际** 三个 check 都 exit 0，原写法返回 1 条，大小写和反斜杠变体均返回 0 条。测试用 Node `stat` 断言大小写变体是同一磁盘文件（相同的 `dev` 与 `ino`）。
- **初步分析（已确认）** 文件范围冲突检查直接比较原始路径字符串；Windows 常见分隔符和路径大小写变体无法匹配。
- **验收** 同一 Windows 文件的这些变体都返回同一锁 ID；确实不同的文件和 Memory ID 继续独立。

<a name="bug-010"></a>

## BUG-010 — MCP 接受 jsonrpc 版本无效的请求

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [windows-functional.jsonl](logs/windows-functional.jsonl) 中的 F02。
- **严重程度** Low。**模块** MCP / JSON-RPC。**用例** F02。
- **代码位置** `src/server.ts:821`、`src/server.ts:825`、`src/server.ts:844`。
- **复现** 启动 `node dist/index.js serve --root <fixture>/.memory`。从 stdin 依次发送 `{"jsonrpc":"1.0","id":1,"method":"ping"}` 和 `{"jsonrpc":"2.0","id":2,"method":"ping"}`，每条一行，再关闭 stdin。
- **预期** 第一条返回 `-32600 Invalid Request`，第二条正常响应。
- **实际** 第一条返回 `{"jsonrpc":"2.0","id":1,"result":{}}`。第二条也返回成功，进程退出 0。
- **初步分析（已确认）** 分派前判断对象形态和方法；代码没有校验请求的 `jsonrpc` 字段即调用了 `ping`。
- **验收** 拒绝示例无效包，后续有效包继续成功。F01 的初始化、通知和 EOF 退出仍通过。

<a name="bug-011"></a>

## BUG-011 — install-hooks 重跑改写脚本

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [client-validation.json](logs/client-validation.json) 中的 G04。
- 严重程度 Low，模块 Hooks 安装。
- 位置 `src/config.ts:329-340`、`src/config.ts:482-490`。
- 复现。设置隔离 `HOME` 和 `CODEX_HOME`，创建 ASCII 含空格的项目，运行两次 `node $Cli install-hooks --local --project $Project --root $Project`。首次运行后记录三个 `.agentmemory/hooks/*.ps1` 的修改时间和内容，两次命令之间等待足以跨过文件时间戳精度的间隔。
- 预期。README 双语版承诺幂等重跑不改动任何文件，内容和修改时间均保持一致。
- 实际。第二次退出 0 并显示 Claude 和 Codex `unchanged`。配置、备份和规范文件均保持原样，三份脚本内容不变，修改时间全部发生变化。证据见日志 G04。
- 初步分析（已确认）。`writeHookScripts` 对生成的每份脚本无条件调用 `atomicWriteFile`，客户端配置使用了单独的内容比较。
- 验收。相同参数重跑不改写任何脚本、配置、备份和规范文件。修改生成参数后能更新受影响的脚本。

<a name="bug-012"></a>

## BUG-012 — PowerShell 5.1 下中文根目录被当作乱码路径

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [client-validation.json](logs/client-validation.json) 中的 G06。
- 严重程度 High，模块 Windows Hooks。
- 位置 `src/hooks/scripts.ts:52-60`、`src/config.ts:329-340`。
- 复现。用 ASCII 且含空格位置的同提交构建产物，创建临时 `中文 项目`，运行 `node $Cli install-hooks claude --local --project $Project --root $Project`。分别通过 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <脚本>` 执行 `session-start.ps1`、`pre-compact.ps1` 和 `session-end.ps1`。检查实际项目目录及它的兄弟目录。
- 预期。运行后原项目的 `.agentmemory/hooks/state-log.jsonl` 新增三个事件，交接文件落在原项目。
- 实际。三个脚本都退出 0，PreCompact 与 SessionEnd 都返回成功信息。原路径没有日志，临时目录下另建 `涓枃 椤圭洰`，其中存在状态日志和 `current.md`。相同运行时及仅含 ASCII 和空格的项目正常。证据见日志 G05、G06。
- 初步分析（已确认写入路径错误，编码原因为推测）。生成文件开头字节 `23 20 47 65 6e`，没有 UTF-8 BOM；源码中的参数仍是正确的中文。Windows PowerShell 5.1 对无 BOM 脚本的解码行为符合观察到的乱码目录名。
- 验收。在 Windows PowerShell 5.1 下三种脚本使用配置中的真实中文路径，只有目标项目收到状态日志和交接，退出状态与实际写入一致。

<a name="bug-013"></a>

## BUG-013 — Claude Code 未执行安装生成的 SessionStart

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [client-validation.json](logs/client-validation.json) 中的 G08。
- 严重程度 High，模块 Claude Code Hooks，客户端 2.1.353。
- 位置 `src/config.ts:375-382`。
- 复现。在可信的隔离 Git 项目执行 `node $Cli install-hooks claude --local --project $Project --root $Project`。用相同隔离 Claude 配置和工作目录执行 `claude --init-only --setting-sources project,local --debug-file <临时日志>`，检查状态日志。对照只在临时 `.claude/settings.json` 中将该 SessionStart 的原命令放到 `[{ "matcher": "", "hooks": [{ "type": "command", "command": "<原命令>" }] }]`，然后重复同一启动命令。
- 预期。实际客户端执行生成的 SessionStart 命令并写入事件。
- 实际。原配置和对照均退出 0，原配置没有任何 SessionStart 状态记录。对照在真实 Claude 输出调试证据 `Hook SessionStart:startup (SessionStart) success`，并创建状态日志。证据见日志 G08。
- 初步分析（已确认）。安装器把命令对象直接放入事件数组。相同生成脚本在客户端接受的嵌套 matcher/hooks 项中被正常调用。
- 验收。未经手动编辑的生成配置能让受信任的实际 Claude Code 执行 SessionStart。安装或重跑时保留已有 matcher/hook 项。客户端可识别生成的 PreCompact 与 Stop。

<a name="bug-014"></a>

## BUG-014 — Codex 未发现安装生成的三个 Hooks

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [client-validation.json](logs/client-validation.json) 中的 G10。
- 严重程度 High，模块 Codex Hooks，客户端 0.180.0-alpha.5.1。
- 位置 `src/config.ts:419-445`。
- 复现。把 `CODEX_HOME` 指向隔离的 `HOME/.codex`。执行 `node $Cli install-hooks codex --local --project $Project --root $Project`。启动真正的 `codex app-server --stdio`，JSON-RPC 发送 `initialize`、`initialized`，再发送 `{"id":2,"method":"hooks/list","params":{"cwds":["<临时项目绝对路径>"]}}`。对照在同一隔离 `CODEX_HOME` 中加入仅用于验证的 `hooks.json`，使用 `{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"cmd.exe /d /c exit 0"}]}]}}` 这一结构为 SessionStart、PreCompact 和 SessionEnd 各写一条，重复 `hooks/list`。
- 预期。Codex 枚举到三个安装生成的事件及对应 PowerShell 脚本。正常的客户端信任状态照常保留。
- 实际。安装和严格启动检查退出 0，但安装后的 `hooks/list` 结果为 `hooks: [], warnings: [], errors: []`。对照可枚举三个事件并保留 `untrusted`。证据见日志 G10。
- 初步分析（已确认这版客户端不发现生成配置）。安装器写入 `config.toml` 的 `[hooks.session-start]` 等块；该客户端能从对照 `hooks.json` 读取三个事件。
- 验收。无需手动补文件，真实 Codex 能列出三条安装生成的命令，保留用户已有的 Hooks，按客户端正常信任流程决定是否执行。

<a name="bug-015"></a>

## BUG-015 — Codex 安装忽略显式 CODEX_HOME

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [client-validation.json](logs/client-validation.json) 中的 G11。
- 严重程度 Medium，模块 Codex 配置定位，客户端 0.180.0-alpha.5.1。
- 位置 `src/config.ts:10-12`、`src/config.ts:224-233`、`src/config.ts:412-417`。
- 复现。设置在同一临时根目录下的隔离 `HOME` 和一个不同的 `CODEX_HOME`，创建这两个目录。执行 `node $Cli install codex --local --project $Project --root $Project`，再执行 `codex mcp get memory --json`。
- 预期。安装器写 `CODEX_HOME/config.toml`，实际 Codex 读取 memory 服务。
- 实际。命令退出 0，文件落在 `HOME/.codex/config.toml`；显式 `CODEX_HOME` 下没有新文件。真实 Codex 退出 1，完整错误是 `Error: No MCP server named 'memory' found.`。证据见日志 G11。
- 初步分析（已确认 MCP 安装路径，Hooks 共享同一定位函数）。`codexHome()` 只检查 `HOME` 和 `homedir()`，调用端还会拼接 `.codex`。
- 验收。设置 `CODEX_HOME` 时，安装、预览、Hooks 安装和备份针对客户端实际使用的目录，备用默认目录不被改写。实际 `codex mcp get memory --json` 成功；未设 `CODEX_HOME` 时默认位置仍有效。

<a name="bug-016"></a>

## BUG-016 — 强制结束写入进程后下一次写入未清理遗留临时文件

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [windows-functional.jsonl](logs/windows-functional.jsonl) 中的 H04。
- **严重程度** Low。**模块** Memory / Windows。**用例** H04，B07 为进程内模拟异常的对照。
- **代码位置** `src/file-utils.ts:17`、`src/file-utils.ts:31`、`src/file-utils.ts:53`、`src/file-utils.ts:152`。
- **复现** 创建一条隔离记忆。用 Node `--import` 加载夹具（在 Windows 传入 `file:` URL），在夹具中包装真实 `fs.fsyncSync` 并调用 `syncBuiltinESMExports()`。以独立进程运行 `update`。第一次 fsync 完成的是存储锁文件，第二次是记忆临时文件。第二次真实 fsync 完成后，夹具输出 `MEMORY_TEMP_SYNCED` 并暂停。父进程确认有锁和临时文件后终止子进程，再执行正常的 `update` 和 `get`。
- **预期** 原文件在异常退出时逐字节保留，下一次正常写入回收死进程锁及其遗留的记忆临时文件。
- **实际** 父进程记录 `SIGTERM`，原文件逐字节一致。下一次更新和读取均退出 0，锁已回收，但仍有一个 `.tmp` 文件。
- **初步分析（已确认）** 进程被强制结束后不会执行异常清理。存储锁恢复路径只接管锁文件，下一次记忆写入没有清扫上一进程遗留的临时文件。
- **验收** 相同终止时点后，后续安全恢复正常写入并清除死进程遗留的同类临时文件；同时保留活动写入的临时文件及原有记忆内容。

<a name="bug-017"></a>

## BUG-017 — 临时文件被 Windows 句柄占用时，更新失败并删除原记忆

- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。
- **被测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。
- **证据** [windows-functional.jsonl](logs/windows-functional.jsonl) 中的 H05。
- **严重程度** High。**模块** Memory / 原子写入 / Windows。**用例** H05，H03 为句柄锁住目标文件的对照。
- **代码位置** `src/file-utils.ts:45`、`src/file-utils.ts:49`、`src/file-utils.ts:50`、`src/store.ts:228`。
- **复现** 创建一条隔离记忆并保存原始字节。运行独立 CLI 进程执行 `update`，用仅用于测试的 Node 预加载夹具包住 `fs.renameSync`（通过 `syncBuiltinESMExports()` 生效）。当该函数首次收到记忆 `.tmp` 到 `.md` 的路径时，把临时文件路径交给第二个 Windows PowerShell 进程。第二进程以 `[IO.File]::Open(path, 'Open', 'Read', 'Read')` 获取真实 `FileShare.Read` 句柄并通知 CLI 继续。包装器对两次调用都委托给原生 rename，句柄一直保持到更新进程退出。随后释放句柄并执行 `get`。
- **预期** 更新失败可报告文件忙。原记忆保持原始字节且 `get` 仍可读取。
- **实际** 两次原生 rename 都返回 `EBUSY`，`update` 退出 1。目标 `.md` 已消失，`get` 退出 1 并报 `No memory found with id "sharing-fixture".`。留有一个临时文件。夹具只控制时序和记录错误；没有改写文件、伪造系统错误或修改产品源码。
- **初步分析（已确认）** 第一次 rename 失败后，无条件删除已有目标后重试。临时文件仍被占用，第二次 rename 也失败，原文件因此丢失。
- **验收** 用同一系统句柄夹具稳定拒绝更新且保持原字节。释放句柄后可正常更新，H03 目标占用也继续保留原文件。
