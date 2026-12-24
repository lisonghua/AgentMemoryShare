# P0 架构设计报告（任务 5 + 任务 6）

**审计对象：** coding-agent-memory-mcp @ `7f7c4c9`
**设计文档：** 双 Agent 协作（Codex + Claude Code）的独立产品架构
**约束：** Windows 10/11 / VS Code / Codex / Claude Code / 本地运行 / 不依赖云服务 / 不依赖外部数据库 / 第一阶段不接入飞书

---

## 一、任务 5：双 Agent 协作需求设计

### 总体原则

1. **Markdown 是长期记忆的事实来源**（人可读、git 可 diff、多工具共享）。
2. **Task / Handoff / Lock 不放在 `.memory/` 的 markdown 文件里**——它们是机器状态，需要独立存储（见下文分节与论证）。
3. **MCP 是两个 Agent 的统一入口**——两个客户端不需要各自了解内部存储；只通过 MCP 工具协议交互。
4. **每个新子系统与 Memory Store 平等**——各自独立模块、独立数据目录、独立单元测试；通过统一的 CLI 与 MCP 入口暴露。
5. **最小依赖**——优先用 Node 内置 API（`node:fs`/`node:path`/`node:crypto`），不引入 SQLite / Redis / gRPC / WebSocket。

### 目标目录布局

```text
project/
├── .memory/                       # 存放长期记忆（Markdown 事实来源）
│   ├── memories/                  # 与原项目一致：Markdown + YAML frontmatter
│   │   └── <subdir>/*.md
│   └── (无 index.json — 见 P0_ARCHITECTURE §四，索引整体删除)
│
├── .agentmemory/                  # NEW: 双 Agent 状态与协作数据
│   ├── tasks/                     # NEW: 任务状态（JSON 文件，atomic write）
│   │   └── <task-id>.json
│   ├── handoffs/                  # NEW: 交接记录（Markdown）
│   │   ├── current.md             # 最新交接（人类可读）
│   │   └── history/<ts>.md        # 历史交接快照
│   ├── locks/                     # NEW: 文件/目录锁（JSON + atomic create）
│   │   └── <lock-id>.lock.json    # 锁持有者、heartbeat、TTL
│   ├── hooks/                     # NEW: Hook 自动运行脚本（对 Claude Code hooks 与 Codex hooks 各一份）
│   │   ├── codex-session-start.sh
│   │   ├── codex-session-end.sh
│   │   ├── claude-code-pre-compact.sh
│   │   └── claude-code-session-end.sh
│   ├── skills/                    # NEW: Shared Memory Skill（两份 Agent 共用同一份 skills 规范）
│   │   ├── memory-skill.md        # 记忆规范（与 .memory/index 共用 id/tag/格式）
│   │   └── quality-check.md       # 质量检查清单
│   └── AGENTS.md                  # NEW: 智能 Agent 行为规范（双 Agent 共用）
└── ...
```

`.agentmemory/` 必须被 git 忽略（状态不能进 git，交接历史除外——历史选择性提交/可选）；`.memory/memories/` 按原项目惯例进 git。

---

### 1.1 Task Manager（任务管理）

**需求要点（来自 P0 任务 5 原文）：**
- 创建任务
- 分配 Agent
- 领取任务
- 更新任务状态
- 记录任务进度
- 完成任务
- 任务失败和重新领取

**数据模型**（`.agentmemory/tasks/<task-id>.json`，JSON）：

```json
{
  "id": "task-<ulid>",
  "title": "…",
  "description": "…",
  "status": "pending | assigned | in-progress | blocked | completed | failed | cancelled",
  "owner": "codex | claude-code | unknown",
  "claimedBy": "codex",
  "claimTime": "2026-12-24T08:00:00.000Z",
  "createdAt": "…",
  "updatedAt": "…",
  "progress": 0.0,                  // 0.0–1.0
  "progressNotes": "…",
  "files": ["src/store.ts", "src/markdown.ts"],
  "history": [
    {"ts": "…", "event": "created", "by": "codex"},
    {"ts": "…", "event": "claimed", "by": "claude-code"}
  ],
  "result": "…"
}
```

