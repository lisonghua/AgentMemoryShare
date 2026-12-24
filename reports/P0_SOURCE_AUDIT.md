# P0 源码审计报告 · 项目结构审计（任务 1）

**审计对象：** <https://github.com/nova-land/coding-agent-memory-mcp>
**审计快照：** 提交 `7f7c4c9`（2026-11-22，最新一次提交：`perf(server)!: speak MCP stdio directly instead of through the SDK`）
**审计方式：** 克隆到临时目录后逐行阅读全部源码（`src/*.ts`、`src/test/*.ts`、`scripts/*`），并实际运行了 `npm install && npm test && npm run build`（20/20 测试通过）与多个针对性行为验证（见 `P0_BUG_LIST.md`）。
**源码路径说明：** 以下文件路径均相对被审计的原项目克隆目录。

> 注意：本报告只做结构与调用关系审计，不含功能缺陷结论（详见 `P0_MODULE_ANALYSIS.md`、`P0_BUG_LIST.md`）。

---

## 1. 项目概览

| 项 | 内容 |
|---|---|
| 项目名 / 版本 | `coding-agent-memory-mcp` v2.0.0 |
| 定位 | 本地优先、Markdown 驱动的**项目级记忆**工具：一个 MCP Server + 一个 CLI，供 Claude Code / GitHub Copilot / Cursor / Codex 共享同一份记忆 |
| 模块系统 | `"type": "module"`（ESM），TypeScript 编译到 `dist/` |
| CLI 入口 | `dist/index.js`（`bin`：`memory-mcp` 与 `pmem` 两条别名） |
| MCP Server 入口 | `dist/index.js serve` → `src/server.ts` `serveStdio()` |
| 对外 API | `dist/lib.js`（`main`）+ `dist/lib.d.ts`，经 `exports` 暴露 |
| License | MIT（版权：chrisleebizz，2026） |
| 运行时要求 | Node.js >= 18（`engines.node`） |
| 测试 | `node:test`（`npm test` = `tsc -p tsconfig.test.json && node --test dist/test/*.test.js`），共约 20 个用例 |

README（仓库根目录）声称的能力与实际代码一致度可信度：高。README 中的「id 即路径」「没有 `id` 字段、没有随机后缀」与代码实现互相印证（见下）。

## 2. 根目录 / 配置文件清单

| 文件 | 作用 |
|---|---|
| `package.json` | 元数据、依赖、`bin`、scripts（`build` = `tsc -p tsconfig.json && node scripts/postbuild.mjs`；`test` = `tsc -p tsconfig.test.json && node --test dist/test/*.test.js`） |
| `tsconfig.json` | 严格模式：`strict`、`noUnusedLocals`、`noUnusedParameters`、`noImplicitOverride`、`noFallthroughCasesInSwitch`；target ES2022 / module NodeNext / outDir `dist` / rootDir `src` / declaration=true；`include: ["src/**/*.ts"]`，`exclude` 掉 `src/test`（生产构建不打包测试） |
| `tsconfig.test.json` | 继承 tsconfig，`declaration=false`，`noUnusedLocals=false`，`include` 全部 `src/**/*.ts`（含测试） |
| `.gitignore` | 忽略 `node_modules/`、`dist/`、日志、本地 `/tmp-*`、`/sandbox/` |
| `.npmignore` | 发布包排除 `src/`、`scripts/`、`test/`、配置文件等，只留 `dist` + README + LICENSE |
| `LICENSE` | MIT |
| `README.md` | 使用说明、存储布局、MCP tools 表、安装与配置方式 |
| `package-lock.json` | lockfileVersion 3，锁定 commander 12.1.0 / gray-matter 4.0.3 / js-yaml 3.14.2 / typescript 5.9.3 / @types/node 22.19.19 等 |

**需要注意的仓库卫生问题：** 仓库里提交了 `.claude/settings.local.json`（含开发者本地绝对路径 `/Users/mamaita/...`）——这是本地个人配置不应入库的（见 `P0_BUG_LIST.md` BUG-013）。

## 3. 目录树（均相对项目根）

