# P0 模块分析报告（任务 2）

**审计对象：** coding-agent-memory-mcp @ `7f7c4c9`
**方法：** 逐个模块阅读源码并实际运行验证；每个模块给出：源码文件位置 / 主要函数 / 实际执行流程 / 优点 / 存在的问题 / 是否建议保留 / 是否建议重写

---

## 目录

1. Memory Store
2. Markdown 文件读写
3. YAML Frontmatter
4. 记忆 ID 生成
5. 全文搜索
6. JSON 索引
7. 索引重建
8. 记忆创建、更新、删除
9. MCP Server
10. CLI

---

## 1. Memory Store（`src/store.ts`，316 行）

**源码文件位置**：`src/store.ts`（`export class MemoryStore`，line 31-310；构造函数 line 43-47）

**主要函数**：`init()` / `readAll()` / `get()` / `create()` / `update()` / `delete()` / `list()` / `search()` / `tags()` / `readIndex()` / `reindex()` / `normalize()` / 私有 `collectMarkdown()` `safeFolder()` `allocatePath()` `ensureDirs()` `touchIndex()` `buildIndex()` `writeIndex()`

**实际执行流程**：

- `init()`：`mkdirSync(memoriesDir, recursive: true)`；若 `index.json` 不存在，调用 `buildIndex(readAll())` 写索引（line 50-58）。
- `readAll()`（line 80-106）：递归 collectMarkdown → 逐个 stat + mtime/size 校验 parsed 缓存（line 88-91）→ 命中直接返回 → 未命中则 `readFileSync` + `parseMemory` → 缓存 → 跳过失败文件（catch 静默）→ **prune 逻辑**（line 102-104：`if (this.parsed.size > seen.size)` 才清理陈旧项）。
- `get(id)`：`readAll().find(m => m.id === id)`（O(N)，line 108-110）。
- `list()`：`readAll()` → 可选 tag 过滤 → 按 `updated` 降序 → 可选 limit → `toEntry()`（line 194-204）。**不使用 index.json。**
- `search()`：`readAll()` → `searchMemories()`（line 205-207）。**不使用 index.json。**
- `tags()`：`readAll()` 后计数（line 210-219）。**不使用 index.json。**
- `create()`（line 139-161）：`ensureDirs()` → `now` → `safeFolder()` → `mkdirSync` → `allocatePath(title, baseDir)` → 组装 `Memory` → `writeFileSync(abs, serializeMemory(mem))` → `touchIndex(mem,'upsert')`。
- `update()`（line 163-183）：`get()` 未命中抛错 → 组装新 `Memory`（**注意：`title: patch.title?.trim() ?? existing.title`，空白串会被写成空 title**）→ 写文件 → `touchIndex`。**文件位置/id 不变，否则 id 会漂移。**
- `delete()`（line 185-192）：`get()` 未命中返回 false → `rmSync(abs)` → `touchIndex(existing,'remove')` → true。
- `reindex()`（line 261-265）：`buildIndex(readAll())` → `writeIndex()` → return。
- `normalize()`（line 274-306）：`collectMarkdown()` 逐文件 `parseMemoryWithMeta()` → 需要补字段则渲染 dry-run 或 `write` 模式。

**优点**：
- 单一事实来源：Markdown 文件是唯一事实来源，`list/search/tags/get` 都基于它。
- 内容缓存（parsed Map key=abs path, 按 mtime+size 失效）规避重复读盘，且注释透明。
- 递归子目录支持；空目录创建失败时 mkdirSync 递归。

**存在的问题**：
- **id 查找 O(N)**：N 增长后明显不足（MCP 服务器每次 `get/update` 都 `readAll()`）。
- **parsed 缓存失效弱**：同秒同大小编辑不被检测（用 mtime 作为失效条件）；删除文件后 `parsed` 条目不会被正确清理（见 `parsed.size > seen.size` 的门控 bug）。
- **collectMarkdown 无递归保护**：不检测循环 symlink。
- **update 空白 title bug**（已行为验证，见 BUG-003）。
- **update 丢失未知 frontmatter 字段**（已行为验证，见 BUG-026）。
- **index 写入无锁/无原子性**（见 BUG-005 / BUG-009）。
- **类型声明不一致**：`types.ts` 定义了 `MemoryFrontmatter.id`，但生产代码从不写入该字段（README 也确认了这个设计），说明 types 未同步。

