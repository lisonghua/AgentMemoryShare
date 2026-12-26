param([string]$Cli,[string]$Fixture)
$state = ('第一段内容', '', '## 风险记录', '', '需要保持此段') -join [char]10
& node $Cli handoff create --agent codex --state $state --root $Fixture
exit $LASTEXITCODE