```text
coding-agent-memory-mcp/
├── .claude/settings.local.json   # 个人本地 Claude 配置（不宜入库）
├── .vscode/settings.json          # {"files.autoSave":"afterDelay"}
├── .gitignore / .npmignore
├── LICENSE / README.md
├── package.json / package-lock.json
├── tsconfig.json / tsconfig.test.json
├── scripts/
│   ├── postbuild.mjs              # 给 dist/index.js 加 shebang + chmod 755
│   └── publish.sh                 # npm publish 流程（build → test → pack）
├── src/
│   ├── types.ts                   # 领域类型：Memory/IndexEntry/IndexFile/SearchResult/Input 类型
│   ├── util.ts                    # id 生成、路径↔id 互转、标题派生、slugify、tag 归一化、store dir 解析、tokenize
│   ├── markdown.ts                # serializeMemory / parseMemory / parseMemoryWithMeta / yaml 手写标量编码
│   ├── store.ts                   # MemoryStore：读写、搜索、索引（句柄 JSON 索引 + normalize + reindex）
│   ├── search.ts                  # 搜索排序与打分（tokenize 匹配、whole-token 计数）
│   ├── config.ts                  # MCP 客户端（claude/cursor/copilot/codex）安装与配置文件写入
│   ├── server.ts                  # MCP stdio Server：initialize/ping/tools/list/tools/call，9 个工具
│   ├── index.ts                   # CLI 入口（commander）：serve/init/add/list/search/get/update/delete/tags/reindex/normalize/path/install
│   ├── lib.ts                     # 公共 API 导出（MemoryStore、createServer、搜索/解析、install 相关）
│   ├── pkg.ts                     # 从 package.json 读取包名/版本（写入 MCP serverInfo 与 install 的默认 npx 命令）
│   └── test/
│       ├── store.test.ts          # 14 个 store 用例
│       └── server.test.ts         # 6 个 server/协议用例（约 20 个用例总计）
└── dist/                          # 编译产物（不入库）
```

源码总量：约 2,240 行（含两份测试文件），功能代码约 1,900 行。

## 4. 模块结构与调用关系

### 4.1 数据流（自底向上）

```text
                                   src/index.ts (CLI, commander)
                                   ├── import { MemoryStore } from './store.js'
                                   ├── import { serveStdio } from './server.js'
                                   ├── import { resolveStoreDir } from './util.js'
                                   ├── import { pkgInfo } from './pkg.js'
                                   └── import { ... } from './config.js'
                                        │                    │
             ┌───────────────────────────┘                    │
             ▼                                                ▼
        src/store.ts                              src/server.ts (MCP over stdio)
        │  MemoryStore                             │  createServer(store) / serveStdio()
        │  .init/.readAll/.create/.update          │  ├─ buildTools(store) — 9 个 ToolDef
        │             /.delete/.list/.search       │  ├─ validateArgs(...) — JSON Schema 子集校验
        │             /.tags/.readIndex            │  ├─ createServer.handle(JSON-RPC)
        │             /.reindex/.touchIndex        │  │     ├─ initialize / ping / tools/list
        │             /.normalize                  │  │     └─ tools/call → tool.handler
        │  .readIndex/.reindex/.normalize          │  └─ serveStdio(store) — newline-delimited JSON-RPC
        ▼                                           ▼
   src/markdown.ts                        src/search.ts
   .serializeMemory                       .searchMemories / .toEntry / .makeExcerpt
   .parseMemory / .parseMemoryWithMeta
   ▼ (gray-matter 4.0.3, 手写 YAML 标量编码)

   src/util.ts                             src/config.ts                     src/pkg.ts
   .fileToId / .slugify / .normalizeTags   .installClients / .installCodex     .pkgInfo()
   .deriveTitle / .tokenize                 .configPathFor / .defaultInvocation
   .resolveStoreDir / .generateId(死代码)    （claude/cursor/copilot → JSON; codex → TOML 正则替换）

   src/types.ts — 全部领域类型（Memory/IndexEntry/IndexFile/SearchResult/Input 类型）
```

### 4.2 关键调用关系（逐条）

| 调用方 | 被调用 | 触发点 |
|---|---|---|
| `src/index.ts` CLI | `MemoryStore.init/create/update/delete/list/search/get/tags/reindex/normalize` | 各子命令 action |
| `src/index.ts serve` | `serveStdio()` → `createServer().handleLine()` | `serve` 子命令 action |
| `src/server.ts` | `validateArgs()` + `tool.handler()` | 每次 `tools/call` |
| `server.ts` tool handlers | `MemoryStore` 对应方法 | 工具 1..9 |
| `src/store.ts` | `parseMemory/parseMemoryWithMeta/serializeMemory`（src/markdown.ts） | readAll / normalize |
| `src/store.ts` | `searchMemories` + `toEntry`（src/search.ts） | search / list / tags / reindex / init |
| `src/store.ts` | `fileToId / normalizeTags / slugify`（src/util.ts） | create / list / normalize |
| `src/store.ts` | `generateId`（src/util.ts） | **仅测试代码调用；生产代码无调用点（死代码）** |
| `src/server.ts` | `pkgInfo()`（src/pkg.ts） | serverInfo 与工具描述 |
| `src/index.ts install` | `config.ts` `installClients / configPathFor / defaultInvocation / CLIENT_LABELS` | `install` 子命令 action |
| `src/index.ts` | `resolveStoreDir()` + `pkgInfo()` | 根目录解析 |

### 4.3 数据存储（事实来源）

