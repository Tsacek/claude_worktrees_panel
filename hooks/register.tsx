import { atom, read, update } from 'claude-code'
import type { Color, EngineInterface, Register } from 'claude-code'

import {
  boxArt,
  BUILD_H,
  buildArt,
  capArt,
  CELL_PX,
  groupArt,
  HEAD_H,
  headerArt,
  pillArt,
  PICK_W,
  ROW_H,
  rowArt,
  segmentArt,
  stepArt,
  storageArt,
  veilArt,
  type Scheme,
  type Tone,
} from './art'

import type {
  WtBranch,
  WtBranchAction,
  WtCheck,
  WtClean,
  WtCleanItem,
  WtFilter,
  WtGroup,
  WtPr,
  WtPrefs,
  WtPrIssue,
  WtProgress,
  WtProvider,
  WtRemoved,
  WtRow,
  WtSession,
  WtSizes,
  WtSnapshot,
  WtSort,
  WtStatus,
  WtView,
} from '../types'

const PANE = 'worktrees'
const TITLE = 'Worktrees'
const REFRESH_EVERY_MS = 10 * 60 * 1000
const LEASE_MS = 5 * 60 * 1000
// The published version is read from GitHub at most this often, all sessions together.
const VERSION_EVERY_MS = 60 * 60 * 1000
const MANIFEST_URL = 'https://raw.githubusercontent.com/Tsacek/claude_worktrees_panel/main/.claude-plugin/plugin.json'
// A worktree whose session did something this recently is never offered for removal.
const ACTIVE_MS = 15 * 60 * 1000
const SIZE_TTL_MS = 60 * 60 * 1000
// A branch this far behind the base gets a rebase hint.
const REBASE_HINT = 100
// A worktree without an open PR and with nothing done in it for this long is marked stale.
const STALE_MS = 30 * 24 * 60 * 60 * 1000
// Removed worktrees kept for Restore, newest first.
const REMOVED_MAX = 10

// Change a shape tag when its type changes: values stored by an earlier version are then dropped.
const snapshotAtom = atom({ plugin: 'worktrees-panel', key: 'snapshot' } as const, null, { shape: 'snapshot-1' })
const prefsAtom = atom(
  { plugin: 'worktrees-panel', key: 'prefs' } as const,
  { showArchived: false, autoOpen: true },
  { shape: 'prefs-3' },
)
const selectedAtom = atom({ plugin: 'worktrees-panel', key: 'selected' } as const, [], { shape: 'selected-1' })
const confirmAtom = atom({ plugin: 'worktrees-panel', key: 'confirm' } as const, null, { shape: 'confirm-2' })
const viewAtom = atom(
  { plugin: 'worktrees-panel', key: 'view' } as const,
  { filter: 'all', search: '', expanded: [], collapsed: ['done'] },
  { shape: 'view-1' },
)
const sizesAtom = atom({ plugin: 'worktrees-panel', key: 'sizes' } as const, {}, { shape: 'sizes-1' })
const sizingAtom = atom({ plugin: 'worktrees-panel', key: 'sizing' } as const, false)
const progressAtom = atom({ plugin: 'worktrees-panel', key: 'progress' } as const, null, { shape: 'progress-1' })
const sizeProgressAtom = atom({ plugin: 'worktrees-panel', key: 'sizeProgress' } as const, null, { shape: 'progress-1' })
const cleanAtom = atom({ plugin: 'worktrees-panel', key: 'clean' } as const, null, { shape: 'clean-1' })
// The PR problem kind the person hid; a new kind shows the card again.
const prIssueHiddenAtom = atom({ plugin: 'worktrees-panel', key: 'prIssueHidden' } as const, '')
const busyAtom = atom({ plugin: 'worktrees-panel', key: 'busy' } as const, '')
const errorAtom = atom({ plugin: 'worktrees-panel', key: 'error' } as const, '')
const noticeAtom = atom({ plugin: 'worktrees-panel', key: 'notice' } as const, '')
const versionAtom = atom({ plugin: 'worktrees-panel', key: 'version' } as const, { current: '', latest: '' }, { shape: 'version-1' })
const removedAtom = atom({ plugin: 'worktrees-panel', key: 'removed' } as const, [], { shape: 'removed-1' })
const foundAtom = atom({ plugin: 'worktrees-panel', key: 'found' } as const, null, { shape: 'found-1' })
const findingAtom = atom({ plugin: 'worktrees-panel', key: 'finding' } as const, false)

type Dollar = EngineInterface

const GROUPS: { id: WtGroup; title: string; icon: string; color: Color; hex: string; tip: string }[] = [
  {
    id: 'needs',
    title: 'Needs You',
    icon: '⚑',
    color: 'warning',
    hex: '#FF9F0A',
    tip: 'Uncommitted changes, unpushed commits, behind the remote, commits after a merge, a PR with conflicts, failing checks or changes asked for, or a session waiting',
  },
  { id: 'review', title: 'In Review', icon: '⇄', color: 'merged', hex: '#5E5CE6', tip: 'An open or draft PR' },
  { id: 'pushed', title: 'Pushed, No PR', icon: '↑', color: 'inactive', hex: '#8E8E93', tip: 'On the remote without a PR' },
  {
    id: 'done',
    title: 'Ready to Remove',
    icon: '✓',
    color: 'success',
    hex: '#30D158',
    tip: 'Merged PR, no commits, or the folder is gone',
  },
  { id: 'main', title: 'Main Checkout', icon: '⌂', color: 'subtle', hex: '#B4B2A9', tip: 'The repository folder itself, never removed' },
]

const PR_IMPACT = 'Without PR data the panel cannot show PRs, and merged branches never reach Done.'

type PrHelp = { title: string; impact: string; steps: string[]; token: boolean; signIn: boolean }

// What to tell the person for each way PR status can fail, in the terms of the remote's host.
function prHelp(provider: WtProvider | undefined, kind: WtPrIssue['kind']): PrHelp {
  const host = provider?.name || 'the PR host'
  const off = (title: string, steps: string[], token = false, signIn = false): PrHelp => ({
    title: `PR status is off: ${title}`,
    impact: PR_IMPACT,
    steps,
    token,
    signIn,
  })
  if (kind === 'partial') {
    return { title: 'PR status is incomplete', impact: 'Some branches have no PR data from this scan.', steps: ['Press Retry.'], token: false, signIn: false }
  }
  if (kind === 'unreachable') {
    return off(`${host} cannot be reached`, ['Check the network, and the VPN if your organization uses one.', 'Press Retry.'])
  }
  if (provider?.kind === 'github') {
    if (kind === 'no-gh') {
      return off('the GitHub CLI is not installed', ['Install it: winget install GitHub.cli', 'Sign in from a terminal: gh auth login', 'Press Retry.'])
    }
    if (kind === 'unauthorized') {
      return off('the GitHub CLI is not signed in', ['Sign in from a terminal: gh auth login (or gh auth refresh).', 'Press Retry.'])
    }
  } else if (kind === 'no-token') {
    return off(
      `no ${host} token`,
      [
        `Create a token on the token page: organization ${provider?.org ?? ''}, scope Code > Read.`,
        'Press Store token... and paste it into the window that opens. It is saved in Windows Credential Manager.',
        'Press Retry.',
      ],
      true,
    )
  } else if (kind === 'unauthorized') {
    return off(
      `${host} refused the token`,
      [
        'The token is wrong, expired or revoked: create a new one on the token page (scope Code > Read).',
        'Press Store token... and paste it into the window that opens.',
        'Press Retry.',
      ],
      true,
    )
  } else if (kind === 'forbidden') {
    return off(
      `${host} blocked access`,
      [
        'If your organization requires a VPN, connect it, or disconnect and connect it again.',
        `Sign in to ${host} in your browser (conditional access).`,
        'Press Retry. If it still fails, the token may lack Code > Read: store a new one.',
      ],
      true,
      true,
    )
  }
  return off(`${host} answered with an error`, ['Press Retry. If it keeps failing, the detail below says what it answered.'], false, true)
}

// Translucent fills behind colored text: they read on light and dark themes alike.
const TINTS: Record<string, string> = {
  warning: '#EF9F2733',
  suggestion: '#378ADD33',
  success: '#1D9E7533',
  merged: '#7F77DD33',
  inactive: '#88878033',
  error: '#E24B4A33',
  subtle: '#8887801F',
}
// Neutral grouped fills, translucent so they read on light and dark themes: a card, a control's track,
// and the selected segment or a hovered row.
const CELL = '#8887801A'
const TRACK = '#88878026'
const RAISED = '#88878040'
// A script's steps reach the pane at most this often: each one draws the pane again.
const STEP_MS = 400

// Set once the pane or its widget has drawn in this module's life: background refresh runs only then.
let paneSeen = false

function iconOf(g: WtGroup): string {
  return GROUPS.find(x => x.id === g)?.icon ?? '●'
}

// Checkbox glyphs for toggles and picks.
function box(on: boolean): string {
  return on ? '☑' : '☐'
}

function storeKey(kind: string, repo: string): string {
  return `${kind}:${repo.toLowerCase()}`
}

function normPath(p: string): string {
  return p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function isText(v: unknown): v is string {
  return typeof v === 'string'
}

function asArray<T>(v: T[] | T | null | undefined): T[] {
  if (v === null || v === undefined) return []
  return Array.isArray(v) ? v : [v]
}

function normalize(raw: WtSnapshot): WtSnapshot {
  return {
    ...raw,
    warnings: asArray(raw.warnings),
    worktrees: asArray(raw.worktrees).map(w => ({ ...w, sessions: asArray(w.sessions), log: asArray(w.log), dirty: asArray(w.dirty) })),
  }
}

function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`
}

function ago(ms: number, now: number): string {
  if (!ms) return ''
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 48) return `${h}h`
  return `${Math.round(h / 24)}d`
}

function agoText(ms: number, now: number): string {
  const a = ago(ms, now)
  return a && a !== 'just now' ? `${a} ago` : a
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// 950, 3.6k, 133k, 8.8M: at most four characters past the sign.
function fmtCount(n: number): string {
  if (n < 1000) return String(n)
  if (n < 9950) return `${(n / 1000).toFixed(1)}k`
  const k = Math.round(n / 1000)
  return k < 1000 ? `${k}k` : `${(n / 1e6).toFixed(1)}M`
}

function fmtBytes(b: number): string {
  if (b >= 2 ** 40) return `${(b / 2 ** 40).toFixed(1)} TB`
  if (b >= 10 * 2 ** 30) return `${Math.round(b / 2 ** 30)} GB`
  if (b >= 2 ** 30) return `${(b / 2 ** 30).toFixed(1)} GB`
  return `${Math.max(1, Math.round(b / 2 ** 20))} MB`
}

// A row's status in words: the group header carries the color, so nothing here leans on one.
function statusOf(row: WtRow): string {
  const s: WtStatus = row.status
  const pr = row.pr?.id ? ` #${row.pr.id}` : ''
  switch (s) {
    case 'main':
      return 'Main checkout'
    case 'merged':
      return `Merged${pr}`
    case 'merged+':
      return `Merged${pr}, new commits`
    case 'pr': {
      // What it waits for leads, as "Merged #57" does: the status column is narrow.
      const word = prTrouble(row.pr) || (row.pr?.review === 'approved' ? 'Approved' : '')
      return word ? `${word}${pr}` : `${row.pr?.draft ? 'Draft PR' : 'PR'}${pr}`
    }
    case 'pushed':
      return 'Pushed'
    case 'ahead':
      return `${row.unpushed} unpushed`
    case 'local':
      return 'Never pushed'
    case 'empty':
      return 'No commits'
    case 'detached':
      if (row.orphans === 0) return 'Detached, nothing unique'
      return row.orphans ? `Detached, ${plural(row.orphans, 'commit')} on no branch` : 'Detached'
    case 'missing':
      return row.leftover ? 'Leftover files' : 'Folder gone'
    default:
      return String(s)
  }
}

// What an open PR waits on its author for, in words; '' when it waits on nobody or on its reviewers.
function prTrouble(pr: WtPr | null): string {
  if (!pr || pr.status !== 'active') return ''
  if (pr.conflicts) return 'Conflicts'
  if (pr.checks === 'failing') return 'Checks failing'
  if (pr.review === 'changes') return 'Changes requested'
  return ''
}

// The PR's reviews, checks and mergeability in one line for the details; '' when the host said nothing.
function prFacts(pr: WtPr): string {
  if (pr.status !== 'active') return ''
  const review = { approved: 'approved', changes: 'changes requested', waiting: 'waiting for reviewers', '': '' }[pr.review ?? '']
  const parts = [
    review ? `Reviews: ${review}` : '',
    pr.checks ? `Checks: ${pr.checks}` : '',
    pr.conflicts ? 'Conflicts with its target' : '',
  ]
  return parts.filter(Boolean).join('  ·  ')
}

function waitingSession(row: WtRow): boolean {
  return row.sessions.some(s => s.waiting && !s.archived)
}

function groupOf(row: WtRow): WtGroup {
  if (row.main) return 'main'
  if (row.status === 'missing') return 'done'
  const needs =
    row.dirtyFiles > 0 ||
    row.behindRemote > 0 ||
    row.status === 'ahead' ||
    row.status === 'local' ||
    row.status === 'merged+' ||
    (row.status === 'pr' && row.unpushed > 0) ||
    (row.status === 'pr' && !!prTrouble(row.pr)) ||
    waitingSession(row)
  if (needs) return 'needs'
  if (row.status === 'pr') return 'review'
  if (row.status === 'merged' || row.status === 'empty') return 'done'
  // Detached: commits held nowhere else need a branch; none at all means nothing is lost by removing it.
  if (row.status === 'detached' && row.orphans) return 'needs'
  if (row.status === 'detached' && row.orphans === 0) return 'done'
  return 'pushed'
}

function inFilter(g: WtGroup, f: WtFilter): boolean {
  return f === 'all' || f === 'stale' || f === g
}

// Nothing done in it for a month and no open PR: forgotten, most likely. Worktrees ready to remove say so
// already, and the main checkout is never stale.
function isStale(row: WtRow, now: number): boolean {
  if (row.main || row.status === 'missing' || row.pr?.status === 'active' || groupOf(row) === 'done') return false
  const t = activity(row)
  return t > 0 && now - t > STALE_MS
}

function matches(row: WtRow, q: string): boolean {
  if (!q) return true
  const wi = row.workItem ? `${row.workItem.id} ${row.workItem.title}` : ''
  const hay = [row.branch, row.name, row.pr ? `#${row.pr.id} ${row.pr.title}` : '', wi, ...row.sessions.map(s => s.title)]
    .join('\n')
    .toLowerCase()
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(w => hay.includes(w))
}

// What a detached worktree is, and whether removing it would lose commits.
function detachedText(row: WtRow): string {
  const what = 'No branch is checked out here (detached HEAD), so there is nothing to push or open a PR for.'
  if (row.orphans === 0) return `${what} Its commits are all on a branch or the remote: removing it loses nothing.`
  if (row.orphans) return `${what} ${plural(row.orphans, 'commit')} exist only here: run "git switch -c <name>" in it to keep them.`
  return `${what} Refresh to check whether its commits are kept elsewhere.`
}

// A worktree no live session works in: none at all, or only archived ones. The main checkout is no one's.
function sessionMark(row: WtRow): string {
  if (row.main || row.status === 'missing') return ''
  if (row.sessions.length === 0) return 'No session'
  return row.sessions.every(s => s.archived) ? (row.sessions.length === 1 ? 'Session archived' : 'Sessions archived') : ''
}

// The path of the worktree a folder is in, '' for none. The longest match: worktrees sit inside the
// main checkout, which is not the one for a worktree made since the last scan.
function worktreeOf(rows: WtRow[], folder: string): string {
  const at = `${normPath(folder)}\\`
  const held = rows.filter(r => at.startsWith(`${normPath(r.path)}\\`))
  const best = held.sort((a, b) => b.path.length - a.path.length)[0]
  if (!best || (best.main && at.slice(normPath(best.path).length).startsWith('\\.claude\\worktrees\\'))) return ''
  return best.path
}

// What a porcelain status code says, in a word.
const CHANGES: Record<string, string> = { M: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'copied', U: 'conflict', T: 'type changed', '?': 'new' }
const changeOf = (xy: string) => CHANGES[(xy.trim() || '?')[0]!] ?? 'changed'

// The paths a porcelain line names: both sides of a rename or copy, a quoted name unquoted.
function pathsOf(entry: string): string[] {
  const names = /^[RC]/.test(entry) ? entry.slice(3).split(' -> ') : [entry.slice(3)]
  return names.map(p => {
    if (!p.startsWith('"')) return p
    try {
      return JSON.parse(p) as string
    } catch {
      return p
    }
  })
}

function factsLine(row: WtRow, now: number): string {
  const parts: string[] = []
  if (row.commits > 0) parts.push(`${plural(row.commits, 'commit')}, +${row.ins} -${row.del} in ${row.files} files`)
  if (row.unpushed > 0 && row.status !== 'merged' && row.status !== 'ahead') parts.push(`${row.unpushed} unpushed`)
  if (row.behindRemote > 0) parts.push(`${row.behindRemote} behind remote`)
  if (row.dirtyFiles > 0) parts.push(`uncommitted: ${row.dirtyFiles} files +${row.dirtyIns} -${row.dirtyDel}`)
  else if (row.status === 'merged' || row.status === 'empty') parts.push('clean')
  if (row.behindBase > 0 && !row.main) parts.push(`${row.behindBase} behind base`)
  if (row.lastCommit) parts.push(`last commit ${agoText(row.lastCommit, now)}`)
  if (row.detail) parts.push(row.detail)
  return parts.join('  ·  ')
}

function activity(row: WtRow): number {
  let t = row.lastCommit || 0
  for (const s of row.sessions) t = Math.max(t, s.lastActivity || 0)
  return t
}

// Commits that only the local branch holds: removing the worktree keeps that branch, and the dialog warns.
// A merged PR's are in the base; its remote branch is usually deleted, so they read as unpushed.
function onlyLocal(row: WtRow): number {
  return row.branch && row.status !== 'merged' ? row.unpushed : 0
}

// Why a worktree cannot be picked for removal, or '' when it can: what is in no commit, or in one no
// branch holds, would be lost with the folder.
function notRemovable(row: WtRow, cwd: string, now: number): string {
  if (row.main) return 'main checkout'
  if (normPath(row.path) === normPath(cwd)) return 'this session'
  if (row.status === 'missing') return ''
  if (row.sessions.some(s => !s.archived && now - (s.lastActivity || 0) < ACTIVE_MS)) return 'session active'
  if (row.dirtyFiles > 0) return 'uncommitted changes'
  if (row.status === 'detached') {
    if (row.orphans === 0) return ''
    return row.orphans ? `${plural(row.orphans, 'commit')} on no branch` : 'detached, not checked yet: refresh'
  }
  return ''
}

