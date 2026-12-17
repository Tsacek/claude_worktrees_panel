export type WtSession = {
  id: string
  title: string
  archived: boolean
  lastActivity: number
  turns: number
  waiting: boolean
}

export type WtPr = {
  id: number
  title: string
  status: string
  draft: boolean
  url: string
  target: string
  lastSource: string
  /** The reviewers' verdict: approved, changes asked for (or rejected), or nobody has voted; '' unknown. */
  review?: 'approved' | 'changes' | 'waiting' | ''
  /** Checks or policies on its last commit; '' none or unknown. */
  checks?: 'passing' | 'failing' | 'pending' | ''
  /** It conflicts with its target and cannot merge as it is. */
  conflicts?: boolean
}

/** The Azure DevOps work item a branch names ("feature/12345-x"). */
export type WtWorkItem = {
  id: number
  url: string
  /** '' when the token may not read work items: the link alone is known. */
  title: string
  state: string
  type: string
}

/** A local branch no worktree has checked out. */
export type WtBranch = {
  name: string
  lastCommit: number
  subject: string
  /** Its commits are all in the base. */
  merged: boolean
  /** It tracked a branch on origin that is gone (deleted when its PR completed, usually). */
  gone: boolean
  /** A branch of its name is on origin. */
  remote: boolean
  /** Commits not in the base. */
  ahead: number
  /** Commits on no remote branch and not in the base: deleting the branch loses them. */
  unique: number
}

/** A worktree the pane removed, kept so it can be made again. */
export type WtRemoved = {
  path: string
  branch: string
  /** The commit it was at. */
  head: string
  at: number
  /** Its branch was deleted with it. */
  branchDeleted: boolean
}

/** Git-ignored folders found in a worktree that look like build output. */
export type WtFound = {
  path: string
  items: { path: string; bytes: number }[]
  at: number
}

export type WtStatus =
  | 'main'
  | 'merged'
  | 'merged+'
  | 'pr'
  | 'pushed'
  | 'ahead'
  | 'local'
  | 'empty'
  | 'detached'
  | 'missing'

export type WtRow = {
  path: string
  name: string
  branch: string
  head: string
  detached: boolean
  main: boolean
  status: WtStatus
  detail: string
  commits: number
  unpushed: number
  behindRemote: number
  behindBase: number
  remote: boolean
  pr: WtPr | null
  files: number
  ins: number
  del: number
  dirtyFiles: number
  dirtyIns: number
  dirtyDel: number
  lastCommit: number
  sessions: WtSession[]
  /** Detached HEAD: commits reachable from no branch and no remote. Unset before the first scan that counts them. */
  orphans?: number | null
  /** Prunable, yet the folder is still there: a delete that stopped partway. */
  leftover?: boolean
  /** The newest unpushed commits (never pushed: since the base) as "<hash>\t<subject>", at most 20. */
  log?: string[]
  /** The first changed files as `git status --porcelain` lines ("XY path"), at most 100. */
  dirty?: string[]
  /** The work item its branch names, on Azure DevOps. */
  workItem?: WtWorkItem | null
}

/** Why PR status is missing or incomplete, from the scan's test call to the PR host. */
export type WtPrIssue = {
  kind: 'no-token' | 'no-gh' | 'unauthorized' | 'forbidden' | 'unreachable' | 'error' | 'partial'
  detail: string
}

/** Where PR status comes from, read off the origin URL. */
export type WtProvider = {
  kind: 'ado' | 'github' | 'none'
  /** 'Azure DevOps', 'GitHub', or the remote's host name. */
  name: string
  org: string
  web: string
  api: string
  home: string
  tokenPage: string
  /** Azure DevOps: the Windows Credential Manager entry holding the token. */
  tokenName: string
}

export type WtSnapshot = {
  generatedAt: number
  repo: string
  base: string
  prEnabled: boolean
  provider?: WtProvider
  prIssue?: WtPrIssue | null
  /** The config's folder patterns the panel can clean; empty lists hide cleaning. */
  build?: { dirs: string[]; binaries: string[] }
  /** The drive the worktrees are on: name 'D:', its volume label, bytes. */
  disk?: { name: string; label: string; total: number; free: number } | null
  warnings: string[]
  worktrees: WtRow[]
  /** Local branches no worktree has checked out; unset in scans from before it. */
  branches?: WtBranch[]
}

