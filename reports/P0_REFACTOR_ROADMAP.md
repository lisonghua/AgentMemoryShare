# P0 重构路线图（任务 7）

**目标**：从原项目 `coding-agent-memory-mcp` 过渡到独立产品「AgentMemoryShare」。
**阶段**：P1 基础核心重构 → P2 双 Agent 协作 → P3 Hooks/Skills 自动化集成 → P4 本地 Web 管理后台 → P5 飞书扩展。
**约束**：Windows 10/11 优先、完全本地、Markdown 事实来源、MCP 统一接口、Task/Handoff/Lock 独立、核心功能不依赖 Web 后台、P4/P5 仅后续阶段。
**每个阶段展开**：开发目标 / 涉及文件 / 新增模块 / 修改模块 / 技术方案 / 测试方案 / 验收标准 / 预计工作量。

---

## P1：基础核心重构

**开发目标**：在不引入新依赖的前提下，把原项目改成**Windows 优先、原子写、并发安全、CJK 友好、frontmatter 完整保留**的核心库。

**涉及文件**：
- `src/store.ts` / `src/markdown.ts` / `src/util.ts` / `src/search.ts` / `src/types.ts`
- `src/server.ts` / `src/index.ts` / `src/config.ts` / `src/pkg.ts` / `src/lib.ts`
- `package.json` / `package-lock.json`（依赖变更）
- `.claude/settings.local.json`（删除）/ `.gitignore`

**新增模块**：
- `src/file-utils.ts`（NEW）：原子写（tmp+rename）、symlink-safe collect、Windows reserved-file 校验、文件锁（进程级/跨进程）。
- `src/normalize-tags.ts`（NEW 或留在 util.ts）：CJK-aware tokenize、slugify（pinyin-free 哈希方案）。
- `src/frontmatter-extra.ts`（NEW 或扩展 markdown.ts）：parse 保留未知字段、serialize 写回。

**修改模块**：
- `store.ts`：所有写路径都走原子写（create/update/delete/index 相关）；加文件锁防并发；去除 `index.json`（或确保它真实被读）。
- `markdown.ts`：yamlScalar 默认引号；parse 保留 extra frontmatter 字段。
- `util.ts`：`tokenize` 加 CJK；`slugify` 加 CJK + 哈希；`generateId()`/`pathExists()` 删除；`fileToId`/`normalizeTags`/`deriveTitle`/`resolveStoreDir` 保留。
- `search.ts`：tokenize/打分 CJK；whole-token 边界让 CJK 用 `isCJK` 边界而不是 `[a-z0-9]`。
- `server.ts`：错误返回 isError、stderr 完整日志、加 oversized-content 拒绝规则。
- `index.ts`：错误处理统一；install 加 `.bak` 备份 + codex 安全写入；`--json` 输出 schema 统一；serve 异常日志更清晰。
- `config.ts`：codex 备份 + 校验后写；写入前备份 claude/cursor/copilot 配置。

**技术方案**：
- 原子写：`writeFileSync(tmpPath, content) + renameSync(tmpPath, finalPath)`。Windows 上 rename 在同源下为原子的。
- 进程间锁：`.agentmemory/locks/.global-memory-store.lock.json` 原子创建 + `wx` flag — 简单锁。
- CJK slug：英文用 slugify 不变；CJK 部分用 `c` + 8 位 hex 哈希后缀（如 `arch-c3f2a1b4`）；或使用 pinyin（已验证社区方案 `pinyin` npm 包）。
- Frontmatter 保留：`parseMemoryWithMeta` 返回 `{ memory, extra, derived }`；`serializeMemory` 把 extra 字段写回。
- 索引移除：删除 `readIndex`/`touchIndex`/`reindex` 的生产代码（保留 CLI `reindex` 为空操作 + 输出 deprecation 提示，或直接删掉 CLI 命令）。

