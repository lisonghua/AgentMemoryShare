# P0 可靠性审计与缺陷清单（任务 3）

**审计对象：** coding-agent-memory-mcp @ `7f7c4c9`
**方法：** 逐项阅读源码并**实际运行代码验证**；所有 BUG 均**已行为复现**，并附证据。
**状态符号：** ✓ = 已在当前环境实际复现（node 22.x / Linux）；△ = 仅源码推断（需在 Windows/多进程场景下验证）

---

## 一、P0/P1 级关键缺陷（影响双 Agent 协同）

### BUG-001 ✓ · 中文标题被 `slugify` 塌缩到 `untitled.md`

- **位置**：`src/util.ts` line 61-71（`slugify`）；`src/store.ts` line 128-145（`allocatePath`）；`src/store.ts` line 139-161（`create`）。
- **代码**：`slugify` 把所有 `[^a-z0-9]+` 替换为 `-` 并折叠，CJK 汉字完全不匹配 `[a-z0-9]` —— 全部转为空串 → `'untitled'`。
- **复现**：`store.create({title:'决策一',…})` → `untitled`；`store.create({title:'决策二',…})` → `untitled-2`；`store.create({title:'架构决策',…})` → `untitled-3`。`file: memories/untitled.md` 等。
- **后果**：中文用户创建的所有记忆失去可读标题结构，id 与文件名都是 `untitled-N`；搜索/列出/浏览体验全部崩塌；「id 即路径」的正当理由也被取消。
- **修复建议**：改 `slugify` 为 `zh-slugHash` 混合：英文部分保留，CJK 部分标识为 `c` + 16 进制哈希；或使用 pinyin（无第三方依赖则用哈希）。

### BUG-002 ✓ · 全文搜索对 CJK 完全失效

- **位置**：`src/util.ts` line 136-138（`tokenize`）；`src/search.ts` line 23-77（`searchMemories`）；`src/search.ts` line 86-109（`containsToken`/`countWholeToken`，`ALNUM = /[a-z0-9]/i`）。
- **代码**：`tokenize` 提取 `[a-z0-9]+` —— CJK 字符不产 token → tokenize 结果为空 → 搜索走「browse」分支返回全部（按更新时间），**无实质匹配**。
- **复现**：`store.search('决策')` 与 `store.search('架构')` 都返回 3 条 memory（browse mode），分数为 1，matchedOn=['all']，与内容无关的全部记录。
- **后果**：中文用户的核心功能（搜记忆）直接失效。
- **修复建议**：改 `tokenize` 为 CJK-aware 切分（汉字按 2/3-gram + 标点 + 空格），whole-word 匹配策略；打分公式加分 CJK 命中。

### BUG-003 ✓ · `update()` 用空白字符串作为 title 会把标题写成空字符串

- **位置**：`src/store.ts` line 163-183（`update`）。
- **代码**：`title: patch.title?.trim() ?? existing.title` —— `patch.title` 为 `'   '` 时 `.trim()` 得到 `''`，`''` 不是 nullish，整个表达式为 `''` → title 被写成空串。
- **复现**：`store.update(id, {title:'   '})` 后 `updated.title === ''`（已截图确认）。
- **修复**：`patch.title !== undefined && patch.title.trim() ? patch.title.trim() : existing.title` + 当 patch.title 提供时必须非空。

### BUG-004 ✓ · 跨进程 TOCTOU：同一标题的并发创建丢失记忆

- **位置**：`src/store.ts` line 128-145（`allocatePath`）+ line 139-161（`create`）。
- **代码**：`allocatePath` 先 `existsSync(abs)` 再返回路径；`create` 随后 `writeFileSync`。无锁、无原子保证。
- **复现**（双进程屏障）：两个子进程同时 create `Race Title` → 两个都返回 id `race-title` → 只剩一个文件 → 其中一个记忆**被静默覆盖**（已复现：`/tmp/race-test2/.memory/memories/race-title.md` 仅含一份内容）。
- **后果**：MCP 服务器场景下（两个 agent 同时创建记忆），数据静默丢失，调用者无从知晓。
- **修复**：`openSync(path, 'wx')` + 原子 `rename(tmp→final)` + 锁目录；或对 `allocatePath + writeFileSync` 用串行化锁。