**操作流程（TaskManager 类，纯函数 + 单文件原子写）：**

1. `create(input)` → 生成 `task-<ulid>`，status=pending，assign=null。
2. `claim(id, agent)` → 检查 task 非 completed/failed/cancelled → 若 owner 为 null 或 owner 已过期（锁心跳 > ttl / 声明方脱离 > 5min）→ 设置 owner=agent、status=in-progress → 写 history。
3. `update(id, {status, progress, notes, files})` → 校验状态迁移合法性（pending→in-progress→completed 等）。
4. `complete(id, {summary})` → status=completed，写 history。
5. `fail(id, {reason})` → status=failed，写 history；**任务可重新领取**（对某个 agent 重新 set owner=null 后 claim）。
6. `cancel(id)` → status=cancelled。
7. `list({status, owner})` → 过滤后返回。
8. `next()`（可选） → 给定 agent，返回当前最佳任务。

**存储方式**：JSON + 原子写（tmp+rename）。
**理由**：任务状态变化高频（秒级），读/写并发中等——JSON 能满足人眼审计、diff 友好（仅 last write，可选 git 跟踪）；web 面板（P4）可直接读 JSON 渲染。
**不采用 Markdown 的理由**：Markdown 不是高频状态存储的最优形式（解析成本高、字段不结构化、并发写难自定义校验）；也无人工编辑需求（agent 写）。
**不采用 SQLite 的理由**：违反「本地轻量」原则、加入二进制依赖，跨进程并发用文件锁能更优（P2 讨论）。

**与原项目 memory 系统的接口**：Task 引用 memory（通过 links，在 description 里引用或由 skill 写入 `.memory/memories/tasks-*.md`）。

---

### 1.2 Handoff Manager（交接管理）

**需求要点：**
- 记录当前开发状态
- 保存已完成工作
- 保存未完成工作
- 记录修改文件
- 记录下一步任务
- 支持 Codex 与 Claude Code 交接

**数据模型**（`.agentmemory/handoffs/current.md` + `history/<timestamp>.md`，Markdown）：

```markdown
---
agent: claude-code          # 谁生成了此次交接
createdFrom: codex          # 上一个持有的 Agent
timestamp: 2026-12-24T08:30:00.000Z
tasks: [task-abc]           # 相关任务 id
status: in-progress
---

## 当前状态
正在开发 TaskManager.claim() 实现

## 已完成
- 评审过 src/store.ts 的 create()
- 完成白名单 schema 修复

## 未完成
- JQ-3: 任务状态迁移校验
- tasks/claim 的 lock 持锁

## 修改文件
- src/tasks/manager.ts (新建)
- src/tasks/types.ts (新建)

## 下一步
1. 在 P1 的 TaskManager 单测中加 claim 路径用例
2. 配齐 MCP tool: task_claim
```

**操作流程**：

1. `create(handoff)` → 生成 Markdown（当前状态快照）→ 写 `current.md` + `history/<ts>.md`（历史副本）。
2. `update(patch)` → 更新 `current.md` 中已完成/未完成/修改文件字段。
3. `read(current=true)` → 解析 Markdown 返回对象。
4. `acquire(agent, reason)` → 重写 current.md + 写 history（handoff 触发时机：Codex→Claude / Claude→Codex）。
5. `history(limit)` → 读历史（按文件名时间排序）。

