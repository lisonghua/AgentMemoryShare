# AgentMemoryShare 项目协作规则

## 项目边界

- 保持本地优先，沿用现有 TypeScript、Node.js（>=18）、Markdown 存储、CLI 和 MCP stdio 架构。GitHub 用于开发协作。
- 优先定位和修复问题，控制修改范围。未经用户明确要求，不改变功能定位或架构，不随意重构、引入框架和依赖，或增建调度系统和额外工具。
- 项目用法见 [README.zh.md](README.zh.md) 和 [README.md](README.md)，构建和测试命令以 [package.json](package.json) 为准。

## Agent 分工与 Git 交接

- 所有 Agent 开工前先读本文件和 [验证规范](reports/validation/README.md)。Claude Code 从 [CLAUDE.md](CLAUDE.md) 导入公共规则，Arena 另读 [ARENA.md](ARENA.md)。
- 本地 Codex 与 Claude Code 可分别测试、分析和复核。同一工作目录同一时间仅允许一个 Agent 修改代码，其他 Agent 在该目录只读。操作前检查分支和工作区状态，保护用户及其他 Agent 的暂存和未提交修改。
- Arena 根据测试报告在独立修复分支分析并修复，通过 GitHub PR 与本地异步交接。Arena 禁止直接修改或推送 `main`。同一问题沿用原修复 PR。
- 每次修复及回归都记录完整 Git SHA。本地将回归报告和必要的台账变更提交到对应修复 PR 分支。合并由用户审查决定，Agent 不擅自合并 PR。

## 测试与 Bug 管理

- 使用真实 Windows 环境执行本地测试与验收。云端 Linux 的测试单独记录，不能作为 Windows 实测结果。
- 测试失败先保存证据并登记问题。测试阶段不得改产品代码掩盖失败。记录环境、版本、分支、SHA、命令、预期、实际及结果。原始报告和证据保留原样。
- 每个 Bug 使用唯一且稳定的 ID，登记状态、复现步骤、预期、实际及验收标准。复现同一缺陷沿用原 ID，独立的新问题分配新 ID。
- 只有本地 Windows 回归全部通过且满足验收标准，才能标记 `VERIFIED`。同一 Bug 连续三次修复回归失败时，暂停自动修复并请求人工介入。计数及状态见 [Bug 台账](reports/validation/BUG-STATUS.md)。

## 工作流程

1. **本地测试**。检查 Windows 环境及仓库版本，执行项目实际支持的测试，生成 RUN 报告，为发现的问题分配 Bug ID 并更新台账。将报告、必要的台账变更和脱敏证据提交到 GitHub。
2. **Arena 修复**。按 [ARENA.md](ARENA.md) 从原始 RUN 和最新 REG 定位问题，分析根因，最小范围修复并尽可能补充自动化测试。创建或更新修复 PR，记录修复 SHA 和测试结果，等待 Windows 回归。
3. **本地回归**。获取修复 PR 分支并记录被测 SHA，复测原始步骤及验收条件，执行新增测试、构建和完整测试。生成 REG 报告，更新台账，将报告提交到原修复 PR 分支。全部通过后标记 `VERIFIED`，失败或缺少条件时记录对应结果与证据。
4. **继续修复或人工合并**。Arena 读取最新 REG，在原 PR 分支继续修复。连续三次失败后等待人工判断。回归通过后交用户审查合并。

## 日常短指令

### 本地 Codex / Claude Code

> 请严格按照 AGENTS.md 和 reports/validation/README.md，执行当前所有尚未 VERIFIED 的 Bug 回归测试。根据结果更新 BUG-STATUS.md，生成回归报告；如果失败，将报告提交到对应修复 PR 分支。如果全部通过，整理待人工合并的问题清单。不要擅自合并 PR。

### Arena Agent Mode

> 请先读取 AGENTS.md、ARENA.md、reports/validation/README.md 和 BUG-STATUS.md。检查最新未解决的 REG 回归报告，按照原始 RUN 报告复现并分析失败原因，在当前对应修复 PR 分支继续修复，补充测试并更新原 PR。不要创建重复 PR，不要修改 main，也不要将问题标记为 VERIFIED。