**建议保留**：`MemoryStore` 的类结构、`readAll()` 缓存思路、`allocatePath` 的路径生成思路。
**建议重写**：`create/update/delete` 关键路径（添加原子写 + 锁 + 重试）、`readAll()` 的缓存失效策略、`index.json` 机制。

---

## 2. Markdown 文件读写（`src/markdown.ts`，106 行）

**源码文件位置**：`src/markdown.ts`

**主要函数**：`serializeMemory()`（line 17-34）、`parseMemory()`（line 37-45）、`parseMemoryWithMeta()`（line 48-85）、`toIso()`（line 88-92）、`yamlScalar()`（line 94-101）、`yamlList()`（line 103-106）

**实际执行流程**：

- serialize：手写 YAML 块（不用 gray-matter 的 stringify，保持 diff 友好）。title/tags/created/updated/links/source 逐字段拼接；timestamps 用 `JSON.stringify()` 包裹字符串形式；body 用 `content.trimEnd()`，空行 + body + `\n` 收尾（line 28-33）。
- parse：`matter(raw, {})` —— **空 options 是为了禁用 gray-matter 的默认缓存**（gray-matter 无 options 时会按 content 缓存无限期）。
- `parseMemoryWithMeta()`：id = `fileToId(file)`；title 缺失时 `deriveTitle()`；tags/links 经 `normalizeTags`；timestamps 经 `toIso()` 容错（Date 对象 → ISO 串；缺省 fallback 到 now / created）。

**优点**：
- 写盘用手写 YAML 而非 gray-matter 字符串化：diff 友好、避免不可控变化。
- `parseMemoryWithMeta` 同时报告哪些字段缺失（供 normalize 回填），是个好设计。

**存在的问题**：
- **YAML 标量编码有缺陷**：`yamlScalar()` 的「看起来安全就不加引号」策略在 ISO 时间戳、日期字符串等标量上失败（已行为验证：`2024-11-05T00:00:00.000Z` 写盘后被 js-yaml 解析为 Date，显示为 `Tue Nov 05...`）。**标量引号策略应默认加引号并仅在确定安全时省略**。
- **未知 frontmatter 字段无保留机制**：`parseMemory` 只认 known fields，`update()` 重写文件时会静默删除 `custom` 字段（已验证）。
- **标题派生 `deriveTitle`** 只能从 `# ` 标题或文件名前缀推断，对中文标题没有特殊处理（`deriveTitle('架构决策', 'file.md')` 不取文件名，但这是 title 场景）。
- **`parseMemory` 依赖 gray-matter 解析整篇 frontmatter**：也因此继承了 js-yaml 3.x 的高危 DoS 顾虑（见依赖审计）。
- **`toIso()` 对 `created`/`updated` 的 fallback 都是 `now`**：缺失 `updated` 时会被写成「现在」—— 对 normalize 回填路径有影响（见 §7）。

**建议保留**：`serializeMemory` 的「手写 YAML」方向。
**建议重写**：`yamlScalar/yamlList`（改为默认加引号 + 白名单优化）、`parseMemoryWithMeta` 的字段保留语义、`toIso` 的 fallback 策略。

---

## 3. YAML Frontmatter（依赖：gray-matter 4.0.3 + js-yaml 3.14.2，`src/markdown.ts`）

**源码文件位置**：`src/markdown.ts`（整个模块），底层依赖 gray-matter（`node_modules/gray-matter/index.js`）与 js-yaml。

**主要函数**：gray-matter → `parseMatter()`（切出 `---` 块）+ `parse()`（js-yaml）；gray-matter `matter.cache` 对无 options 调用无限缓存

**实际执行流程**：

1. `parseMemoryWithMeta` 调用 `matter(raw, {})`（空对象禁用缓存）。
2. gray-matter 用正则切出 `---` / `\n---` 两段，strip BOM（内置 strip-bom-string）。
3. `.matter` 块再喂给 `parse(language, matter, opts)` → js-yaml `safeLoad`（v3 默认）。
4. 返回 `{ data, content }`。

**优点**：
- 对缺 frontmatter 的手工文件宽容，能拿到 content 并派生标题（README「手 DROP 文件」场景）。
- 对 `created/updated` 的 Date 解析有容错（`toIso`）。