**存储方式**：Markdown（current + history）。
**理由**：交接是人读的契约——Codex 和 Claude Code 都可以作为「阅读者」，Markdown 比 JSON 友好、diff 友好、可被 hooks 注入。历史是可选 git 提交的人类可读资产。
**不采用 JSON 的理由**：丢失可读性；jat` 机器读不需要 Markdown——它只是当前快照的存储，不是协议。

---

### 1.3 Lock Manager（锁管理）

**需求要点：**
- 文件锁、目录锁
- 锁持有者
- 锁超时
- 心跳续期
- 异常退出恢复
- 冲突提醒

**数据存储**：`.agentmemory/locks/<lock-id>.lock.json`（JSON + atomic create）

```json
{
  "id": "lock-<ulid>",
  "scope": "file" | "directory" | "memory",
  "target": "src/store.ts",
  "owner": "codex",
  "acquiredAt": "2026-12-24T08:00:00.000Z",
  "heartbeatAt": "2026-12-24T08:05:00.000Z",
  "ttlMs": 300000,
  "reason": "writing MemoryStore",
  "metadata": {}
}
```

**操作流程**：

1. `acquire({ scope, target, owner, reason, ttlMs=300000 })`:
   - 锁文件名 = `lock-<ulid>.lock.json`（全局唯一，不用 `target` 强命名）。
   - 通过 `openSync(lockPath, 'wx')` 原子创建（不存在才成功，提供强保证）。
   - 写内容后 `fsync`。
2. `heartbeat(id)` → 更新 heartbeatAt 时间戳（只用 owner 身份验证）。
3. `release(id, owner)` → 删除锁文件；验证 owner。
4. `sweep()` → 扫描所有锁，若 `heartbeatAt + ttlMs < now` 且锁未失效则**过期/残留** → 删除。由「任何 agent 的启动/工具调用」做的低成本清理。
5. `conflictCheck(scope, target)` → 当前持有锁的 owner 与请求者不同 → 返回冲突信息。

**死锁检测**：Lock → Lock 递归锁需取 lock tree，锁 scoped 不可持有父目录锁（Lock 到目录也意味着锁子文件）。

**异常退出恢复**：
- Lock 文件带 owner 名和 heartbeatAt；如果 owner 崩溃，文件不会立即清理 —— 由 `sweep()` 定期删除 stale 锁（已过 ttl 的）。
- 第二层防护：Task Manager 的任务里携带 `locks: ["lock-id"]`，Agent 退出时如果还持 lock，需要先 sweep。

**存储方式**：**JSON + atomic create + mtime 心跳**。
**理由**：锁必须是「二态」——存在 / 不存在；心跳是时间戳；OS 级文件锁（`fcntl` / `LockFileEx`）对 Windows + POSIX 都不可移植；Windows 上跨 agent 的同一把锁用 JSON 文件 + `wx` flag 可求（atomic open）。
**不推荐 SQLite**：SQLite 在两台机器同步的场景下无优势（本项目根本就不需要）。

---

### 1.4 Hook Manager（生命周期集成）

**需求要点：**
- Codex 生命周期集成（session-start / session-end / pre-compact）
- Claude Code 生命周期集成（session-start / session-end / pre-compact）
- 自动加载项目记忆
- 自动保存任务交接
- 上下文压缩前保存重要状态

**两种 Agent 的 hook 机制**（原先由各自官方文档定义，未知的位），我们的 Hook Manager 提供「定义 hook 脚本 + 在错误恢复和工具异常时通知 Agent」：

| Hook 点 | Claude Code | Codex | 动作 |
|---|---|---|---|
| session-start | `~/.claude/settings.json` hooks | `~/.codex/hooks.json` hooks | 加载项目记忆（`memory_search` 关键 tag）+ `.agentmemory/handoffs/current.md` 导入 |
| pre-compact | 上下文压缩前 | 同左 | 自动保存交接（`handoff_save`），写 `current.md` |
| session-end | session 结束 | 同左 | 自动保存交接（若还在 in-progress） |
| post-tool-use（可选） | 每次工具调用 | — | 写最近活动事件到 `state-log` |

**Hook Manager 的职责**（不做 Claude Code / Codex 的钩子定义本身，那是 SDK 的事情）：

1. 提供 `.agentmemory/hooks/` 目录下的 shell 脚本（`codex-session-start.sh`、`claude-code-session-end.sh` 等），**由 VS Code / Codex / Claude Code 的客户端配置来调用**。
2. 提供 `HookManager` 类：
   - `loadOnStart()`: 读取当前项目 + .memory 的摘要 + 当前交接状态。
   - `saveHandoffOnEnd(agent, reason)`: 生成 current.md + history。
   - `saveOnPreCompact(agent)`: 生成 pre-compact snapshot。
   - `stateLog(event)`: 追加 `.agentmemory/hooks/state-log.jsonl`（机器可读）。

**存储方式**：事件 JSONL 文件 + Markdown 交接。
**理由**：事件日志是 JSONL（append-only），交接是 Markdown。

---

### 1.5 Shared Memory Skill（共用记忆规范）

**需求要点：**
- 两个 Agent 共用同一套记忆规范
- 记忆读取
- 记忆创建
- 记忆更新
- 记忆分类
- 记忆质量检查

**设计**（`.agentmemory/skills/memory-skill.md` + `.agentmemory/skills/quality-check.md`）：

**`memory-skill.md`**（与 CLAUDE.md / AGENTS.md 平行的规范文件）：
- 记忆格式（id/title/tags/content/source/links/created/updated/category）
- 命名规范：id 即路径，标题 slug 化，tags 归一化
- 分类规范：architecture / decisions / conventions / tasks / notes 等（不强制枚举）
- 质量检查：
  - 标题应 ≥ 5 字符？title ≤ 120 字符？
  - tags ≤ 5 个 / 每个 tag ≤ 32 字符？
  - content ≥ 50 字符？（MCP 自动 reject 短内容）
  - 禁止 TBD / placeholder 文本（lint 过滤）

**`quality-check.md`**：
- 检查项清单（结构化 checklist）
- 自动化拒绝规则（与 MCP `memory_create/update` 工具联动）

**质量检查实现**：
- `memory_create` / `memory_update` handler 内加 `SkillQualityChecker`，content 长度 < 50 字符或 title 为空则拒绝并返回错误。

---

## 二、任务 6：重新设计整体架构

### 2.1 架构总览

```text
┌──────────────────────────────────────────────────────────────────┐
│                      VS Code / Codex / Claude Code                 │
│              (客户端宿主的本地 MCP 客户端)                          │
└──────────────┬───────────────────────────┬───────────────────────┘
               │                           │
       ┌───────▼───────┐          ┌───────▼───────┐
       │ Agent (Codex) │          │ Agent (Claude │
       │               │          │   Code)       │
       └───────┬───────┘          └───────┬───────┘
               │                           │
       ┌───────▼───────────────────────────▼───────┐
       │  MCP Server (stdio)                       │
       │  memory/task/handoff/lock/skill 五组工具   │
       └─────────────────────┬─────────────────────┘
                             │
                 ┌───────────▼───────────┐
                 │  Core 层（不依赖 CLI）  │
                 │  MemoryStore (重写)    │
                 │  TaskManager            │
                 │  HandoffManager         │
                 │  LockManager            │
                 │  SkillQualityChecker    │
                 └───────────┬───────────┘
                    │                │
            ┌───────▼───────┐    ┌──▼──────────────────┐
            │ Markdown 事实  │    │ JSON 状态 (atomic)   │
            │ 来源 (.memory/)│    │ (.agentmemory/tasks/)│
            └──────────────┘    └──────────────────────┘
                    │
            ┌───────▼────────┐
            │  Handoff Markdown│
            │  (.agentmemory/  │
            │   handoffs/)    │
            └────────────────┘
                    │
            ┌───────▼────────┐
            │    Locks JSON  │
            │  (.agentmemory/│
            │   locks/)      │
            └────────────────┘
