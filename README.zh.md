# AgentMemoryShare

[![中文](https://img.shields.io/badge/language-zh_CN-red)](README.md)

可移植、本地优先、基于 Markdown 的项目级记忆 — 一个面向 Codex、Claude Code、Cursor 和 GitHub Copilot（VS Code）的 Model Context Protocol（MCP）服务器 + CLI。记忆是普通 Markdown 文件，保存在仓库的 `.memory/` 目录下；各 Agent 共享一份可读、可 diff 的知识库 — 没有云服务、没有外部数据库、没有 Web 后台。

除了记忆之外，同一存储还承载 **任务** 层（`.agentmemory/tasks/`）、**交接** 层（`.agentmemory/handoffs/` — 人可读的 Markdown 契约）、**锁** 层（`.agentmemory/locks/` — 文件/目录/记忆的互斥范围）以及 **钩子** 层（`.agentmemory/hooks/` — 生命周期脚本），以及 **共享技能规范**（`.agentmemory/skills/memory-skill.md`）。

- **Windows 优先**，仅本地运行。指向任意项目即可。
- **Markdown 作为事实来源** — 每条记忆是一个带 YAML frontmatter 的 `.md` 文件。
- **并发安全** — 同名写入获得不同 ID；写入是原子的（临时文件 + fsync + rename）；跨进程锁防止丢失更新；进程死亡后 stale lock 会被夺取。
- **CJK 友好** — 标题、搜索和 slug 都能正确处理中文、日文、韩文等非拉丁文本。
- **Agent 友好** — 一个 `install` 命令把你的 AI 工具接到服务器；一个 `serve` 命令通过 MCP stdio 暴露它。

> **两种语言保持同步。** [English →](README.md) · 修改一份语言的 README 必须同步镜像到另一份；测试套件会在出现漂移时失败。

## 安装

### 从 npm registry 安装

```bash
npm install -g agentmemory-share
```

也可以不安装直接运行一次：

```bash
npx -y agentmemory-share <command>
```

### 从源码安装（适用于 Agent 工具）

```bash
git clone https://github.com/lisonghua/AgentMemoryShare.git
cd AgentMemoryShare
npm install
npm run build
```

可以直接使用本地构建运行：

```bash
node dist/index.js <command>     # 例如 node dist/index.js skills show
```

或者把它暴露为全局命令：

```bash
npm link                          # 将 agentmemory 暴露到 PATH
```

如果要交给 Agent 工具（Codex、Claude Code、Cursor 或 Copilot）执行安装，
可直接复制下面这段指令给它：

> 克隆 https://github.com/lisonghua/AgentMemoryShare.git，cd AgentMemoryShare，
> 然后执行 `npm install` 和 `npm run build`，最后用 `node dist/index.js skills show` 验证。

需要 Node.js >= 18 和 git。

## 配置

在想要共享记忆的项目中运行：

```bash
agentmemory install
```

这会配置所有受支持的客户端（Claude Code、Cursor、Copilot、Codex）来拉起服务器，先把每个配置备份到 `<file>.bak`，并输出所做的事情。使用 `--print` 可以在不写入任何内容的情况下预览变更。详见 `agentmemory install --help`。

记忆保存在 `<project>/.memory/`（用 `--root <dir>` 或 `MEMORY_MCP_ROOT` 可覆盖）。

### 生命周期钩子（可选）

```bash
agentmemory install-hooks        # 写入 .agentmemory/hooks/* + 接回 Codex/Claude Code
```

这会创建 `session-start` / `pre-compact` / `session-end` 的 sh/ps1 脚本，并接入 `.claude/settings.json`（Claude Code）和 `~/.codex/hooks.json`（Codex；设置了 `CODEX_HOME` 时遵循该目录）。脚本是 best-effort：它们记录到 `.agentmemory/hooks/state-log.jsonl`，在会话结束或上下文压缩前保存交接快照。已有的客户端钩子和配置会被保留；只替换我们安装的钩子。幂等重跑不改动任何文件。

## 任务 / 交接 / 锁

```bash
agentmemory task create "标题" [-d 描述] [-f a.ts,b.py]   # -f 是逗号分隔的文件列表
agentmemory task claim <id> -a codex        # 认领（stale >5分钟可被他人重领）
agentmemory task update <id> --status in-progress --progress 0.5
agentmemory task complete <id> --summary "完成"
agentmemory task list [--status in-progress] [--owner codex] [--json]
agentmemory task next                      # 最旧的可处理任务

agentmemory handoff create --agent codex --state "正在处理 X"
agentmemory handoff read                   # 人可读的 Markdown 契约
agentmemory handoff update --status paused
agentmemory handoff history -n 10

agentmemory lock acquire <目标> -s file -a codex --reason "编辑中"
agentmemory lock heartbeat <id> -a codex
agentmemory lock check <目标> -s file
agentmemory lock release <id> -a codex
agentmemory lock sweep                     # 删除 stale 锁（ttl 过期）
```

锁在 TTL 后过期（默认 300000ms）；`lock release` 和 `lock heartbeat` 都会验证 owner，因此一个 Agent 永远无法删除另一个 Agent 的锁。锁是互斥的：目标已有活动锁时获取会返回冲突错误（过期锁不再阻止获取）。

## Skills

共享技能规范（`.agentmemory/skills/memory-skill.md`）记录了系统的工作方式，供任何冷读该文件的 Agent 使用。用它可以让一个 Agent 拿到系统全局上下文，或审查系统行为。

```bash
agentmemory skills show                          # 打印规范
agentmemory skills spec [--force]                # 写入/覆盖规范
agentmemory skills check --title "T" --content "..." --tags a,b   # 质量门
```

质量门也对应 `skill_check` MCP 工具（空标题/内容被拒绝；内容薄、缺标签仅为警告）。

## CLI

```bash
agentmemory init                     # 在当前项目创建 .memory/
agentmemory add "<标题>" --content "..." [--tags a,b] [--links id1,id2] [--dir subfolder]
agentmemory add "<标题>" -f body.md   # 从文件读取正文
cat body.md | agentmemory add "<标题>"   # 从 stdin 读取正文
agentmemory list [--tag t] [-n 20] [--json]
agentmemory search <query...> [--tag a,b] [-n 10] [--json]
agentmemory get <id> [--json]
agentmemory update <id> [--title t] [--content ...] [--tags a,b] [--links id1,id2]
agentmemory delete <id>
agentmemory tags [--json]
agentmemory normalize [--write]      # 回填 frontmatter（默认 dry-run）
agentmemory path                     # 打印解析后的存储目录
agentmemory reindex                  # 已废弃 no-op（P1 移除索引）
agentmemory hook <event>             # 运行生命周期钩子（供 hook 脚本调用）
agentmemory install-hooks            # 安装生命周期钩子脚本 + 接回客户端配置
agentmemory skills <show|check|spec> # 共享技能规范 + 质量门
```

全局标志：`--root <dir>` 将存储指向指定的项目或 `.memory` 目录。

## MCP 工具集

| 工具 | 用途 |
| --- | --- |
| `memory_create` | 创建记忆（标题必填，内容必填）。 |
| `memory_search` | 全文搜索，支持 CJK 2-gram 与标签过滤。空查询 = 按标签浏览，最新在前。 |
| `memory_get` | 完整读取单条记忆（**未找到 → 错误结果**）。 |
| `memory_update` | 编辑字段；保留路径和 ID；拒绝空标题。 |
| `memory_delete` | 按 ID 删除（**未找到 → 错误结果**）。 |
| `memory_list` | 浏览列表，最新在前。 |
| `memory_tags` | 标签使用计数。 |
| `memory_normalize` | 回填规范 frontmatter；**默认 dry-run**。 |
| `memory_reindex` | 已废弃 no-op，仅为兼容保留。 |
| `task_create` / `task_claim` / `task_update` / `task_complete` / `task_fail` / `task_cancel` / `task_list` / `task_next` | 任务生命周期（状态机、认领归属、进度、历史）。 |
| `handoff_create` / `handoff_read` / `handoff_update` / `handoff_history` | 人可读的 Markdown 交接契约。 |
| `lock_acquire` / `lock_heartbeat` / `lock_release` / `lock_conflict_check` / `lock_sweep` | 文件/目录/记忆的互斥锁（owner 验证、基于 TTL）。 |
| `skill_check` | 起草质量门（标题/内容/标签）。 |
| `skill_spec` | 返回共享技能规范（`init: true` 幂等创建）。 |

标准 JSON-RPC 2.0 over stdio。schema 中不存在的参数会被拒绝（`additionalProperties: false`），
未知 ID 返回 `isError` 结果而不是崩溃。

## 安全模型

- **原子写** — 临时文件 + fsync + 原子 rename。模拟崩溃不会留下半写入的记忆；原始文件始终保留。
- **跨进程锁** — `.memory/.store.lock`，基于 pid 存活判断的 stale-stealing 与有界 busy-wait；两个 Agent 并发创建同名文件时不会丢失任何一份文件。
- **不静默丢数据** — frontmatter 解析错误会在 `lastErrors` 中报告并由 CLI 呈现，不被吞掉；手写的额外 frontmatter 字段在 update 和重新序列化时被保留。
- **配置备份** — `install` 在写入前备份每个客户端配置到 `<file>.bak`。

## 可靠性说明

- 不做 Web 管理后台（有意排除）。
- 没有 JSON 索引 — 每次读取都直接扫描 `.md` 文件。
- 不是云服务 — 一切都留在本机。

## 许可证

MIT。© lisonghua。详见 `LICENSE`。