**测试方案**：
- 新增 `src/test/store.test.ts` 新用例：原子写 crash 恢复、CJK slug/title、并发创建无冲突、update 保留 extra frontmatter、Windows 保留文件名防护。
- 新增 `src/test/concurrent.test.ts`：跨进程 barrier 测试（模拟 BUG-004）。
- 现有测试保留全部通过（顺便修掉不满足新规格的测试断言）。

**验收标准**：
- 全部单元测试通过；无 `npm audit` 报警（升级 gray-matter 相关依赖）。
- 并发写无丢失（双进程 create 测试通过）。
- CJK 标题可区分、可搜索、可列出。
- update 不丢失额外 frontmatter 字段。
- Windows reserved filename 不会触发错误。

**预计工作量**：约 5-7 人天（含测试与验证）。

---

## P2：双 Agent 协作

**开发目标**：落地 Task / Handoff / Lock 三个新子系统，并通过 MCP 与 CLI 暴露。

**涉及文件**：
- `src/tasks/*`（NEW）
- `src/handoffs/*`（NEW）
- `src/locks/*`（NEW）
- `src/store.ts`（修改）
- `src/server.ts`（新工具）
- `src/index.ts`（新 CLI 子命令）
- `src/lib.ts`（对外导出）

**新增模块**：
- `src/tasks/manager.ts`：Task Manager（create/claim/update/complete/fail/cancel/list/next）。
- `src/handoffs/manager.ts`：Handoff Manager（create/update/read/acquire/history）。
- `src/locks/manager.ts`：Lock Manager（acquire/heartbeat/release/sweep/conflictCheck）。
- `src/agentmemory/paths.ts`：`.agentmemory/` 根目录解析与路径工具。

**修改模块**：
- `src/store.ts`：服务 Memory Store 给 Tasks/Handoffs/Locks。
- `src/server.ts`：新增 task/handoff/lock 子系统工具（合计 15 个 tool）。
- `src/index.ts`：新增 `task`、`handoff`、`lock` CLI 子命令。
- `src/lib.ts`：导出 Tasks/Handoffs/LocksManager。
- `.gitignore`：加 `.agentmemory/locks/` 与 `.agentmemory/tasks/`（可选 git 跟踪策略：锁放忽略，任务状态可选 git）。

**技术方案**：
- JSON + 原子写（tmp+rename）+ `wx` flag 锁原子创建。
- Handoff 用 Markdown 模板（frontmatter 含 agent/status/timestamp）。
- Lock 用 JSON + timestamp heartbeat + ttl + sweep 清理 stale。
- 并发写不依赖跨进程锁，只用单文件原子写（`wx` + renameSync）。

**测试方案**：
- 单元测试覆盖：Task 全状态机、Handoff 创建与读取、Lock 原子创建与心跳续期。
- 集成测试：双 Agent 模拟的双写 / 冲突场景。
- 原子写 crash 恢复测试。

**验收标准**：
- Codex/Claude Code 通过 MCP 各自作为 agent 进行完整的 task/handoff/lock 流程。
- 所有状态迁移正确（pending → in-progress → completed 等）。
- 双进程同 lock 场景不会错误删除他 agent 的锁。
- stale 锁可被 sweep 清理。

**预计工作量**：约 8-10 人天（含集成测试）。

---

## P3：Hooks、Skills 自动化集成

**开发目标**：Codex 与 Claude Code 的 lifecycle hook 自动加载/保存。

**涉及文件**：
- `src/hooks/*`（NEW）
- `src/skills/*`（NEW）
- `src/agentmemory/paths.ts`（修改）
- `.agentmemory/hooks/*`（NEW：脚本）
- `.agentmemory/skills/*`（NEW：规范文件）

**新增模块**：
- `src/hooks/manager.ts`：Hook Manager（loadOnStart/saveHandoffOnEnd/saveOnPreCompact/stateLog）。
- `src/skills/checker.ts`：SkillQualityChecker（content 长度 / title / tags 检查）。
- `src/skills/paths.ts`：技能文件路径的解析与加载。