**存在的问题**：
- **gray-matter 已停止维护**：最新发布 2021 年 4 月（4.0.3），当前仓库锁定 js-yaml ^3.13.1 → 3.14.2。npm audit 报告 **1 个 high severity 安全告警**（js-yaml ≤ 3.15.1 存在 4 条 DoS 顾虑：GHSA-h67p-54hq-rp68 / GHSA-52cp-r559-cp3m / GHSA-5p4m-2wfm-xmqj / GHSA-2883-xcg3-v3hh）。详见 `P0_DEPENDENCY_AUDIT.md`。
- **js-yaml 3.14.2 的 yamlScalar 兜底 `**JSON.stringify`** 是安全的，但手写的 `yamlScalar` 优化带来的「清理」漏洞（见 §2）。
- **YAML 注释剥离**：`file.matter.replace(/^\s*#[^\n]+/gm, '')` 会剥掉所有 `#` 开头行，会吞掉 frontmatter 内文本中合法的 `#` 引用行（如 source 字段里 `#issue-123` 的值不能写到块开头）。
- **js-yaml 3.x 在 YAML 1.1/1.2 边界情况下解析歧义**：例如 `title: On` / `title: null` 被解析为 true/空，尽管 `parseMemory` 做了 `String()` 转换，但**内容里的这类值在输出时仍可能被回传为原始串**，与写盘时的「引号缺失」策略叠加导致歧义略有扩大（已验证为边缘情况）。

**建议保留**：`parseMemory` 的解析方向（gray-matter 思路）；**但底层替换 js-yaml 版本 / 去除 gray-matter 依赖是 P1 必做项**（见 P0_DEPENDENCY_AUDIT §6）。
**建议重写**：YAML 标量/列表编码（改为默认加引号）。

---

## 4. 记忆 ID 生成（`src/util.ts`，id 为路径前缀）

**源码文件位置**：`src/util.ts`

**主要函数**：
- `generateId(now = Date.now())`（line 13-25）—— ULID 风格生成器，**生产代码未调用**（仅 `src/test/store.test.ts` 使用）→ **死代码**。
- `fileToId(storeRelFile)`（line 36-41）—— id = memories 内路径去后缀，`/` 分隔。**实际唯一的 id 派生机制**。
- `slugify()`（line 61-71）—— slug 化，**对 CJK 完全失效**（已行为验证）。

**实际执行流程**：

- 创建：`create()` → `allocatePath()` 用 slugify 推导标题 slug → 若冲突在后缀 `-2, -3, ...` 追加 → `fileToId()` 生成 id。
- 读取/查找：`get()` 用 `fileToId(file)` 与 `m.id` 匹配。
- normalize：`parseMemoryWithMeta` 内部用 `fileToId(file)` 作为 id，宣称 normalize 不改 id。

**优点**：
- 路径即 id：零冲突、可人工浏览、与 git diff 天然一致。
- `allocatePath` 只在低频分支冲突时追加 suffix，符合「优先路径」原则。

**存在的问题**：
- **CJK 标题全部塌缩到 `untitled.md` / `untitled-2.md` / `untitled-3.md`**（已验证）—— 对中文用户而言这是灾难级别的缺陷。
- **`generateId()` 死代码** 保留在对外 API（lib.ts）里，诱导误用；`pathExists()`（util.ts line 131-133）也是同类死代码，未被任何生产代码调用。
- **`pathExists()` 死代码** —— 测试/外部使用场景，生产代码无调用点。
- **借位冲突依然存在**：两个进程同时 `create()` 同一标题，会对同一个路径写入（见 BUG-004）。
- **标题为数字/日期时静默漂移**（见 §2 的 YAML 解析问题）。

**建议保留**：路径即 id 的方向。
**建议重写**：`slugify()`（加 CJK 支持 + 哈希短后缀用于 CJK 场景）；删除 `generateId()`（或其在对外 API 的导出）；改造 `allocatePath()` 为原子分配。

---

## 5. 全文搜索（`src/search.ts`，126 行）

**源码文件位置**：`src/search.ts`

**主要函数**：`searchMemories()`（line 23-77）、`containsToken()`（line 86-89）、`countWholeToken()`（line 97-109）、`toEntry()`（line 111-121）、`makeExcerpt()`（line 123-126）；`tokenize()` 来自 `src/util.ts` line 136-138

**实际执行流程**：

