# Arena Agent Mode 云端修复规则

## 开工前

1. 阅读 [AGENTS.md](AGENTS.md)、[验证规范](reports/validation/README.md) 和 [Bug 台账](reports/validation/BUG-STATUS.md)。
2. 阅读最新 [RUN 测试报告](reports/validation/test-runs/) 和 [REG 回归报告](reports/validation/regression/)（如有），以及相关 GitHub PR 和修复分支最新提交。确认分支、完整 SHA 和本次处理的 Bug ID。

## 修复与交接

1. 找到目标 Bug 最新仍未解决的 `FAIL` 或 `BLOCKED` REG 记录。首次修复、尚无 REG 时，从台账中的待处理 Bug 及其 RUN 开始。
2. 查找对应的原始 RUN 和缺陷详情。确认原始 Bug ID、复现步骤、预期、实际和验收标准，核对本次失败是否属于同一缺陷。
3. 依据证据分析根因，实施最小必要修改，尽可能增加能防止复发的自动化测试。每个 PR 只处理明确相关的问题，禁止顺手重构。
4. 执行当前分支实际支持的构建和测试命令。默认按 [验证规范命令](reports/validation/README.md#测试命令) 执行，记录运行环境、命令、退出码、结果及覆盖边界。
5. 在台账和 PR 中关联 Bug ID、原始 RUN、最新 REG（如有）、根因、修改文件、测试结果和完整修复 SHA。有修复证据时登记 `FIXED`，交本地执行 Windows 回归。
6. 首次修复在独立分支创建 PR，后续在原分支更新原 PR。发现本地新增报告提交时先纳入分支最新变更，再继续修复。

## 限制

- 禁止直接修改或推送 `main`，禁止重复创建同一问题的 PR。
- 云端构建和测试结果仅作为云端证据。Arena 不得标记 `VERIFIED`，不得把云端通过写成 Windows 回归通过。
- 禁止删除或覆盖原始报告、擅自关闭未解决的问题，或在缺乏证据时宣称修复。无法复现、缺少环境或测试条件不足以确认修复时，登记 `BLOCKED`，注明已尝试的步骤、缺少的条件和恢复所需信息。
- 同一 Bug 连续三次修复回归失败后，停止自动修复，汇报原 PR、相关 REG 和当前阻碍，等待人工决定。
