# Bug 状态台账

报告格式与提交流程见 [Windows 验证规范](README.md)。首次验证见 [RUN-001](test-runs/RUN-001/test-report.md)。

| Bug ID 和标题 | 严重程度 | 模块 | 当前状态 | 首次发现 | 修复 PR / SHA / 最近 REG |
| --- | --- | --- | --- | --- | --- |
| [BUG-001 · Windows 默认 cmd 下 npm clean 无法执行](test-runs/RUN-001/defects.md#bug-001) | Medium | 安装与发布 | OPEN | RUN-001 |  |
| [BUG-002 · 记忆全损坏时 CLI 将解析错误显示为空结果](test-runs/RUN-001/defects.md#bug-002) | Medium | Memory / CLI | OPEN | RUN-001 |  |
| [BUG-003 · Task 接受带无效后缀的进度输入](test-runs/RUN-001/defects.md#bug-003) | Low | Task / CLI | OPEN | RUN-001 |  |
| [BUG-004 · Task 通过 update 取消后保留领取人](test-runs/RUN-001/defects.md#bug-004) | Medium | Task | OPEN | RUN-001 |  |
| [BUG-005 · Handoff 更新状态时覆盖 frontmatter 损坏的当前快照](test-runs/RUN-001/defects.md#bug-005) | Medium | Handoff | OPEN | RUN-001 |  |
| [BUG-006 · Handoff 对合法 Markdown 叙述静默截断二级标题以下的内容](test-runs/RUN-001/defects.md#bug-006) | Medium | Handoff | OPEN | RUN-001 |  |
| [BUG-007 · Handoff 空清单变为含人类占位符的业务数据](test-runs/RUN-001/defects.md#bug-007) | Low | Handoff | OPEN | RUN-001 |  |
| [BUG-008 · 不同所有者可同时获得同一目标的活动锁](test-runs/RUN-001/defects.md#bug-008) | High | Lock | OPEN | RUN-001 |  |
| [BUG-009 · Lock 查不到同一 Windows 文件的大小写或分隔符变体](test-runs/RUN-001/defects.md#bug-009) | Medium | Lock / Windows | OPEN | RUN-001 |  |
| [BUG-010 · MCP 接受 jsonrpc 版本无效的请求](test-runs/RUN-001/defects.md#bug-010) | Low | MCP / JSON-RPC | OPEN | RUN-001 |  |
| [BUG-011 · install-hooks 重跑改写脚本](test-runs/RUN-001/defects.md#bug-011) | Low | Hooks 安装 | OPEN | RUN-001 |  |
| [BUG-012 · PowerShell 5.1 下中文根目录被当作乱码路径](test-runs/RUN-001/defects.md#bug-012) | High | Windows Hooks | OPEN | RUN-001 |  |
| [BUG-013 · Claude Code 未执行安装生成的 SessionStart](test-runs/RUN-001/defects.md#bug-013) | High | Claude Code Hooks | OPEN | RUN-001 |  |
| [BUG-014 · Codex 未发现安装生成的三个 Hooks](test-runs/RUN-001/defects.md#bug-014) | High | Codex Hooks | OPEN | RUN-001 |  |
| [BUG-015 · Codex 安装忽略显式 CODEX_HOME](test-runs/RUN-001/defects.md#bug-015) | Medium | Codex 配置定位 | OPEN | RUN-001 |  |
| [BUG-016 · 强制结束写入进程后下一次写入未清理遗留临时文件](test-runs/RUN-001/defects.md#bug-016) | Low | Memory / Windows | OPEN | RUN-001 |  |
| [BUG-017 · 临时文件被 Windows 句柄占用时，更新失败并删除原记忆](test-runs/RUN-001/defects.md#bug-017) | High | Memory / Windows | OPEN | RUN-001 |  |

## 状态定义

| 状态 | 含义 |
| --- | --- |
| OPEN | 已发现，等待修复。修复回归仍失败时恢复此状态。 |
| INVESTIGATING | 正在分析。 |
| FIXED | Arena 已在修复 PR 提交修复和测试证据，等待本地 Windows 回归。 |
| VERIFIED | 本地 Windows 回归全部通过。由本地 Agent 登记 REG 和被测 SHA。 |
| BLOCKED | 缺少测试或修复条件。记录阻塞原因和恢复条件。 |
| WONTFIX | 用户明确决定不修复。记录决定及原因。 |

同一 Bug 按不同修复尝试统计连续 Windows 回归 `FAIL`，同一修复的重复运行或仅提交报告不重复计数。`BLOCKED` 不计入失败次数，也不清零。达到三次时在备注记录人工介入及相关 REG，并暂停该 Bug 的自动修复。计数在通过 Windows 回归后结束。

## 单条 Bug 字段

新增 Bug 时分配编号、加入上方索引，并用下方字段登记详情。字段可链接到原始 RUN 或缺陷详情。既有 Bug 保留原始详情链接，在安排修复或回归时补记 PR、SHA 和 REG。暂缺的字段可留空。

```markdown
### BUG-<编号> · <标题>

- 严重程度
- 所属模块
- 首次发现的 RUN 编号及链接
- 问题描述
- 复现步骤
- 预期结果
- 实际结果
- 验收标准
- 根因
- 修复 PR
- 修复 SHA
- 最近一次 REG 编号及链接
- 当前状态（同步索引）
- 备注（如阻塞原因、连续失败次数或人工决定）
```