- `.memory/memories/**`（递归，带子目录）——Markdown + YAML frontmatter 文件 → **事实来源**。
- `.memory/index.json` —— 派生缓存（README 称其为「rebuildable cache」；代码中**除 `reindex`/`touchIndex` 写入、`CLI reindex`/`memory_reindex` 输出外，没有任何读路径使用它**，详见 `P0_MODULE_ANALYSIS.md` §6）。

### 4.4 存储位置解析优先级（`src/util.ts resolveStoreDir`，line 103-134）

1. CLI `-r/--root` 显式路径
2. 环境变量 `MEMORY_MCP_ROOT`
3. 从 cwd 向上查找最近的 `.memory/`
4. `<cwd>/.memory`（首次写入时创建）

### 4.5 入口点总结

| 类型 | 文件 | 关键导出 |
|---|---|---|
| CLI | `src/index.ts` | 13 个 commander 子命令（`serve/init/add/list/search/get/update/delete(rm)/tags/reindex/normalize/path/install`） |
| MCP Server | `src/server.ts` | `createServer(store)` → `{ tools, handle, handleLine }`；`serveStdio(store)` |
| Programmatic API | `src/lib.ts` | MemoryStore、createServer、serveStdio、search/makeExcerpt、parse/serialize、util 工具函数、install 相关 |
| 测试 | `src/test/store.test.ts`、`src/test/server.test.ts` | 用 node:test 断言，构造临时目录做隔离 `init()` |

## 5. 模块信息表

| 模块 | 文件 | 行数 | 职责 | 外部依赖 |
|---|---|---|---|---|
| types | src/types.ts | 80 | 领域类型 | 无 |
| util | src/util.ts | 138 | id/路径/标题/slugify/tag/解析 store dir/tokenize | node:fs、node:path、node:crypto |
| markdown | src/markdown.ts | 106 | serialize/parse memory、手写 YAML 标量 | gray-matter（本地用法） |
| store | src/store.ts | 316 | 读写/搜索/索引/normalize | node:fs、node:path、markdown、search、util、types |
| search | src/search.ts | 126 | 搜索打分/排序/excerpt | types、util |
| server | src/server.ts | 447 | MCP JSON-RPC + 工具定义 + validateArgs | types、pkg、store(types 仅 import type) |
| config | src/config.ts | 169 | 四种 MCP 客户端配置写入 | node:fs、node:path、node:os、pkg |
| index | src/index.ts | 345 | CLI（commander） | commander、store、server、util、pkg、config |
| pkg | src/pkg.ts | 32 | package.json 读取 | node:fs、node:url |
| lib | src/lib.ts | 23 | 聚合导出 | 无 |

## 6. 与 README 主张的一致性核对（结构维度）

| README 主张 | 代码依据 | 结论 |
|---|---|---|
| Markdown 是事实来源 | `readAll()` 读取所有 `.md`；`search/list/tags/get` 均基于 `readAll()` 而非索引 | 一致 |
| id 即路径，无随机后缀、无 id 字段 | `fileToId()`（util.ts:30-34）+ serializeMemory（markdown.ts:23-25）+ `create()` 用 `allocatePath` + `allocatePath`（store.ts:128-145） | 一致 |
| index.json 可重建 | `reindex()`/`readIndex()` 实存在代码中 | 一致，但**任何读路径都不消费它**（详见模块分析 §6） |
| install 可配置四种客户端 | `config.ts` `ALL_CLIENTS = ['claude','cursor','copilot','codex']` | 一致 |
| CLI 子命令列表 | `src/index.ts` 中 13 个子命令（README 签同） | 略偏差：README 未声明 `memory_normalize` MCP 工具但列出 CLI `normalize`；CLI 列表实际与 README 完全对应 |

## 7. 结构级结论

1. **模块划分清晰、边界职责单一**：`types/util/markdown/search/store/server/config/index/lib/pkg` 分层自上而下：领域类型 → 工具 → 存储/读写 → 搜索 → MCP/CLI 编排。这是值得保留的优点。
2. **入口与存储严格分离**：CLI 与 MCP Server 共用同一个 `MemoryStore`，且都从 `resolveStoreDir()` 解析同一个位置——这是多 Agent 共享记忆的基础前提，值得保留。
3. **`index.json` 设计与实现不一致**：README 将其称为「derived cache」，代码中它**谁也不读**，徒增写时竞争（详见 P0_BUG_LIST BUG-005）。建议重写为真正被读取的索引或直接去除。
4. **`generateId()` 已是死代码**：README 和 types.ts 注释曾引用 ULID 风格 ID，但 `fileToId()` 取代了它；生产代码无引用。可删除。

*审计快照信息：基于提交 `7f7c4c9`、npm 锁定依赖快照后的规划分析，未执行 P1 开发。*