**修改模块**：
- `src/store.ts`：memory 工具 handler 中调用 SkillQualityChecker。
- `src/server.ts`：加 `skill_check` 工具。
- `src/config.ts`：install 钩子脚本，并写到 codex/claude 的 hook 配置。
- `src/index.ts`：`agentmemory install-hooks`（或扩展现有 install 命令）。

**技术方案**：
- Hook 脚本 → shell 脚本（.sh / .ps1）由 hook 客户端调用。
- `.agentmemory/hooks/state-log.jsonl`：追加式事件日志。
- Hook Manager 注入当前交接状态。
- Shared Memory Skill 规范 → 写入 `.agentmemory/skills/memory-skill.md`。

**测试方案**：
- 单元测试：Hook Manager 的 load/save 行为。
- 集成测试：hook 脚本在临时 project 中的运行。
- 质量检查：短内容 / 空标题拒绝。

**验收标准**：
- Codex/Claude Code 启动时自动加载当前记忆与交接（通过 hook 脚本）。
- pre-compact 前保存交接（通过 hook 脚本）。
- 空内容/空标题被拒绝（通过 MCP tool 与CLI）。

**预计工作量**：约 5-7 人天。

---

## P4：本地 Web 管理后台

**开发目标**：本地 Web 管理后台，展示 .memory/、.agentmemory/ 的状态。

**涉及文件**：`src/web/`（NEW）

**新增模块**：
- `src/web/server.ts`：HTTP 服务器（node:http 原生，不引入 Express 等）。
- `src/web/routes.ts`：路由（assets 渲染）。
- `src/web/templates/*.html`：模板。
- `src/web/cli.ts`：`pmem web` 新 CLI 子命令。

**修改模块**：
- `src/index.ts`：`web` 子命令。

**技术方案**：
- 仅 Node 原生 `http` + 静态模板渲染（无前端框架）。
- 只读视图 + 简单 POST 动作（基于 .memory/.agentmemory/ 的文件）。
- 不引入数据库、不引入前端 build toolchain。
- 绑定 `127.0.0.1:8765`（默认），可选 `--port`。

**测试方案**：
- 路由测试：GET `/`、`/tasks`、`/handoffs`、`/memories`。
- HTML 输出一致性测试。

**验收标准**：
- `pmem web` 在 Windows 本地运行，能展示内存、任务、交接、锁状态。
- 不修改 .memory/ 或 .agentmemory/ 文件内容。

**预计工作量**：约 10-12 人天。

---

## P5：飞书扩展

**开发目标**：将 .agentmemory/ 的状态与 memory 内容推送/同步到飞书。

**涉及文件**：
- `src/feishu/*`（NEW）
- `src/config.ts`（修改：新增飞书 client 配置）

**新增模块**：
- `src/feishu/push.ts`：通过飞书 webhook 推送。
- `src/feishu/sync.ts`：定期同步状态到飞书。
- `src/feishu/config.ts`：飞书 app 配置。

**修改模块**：`src/index.ts`（`feishu` 子命令），`src/config.ts`（install 可选飞书）。

**技术方案**：
- 飞书 webhook / API 推送（通过 `fetch` 或 `node:https`） — 无第三方 SDK。
- 手动启用后推送。

**测试方案**：飞书 API mock；推送内容验证。

**验收标准**：
- `pmem feishu push --task <id>` 能在飞书群发送消息。
- 不破坏原本状态机。

**预计工作量**：约 6-8 人天。

---

## 五阶段总览

| 阶段 | 核心交付 | 关键文件 | 里程碑 |
|---|---|---|---|
| P1 | 原子写、CJK、并发安全、依赖升级、死代码删除 | 6-10 文件修改 | 通过 30+ 单元测试 |
| P2 | Task / Handoff / Lock 子系统（+MCP +CLI） | 新增 4 模块 + 修改 5 文件 | 双 Agent 流程跑通 |
| P3 | Hooks / Skills 自动化集成 | 新增 3 模块 + 2 规范文件 | 启动/压缩/结束自动工作 |
| P4 | 本地 Web 管理后台 | 新增 4 文件 | Windows 本地运行 |
| P5 | 飞书扩展 | 新增 3 模块 | 飞书推送与同步 |