1. `tokenize(query)` → `[a-z0-9]+` 过滤（>1 字符）。
2. `qMatchers` 预编译正则（全局 + 忽略大小写）以限制 GC。
3. tag 过滤 → 过滤器 → browse 模式（无 query tokens）→ 按 updated 降序回填。
4. 每条 memory 打分：whole-token title（+6）/ substring title（+3）/ exact tag（+5）/ body whole-token（+1，cap 3）。
5. 按 score desc、updated desc 排序，截取 limit，`entryLine()` 成文。

**优点**：
- 打分规则可解释、**无外部搜索依赖**。
- 搜索内部保留原始 Memory 实例（未用 index.json 的 toEntry），缓存 hit 率高。
- `countWholeToken` 只做 whole-token 统计（不 split），性能比 tokenize 更好。

**存在的问题**：
- **CJK 全文搜索完全失效**（已行为验证：`tokenize('架构 决策')` → `[]`）。这是对中文用户而言最关键的功能缺口。
- **标题 substring 匹配与 CJK 组合时：title 中包含 query 但不符 whole-token，仅 +3**，对中英混合内容依然有效，但 CJK 完全失效。
- **`matchedOn` 范围不含「全字词」与「子串」的区分**—— title 子串与 whole-token 都标为 `title`。
- **`limit` 浏览模式不区分 score**（总分为 1）——title 有 matchedOn 但 browse 模式 matchedOn 无区分（`['tag',] or ['all']`）。
- **limit 默认 20**，不过滤空查询/空 tags 的 browse 返回全集（cap 20）。

**建议保留**：search 引擎整体形态（轻量、无外部依赖、打分可解释）的方向。
**建议重写**：`tokenize()`（加 CJK n-gram + 整词匹配）、`countWholeToken`（CJK 安全边界）、`searchMemories` 的打分（CJK 时区分）。

---

## 6. JSON 索引（`.memory/index.json`，`src/store.ts`）

**源码文件位置**：src/store.ts（`readIndex()` line 222-234、`buildIndex()` line 235-241、`writeIndex()` line 245-248、`touchIndex()` line 251-256、`INDEX_VERSION` 与 `INDEX_FILE_NAME` 来自 types.ts）

**主要函数**：`readIndex()`（JSON.parse + version 校验）、`buildIndex()`（`map` + `sort`）、`writeIndex()`（`writeFileSync`，无原子性）、`touchIndex()`（read-modify-write，单条更新）

**实际执行流程**：

- `init()` 在索引缺失时构建；`touchIndex()` 在 create/update/delete 后读索引、过滤、插入、排序、写回；`reindex()` 全量重建；`CLI reindex` 和 MCP `memory_reindex` 调用 `reindex()`。
- **几乎所有读路径都不读这个索引**：`list/search/tags/get` 都 `readAll()`（实测确认无任何读路径调用 `readIndex()`，除 `touchIndex()` 自身与 init 的写入）。

**优点**：
- 写索引在 create/update/delete 后同步完成——看起来「保持索引最新」。

**存在的问题**：
- **索引实质为 dead cache**：不存在读路径用它，徒增每次写入的 O(N) 写放大 + 可观察 window 间索引不一致。
- **`touchIndex` read-modify-write 无锁**：两进程同时写 → 索引丢失/损坏（已行为验证见 BUG-004 类）。
- **`writeIndex()` 不原子**：crash 时磁盘中 index.json 会留下半截 JSON；虽然 `readIndex()` 会 parse 失败兜底 `reindex()`，但触发路径依赖调用者身份。
- **`readIndex()` 一旦失败 fallback 到 reindex()**： reindex 是写放大，也对并发写路径不友好。

**建议保留**：**不保留 index.json**。
**建议重写**：按「索引用于加速 readAll 的读路径」重新设计，或彻底去掉（`.memory/memories/**` 已足够快，见 P0_ARCHITECTURE §4）。

---

## 7. 索引重建（`reindex()`，`src/store.ts` line 261-265）

**源码文件位置**：`src/store.ts`

**主要函数**：`reindex()`、`buildIndex()`

**实际执行流程**：`buildIndex(readAll())` → `writeIndex()` → return IndexFile。

**优点**：
- 逻辑清晰（全量重扫），作为「重建」兜底时完全正确。

**存在的问题**：
- 同 §6：用途是写入 dead index。
- 若改为真正的读索引，reindex 仍需处理空 memoriesDir 时写出空索引（已 OK）。
- normalize 写回后调用 `reindex()`（line 306），会放大写入。

**建议保留**：函数本身（留做 CLI 兜底）。
**建议重写**：与 §6 联动——要么让索引真正服务于读路径，要么移除。