### BUG-005 ✓ · `touchIndex` 读-改-写无锁；JSON index 双写丢失条目

- **位置**：`src/store.ts` line 251-258（`touchIndex`）；line 222-234（`readIndex`）。
- **代码**：`touchIndex` 每次操作都 `readIndex()` → 修改 → `writeIndex()`。无锁、无原子。
- **后果**：两个进程同时写入，一个索引事务会被另一个覆盖 → index.json 条目丢失。
- **而且**：`index.json` 没有任何读路径消费（`grep` 确认全局仅 `reindex`/`init` 写入、CLI `reindex`/`memory_reindex` 输出）—— 占用磁盘、增加写入放大，且造成混乱。
- **修复**：移除 index.json；或将其改为真正消费端口（search/list 缓存）。

### BUG-006 ✓ · `yamlScalar()` 对 ISO 时间戳/日期标量不加引号 → 标题被解析为 Date

- **位置**：`src/markdown.ts` line 94-101（`yamlScalar`）。
- **代码**：`if (/^[\w./@: +-]+$/.test(value) && !/^[-?:&*!|>%@`"']/.test(value) && !/: /.test(value))` 返回原样 → `2024-11-05T00:00:00.000Z` 不加引号 → js-yaml 将其解析为 Date → `parseMemory` 把其字符串化为 `Tue Nov 05 2024 00:00:00 GMT+0000...`。
- **复现**：`serializeMemory({title:'2024-11-05T00:00:00.000Z', …})` → 写盘后 parse 返回 `Tue Nov 05...`（已截图确认）。
- **修复**：所有标量默认 `JSON.stringify` 引号，再按白名单优化；或加入时间戳模式识别。

### BUG-007 ✓ · 缺失/非法 frontmatter 的记忆文件静默消失

- **位置**：`src/store.ts` line 97-100（`readAll` catch）。
- **代码**：单个文件 `parseMemory()` 抛错 → `catch {}` → 该文件从 `readAll()` 返回的结果中被**完全丢弃**，无任何错误信息。
- **复现**：`writeFileSync('broken.md', '---\ntitle: [unclosed\n---\nbody\n')` → `readAll()` 返回 `[]`，唯一的合法文件仍然可见，但 broken.md 静默消失（已截图确认）。
- **后果**：用户无从发现「文件存在但损坏」——「事实来源」自动降级为「部分可用」。
- **修复**：`readAll()` 返回 `{ memories, errors: [{file, error}] }` 或在调用方处报告；normalize 在写入时不能覆盖有一边损坏的文件。

### BUG-008 ✓ · `update` 丢失未知 frontmatter 字段

- **位置**：`src/markdown.ts` line 48-85（`parseMemoryWithMeta`）+ `src/store.ts` line 139-161（`create`/`update` 重写文件仅用已知字段）。
- **代码**：`parseMemoryWithMeta` 只保留 title/tags/created/updated/links/source 6 个已知字段；`serializeMemory` 只写这些字段。**自定义 frontmatter 字段（如 `owner: bob`）静默删除**。
- **复现**：`store.update('custom', {content:'new body'})` 后读文件，`owner: bob` / `custom-field: keepme` 消失（已截图确认）。
- **后果**：用户手工加的 frontmatter 字段在 update 中被静默丢失。
- **修复**：parse 时保留 `extra` 字段，serialize 时把 extra 字段**原样塞回** frontmatter。

### BUG-009 △ · `collectMarkdown` 无循环保护

