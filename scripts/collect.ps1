# Collects the state of every git worktree of a repository as JSON on stdout:
# push state, PR (Azure DevOps or GitHub, read off the origin URL), merged-into-base, line counts
# since branch-off, and the Claude desktop app sessions that run in each worktree.
# Git runs sequentially (parallel git calls contend and run slower here);
# the PR lookups run in parallel beside it.
param(
    [Parameter(Mandatory = $true)][string]$Repo,
    # Empty: the config's "base", else the remote's default branch.
    [string]$Base = '',
    [switch]$Fetch,
    # A worktree's path: only that one is read, for a row's Refresh. The cache keeps its other entries.
    [string]$Only = ''
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$warnings = New-Object System.Collections.Generic.List[string]
$utf8 = New-Object System.Text.UTF8Encoding($false)
. (Join-Path $PSScriptRoot 'config.ps1')

$config = [pscustomobject]@{}
try { $config = Read-PanelConfig $Repo } catch { $warnings.Add($_.Exception.Message) }

# Progress for the panel: "@progress <done> <total> <what>" lines on stderr, read as they come.
function Write-Step([int]$Done, [int]$Total, [string]$Text) {
    [Console]::Error.WriteLine("@progress $Done $Total $Text")
}

function Get-NormPath([string]$p) {
    if (-not $p) { return '' }
    return $p.Replace('/', '\').TrimEnd('\').ToLowerInvariant()
}

function Invoke-Git([string]$Dir, [string[]]$GitArgs) {
    $o = & $git -C $Dir @GitArgs 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return $o
}

# The newest commits of a range as "<hash>\t<subject>" lines, cached by the range's commit pair.
$listMax = 20
# Changed files listed per worktree: a commit from the panel takes only listed ones. The snapshot is
# stored whole (4 MiB at most), and one worktree can have tens of thousands of changes.
$fileMax = 100
function Get-CommitLog([string]$Dir, [string]$Range, [string]$Key) {
    $k = if ($Key) { "log:$Key" } else { '' }
    $lines = if ($k) { $statCache[$k] } else { $null }
    # Older runs saved a list's own properties in its place; such an entry is asked again.
    if ($lines -isnot [array]) { $lines = $null }
    if (-not $lines) {
        $lines = @(Invoke-Git $Dir @('log', "-n$listMax", '--format=%h%x09%s', $Range) | Where-Object { $_ })
        if ($k -and $lines.Count) { $statCache[$k] = [object[]]$lines }
    }
    if ($k) { $usedKeys[$k] = $true }
    # The comma keeps a one-line log a list: a function's output is unrolled, and one line becomes a string.
    return ,[object[]]@($lines)
}

function Read-ShortStat($lines) {
    $r = @{ files = 0; ins = 0; del = 0 }
    $s = ($lines | Out-String)
    if ($s -match '(\d+) files? changed') { $r.files = [int]$Matches[1] }
    if ($s -match '(\d+) insertions?') { $r.ins = [int]$Matches[1] }
    if ($s -match '(\d+) deletions?') { $r.del = [int]$Matches[1] }
    return $r
}

if ($Fetch) {
    Write-Step 0 1 'fetching origin'
    # Never block on a credential prompt: this runs in the background.
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'never'
    & git -C $Repo fetch origin --prune --quiet 2>$null
    if ($LASTEXITCODE -ne 0) { $warnings.Add('git fetch failed (VPN / conditional access?); showing local refs') }
}

if (-not $Base) { $Base = Get-ConfigText $config 'base' }
if (-not $Base) {
    $head = & $git -C $Repo symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>$null
    $Base = if ($LASTEXITCODE -eq 0 -and $head) { ([string]$head) -replace '^origin/', '' } else { 'main' }
}
$baseRef = "origin/$Base"
# The base's commit keys the cached merge-bases: it moves only when origin is fetched.
$baseTip = [string](& $git -C $Repo rev-parse --verify --quiet "$baseRef^{commit}" 2>$null)
if ($LASTEXITCODE -ne 0) {
    $baseRef = $Base
    $baseTip = [string](& $git -C $Repo rev-parse --verify --quiet "$Base^{commit}" 2>$null)
}
$provider = Get-PrProvider ([string](& $git -C $Repo remote get-url origin 2>$null)) $config

# Remote branches and local branch commit times, once.
$remoteHeads = @{}
foreach ($line in (Invoke-Git $Repo @('for-each-ref', '--format=%(refname:lstrip=3) %(objectname)', 'refs/remotes/origin'))) {
    $parts = $line -split ' ', 2
    if ($parts.Count -eq 2) { $remoteHeads[$parts[0]] = $parts[1] }
}

# Worktrees.
$worktrees = New-Object System.Collections.Generic.List[object]
$cur = $null
foreach ($line in (Invoke-Git $Repo @('worktree', 'list', '--porcelain'))) {
    if ($line -like 'worktree *') {
        if ($cur) { $worktrees.Add($cur) }
        $cur = @{ path = $line.Substring(9).Replace('/', '\'); head = ''; branch = ''; detached = $false; prunable = $false }
    } elseif ($line -like 'HEAD *') { $cur.head = $line.Substring(5) }
    elseif ($line -like 'branch *') { $cur.branch = $line.Substring(7) -replace '^refs/heads/', '' }
    elseif ($line -eq 'detached') { $cur.detached = $true }
    elseif ($line -like 'prunable*') { $cur.prunable = $true }
}
if ($cur) { $worktrees.Add($cur) }
$mainPath = if ($worktrees.Count -gt 0) { Get-NormPath $worktrees[0].path } else { '' }
if ($Only) { $worktrees = @($worktrees | Where-Object { (Get-NormPath $_.path) -eq (Get-NormPath $Only) }) }
# One step per worktree, then one for the PR answers.
$stepTotal = $worktrees.Count + 1
Write-Step 0 $stepTotal 'reading branches and sessions'

# Commits ahead of / behind the base and the last commit time of every checked-out branch, in one call.
$branchInfo = @{}
$patterns = @($worktrees | Where-Object { $_.branch } | ForEach-Object { "refs/heads/$($_.branch)" })
if ($patterns.Count -gt 0) {
    $fmt = "--format=%(refname:lstrip=2)|%(committerdate:unix)|%(ahead-behind:$baseRef)"
    foreach ($line in (Invoke-Git $Repo (@('for-each-ref', $fmt) + $patterns))) {
        $p = $line -split '\|'
        if ($p.Count -lt 3) { continue }
        $ab = $p[2] -split ' '
        $branchInfo[$p[0]] = @{ time = [int64]$p[1] * 1000; ahead = [int]$ab[0]; behind = [int]$ab[1] }
    }
}

# PR access and the PR lookups, started first so they overlap the git work. One test call says why PR
# status is unavailable, so the panel can tell the person how to fix it. Issue kinds: no-token, no-gh,
# unauthorized (expired, revoked, signed out), forbidden (conditional access, VPN), unreachable, error.
$prIssue = $null
$auth = $null
$lookup = $null

function Get-ErrorText($err) {
    $msg = [string]$err.Exception.Message
    if ($err.ErrorDetails -and $err.ErrorDetails.Message) { $msg = [string]$err.ErrorDetails.Message }
    $msg = ($msg -replace '\s+', ' ').Trim()
    if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) }
    return $msg
}

$adoLookup = {
    param($branch, $auth, $provider)
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ref = [uri]::EscapeDataString("refs/heads/$branch")
    $u = "$($provider.api)/pullrequests?searchCriteria.sourceRefName=$ref&searchCriteria.status=all&`$top=10&api-version=7.1"
    try {
        $r = Invoke-RestMethod -Uri $u -Headers @{ Authorization = $auth } -TimeoutSec 20
    } catch {
        return [pscustomobject]@{ error = $_.Exception.Message }
    }
    $all = @($r.value)
    if ($all.Count -eq 0) { return $null }
    # Prefer an active PR, then the newest one.
    $pick = $all | Where-Object { $_.status -eq 'active' } | Select-Object -First 1
    if (-not $pick) { $pick = $all | Sort-Object creationDate -Descending | Select-Object -First 1 }
    $review = ''; $checks = ''; $conflicts = $false
    if ($pick.status -eq 'active') {
        $votes = @(foreach ($v in $pick.reviewers) { [int]$v.vote })
        $required = @(foreach ($v in $pick.reviewers) { if ($v.isRequired -and [int]$v.vote -eq 0) { $v } })
        $review = if (@($votes | Where-Object { $_ -lt 0 }).Count) { 'changes' }
            elseif ($required.Count -or -not @($votes | Where-Object { $_ -ne 0 }).Count) { 'waiting' }
            else { 'approved' }
        $conflicts = [string]$pick.mergeStatus -eq 'conflicts'
        # Build and status policies only. A failed call (the token may not read policies) leaves checks unknown.
        $types = '0609b952-1397-4640-95ec-e00a01b2c241', 'cbdc66da-9728-4af8-aada-9a5a32e4a226'
        $art = [uri]::EscapeDataString("vstfs:///CodeReview/CodeReviewId/$($pick.repository.project.id)/$($pick.pullRequestId)")
        try {
            $ev = Invoke-RestMethod -Uri "$($provider.api -replace '/git/repositories/[^/]+$', '')/policy/evaluations?artifactId=$art&api-version=7.1-preview.1" -Headers @{ Authorization = $auth } -TimeoutSec 20
            $st = @(foreach ($e in $ev.value) { if ($types -contains [string]$e.configuration.type.id) { [string]$e.status } })
            $checks = if ($st -contains 'rejected' -or $st -contains 'broken') { 'failing' }
                elseif ($st -contains 'queued' -or $st -contains 'running') { 'pending' }
                elseif ($st -contains 'approved') { 'passing' } else { '' }
        } catch { }
    }
    return [pscustomobject]@{
        id         = [int]$pick.pullRequestId
        title      = [string]$pick.title
        status     = [string]$pick.status
        draft      = [bool]$pick.isDraft
        url        = "$($provider.web)/pullrequest/$($pick.pullRequestId)"
        target     = ([string]$pick.targetRefName) -replace '^refs/heads/', ''
        lastSource = [string]$pick.lastMergeSourceCommit.commitId
        review     = $review
        checks     = $checks
        conflicts  = $conflicts
    }
}

# GitHub through the gh CLI and its own sign-in; states are mapped to the Azure DevOps words.
$ghLookup = {
    param($branch, $auth, $provider)
    $out = & gh pr list -R $provider.api --head $branch --state all --limit 10 --json number,title,state,isDraft,url,baseRefName,headRefOid,createdAt,reviewDecision,statusCheckRollup,mergeable 2>$null
    if ($LASTEXITCODE -ne 0) { return [pscustomobject]@{ error = "gh pr list failed (exit $LASTEXITCODE)" } }
    # PowerShell 5.1 emits a JSON array as one object: assign first, then wrap.
    $parsed = ($out | Out-String) | ConvertFrom-Json
    $all = @($parsed)
    if ($all.Count -eq 0) { return $null }
    $pick = $all | Where-Object { $_.state -eq 'OPEN' } | Select-Object -First 1
    if (-not $pick) { $pick = $all | Sort-Object createdAt -Descending | Select-Object -First 1 }
    $status = switch ([string]$pick.state) { 'OPEN' { 'active' } 'MERGED' { 'completed' } default { 'abandoned' } }
    $review = ''; $checks = ''; $conflicts = $false
    if ($status -eq 'active') {
        $review = switch ([string]$pick.reviewDecision) { 'APPROVED' { 'approved' } 'CHANGES_REQUESTED' { 'changes' } 'REVIEW_REQUIRED' { 'waiting' } default { '' } }
        # A CheckRun has a status and, once completed, a conclusion; a StatusContext has a state.
        $words = @(foreach ($c in $pick.statusCheckRollup) { if ($c.state) { [string]$c.state } elseif ([string]$c.status -ne 'COMPLETED') { 'PENDING' } else { [string]$c.conclusion } })
        $failed = @($words | Where-Object { $_ -in 'FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE' })
        $checks = if ($failed.Count) { 'failing' }
            elseif ($words -contains 'PENDING' -or $words -contains 'EXPECTED') { 'pending' }
            elseif ($words.Count) { 'passing' } else { '' }
        $conflicts = [string]$pick.mergeable -eq 'CONFLICTING'
    }
    return [pscustomobject]@{
        id         = [int]$pick.number
        title      = [string]$pick.title
        status     = $status
        draft      = [bool]$pick.isDraft
        url        = [string]$pick.url
        target     = [string]$pick.baseRefName
        lastSource = [string]$pick.headRefOid
        review     = $review
        checks     = $checks
        conflicts  = $conflicts
    }
}

if ($provider.kind -eq 'ado') {
    try {
        if (-not ('WtPanelCredMan' -as [type])) {
            Add-Type -Language CSharp -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public class WtPanelCredMan {
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr credPtr);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr cred);
  [StructLayout(LayoutKind.Sequential)]
  struct CREDENTIAL { public int Flags; public int Type; public IntPtr TargetName; public IntPtr Comment;
    public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public IntPtr TargetAlias; public IntPtr UserName; }
  public static string Read(string target) { IntPtr p; if (!CredRead(target,1,0,out p)) return null;
    var c=(CREDENTIAL)Marshal.PtrToStructure(p,typeof(CREDENTIAL));
    string s=Marshal.PtrToStringUni(c.CredentialBlob,c.CredentialBlobSize/2); CredFree(p); return s; }
}
'@
        }
        $pat = [WtPanelCredMan]::Read($provider.tokenName)
        if ($pat) { $auth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes(":$pat")) }
    } catch { }

    if (-not $auth) {
        $prIssue = [pscustomobject]@{ kind = 'no-token'; detail = "no token in Windows Credential Manager under $($provider.tokenName)" }
    } else {
        try {
            $probe = Invoke-WebRequest -Uri "$($provider.api)?api-version=7.1" -Headers @{ Authorization = $auth } -UseBasicParsing -TimeoutSec 20
            # A refused token can come back as 203 with a sign-in page instead of a 401.
            if ($probe.StatusCode -ne 200 -or -not ([string]$probe.Content).TrimStart().StartsWith('{')) {
                $prIssue = [pscustomobject]@{ kind = 'unauthorized'; detail = "HTTP $($probe.StatusCode), sign-in page instead of data" }
            }
        } catch {
            $resp = $_.Exception.Response
            $msg = Get-ErrorText $_
            if (-not $resp) { $prIssue = [pscustomobject]@{ kind = 'unreachable'; detail = $msg } }
            else {
                $code = [int]$resp.StatusCode
                $kind = if ($code -eq 401) { 'unauthorized' } elseif ($code -eq 403) { 'forbidden' } else { 'error' }
                $prIssue = [pscustomobject]@{ kind = $kind; detail = "HTTP $($code): $msg" }
            }
        }
    }
    if (-not $prIssue) { $lookup = $adoLookup }
} elseif ($provider.kind -eq 'github') {
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        $prIssue = [pscustomobject]@{ kind = 'no-gh'; detail = 'gh (the GitHub CLI) is not on the PATH' }
    } else {
        $st = & gh auth status --hostname github.com 2>&1
        if ($LASTEXITCODE -ne 0) {
            $msg = (($st | Out-String) -replace '\s+', ' ').Trim()
            if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) }
            $prIssue = [pscustomobject]@{ kind = 'unauthorized'; detail = $msg }
        } else {
            $lookup = $ghLookup
        }
    }
}

