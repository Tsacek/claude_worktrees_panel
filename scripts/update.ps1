# Updates the installed plugin from its marketplace; the panel's Update button runs it. With only the
# desktop app installed, claude is not on PATH, so the claude.exe that started this script is used.
$parentId = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
$parent = Get-Process -Id $parentId -ErrorAction SilentlyContinue
$claude = if ($parent -and $parent.ProcessName -eq 'claude') { $parent.Path } else { (Get-Command claude -ErrorAction SilentlyContinue).Source }
if (-not $claude) {
    [Console]::Error.WriteLine('claude was not found. Run in a terminal: claude plugin update worktrees-panel@claude-worktrees-panel')
    exit 1
}

# The marketplace first: the update reads the version its local copy names.
$steps = @(
    @('plugin', 'marketplace', 'update', 'claude-worktrees-panel'),
    @('plugin', 'update', 'worktrees-panel@claude-worktrees-panel')
)
foreach ($step in $steps) {
    $out = (& $claude @step 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        [Console]::Error.WriteLine($out)
        exit 1
    }
    $out
}