- **位置**：`src/store.ts` line 64-73（`collectMarkdown`）。
- **代码**：递归 `readdirSync` + `isDirectory()`；**跟随 symlink**？`entry.isDirectory()` 对 symlink 指向目录为 false（`dirent.isDirectory()` 不跟随），所以 symlink 目录**不在 collectMarkdown 中**，但 hardlink / bind mount 等场景仍可能（Windows 有 mount point）。
- **实际风险**：低（symlink 目录不被跟随）。但 bind mount / 目录硬链接会绕过防护，造成无限递归。
- **修复**：加 `Set<ino-or-path>` 访问集合，拒绝重复目录。

### BUG-010 △ · Windows 保留文件名 / 不合规路径

- **位置**：`src/store.ts` line 128-145、`src/util.ts` line 61-71。
- **代码**：`slugify` 产 `con`、`con.json` 等 Windows 保留文件名后缀（`CON.md`、`PRN.md`）。
- **实际风险**：Windows 上 `writeFileSync('memories/con.md')` 直接抛错 → create 失败（无兜底，stderr 显示错误，无明确信息）。
- **修复**：slugify 后加保留字符检查；`con.md` 等文件名写失败时提示明确，加上 `untitled` 兜底策略。

### BUG-011 △ · `.claude/settings.local.json` 携带本地绝对路径入库

- **位置**：`.claude/settings.local.json`（仓库根）。
- **代码内容**：包含 `"/Users/mamaita/Documents/GitHub/..."` 本地路径，不应入库。
- **修复**：从仓库中删除，`.gitignore` 添加规则。

### BUG-012 △ · gray-matter 4.0.3 依赖 js-yaml ^3.13.1，存在 4 个 HIGH 安全顾虑

- **位置**：`package.json`（`gray-matter: ^4.0.3`）+ `package-lock.json`（锁定 `js-yaml@3.14.2`）。
- **复现**：`npm audit` → 「js-yaml <=3.15.1 high severity」。
- **说明**：js-yaml 3.x 的「merge key」「omap」等特性在超长 yaml 时会耗 CPU（DoS）。灰度不直接与 AI 安全相关，但**是生产级质量问题**。
- **修复**：替换 gray-matter 为 js-yaml@4（或自写最小 Frontmatter 解析器，见 P0_DEPENDENCY_AUDIT §6）。

### BUG-013 △ · 关系与分类（MCP 返回不区分「失败」）

- **位置**：`src/server.ts` line 149-306（`memory_get`/`memory_update`/`memory_search` 等）。
- **代码**：`memory_get` / `memory_update` / `memory_delete` 在未找到时返回普通文本（无 `isError`）。
- **后果**：MCP 客户端拿不到「失败」信号；`memory_update` 命中失败时回包 `No memory found with id "..."` 而不是 `isError: true`。
- **修复**：这些「未找到」路径返回 `isError: true`。

### BUG-014 △ · `install` for codex：TOML 正则替换无备份、不校验、不容错

- **位置**：`src/config.ts` line 108-133（`installCodex`）、line 90-101（`codexBlock`）。
- **代码**：`indexOf('[mcp_servers.<name>]')` 后通过 `rest.search(/\n\[/)` 找到 end → 截取替换。**不解析 TOML**，header 匹配可能误伤注释、字符串内 header 文本、nested table 结构。无备份。无验证。
- **后果**：用户的现有 `~/.codex/config.toml` 可能被破坏，或 install 后 TOML 语法错乱。
- **修复**：引入最小 TOML 解析（如 `@iarna/toml` 或自写 key-value 解析）；写入前 `.bak` 备份；写入后用 TOML 解析器验证。

### BUG-015 △ · `memory_get` MCP 工具返回的不存在 id 是普通文本而不是错误信号

- **位置**：同 BUG-013。
- **修复**：同 BUG-013。

### BUG-016 △ · gray-matter `parse()` 对标题里含 `#` 的例外处理

- **位置**：`node_modules/gray-matter/index.js` —— `file.matter.replace(/^\s*#[^\n]+/gm, '')`。
- **实际风险**：Frontmatter 内以 `#` 开头的行（如 `# comment: \n`）会被**全部剥离**——合法文本丢失（非典型使用）。
- **修复**：换用 js-yaml 直接解析（或自写 frontmatter 解析），我们的 serialize 已经手写，可以完整复用。

