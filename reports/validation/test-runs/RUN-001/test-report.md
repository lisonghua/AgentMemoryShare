# RUN-001 — AgentMemoryShare Windows 本地验证

## 环境与范围

- **日期** 2026-12-25。**受测分支** `main`。**受测 Commit** `8fac94864ec90e55e44be1bb8f43c4b2b9ab7360`。本轮开始时为新克隆，工作区干净，与当时 `origin/main` 一致。
- **运行环境** Windows 10 22H2（build 19045），NTFS，Windows PowerShell 5.1.19041.6456，Node.js 24.21.0，npm 11.19.0，Git 2.55.0.windows.4。真实客户端为 Claude Code 2.1.353 和 Codex CLI 0.180.0-alpha.5.1。
- **安装和夹具** 本机 npm 国内镜像配置已就绪，仓库依赖锁定保持原样。测试使用 D 盘的临时项目、合成记录和隔离客户端配置。未使用用户现有客户端配置执行写入。
- **实现入口** CLI `src/index.ts`，Memory `src/store.ts`、`src/markdown.ts`、`src/file-utils.ts`，MCP `src/server.ts`，Task/Handoff/Lock 分别在 `src/tasks/manager.ts`、`src/handoffs/manager.ts`、`src/locks/manager.ts`，Hooks 使用 `src/config.ts` 和 `src/hooks/`，Skills 使用 `src/skills/`。

## 统计

| 总测试数 | PASS | FAIL | BLOCKED | 新发现 Bug | 已验证 Bug |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 52 | 33 | 18 | 1 | 17 | 0 |

每行是一个场景。`npm test` 在 A03 计 1 项，它报告的 132 个子用例另列。E03 与 E04 是同一缺陷的顺序和并发复现。场景结果取决于预期行为，负向测试允许单条命令得到预期的非零退出码。全部新缺陷为 OPEN。

## 现有命令与覆盖

`package.json` 的脚本为 `build`、`dev`、`clean`、`prepublishOnly`、`start`、`serve`、`test`。先执行依赖安装、构建与现有测试，再运行功能用例。`npm test` 编译测试 TypeScript，再由 `scripts/run-tests.mjs` 传入 14 个编译后的测试文件。覆盖配置、路径、原子写和存储锁、Memory、Markdown、CJK 工具、Task、Handoff、Lock、Hooks、Skills、MCP 处理器及双语 README 一致性。

| 用例 | 命令 | 开始（UTC+08:00） | 结束（UTC+08:00） | 退出码 | 结果 | 输出 |
| --- | --- | --- | --- | ---: | --- | --- |
| A01 | `npm ci` | 2026-12-25T10:01:31.9701756+08:00 | 2026-12-25T10:01:36.7968755+08:00 | 0 | PASS | [安装了 7 个包](logs/npm-ci.txt) |
| A02 | `npm run build` | 2026-12-25T10:01:36.8156948+08:00 | 2026-12-25T10:01:40.0995126+08:00 | 0 | PASS | [tsc 和 postbuild 成功，生成 CLI 入口](logs/npm-build.txt) |
| A03 | `npm test` | 2026-12-25T10:01:40.1142022+08:00 | 2026-12-25T10:01:45.4136238+08:00 | 0 | PASS | [14 个测试文件共 132 通过、0 失败、0 跳过](logs/npm-test.txt) |

## 功能用例

日志按用例 ID 记录命令、UTC 起止时间、退出码和关键输出。MCP 日志保留请求、响应与工具名。报告中的本机路径以夹具标签替代，省略了与结果无关的本机 npm 用户配置告警。

- [Windows CLI、MCP 和文件系统](logs/windows-functional.jsonl)
- [Task、Handoff、Lock 命令日志](logs/coordination-commands.jsonl)
- [客户端与 Skills 日志](logs/client-validation.json)

### A–B 安装、CLI 与 Memory