---

## 8. 记忆创建、更新、删除（`src/store.ts`）

**源码文件位置**：`src/store.ts`

**主要函数**：`create()`（line 139-161）、`update()`（line 163-183）、`delete()`（line 185-192）、`allocatePath()`（line 128-145）、`safeFolder()`（line 113-121）

**实际执行流程**：

- **create**：ensureDirs → safeFolder → mkdirSync → allocatePath → 组 Memory → serializeMemory → writeFileSync → touchIndex。
- **update**：get → 组 Memory（空白 title 拒绝 + tag/links 替换 + updated 时间戳）→ serialize → writeFileSync → touchIndex。**不重命名文件**（id 稳定）。
- **delete**：get → rmSync → touchIndex('remove')。

**优点**：
- 创建、更新、删除的逻辑分离清晰。
- 不重命名文件保证 id 稳定。
- delete 返回 boolean（调用方据此报错）。

**存在的问题**（均有行为验证）：
- **并发创建/更新非原子**（见 BUG-004：路径 TOCTOU）。
- **update 空白 title bug**（BUG-003）。
- **update 丢失未知 frontmatter 字段**（BUG-026）。
- **delete 可删到不可恢复**（无回收站/无撤销，但这是设计权衡）。
- **allocatePath 与两个进程抢同一 slug 时的并发仍写冲突**。
- **`safeFolder` 对 `..` 等路径有兜底（slugify 会转空串 → 'untitled'）但不会拒绝非法 folder 并给出明确警告**。
- **create 没有对 folder 内嵌空目录做 cleanup 测试**——`touchIndex` 失败时索引会留下脏数据。
- **CLI `add` 与 `memory_create` MCP 工具一样调用 create()**——未限制 content 大小。

**建议保留**：`create/update/delete` 的接口形态与「不重命名」设计。
**建议重写**：原子写（tmp+rename）、进程间锁（文件锁或 SQLite 进程锁）、update 保留未知 frontmatter、空白 title 拒绝、allocatePath 改为用追加后缀 + rename-atomic 保证不丢。

---

## 9. MCP Server（`src/server.ts`，447 行）

**源码文件位置**：`src/server.ts`

**主要函数**：`Text`/`json`/`entryLine`/`fullMemory`（输出助手）、`validateArgs()`（line 104-131）、`buildTools()`（line 149-307）、`createServer()`（line 344-423）、`serveStdio()`（line 428-447）

**实际执行流程**：

- `serveStdio()`：stdin → newline-split → `server.handleLine()` → JSON.stringify → stdout.write；stdin close → resolve。**无日志、无写入 stdout 以外之外的内容**（serve 子命令写日志到 stderr，line 34-36 index.ts 区域，严格保 stdout 干净）。
- `createServer()`：解析 initialize/ping/tools/list/tools/call；通知与未知方法返回 undefined/错误；`tools/call` 对 handler 异常做兜底捕获并 `isError: true` 返回（不崩溃）。
- `buildTools()`：9 个工具（memory_create/search/get/update/delete/list/tags/normalize/reindex）——每个带 `inputSchema` + handler。
- `validateArgs()`：JSON Schema subset 验证 + default 应用（line 104-131）；严格拒绝非对象与错类型；同名参数错误 → throw → tools/call 包成 isError。
- `initialize`：协议版本协商；`tools/list`：9 个工具（name/title/description/inputSchema）。
- `tools/call`：按 name 找工具 → 参数校验（schema）→ handler 调用 → 捕获 → isError。

**优点**：
- **不引入 MCP SDK**：直接通过 stdio 字节流讲 JSON-RPC，server 下 idle CPU/内存接近 Node baseline。
- **validateArgs 对必要/默认/类型标注有清晰约束**。
- **handler 异常兜底**不会把整个 server 拖下来（isError 工具回包）。
- **stdout 仅用于协议**，日志走 stderr（line 34 serve + 35 serveStdio 注释）——是 MCP stdio 的正确范式。
- **initialize 协议版本协商兼顾新旧 MCP 客户端**。