// What a press of a row's next step does: open the host's new-PR page, take the step here (open the commit
// box, push, fast-forward), or open a session to take it in, started for it when there is none.
type StepAction = 'pr' | 'session' | 'commit' | 'push' | 'pull'

// The one thing a person has to do next with a worktree, if any: the sentence, the button's words, and
// what pressing it does. Worktrees ready to remove have none: their pick box is the step.
function nextStep(row: WtRow): { text: string; label: string; does: StepAction } | null {
  if (row.main || row.status === 'missing') return null
  if (row.dirtyFiles > 0) {
    const files = plural(row.dirtyFiles, 'file')
    return { text: `commit ${files}`, label: `Commit ${plural(row.dirtyFiles, 'File')}`, does: 'commit' }
  }
  // Behind with commits of its own: the two have to be merged or rebased, which takes a person.
  if (row.behindRemote > 0) {
    const label = `Pull ${fmtCount(row.behindRemote)}`
    if (row.unpushed > 0) return { text: `pull ${row.behindRemote}: both sides have commits, merge or rebase`, label, does: 'session' }
    return { text: `pull ${row.behindRemote}`, label, does: 'pull' }
  }
  if (row.status === 'merged+') return { text: 'new commits after merge: new PR', label: 'New PR', does: 'session' }
  if (row.unpushed > 0 && row.status !== 'merged') {
    return { text: `push ${row.unpushed}`, label: `Push ${fmtCount(row.unpushed)}`, does: row.branch ? 'push' : 'session' }
  }
  if (waitingSession(row)) return { text: 'session waiting for you', label: 'Reply', does: 'session' }
  const trouble = row.status === 'pr' ? prTrouble(row.pr) : ''
  if (trouble === 'Conflicts') {
    return { text: `PR #${row.pr!.id} conflicts with ${row.pr!.target || 'its target'}: merge or rebase`, label: 'Resolve Conflicts', does: 'session' }
  }
  if (trouble === 'Checks failing') return { text: `the checks of PR #${row.pr!.id} fail: fix them`, label: 'Fix Checks', does: 'session' }
  if (trouble === 'Changes requested') {
    return { text: `reviewers asked for changes on PR #${row.pr!.id}`, label: 'Address Review', does: 'session' }
  }
  if (row.status === 'pushed') return { text: 'no PR yet: create one', label: 'Create PR', does: 'pr' }
  if (row.status === 'pr' && row.behindBase >= REBASE_HINT) {
    return { text: `rebase: ${row.behindBase} behind`, label: 'Rebase', does: 'session' }
  }
  if (row.status === 'detached' && row.orphans) {
    return { text: `${plural(row.orphans, 'commit')} on no branch: create a branch`, label: 'Create Branch', does: 'session' }
  }
  return null
}

// The host's page for opening a PR from the branch into the base, or '' where there is no PR host.
function newPrUrl(provider: WtProvider | undefined, base: string, branch: string): string {
  const target = base.replace(/^origin\//, '')
  if (provider?.kind === 'github') {
    // Slashes stay: GitHub reads "compare/main...alex/feature" as the two branch names.
    const path = (b: string) => b.split('/').map(encodeURIComponent).join('/')
    return `${provider.web}/compare/${path(target)}...${path(branch)}?expand=1`
  }
  if (provider?.kind === 'ado') {
    return `${provider.web}/pullrequestcreate?sourceRef=${encodeURIComponent(branch)}&targetRef=${encodeURIComponent(target)}`
  }
  return ''
}

function branchAction(row: WtRow): WtBranchAction {
  if (!row.branch || row.main || onlyLocal(row) > 0) return 'none'
  if (row.status === 'merged') return 'force' // squash-merged: git cannot see it as merged
  if (row.status === 'empty' || row.status === 'missing') return row.commits === 0 ? 'safe' : 'none'
  return 'none'
}

function sizeOf(sizes: WtSizes, path: string): number {
  return sizes[normPath(path)]?.bytes ?? 0
}

// The orders offered within each group, in drawing order: the comparator of two rows.
const SORTS: { id: WtSort; label: string; key: (a: WtRow, b: WtRow, sizes: WtSizes) => number }[] = [
  { id: 'recent', label: 'Recent', key: (a, b) => activity(b) - activity(a) },
  { id: 'oldest', label: 'Oldest', key: (a, b) => activity(a) - activity(b) },
  { id: 'size', label: 'Largest', key: (a, b, sizes) => sizeOf(sizes, b.path) - sizeOf(sizes, a.path) },
  { id: 'name', label: 'Name', key: (a, b) => (a.branch || a.name).localeCompare(b.branch || b.name) },
]

// Opens a folder, file or link the way a double-click does (the Windows shell), and says so when it fails.
async function shellOpen($: Dollar, target: string, kind: 'folder' | 'link'): Promise<void> {
  const quoted = `'${target.replace(/'/g, "''")}'`
  const command = kind === 'folder' ? `Invoke-Item -LiteralPath ${quoted}` : `Start-Process ${quoted}`
  try {
    const res = await $.process.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', command], {
      timeoutMs: 20 * 1000,
    })
    if (res.exitCode !== 0) $.ui.toast(`Could not open ${target}: ${(res.stderr || `exit code ${res.exitCode}`).trim().slice(0, 200)}`)
  } catch (err) {
    $.ui.toast(`Could not open ${target}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function psArgs(script: string, rest: string[]): string[] {
  return ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...rest]
}

type Streamed = { code: number | null; stdout: string; stderr: string; timedOut: boolean }

// Runs a script, passing its "@progress <done> <total> <what>" stderr lines to onStep as they come.
async function runReporting(
  $: Dollar,
  argv: string[],
  opts: { cwd: string; input?: string; timeoutMs: number },
  onStep: (p: WtProgress) => Promise<unknown>,
): Promise<Streamed> {
  const child = $.process.spawn({ argv, cwd: opts.cwd, ...(opts.input === undefined ? {} : { input: opts.input }) })
  let finished = false
  let timedOut = false
  void $.clock.sleep(opts.timeoutMs).then(() => {
    if (finished) return
    timedOut = true
    void child.return({ code: null, signal: null })
  })
  let stdout = ''
  let stderr = ''
  let pending = ''
  let shownAt = -Infinity
  let code: number | null = null
  try {
    for (;;) {
      const piece = await child.next()
      if (piece.done) {
        code = piece.value.code
        break
      }
      if (piece.value.stream === 'stdout') {
        stdout += piece.value.text
        continue
      }
      pending += piece.value.text
      for (let i = pending.indexOf('\n'); i >= 0; i = pending.indexOf('\n')) {
        const line = pending.slice(0, i).replace(/\r$/, '')
        pending = pending.slice(i + 1)
        const m = /^@progress (\d+) (\d+) ?(.*)$/.exec(line)
        if (!m) stderr += `${line}\n`
        else if (Date.now() - shownAt >= STEP_MS) {
          shownAt = Date.now()
          await onStep({ value: Number(m[1]), max: Number(m[2]), text: m[3] ?? '' })
        }
      }
    }
  } finally {
    finished = true
  }
  return { code, stdout, stderr: stderr + pending, timedOut }
}

function scriptError(r: Streamed, minutes: number): string {
  if (r.timedOut) return `timed out after ${minutes} minutes`
  return (r.stderr || r.stdout || `exit code ${r.code}`).trim().slice(0, 600)
}

async function loadShared($: Dollar): Promise<void> {
  const repo = await $.session.repo()
  if (!repo) return
  const stored = (await $.store.get(storeKey('snapshot', repo.root))) as WtSnapshot | undefined
  if (stored && typeof stored.generatedAt === 'number') {
    const cur = await read($, snapshotAtom)
    if (!cur || cur.generatedAt < stored.generatedAt) await update($, snapshotAtom, () => normalize(stored))
  }
  const sizes = (await $.store.get(storeKey('sizes', repo.root))) as WtSizes | undefined
  if (sizes && typeof sizes === 'object') await update($, sizesAtom, cur => ({ ...cur, ...sizes }))
  const removed = (await $.store.get(storeKey('removed', repo.root))) as WtRemoved[] | undefined
  if (Array.isArray(removed)) await update($, removedAtom, () => removed.slice(0, REMOVED_MAX))
}

// The busy text of a scan the 10-minute timer started: the list stays as it is, neither dimmed nor
// under a progress bar.
const QUIET_BUSY = 'Updating in the background...'

// Whether another action runs; if so, a toast tells the press that met it to wait, and a background
// scan in the way is shown from then on.
async function isBusy($: Dollar): Promise<boolean> {
  let busy = await read($, busyAtom)
  if (!busy) return false
  if (busy === QUIET_BUSY) {
    busy = 'Refreshing...'
    await update($, busyAtom, () => busy)
  }
  $.ui.toast(`Wait for this to finish: ${busy}`)
  return true
}

// `remeasure` (the buttons): Fetch measures every size again, Refresh the worktrees used since their
// last measurement; otherwise only stale sizes are measured. `quiet` is the timer's scan.
async function refresh($: Dollar, fetch: boolean, remeasure = false, quiet = false): Promise<void> {
  if (quiet ? await read($, busyAtom) : await isBusy($)) return
  const repo = await $.session.repo()
  if (!repo) {
    await update($, errorAtom, () => 'This session is not in a git repository.')
    return
  }
  await update($, busyAtom, () => (quiet ? QUIET_BUSY : fetch ? 'Fetching origin and refreshing...' : 'Refreshing...'))
  let ok = false
  try {
    await $.store.set(storeKey('lease', repo.root), Date.now())
    await update($, progressAtom, () => null)
    const argv = psArgs(`${$.plugin.root}/scripts/collect.ps1`, ['-Repo', repo.root, ...(fetch ? ['-Fetch'] : [])])
    const res = await runReporting($, argv, { cwd: await $.session.cwd(), timeoutMs: 5 * 60 * 1000 }, p =>
      update($, progressAtom, () => p),
    )
    const out = res.stdout.trim()
    if (res.code !== 0 || !out.startsWith('{')) {
      await update($, errorAtom, () => scriptError(res, 5))
      return
    }
    const snap = normalize(JSON.parse(out) as WtSnapshot)
    const before = await read($, snapshotAtom)
    await update($, snapshotAtom, () => snap)
    // What changed since the last scan, said once by the session that scanned.
    const news = before && before.repo === snap.repo ? changesBetween(before, snap) : []
    if (news.length) $.ui.toast(news.length > 3 ? `${news.slice(0, 3).join('\n')}\nand ${news.length - 3} more` : news.join('\n'))
    await update($, errorAtom, () => '')
    await $.store.set(storeKey('snapshot', repo.root), snap)
    // Drop picks of worktrees that are gone or no longer removable.
    const cwd = await $.session.cwd()
    const now = Date.now()
    const removable = new Set(snap.worktrees.filter(r => !notRemovable(r, cwd, now)).map(r => r.path))
    await update($, selectedAtom, sel => sel.filter(p => removable.has(p)))
    ok = true
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    await update($, errorAtom, () => why.slice(0, 600))
  } finally {
    await update($, busyAtom, () => '')
    await update($, progressAtom, () => null)
  }
  if (ok) void measureSizes($, remeasure ? (fetch ? 'all' : 'touched') : 'stale')
}

// A row's own actions (commit, push, reading it again) say what they do as "<Verb> <name>...": that is
// taken neither for a scan nor for a removal, and the row and its details show it.
// Installing an update, making a worktree and deleting branches are no removal either.
const ROW_BUSY = /^(Committing|Discarding|Pushing|Pulling|Re-reading|Installing|Writing|Starting|Creating|Restoring|Deleting \d+ branch)/

// Runs git in a worktree: '' when it succeeded, else what it said.
async function git($: Dollar, path: string, args: string[], timeoutMs = 2 * 60 * 1000): Promise<string> {
  try {
    // Nobody can answer a terminal prompt here: a push that needs a password fails instead of hanging.
    const r = await $.process.run(['git', '-C', path, ...args], { timeoutMs, env: { GIT_TERMINAL_PROMPT: '0' } })
    return r.exitCode === 0 ? '' : (r.stderr || r.stdout || `exit code ${r.exitCode}`).trim().slice(0, 600)
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

// Runs git in a worktree for its output: what it printed, or the error it gave.
async function gitOut($: Dollar, path: string, args: string[]): Promise<{ out: string; error: string }> {
  try {
    const r = await $.process.run(['git', '-C', path, ...args], { timeoutMs: 60 * 1000, env: { GIT_TERMINAL_PROMPT: '0' } })
    if (r.exitCode !== 0) return { out: '', error: (r.stderr || `exit code ${r.exitCode}`).trim().slice(0, 600) }
    return { out: r.stdout, error: '' }
  } catch (err) {
    return { out: '', error: err instanceof Error ? err.message : String(err) }
  }
}

// Changes the last scan in place and shares it. Other sessions take a snapshot only when it is newer: a
// millisecond makes it so, and the age it shows stays the scan's.
async function patchSnapshot($: Dollar, change: (s: WtSnapshot) => WtSnapshot): Promise<void> {
  const repo = await $.session.repo()
  const snap = await update($, snapshotAtom, s => (s ? { ...change(s), generatedAt: s.generatedAt + 1 } : s))
  if (repo && snap) await $.store.set(storeKey('snapshot', repo.root), snap)
}

// Reads one worktree again and puts its row in the snapshot in place of the old one; the rest stays.
async function readOne($: Dollar, path: string): Promise<void> {
  const repo = await $.session.repo()
  if (!repo) return
  const argv = psArgs(`${$.plugin.root}/scripts/collect.ps1`, ['-Repo', repo.root, '-Only', path])
  const res = await runReporting($, argv, { cwd: await $.session.cwd(), timeoutMs: 2 * 60 * 1000 }, async () => undefined)
  const out = res.stdout.trim()
  if (res.code !== 0 || !out.startsWith('{')) {
    await update($, errorAtom, () => scriptError(res, 2))
    return
  }
  const row = normalize(JSON.parse(out) as WtSnapshot).worktrees[0]
  const key = normPath(path)
  await patchSnapshot($, s => ({
    ...s,
    // A worktree made since the scan joins the list.
    worktrees: !row
      ? s.worktrees.filter(r => normPath(r.path) !== key)
      : s.worktrees.some(r => normPath(r.path) === key)
        ? s.worktrees.map(r => (normPath(r.path) === key ? row : r))
        : [...s.worktrees, row],
    // A branch a worktree now has checked out leaves the branches without one.
    ...(s.branches && row?.branch ? { branches: s.branches.filter(b => b.name !== row.branch) } : {}),
  }))
  if (row && notRemovable(row, await $.session.cwd(), Date.now())) await update($, selectedAtom, sel => sel.filter(p => p !== row.path))
}

// Runs a row's action, then reads that worktree again; a failure stays on screen, a success is a toast.
async function rowAction($: Dollar, busyText: string, path: string, work: () => Promise<string>, done: string): Promise<boolean> {
  if (await isBusy($)) return false
  await update($, busyAtom, () => busyText)
  let failed = ''
  try {
    failed = await work()
    await update($, errorAtom, () => (failed ? `${busyText.replace(/\.\.\.$/, '')} failed: ${failed}` : ''))
    if (!failed && done) $.ui.toast(done)
    await readOne($, path)
  } catch (err) {
    failed = (err instanceof Error ? err.message : String(err)).slice(0, 600)
    await update($, errorAtom, () => failed)
  } finally {
    await update($, busyAtom, () => '')
  }
  return !failed
}

// Commits the listed changes left ticked and nothing else: not the unticked ones, not files past the
// list, not what was staged before. New files are added first (.gitignore holds); `commit --only` then
// takes the rest, deletions and both sides of a rename included, and leaves other staged changes staged.
async function commitTicked($: Dollar, row: WtRow, message: string, unticked: string[]): Promise<void> {
  const text = message.trim()
  if (!text) {
    $.ui.toast('Write a commit message first.')
    return
  }
  const picked = asArray(row.dirty).filter(isText).filter(e => !unticked.includes(e))
  if (picked.length === 0) {
    $.ui.toast('Tick a file to commit.')
    return
  }
  const fresh = picked.filter(e => e.startsWith('??')).flatMap(pathsOf)
  const name = row.branch || row.name
  const ok = await rowAction(
    $,
    `Committing ${name}...`,
    row.path,
    async () =>
      (fresh.length ? await git($, row.path, ['--literal-pathspecs', 'add', '--', ...fresh]) : '') ||
      git($, row.path, ['--literal-pathspecs', 'commit', '-m', text, '--only', '--', ...picked.flatMap(pathsOf)]),
    `Committed ${plural(picked.length, 'file')} in ${name}`,
  )
  // What is left starts ticked again for the next commit, under an empty message box.
  if (ok) await update($, viewAtom, v => ({ ...v, unticked: { ...(v.unticked ?? {}), [row.path]: [] }, drafts: { ...(v.drafts ?? {}), [row.path]: '' } }))
}

// What discarding these changes does, for the question before it.
function discardText(picked: string[]): string {
  const added = picked.filter(e => /^(\?\?|A[ MD])/.test(e))
  const folders = added.filter(e => pathsOf(e)[0]!.endsWith('/')).length
  const files = added.length - folders
  const edits = picked.length - added.length
  const parts = [
    edits ? `puts ${plural(edits, 'file')} back to the last commit` : '',
    files ? `deletes ${plural(files, 'new file')}` : '',
    folders ? `deletes ${plural(folders, 'new folder')} with everything in ${folders === 1 ? 'it' : 'them'}` : '',
  ]
  return `This ${parts.filter(Boolean).join(' and ')}. It can't be undone.`
}

// Throws away the listed changes left ticked: new files are deleted, the rest go back to the last commit.
// Not stashed: worktrees share one stash list, so a `git stash pop` elsewhere would bring them back there.
async function discardTicked($: Dollar, row: WtRow, picked: string[]): Promise<void> {
  const fresh = picked.filter(e => e.startsWith('??')).flatMap(pathsOf)
  const known = picked.filter(e => !e.startsWith('??')).flatMap(pathsOf)
  const name = row.branch || row.name
  const ok = await rowAction(
    $,
    `Discarding changes in ${name}...`,
    row.path,
    async () =>
      (known.length ? await git($, row.path, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...known]) : '') ||
      (fresh.length ? await git($, row.path, ['--literal-pathspecs', 'clean', '-fdq', '--', ...fresh]) : ''),
    `Discarded ${plural(picked.length, 'change')} in ${name}`,
  )
  if (ok) await update($, viewAtom, v => ({ ...v, discard: '', unticked: { ...(v.unticked ?? {}), [row.path]: [] } }))
}

// Whether version a is newer than b, by its dotted numbers.
function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map(v => v.split('.').map(Number)) as [number[], number[]]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  }
  return false
}