/** How rows are ordered within each group. */
export type WtSort = 'recent' | 'oldest' | 'size' | 'name'

export type WtPrefs = {
  showArchived: boolean
  autoOpen: boolean
  /** Unset in prefs stored before it: 'recent'. */
  sort?: WtSort
  /** The desktop drawing's light or dark mode; unset, 'auto': the app's, as its images see it. */
  colors?: 'auto' | 'light' | 'dark'
}

/** Groups the pane sorts worktrees into, in drawing order. */
export type WtGroup = 'needs' | 'review' | 'pushed' | 'done' | 'main'

export type WtFilter = 'all' | 'needs' | 'review' | 'done' | 'stale'

export type WtView = {
  filter: WtFilter
  search: string
  /** Worktree paths whose details are open. */
  expanded: string[]
  /** Groups drawn folded. */
  collapsed: WtGroup[]
  /** Worktree paths whose archived sessions are shown; unset in views stored before it. */
  archived?: string[]
  /** Per worktree path, its changed files (porcelain lines) left out of the next commit. */
  unticked?: Record<string, string[]>
  /** The worktree path whose Discard waits for a yes. */
  discard?: string
  /** The worktree path whose row asked for the removal last: its dialog opens there. '' for the heading. */
  at?: string
  /** Per worktree path, the commit message typed so far. */
  drafts?: Record<string, string>
  /** The New Worktree form is open. */
  creating?: boolean
  /** Branch names picked in the branches card. */
  branchPicks?: string[]
  /** The branches card waits for a yes to delete the picked branches. */
  branchAsk?: boolean
  /** Unset: true. A new worktree gets a session started in it. */
  newSession?: boolean
  /** The branches card is unfolded. */
  branchesOpen?: boolean
  /** The recently removed card is unfolded. */
  removedOpen?: boolean
}

/** The plugin's own versions. */
export type WtVersion = {
  /** The one this session runs. */
  current: string
  /** The newest one published, as last read from GitHub; '' before the first read. */
  latest: string
  /** One the Update button installed that this session has not loaded yet. */
  installed?: string
}

/** Disk use of one worktree folder, links not followed. */
export type WtSize = {
  bytes: number
  at: number
  /** In the config's buildDirs. */
  obj?: number
  /** In the config's binaryDirs. */
  bin?: number
}

export type WtCleanItem = {
  path: string
  name: string
  obj: number
  bin: number
  /** Why cleaning it now is risky (a session is active there), or ''. */
  risk: string
}

/** The build-output clean dialog, opened from the disk line ('all') or one row (its path). */
export type WtClean = {
  origin: string
  items: WtCleanItem[]
  includeBin: boolean
  result: string
}

/** Keyed by the lower-case backslash path. */
export type WtSizes = Record<string, WtSize>

/** How far a script run is, from its "@progress" lines. */
export type WtProgress = {
  value: number
  max: number
  text: string
}

export type WtBranchAction = 'none' | 'safe' | 'force'

/** One worktree in the remove dialog, as remove-worktrees.ps1 judged it. */
export type WtCheck = {
  path: string
  name: string
  branch: string
  branchAction: WtBranchAction
  sessionIds: string[]
  ok: boolean
  reason: string
  bytes: number
  /** Commits only its local branch holds; that branch is kept. */
  unpushed?: number
}

export type WtConfirm = {
  items: WtCheck[]
  deleteBranches: boolean
  discardSubmodules: boolean
  archiveSessions: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'worktrees-panel': {
      snapshot: Shaped<WtSnapshot | null>
      busy: string
      error: string
      notice: string
      prefs: Shaped<WtPrefs>
      selected: Shaped<string[]>
      confirm: Shaped<WtConfirm | null>
      view: Shaped<WtView>
      sizes: Shaped<WtSizes>
      sizing: boolean
      progress: Shaped<WtProgress | null>
      sizeProgress: Shaped<WtProgress | null>
      prIssueHidden: string
      clean: Shaped<WtClean | null>
      version: Shaped<WtVersion>
      removed: Shaped<WtRemoved[]>
      found: Shaped<WtFound | null>
      finding: boolean
    }
  }
}