**存在的问题**：
- **stdout 协议与 stderr 内容排查困难**：User 不可见到服务器内部状态（无日志/无调试信息，除 serve 启动时的 1 行）。调试问题时，用户得审查 stderr 才能定位。
- **无 I/O 超时保护**：stdin 永不关闭时进程挂起（正常 MCP 模式）。
- **handler 异常捕获后丢失原始 stack**（仅保留 `message`）——调试时信息不足。
- **`memory_get`/`memory_update` 未命中 id 时回包是 isError=false 的普通文本**——MCP 客户端难以区分「正常」与「工具失败」。
- **9 个工具的工具Schema 中 `additionalProperties` 未声明**（默认允许所有额外字段，validateArgs 会 silently 丢弃未知字段）。
- **无 batch 压缩/无 stream**（正确，stdio 正确）。
- **`memory_delete` 与 `memory_get` 无错误返回标记**（见上一项）。

**建议保留**：`createServer` 的结构与 validateArgs 的简化验证方向（保留最小第三方依赖）。
**建议重写**：错误语义（让「未找到」= isError: true）、响应内容摘要格式（`entryLine`）、对失败 handler 保留 stack（并输出到 stderr）、对 stderr 提供最小调试日志。

---

## 10. CLI（`src/index.ts`，345 行）

**源码文件位置**：`src/index.ts`（commander）

**主要函数**：`storeFor()`（line 21-23）、`readStdin()`（line 26-33）、`splitList()`（line 35-40）、`program`（line 43-335）

**实际执行流程**：

- `serve` → `store.init()` + `serveStdio()`；其他子命令：`resolveStoreDir()` → `new MemoryStore(root)` → `store.X()` → 输出。
- `add`：`--content/--file/stdin` 三择一（readStdin 阻塞直到 stdin 关闭）；`--dir/--tags/--links/--source/-r`。
- `list/search/get/update/delete/tags/reindex/normalize/path/install`：各自实现。
- `install`：四种客户端写入；`--print/--local/--root/--name/--command/--arg` 选项。

**优点**：
- 与 MCP 工具共用同一个 MemoryStore，CLI 与 MCP 一致。
- commander 经典用法清晰。
- `--print` 提供 dry-run。
- `serve` 注释明示 stdout 保留 protocol，stderr 只写 1 行日志。

**存在的问题**：
- **`serve` 失败后退出码**：`serve` 动作 handler 是 `async`，出错时 `parseAsync` 捕获 → `console.error` + `process.exit(1)`（line 327-331），不会泄露内部堆栈的 stderr 前缀（一致）。
- **`readStdin()` 对终端 TTY 返回 ''**——显式告诉用户「无输入」时报错，可以正常路径。
- **CLI 错误信息一致性不足**：`add` 失败时 `console.error` + exit(1)，但 `update` 失败时 `console.error` + exit(1)，`search` 失败不打印任何错误。`get` 失败时 `console.error` + exit(1)。一致但模糊。
- **`path` 命令偏好**：`resolveStoreDir()`（而非 storeFor）——行为一致但不传 `opts.root` 有时有歧义。
- **install 的 codex 修改风险**：无备份（详见 §9 config 风险）。
- **`--json` 输出的字段不暴露**：`--json` 仅在 list/search/get/tags 支持，缺少统一 `--json` schema。

**建议保留**：CLI 命令集与 commander 包装。
**建议重写**：统一错误/JSON 输出格式；`serve` 异常路径细化；`install` 先备份配置；`path` 的解析路径统一。

---

## 总判定（保留/重写）

| 模块 | 保留 | 重写 | 说明 |
|---|---|---|---|
| types | ✅ | — | 极简类型契约，保留 |
| util | ⚠️ 部分保留 | ⚠️ | `fileToId` / `resolveStoreDir` / `normalizeTags` / `deriveTitle` 保留；`generateId` 删除；`slugify` / `tokenize` 重写 |
| markdown | ⚠️ | ⚠️ | serialize 主方向保留；yamlScalar 重写；parse 字段保留重写 |
| search | ⚠️ | ⚠️ | 打分方向保留；tokenize/CJK 重写 |
| store | ⚠️ | ⚠️ | 接口形态保留；写盘/锁/缓存/索引重写 |
| server | ✅ | ⚠️ | 结构保留；错误语义 + 调试重写 |
| config | ⚠️ | ⚠️ | 四种客户端机制保留；TOML 正则替换 + 备份重写 |
| index | ✅ | ⚠️ | commander 入口保留；错误/输出统一重写 |
| pkg | ✅ | — | 性能良好的小模块，保留 |
| lib | ✅ | — | 导出聚合，保留（删除 generateId 导出） |

*附录：搜索/引用见 `P0_BUG_LIST.md` 中与每个问题对应的行号与行为验证。*