| 用例 | 检查 | 预期 | 实测 | 结果 | 缺陷 |
| --- | --- | --- | --- | --- | --- |
| A04 | CLI 入口、帮助、版本 | 主帮助和子命令帮助可用、版本正确 | 均退出 0，版本 0.1.0 | PASS |  |
| A05 | 构建及 npm pack 清单 | CLI、库、声明及模块齐备 | 两个 bin 别名、shebang、库、类型、模块、文档和许可均验证 | PASS |  |
| A06 | Windows 默认 npm run clean | 退出 0 并清除两个生成目录 | 退出 1，cmd 不认识 rm，夹具中的两个目录保留 | FAIL | [BUG-001](defects.md#bug-001) |
| B01 | 初始化存储和根路径 | 创建 .memory，重复执行和解析路径可用 | 中文空格项目两次初始化成功，path 返回同一 .memory | PASS |  |
| B02 | CRUD、中文和特殊字符 | 标题和正文往返，更新保留 ID，删除可验证 | 中文、引号、反斜杠、&、emoji、嵌套 ID 往返成功，删除后 get 退出 1 | PASS |  |
| B03 | 列表、中文搜索与组合标签 | 列表、查询结果和标签计数均正确 | 标签列表 2 条，中文词加组合标签命中 1 条，计数正确 | PASS |  |
| B04 | 正常与损坏记录并存 | 报告坏文件，继续列出有效结果 | stderr 指向 broken.md，正常条目可读，坏文件字节保留 | PASS |  |
| B05 | 仅有坏记录时的 Frontmatter | 四种列表和搜索模式都提供诊断 | 四种模式均返回空结果，退出 0 且没有诊断 | FAIL | [BUG-002](defects.md#bug-002) |
| B06 | 8 进程并发同名写入 | 记录及正文都保留且无残留 | 8 次退出 0，8 个 ID 和正文正确，无锁、临时文件残留 | PASS |  |
| B07 | 进程内原子写异常 | 三处异常均保留旧文件并清理 | write、fsync、rename 注入点均保留原字节、无临时文件 | PASS |  |

### C–E Task、Handoff 与 Lock

| 用例 | 检查 | 预期 | 实测 | 结果 | 缺陷 |
| --- | --- | --- | --- | --- | --- |
| C01 | Task 创建、读取、列表和 next | 新建任务为 pending，字段正确，过滤及 next 返回最旧的待处理任务 | 两条 pending，按新到旧列表，next 为最旧，中文标题、描述、文件字段与输入一致 | PASS |  |
| C02 | Task Claim、状态与进度、完成 | 领取绑定 owner，可设 blocked 和恢复，complete 落盘为 completed / 100% 且携带结果 | codex 领取，blocked/40% → in-progress/75% → completed/100%，保留完成摘要与审计历史 | PASS |  |
| C03 | Task 失败、重领、取消 | fail 清除 owner；可重领；cancel 为终态且重复取消幂等 | failed 释放领取人，可由 claude-code 重领；取消后重复取消无改动，Claim 被拒绝 | PASS |  |
| C04 | Task 非法状态、非法进度和重复领取 | 未知状态、越界进度、非法转换及不同代理的重复领取应拒绝且不误改记录 | 4 次错误调用均 exit 1；其他代理争抢未改盘；同个代理重复 Claim 成功且归属不变，历史写 reclaimed | PASS |  |
| C05 | Task 含无效后缀的进度输入 | 拒绝 0.5oops 并保留原进度 0 | task update exit 0，stdout: Updated task task-my2cldc6-5a26fa462b6a (pending, 50%)，随后 task get 返回 progress=0.5 | FAIL | [BUG-003](defects.md#bug-003) |
| C06 | Task 由 update 标记取消后是否清理领取 | 任一合法的取消路径都会返回 cancelled 并清除领取方及时间 | update 返回 exit 0，记录 status=cancelled、owner=codex，claimTime 仍存在；按 owner/status 筛选仍有 1 条 | FAIL | [BUG-004](defects.md#bug-004) |
| D01 | Handoff 创建、读取、更新和历史 | 正文和清单完整，更新保留其他字段，历史含两次创建且按新到旧排列 | 两次创建的中英文内容可读，更新保留其他字段，history 顺序正确且支持限制 | PASS |  |
| D02 | Handoff 缺失时读取、更新和查看历史 | read 说明无快照，update 失败，history 返回空 | read exit 0 并提示无记录，update exit 1，history 返回空数组 | PASS |  |
| D03 | Handoff 异常 Markdown 的读取与更新 | 无法根据损坏的快照安全更新时给出明确错误，原文件与正文被保留 | 损坏的快照 read exit 0、update exit 0，原正文被丢弃，stderr: (空) | FAIL | [BUG-005](defects.md#bug-005) |
| D04 | Handoff 中文正文中的二级 Markdown 标题 | 创建、读取和仅更新状态均保留 --state 的完整 Markdown | create、update、两次 read 均 exit 0；两次 currentState 都为 "第一段内容"，标题及下方正文丢失 | FAIL | [BUG-006](defects.md#bug-006) |
| D05 | Handoff 空清单往返 | 未传 completed/open/files/next 时，四项均返回空数组 | 读取 current 和 history 均 exit 0；空清单被解析为 {"completed":["（暂无）"],"open":["（暂无）"],"files":["（暂无）"],"next":["（暂无）"]} | FAIL | [BUG-007](defects.md#bug-007) |
| E01 | Lock 获取、检查、续期、释放与所有者校验 | 允许持有者续期、释放；不同所有者操作失败且不改盘；释放后无冲突 | 文件锁可查、成功续期、释放；其他代理两次被拒，持有记录不变 | PASS |  |
| E02 | Lock TTL 到期、回收及重新获得 | 短 TTL 自动退出活动集，拒绝续期，sweep 删除过期项并保留其他锁，可用同目标再获锁 | 过期项不再冲突，也不能续期；sweep 实际删掉过期 JSON，保留其他记录，同目标可重新获锁 | PASS |  |
| E03 | Lock 同一目标的顺序冲突 | 持有者已有文件锁时，其他所有者 acquire 同目标应被拒绝，只保留原锁 | check 先报告 1 个冲突，第二个 acquire exit 0，随后同目标活动锁 2 个，所有者 codex, claude-code | FAIL | [BUG-008](defects.md#bug-008) |
| E04 | Lock 多进程并发争抢同一目标 | 独立的两个 Node 进程同时申请，只允许一方成功，另一方得到冲突错误 | 3 轮独立进程均重叠执行，退出码及活动锁分别为 [{"exits":[0,0],"active":2},{"exits":[0,0],"active":2},{"exits":[0,0],"active":2}] | FAIL | [BUG-008](defects.md#bug-008) |
| E05 | Lock 识别 Windows 同一个文件的两种实际路径拼法 | 既有锁能通过大小写及分隔符变化的等价路径查到 | 真实文件标识相同，精确拼法查到 1 个，大小写变体 0 个，反斜杠变体 0 个 | FAIL | [BUG-009](defects.md#bug-009) |
| E06 | Lock 目录范围与 Memory 范围检查 | 目录自身与子目录匹配，另目录不匹配；同名 Memory 锁独立于文件锁 | 同范围目录匹配识别中文和斜杠；不同目录及 Memory/文件范围隔离符合实现 | PASS |  |

### F MCP stdio

| 用例 | 检查 | 预期 | 实测 | 结果 | 缺陷 |
| --- | --- | --- | --- | --- | --- |
| F01 | 真实 stdio 会话与工具调用 | 初始化、调用及异常恢复正常 | 协商 2025-11-25，28 个工具；中文记忆和 Skills 正常；非法参数、未知 ID/工具和破损 JSON 返回错误，ping 正常，EOF 退出 0 | PASS |  |
| F02 | 无效 JSON-RPC 版本 | 无效包返回 -32600，有效包继续响应 | jsonrpc=1.0 的 ping 返回成功，随后有效包也成功 | FAIL | [BUG-010](defects.md#bug-010) |

### G 客户端、Hooks 与 S Skills

| 编号 | 检查 | 结果 | 实际结果 |
| --- | --- | --- | --- |
| G01 | `install --print` | PASS | 列出四个客户端，保留现有 Claude JSON 的内容和修改时间，未创建新配置、备份或存储。 |
| G02 | `install --local` 配置写入、备份和保留 | PASS | 四个客户端均写入 memory 服务，既有配置键和服务仍在，四份 `.bak` 逐字节匹配输入。Cursor 与 Copilot 仅核验配置文件。 |
| G03 | `install-hooks --local` 写入、备份和配置保留 | PASS | 创建三个 PowerShell 脚本及共享规范，保留既有 Claude 权限和 Hooks、Codex MCP 段，两份客户端配置备份匹配原始字节。 |
| G04 | `install-hooks --local` 重跑幂等性 | FAIL · [BUG-011](defects.md#bug-011) | 客户端打印 `unchanged`，配置、备份、规范和脚本内容相同，三个 `.ps1` 的修改时间均改变。 |
| G05 | ASCII 空格路径下 Windows PowerShell Hooks | PASS | 直接运行三个生成脚本，三个退出码均为 0，目标目录记录三个事件并生成 `current.md`。 |
| G06 | 中文空格路径下 Windows PowerShell Hooks | FAIL · [BUG-012](defects.md#bug-012) | 三个脚本均退出 0；目标目录没有状态日志，乱码目录包含状态日志并收到后续两个交接写入。 |
| G07 | Claude Code 实际 MCP 项目发现及连接 | PASS | `claude mcp get memory` 先返回项目级待批准，允许隔离项目 MCP 后返回 `Connected`。 |
| G08 | Claude Code 实际 SessionStart | FAIL · [BUG-013](defects.md#bug-013) | 生成配置下 `claude --init-only` 退出 0，却没有状态记录；保留同一脚本、换用嵌套对照配置后，实际客户端触发 SessionStart 并记录事件。 |
| G09 | Codex 实际 MCP 配置发现 | PASS | `codex mcp get memory --json` 读取到 memory、stdio 和 serve 命令。 |
| G10 | Codex 实际 Hooks 发现 | FAIL · [BUG-014](defects.md#bug-014) | 严格配置检查退出 0，但 `hooks/list` 返回零条。对照 `hooks.json` 返回三个生命周期事件并标记未受信任。 |
| G11 | Codex 自定义 `CODEX_HOME` | FAIL · [BUG-015](defects.md#bug-015) | `install` 成功却写到 `HOME/.codex/config.toml`，Codex 在显式目录下报找不到 memory。 |
| G12 | Codex 实际启动本地 MCP 并枚举工具 | PASS | 实际 `codex app-server` 通过 `mcpServerStatus/list` 启动本地 MCP，枚举 28 个工具。 |
| G13 | 真实客户端触发 PreCompact 及 Stop/SessionEnd | BLOCKED | 生成配置未能通过 G08、G10，隔离项目也没有进行登录或模型交互。G05 已直接运行脚本。 |
| S01 | `skills spec` 与 `skills show` | PASS | 生成 Markdown，再生成时保留人工追加段落，`skills show` 可读出该段落。 |
| S02 | `skills check` | PASS | 有效草稿退出 0，空草稿返回缺少标题和正文并退出 1。 |

### H Windows 兼容性

| 用例 | 检查 | 预期 | 实测 | 结果 | 缺陷 |
| --- | --- | --- | --- | --- | --- |
| H01 | Windows PowerShell 与路径 | 中文、空格和 & 路径能由真实 PowerShell CLI 使用 | 初始化和解析路径成功 | PASS |  |
| H02 | NTFS ACL 写入拒绝 | 拒绝时失败且无残留，移除拒绝可重试 | ACL 导致明确失败，无记录或锁；恢复权限后成功 | PASS |  |
| H03 | 已有目标被 OS 句柄占用 | 拒绝替换且保住原字节 | 真实 FileShare.Read 句柄导致失败，原文件保持；释放句柄后成功 | PASS |  |
| H04 | 强制结束写进程与锁、临时文件清理 | 旧文件保留，死锁与临时文件回收 | 原字节持久，下一次写入回收锁且成功，仍遗留 1 个 .tmp | FAIL | [BUG-016](defects.md#bug-016) |
| H05 | 写入临时文件被 OS 句柄占用 | 报告冲突，保留原文 | 两次真实 rename 报 EBUSY，update 退出 1，旧 .md 消失，get 退出 1 | FAIL | [BUG-017](defects.md#bug-017) |

## 缺陷交接与验证边界

逐项环境、复现、日志、代码位置及验收标准见 [缺陷复现与验收](defects.md)，状态见 [BUG-STATUS.md](../../BUG-STATUS.md)。本轮没有修复提交可回归。

G13 缺少通过真实客户端触发 PreCompact、Stop、SessionEnd 的前置条件。Claude Code 的 SessionStart 和 Codex 的 Hooks 发现均做了实际客户端验证及对照。Cursor 和 Copilot 只核验生成配置文件。客户端测试使用本地构建，未验证 npm 注册表发行和默认远程 `npx` 启动路径。