$pool = $null
$prJobs = @{}
if ($lookup) {
    $pool = [RunspaceFactory]::CreateRunspacePool(1, 8)
    $pool.Open()
    foreach ($wt in $worktrees) {
        # Merged branches are usually deleted on the remote, so every branch is asked about.
        if (-not $wt.branch -or (Get-NormPath $wt.path) -eq $mainPath -or $prJobs.ContainsKey($wt.branch)) { continue }
        $ps = [PowerShell]::Create()
        $ps.RunspacePool = $pool
        [void]$ps.AddScript($lookup).AddArgument($wt.branch).AddArgument($auth).AddArgument($provider)
        $prJobs[$wt.branch] = @{ ps = $ps; handle = $ps.BeginInvoke() }
    }
}

# Desktop app sessions, keyed by worktree path.
$sessionsByPath = @{}
$sessionRoot = Join-Path $env:LOCALAPPDATA 'Claude-Data'
$sessionFiles = @()
if (Test-Path $sessionRoot) {
    $sessionFiles = Get-ChildItem -Path $sessionRoot -Directory -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.FullName 'claude-code-sessions' } |
        Where-Object { Test-Path $_ } |
        ForEach-Object { Get-ChildItem -Path $_ -Recurse -File -Filter 'local_*.json' -ErrorAction SilentlyContinue }
}
foreach ($f in $sessionFiles) {
    try { $j = [IO.File]::ReadAllText($f.FullName) | ConvertFrom-Json } catch { continue }
    $p = $j.worktreePath
    if (-not $p) { $p = $j.cwd }
    $key = Get-NormPath $p
    if (-not $key) { continue }
    if (-not $sessionsByPath.ContainsKey($key)) { $sessionsByPath[$key] = New-Object System.Collections.Generic.List[object] }
    $sessionsByPath[$key].Add([pscustomobject]@{
        id           = [string]$j.sessionId
        title        = [string]$j.title
        archived     = [bool]$j.isArchived
        lastActivity = [int64]$(if ($j.lastActivityAt) { $j.lastActivityAt } else { 0 })
        turns        = [int]$(if ($j.completedTurns) { $j.completedTurns } else { 0 })
        waiting      = [bool]$j.interruptedAwaitingPerson
    })
}

