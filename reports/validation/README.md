# Windows 本地验证与报告

[公共协作规则](../../AGENTS.md) · [Arena 修复规则](../../ARENA.md) · [Bug 台账](BUG-STATUS.md)

## 目录与编号

```text
reports/
└── validation/
    ├── README.md
    ├── BUG-STATUS.md
    ├── test-runs/
    │   └── RUN-001/
    │       ├── test-report.md
    │       └── logs/
    └── regression/
        └── REG-001.md
```

- `RUN-001`、`RUN-002` 等用于首次测试和独立的后续全量验证，每次新建 `test-runs/RUN-xxx/test-report.md`，可附 `defects.md`、脱敏日志及其他证据。
- `REG-001`、`REG-002` 等用于修复 PR 的本地回归，每次新建 `regression/REG-xxx.md`。同一报告覆盖多个 Bug 时，逐项记录结果和原始 RUN。附加证据可放在同目录的 `REG-xxx-logs/`。
- `BUG-001`、`BUG-002` 等用于独立缺陷。同一缺陷跨测试、修复和回归沿用首次编号。
- 三类编号分别递增，各自全仓唯一。分配前检查已有文件、台账及正在交接的相关分支或 PR。提交前核对是否撞号，撞号只调整本轮尚未交接的新记录及其引用。历史报告及编号保留原样。旧规范中的 `regression/BUG-xxx/RUN-xxx/` 属于历史路径，新增修复回归使用 REG。

## 测试命令

在真实 Windows 环境从仓库根目录执行。先确认干净的被测工作区、目标分支与完整 SHA，并记录 PowerShell 或 cmd 版本及 Node.js、npm 版本。

```powershell
git status --short --branch
git rev-parse HEAD
node --version
npm --version
npm ci
npm run build
npm test
```

`npm ci`、`npm run build`、`npm test` 与仓库 CI 一致。依赖已按当前锁文件安装时可复用并记录。按原始缺陷步骤执行必要的 CLI、MCP 或实际 Agent 客户端检查。用到 `npm run clean` 时，将其作为相关缺陷的复现命令记录，详见 [BUG-001](test-runs/RUN-001/defects.md#bug-001)。自动化构建和测试不能代替 Windows 实测。

## RUN 报告字段

- RUN 编号、测试时间及时区，操作系统和版本，Shell、Node.js、npm 版本及相关客户端版本。
- Git 分支及完整被测 SHA，测试范围和执行命令。逐项记录执行时间、退出码（如适用）、预期、实际结果和 `PASS` / `FAIL` / `BLOCKED`。
- 本轮结论、日志或证据位置。记录发现的问题及其 Bug ID，链接台账和复现、验收详情。

## REG 报告字段

- REG 编号、回归时间及环境（与 RUN 同口径）、原始 RUN 编号和对应 Bug ID，链接原始报告及验收标准。
- 修复 PR 地址、修复分支、完整修复 SHA 和完整被测 SHA。两者不同时记录原因。生成报告的提交 SHA 不作为被测 SHA。
- 原始复现步骤及验收标准，执行的命令和退出码，实际表现及证据位置。
- 回归结果、自动化测试结果（含新增测试和完整 `npm test`）、构建结果、Windows 实测结果、每个 Bug 的 `PASS` / `FAIL` / `BLOCKED` 及后续处理建议。未执行项注明原因。

## 结果与 GitHub 交接

- `PASS` 表示必测项均完成且符合预期。修复回归还需通过原始复现和验收、构建及完整测试。
- `FAIL` 表示执行后发现至少一项实质失败。记录失败项及任何受阻项。原缺陷仍存在时恢复 `OPEN`，独立的新问题分配新 Bug ID。
- `BLOCKED` 表示缺少修复提交、环境或其他必要条件，无法给出通过结论且无实测失败证据。记录缺项、已完成的检查和下一步。日常回归先核对尚未 `VERIFIED` 的条目。没有可回归修复的在处理清单注明阻塞原因，保留原台账状态，已明确决定不修复的记录 `WONTFIX` 决策，需要恢复回归时由用户重新开启。
- 初次 RUN 仅提交本轮新增报告、必要的台账更新及脱敏证据，按仓库权限交接到 GitHub。允许直接提交报告时可用 `main`，受分支保护时使用报告分支和指向 `main` 的 PR。
- 任何已执行的 PR 回归均新建 REG，并将报告和台账更新提交到对应修复 PR 分支。按 [台账状态规则](BUG-STATUS.md#状态定义) 更新状态。回归通过的 PR 交用户审查合并。