// Reads the newest published version, or the one another session read within the hour. Offline, the
// last known one stays, and the next try is an hour away.
async function checkVersion($: Dollar): Promise<void> {
  const kept = (await $.store.get('latest')) as { version: string; at: number } | undefined
  let latest = kept?.version ?? ''
  if (!kept || Date.now() - kept.at > VERSION_EVERY_MS) {
    try {
      const r = await $.http.fetch(MANIFEST_URL, { timeoutMs: 10 * 1000 })
      const { version } = JSON.parse(r.text) as { version?: unknown }
      if (r.ok && typeof version === 'string' && /^\d+(\.\d+)*$/.test(version)) latest = version
    } catch {
      // Offline or refused: no update is offered.
    }
    await $.store.set('latest', { version: latest, at: Date.now() })
  }
  await update($, versionAtom, v => (v.latest === latest ? v : { ...v, latest }))
}

// Installs the newest version. Loading it here is left to the person: /reload-plugins is refused when a
// plugin runs it in a session the desktop app hosts, and works when typed.
async function updatePlugin($: Dollar, latest: string): Promise<void> {
  if (await isBusy($)) return
  await update($, busyAtom, () => `Installing ${latest}...`)
  let failed = ''
  try {
    const r = await $.process.run(psArgs(`${$.plugin.root}/scripts/update.ps1`, []), { timeoutMs: 5 * 60 * 1000 })
    if (r.exitCode !== 0) failed = (r.stderr || r.stdout || `exit code ${r.exitCode}`).trim().slice(0, 600)
  } catch (err) {
    failed = err instanceof Error ? err.message : String(err)
  }
  await update($, busyAtom, () => '')
  await update($, errorAtom, () => (failed ? `Update failed: ${failed}` : ''))
  if (!failed) await update($, versionAtom, v => ({ ...v, installed: latest }))
}

// Pushes the branch to its namesake on origin, the remote branch the scan compares it with.
function pushBranch($: Dollar, row: WtRow): Promise<boolean> {
  return rowAction(
    $,
    `Pushing ${row.branch}...`,
    row.path,
    () => git($, row.path, ['push', '-u', 'origin', row.branch], 5 * 60 * 1000),
    `Pushed ${row.branch}`,
  )
}

// Fast-forwards the branch to its namesake on origin as the last fetch left it; git refuses anything more.
function pullBranch($: Dollar, row: WtRow): Promise<boolean> {
  return rowAction(
    $,
    `Pulling ${row.branch}...`,
    row.path,
    () => git($, row.path, ['merge', '--ff-only', `origin/${row.branch}`]),
    `Pulled ${row.branch}`,
  )
}

// Which sizes a measurement takes: unknown and expired ones ('stale'), also those of worktrees used
// since they were measured ('touched'), or every one ('all').
type Remeasure = 'stale' | 'touched' | 'all'
const REMEASURE_RANK: Record<Remeasure, number> = { stale: 0, touched: 1, all: 2 }

// A measurement asked for while one runs: it runs next. `only` null means every worktree.
let queuedMeasure: { mode: Remeasure; only: Set<string> | null } | null = null

// Measures the worktrees the mode picks, older than SIZE_TTL_MS counting as expired (only the given
// paths when `only` names some).
async function measureSizes($: Dollar, mode: Remeasure, only?: string[]): Promise<void> {
  if (await read($, sizingAtom)) {
    const q = queuedMeasure
    const paths = only ? new Set(only.map(normPath)) : null
    queuedMeasure = {
      mode: q && REMEASURE_RANK[q.mode] > REMEASURE_RANK[mode] ? q.mode : mode,
      only: !paths || (q && !q.only) ? null : new Set([...(q?.only ?? []), ...paths]),
    }
    return
  }
  const repo = await $.session.repo()
  const snap = await read($, snapshotAtom)
  if (!repo || !snap) return
  const now = Date.now()
  const sizes = await read($, sizesAtom)
  // Missing and leftover folders are measured again after each scan: a partial delete leaves an old size.
  const pick = only ? new Set(only.map(normPath)) : null
  const want = snap.worktrees
    .filter(r => {
      if (r.main) return false
      if (pick) return pick.has(normPath(r.path))
      const s = sizes[normPath(r.path)]
      // A size from before the build split (obj, bin) is measured again.
      if (mode === 'all' || !s || s.obj === undefined || now - s.at > SIZE_TTL_MS) return true
      // A commit or a session there since the last measurement may have built or deleted files.
      if (mode === 'touched' && activity(r) > s.at) return true
      return r.status === 'missing' && s.at < snap.generatedAt
    })
    .map(r => r.path)
  if (want.length === 0) return
  const leaseKey = storeKey('sizelease', repo.root)
  if (mode === 'stale' && now - Number((await $.store.get(leaseKey)) ?? 0) < LEASE_MS) return
  await $.store.set(leaseKey, now)
  await update($, sizingAtom, () => true)
  await update($, sizeProgressAtom, () => null)
  try {
    const res = await runReporting(
      $,
      psArgs(`${$.plugin.root}/scripts/sizes.ps1`, ['-Repo', repo.root]),
      { cwd: await $.session.cwd(), input: JSON.stringify(want), timeoutMs: 10 * 60 * 1000 },
      p => update($, sizeProgressAtom, () => p),
    )
    const out = res.stdout.trim()
    if (res.code !== 0 || !out.startsWith('[')) return
    type Measured = { path: string; bytes: number; obj?: number; bin?: number }
    const measured = asArray(JSON.parse(out) as Measured[] | Measured)
    const at = Date.now()
    const live = new Set(snap.worktrees.map(r => normPath(r.path)))
    const nextSizes = await update($, sizesAtom, cur => {
      const kept: WtSizes = {}
      for (const [k, v] of Object.entries(cur)) if (live.has(k)) kept[k] = v
      for (const m of measured) {
        kept[normPath(m.path)] = { bytes: Number(m.bytes) || 0, obj: Number(m.obj) || 0, bin: Number(m.bin) || 0, at }
      }
      return kept
    })
    await $.store.set(storeKey('sizes', repo.root), nextSizes)
  } catch {
    // Sizes are a nicety: a failed measurement keeps the old numbers.
  } finally {
    await update($, sizingAtom, () => false)
    await update($, sizeProgressAtom, () => null)
  }
  const next = queuedMeasure
  queuedMeasure = null
  if (next) await measureSizes($, next.mode, next.only ? [...next.only] : undefined)
}

type ScriptResult = { path: string; ok: boolean; reason: string; removed: boolean; branchDeleted: boolean; branchError: string }

// Runs remove-worktrees.ps1 over the picked worktrees; with dryRun it only judges them.
async function runRemoval(
  $: Dollar,
  items: { path: string; branch: string; branchAction: WtBranchAction }[],
  opts: { dryRun: boolean; discardSubmodules: boolean },
): Promise<ScriptResult[]> {
  const repo = await $.session.repo()
  if (!repo) throw new Error('This session is not in a git repository.')
  const cwd = await $.session.cwd()
  const rest = ['-Repo', repo.root, '-Protect', cwd]
  if (opts.dryRun) rest.push('-DryRun')
  if (opts.discardSubmodules) rest.push('-DiscardSubmoduleChanges')
  await update($, progressAtom, () => null)
  try {
    const res = await runReporting(
      $,
      psArgs(`${$.plugin.root}/scripts/remove-worktrees.ps1`, rest),
      { cwd: await $.session.cwd(), input: JSON.stringify(items), timeoutMs: 10 * 60 * 1000 },
      p => update($, progressAtom, () => p),
    )
    const out = res.stdout.trim()
    if (res.code !== 0 || !out.startsWith('[')) throw new Error(scriptError(res, 10))
    return asArray(JSON.parse(out) as ScriptResult[] | ScriptResult)
  } finally {
    await update($, progressAtom, () => null)
  }
}

// Scrolls the pane to a button of a dialog just opened, once the app has drawn it. A surface that cannot
// leaves the pane where it is.
async function reveal($: Dollar, key: string): Promise<void> {
  try {
    for (let i = 0; i < 10; i++) {
      await $.clock.sleep(150)
      if (!(await $.ui.scroll({ to: { key }, in: PANE })).deny) return
    }
  } catch {}
}

// Opens the remove dialog: judges every picked worktree first, so the dialog shows what will happen.
async function openConfirm($: Dollar, discardSubmodules: boolean): Promise<void> {
  if (await isBusy($)) return
  const snap = await read($, snapshotAtom)
  const picked = await read($, selectedAtom)
  const sizes = await read($, sizesAtom)
  const rows = (snap?.worktrees ?? []).filter(r => picked.includes(r.path))
  if (rows.length === 0) return
  await update($, busyAtom, () => `Checking ${plural(rows.length, 'worktree')} before removal...`)
  $.ui.toast(`Checking ${plural(rows.length, 'worktree')} before removal...`)
  try {
    const items = rows.map(r => ({ path: r.path, branch: r.branch, branchAction: branchAction(r) }))
    const judged = await runRemoval($, items, { dryRun: true, discardSubmodules })
    const prev = await read($, confirmAtom)
    const checks: WtCheck[] = rows.map(r => {
      const j = judged.find(x => normPath(x.path) === normPath(r.path))
      return {
        path: r.path,
        name: r.branch || r.name,
        branch: r.branch,
        branchAction: branchAction(r),
        sessionIds: r.sessions.filter(s => !s.archived).map(s => s.id),
        ok: j?.ok ?? false,
        reason: j?.reason ?? 'not checked',
        bytes: sizeOf(sizes, r.path),
        unpushed: onlyLocal(r),
      }
    })
    await update($, confirmAtom, () => ({
      items: checks,
      deleteBranches: prev?.deleteBranches ?? true,
      discardSubmodules,
      archiveSessions: prev?.archiveSessions ?? false,
    }))
    await update($, errorAtom, () => '')
    void reveal($, 'cancel-remove')
  } catch (err) {
    await update($, errorAtom, () => `Check failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, busyAtom, () => '')
  }
}

async function confirmRemoval($: Dollar): Promise<void> {
  const c = await read($, confirmAtom)
  if (!c || (await isBusy($))) return
  const go = c.items.filter(i => i.ok)
  if (go.length === 0) return
  await update($, busyAtom, () => `Removing ${plural(go.length, 'worktree')}...`)
  $.ui.toast(`Removing ${plural(go.length, 'worktree')}...`)
  const lines: string[] = []
  let allGone = false
  try {
    const items = go.map(i => ({ path: i.path, branch: i.branch, branchAction: c.deleteBranches ? i.branchAction : 'none' }))
    const results = await runRemoval($, items, { dryRun: false, discardSubmodules: c.discardSubmodules })
    const gone = new Set(results.filter(r => r.removed).map(r => normPath(r.path)))
    allGone = gone.size === go.length
    let removed = 0
    let branches = 0
    let freed = 0
    for (const r of results) {
      const item = go.find(i => normPath(i.path) === normPath(r.path))
      const name = item?.name ?? r.path.split(/[\\/]/).pop() ?? r.path
      if (r.removed) {
        removed++
        freed += item?.bytes ?? 0
      }
      if (r.branchDeleted) branches++
      if (!r.ok) lines.push(`${name}: not removed, ${r.reason}`)
      else if (r.reason) lines.push(`${name}: ${r.reason}`)
      // The pane lists worktrees, so this branch is in it no more: say how to get back to it.
      if (r.removed && item?.unpushed) {
        lines.push(`${name}: branch kept with ${plural(item.unpushed, 'unpushed commit')}. To open it again: git worktree add <folder> ${item.branch}`)
      }
      if (r.branchError) lines.push(`${name}: branch kept, ${r.branchError.split('\n')[0]}`)
    }
    let archived = 0
    if (c.archiveSessions) {
      for (const i of go.filter(x => gone.has(normPath(x.path)))) {
        for (const id of i.sessionIds) {
          try {
            await $.tool.call({
              tool: 'mcp__ccd_session_mgmt__archive_session',
              session_id: id,
              reason: 'worktree removed in the Worktrees panel',
            } as never)
            archived++
          } catch (err) {
            lines.push(`session ${id}: not archived, ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }
    }
    const summary =
      `Removed ${plural(removed, 'worktree')}` +
      (freed ? ` (${fmtBytes(freed)})` : '') +
      (branches ? `, deleted ${plural(branches, 'branch', 'branches')}` : '') +
      (archived ? `, archived ${plural(archived, 'session')}` : '') +
      '.'
    // What is gone is kept a while for Restore: the commit it was at, and whether its branch went too.
    const snapNow = await read($, snapshotAtom)
    const at = Date.now()
    const gonePaths: WtRemoved[] = results
      .filter(r => r.removed)
      .map(r => {
        const item = go.find(i => normPath(i.path) === normPath(r.path))
        const row = snapNow?.worktrees.find(w => normPath(w.path) === normPath(r.path))
        return { path: r.path, branch: item?.branch ?? '', head: row?.head ?? '', at, branchDeleted: !!r.branchDeleted }
      })
      .filter(r => r.head)
    if (gonePaths.length) await rememberRemoved($, list => [...gonePaths, ...list])
    // What is gone leaves the list now; a new scan would take seconds to say the same.
    await patchSnapshot($, s => ({
      ...s,
      worktrees: s.worktrees.filter(r => !gone.has(normPath(r.path))),
      disk: s.disk ? { ...s.disk, free: s.disk.free + freed } : s.disk,
    }))
    await update($, noticeAtom, () => [summary, ...lines].join('\n'))
    await update($, confirmAtom, () => null)
    await update($, selectedAtom, () => [])
    $.ui.toast(summary)
  } catch (err) {
    await update($, errorAtom, () => `Remove failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, busyAtom, () => '')
  }
  // One that stayed may be half deleted: only a scan tells.
  if (!allGone) await refresh($, false, false, true)
}

// Shared across sessions through $.store: only refresh when nobody did recently.
async function tick($: Dollar): Promise<void> {
  if (!paneSeen) return
  void checkVersion($)
  await loadShared($)
  if (await read($, busyAtom)) return
  const repo = await $.session.repo()
  if (!repo) return
  const snap = await read($, snapshotAtom)
  const lease = Number((await $.store.get(storeKey('lease', repo.root))) ?? 0)
  const now = Date.now()
  if (snap && now - snap.generatedAt < REFRESH_EVERY_MS) {
    await measureSizes($, 'stale')
    return
  }
  if (now - lease < LEASE_MS) return
  await refresh($, false, false, true)
}

function buildOf(sizes: WtSizes, path: string): { obj: number; bin: number } {
  const s = sizes[normPath(path)]
  return { obj: s?.obj ?? 0, bin: s?.bin ?? 0 }
}

// Deletes the build output of the worktrees in the clean dialog, then measures them again.
async function runClean($: Dollar): Promise<void> {
  const c = await read($, cleanAtom)
  if (!c || c.items.length === 0 || (await isBusy($))) return
  const repo = await $.session.repo()
  if (!repo) return
  const what = `Deleting build output in ${plural(c.items.length, 'worktree')}...`
  await update($, busyAtom, () => what)
  $.ui.toast(what)
  await update($, progressAtom, () => null)
  const lines: string[] = []
  let summary = ''
  try {
    const argv = psArgs(`${$.plugin.root}/scripts/clean-build.ps1`, ['-Repo', repo.root, ...(c.includeBin ? ['-IncludeBinaries'] : [])])
    const res = await runReporting(
      $,
      argv,
      { cwd: await $.session.cwd(), input: JSON.stringify(c.items.map(i => ({ path: i.path }))), timeoutMs: 10 * 60 * 1000 },
      p => update($, progressAtom, () => p),
    )
    const out = res.stdout.trim()
    if (res.code !== 0 || !out.startsWith('[')) throw new Error(scriptError(res, 10))
    type Cleaned = {
      path: string
      ok: boolean
      reason: string
      cleaned: string[] | string
      stayed: string[] | string
      build: boolean
      binaries: boolean
    }
    const results = asArray(JSON.parse(out) as Cleaned[] | Cleaned)
    let freed = 0
    let done = 0
    const drops = new Map<string, { obj: boolean; bin: boolean }>()
    for (const r of results) {
      const item = c.items.find(i => normPath(i.path) === normPath(r.path))
      const name = item?.name ?? r.path.split(/[\\/]/).pop() ?? r.path
      const cleaned = asArray(r.cleaned)
      if (cleaned.length > 0) done++
      if (r.build) freed += item?.obj ?? 0
      if (r.binaries) freed += item?.bin ?? 0
      if (r.reason) lines.push(`${name}: ${r.reason}`)
      if (r.build || r.binaries) drops.set(normPath(r.path), { obj: !!r.build, bin: !!r.binaries })
    }
    // The cached sizes drop at once; the measurement below makes them exact.
    if (drops.size > 0) {
      const nextSizes = await update($, sizesAtom, cur => {
        const out: WtSizes = { ...cur }
        for (const [k, d] of drops) {
          const s = out[k]
          if (!s) continue
          const gone = (d.obj ? (s.obj ?? 0) : 0) + (d.bin ? (s.bin ?? 0) : 0)
          out[k] = { ...s, bytes: Math.max(0, s.bytes - gone), obj: d.obj ? 0 : s.obj, bin: d.bin ? 0 : s.bin }
        }
        return out
      })
      await $.store.set(storeKey('sizes', repo.root), nextSizes)
    }
    summary = `Deleted build output in ${plural(done, 'worktree')}${freed ? `, about ${fmtBytes(freed)} freed` : ''}.`
    $.ui.toast(summary)
  } catch (err) {
    summary = `Could not delete build output: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    await update($, busyAtom, () => '')
    await update($, progressAtom, () => null)
  }
  await update($, cleanAtom, cur => (cur ? { ...cur, items: [], result: [summary, ...lines].join('\n') } : cur))
  await measureSizes($, 'all', c.items.map(i => i.path))
}

// What changed between two scans that a person would want to hear of: a PR merged, approved, asked to
// change, failing or conflicting, and a session that waits. Rows matched by path.
function changesBetween(before: WtSnapshot, after: WtSnapshot): string[] {
  const old = new Map(before.worktrees.map(r => [normPath(r.path), r]))
  const news: string[] = []
  for (const row of after.worktrees) {
    const was = old.get(normPath(row.path))
    if (!was || row.main) continue
    const name = row.branch || row.name
    const pr = row.pr
    const wasPr = was.pr
    if (pr && wasPr && pr.id === wasPr.id) {
      const tag = `PR #${pr.id}`
      if (pr.status === 'completed' && wasPr.status === 'active') news.push(`${tag} merged: ${name} can be removed`)
      else if (pr.status === 'active') {
        if (pr.conflicts && !wasPr.conflicts) news.push(`${tag} (${name}) has conflicts`)
        if (pr.checks === 'failing' && wasPr.checks !== 'failing') news.push(`${tag} (${name}): checks failing`)
        if (pr.review === 'changes' && wasPr.review !== 'changes') news.push(`${tag} (${name}): changes requested`)
        if (pr.review === 'approved' && wasPr.review !== 'approved') news.push(`${tag} (${name}) approved`)
      }
    }
    if (waitingSession(row) && !waitingSession(was)) news.push(`A session in ${name} is waiting for you`)
  }
  return news
}

