# Finds the git-ignored folders of a worktree that look like build output, for repositories with no
# buildDirs config. Prints a JSON array of { path, bytes }: paths relative to the worktree with forward
# slashes, 1 MB and up, the biggest 30 first. Junctions and symlinks are never followed nor counted.
param([Parameter(Mandatory = $true)][string]$Path)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
# Folder names go to git on stdin as UTF-8. PowerShell 5.1 starts what it pipes to a native command
# with the console input encoding's BOM, which would spoil the first name.
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $OutputEncoding
. (Join-Path $PSScriptRoot 'config.ps1')

# Progress for the panel: "@progress <done> <total> <what>" lines on stderr, read as they come.
function Write-Step([int]$Done, [int]$Total, [string]$Text) {
    [Console]::Error.WriteLine("@progress $Done $Total $Text")
}

# Bytes under a folder, links not followed, as sizes.ps1 counts them.
function Get-DirBytes([string]$Dir) {
    $bytes = [int64]0
    $stack = New-Object System.Collections.Generic.Stack[IO.DirectoryInfo]
    $stack.Push([IO.DirectoryInfo]::new($Dir))
    while ($stack.Count -gt 0) {
        $d = $stack.Pop()
        try {
            foreach ($e in $d.EnumerateFileSystemInfos()) {
                if (($e.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
                if ($e -is [IO.DirectoryInfo]) { $stack.Push($e) } else { $bytes += $e.Length }
            }
        } catch { }
    }
    return $bytes
}

if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
    [Console]::Error.WriteLine("not a folder: $Path")
    exit 1
}
$root = (Resolve-Path -LiteralPath $Path).ProviderPath
$names = @{}
foreach ($n in 'node_modules', 'bin', 'obj', '.bin', '.build', 'target', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', '.next', '.gradle', '.vs', 'packages', 'coverage', '.tox') { $names[$n] = $true }
$maxDepth = 4

Write-Step 0 1 'looking for build folders'
# Folders named like build output are kept when git ignores them. A tracked one ("packages" in a
# monorepo, a "build" of scripts) is source: the walk goes on inside it in the next round.
$found = New-Object System.Collections.Generic.List[string]
$todo = @(@{ rel = ''; depth = 0 })
while ($todo.Count -gt 0) {
    $hits = New-Object System.Collections.Generic.List[object]
    $stack = New-Object System.Collections.Generic.Stack[object]
    foreach ($t in $todo) { $stack.Push($t) }
    while ($stack.Count -gt 0) {
        $t = $stack.Pop()
        $dir = if ($t.rel) { Join-Path $root $t.rel } else { $root }
        try {
            foreach ($d in [IO.DirectoryInfo]::new($dir).EnumerateDirectories()) {
                if (($d.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $d.Name -eq '.git') { continue }
                $item = @{ rel = $(if ($t.rel) { "$($t.rel)/$($d.Name)" } else { $d.Name }); depth = $t.depth + 1 }
                if ($names.ContainsKey($d.Name)) { $hits.Add($item) } elseif ($item.depth -lt $maxDepth) { $stack.Push($item) }
            }
        } catch { }
    }
    # NUL-separated both ways: PowerShell ends each line it pipes with CRLF, and git keeps the CR.
    $ignored = @{}
    if ($hits.Count -gt 0) {
        $out = ((@($hits | ForEach-Object { $_.rel }) -join "`0") + "`0") | & $git -C $root check-ignore --stdin -z 2>$null
        foreach ($l in ("$out" -split "`0")) { if ($l) { $ignored[$l] = $true } }
    }
    $todo = @(foreach ($h in $hits) { if ($ignored.ContainsKey($h.rel)) { $found.Add($h.rel) } elseif ($h.depth -lt $maxDepth) { $h } })
}

$i = 0
$items = foreach ($rel in $found) {
    Write-Step $i $found.Count $rel
    $i++
    $bytes = Get-DirBytes (Join-Path $root $rel)
    if ($bytes -ge 1MB) { [pscustomobject]@{ path = $rel; bytes = $bytes } }
}
Write-Step 1 1 'done'
ConvertTo-Json -InputObject ([object[]]@($items | Sort-Object bytes -Descending | Select-Object -First 30)) -Compress
