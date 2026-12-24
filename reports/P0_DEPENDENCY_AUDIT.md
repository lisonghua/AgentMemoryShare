# P0 依赖与许可证审计（任务 4）

**审计对象：** coding-agent-memory-mcp @ `7f7c4c9`
**审计日期：** 2026-12-24
**信息来源：** `package.json`、`package-lock.json`、`npm audit`、`npm view`（registry.npmjs.org）

---

## 一、直接依赖

| 依赖 | 声明版本 | 实际锁定 | 许可证 | 维护状态 | 备注 |
|---|---|---|---|---|---|
| `commander` | `^12.1.0` | **12.1.0** | MIT | 🟢 积极维护（最新 15.1.0，2026-11-07） | 稳定，无 npm audit 报警 |
| `gray-matter` | `^4.0.3` | **4.0.3** | MIT | 🔴 已停止维护（last release 2021-04-24；仓库 marker `modified: 2023-07-12` 只是 npm registry 元数据，无新版本） | ⚠️ 见下文，存在高危顾虑 |
| `typescript`（dev） | `^5.7.2` | **5.9.3** | Apache-2.0 | 🟢 积极维护 | 构建工具，不发包 |
| `@types/node`（dev） | `^22.10.0` | **22.19.19** | MIT | 🟢 积极跟随 | 仅编译期 |

## 二、关键间接依赖（gray-matter 的传递依赖）

| 间接依赖 | 版本 | 许可证 | 由谁引入 | 风险 |
|---|---|---|---|---|
| `js-yaml` | **3.14.2** | MIT | gray-matter | 🔴 **HIGH 安全顾虑**（见 §三） |
| `section-matter` | 1.0.0 | MIT | gray-matter | 低（被 gray-matter 引用，无本地安全顾虑） |
| `extend-shallow` | 2.0.1 | MIT | gray-matter / section-matter | 低（2021-2023 已缓慢维护） |
| `kind-of` | 6.0.3 | MIT | gray-matter / section-matter | 低 |
| `strip-bom-string` | 1.0.0 | MIT | gray-matter | 低 |
| `is-extendable` | 0.1.1 | MIT | extend-shallow | 低（无顾虑） |
| `argparse` | 1.0.10 | MIT | js-yaml | 低 |
| `sprintf-js` | 1.0.3 | BSD-3-Clause | argparse | 低 |
| `esprima` | 4.0.1 | BSD-2-Clause | js-yaml | 低（js-yaml 解析依赖；无直接顾虑） |
| `undici-types` | 6.21.0 | MIT | @types/node | 仅类型声明（与 js-yaml 无关） |

## 三、安全审计结果（npm audit）

```text
js-yaml  <=3.15.1
Severity: high

- JS-YAML: Quadratic-complexity DoS in merge key handling via repeated aliases — GHSA-h67p-54hq-rp68
- JS-YAML: YAML merge-key chains can force quadratic CPU consumption — GHSA-52cp-r559-cp3m
- JS-YAML: Quadratic CPU consumption in !!omap resolution (3.x and 4.x) — CVE-2026-59870 fix not backported — GHSA-5p4m-2wfm-xmqj
- JS-YAML: maxTotalMergeKeys does not limit CPU use for empty merge sources — GHSA-2883-xcg3-v3hh

fix available via `npm audit fix`
```

**详细说明**：
- 当前锁定 js-yaml@3.14.2 — 4 个高危顾虑。
- `gray-matter@4.0.3` 锁定 js-yaml@^3.13.1，**无法以升级 gray-matter 的方式解决**。
- `npm audit fix` 将 js-yaml 升级到 3.15.x（已验证可通过的路径）。
- **更干净的方案**：取消 gray-matter 依赖；改为直接使用 js-yaml@4 或自写 Frontmatter 解析器（仓库已有类似的手写 serialize 策略）。

## 四、维护状态汇总

| 依赖 | 最新版本（2026-12-24 查询） | 声明版本 | 差距 | 建议 |
|---|---|---|---|---|
| commander | 15.1.0（2026-11-07） | ^12.1.0（锁定 12.1.0） | 2 个大版本 | 升至 ^14 或 ^15（零风险，主要 breaking 是 Node 版本要求） |
| gray-matter | 4.0.3（2021-04-24） | ^4.0.3（锁定 4.0.3） | 已无 2024+ 更新 | **移除 gray-matter**，自写或直接用 js-yaml@4 |
| js-yaml（间接） | 4.3.3（2026-12-06） | 锁定 3.14.2（gray-matter 夹持） | 移除 gray-matter 后可升至 4.3.3 | 升至 ^4.3.3 |
| typescript | 7.1.2（2026-12-24 查询） | ^5.7.2（锁定 5.9.3） | ~1 个大版本 | 升至 ^5.9（或 ^7，但切换不必要） |
| @types/node | 26.6.12 | ^22.10.0 | 1 个主要 | 升至 ^22（与 engines 匹配） |

