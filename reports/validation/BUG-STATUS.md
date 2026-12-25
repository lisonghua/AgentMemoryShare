# Bug 状态台账

状态定义与回归关闭条件见 [验证流程](README.md)。首次验证见 [RUN-001](test-runs/RUN-001/test-report.md)。

| Bug | 严重程度 | 模块 | 状态 | 首次发现 | 修复提交 / 回归 |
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
