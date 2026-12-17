# Opens a changed file's diff against HEAD in VS Code. The HEAD version goes to a temp file named after
# it, extension kept so the editor highlights it; -NoOpen prints that file's path instead of opening.
param(
    [Parameter(Mandatory = $true)][string]$Dir,
    # Relative to Dir, as git status prints it.
    [Parameter(Mandatory = $true)][string]$File,
    [switch]$NoOpen
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'config.ps1')
if (-not $NoOpen -and -not (Get-Command code -ErrorAction SilentlyContinue)) {
    [Console]::Error.WriteLine('code (VS Code) is not on the PATH')
    exit 1
}

# Diffs left open stay readable for a day; older temp copies go.
$diffRoot = Join-Path $env:TEMP 'worktrees-panel\diff'
Get-ChildItem -LiteralPath $diffRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

$tempDir = Join-Path $diffRoot ([IO.Path]::GetRandomFileName())
[void](New-Item -ItemType Directory -Force -Path $tempDir)
$temp = Join-Path $tempDir ([IO.Path]::GetFileNameWithoutExtension($File) + '.HEAD' + [IO.Path]::GetExtension($File))

# The blob's bytes as they are: PowerShell's own redirection would decode and re-encode them.
$psi = New-Object System.Diagnostics.ProcessStartInfo $git
$psi.Arguments = "show `"HEAD:$($File.Replace('\', '/'))`""
$psi.WorkingDirectory = $Dir
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$p = [Diagnostics.Process]::Start($psi)
$err = $p.StandardError.ReadToEndAsync()
$fs = [IO.File]::Create($temp)
try { $p.StandardOutput.BaseStream.CopyTo($fs) } finally { $fs.Dispose() }
$p.WaitForExit()
if ($p.ExitCode -ne 0) {
    Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    [Console]::Error.WriteLine("git show HEAD:$File failed: $(($err.Result -replace '\s+', ' ').Trim())")
    exit 1
}

if ($NoOpen) { Write-Output $temp; return }
& code --diff $temp (Join-Path $Dir $File)
exit $LASTEXITCODE