// Keeps the list of removed worktrees for Restore, in this session and for the others.
async function rememberRemoved($: Dollar, change: (list: WtRemoved[]) => WtRemoved[]): Promise<void> {
  const repo = await $.session.repo()
  const list = await update($, removedAtom, l => change(l).slice(0, REMOVED_MAX))
  if (repo) await $.store.set(storeKey('removed', repo.root), list)
}

// What a new session is told about the worktree it starts in: it was started from a button, not a talk.
function sessionBackground(row: { path: string; branch: string }, repo: string): string {
  return (
    `Started from the Worktrees panel for the git worktree at ${row.path}` +
    (row.branch ? ` (branch ${row.branch})` : ' (detached HEAD)') +
    ` of the repository ${repo}. The person pressed a button there; there is no earlier conversation.`
  )
}

// The task a session started for a row's step gets: the step, and to ask before what can't be undone.
function stepPrompt(row: WtRow, text: string): string {
  const pr = row.pr?.status === 'active' ? ` Its PR is #${row.pr.id} (${row.pr.url}).` : ''
  return `In this worktree (${row.branch || 'detached HEAD'}): ${text}.${pr} Look at the state first, and ask me before anything that can't be undone, such as a push.`
}

// Starts a Claude session in a folder through the app; says how to do it by hand when the app refuses.
async function startSession($: Dollar, row: { path: string; branch: string; name: string }, prompt: string): Promise<boolean> {
  const repo = await $.session.repo()
  const name = row.branch || row.name
  try {
    const r = (await $.tool.call({
      tool: 'mcp__ccd_session__start_session',
      initiation: 'user_asked',
      title: clip(name, 58),
      prompt,
      background: sessionBackground(row, repo?.root ?? ''),
      context: 'fresh',
      cwd: row.path,
      use_worktree: false,
    } as never)) as { deny?: string; isError?: boolean; text?: string }
    if (r.deny || r.isError) throw new Error(r.deny || r.text || 'refused')
    $.ui.toast(`Started a session in ${name}`)
    return true
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    await update($, errorAtom, () => `Could not start a session in ${name}: ${why.slice(0, 300)}. Start one in ${row.path} from the app.`)
    return false
  }
}

// Where a new worktree goes: beside the others when they share a folder, else in "<repo>-worktrees" next to
// the repository. Its folder is the branch name made safe for a path.
function worktreeFolder(snap: WtSnapshot | null, root: string, branch: string): string {
  const parent = (p: string) => p.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '')
  const counts = new Map<string, number>()
  for (const r of snap?.worktrees ?? []) if (!r.main) counts.set(parent(r.path), (counts.get(parent(r.path)) ?? 0) + 1)
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const base = best ?? `${parent(root)}\\${root.replace(/[\\/]+$/, '').split(/[\\/]/).pop()}-worktrees`
  const slug = branch.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'worktree'
  const taken = new Set((snap?.worktrees ?? []).map(r => normPath(r.path)))
  let folder = `${base}\\${slug}`
  for (let i = 2; taken.has(normPath(folder)); i++) folder = `${base}\\${slug}-${i}`
  return folder
}

// Makes a worktree for a branch: the local branch if there is one, else origin's of that name, else a new
// branch from the base. A session is started in it on request.
async function createWorktree($: Dollar, typed: string, withSession: boolean): Promise<boolean> {
  const branch = typed.trim()
  if (!branch) {
    $.ui.toast('Type a branch name first.')
    return false
  }
  const repo = await $.session.repo()
  if (!repo) return false
  const snap = await read($, snapshotAtom)
  const taken = snap?.worktrees.find(r => r.branch === branch)
  if (taken) {
    $.ui.toast(`${branch} is checked out already, in ${taken.path}`)
    return false
  }
  if (await isBusy($)) return false
  const bad = await git($, repo.root, ['check-ref-format', '--branch', branch])
  if (bad) {
    $.ui.toast(`"${branch}" can't be a branch name.`)
    return false
  }
  let folder = worktreeFolder(snap, repo.root, branch)
  // A folder left on disk would make git refuse: the next free name instead.
  for (let i = 2; await $.fs.stat(folder).then(() => true, () => false); i++) folder = `${worktreeFolder(snap, repo.root, branch)}-${i}`
  await update($, busyAtom, () => `Creating ${branch}...`)
  let failed = ''
  try {
    const local = !(await git($, repo.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]))
    const remote = !local && !(await git($, repo.root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]))
    const args = local
      ? ['worktree', 'add', folder, branch]
      : remote
        ? ['worktree', 'add', '--track', '-b', branch, folder, `origin/${branch}`]
        : ['worktree', 'add', '-b', branch, folder, snap?.base || 'HEAD']
    failed = await git($, repo.root, args, 10 * 60 * 1000)
    await update($, errorAtom, () => (failed ? `Creating ${branch} failed: ${failed}` : ''))
    if (!failed) {
      const how = local ? 'its local branch' : remote ? `origin/${branch}` : `a new branch from ${snap?.base || 'HEAD'}`
      $.ui.toast(`Created ${branch} in ${folder}, from ${how}`)
      await readOne($, folder)
    }
  } finally {
    await update($, busyAtom, () => '')
  }
  if (failed) return false
  await update($, viewAtom, v => ({ ...v, creating: false }))
  if (withSession) {
    await startSession(
      $,
      { path: folder, branch, name: branch },
      `This worktree was just made for the branch ${branch}. Look around briefly (git status, the last commits), sum up in two lines where it stands, then wait for what I ask.`,
    )
  }
  return true
}