```

### 2.2 Windows First / 本地 First

- **不引入 SQLite、Redis、HTTP server**：保持 Node + fs + 原生文件。
- **所有路径用 `path.join/resolve`**（Windows OK）；`relative(this.root, abs)` 是跨平台的；fileToId 归一化。
- **MCP stdio 在 Windows 上无需 `cygwin` / `bash`**：claude/codex 客户端都调用 `npx`/`node` + `serve` —— 用 `process.execPath` 启动 node 进程 + `dist/index.js` 路径是可移植方式。
- **Hook 脚本用 `.sh` 文件**，VS Code / Codex 的 hook 机制支持 sh（Windows 下用 `bash` 或 `cmd`，Windows 必须有 bash）。
- **自动启用 stdout/stderr 重定向**，但 stdout 始终保持纯协议——错误都到 stderr。
- **`.claude/settings.local.json` 不入库**；VS Code 设置文件用 git 忽略。

### 2.3 数据存储分层（核心论证）

**任务状态、锁状态、长期记忆，为什么要用不同的存储方式？**

| 存储对象 | 存储形式 | 理由 |
|---|---|---|
| 长期记忆（.memory/memories/） | Markdown + YAML frontmatter | 人读/git diff/多工具共享/可浏览；内容项长期存在；search 不需要索引 |
| 任务状态（.agentmemory/tasks/） | JSON + 原子写 | 高频状态变化（秒级/分钟级），机器驱动，diff 无价值且频繁改动 |
| 交接（.agentmemory/handoffs/） | Markdown | 人类可读 + git 可 diff；跨 agent 交接是**契约** |
| 锁状态（.agentmemory/locks/） | JSON + atomic create | 二态（存在/不存在）；心跳时间戳；临时态（清理后自动消失） |
| 索引（.memory/index.json） | **删除** | 永远读不到；徒增写入放大；保留「重建 index」是误导 |

**关键问题**：为什么任务状态不用 Markdown？
- 原项目是「人写、机器查」的内容管理。但任务不是内容——它是状态机。
- Markdown 解析成本比 JSON 高（灰色 YAML 解析慢）。
- Markdown 不适合写原子的二态锁——结构化字段不适用。
- 它真有人读吗？人读的是 `current.md` 交接，**任务状态人读不需要**。
- 如果用 Markdown，需要做一个始终保持的 frontmatter 格式——机器只需要单个 JSON 字段的高效读写。

**为什么锁状态不用 Markdown？**
- 锁只需要文件存在性和 mtime/heartbeat。
- 锁的读取频率高（每次操作前检查），所以需要极低的读取成本。
- Markdown 格式的 lock 文件一次读取比 JSON 多 parse 步骤。
- 多个锁者竞争时，JSON 原子写（rename）是最短路径。

**为什么长期记忆保留 Markdown？**
- 内容是人类可读的（developer 浏览/审计），git diff 容易。
- 原项目就是用这样的思路成功了——保留。
- Markdown 解析成本对 1000 条记忆没问题——不需要 index.json。
- **没有真正的索引读路径需求**——不索引是更合理的设计。

**为什么交接用 Markdown？**
- 交接是人和 agent 之间的契约——两端都需要读它。
- 比 JSON 友好：agent 可以贴到消息里。
- 可以 git 提交作为历史记忆。

### 2.4 MCP 接口层设计

**五组工具（与原 9 个 memory 工具平行）：**

| 组 | 工具 | 行为 |
|---|---|---|
| memory | memory_create / search / get / update / delete / list / tags / normalize / reindex（保留原 9 个） | 同原项目，但**移除 dead index** |
| tasks | task_create / task_claim / task_update / task_complete / task_fail / task_list | 新增 6 个 |
| handoffs | handoff_create / handoff_read / handoff_update / handoff_history | 新增 4 个 |
| locks | lock_acquire / lock_release / lock_heartbeat / lock_conflict_check / lock_sweep | 新增 5 个 |
| skill | skill_check（新增 1 个，质量检查） | 新增 1 个 |

**MCP 工具响应格式**：与原项目一致，基于 `{ content: [{ type: 'text', text: '...' }], isError?: boolean }`；不引入 MCP SDK。

### 2.5 CLI 路线

CLI 保留所有原项目子命令，新增：

```text
pmem task create <title> [--owner codex|claude-code] [--files ...]
pmem task claim <task-id> [--agent codex|claude-code]
pmem task list [--status pending|in-progress|completed] [--owner ...]
pmem task update <task-id> [--status ...] [--progress 0.5] [--notes "..."]
pmem task complete <task-id> [--summary "..."]
pmem task fail <task-id> [--reason "..."]
pmem handoff create [--agent codex|claude-code]
pmem handoff read [--current]
pmem handoff history [--limit N]
pmem lock acquire <target> [--scope file|directory] [--agent ...] [--ttl <ms>]
pmem lock release <lock-id>
pmem lock sweep
pmem skill check [--file path.md]
```

### 2.6 存储位置解析

```text
.memory/                           ← 长期记忆（原项目）
.agentmemory/
├── tasks/                         ← Task
├── handoffs/                      ← Handoff
├── locks/                         ← Lock
├── skills/                        ← Shared Memory Skill
└── hooks/                         ← Hook scripts + state log
```
- 默认模式：根目录在 `.memory/`；所有子系统都按 `.agentmemory/` 解析。
- 显式 `--root` 时，`--root` 作为记忆根与状态根的 parent——`.agentmemory/` 按 parent 推导。

### 2.7 验证 Checklist

- **Windows 路径**：`<agentmemory>` 解析用 `path.join`，无硬编码的 `/`。
- **中文路径**：所有 slug 转换用 CJK-aware 方法。
- **Git worktree**：`.memory/` 和 `.agentmemory/` 均放在主仓库根上由 `git rev-parse --show-toplevel` 定位——**而非 worktree 根**（见 P0_REFACTOR_ROADMAP P4 讨论）。
- **MCP stdout**：纯协议，所有日志 stderr；CLI stdout/stderr 区分。
- **错误处理**：每种工具 handler 的错误统一为 `isError: true` + stderr 日志。

---

## 三、任务状态、锁状态和长期记忆的存储方案（论证）

### 3.1 为什么任务状态不放 `.memory/`（Markdown）

1. **状态变化频率高**：任务状态在秒级/分钟级变化（claim / progress / complete），Markdown frontmatter 解析是 O(N×parse)，且 atomic 写需要重写整个文件——每次状态变更都是 "读-改-写"。
2. **并发复杂**：`.memory/memories/` 中的文件由两个 agent 同时读时有锁；任务状态的并发读写与 memory 并发读写的本质无异——所以锁应放任务状态里。
3. **Markdown 不是机器可读的**：所有 AI 客户端是 JSON 消费者，JSON 更自然。
4. **与 memory 的定位区分**：memory = 人读/git 历史；任务 = 机器管理/过渡。

### 3.2 为什么锁状态不用 `.memory/`

1. **锁的本质是「存在/不存在」二态**：文件存在 = 锁持有，文件不存在 = 无锁。JSON 是最简单的文件格式。
2. **锁超时与心跳**：用 mtime + JSON `heartbeatAt` 即可，无需 YAML 结构。
3. **并发**：LOCK 原子创建，文件锁是不同 inode 上的文件，无锁转码。
4. **清理语义**：锁是临时态，无需永久持有；用 sweep 显式清理。

### 3.3 为什么长期记忆保留 `.memory/`（Markdown）

1. **人可读**：开发者可以直接 `cat` 看记忆。
2. **git 友好**：每个 `.md` 是一种 commit 单元，diff 可读。
3. **多工具共享**：Codex / Claude Code / Copilot / Cursor 都无需任何特殊驱动。
4. **search 性能足够**：当前实现 O(N) 扫描/排序，对项目级记忆来说没有问题（< 1000 条）。
5. **原项目已验证**：重复用不需要重新发明 Markdown。

### 3.4 交接为何用 Markdown 而非 JSON

1. **人类阅读**：在 VS Code 中看一个 markdown 交接记录，比 JSON 直观。
2. **git 历史**：交接是人/agent 间的契约，可以被 commit 记录保留。
3. **Hook 场景**：markdown 可以被 hooks 直接注入当前会话上下文。

---

## 四、P0 架构选择的明确边界

**第一阶段（P1-P3，下述文档 P0_REFACTOR_ROADMAP 中细写）：**
- 不做 web 管理后台（P4）。
- 不做飞书扩展（P5）。
- 仅做本地 Markdown + JSON 状态存储，不引入新的第三方依赖。
- 不改变原项目的 MCP 客户端安装策略（claude/cursor/copilot/codex），加 Codex/Claude Code hooks 支持。

**未来（P4/P5）：**
- P4 本地 Web 管理后台：读 `.agentmemory/tasks/` + `.agentmemory/handoffs/` + `.memory/`，不改事实来源；通过 MCP 暴露。
- P5 飞书扩展：新增 webhook / 推送，仅 P5 阶段，不在 P1-P3 中推进。

---

*附录：与 P0_DEPENDENCY_AUDIT 对应的架构边界表。*