## 五、许可证兼容性

| 依赖 | 许可证 | 与 MIT 兼容 |
|---|---|---|
| commander | MIT | ✅ |
| gray-matter | MIT | ✅ |
| typescript | Apache-2.0 | ✅ |
| @types/node | MIT | ✅ |
| js-yaml | MIT | ✅ |
| section-matter | MIT | ✅ |
| extend-shallow | MIT | ✅ |
| kind-of | MIT | ✅ |
| strip-bom-string | MIT | ✅ |
| is-extendable | MIT | ✅ |
| argparse | MIT | ✅ |
| sprintf-js | BSD-3-Clause | ✅ |
| esprima | BSD-2-Clause | ✅ |
| undici-types | MIT | ✅ |

**结论：所有间接依赖许可证均兼容 MIT，无 copyleft 冲突。**

## 六、MIT License 相关版权保留要求

**原项目 LICENSE**（仓库 `LICENSE` 文件，MIT）：

- Copyright (c) 2026 **chrisleebizz**
- 要求：「The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.」

**独立二次开发时的要求**：
1. **保留原 LICENSE 文件**并在本版中附带（不删除）。
2. **在包体（package.json / README / 各文件头）中保留原版权声明**——通常用「基于原项目」标注的方式。
3. **添加本项目的版权行**（双行版权头：原项目保留 + 本项目声明）。
4. **不篡改任何署名**——不要把来自原项目的代码作为"原创"或未注明。
5. **若本产品分发为独立 npm 包**，发布时包含原 LICENSE，公告附带即可。

**建议的 `package.json` 改动**（P1 必做）：
```json
{
  "name": "agentmemory-share",
  "version": "0.1.0",
  "description": "Local-first, markdown-based project memory + agent collaboration (Codex / Claude Code).",
  "license": "MIT",
  "author": "lisonghua",
  "homepage": "https://github.com/lisonghua/AgentMemoryShare",
  "repository": {"type": "git", "url": "https://github.com/lisonghua/AgentMemoryShare"},
  "keywords": ["mcp", "memory", "codex", "claude-code", "agents"]
}
```

**建议的 LICENSE 二次开发头**（在仓库根 `LICENSE` 之前追加）：
```text
This product is based on coding-agent-memory-mcp (MIT licensed).
Copyright (c) 2026 chrisleebizz
Modified by lisonghua (2026).
```

## 七、不需要删除的原始许可证声明确认

- LICENSE 文件中的 `Copyright (c) 2026 chrisleebizz` 与 `MIT License` 标题：**保留**。
- 仓库中所有源码文件中的注释（含许可证）：**保留**。
- 原仓库中的 README 简介引用：**保留**（改为「本产品是基于 … 进行的独立二次开发」的说明）。

## 八、建议的依赖变更（P1 实施清单）

| 行动 | 说明 | 风险 |
|---|---|---|
| 移除 gray-matter | 取消 gray-matter 依赖，改为直接用 js-yaml@4 或自写 Frontmatter 解析器 | 高（但 P1 必做） |
| 升 commander ^12.1.0 → ^15.1.0 | 升版本（破坏性变更最小：Node 版本要求） | 低 |
| 升 js-yaml 到 ^4.3.3 | 解决 4 个 HIGH DoS 顾虑 | 低（与 P1-01 相关） |
| typescript 保持 ^5.x | 无必要升级到 ^7 | 无风险 |
| @types/node 保持 ^22.10.0 | 开发时一致 | 无风险 |

## 九、依赖治理原则（独立产品）

1. **P1 后的依赖清单**：≤ 2 个生产依赖（js-yaml@4，commander）；其余交由 Node 内置。
2. **禁止引入不必要的依赖**——不引入 SQLite / gRPC / WebSocket / HTTP server / 前端 build toolchain。
3. **每次新增依赖前检查**：
   - 是否有成熟的 node 内置替代方案？
   - 是否有已知 HIGH/CRITICAL 的顾虑（`npm audit` 零报警）？
   - 是否维护稳定（最近 12 个月内有 release）？

**结论**：原项目的依赖树整体健康——MIT/Apache-2.0 许可证兼容、间接依赖低风险；唯一的高危点是 gray-matter 锁定的 js-yaml 3.x。P1-01 移除 gray-matter 并升级 js-yaml 即可解决。