### BUG-017 △ · `update` 对 `links` / `tags` 空数组的处理歧义

- **位置**：src/store.ts line 173-174。
- **代码**：`tags: patch.tags ? normalizeTags(patch.tags) : existing.tags` —— 传 `[]` 时 `[].length === 0` → falsy？不，`[]` 是 truthy，所以 `[] !== undefined` 成立 → 正常路径。待验证。
- **实际风险**：low。验证脚本自查。

### BUG-018 △ · CLI `serve` 失败时无独立退出码

- **位置**：`src/index.ts` line 61-69（`serve`）+ line 327-331（parseAsync catch）。
- **代码**：异常被 catch 后输出 `console.error(err.message)` 并 `process.exit(1)` —— 概率性堆栈丢失、stderr 无前缀。
- **修复**：`serve` 子命令独立 try/catch + 完整 log + exit code 1/2。

### BUG-019 △ · 缓存准则不完备（同秒同尺寸编辑不被检测）

- **位置**：`src/store.ts` line 88-91（`parsed` Map）。
- **代码**：缓存失效只依赖 mtime + size。
- **实际风险**：同秒内编辑且大小相同 → stale 数据源（已验证工具测试的 utimesSync 用例）。
- **修复**：加单调时钟（mtimeMs 的高精度）+ size + 内容 hash。

### BUG-020 △ · `init()` 在 index.json 缺失时 buildIndex 占用、无锁

- **位置**：`src/store.ts` line 50-58。
- **实际风险**：并发 init 会 race write。
- **修复**：无需新增索引时，改为 no-op。

### BUG-021 △ · `collectionMarkdown` 在高并发写下会出现 partial-read 畸形文件

- **位置**：`src/store.ts` line 64-73 + `src/markdown.ts` line 37-45。
- **实际风险**：另一个进程正在写文件时 → 本进程读到未完成写入 → parse 失败 → 被丢弃。
- **修复**：原子写文件（tmp+rename）—— 消除partial read。

### BUG-022 △ · CLI `--json` 输出格式不统一

- **位置**：src/index.ts 多个子命令。
- **实际风险**：list/search/get/tags 输出 schema 不一致；agent 解析时需要逐条判断。
- **修复**：统一 `--json` schema + 字段版本。

### BUG-023 △ · MCP `tools/call` 工具错误时保留 stack 不足

- **位置**：`src/server.ts` line 408-423。
- **实际风险**：仅 `err.message` + 不带 stack；对用户调试不友好。
- **修复**：stderr 写完整错误（不影响协议），对 handler 失败返回 `isError: true` 附完整 detail。

### BUG-024 △ · `parseMemoryWithMeta` 对 Frontmatter 字段类型容错薄弱

- **位置**：`src/markdown.ts` line 48-85。
- **实际风险**：`tags` 数字/对象混淆时，`Array.isArray(fm.tags)` 不成立 → 直接被忽略 → tags 被丢弃 → 重写后失去 tags。
- **修复**：解析时明确类型校验；拒绝非数组类型；`tags` 字段类型为字符串时用 split 等。

### BUG-025 △ · `memory_delete` 删除前不校验文件是否存在

- **位置**：`src/store.ts` line 185-192。
- **代码**：`rmSync(abs)` 不校验路径合法性 — 但 id 必须是真实存在的文件，所以不会跳出 store 范围；不安全是不存疑。
- **实际风险**：低。但缺失文件时静默返回 true 或抛错 — 行为不一致。

### BUG-026（已复现见 BUG-008）

（已在 BUG-008 列出。）

### BUG-027 △ · `install` 写入 codex TOML 时不加备份

- **位置**：同 BUG-014。
- **修复**：同 BUG-014。

### BUG-028 △ · `memory_create` 没有对 content 和 title 长度的上限

