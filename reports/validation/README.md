# Windows 本地验证

## 编号和提交

每轮测试使用一个未使用的递增编号（如 `RUN-001`）。首次与后续全量测试放在 `test-runs/RUN-xxx/`，单缺陷回归放在 `regression/BUG-xxx/RUN-xxx/`，编号在两个目录间共用。报告保留被测 Commit SHA、环境、命令、实际时间、退出码、结果和脱敏日志。旧报告保留原样。

首次发现或重现的新缺陷登记到 [BUG-STATUS.md](BUG-STATUS.md)。重复症状经确认属于同一缺陷时沿用原 BUG 编号。每次报告只提交本轮新增报告、必要的台账变更及脱敏证据。优先推送到 GitHub `main`。如受分支保护，使用报告分支和指向 `main` 的 PR。GitHub 保存交接和后续修复链接。

## 状态定义

| 状态 | 含义 |
| --- | --- |
| OPEN | 等待修复 |
| INVESTIGATING | Arena 正在分析 |
| FIXED | Arena 已提交代码，尚未通过本地回归 |
| VERIFIED | 本地 Windows 回归已通过 |
| BLOCKED | 缺少复现条件或依赖，台账记录原因 |
| WONTFIX | 已明确决定不修复，台账记录原因 |

## 职责与关闭条件

本地 Agent 在 Windows 上执行用例，记录预期、实际结果、日志和验收标准，并验证 Arena 提交的修复。Arena Agent 通过 GitHub 接收报告，分析和修复缺陷，关联 BUG 编号与修复 Commit 或 PR，然后将状态更新为 `FIXED`。

本地 Agent 使用新的 RUN 编号，在修复提交上重新执行原复现步骤及相关回归用例。只有实测满足验收标准后，才把台账标记为 `VERIFIED`，并在台账链接回归报告和修复提交。回归仍失败时附证据并恢复 `OPEN`，缺少条件时说明原因并标记 `BLOCKED`。