# Answers that depend only on two commits are cached across runs: "<base>|<head>" holds the merge-base
# and the branch-off line counts, "r:<remote>|<head>" the counts behind and ahead of the remote branch.
# Without a fetch neither commit moves, so a background refresh asks git for neither. Each repository
# has its own file: a full scan keeps only the keys it used, which would drop every other repository's.
$cacheDir = Join-Path $env:LOCALAPPDATA 'claude-worktrees-panel'
$repoKey = [IO.Path]::GetFullPath($Repo).TrimEnd('\', '/').ToLowerInvariant()
$sha = [Security.Cryptography.SHA1]::Create()
$repoHash = (-join ($sha.ComputeHash($utf8.GetBytes($repoKey)) | ForEach-Object { $_.ToString('x2') })).Substring(0, 12)
$cachePath = Join-Path $cacheDir "stat-cache-$repoHash.json"
# The one file all repositories shared before.
Remove-Item -LiteralPath (Join-Path $cacheDir 'stat-cache.json') -Force -ErrorAction SilentlyContinue
$statCache = @{}
if (Test-Path $cachePath) {
    try {
        $cached = [IO.File]::ReadAllText($cachePath) | ConvertFrom-Json
        foreach ($p in $cached.PSObject.Properties) {
            # A commit log is cached as a list; reading its properties would give the list's own (Length, Rank...).
            if ($p.Value -is [array]) { $statCache[$p.Name] = [object[]]$p.Value; continue }
            $v = @{}
            foreach ($q in $p.Value.PSObject.Properties) { $v[$q.Name] = $q.Value }
            $statCache[$p.Name] = $v
        }
    } catch { }
}
$usedKeys = @{}

$rows = New-Object System.Collections.Generic.List[object]
foreach ($wt in $worktrees) {
    $dir = $wt.path
    Write-Step $rows.Count $stepTotal "git $(Split-Path $dir -Leaf)"
    $isMain = (Get-NormPath $dir) -eq $mainPath
    $row = [pscustomobject]@{
        path = $dir; name = (Split-Path $dir -Leaf); branch = $wt.branch; head = $wt.head
        detached = [bool]$wt.detached; main = [bool]$isMain
        status = ''; detail = ''; commits = 0; unpushed = 0; behindRemote = 0; behindBase = 0
        remote = $false; pr = $null; leftover = $false; orphans = $null; workItem = $null
        files = 0; ins = 0; del = 0; dirtyFiles = 0; dirtyIns = 0; dirtyDel = 0; lastCommit = [int64]0
        sessions = @(); log = @(); dirty = @()
    }
    $sess = $sessionsByPath[(Get-NormPath $dir)]
    if ($sess) { $row.sessions = [object[]]@($sess | Sort-Object lastActivity -Descending) }
    $rows.Add($row)

    if ($wt.prunable -or -not (Test-Path -LiteralPath $dir)) {
        $row.status = 'missing'
        # Prunable with the folder still there: a delete stopped partway and took the .git link with it.
        if (Test-Path -LiteralPath $dir) {
            $row.leftover = $true
            $row.detail = 'partly deleted: the .git link is gone, some files are left'
        } else {
            $row.detail = 'folder is gone (prunable)'
        }
        continue
    }

    # The commit worktree list reported: the cache keys name it, so git is asked about that same commit.
    $at = if ($wt.head) { $wt.head } else { 'HEAD' }
    $ck = if ($baseTip -and $wt.head) { "$baseTip|$($wt.head)" } else { '' }
    $st = if ($ck) { $statCache[$ck] } else { $null }
    $mb = if ($st -and $st.mb) { [string]$st.mb } else { Invoke-Git $dir @('merge-base', $at, $baseRef) }
    $bi = if ($wt.branch) { $branchInfo[$wt.branch] } else { $null }
    if ($bi) {
        $row.commits = $bi.ahead; $row.behindBase = $bi.behind; $row.lastCommit = $bi.time
    } elseif ($mb) {
        $c = (Invoke-Git $dir @('rev-list', '--left-right', '--count', "$baseRef...HEAD")) -split '\s+'
        if ($c.Count -ge 2) { $row.behindBase = [int]$c[0]; $row.commits = [int]$c[1] }
        $lc = Invoke-Git $dir @('log', '-1', '--format=%ct', 'HEAD')
        if ($lc) { $row.lastCommit = [int64]$lc * 1000 }
    }
    if ($mb) {
        if (-not $st -or -not $st.mb) {
            $st = Read-ShortStat (Invoke-Git $dir @('diff', '--shortstat', '--no-renames', '--ignore-submodules=all', $mb, $at))
            $st.mb = [string]$mb
            if ($ck) { $statCache[$ck] = $st }
        }
        if ($ck) { $usedKeys[$ck] = $true }
        $row.files = [int]$st.files; $row.ins = [int]$st.ins; $row.del = [int]$st.del
    }
    # The changed files themselves, as porcelain lines ("XY path"): the first ones, for the details.
    $porcelain = @(Invoke-Git $dir @('-c', 'core.quotePath=false', 'status', '--porcelain', '--ignore-submodules=all') | Where-Object { $_ })
    $row.dirtyFiles = $porcelain.Count
    $row.dirty = [object[]]@($porcelain | Select-Object -First $fileMax)
    if ($row.dirtyFiles -gt 0) {
        $ds = Read-ShortStat (Invoke-Git $dir @('diff', '--shortstat', '--no-renames', '--ignore-submodules=all', 'HEAD'))
        $row.dirtyIns = $ds.ins; $row.dirtyDel = $ds.del
    }

    if ($wt.branch) {
        $remoteTip = $remoteHeads[$wt.branch]
        if ($remoteTip) {
            $row.remote = $true
            $rk = if ($wt.head) { "r:$remoteTip|$($wt.head)" } else { '' }
            $rv = if ($rk) { $statCache[$rk] } else { $null }
            if (-not $rv) {
                $rc = (Invoke-Git $dir @('rev-list', '--left-right', '--count', "$remoteTip...$at")) -split '\s+'
                if ($rc.Count -ge 2) {
                    $rv = @{ behind = [int]$rc[0]; ahead = [int]$rc[1] }
                    if ($rk) { $statCache[$rk] = $rv }
                }
            }
            if ($rv) {
                if ($rk) { $usedKeys[$rk] = $true }
                $row.behindRemote = [int]$rv.behind; $row.unpushed = [int]$rv.ahead
            }
            if ($row.unpushed -gt 0) { $row.log = Get-CommitLog $dir "$remoteTip..$at" $rk }
        } else {
            $row.unpushed = $row.commits
            if ($row.unpushed -gt 0 -and $mb) { $row.log = Get-CommitLog $dir "$mb..$at" $ck }
        }
    } elseif ($wt.detached) {
        # Commits only this detached HEAD holds: on no branch and no remote. A failed count reads as "some".
        $n = Invoke-Git $dir @('rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes')
        $row.orphans = if ("$n" -match '^\d+$') { [int]$n } else { 1 }
    }
}

# Local branches no worktree has checked out, newest first, while the PR lookups finish. The commits a
# branch alone holds (on no remote, not in the base) come from one walk over them all: a rev-list per
# branch costs a git call each, seconds in a repository with a hundred branches.
$branches = @()
if (-not $Only) {
    Write-Step $worktrees.Count $stepTotal 'reading other branches'
    $skip = @{ $Base = $true }
    foreach ($wt in $worktrees) { if ($wt.branch) { $skip[$wt.branch] = $true } }
    $tips = @{}
    $fmt = "--format=%(refname:lstrip=2)%09%(objectname)%09%(committerdate:unix)%09%(upstream:short)%09%(upstream:track)%09%(ahead-behind:$baseRef)%09%(subject)"
    $all = foreach ($line in (Invoke-Git $Repo @('for-each-ref', $fmt, 'refs/heads'))) {
        $p = $line -split "`t", 7
        if ($p.Count -lt 7 -or $skip.ContainsKey($p[0])) { continue }
        $ahead = [int](($p[5] -split ' ')[0])
        $tips[$p[0]] = $p[1]
        [pscustomobject]@{
            name = $p[0]; lastCommit = [int64]$p[2] * 1000; subject = $p[6]; merged = $ahead -eq 0
            gone = [bool]$p[3] -and $p[4] -like '*gone*'; remote = $remoteHeads.ContainsKey($p[0]); ahead = $ahead; unique = 0
        }
    }
    $branches = @($all | Sort-Object lastCommit -Descending | Select-Object -First 300)
    if (@($branches | Where-Object { $_.ahead -gt 0 }).Count) {
        # Each line: a commit, then its parents.
        $parents = @{}
        foreach ($line in (Invoke-Git $Repo @('rev-list', '--parents', '--branches', '--not', '--remotes', $baseRef))) {
            $h = $line -split ' '
            $parents[$h[0]] = $h
        }
        foreach ($b in $branches) {
            $tip = $tips[$b.name]
            if ($b.ahead -eq 0 -or -not $parents.ContainsKey($tip)) { continue }
            $seen = New-Object 'System.Collections.Generic.HashSet[string]'
            $stack = New-Object 'System.Collections.Generic.Stack[string]'
            $stack.Push($tip)
            while ($stack.Count) {
                $h = $parents[$stack.Pop()]
                if (-not $seen.Add($h[0])) { continue }
                for ($i = 1; $i -lt $h.Count; $i++) { if ($parents.ContainsKey($h[$i])) { $stack.Push($h[$i]) } }
            }
            $b.unique = $seen.Count
        }
    }
}

# Collect the PRs, then decide each row's status.
Write-Step $worktrees.Count $stepTotal 'waiting for PR status'
$prErrors = 0
foreach ($row in $rows) {
    $job = if ($row.branch) { $prJobs[$row.branch] } else { $null }
    if ($job) {
        if (-not $job.ContainsKey('result')) {
            $job.result = @($job.ps.EndInvoke($job.handle)) | Select-Object -First 1
            $job.ps.Dispose()
        }
        $pr = $job.result
        if ($pr -and $pr.PSObject.Properties['error']) { $prErrors++; $pr = $null }
        $row.pr = $pr
    }
    if ($row.status -eq 'missing') { continue }
    $pr = $row.pr
    if ($row.main) {
        $row.status = 'main'
    } elseif ($row.detached) {
        $row.status = 'detached'
    } elseif ($pr -and $pr.status -eq 'completed') {
        $row.status = 'merged'
        if ($pr.lastSource -and $pr.lastSource -ne $row.head) {
            $n = Invoke-Git $row.path @('rev-list', '--count', "$($pr.lastSource)..HEAD")
            if ($n -and [int]$n -gt 0) { $row.status = 'merged+'; $row.detail = "$n commit(s) after the merged PR" }
        }
    } elseif ($pr -and $pr.status -eq 'active') {
        $row.status = 'pr'
    } elseif ($row.commits -eq 0) {
        $row.status = 'empty'
    } elseif ($row.remote -and $row.unpushed -eq 0) {
        $row.status = 'pushed'
    } elseif ($row.remote) {
        $row.status = 'ahead'
    } else {
        $row.status = 'local'
    }
    if ($pr -and $pr.status -eq 'abandoned') { $row.detail = "PR $($pr.id) abandoned" }
}
if ($pool) { $pool.Close() }
if ($prErrors -gt 0) { $prIssue = [pscustomobject]@{ kind = 'partial'; detail = "PR query failed for $prErrors branch(es)" } }

# The work item each branch names, on Azure DevOps: its link comes from the name, the rest from one call.
# A token without Work Items (Read) leaves title, state and type empty; an id with no item drops it.
if ($provider.kind -eq 'ado') {
    $wiIds = @()
    foreach ($row in $rows) {
        $id = if ($row.main -or -not $row.branch) { 0 } else { Get-WorkItemId $row.branch }
        if (-not $id) { continue }
        $row.workItem = [pscustomobject]@{ id = $id; url = "$($provider.home)/_workitems/edit/$id"; title = ''; state = ''; type = '' }
        $wiIds += $id
    }
    $wiIds = @($wiIds | Select-Object -Unique | Select-Object -First 200)
    if ($lookup -and $wiIds.Count) {
        $found = $null
        try {
            $r = Invoke-RestMethod -Uri "$($provider.api -replace '/git/repositories/[^/]+$', '')/wit/workitems?ids=$($wiIds -join ',')&fields=System.Title,System.State,System.WorkItemType&errorPolicy=omit&api-version=7.1" -Headers @{ Authorization = $auth } -TimeoutSec 20
            # A refused token can answer with a sign-in page: no value array, nothing known.
            if ($r.value -is [array]) {
                $found = @{}
                foreach ($w in $r.value) { if ($w) { $found[[int]$w.id] = $w.fields } }
            }
        } catch { }
        if ($null -ne $found) {
            foreach ($row in $rows) {
                $wi = $row.workItem
                if (-not $wi -or $wiIds -notcontains $wi.id) { continue }
                $f = $found[$wi.id]
                if (-not $f) { $row.workItem = $null; continue }
                $wi.title = [string]$f.'System.Title'; $wi.state = [string]$f.'System.State'; $wi.type = [string]$f.'System.WorkItemType'
            }
        }
    }
}

try {
    $keep = @{}
    foreach ($k in $usedKeys.Keys) { $keep[$k] = $statCache[$k] }
    if ($Only) { $keep = $statCache }
    [void](New-Item -ItemType Directory -Force -Path (Split-Path $cachePath))
    [IO.File]::WriteAllText($cachePath, (ConvertTo-Json -InputObject $keep -Compress), $utf8)
} catch { }

# The drive the worktrees live on (the first linked one, else the repository). A UNC path has none.
$disk = $null
try {
    $diskPath = @($rows | Where-Object { -not $_.main } | Select-Object -First 1).path
    if (-not $diskPath) { $diskPath = $Repo }
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($diskPath)))
    $disk = [pscustomobject]@{ name = $drive.Name.TrimEnd('\'); label = [string]$drive.VolumeLabel; total = [int64]$drive.TotalSize; free = [int64]$drive.AvailableFreeSpace }
} catch { }

$doc = [pscustomobject]@{
    disk        = $disk
    generatedAt =[int64]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
    repo        = $Repo
    base        = $baseRef
    prEnabled   = [bool]$lookup
    provider    = [pscustomobject]@{
        kind = $provider.kind; name = $provider.name; org = $provider.org; web = $provider.web; api = $provider.api
        home = $provider.home; tokenPage = $provider.tokenPage; tokenName = $provider.tokenName
    }
    prIssue     = $prIssue
    build       = [pscustomobject]@{ dirs = [string[]]@(Get-ConfigList $config 'buildDirs'); binaries = [string[]]@(Get-ConfigList $config 'binaryDirs') }
    warnings    = [string[]]$warnings.ToArray()
    worktrees   = [object[]]$rows.ToArray()
}
if (-not $Only) { $doc | Add-Member -NotePropertyName branches -NotePropertyValue ([object[]]$branches) }
Write-Step $stepTotal $stepTotal 'done'
ConvertTo-Json -InputObject $doc -Depth 6 -Compress