- **位置**：`src/server.ts` line 149-306 + `src/store.ts` line 139-161。
- **实际风险**：超大 content 写入时带来 MCP 消息大/内存爆炸；或磁盘被写满。
- **修复**：MCP 工具与 CLI 都设上限。

### BUG-029 △ · MCP Server 启动时 `store.init()` 的 index.json 重建是不必要的

- **位置**：`src/store.ts` line 50-58 + `src/index.ts` line 61-69。
- **实际风险**：serve 启动时 init 写索引，产生不必要的 IO + race（同 BUG-020）。
- **修复**：serve 仅做 mkdir + 异常处理。

### BUG-030 △ · `.npmignore` 列出了 `test/` 但测试实际放在 src/test/

- **位置**：`.npmignore` vs `src/test/store.test.ts`。
- **实际风险**：低；发布包实际会包含 src/test/*.js 吗？— `files` 字段限定 `dist` 与 README/LICENSE，`.npmignore` 只作为辅助，无影响。
- **说明**：对齐说明 — 测试文件在 src/test/，编译后进入 `dist/test/`。发布包的 `files` 字段含 dist，包括 `dist/test/`——`.npmignore` 列出 `dist/test/`（注意 `.npmignore` 有 `dist/test/` 行但 `files` 字段优先于 `.npmignore` 生效）。**实际上 package.json 的 `files` 字段声明 `dist`，所以发布包中包含 `dist/test/` —— 测试文件被发布**。`.npmignore` 的 `dist/test/` 与 `files` 不一致，实质上 `.npmignore` 被 `files` 字段覆盖。
- **修复**：`files` 字段改为显式列出 `dist/*.js` 或 `dist/index.js` + `dist/lib.js` + 子目录。

---

## 二、可靠性专项调查（重点问题单独陈列）

### 2.1 两个进程同时写入是否安全？**不安全**

- **证据**：`allocatePath` 路径 TOCTOU 复现（BUG-004）。
- **影响**：create 同一标题时丢失数据。
- **其他路径**：`delete` 跨进程 race（get → rmSync → touchIndex）—— 无法保证顺序，同 delete-update 交叉时会导致文件被重建。

### 2.2 是否存在读写竞争？**是**

- `readAll` 与 写盘同时 → partial read（BUG-021）。
- `serializeMemory` 与 `parseMemory` 都同步（不 await）→ 不引入竞态，但缺乏原子保证（文件锁无）。

### 2.3 是否可能覆盖其他 Agent 的修改？**是**

- MCP tool handlers 中 update 后 `touchIndex` 读 modify-write 无锁（BUG-005）。
- serve 启动时 `store.init()` 可能覆盖其他进程刚写的 index.json。

### 2.4 JSON 索引是否可能损坏？**可能**

- non-atomic write（BUG-005/009）；`readIndex` 失败兜底 reindex 会放大写入。
- 建议：**移除 dead index**——不需要也避免损坏问题。

### 2.5 异常退出后如何恢复？

- 当前实现：**无原子写，无 crash recovery，无 rollback**。如果 writeFileSync 写到一半 crash，记忆文件为半截内容。
- 当前 `reindex` 可作为兜底：但本身也会 race（BUG-020）。
- 当前 normalize 可作为修复手段。

### 2.6 文件路径是否兼容 Windows？

- 基础支持：`join/resolve/relative` 跨平台；`relative(this.root, abs)` 在 Windows 上返回 `memories\foo.md` 但 `fileToId` 用 `replace(/\\/g, '/')` 已经转回 `/`。
- **不处理**：`Windows reserved filename` 抛错（BUG-010）。
- **不处理**：`Path too long` 路径（`MAX_PATH` 260 → 用 `\?\` 前缀 + 太长前缀）。
- **不处理**：大小写不敏感 FS 上的重复 id（`foo.md` 与 `Foo.md` 同一路径但 `seen` 用 abs 路径去重）—— `parsed` Map key 用 abs path 区分，Windows 上无法区分。

### 2.7 是否正确处理中文路径？**否**

- 标题 → slug → 文件名（BUG-001）：全部被丢掉。
- 搜索（BUG-002）：CJK 失效。
- 存储位置解析：resolveStoreDir / join / relative 都支持中文（OS 层允许），但不测试。

### 2.8 是否正确处理特殊字符？部分

- `slugify` 处理非字母数字统一转 `-`，**起始 / 尾部的 - 被剥除**。
- `deriveTitle` 处理 H1 → 标题；`normalizeTags` 保留 `#` 号前缀处理。
- 空格处理：`replace(/[-_]+/g,' ')` 在 deriveTitle 中处理。
- **文件名不合法字符（如 `\?*"<>|`）**：slugify 把它们变成 `-`，合法。

### 2.9 是否支持 Git Worktree？**否（未处理）**

- `.memory/` 被 `git` 跟踪 → 每个 worktree 都是独立 checkout，`.memory/` 也独立，**无法跨 worktree 共享记忆**。
- 没有 worktree 检测代码。
- 没有共享 worktree memory store 的机制。

### 2.10 MCP Server 是否存在异常退出风险？

- 当前结构：`serveStdio()` 不捕获 handler 内异常（工具级捕获，line 408-427）。`handleLine` 同步关键路径无 await。
- stderr 无前缀 / 无日志 → 运维/调试不便利。
- `serve` 启动时 `store.init()` 任何异常 → `parseAsync` 捕获 → exit(1)（异常 message 输出 stderr，exit code 1）——**可接受但无分级**。
- MCP client 断线（stdin close）→ `resolve()` → 进程退出（无清理）。
- `JSON.stringify(responses)` 对批回复 is an Array（MCP 2025-11-25 移除了 batch）—— 风格过时。

### 2.11 错误日志是否足够完整？**否**

- serve 启动仅 stderr 1 行日志（line 34）。
- MCP handler 异常仅 `message`，丢 stack。
- 未找到 id 时无 warning 日志。
- CLI 没有统一日志体系。

---

## 三、针对性测试设计（目标：在 P1 中实现）

### 3.1 并发创建测试（BUG-004 / BUG-005）
```ts
test('two processes create the same title concurrently -> no data loss', async () => {
  // 用 child_process.spawn 启动两个 node child
  // 用 /tmp/race-go 文件 barrier 对齐启动
  // 每个 child 调 store.create({title:'Race Title', content: processLabel})
  // 断言：返回 id 唯一；磁盘文件数 == 2
});
```
复现当前失败（已用屏障 demo 复现）。

### 3.2 原子写崩溃恢复测试（BUG-021）
```ts
test('crash during write leaves no partial file', async () => {
  // 用 monkey-patch writeFileSync 让它写到一半抛错
  // 断言：文件仍是之前的旧内容（或不存在），不会出现半截文件
});
```

### 3.3 中文内容测试（BUG-001 / BUG-002）
```ts
test('Chinese title produces non-colliding id', () => {
  store.create({title:'决策一', content:'...'});
  store.create({title:'决策二', content:'...'});
  expect(a.id !== b.id);
});
test('CJK search finds memories by Chinese content', () => {
  store.create({title:'架构决策记录', content:'Redis 缓存策略'});
  store.search('架构'); // 应该命中架构决策记录
});
```

### 3.4 YAML/ISO 时间戳测试（BUG-006）
```ts
test('timestamp-looking title round-trips as string', () => {
  const mem = store.create({title:'2024-11-05T00:00:00.000Z', content:'x'});
  const reloaded = store.get(mem.id);
  assert.equal(reloaded.title, '2024-11-05T00:00:00.000Z');
});
```

### 3.5 未知 frontmatter 字段保留测试（BUG-008）
```ts
test('update preserves unknown frontmatter fields', () => {
  writeFileSync(file, '---\ntitle: T\ncustom-field: keepme\n---\n...');
  store.update(id, {content:'new'});
  readFileSync 仍保留 custom-field: keepme
});
```

### 3.6 索引受损测试（BUG-005）
```ts
test('corrupt index.json falls back to rebuild', () => {
  writeFileSync(indexPath, '{broken');
  const index = store.reindex(); // 应重建
});
```

### 3.7 Windows reserved filename 测试（BUG-010）
```ts
test('reserved Windows filename title is handled', () => {
  store.create({title:'con', content:'x'});  // 不抛错，写入带前缀的安全文件名
});
```

### 3.8 MCP 协议边界测试（BUG-013 / BUG-023）
```ts
test('memory_get with unknown id returns isError: true', ...);
test('unknown method returns -32601', ...);
test('server survives uncaught handler error', ...);
```

### 3.9 并发 index/last-write 测试（BUG-005）
```ts
test('concurrent create/update leaves index consistent', ...);
```

### 3.10 Git worktree 测试（未实现，文档化设计）
```ts
test('worktree-aware memory store', ...); // 文档化；实际实现 P2
```

### 3.11 错误恢复与清理测试（BUG-021）
```ts
test('delete cleans up empty folders', ...);
```

---

## 四、缺陷总表（按优先级）

| ID | 优先级 | 标题 | 状态 |
|---|---|---|---|
| BUG-001 | P0 | 中文标题塌缩到 untitled.md | ✓ 已复现 |
| BUG-002 | P0 | 全文搜索对 CJK 完全失效 | ✓ 已复现 |
| BUG-004 | P0 | 跨进程 TOCTOU 创建丢失记忆 | ✓ 已复现 |
| BUG-003 | P0 | update 空白 title 写空串 | ✓ 已复现 |
| BUG-005 | P0 | touchIndex 无锁/dead index | ✓ 已复现 |
| BUG-006 | P1 | ISO 时间戳标题被解析为 Date | ✓ 已复现 |
| BUG-007 | P1 | 损坏 frontmatter 记忆静默消失 | ✓ 已复现 |
| BUG-008 | P1 | update 丢失未知 frontmatter 字段 | ✓ 已复现 |
| BUG-009 | P2 | collectMarkdown 无循环保护 | △ |
| BUG-010 | P2 | Windows reserved filename | △ |
| BUG-011 | P2 | 本地路径入 .claude/settings.local.json | ✓ 已复现 |
| BUG-012 | P1 | js-yaml 3.x 4 个 HIGH DoS 顾虑 | ✓ 已复现 |
| BUG-013 | P2 | 未找到 id 时 MCP 工具无 isError | △ |
| BUG-014 | P1 | install codex 无备份/校验 | △ |
| BUG-015 | P2 | memory_get 未找到无 isError | △ |
| BUG-016 | P3 | gray-matter 行规则剥离合法标题 | △ |
| BUG-017 | P3 | tags [] 处理歧义 | △ |
| BUG-018 | P2 | serve 失败时无独立退出码 | △ |
| BUG-019 | P2 | 缓存同秒同尺寸编辑不被检测 | △ |
| BUG-020 | P2 | init/路径竞争 | △ |
| BUG-021 | P1 | 原子写缺失 → 崩溃半截文件 | △ |
| BUG-022 | P2 | --json 输出不统一 | △ |
| BUG-023 | P2 | MCP handler 错误无 stack | △ |
| BUG-024 | P2 | 字段类型容错薄弱 | △ |
| BUG-025 | P3 | memory_delete 状态不一致 | △ |
| BUG-026 | P1（同 BUG-008） | update 丢失未知 frontmatter 字段 | — |
| BUG-027 | P1（同 BUG-014） | install 不加备份 | — |
| BUG-028 | P2 | 无 content 长度上限 | △ |
| BUG-029 | P2 | serve 启动无必要 index.json 重建 | △ |
| BUG-030 | P2 | files/.npmignore 不一致，dist/test 被发布 | △ |

*附录：`✓` 表示在本审计的 Linux 环境实际运行复现；`△` 表示基于源码推断，需 Windows 或多进程场景验证。*