**P1 验收清单已在 P1 阶段内标明；P2-P5 在 P1 验收后逐项开发。**

---

## P1 开发任务清单（可直接执行）

> P1 是 P2/P3 的基础。建议按下面顺序执行，每项完成后 commit。

- [ ] **P1-01 依赖升级与 gray-matter 移除**
  - 删除 gray-matter 依赖；改为自写 Frontmatter 解析器（参考 `src/markdown.ts` 现有方向）+ js-yaml@4 作为兜底（或完全自写，不用 js-yaml）。
  - 验证所有现有 `npm test` 的测试通过。
- [ ] **P1-02 util.ts 重写**
  - `slugify()`：CJK-aware + 非 CJK slug 相同 + 哈希后缀处理冲突。
  - `tokenize()`：加 CJK n-gram + 英文整词。
  - `generateId()`：**删除**（死代码，连带删除 lib.ts 中的导出）。
  - `pathExists()`：**删除**（死代码）。
  - `fileToId()` / `normalizeTags()` / `deriveTitle()`：保留，CJK 处理（deriveTitle 对中文 H1 保持不变）。
  - `resolveStoreDir()`：保留。
- [ ] **P1-03 markdown.ts 重写**
  - yamlScalar：默认加引号；白名单允许 unquoted。
  - serializeMemory：把 extra 字段写回。
  - parseMemoryWithMeta → `{ memory, extra, derived }` 返回签名。
  - toIso 保持容错。
- [ ] **P1-04 store.ts 重写**
  - 原子写：所有写路径 tmp+rename。
  - 进程间写锁：hash 锁文件路径（如 `.agentmemory/locks/.global-store.lock.json`）。
  - create/update/delete：用原子写。
  - allocatePath：用 `wx` flag 原子创建防竞争（或用 tmp+rename + existsSync 重试）。
  - update：空白 title 拒绝 + extra 保留 + 空 tags 处理。
  - readAll：缓存加 hash 校验 + 保留 extra。
  - delete：清理空目录（若存在则删除）。
- [ ] **P1-05 search.ts 重写**
  - tokenize：CJK-aware。
  - searchMemories：加 CJK 标题/body 命中打分。
- [ ] **P1-06 config.ts 重写**
  - claude/cursor/copilot 配置写前备份 `.bak` → 写入 → 验证 JSON 解析。
  - codex TOML 备份 + 解析后写 + 验证 TOML。
- [ ] **P1-07 server.ts 修复**
  - memory_get/memory_update/memory_delete：未找到时 isError: true。
  - handler 错误：保留 stack 在 stderr，响应返回简短 message。
  - content 长度与 title 长度上限。
  - stderr 调试日志（stdout 保持纯协议）。
- [ ] **P1-08 index.ts 修复**
  - 错误输出统一 `console.error("[pmem]", msg)` 格式。
  - `serve` 启动时不重建 index.json；stderr 异常信息更完整。
  - `--json` 字段统一（list/search/get/tags 输出格式一致）。
- [ ] **P1-09 index.json 移除**
  - 删除 `readIndex`/`touchIndex`/`reindex`/`buildIndex`/`writeIndex`（或使它变成真正的读路径）。
  - CLI `reindex` 命令改为输出 deprecate 信息，或直接删除。
- [ ] **P1-10 CLI 输出格式统一**
  - `--json` 字段含 `{ok, data}` 简化 schema。
- [ ] **P1-11 缺陷修复收尾**
  - Windows reserved filename 校验。
  - .claude/settings.local.json 完全移除。
  - tsconfig 排除非测试文件。
- [ ] **P1-12 测试覆盖**
  - 新增并发创建集成测试。
  - 新增 CJK slug/search 集成测试。
  - 新增 frontmatter 保留集成测试。
  - 新增 MCP 错误语义测试。
  - 既有 20+ 测试全部通过。

---

*以上 P1 任务清单可直接作为 P1 PR 时的工单。*