// Asks a small model for a commit message for the ticked changes and puts it in the message box. The diff
// goes to the model, as it would in a session.
async function suggestMessage($: Dollar, row: WtRow, picked: string[]): Promise<void> {
  if (picked.length === 0) {
    $.ui.toast('Tick a file first.')
    return
  }
  if (await isBusy($)) return
  const name = row.branch || row.name
  await update($, busyAtom, () => `Writing a message for ${name}...`)
  try {
    const known = picked.filter(e => !e.startsWith('??')).flatMap(pathsOf)
    const fresh = picked.filter(e => e.startsWith('??')).flatMap(pathsOf)
    const diff = known.length ? await gitOut($, row.path, ['--literal-pathspecs', 'diff', 'HEAD', '--no-color', '--no-ext-diff', '--', ...known]) : { out: '', error: '' }
    if (diff.error) throw new Error(diff.error)
    const recent = await gitOut($, row.path, ['log', '-8', '--format=%s'])
    // shortcut: a diff past 20k characters is cut, so a large change gets a message from its start.
    const prompt = [
      recent.out.trim() ? `Recent commit subjects in this repository, for their style:\n${recent.out.trim()}` : '',
      fresh.length ? `New files: ${fresh.join(', ')}` : '',
      diff.out ? `The diff:\n${diff.out.slice(0, 20000)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    const r = await $.model.complete({
      model: 'haiku',
      system:
        'You write git commit messages. Answer with the message alone: a subject line under 72 characters in the imperative mood, matching the style of the recent subjects; add a blank line and a short body only when the subject cannot say why.',
      prompt,
      maxTokens: 300,
      timeoutMs: 60 * 1000,
    })
    if (!r.isAnswered) throw new Error(String(r.reason))
    const text = r.text.trim().replace(/^```\w*\n?/, '').replace(/\n?```$/, '').trim()
    if (!text) throw new Error('the model gave no message')
    await update($, viewAtom, v => ({ ...v, drafts: { ...(v.drafts ?? {}), [row.path]: text } }))
    await update($, errorAtom, () => '')
  } catch (err) {
    await update($, errorAtom, () => `Writing a message failed: ${(err instanceof Error ? err.message : String(err)).slice(0, 300)}`)
  } finally {
    await update($, busyAtom, () => '')
  }
}

// Opens a changed file in VS Code: a modified one as a diff against the last commit, any other as it is.
async function openChange($: Dollar, row: WtRow, entry: string): Promise<void> {
  const kind = changeOf(entry.slice(0, 2))
  const file = pathsOf(entry).pop()!
  const argv =
    kind === 'modified' || kind === 'type changed'
      ? psArgs(`${$.plugin.root}/scripts/open-diff.ps1`, ['-Dir', row.path, '-File', file])
      : ['cmd.exe', '/c', 'code', '-g', `${row.path}\\${file.replace(/\//g, '\\')}`]
  try {
    const r = await $.process.run(argv, { timeoutMs: 30 * 1000 })
    if (r.exitCode !== 0) $.ui.toast(`Could not open ${file}: ${(r.stderr || r.stdout || `exit code ${r.exitCode}`).trim().slice(0, 200)}`)
  } catch (err) {
    $.ui.toast(`Could not open ${file}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Deletes local branches no worktree has checked out; -D, since git sees a squash-merged branch as unmerged.
async function deleteBranches($: Dollar, names: string[]): Promise<void> {
  const repo = await $.session.repo()
  if (!repo || names.length === 0 || (await isBusy($))) return
  await update($, busyAtom, () => `Deleting ${plural(names.length, 'branch', 'branches')}...`)
  const gone: string[] = []
  const lines: string[] = []
  try {
    for (const name of names) {
      const failed = await git($, repo.root, ['branch', '-D', name])
      if (failed) lines.push(`${name}: ${failed.split('\n')[0]}`)
      else gone.push(name)
    }
    await patchSnapshot($, s => ({ ...s, branches: (s.branches ?? []).filter(b => !gone.includes(b.name)) }))
    await update($, viewAtom, v => ({ ...v, branchPicks: [], branchAsk: false }))
    await update($, errorAtom, () => (lines.length ? `Some branches stayed: ${lines.join('; ')}` : ''))
    if (gone.length) $.ui.toast(`Deleted ${plural(gone.length, 'branch', 'branches')}`)
  } finally {
    await update($, busyAtom, () => '')
  }
}

// Makes a removed worktree again where it was: on its branch while that exists, else at the commit it was
// at, with its branch made again there when it had one.
async function restoreWorktree($: Dollar, r: WtRemoved): Promise<void> {
  const repo = await $.session.repo()
  if (!repo || (await isBusy($))) return
  const name = r.branch || r.path.split(/[\\/]/).pop() || r.path
  if (await $.fs.stat(r.path).then(() => true, () => false)) {
    $.ui.toast(`${r.path} exists: move it away first.`)
    return
  }
  await update($, busyAtom, () => `Restoring ${name}...`)
  let failed = ''
  try {
    const hasBranch = !!r.branch && !(await git($, repo.root, ['rev-parse', '--verify', '--quiet', `refs/heads/${r.branch}`]))
    const hasCommit = !(await git($, repo.root, ['cat-file', '-e', `${r.head}^{commit}`]))
    if (!hasBranch && !hasCommit) failed = `its commit ${r.head.slice(0, 8)} is gone from the repository`
    else {
      const args = hasBranch
        ? ['worktree', 'add', r.path, r.branch]
        : r.branch
          ? ['worktree', 'add', '-b', r.branch, r.path, r.head]
          : ['worktree', 'add', '--detach', r.path, r.head]
      failed = await git($, repo.root, args, 10 * 60 * 1000)
    }
    await update($, errorAtom, () => (failed ? `Restoring ${name} failed: ${failed}` : ''))
    if (!failed) {
      await rememberRemoved($, list => list.filter(x => normPath(x.path) !== normPath(r.path)))
      $.ui.toast(`Restored ${name} in ${r.path}`)
      await readOne($, r.path)
    }
  } finally {
    await update($, busyAtom, () => '')
  }
}

// Looks for git-ignored folders that a build makes (bin, obj, node_modules and the like) in the worktree that
// takes the most room, for a repository whose config names none.
async function findBuild($: Dollar): Promise<void> {
  const snap = await read($, snapshotAtom)
  const repo = await $.session.repo()
  if (!snap || !repo || (await read($, findingAtom))) return
  const sizes = await read($, sizesAtom)
  const linked = snap.worktrees.filter(r => !r.main && r.status !== 'missing').sort((a, b) => sizeOf(sizes, b.path) - sizeOf(sizes, a.path))
  const path = linked[0]?.path ?? repo.root
  await update($, findingAtom, () => true)
  try {
    const res = await runReporting($, psArgs(`${$.plugin.root}/scripts/find-build.ps1`, ['-Path', path]), { cwd: path, timeoutMs: 5 * 60 * 1000 }, async () => undefined)
    const out = res.stdout.trim()
    if (res.code !== 0 || !out.startsWith('[')) throw new Error(scriptError(res, 5))
    const items = asArray(JSON.parse(out) as { path: string; bytes: number }[] | { path: string; bytes: number })
    await update($, foundAtom, () => ({ path, items: items.map(i => ({ path: String(i.path), bytes: Number(i.bytes) || 0 })), at: Date.now() }))
  } catch (err) {
    await update($, errorAtom, () => `Finding build output failed: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await update($, findingAtom, () => false)
  }
}

// The worktree config with the found folders added: bin folders as binaries, the rest as build output.
function configWithFound(current: Record<string, unknown>, found: string[]): Record<string, unknown> {
  const isBin = (p: string) => /(^|\/)bin$/i.test(p)
  const keep = (key: string) => (Array.isArray(current[key]) ? (current[key] as unknown[]).map(String) : [])
  const merge = (key: string, add: string[]) => [...new Set([...keep(key), ...add])]
  const next: Record<string, unknown> = { ...current, buildDirs: merge('buildDirs', found.filter(p => !isBin(p))) }
  const bins = found.filter(isBin)
  if (bins.length || keep('binaryDirs').length) next.binaryDirs = merge('binaryDirs', bins)
  return next
}

// Writes the found folders into .claude/worktrees-panel.json of the checkout this session runs in, keeping
// what is there, then scans so the build output line appears.
async function saveFound($: Dollar): Promise<void> {
  const found = await read($, foundAtom)
  const snap = await read($, snapshotAtom)
  const repo = await $.session.repo()
  if (!found || !repo || found.items.length === 0) return
  const checkout = worktreeOf(snap?.worktrees ?? [], await $.session.root()) || repo.root
  const file = `${checkout}\\.claude\\worktrees-panel.json`
  let current: Record<string, unknown> = {}
  try {
    current = JSON.parse(await $.fs.read(file)) as Record<string, unknown>
  } catch {
    // None yet, or unreadable: a new one.
  }
  try {
    await $.fs.write(file, `${JSON.stringify(configWithFound(current, found.items.map(i => i.path)), null, 2)}\n`)
  } catch (err) {
    await update($, errorAtom, () => `Could not write ${file}: ${err instanceof Error ? err.message : String(err)}`)
    return
  }
  await update($, foundAtom, () => null)
  $.ui.toast(`Saved ${file}. Commit it to share it with everyone in the repository.`)
  await refresh($, false)
  await measureSizes($, 'all')
}

// Opens the removal dialog for these worktrees, at the row it was asked on ('' for the group's heading).
async function openRemoval($: Dollar, paths: string[], at: string): Promise<void> {
  if (await isBusy($)) return
  await update($, viewAtom, v => ({ ...v, at }))
  await update($, selectedAtom, () => paths)
  await openConfirm($, false)
}

// The worktrees Remove All takes: ready to remove and losing nothing.
function removableReady(rows: WtRow[], cwd: string, now: number): WtRow[] {
  return rows.filter(r => groupOf(r) === 'done' && !notRemovable(r, cwd, now))
}

// The pane's data for Claude, as text it reads and as data: every worktree with its group, state and step.
function statusForTool(snap: WtSnapshot, sizes: WtSizes, filter: WtFilter, cwd: string, now: number) {
  const rows = snap.worktrees.filter(r => (filter === 'stale' ? isStale(r, now) : inFilter(groupOf(r), filter)))
  const data = rows.map(r => ({
    branch: r.branch,
    path: r.path,
    group: GROUPS.find(g => g.id === groupOf(r))!.title,
    status: statusOf(r),
    stale: isStale(r, now),
    nextStep: nextStep(r)?.text ?? '',
    uncommittedFiles: r.dirtyFiles,
    unpushedCommits: r.unpushed,
    behindRemote: r.behindRemote,
    behindBase: r.behindBase,
    pr: r.pr ? { id: r.pr.id, title: r.pr.title, status: r.pr.status, url: r.pr.url, review: r.pr.review ?? '', checks: r.pr.checks ?? '', conflicts: !!r.pr.conflicts } : null,
    workItem: r.workItem ?? null,
    sessions: r.sessions.filter(s => !s.archived).map(s => ({ id: s.id, title: s.title, waiting: s.waiting })),
    bytes: sizeOf(sizes, r.path),
    removable: !notRemovable(r, cwd, now),
    lastActivity: activity(r),
  }))
  const lines = [
    `Worktrees of ${snap.repo} (base ${snap.base}), scanned ${agoText(snap.generatedAt, now)}${filter === 'all' ? '' : `, filter ${filter}`}:`,
  ]
  for (const g of GROUPS) {
    const list = data.filter(d => d.group === g.title)
    if (!list.length) continue
    lines.push(`${g.title} (${list.length}):`)
    for (const d of list) {
      const facts = [
        d.status,
        d.stale ? 'stale' : '',
        d.uncommittedFiles ? plural(d.uncommittedFiles, 'uncommitted file') : '',
        d.unpushedCommits ? `${d.unpushedCommits} unpushed` : '',
        d.behindRemote ? `${d.behindRemote} behind its remote branch` : '',
        d.nextStep ? `next: ${d.nextStep}` : '',
        d.sessions.length ? `${plural(d.sessions.length, 'session')}${d.sessions.some(s => s.waiting) ? ', one waiting' : ''}` : 'no session',
        d.bytes ? fmtBytes(d.bytes) : '',
        d.workItem ? `work item ${d.workItem.id}${d.workItem.state ? ` (${d.workItem.state})` : ''}` : '',
      ].filter(Boolean)
      lines.push(`- ${d.branch || '(detached)'}: ${facts.join('; ')}. ${d.path}`)
    }
  }
  const branches = snap.branches ?? []
  if (branches.length) {
    const merged = branches.filter(b => b.merged || (b.gone && b.unique === 0)).length
    lines.push(`Local branches without a worktree: ${branches.length}, ${merged} of them merged or with their remote branch gone.`)
  }
  lines.push('Removing worktrees, deleting branches and other changes are done in the Worktrees pane (/worktrees); this tool only reads.')
  return { text: lines.join('\n'), data }
}

// Opens the full pane on one filter; the widget's counts call this.
async function openFiltered($: Dollar, filter: WtFilter): Promise<void> {
  paneSeen = true
  await update($, viewAtom, v => ({
    ...v,
    filter,
    search: '',
    collapsed: v.collapsed.filter(g => g !== filter),
  }))
  await $.ui.open({ id: PANE, title: TITLE })
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'worktrees',
      description: 'Show the git worktrees of this repository with their sessions, PR, push status and disk use',
      argumentHint: 'needs | review | ready | stale | clean | new <branch> | refresh | fetch',
    })
    // Claude reads the same data through a tool, in sessions in a git repository.
    if (await $.session.repo()) {
      await $.tool.register({
        name: 'worktrees_status',
        title: 'Worktrees status',
        description:
          'Lists the git worktrees of the repository this session is in, grouped as the Worktrees pane groups them (Needs You, In Review, Pushed No PR, Ready to Remove, Main Checkout), each with its branch, path, PR (reviews, checks, conflicts), uncommitted files, unpushed commits, sessions, disk use, the next step and whether it is stale, plus the local branches no worktree has checked out. Read-only: removal and other changes are made in the pane (/worktrees).',
        whenToUse: 'The person asks about their worktrees, which branches or PRs need them, or what can be cleaned up.',
        inputSchema: {
          type: 'object',
          properties: {
            filter: {
              type: 'string',
              enum: ['all', 'needs', 'review', 'done', 'stale'],
              description: 'Only one group: needs (Needs You), review (In Review), done (Ready to Remove), stale. Default all.',
            },
            refresh: { type: 'boolean', description: 'Scan again first instead of using the last scan (it takes a few seconds).' },
          },
        },
        isReadOnly: true,
      })
    }
    // A reload mid-action would leave the flags set forever.
    await update($, busyAtom, () => '')
    await update($, sizingAtom, () => false)
    await update($, progressAtom, () => null)
    await update($, sizeProgressAtom, () => null)
    const prefs = (await $.store.get('prefs')) as Partial<WtPrefs> | undefined
    if (prefs && typeof prefs === 'object') {
      await update($, prefsAtom, p => ({
        showArchived: typeof prefs.showArchived === 'boolean' ? prefs.showArchived : p.showArchived,
        autoOpen: typeof prefs.autoOpen === 'boolean' ? prefs.autoOpen : p.autoOpen,
        sort: SORTS.some(s => s.id === prefs.sort) ? prefs.sort : p.sort,
        colors: prefs.colors === 'light' || prefs.colors === 'dark' ? prefs.colors : p.colors,
      }))
    }
    const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version: string }
    await update($, versionAtom, v => ({ current: manifest.version, latest: v.latest }))
    await loadShared($)
    $.clock.every(60 * 1000, () => {
      void tick($)
    })
    const started = await next(e)
    if ((await read($, prefsAtom)).autoOpen && (await $.session.repo())) {
      void $.ui.open({ id: PANE, title: TITLE, placement: 'widget' })
    }
    return started
  })

  // Written out: the engine reads a matcher's tool name from the source.
  on('tool.run', { tool: 'mcp__worktrees-panel__worktrees_status' }, async ($, e) => {
    const input = e as unknown as { filter?: string; refresh?: boolean }
    const filter: WtFilter = (['all', 'needs', 'review', 'done', 'stale'] as const).find(f => f === input.filter) ?? 'all'
    await loadShared($)
    let snap = await read($, snapshotAtom)
    if (input.refresh || !snap) {
      await refresh($, false, false, true)
      snap = await read($, snapshotAtom)
    }
    if (!snap) {
      const why = (await read($, errorAtom)) || 'no scan yet'
      return { result: { error: why }, content: [{ type: 'text' as const, text: `No worktree data: ${why}` }] }
    }
    const out = statusForTool(snap, await read($, sizesAtom), filter, await $.session.cwd(), Date.now())
    return { result: { worktrees: out.data, branches: snap.branches ?? [] }, content: [{ type: 'text' as const, text: out.text }] }
  })

  on('command.run', { command: 'worktrees' }, async ($, e) => {
    paneSeen = true
    const [word = '', ...rest] = e.args.trim().split(/\s+/)
    const arg = word.toLowerCase()
    const filters: Record<string, WtFilter> = { all: 'all', needs: 'needs', review: 'review', ready: 'done', done: 'done', stale: 'stale' }
    const known = ['', 'clean', 'new', 'refresh', 'fetch', ...Object.keys(filters)]
    if (!known.includes(arg)) {
      return { text: `Unknown option "${word}". Use /worktrees with one of: needs, review, ready, stale, clean, new <branch>, refresh, fetch.` }
    }
    if (filters[arg]) await update($, viewAtom, v => ({ ...v, filter: filters[arg]!, search: '', collapsed: v.collapsed.filter(g => g !== filters[arg]) }))
    if (arg === 'new' || arg === 'clean') await update($, viewAtom, v => ({ ...v, filter: arg === 'clean' ? 'done' : v.filter, creating: arg === 'new' && !rest.length }))
    await $.ui.open({ id: PANE, title: TITLE })
    void checkVersion($)
    await loadShared($)
    let snap = await read($, snapshotAtom)
    const stale = !snap || Date.now() - snap.generatedAt > 60 * 1000
    if (arg === 'refresh' || arg === 'fetch') void refresh($, arg === 'fetch', true)
    // Clean judges the worktrees on a fresh scan; a removal cannot start while one runs anyway.
    else if (stale && arg === 'clean') {
      await refresh($, false)
      snap = await read($, snapshotAtom)
    } else if (stale) void refresh($, false)
    else void measureSizes($, 'stale')
    if (arg === 'new' && rest.length) {
      const view = await read($, viewAtom)
      void createWorktree($, rest.join(' '), view.newSession ?? true)
      return { text: `Creating a worktree for ${rest.join(' ')}.` }
    }
    if (arg === 'clean') {
      const ready = snap ? removableReady(snap.worktrees, await $.session.cwd(), Date.now()) : []
      if (ready.length === 0) return { text: 'Nothing is ready to remove.' }
      await openRemoval($, ready.map(r => r.path), '')
      return { text: `${plural(ready.length, 'worktree')} ready to remove: confirm in the pane.` }
    }
    return { text: 'Worktrees pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    paneSeen = true
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Link, Progress, Input, Select } = els
    const Svg = 'Svg' in els ? els.Svg : undefined
    const terminal = e.surface === 'terminal'
    // Fills and hover need a surface that draws translucent color; the terminal gets plain colored text.
    const tint = (c: Color): Color | undefined => (terminal ? undefined : (TINTS[c as string] ?? TINTS.subtle))
    const fill = (c: string): string | undefined => (terminal ? undefined : c)
    // The desktop app draws the pane as SVG strips (art.ts). Elsewhere a Button around a picture draws its
    // label alone, so the other surfaces keep the plain elements.
    const art = e.surface === 'desktop' && !!Svg
    const W = Math.max(280, Math.floor(e.props.bodyColumns * CELL_PX))
    // A picture without a width of its own fills its slot: it asks for more than there is, in coarse steps
    // so that a resize seldom changes it. The height is always set: the app gives a changed picture a new
    // element, flat until it has loaded, and the list would collapse and the pane jump to its top.
    const slotW = Math.ceil((W * 1.5) / 500) * 500
    const pic = (source: string, alt: string, width = slotW) =>
      Svg ? <Svg source={source} alt={alt} width={width} height={Number(/ height="(\d+)"/.exec(source)![1])} /> : null
    const snap = await read($, snapshotAtom)
    const busy = await read($, busyAtom)
    const sizes = await read($, sizesAtom)
    const now = Date.now()
    const rows = snap?.worktrees ?? []

    const prefs = await read($, prefsAtom)
    const version = await read($, versionAtom)
    const sortBy = prefs.sort ?? 'recent'
    const scheme: Scheme = prefs.colors ?? 'auto'
    const byGroup = new Map<WtGroup, WtRow[]>(GROUPS.map(g => [g.id, []]))
    for (const r of rows) byGroup.get(groupOf(r))?.push(r)
    // Ties, such as sizes not measured yet, fall back to the most recent first.
    const sortKey = SORTS.find(s => s.id === sortBy)!.key
    for (const list of byGroup.values()) list.sort((a, b) => sortKey(a, b, sizes) || activity(b) - activity(a))
    const groupBytes = (g: WtGroup) => (byGroup.get(g) ?? []).reduce((t, r) => t + sizeOf(sizes, r.path), 0)
    const count = (g: WtGroup) => byGroup.get(g)?.length ?? 0
    const withBytes = (b: number) => (b ? ` · ${fmtBytes(b)}` : '')

    // The minimized widget: colored counts, each opening the pane on its filter.
    if (e.props.placement === 'widget') {
      // The desktop draws a Button's text plain, so the color sits beside it.
      const pill = (key: string, f: WtFilter, text: string, color: Color) => (
        <Box flexDirection="row" alignItems="center">
          <Text color={color}>{`${iconOf(f as WtGroup)} `}</Text>
          <Button key={key} plain onPress={() => openFiltered($, f)}>
            <Text color={color} weight="semibold">
              {text}
            </Text>
          </Button>
        </Box>
      )
      return (
        <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
          {count('needs') > 0 ? pill('w-needs', 'needs', `${count('needs')} need you`, 'warning') : null}
          {count('review') > 0 ? pill('w-review', 'review', `${count('review')} in review`, 'merged') : null}
          {count('done') > 0 ? pill('w-done', 'done', `${count('done')} ready to remove${withBytes(groupBytes('done'))}`, 'success') : null}
          {snap && count('needs') + count('review') + count('done') === 0 ? <Text color="success">All clear</Text> : null}
          {snap?.prIssue && snap.prIssue.kind !== 'partial' ? (
            <Button key="w-pr" plain onPress={() => openFiltered($, 'all')}>
              <Text color="warning">⚠ no PR data</Text>
            </Button>
          ) : null}
          <Text dimColor>
            {snap ? `${plural(rows.length, 'worktree')} · ${ago(snap.generatedAt, now)}` : 'No scan yet'}
            {busy ? ` · ${busy}` : ''}
          </Text>
          <Button key="w-refresh" plain dimColor label={busy ? '↻ …' : '↻ Refresh'} onPress={() => void refresh($, false, true)} />
        </Box>
      )
    }

    const sizing = await read($, sizingAtom)
    const progress = await read($, progressAtom)
    const sizeProgress = await read($, sizeProgressAtom)
    const progressBar = (
      <Progress
        label={busy}
        value={progress ? progress.value : undefined}
        max={progress ? Math.max(1, progress.max) : undefined}
        valueText={progress ? `${progress.value} of ${progress.max}${progress.text ? ` · ${progress.text}` : ''}` : undefined}
      />
    )
    const view = await read($, viewAtom)
    const error = await read($, errorAtom)
    const notice = await read($, noticeAtom)
    const selected = await read($, selectedAtom)
    const confirm = await read($, confirmAtom)
    const cwd = await $.session.cwd()
    // Where the session was started: unlike its cwd, a `cd` does not move it.
    const herePath = worktreeOf(rows, await $.session.root())
    const totalBytes = rows.reduce((t, r) => t + (r.main ? 0 : sizeOf(sizes, r.path)), 0)
    const bytesOf = (paths: string[]) => paths.reduce((t, p) => t + sizeOf(sizes, p), 0)
    const prIssueHidden = await read($, prIssueHiddenAtom)
    const prIssue = snap?.prIssue ?? null
    const provider = snap?.provider
    const help = prIssue && prIssue.kind !== prIssueHidden ? prHelp(provider, prIssue.kind) : null
    const prCard =
      prIssue && help ? (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="warning" paddingX={1} backgroundColor={tint('warning')}>
          <Box flexDirection="column">
            <Text weight="semibold" color="warning">{`⚠ ${help.title}`}</Text>
            <Text dimColor>{help.impact}</Text>
          </Box>
          <Box flexDirection="column">
            {help.steps.map((step, i) => (
              <Text key={`pr-step:${i}`}>{`${i + 1}. ${step}`}</Text>
            ))}
          </Box>
          {prIssue.detail ? <Text dimColor>{prIssue.detail}</Text> : null}
          <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
            {help.token && provider?.tokenPage ? <Link href={provider.tokenPage} label="Open Token Page" /> : null}
            {help.signIn && provider?.home ? <Link href={provider.home} label={`Open ${provider.name}`} /> : null}
            {help.token && provider?.kind === 'ado' ? (
              <Button
                key="pr-store"
                label="Store Token…"
                onPress={async () => {
                  // Its own console window: the token is typed there and never passes through the panel.
                  const script = `${$.plugin.root}/scripts/set-pat.ps1`.replace(/\//g, '\\')
                  const arg = (v: string) => `'"${v.replace(/'/g, "''")}"'`
                  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script]
                    .concat(['-Target', provider.tokenName, '-AdoApi', provider.api, '-TokenPage', provider.tokenPage, '-Org', provider.org])
                    .map(arg)
                  await $.process.run(['powershell.exe', '-NoProfile', '-Command', `Start-Process powershell.exe -ArgumentList ${args.join(',')}`])
                  $.ui.toast('A window asks for the token. Press Retry here once it is stored.')
                }}
              />
            ) : null}
            <Button key="pr-retry" label="Retry" onPress={() => void refresh($, false)} />
            <Button key="pr-hide" plain dimColor label="Hide" onPress={() => update($, prIssueHiddenAtom, () => prIssue.kind)} />
          </Box>
        </Box>
      ) : null

    const removableDone = removableReady(rows, cwd, now)

    const setPrefs = async (change: (p: WtPrefs) => WtPrefs) => {
      const nextPrefs = await update($, prefsAtom, change)
      await $.store.set('prefs', nextPrefs)
    }
    const setView = (change: (v: WtView) => WtView) => update($, viewAtom, change)
    const setFilter = (f: WtFilter) =>
      setView(v => ({ ...v, filter: f, collapsed: f === 'all' ? v.collapsed : v.collapsed.filter(g => g !== f) }))
    const openSession = (id: string) => shellOpen($, `claude://claude.ai/epitaxy/${id}`, 'link')
    const openFolder = (path: string) => shellOpen($, path, 'folder')
    // A tooltip: shown above the control while the pointer is on it. Dark on light text reads on any theme.
    // A control that may shrink (shrink) lets a truncating Text in it cut its words instead of running on.
    const withTip = (
      key: string,
      tip: string,
      control: ReturnType<typeof Button> | ReturnType<typeof Text>,
      side: 'left' | 'right' = 'right',
      shrink = false,
    ) =>
      // The terminal has no pointer hover: the control alone.
      terminal ? (
        control
      ) : (
      <Box key={`tip:${key}`} position="relative" flexShrink={shrink ? 1 : 0} minWidth={shrink ? 0 : undefined}>
        {control}
        <Box
          position="absolute"
          top={-1}
          {...(side === 'left' ? { left: 0 } : { right: 0 })}
          display="none"
          hover={{ display: 'flex' }}
        >
          <Text color="#F1EFE8" backgroundColor="#2C2C2A" size="footnote" wrap="truncate-end">
            {` ${tip} `}
          </Text>
        </Box>
      </Box>
    )
    const copy = async (text: string, surface: typeof e.surface) => {
      await $.ui.copy({ text, surface })
      $.ui.toast(`Copied ${text}`)
    }

    // While a scan runs the old list stays, under a progress bar; outside the desktop app it is dimmed.
    const cleaning = busy.startsWith('Deleting build')
    const fetching = busy.startsWith('Fetching')
    const scanning = fetching || busy.startsWith('Refreshing')
    const rowBusy = ROW_BUSY.test(busy)
    const removing = !!busy && !scanning && !cleaning && !rowBusy && busy !== QUIET_BUSY
    // While an action runs no other can start: all it does not concern is greyed out. On the desktop a
    // cover does it, which takes the presses too and leaves the pictures under it as they are.
    const locked = cleaning || removing || rowBusy
    const veil = (node: ReturnType<typeof Box> | null) =>
      art && locked && node ? (
        <Box position="relative" flexDirection="column">
          {node}
          <Box position="absolute" top={0} bottom={0} left={0} right={0} overflow="hidden">
            {pic(veilArt(scheme), '')}
          </Box>
        </Box>
      ) : (
        node
      )

    // The search filters as you type and takes the row's room; the scan buttons sit at its end. The
    // placeholder stays one word: a narrow field cuts a longer one.
    const toolbar = (
      <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
        <Box flexGrow={1} flexShrink={1}>
          <Input
            key="search"
            placeholder="Search"
            value={view.search}
            submitLabel="↵"
            onInput={text => void setView(v => ({ ...v, search: text }))}
            onSubmit={text => void setView(v => ({ ...v, search: text }))}
          />
        </Box>
        <Button
          key="refresh"
          label={scanning && !fetching ? '↻ Refreshing…' : '↻ Refresh'}
          onPress={() => void refresh($, false, true)}
        />
        <Button key="fetch" label={fetching ? '⇣ Fetching…' : '⇣ Fetch'} onPress={() => void refresh($, true, true)} />
        {snap && !view.creating ? <Button key="new" label="New Worktree…" onPress={() => setView(v => ({ ...v, creating: true }))} /> : null}
      </Box>
    )
    // The New Worktree form: a branch name, and whether a session starts in it.
    const newSession = view.newSession ?? true
    const creator =
      snap && view.creating ? (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="suggestion" paddingX={1}>
          <Text weight="semibold">New Worktree</Text>
          <Input
            key="new-branch"
            placeholder="Branch name"
            submitLabel="Create"
            onSubmit={text => void createWorktree($, text, newSession)}
          />
          <Text dimColor>
            {`A branch you have locally or on origin is checked out; any other name becomes a new branch from ${snap.base}. The folder goes in ${worktreeFolder(snap, snap.repo, '<branch>').replace(/[\\/][^\\/]+$/, '')}.`}
          </Text>
          <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
            <Button
              key="new-session"
              plain
              label={`${box(newSession)} Start a Claude session in it`}
              onPress={() => setView(v => ({ ...v, newSession: !(v.newSession ?? true) }))}
            />
            <Box flexGrow={1} />
            <Button key="new-cancel" label="Cancel" onPress={() => setView(v => ({ ...v, creating: false }))} />
          </Box>
        </Box>
      ) : null

    // Where the data comes from and how fresh it is, under the pane's own title.
    const subtitleText = snap
      ? `${snap.repo} · base ${snap.base} · updated ${agoText(snap.generatedAt, now)}` +
        (sizing ? ` · measuring sizes${sizeProgress ? ` ${sizeProgress.value} of ${sizeProgress.max}` : '...'}` : '') +
        (snap.prEnabled ? '' : ' · no PR data')
      : ''
    const doing =
      scanning || locked
        ? `⧗ ${busy.replace(/\.+$/, '…')}${progress ? ` ${progress.value} of ${progress.max}${progress.text ? ` · ${progress.text}` : ''}` : ''}` +
          (scanning && snap ? ` · the list is from ${agoText(snap.generatedAt, now)}` : '')
        : ''
    const subtitle = art && (snap || doing) ? (
      pic(
        headerArt(W, scheme, {
          title: TITLE,
          subtitle: doing || subtitleText,
          share: doing ? (progress ? progress.value / Math.max(1, progress.max) : 0) : undefined,
        }),
        `${TITLE}: ${doing || subtitleText}`,
      )
    ) : !snap ? null : (
      <Text dimColor>{subtitleText}</Text>
    )

    // The filter: one segmented control, the selected segment raised. On the desktop each segment is a
    // drawn piece of the track, its own press.
    const staleCount = rows.filter(r => isStale(r, now)).length
    const segments: [WtFilter, string, number][] = [
      ['all', 'All', rows.length],
      ['needs', 'Needs You', count('needs')],
      ['review', 'In Review', count('review')],
      ['done', 'Ready', count('done')],
      // Shown only when there is something stale, or the filter is on.
      ...(staleCount > 0 || view.filter === 'stale' ? [['stale', 'Stale', staleCount] as [WtFilter, string, number]] : []),
    ]
    const segment = ([f, name, n]: [WtFilter, string, number], i: number) => {
      const chosen = view.filter === f
      if (art) {
        const a = segmentArt(scheme, { label: name, count: String(n), chosen, first: i === 0, last: i === segments.length - 1 })
        return (
          <Button key={`filter:${f}`} plain label={`${name} ${n}`} onPress={() => setFilter(f)}>
            {pic(a.svg, `${name} ${n}${chosen ? ', shown' : ''}`, a.width)}
          </Button>
        )
      }
      return (
        <Box key={`seg:${f}`} paddingX={1} backgroundColor={chosen ? fill(RAISED) : undefined}>
          <Button key={`filter:${f}`} plain dimColor={!chosen} label={`${name} ${n}`} onPress={() => setFilter(f)} />
        </Box>
      )
    }
    // The order sits at the row's end as a pop-up button, as a Finder window's Sort By.
    const controls = (
      <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
        <Box flexDirection="row" gap={0} backgroundColor={art ? undefined : fill(TRACK)}>
          {segments.map(segment)}
        </Box>
        <Box flexGrow={1} />
        {rows.length > 0 ? (
          <Select
            key="sort"
            label="Sort by"
            options={SORTS.map(s => ({ value: s.id, label: s.label }))}
            value={sortBy}
            onSelect={v => {
              const pick = SORTS.find(s => s.id === v)
              if (pick) void setPrefs(p => ({ ...p, sort: pick.id }))
            }}
          />
        ) : null}
      </Box>
    )

    // Disk by group: a bar where the surface draws SVG, and a legend that also stands alone on the terminal.
    const barGroups = GROUPS.filter(g => g.id !== 'main')
      .map(g => ({ ...g, bytes: groupBytes(g.id) }))
      .filter(g => g.bytes > 0)
    let bar: string | null = null
    if (Svg && totalBytes > 0) {
      let x = 0
      const gap = 6
      const room = 1000 - gap * (barGroups.length - 1)
      const rects = barGroups.map(g => {
        const w = Math.max(2, (g.bytes / totalBytes) * room)
        const r = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="10" rx="3" fill="${g.hex}"/>`
        x += w + gap
        return r
      })
      bar = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="10" viewBox="0 0 1000 10" preserveAspectRatio="none">${rects.join('')}</svg>`
    }
    // "11 worktrees use 192 GB · D: Data has 412 GB free of 1.8 TB": the worktrees' share of their drive.
    const disk = snap?.disk
    const usage = totalBytes ? ` ${rows.length === 1 ? 'uses' : 'use'} ${fmtBytes(totalBytes)}` : ''
    const diskText = disk?.total
      ? ` · ${disk.name}${disk.label ? ` ${disk.label}` : ''} has ${fmtBytes(disk.free)} free of ${fmtBytes(disk.total)}`
      : ''
    // The storage card's top: the sentence, the bar (the pane's one bold element) and its key.
    const storage = snap ? (
      <Box flexDirection="column">
        <Text>
          {`${plural(rows.length, 'worktree')}${usage}`}
          <Text dimColor>{diskText}</Text>
        </Text>
        {bar && Svg ? (
          <Svg
            source={bar}
            height={10}
            alt={barGroups.map(g => `${g.title} ${fmtBytes(g.bytes)}`).join(', ')}
          />
        ) : null}
        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          {barGroups.map(g => (
            <Text key={`leg:${g.id}`}>
              <Text color={g.hex}>● </Text>
              <Text dimColor>{g.title}</Text>
              <Text dimColor tabular>{` ${fmtBytes(g.bytes)}`}</Text>
            </Text>
          ))}
        </Box>
      </Box>
    ) : (
      <Text dimColor>No data yet.</Text>
    )

    const query = view.search.trim()
    // The groups drawn, with the rows each shows.
    const shownGroups = GROUPS.filter(g => inFilter(g.id, view.filter))
      .map(g => ({
        g,
        list: (byGroup.get(g.id) ?? []).filter(r => matches(r, query) && (view.filter !== 'stale' || isStale(r, now))),
        folded: !query && view.filter === 'all' && view.collapsed.includes(g.id),
      }))
      .filter(x => x.list.length > 0)
    const drawn = new Set(shownGroups.flatMap(x => (x.folded ? [] : x.list.map(r => r.path))))
    // The removal's dialog, progress and result sit where it was asked for: under that row, else under the
    // Ready to Remove heading, else above the list.
    const panelRow = view.at && drawn.has(view.at) ? view.at : ''
    // On the desktop each picked row offers the removal at its own end; the bar is for picks out of sight.
    const selectionBar =
      selected.length > 0 && !(art && selected.some(p => drawn.has(p))) ? (
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          <Button
            key="remove"
            variant="primary"
            label={`Remove ${selected.length} Selected${withBytes(bytesOf(selected))}…`}
            onPress={() => askRemoval(selected, '')}
          />
          <Button key="pick-none" label="Clear Selection" onPress={() => update($, selectedAtom, () => [])} />
        </Box>
      ) : null

    const clean = await read($, cleanAtom)
    const cleanItemOf = (row: WtRow): WtCleanItem => {
      const b = buildOf(sizes, row.path)
      const keep = notRemovable(row, cwd, now)
      return {
        path: row.path,
        name: row.branch || row.name,
        obj: b.obj,
        bin: b.bin,
        risk: keep === 'session active' || keep === 'this session' ? keep : '',
      }
    }
    const openClean = async (origin: string, list: WtRow[]) => {
      await update($, cleanAtom, prev => ({
        origin,
        items: list.map(cleanItemOf),
        includeBin: prev?.includeBin ?? false,
        result: '',
      }))
      void reveal($, 'clean-cancel')
    }
    // The dialog, its progress or its result, drawn where it was opened from.
    const cleanView = (origin: string) => {
      if (!clean || clean.origin !== origin) return null
      if (cleaning) return progressBar
      if (clean.result) {
        return (
          <Box flexDirection="column">
            <Text>{clean.result}</Text>
            <Button key="clean-ok" plain dimColor label="Dismiss" onPress={() => update($, cleanAtom, () => null)} />
          </Box>
        )
      }
      if (clean.items.length === 0) return null
      const patterns = snap?.build ?? { dirs: [], binaries: [] }
      const objSum = clean.items.reduce((t, i) => t + i.obj, 0)
      const binSum = clean.items.reduce((t, i) => t + i.bin, 0)
      const risky = clean.items.filter(i => i.risk)
      return (
        <Box flexDirection="column" gap={1} borderStyle="round" borderColor="suggestion" paddingX={1}>
          <Text weight="semibold">
            {`Delete build output in ${plural(clean.items.length, 'worktree')}? It frees about ${fmtBytes(
              objSum + (clean.includeBin ? binSum : 0),
            )}.`}
          </Text>
          <Box flexDirection="column">
            {clean.items.map(i => (
              <Text key={`clean-item:${i.path}`}>
                <Text color="suggestion">⌫ </Text>
                {i.name}
                <Text dimColor>
                  {`  build ${fmtBytes(i.obj)}${clean.includeBin && i.bin ? `  + binaries ${fmtBytes(i.bin)}` : ''}`}
                </Text>
                {i.risk ? <Text color="warning">{`  - ${i.risk}`}</Text> : ''}
              </Text>
            ))}
          </Box>
          <Text dimColor>
            {`Deletes the build output (${patterns.dirs.join(', ')}), only folders git ignores. Sources stay; the next build makes it again.`}
          </Text>
          {risky.length > 0 ? (
            <Text color="warning">A session is active in a worktree marked above: a build running there would break.</Text>
          ) : null}
          {patterns.binaries.length > 0 ? (
            <Button
              key="clean-bin"
              plain
              label={`${box(clean.includeBin)} Also delete binaries (${patterns.binaries.join(', ')}, ${fmtBytes(binSum)}): running them needs a build first`}
              onPress={() => update($, cleanAtom, c => (c ? { ...c, includeBin: !c.includeBin } : c))}
            />
          ) : null}
          <Box flexDirection="row" gap={1}>
            <Button key="clean-go" variant="primary" label="Delete Build Output" onPress={() => void runClean($)} />
            <Button key="clean-cancel" label="Cancel" onPress={() => update($, cleanAtom, () => null)} />
          </Box>
        </Box>
      )
    }
    // Idle worktrees: no session active in the last minutes, not this session's, not the main checkout.
    const cleanable = rows.filter(r => !r.main && r.status !== 'missing' && buildOf(sizes, r.path).obj > 0)
    const idleCleanable = cleanable.filter(r => !cleanItemOf(r).risk)
    const buildTotal = cleanable.reduce((t, r) => t + buildOf(sizes, r.path).obj + buildOf(sizes, r.path).bin, 0)
    const idleObj = idleCleanable.reduce((t, r) => t + buildOf(sizes, r.path).obj, 0)
    const buildLine =
      buildTotal > 0 ? (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Box flexGrow={1} flexShrink={1}>
              <Text>
                Build output
                <Text dimColor>{` · ${fmtBytes(buildTotal)} in ${plural(cleanable.length, 'worktree')}`}</Text>
              </Text>
            </Box>
            {idleCleanable.length > 0 && !(clean && clean.origin === 'all') ? (
              <Button
                key="clean-idle"
                label={`Delete Idle Build Output · ${fmtBytes(idleObj)}…`}
                onPress={() => openClean('all', idleCleanable)}
              />
            ) : null}
          </Box>
          {cleanView('all')}
        </Box>
      ) : (
        cleanView('all')
      )

    // Storage, grouped in one card: the worktrees' share of the drive, then their build output. On the
    // desktop the card is drawn, and the delete button laid over the end of its foot.
    const idleLabel = `Delete Idle Build Output · ${fmtBytes(idleObj)}…`
    const idlePill =
      art && idleCleanable.length > 0 && !(clean && clean.origin === 'all')
        ? pillArt(scheme, idleLabel, '', { height: BUILD_H, right: 12 })
        : null
    const buildText = ` · ${fmtBytes(buildTotal)} in ${plural(cleanable.length, 'worktree')}`
    const storageCard =
      art && snap ? (
        <Box flexDirection="column">
          {veil(
            pic(
              storageArt(W, scheme, {
                lead: `${plural(rows.length, 'worktree')}${totalBytes ? ` ${rows.length === 1 ? 'uses' : 'use'} ` : ''}`,
                strong: totalBytes ? fmtBytes(totalBytes) : '',
                rest: diskText,
                parts: barGroups.map(g => ({ tone: g.id, title: g.title, bytes: g.bytes, label: fmtBytes(g.bytes) })),
                roundBottom: buildTotal <= 0,
              }),
              `${plural(rows.length, 'worktree')}${usage}${diskText}${barGroups.map(g => `; ${g.title} ${fmtBytes(g.bytes)}`).join('')}`,
            ),
          )}
          {buildTotal > 0
            ? veil(
                <Box key="build" position="relative">
                  {pic(buildArt(W, scheme, { lead: 'Build output', rest: buildText, reserve: idlePill?.width ?? 0 }), `Build output${buildText}`)}
                  {idlePill ? (
                    <Box position="absolute" right={0} top={0}>
                      <Button key="clean-idle" plain label={idleLabel} onPress={() => openClean('all', idleCleanable)}>
                        {pic(idlePill.svg, idleLabel, idlePill.width)}
                      </Button>
                    </Box>
                  ) : null}
                </Box>,
              )
            : null}
          {cleanView('all')}
        </Box>
      ) : (
        <Box flexDirection="column" gap={1} paddingX={1} backgroundColor={fill(CELL)}>
          {storage}
          {buildLine}
        </Box>
      )

    const atRisk = confirm?.items.filter(i => i.ok && i.unpushed) ?? []
    const atRiskCommits = atRisk.reduce((t, i) => t + (i.unpushed ?? 0), 0)
    const confirmView = confirm ? (
      <Box flexDirection="column" gap={1} borderStyle="round" borderColor="warning" paddingX={1}>
        <Text weight="semibold">
          {`Remove ${plural(confirm.items.filter(i => i.ok).length, 'worktree')}`}
          {withBytes(confirm.items.filter(i => i.ok).reduce((t, i) => t + i.bytes, 0))}?
        </Text>
        <Box flexDirection="column">
          {confirm.items.map(i => (
            <Text color={i.ok ? undefined : 'inactive'}>
              <Text color={i.ok ? 'success' : 'inactive'}>{i.ok ? '● remove  ' : '○ skip    '}</Text>
              {i.name}
              {i.bytes ? `  (${fmtBytes(i.bytes)})` : ''}
              {i.ok ? (confirm.deleteBranches && i.branchAction !== 'none' ? '  + delete branch' : '') : `  - ${i.reason}`}
              {i.ok && i.unpushed ? <Text color="warning">{`  - ${plural(i.unpushed, 'unpushed commit')}, branch kept`}</Text> : ''}
              {i.ok && i.reason ? <Text color="warning">{`  - ${i.reason}`}</Text> : ''}
            </Text>
          ))}
        </Box>
        {atRisk.length > 0 ? (
          <Box flexDirection="column">
            <Text color="error" weight="semibold">
              {`⚠ You can lose work: ${plural(atRiskCommits, 'commit')} in ${plural(atRisk.length, 'worktree')} ${atRiskCommits === 1 ? 'is' : 'are'} only on this computer.`}
            </Text>
            <Text>
              The folder goes, the local branch stays with the commits, and this pane no longer lists it. Delete
              that branch later and the work is gone. Push first to have a copy on origin.
            </Text>
          </Box>
        ) : null}
        <Text dimColor>
          Each folder is deleted with its build output and other ignored files. Links to shared data are
          unlinked first. Worktrees with uncommitted changes are skipped.
        </Text>
        <Box flexDirection="column">
          <Button
            key="opt-branches"
            plain
            label={`${box(confirm.deleteBranches)} Delete local branches (merged / empty only)`}
            onPress={() => update($, confirmAtom, c => (c ? { ...c, deleteBranches: !c.deleteBranches } : c))}
          />
          <Button
            key="opt-sub"
            plain
            label={`${box(confirm.discardSubmodules)} Discard edits inside submodules`}
            onPress={async () => {
              const c = await read($, confirmAtom)
              await openConfirm($, !(c?.discardSubmodules ?? false))
            }}
          />
          <Button
            key="opt-archive"
            plain
            label={`${box(confirm.archiveSessions)} Archive their sessions (and idle ones they started)`}
            onPress={() => update($, confirmAtom, c => (c ? { ...c, archiveSessions: !c.archiveSessions } : c))}
          />
        </Box>
        <Box flexDirection="row" gap={1}>
          {confirm.items.some(i => i.ok) ? (
            <Button
              key="do-remove"
              variant="primary"
              label={`Remove ${confirm.items.filter(i => i.ok).length}${atRisk.length > 0 ? ' Anyway' : ''}`}
              onPress={() => void confirmRemoval($)}
            />
          ) : null}
          <Button
            key="cancel-remove"
            label="Cancel"
            onPress={async () => {
              await setView(v => ({ ...v, at: '' }))
              await update($, confirmAtom, () => null)
            }}
          />
        </Box>
      </Box>
    ) : null

    const sessionButton = (s: WtSession) => {
      const waiting = s.waiting && !s.archived
      return (
        <Box flexDirection="row" alignItems="center">
          <Text color={waiting ? 'warning' : 'inactive'}>● </Text>
          <Button key={`sess:${s.id}`} onPress={() => openSession(s.id)}>
            <Text dimColor={s.archived}>{s.title || '(untitled)'}</Text>
            <Text dimColor>{` · ${waiting ? 'waiting' : ago(s.lastActivity, now)}${s.archived ? ' · archived' : ''}`}</Text>
          </Button>
        </Box>
      )
    }

    const askRemoval = (paths: string[], at: string) => openRemoval($, paths, at)
    // What runs on a row now, '' for nothing.
    const actingOn = (row: WtRow): string => {
      if (removing && busy.startsWith('Removing')) return confirm?.items.some(i => i.ok && i.path === row.path) ? '⧗ removing…' : ''
      if (removing) return selected.includes(row.path) ? '⧗ checking…' : ''
      if (cleaning) return clean?.items.some(i => i.path === row.path) ? '⧗ deleting…' : ''
      return rowBusy && busy.endsWith(` ${row.branch || row.name}...`) ? `⧗ ${busy.split(' ')[0]!.toLowerCase()}…` : ''
    }

    // The Commit step opens the row's details at its message box.
    const openCommitBox = async (row: WtRow) => {
      await setView(v => ({ ...v, expanded: v.expanded.includes(row.path) ? v.expanded : [...v.expanded, row.path] }))
      void reveal($, `msg:${row.path}`)
    }
    // Starts a session in a worktree, the row saying so meanwhile.
    const startHere = async (row: WtRow, prompt: string) => {
      if (await isBusy($)) return
      await update($, busyAtom, () => `Starting a session in ${row.branch || row.name}...`)
      try {
        await startSession($, row, prompt)
      } finally {
        await update($, busyAtom, () => '')
      }
    }

    const details = (row: WtRow, keep: string) => {
      const withArchived = prefs.showArchived || (view.archived ?? []).includes(row.path)
      const shown = row.sessions.filter(s => withArchived || !s.archived)
      const hidden = row.sessions.length - shown.length
      const facts = factsLine(row, now)
      // Text entries only: a scan held from before 0.1.13 may have a list as a string or as an object.
      const log = asArray(row.log).filter(isText)
      const dirty = asArray(row.dirty).filter(isText)
      const unticked = view.unticked?.[row.path] ?? []
      const picked = dirty.filter(d => !unticked.includes(d))
      const tick = (d: string) =>
        setView(v => {
          const cur = v.unticked?.[row.path] ?? []
          return { ...v, unticked: { ...(v.unticked ?? {}), [row.path]: cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d] } }
        })
      const canPush = !!row.branch && row.unpushed > 0 && row.status !== 'missing'
      const working = rowBusy && busy.endsWith(` ${row.branch || row.name}...`)
      return (
        <Box
          flexDirection="column"
          gap={1}
          {...(art
            ? // Inside the drawn card, in its fill, lined up under the branch name.
              { paddingLeft: 7, paddingRight: 2, paddingY: 1, backgroundColor: fill(CELL) }
            : { marginLeft: 2, paddingX: 1, backgroundColor: tint('subtle') })}
        >
          {working ? <Text color="warning">{`⧗ ${busy}`}</Text> : null}
          {veil(
            <Box flexDirection="column" gap={1}>
              <Box flexDirection="column">
                {facts ? <Text dimColor>{facts}</Text> : null}
                {row.pr ? <Link href={row.pr.url} label={`PR ${row.pr.id} · ${row.pr.title} (${row.pr.status})`} /> : null}
                {row.pr && prFacts(row.pr) ? <Text dimColor>{prFacts(row.pr)}</Text> : null}
                {row.workItem ? (
                  <Link
                    href={row.workItem.url}
                    label={
                      row.workItem.title
                        ? `${row.workItem.type || 'Work item'} ${row.workItem.id} · ${row.workItem.title}${row.workItem.state ? ` (${row.workItem.state})` : ''}`
                        : `Work item ${row.workItem.id}`
                    }
                  />
                ) : null}
                {row.status === 'detached' ? <Text dimColor>{detachedText(row)}</Text> : null}
                {keep && keep !== 'main checkout' ? <Text dimColor>{`kept from cleanup: ${keep}`}</Text> : null}
                <Text dimColor mono>
                  {row.path}
                </Text>
              </Box>
              {row.dirtyFiles > 0 && row.status !== 'missing' ? (
                <Box flexDirection="column">
                  <Text weight="semibold">
                    Uncommitted Changes
                    <Text dimColor>{`  ${row.dirtyFiles}`}</Text>
                  </Text>
                  {/* Commit and Discard take the ticked files; untick one to leave it out. */}
                  {dirty.map(d => {
                    const isTicked = !unticked.includes(d)
                    const kind = changeOf(d.slice(0, 2))
                    // A modified file opens as a diff against the last commit; a deleted one has nothing to open.
                    const look = kind === 'modified' || kind === 'type changed' ? 'Diff' : kind === 'deleted' ? '' : 'Open'
                    return (
                      <Box key={`frow:${row.path}:${d}`} flexDirection="row" gap={1} alignItems="center">
                        <Box flexShrink={1} minWidth={0}>
                          <Button key={`file:${row.path}:${d}`} plain onPress={() => tick(d)}>
                            <Text color={isTicked ? 'suggestion' : 'inactive'}>{`${box(isTicked)} `}</Text>
                            <Text dimColor>{`${kind.padEnd(9)} `}</Text>
                            <Text mono dimColor={!isTicked} wrap="truncate-middle">
                              {pathsOf(d).join(' → ')}
                            </Text>
                          </Button>
                        </Box>
                        {look ? (
                          <Button key={`look:${row.path}:${d}`} plain dimColor label={look} onPress={() => openChange($, row, d)} />
                        ) : null}
                      </Box>
                    )
                  })}
                  {row.dirtyFiles > dirty.length ? (
                    <Text dimColor>{`and ${row.dirtyFiles - dirty.length} more, not listed, which Commit and Discard leave out`}</Text>
                  ) : null}
                  {/* Enter or the button commits the ticked files. */}
                  <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center" marginTop={1}>
                    <Input
                      key={`msg:${row.path}`}
                      placeholder="Commit message"
                      value={view.drafts?.[row.path] ?? ''}
                      submitLabel={`Commit ${plural(picked.length, 'File')}`}
                      onInput={text => void setView(v => ({ ...v, drafts: { ...(v.drafts ?? {}), [row.path]: text } }))}
                      onSubmit={text => commitTicked($, row, text, unticked)}
                    />
                    {picked.length > 0 ? (
                      <Button key={`suggest:${row.path}`} label="Suggest Message" onPress={() => suggestMessage($, row, picked)} />
                    ) : null}
                    {picked.length > 0 && view.discard !== row.path ? (
                      <Button
                        key={`discard:${row.path}`}
                        label={`Discard ${plural(picked.length, 'File')}…`}
                        onPress={() => setView(v => ({ ...v, discard: row.path }))}
                      >
                        <Text color="error">{`Discard ${plural(picked.length, 'File')}…`}</Text>
                      </Button>
                    ) : null}
                  </Box>
                  {picked.length > 0 && view.discard === row.path ? (
                    <Box flexDirection="column" marginTop={1}>
                      <Text>{discardText(picked)}</Text>
                      <Box flexDirection="row" gap={1}>
                        <Button
                          key={`discard-yes:${row.path}`}
                          label={`Discard ${plural(picked.length, 'File')}`}
                          onPress={() => discardTicked($, row, picked)}
                        >
                          <Text color="error">{`Discard ${plural(picked.length, 'File')}`}</Text>
                        </Button>
                        <Button key={`discard-no:${row.path}`} label="Cancel" onPress={() => setView(v => ({ ...v, discard: '' }))} />
                      </Box>
                    </Box>
                  ) : null}
                </Box>
              ) : null}
              {log.length > 0 || canPush ? (
                <Box flexDirection="column">
                  <Text weight="semibold">
                    {row.remote ? 'Unpushed Commits' : 'Commits Never Pushed'}
                    <Text dimColor>{`  ${row.unpushed}`}</Text>
                  </Text>
                  {log.map(l => {
                    const [hash, ...subject] = l.split('\t')
                    return (
                      <Text key={`log:${row.path}:${hash}`} wrap="truncate-end">
                        <Text dimColor mono>{`${hash}  `}</Text>
                        {subject.join('\t')}
                      </Text>
                    )
                  })}
                  {row.unpushed > log.length ? <Text dimColor>{`and ${row.unpushed - log.length} more`}</Text> : null}
                  {canPush && row.behindRemote > 0 ? (
                    <Text dimColor>{`The remote branch has ${plural(row.behindRemote, 'commit')} this one lacks: pull before pushing.`}</Text>
                  ) : canPush ? (
                    <Box flexDirection="row" marginTop={1}>
                      <Button key={`push:${row.path}`} label={`Push ${plural(row.unpushed, 'Commit')}`} onPress={() => pushBranch($, row)} />
                    </Box>
                  ) : null}
                </Box>
              ) : null}
              {shown.length > 0 || hidden > 0 ? (
                <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
                  {shown.map(sessionButton)}
                  {hidden > 0 ? (
                    <Button
                      key={`arch:${row.path}`}
                      plain
                      dimColor
                      label={`+${hidden} archived`}
                      onPress={() => setView(v => ({ ...v, archived: [...(v.archived ?? []), row.path] }))}
                    />
                  ) : null}
                </Box>
              ) : null}
              <Box flexDirection="row" gap={1} flexWrap="wrap">
                <Button key={`copy:${row.path}`} label="Copy Path" onPress={pe => copy(row.path, pe.surface)} />
                {row.branch ? (
                  <Button key={`copyb:${row.path}`} label="Copy Branch" onPress={pe => copy(row.branch, pe.surface)} />
                ) : null}
                {row.status !== 'missing' ? (
                  <Button key={`open:${row.path}`} label="Show in Explorer" onPress={() => openFolder(row.path)} />
                ) : null}
                {row.status !== 'missing' ? (
                  <Button
                    key={`code:${row.path}`}
                    label="Open in VS Code"
                    onPress={() => void $.process.run(['cmd.exe', '/c', 'code', row.path])}
                  />
                ) : null}
                {row.status !== 'missing' && !row.main ? (
                  <Button
                    key={`start:${row.path}`}
                    label="Start Session"
                    onPress={() =>
                      startHere(
                        row,
                        'Look at where the work in this worktree stands (uncommitted changes, unpushed commits, its PR if any), sum it up in a few lines, then wait for what I ask.',
                      )
                    }
                  />
                ) : null}
                {row.status !== 'missing' ? (
                  <Button
                    key={`one:${row.path}`}
                    label="Refresh"
                    onPress={() => rowAction($, `Re-reading ${row.branch || row.name}...`, row.path, async () => '', '')}
                  />
                ) : null}
                {keep ? null : (
                  // Red: it deletes. The removal dialog checks it again and lists what goes.
                  <Button
                    key={`rm:${row.path}`}
                    label="Remove…"
                    onPress={() => askRemoval([row.path], row.path)}
                  >
                    <Text color="error">Remove…</Text>
                  </Button>
                )}
                {row.status !== 'missing' && !row.main && buildOf(sizes, row.path).obj + buildOf(sizes, row.path).bin > 0 ? (
                  <Button
                    key={`clean:${row.path}`}
                    label={`Delete Build Output · ${fmtBytes(buildOf(sizes, row.path).obj)}…`}
                    onPress={() => openClean(row.path, [row])}
                  />
                ) : null}
              </Box>
            </Box>,
          )}
          {cleanView(row.path)}
        </Box>
      )
    }

    // A row that cannot be drawn says so in its place: a throw would leave the whole pane undrawn.
    const safeRow = (row: WtRow, g: (typeof GROUPS)[number]) => {
      try {
        return rowView(row, g)
      } catch (err) {
        return (
          <Text key={`broken:${row.path}`} color="error">
            {`${row.branch || row.name}: cannot be drawn (${(err as Error)?.message ?? err}). Refresh reads it again.`}
          </Text>
        )
      }
    }
    const rowView = (row: WtRow, g: (typeof GROUPS)[number]) => {
      const status = statusOf(row)
      const here = row.path === herePath
      const mark = here ? 'This session' : isStale(row, now) ? 'Stale' : sessionMark(row)
      const keep = notRemovable(row, cwd, now)
      const isPicked = selected.includes(row.path)
      const isOpen = view.expanded.includes(row.path)
      const step = nextStep(row)
      const acting = actingOn(row)
      const dimmed = scanning || (locked && !acting)
      const bytes = row.main ? 0 : sizeOf(sizes, row.path)
      const latest = row.sessions.filter(s => !s.archived).sort((a, b) => b.lastActivity - a.lastActivity)[0]
      const toggle = () =>
        setView(v => ({
          ...v,
          expanded: v.expanded.includes(row.path) ? v.expanded.filter(p => p !== row.path) : [...v.expanded, row.path],
        }))
      const togglePick = async () => {
        if (!locked) await update($, selectedAtom, sel => (sel.includes(row.path) ? sel.filter(p => p !== row.path) : [...sel, row.path]))
      }
      // In a drawn card the panel keeps the card's fill and its inset.
      const panelHere =
        row.path === panelRow && removalPanel ? (
          <Box paddingX={2} paddingY={1} {...(art ? { paddingLeft: 7, backgroundColor: fill(CELL) } : {})} flexDirection="column">
            {removalPanel}
          </Box>
        ) : null
      // The step does itself where the panel can; a step only a person can take opens a session to take it
      // in, the one waiting for you first, or starts one for it where there is none.
      const target = row.sessions.find(s => s.waiting && !s.archived) ?? latest
      const prUrl = step?.does === 'pr' ? newPrUrl(snap?.provider, snap?.base ?? '', row.branch) : ''
      const act = !step
        ? null
        : prUrl
          ? { tip: 'open the PR page', run: () => shellOpen($, prUrl, 'link') }
          : step.does === 'commit'
            ? { tip: 'open the commit box', run: () => openCommitBox(row) }
            : step.does === 'push'
              ? { tip: `push to origin/${row.branch}`, run: () => pushBranch($, row) }
              : step.does === 'pull'
                ? { tip: `fast-forward from origin/${row.branch}`, run: () => pullBranch($, row) }
                : step.does === 'session' && target
                  ? { tip: `open session: ${clip(target.title || '(untitled)', 40)}`, run: () => openSession(target.id) }
                  : step.does === 'session' && step.label !== 'Reply'
                    ? { tip: 'start a session to do it', run: () => startHere(row, stepPrompt(row, step.text)) }
                    : null
      if (art) {
        // One drawn strip, a press on it opens the details; the pick box and a step to take are strips of
        // their own laid over its ends.
        const name = row.branch || row.name
        const offersRemoval = isPicked && !locked && !confirm
        const stepText = acting || (offersRemoval ? '' : (step?.label ?? ''))
        const stepPill = !acting && !offersRemoval && step && act ? stepArt(scheme, step.label) : null
        const removeLabel = `Remove ${selected.length}…`
        const removePill = offersRemoval ? pillArt(scheme, removeLabel, 'red', { height: ROW_H, right: 8 }) : null
        const diff = row.commits > 0 ? `+${fmtCount(row.ins)}  −${fmtCount(row.del)}` : ''
        const age = ago(activity(row), now)
        const size = bytes ? fmtBytes(bytes) : ''
        const label = [name, mark, status, row.detail, diff, age, size, stepText].filter(Boolean).join(' · ')
        const line = (
          <Box key={`line:${row.path}`} position="relative">
            <Button key={`row:${row.path}`} plain label={label} onPress={toggle}>
              {pic(
                rowArt(W, scheme, {
                  open: isOpen,
                  branch: name,
                  mark,
                  here,
                  status,
                  diff,
                  age,
                  size,
                  step: stepPill ? '' : stepText,
                  stepTone: acting ? 'warn' : 'dim',
                  stepW: stepPill?.width ?? 0,
                }),
                label,
              )}
            </Button>
            {row.main ? null : (
              <Box position="absolute" left={0} top={0}>
                {keep ? (
                  <Button
                    key={`nopick:${row.path}`}
                    plain
                    label={`Cannot be removed: ${keep}`}
                    onPress={() => $.ui.toast(`Cannot be removed: ${keep}`)}
                  >
                    {pic(boxArt(scheme, 'dim'), `Cannot be removed: ${keep}`, PICK_W)}
                  </Button>
                ) : (
                  <Button key={`pick:${row.path}`} plain label={`${isPicked ? 'Unpick' : 'Pick'} ${name}`} onPress={togglePick}>
                    {pic(boxArt(scheme, isPicked ? 'on' : 'off'), `${isPicked ? 'Picked' : 'Pick'} ${name}`, PICK_W)}
                  </Button>
                )}
              </Box>
            )}
            {stepPill && step && act ? (
              <Box position="absolute" right={0} top={0}>
                <Button key={`step:${row.path}`} plain label={step.label} onPress={() => void act.run()}>
                  {pic(stepPill.svg, `${step.text} · click to ${act.tip}`, stepPill.width)}
                </Button>
              </Box>
            ) : null}
            {removePill ? (
              <Box position="absolute" right={0} top={0}>
                <Button key={`rmsel:${row.path}`} plain label={removeLabel} onPress={() => askRemoval(selected, row.path)}>
                  {pic(removePill.svg, `Remove ${selected.length} selected${withBytes(bytesOf(selected))}`, removePill.width)}
                </Button>
              </Box>
            ) : null}
          </Box>
        )
        return (
          <Box key={`wt:${row.path}`} flexDirection="column">
            {acting ? line : veil(line)}
            {isOpen ? details(row, keep) : null}
            {panelHere}
          </Box>
        )
      }
      // The step as a text button in the accent color: blue means "press to act", and nothing else here.
      const stepView = step ? (
        act ? (
          <Button key={`step:${row.path}`} plain onPress={() => void act.run()}>
            <Text color={dimmed ? 'inactive' : 'suggestion'} weight="medium" wrap="truncate-end">
              {step.label}
            </Text>
          </Button>
        ) : (
          <Text dimColor wrap="truncate-end">
            {step.label}
          </Text>
        )
      ) : null
      return (
        <Box key={`wt:${row.path}`} flexDirection="column">
          <Box
            key={`line:${row.path}`}
            flexDirection="row"
            gap={1}
            alignItems="center"
            backgroundColor={isOpen ? fill(RAISED) : undefined}
            hover={terminal ? undefined : { backgroundColor: RAISED }}
          >
            {/* The terminal has no cards: a bar in the group's color keeps its rows together. */}
            {terminal ? <Text color={dimmed ? 'inactive' : g.hex}>▍</Text> : null}
            {keep ? (
              // A dim box, a Button like the live one so the rows line up: it says why on hover and on a press.
              withTip(
                `nopick:${row.path}`,
                `Cannot be removed: ${keep}`,
                <Button
                  key={`nopick:${row.path}`}
                  plain
                  dimColor
                  label={box(false)}
                  onPress={() => $.ui.toast(`Cannot be removed: ${keep}`)}
                />,
                'left',
              )
            ) : (
              <Button key={`pick:${row.path}`} plain onPress={togglePick}>
                <Text color={isPicked ? 'suggestion' : 'inactive'}>{box(isPicked)}</Text>
              </Button>
            )}
            <Button key={`chev:${row.path}`} plain dimColor label={isOpen ? '▾' : '▸'} onPress={toggle} />
            {/* The branch area takes what the fixed columns leave (width 0, then grows), so nothing to its
                right moves; on hover the buttons show at its end and only the branch name is cut. */}
            {/* No overflow clip here: it would cut the buttons' tooltips, drawn above the row. */}
            <Box flexGrow={1} flexShrink={1} width={0} minWidth={16} flexDirection="row" alignItems="center">
              <Box flexShrink={1} minWidth={0} overflow="hidden">
                <Button key={`row:${row.path}`} plain onPress={toggle}>
                  <Text mono dimColor={dimmed}>
                    {row.branch || row.name}
                  </Text>
                </Button>
              </Box>
              {mark ? (
                <Box flexShrink={0} marginLeft={1}>
                  {here ? <Text weight="semibold">{`◆ ${mark}`}</Text> : <Text dimColor>{mark}</Text>}
                </Box>
              ) : null}
              {terminal ? null : (
                <Box display="none" hover={{ display: 'flex' }} flexShrink={0} flexDirection="row" gap={1} marginLeft={1}>
                  {latest
                    ? withTip(
                        `hs:${row.path}`,
                        `Open session: ${clip(latest.title || '(untitled)', 40)}`,
                        <Button key={`hs:${row.path}`} label="↗" onPress={() => openSession(latest.id)} />,
                        'left',
                      )
                    : null}
                  {row.status !== 'missing'
                    ? withTip(
                        `he:${row.path}`,
                        'Open in Explorer',
                        <Button key={`he:${row.path}`} label="▤" onPress={() => openFolder(row.path)} />,
                        'left',
                      )
                    : null}
                  {withTip(
                    `hc:${row.path}`,
                    'Copy path',
                    <Button key={`hc:${row.path}`} label="⧉" onPress={pe => copy(row.path, pe.surface)} />,
                  )}
                </Box>
              )}
            </Box>
            {/* The status in words, its detail on hover; it gives way before the branch name does. */}
            <Box width={22} flexShrink={1} minWidth={0}>
              {withTip(
                `st:${row.path}`,
                `${status}${row.detail ? ` · ${clip(row.detail, 60)}` : ''}`,
                <Text dimColor wrap="truncate-end">
                  {status}
                </Text>,
                'left',
                true,
              )}
            </Box>
            {/* Fixed-width, right-aligned columns: the numbers line up from row to row. Line counts stay
                neutral: green and red already mean ready and destructive. */}
            <Box flexShrink={0} flexDirection="row" gap={1}>
              <Box width={13} flexShrink={0} justifyContent="flex-end">
                {row.commits > 0 ? (
                  <Text dimColor tabular wrap="truncate-end">
                    {`+${fmtCount(row.ins)}  −${fmtCount(row.del)}`}
                  </Text>
                ) : null}
              </Box>
              <Box width={5} flexShrink={0} justifyContent="flex-end">
                <Text dimColor tabular wrap="truncate-end">
                  {ago(activity(row), now)}
                </Text>
              </Box>
              <Box width={7} flexShrink={0} justifyContent="flex-end">
                {bytes ? (
                  <Text dimColor tabular wrap="truncate-end">
                    {fmtBytes(bytes)}
                  </Text>
                ) : null}
              </Box>
              {acting ? (
                <Text color="warning" wrap="truncate-end">
                  {acting}
                </Text>
              ) : (
                <Box width={15} flexShrink={0} justifyContent="flex-end">
                  {step && stepView
                    ? withTip(`hint:${row.path}`, act ? `${step.text} · click to ${act.tip}` : step.text, stepView)
                    : null}
                </Box>
              )}
            </Box>
          </Box>
          {isOpen ? details(row, keep) : null}
          {panelHere}
        </Box>
      )
    }

    const removalError = /^(Check|Remove) failed/.test(error) ? error : ''
    const removalPanel =
      removing || removalError || notice || confirmView || selectionBar ? (
        <Box flexDirection="column" gap={1}>
          {removing ? progressBar : null}
          {removalError ? <Text color="error">{removalError}</Text> : null}
          {notice ? (
            <Box flexDirection="column">
              <Text>{notice}</Text>
              <Button key="notice-ok" plain dimColor label="Dismiss" onPress={() => update($, noticeAtom, () => '')} />
            </Box>
          ) : null}
          {removing && busy.startsWith('Removing') ? null : veil(confirmView ?? selectionBar)}
        </Box>
      ) : null

    const groupViews = shownGroups.map(({ g, list, folded }) => {
      const sizeText = g.id === 'main' ? '' : withBytes(bytesOf(list.map(r => r.path)))
      const fold = () =>
        setView(v => ({
          ...v,
          collapsed: v.collapsed.includes(g.id) ? v.collapsed.filter(x => x !== g.id) : [...v.collapsed, g.id],
        }))
      // Red: it deletes. The header already gives the group's size, so "all" needs no bytes.
      const rmLabel =
        g.id !== 'done' || removableDone.length === 0 || confirm
          ? ''
          : removing
            ? `⧗ ${busy.startsWith('Removing') ? 'Removing' : 'Checking'}…`
            : removableDone.length === list.length
              ? `Remove All ${removableDone.length}…`
              : `Remove ${removableDone.length}${withBytes(bytesOf(removableDone.map(r => r.path)))}…`
      const removeDone = () => askRemoval(removableDone.map(r => r.path), '')
      const panel = g.id === 'done' && !panelRow ? removalPanel : null
      if (art) {
        // The heading drawn above its card, the remove button laid over its end; the card's rows between a
        // drawn top and bottom edge.
        const pill = rmLabel ? pillArt(scheme, rmLabel, removing ? 'warn' : 'red', { height: HEAD_H, right: 0 }) : null
        const meta = `${list.length}${sizeText}`
        // A card's edge is greyed out with the row at it.
        const edge = (side: 'top' | 'bottom', row: WtRow) => {
          const cap = pic(capArt(scheme, side), `card ${side}`)
          return actingOn(row) ? cap : veil(cap)
        }
        return (
          <Box key={`grp:${g.id}`} flexDirection="column">
            {veil(
              <Box key={`head:${g.id}`} position="relative">
                <Button key={`fold:${g.id}`} plain label={`${g.title} ${meta}${folded ? ', folded' : ''}`} onPress={fold}>
                  {pic(
                    groupArt(W, scheme, { tone: g.id as Tone, title: g.title, meta, folded, reserve: pill?.width ?? 0 }),
                    `${g.title}: ${g.tip}. ${meta}`,
                  )}
                </Button>
                {pill ? (
                  <Box position="absolute" right={0} top={0}>
                    <Button key="rm-done" plain label={rmLabel} onPress={removeDone}>
                      {pic(pill.svg, rmLabel, pill.width)}
                    </Button>
                  </Box>
                ) : null}
              </Box>,
            )}
            {panel}
            {folded ? null : (
              <Box flexDirection="column">
                {edge('top', list[0]!)}
                {list.map(r => safeRow(r, g))}
                {edge('bottom', list[list.length - 1]!)}
              </Box>
            )}
          </Box>
        )
      }
      return (
        <Box key={`grp:${g.id}`} flexDirection="column">
          <Box flexDirection="row" gap={1} alignItems="center">
            {withTip(`grp:${g.id}`, `${g.title}: ${g.tip}`, <Text color={scanning || locked ? 'inactive' : g.hex}>●</Text>, 'left')}
            <Button key={`fold:${g.id}`} plain onPress={fold}>
              <Text dimColor>{folded ? '▸ ' : '▾ '}</Text>
              <Text weight="semibold">{g.title}</Text>
            </Button>
            <Box flexGrow={1}>
              <Text dimColor>{`${list.length}${sizeText}${folded ? '  · folded' : ''}`}</Text>
            </Box>
            {rmLabel ? (
              <Button key="rm-done" label={rmLabel} onPress={removeDone}>
                <Text color={removing ? 'warning' : 'error'}>{rmLabel}</Text>
              </Button>
            ) : null}
          </Box>
          {panel}
          {folded ? null : (
            <Box flexDirection="column" backgroundColor={fill(CELL)}>
              {list.map(r => safeRow(r, g))}
            </Box>
          )}
        </Box>
      )
    })
    const anyShown = groupViews.length > 0
    // A card of its own under the groups: a heading like a group's, its body inside the card's fill.
    const extraCard = (o: {
      id: string
      title: string
      meta: string
      open: boolean
      onFold: () => unknown
      pill?: { label: string; onPress: () => unknown }
      body: ReturnType<typeof Box>
    }) => {
      if (art) {
        const pill = o.pill ? pillArt(scheme, o.pill.label, 'red', { height: HEAD_H, right: 0 }) : null
        return veil(
          <Box key={`card:${o.id}`} flexDirection="column">
            <Box key={`head:${o.id}`} position="relative">
              <Button key={`fold:${o.id}`} plain label={`${o.title} ${o.meta}${o.open ? '' : ', folded'}`} onPress={o.onFold}>
                {pic(groupArt(W, scheme, { tone: 'fg3', title: o.title, meta: o.meta, folded: !o.open, reserve: pill?.width ?? 0 }), `${o.title}: ${o.meta}`)}
              </Button>
              {pill && o.pill ? (
                <Box position="absolute" right={0} top={0}>
                  <Button key={`pill:${o.id}`} plain label={o.pill.label} onPress={o.pill.onPress}>
                    {pic(pill.svg, o.pill.label, pill.width)}
                  </Button>
                </Box>
              ) : null}
            </Box>
            {o.open ? (
              <Box flexDirection="column">
                {pic(capArt(scheme, 'top'), 'card top')}
                <Box flexDirection="column" gap={1} paddingLeft={2} paddingRight={2} backgroundColor={fill(CELL)}>
                  {o.body}
                </Box>
                {pic(capArt(scheme, 'bottom'), 'card bottom')}
              </Box>
            ) : null}
          </Box>,
        )
      }
      return (
        <Box key={`card:${o.id}`} flexDirection="column">
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text color={locked ? 'inactive' : 'subtle'}>●</Text>
            <Button key={`fold:${o.id}`} plain onPress={o.onFold}>
              <Text dimColor>{o.open ? '▾ ' : '▸ '}</Text>
              <Text weight="semibold">{o.title}</Text>
            </Button>
            <Box flexGrow={1}>
              <Text dimColor>{`${o.meta}${o.open ? '' : '  · folded'}`}</Text>
            </Box>
            {o.pill ? (
              <Button key={`pill:${o.id}`} label={o.pill.label} onPress={o.pill.onPress}>
                <Text color="error">{o.pill.label}</Text>
              </Button>
            ) : null}
          </Box>
          {o.open ? (
            <Box flexDirection="column" gap={1} paddingX={1} backgroundColor={fill(CELL)}>
              {o.body}
            </Box>
          ) : null}
        </Box>
      )
    }

    // Local branches no worktree has checked out: merged ones go in one press, the rest one by one.
    const allBranches = snap?.branches ?? []
    const branchList = allBranches.filter(b => !query || b.name.toLowerCase().includes(query.toLowerCase()))
    const safeBranch = (b: WtBranch) => b.merged || (b.gone && b.unique === 0)
    const safeBranches = allBranches.filter(safeBranch)
    const branchPicks = (view.branchPicks ?? []).filter(n => allBranches.some(b => b.name === n))
    const branchWords = (b: WtBranch) =>
      b.merged
        ? 'merged'
        : b.gone
          ? b.unique
            ? `remote gone, ${plural(b.unique, 'commit')} only here`
            : 'remote gone'
          : b.remote
            ? b.ahead
              ? `on origin, ${b.ahead} ahead`
              : 'on origin'
            : b.unique
              ? `${plural(b.unique, 'commit')} only here`
              : 'local'
    const pickBranch = (name: string) =>
      setView(v => {
        const cur = v.branchPicks ?? []
        return { ...v, branchAsk: false, branchPicks: cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name] }
      })
    const picked = allBranches.filter(b => branchPicks.includes(b.name))
    const lost = picked.filter(b => b.unique > 0)
    const lostCommits = lost.reduce((t, b) => t + b.unique, 0)
    const branchBody = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          {branchList.map(b => (
            <Box key={`br:${b.name}`} flexDirection="row" gap={1} alignItems="center">
              <Button key={`bpick:${b.name}`} plain onPress={() => pickBranch(b.name)}>
                <Text color={branchPicks.includes(b.name) ? 'suggestion' : 'inactive'}>{box(branchPicks.includes(b.name))}</Text>
              </Button>
              {/* The name and its state share what the age and the button leave; both are cut, never wrapped. */}
              <Box flexGrow={1} flexShrink={1} width={0} minWidth={8} flexDirection="row" gap={1}>
                <Box flexShrink={1} minWidth={0}>
                  <Text mono wrap="truncate-end">
                    {b.name}
                  </Text>
                </Box>
                <Box flexGrow={1} />
                <Box flexShrink={2} minWidth={0}>
                  <Text dimColor wrap="truncate-end">
                    {branchWords(b)}
                  </Text>
                </Box>
              </Box>
              <Box width={5} flexShrink={0} justifyContent="flex-end">
                <Text dimColor tabular>
                  {ago(b.lastCommit, now)}
                </Text>
              </Box>
              <Button key={`bopen:${b.name}`} plain dimColor label="Open as Worktree" onPress={() => createWorktree($, b.name, false)} />
            </Box>
          ))}
        </Box>
        {picked.length > 0 && view.branchAsk ? (
          <Box flexDirection="column">
            <Text weight="semibold">{`Delete ${plural(picked.length, 'local branch', 'local branches')}?`}</Text>
            {lost.length > 0 ? (
              <Text color="error" weight="semibold">
                {`⚠ ${plural(lostCommits, 'commit')} in ${plural(lost.length, 'branch', 'branches')} ${lostCommits === 1 ? 'is' : 'are'} on no remote and not in the base: deleting loses ${lostCommits === 1 ? 'it' : 'them'}.`}
              </Text>
            ) : null}
            <Text dimColor>Branches on origin stay there. Git keeps a deleted branch's commits for a few weeks, findable with git reflog.</Text>
            <Box flexDirection="row" gap={1} marginTop={1}>
              <Button key="bdel-yes" label={`Delete ${plural(picked.length, 'Branch', 'Branches')}${lost.length ? ' Anyway' : ''}`} onPress={() => deleteBranches($, picked.map(b => b.name))}>
                <Text color="error">{`Delete ${plural(picked.length, 'Branch', 'Branches')}${lost.length ? ' Anyway' : ''}`}</Text>
              </Button>
              <Button key="bdel-no" label="Cancel" onPress={() => setView(v => ({ ...v, branchAsk: false }))} />
            </Box>
          </Box>
        ) : picked.length > 0 ? (
          <Box flexDirection="row" gap={1}>
            <Button key="bdel" label={`Delete ${plural(picked.length, 'Branch', 'Branches')}…`} onPress={() => setView(v => ({ ...v, branchAsk: true }))}>
              <Text color="error">{`Delete ${plural(picked.length, 'Branch', 'Branches')}…`}</Text>
            </Button>
            <Button key="bpick-none" label="Clear Selection" onPress={() => setView(v => ({ ...v, branchPicks: [], branchAsk: false }))} />
          </Box>
        ) : null}
      </Box>
    )
    const branchesCard =
      allBranches.length > 0 && (view.filter === 'all' || view.filter === 'done') && branchList.length > 0
        ? extraCard({
            id: 'branches',
            title: 'Branches Without Worktree',
            meta: `${branchList.length}`,
            open: !!view.branchesOpen || !!query,
            onFold: () => setView(v => ({ ...v, branchesOpen: !v.branchesOpen })),
            pill:
              safeBranches.length > 0 && !view.branchAsk
                ? {
                    label: `Delete ${safeBranches.length} Merged…`,
                    onPress: () => setView(v => ({ ...v, branchesOpen: true, branchPicks: safeBranches.map(b => b.name), branchAsk: true })),
                  }
                : undefined,
            body: branchBody,
          })
        : null

    // Worktrees the pane removed lately, to make again in a press.
    const removed = await read($, removedAtom)
    const removedCard =
      removed.length > 0 && view.filter === 'all' && !query
        ? extraCard({
            id: 'removed',
            title: 'Recently Removed',
            meta: `${removed.length}`,
            open: !!view.removedOpen,
            onFold: () => setView(v => ({ ...v, removedOpen: !v.removedOpen })),
            body: (
              <Box flexDirection="column">
                {removed.map(r => (
                  <Box key={`rmd:${r.path}`} flexDirection="row" gap={1} alignItems="center">
                    <Box flexGrow={1} flexShrink={1} width={0} minWidth={8} flexDirection="row" gap={1}>
                      <Box flexShrink={1} minWidth={0}>
                        <Text mono wrap="truncate-end">
                          {r.branch || r.path.split(/[\\/]/).pop()}
                        </Text>
                      </Box>
                      <Box flexGrow={1} />
                      <Box flexShrink={2} minWidth={0}>
                        <Text dimColor wrap="truncate-end">
                          {`removed ${agoText(r.at, now)} · at ${r.head.slice(0, 8)}${r.branchDeleted ? ' · branch deleted' : ''}`}
                        </Text>
                      </Box>
                    </Box>
                    <Button key={`restore:${r.path}`} plain label="Restore" onPress={() => restoreWorktree($, r)} />
                    <Button
                      key={`forget:${r.path}`}
                      plain
                      dimColor
                      label="Forget"
                      onPress={() => rememberRemoved($, list => list.filter(x => normPath(x.path) !== normPath(r.path)))}
                    />
                  </Box>
                ))}
              </Box>
            ),
          })
        : null

    // A repository whose config names no build output: the pane can look for it and write the config.
    const found = await read($, foundAtom)
    const finding = await read($, findingAtom)
    const foundBytes = found ? found.items.reduce((t, i) => t + i.bytes, 0) : 0
    const findBuild_ =
      snap && !(snap.build?.dirs.length ?? 0) && rows.some(r => !r.main) ? (
        finding ? (
          <Text dimColor>⧗ Looking for build output…</Text>
        ) : found ? (
          <Box flexDirection="column" gap={1} borderStyle="round" borderColor="suggestion" paddingX={1}>
            {found.items.length ? (
              <Box flexDirection="column">
                <Text weight="semibold">{`Found ${fmtBytes(foundBytes)} of build output in ${found.path.split(/[\\/]/).pop()}`}</Text>
                {found.items.map(i => (
                  <Text key={`found:${i.path}`}>
                    <Text mono>{i.path}</Text>
                    <Text dimColor tabular>{`  ${fmtBytes(i.bytes)}`}</Text>
                  </Text>
                ))}
                <Text dimColor>
                  Folders git ignores that a build or an install makes again. Saved to .claude/worktrees-panel.json, the pane shows them in
                  every worktree and offers to delete them; bin folders count as binaries, deleted only when ticked.
                </Text>
              </Box>
            ) : (
              <Text>{`Found no ignored build folders over 1 MB in ${found.path.split(/[\\/]/).pop()}.`}</Text>
            )}
            <Box flexDirection="row" gap={1}>
              {found.items.length ? <Button key="found-save" variant="primary" label="Save to Config" onPress={() => saveFound($)} /> : null}
              <Button key="found-dismiss" label="Dismiss" onPress={() => update($, foundAtom, () => null)} />
            </Box>
          </Box>
        ) : (
          <Box flexDirection="row">
            <Button key="find-build" plain dimColor label="Find Build Output…" onPress={() => findBuild($)} />
          </Box>
        )
      ) : null


    const options = (
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Button
          key="opt-archived"
          plain
          dimColor
          label={`${box(prefs.showArchived)} Show archived sessions`}
          onPress={() => setPrefs(p => ({ ...p, showArchived: !p.showArchived }))}
        />
        <Button
          key="opt-autoopen"
          plain
          dimColor
          label={`${box(prefs.autoOpen)} Show the widget in every session`}
          onPress={() => setPrefs(p => ({ ...p, autoOpen: !p.autoOpen }))}
        />
        {art ? (
          <Select
            key="colors"
            label="Colors"
            options={[
              { value: 'auto', label: 'Match the App' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
            value={scheme}
            onSelect={v => {
              if (v === 'auto' || v === 'light' || v === 'dark') void setPrefs(p => ({ ...p, colors: v }))
            }}
          />
        ) : null}
      </Box>
    )

    return (
      <Box flexDirection="column" gap={1}>
        {subtitle}
        {veil(toolbar)}
        {veil(creator)}
        {/* The desktop's heading shows it, in its own room. */}
        {scanning && !art ? (
          <Box flexDirection="column">
            {progressBar}
            {snap ? <Text dimColor>{`Showing the scan from ${agoText(snap.generatedAt, now)} until it finishes.`}</Text> : null}
          </Box>
        ) : null}
        {veil(prCard)}
        {storageCard}
        {veil(findBuild_)}
        {veil(controls)}
        {error && !removalError ? <Text color="error">{error}</Text> : null}
        {snap ? snap.warnings.map(w => <Text color="warning">{w}</Text>) : null}
        {panelRow || shownGroups.some(x => x.g.id === 'done') ? null : removalPanel}
        <Box flexDirection="column" gap={1}>
          {groupViews}
          {snap && !anyShown ? <Text dimColor>{query ? 'Nothing matches the search.' : 'Nothing in this filter.'}</Text> : null}
          {branchesCard}
          {removedCard}
        </Box>
        {veil(options)}
        {version.current ? (
          <Box flexDirection="row" gap={1} flexWrap="wrap" alignItems="center">
            <Text dimColor>{`Version ${version.current}`}</Text>
            {busy.startsWith('Installing ') ? (
              <Text color="warning">{`⧗ ${busy}`}</Text>
            ) : version.installed ? (
              <Text dimColor>{`${version.installed} is installed. Send /reload-plugins to load it here, or restart the app.`}</Text>
            ) : version.latest && isNewer(version.latest, version.current) ? (
              <Button key="update" label={`Update to ${version.latest}`} onPress={() => updatePlugin($, version.latest)} />
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  })
}
