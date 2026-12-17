import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import type { WtProvider, WtSnapshot } from '../types'

const PANE = {
  plugin: 'worktrees-panel',
  component: 'Pane',
  requestId: 'worktrees',
  props: {
    title: 'Worktrees',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const REPO = 'C:\\src\\app'
const ELSEWHERE = 'C:\\src\\app\\.claude\\worktrees\\elsewhere'
const PR_PATH = 'C:\\src\\app\\.claude\\worktrees\\quiet-river-0f8964'
const MERGED_PATH = 'C:\\src\\app\\.claude\\worktrees\\export-format'

const ADO: WtProvider = {
  kind: 'ado',
  name: 'Azure DevOps',
  org: 'acme',
  web: 'https://dev.azure.com/acme/App/_git/app',
  api: 'https://dev.azure.com/acme/App/_apis/git/repositories/app',
  home: 'https://dev.azure.com/acme/App',
  tokenPage: 'https://dev.azure.com/acme/_usersSettings/tokens',
  tokenName: 'worktrees-panel:ado:acme',
}

const GITHUB: WtProvider = {
  kind: 'github',
  name: 'GitHub',
  org: 'acme',
  web: 'https://github.com/acme/app',
  api: 'acme/app',
  home: 'https://github.com/acme/app',
  tokenPage: '',
  tokenName: '',
}

const SNAP: WtSnapshot = {
  generatedAt: 1795600000000,
  repo: REPO,
  base: 'origin/main',
  prEnabled: true,
  provider: GITHUB,
  build: { dirs: ['out/*/obj'], binaries: ['out/*/bin'] },
  warnings: ['PR query failed for 1 branch(es)'],
  worktrees: [
    {
      path: PR_PATH,
      name: 'quiet-river-0f8964',
      branch: 'alex/FasterExport',
      head: 'abc',
      detached: false,
      main: false,
      status: 'pr',
      detail: '',
      commits: 20,
      unpushed: 2,
      behindRemote: 0,
      behindBase: 40,
      remote: true,
      pr: {
        id: 812,
        title: 'Faster export',
        status: 'active',
        draft: true,
        url: 'https://github.com/acme/app/pull/812',
        target: 'main',
        lastSource: 'abc',
      },
      files: 30,
      ins: 3626,
      del: 4174,
      dirtyFiles: 2,
      dirtyIns: 10,
      dirtyDel: 1,
      lastCommit: 1795500000000,
      sessions: [
        { id: 'local_1', title: 'Faster export', archived: false, lastActivity: 1795590000000, turns: 4, waiting: true },
        { id: 'local_2', title: 'Old review', archived: true, lastActivity: 1795000000000, turns: 1, waiting: false },
      ],
    },
    {
      path: MERGED_PATH,
      name: 'export-format',
      branch: 'alex/ExportFormat',
      head: 'def',
      detached: false,
      main: false,
      status: 'merged',
      detail: '',
      commits: 2,
      unpushed: 2,
      behindRemote: 0,
      behindBase: 100,
      remote: false,
      pr: null,
      files: 3,
      ins: 72,
      del: 30,
      dirtyFiles: 0,
      dirtyIns: 0,
      dirtyDel: 0,
      lastCommit: 1795400000000,
      sessions: [],
    },
  ],
}

const SIZES = {
  [MERGED_PATH.toLowerCase()]: { bytes: 40 * 2 ** 30, at: 1795600000000 },
}

const BUILD_SIZES = {
  [MERGED_PATH.toLowerCase()]: { bytes: 40 * 2 ** 30, obj: 24 * 2 ** 30, bin: 5 * 2 ** 30, at: 1795600000000 },
  [PR_PATH.toLowerCase()]: { bytes: 30 * 2 ** 30, obj: 20 * 2 ** 30, bin: 4 * 2 ** 30, at: 1795600000000 },
}

// Seeds the stored state the pane reads; `busy` and `selected` stand for a running action.
function seed(
  on: On,
  opts: { snap?: WtSnapshot; sizes?: object; busy?: string; selected?: string[]; cwd?: string; root?: string; confirm?: object } = {},
) {
  on('state.get', ($, e, next) => {
    if (e.key === 'snapshot') return { value: { value: { shape: 'snapshot-1', value: opts.snap ?? SNAP }, version: 1 } }
    if (opts.sizes && e.key === 'sizes') return { value: { value: { shape: 'sizes-1', value: opts.sizes }, version: 1 } }
    if (opts.confirm && e.key === 'confirm') return { value: { value: { shape: 'confirm-2', value: opts.confirm }, version: 1 } }
    if (opts.busy && e.key === 'busy') return { value: { value: opts.busy, version: 1 } }
    if (opts.selected && e.key === 'selected') return { value: { value: { shape: 'selected-1', value: opts.selected }, version: 1 } }
    return next(e)
  })
  on('session.cwd', () => ({ value: opts.cwd ?? ELSEWHERE }))
  on('session.root', () => ({ value: opts.root ?? ELSEWHERE }))
}

test('worktrees are grouped, with the done group folded, on the plain surfaces', async ($, on) => {
  seed(on)
  for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    // Uncommitted changes and a waiting session put the PR worktree under NEEDS YOU.
    expect(await ui.find({ type: 'Text', text: /^Needs You$/ })).toBeTruthy()
    // The status in words on every surface; the step as a text button, its sentence on hover.
    expect(await ui.find({ type: 'Text', text: /^Draft PR #812$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Commit 2 Files$/ })).toBeTruthy()
    if (surface !== 'terminal') expect(await ui.find({ type: 'Text', text: /commit 2 files · click to/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Ready to Remove$/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /^Merged/ })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'filter:needs' })).toBeTruthy()
    expect(await ui.find({ type: 'Select', key: 'sort' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /PR query failed/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('unfolding the done group shows the removable worktree with a pick box', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Text', text: /^Merged$/ })).toBeTruthy()
  // Its pick box is the step: no step button beside it.
  expect(await ui.find({ type: 'Button', key: `pick:${MERGED_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `step:${MERGED_PATH}` })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Ready to Remove: Merged PR/ })).toBeTruthy()
  // Uncommitted changes and a recent session: no pick box.
  expect(await ui.find({ type: 'Button', key: `pick:${PR_PATH}` })).toBeFalsy()
  await ui.unmount()
})

const DETACHED_PATH = 'D:\Git\app\.claude\worktrees\loose'
const detached = (orphans?: number): WtSnapshot => ({
  ...SNAP,
  worktrees: [
    ...SNAP.worktrees,
    { ...SNAP.worktrees[SNAP.worktrees.length - 1]!, path: DETACHED_PATH, name: 'loose', branch: '', detached: true, status: 'detached', commits: 0, unpushed: 0, orphans },
  ],
})

test('a detached worktree with nothing unique can be removed, and says why', async ($, on) => {
  seed(on, { snap: detached(0) })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Button', key: `pick:${DETACHED_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Detached, nothing unique$/ })).toBeTruthy()
  await ui.unmount()
})

for (const orphans of [2, undefined]) {
  test(`a detached worktree is kept while its commits are ${orphans ? 'on no branch' : 'not yet counted'}`, async ($, on) => {
    seed(on, { snap: detached(orphans) })
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    expect(await ui.find({ type: 'Button', key: `pick:${DETACHED_PATH}` })).toBeFalsy()
    if (orphans) expect(await ui.find({ type: 'Text', text: /2 commits on no branch: create a branch/ })).toBeTruthy()
    await ui.unmount()
  })
}

test('a row opens to its sessions and actions', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Button', key: 'sess:local_1' })).toBeFalsy()
  await ui.press({ key: `row:${PR_PATH}` })
  expect(await ui.find({ type: 'Button', key: 'sess:local_1' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'sess:local_2' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: `arch:${PR_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `copyb:${PR_PATH}` })).toBeTruthy()
  // Hover actions are drawn on desktop, revealed by the surface under the pointer.
  expect(await ui.find({ type: 'Button', key: `hs:${PR_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Open session: Faster export/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Copy path/ })).toBeTruthy()
  await ui.unmount()
})

test('+N archived shows the archived sessions of that row alone', async ($, on) => {
  const old = { id: 'local_3', title: 'Old export', archived: true, lastActivity: 1795000000000, turns: 1, waiting: false }
  const [pr, merged] = SNAP.worktrees
  seed(on, { snap: { ...SNAP, worktrees: [pr!, { ...merged!, sessions: [old] }] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'fold:done' })
  await ui.press({ key: `row:${PR_PATH}` })
  await ui.press({ key: `row:${MERGED_PATH}` })
  await ui.press({ key: `arch:${PR_PATH}` })
  expect(await ui.find({ type: 'Button', key: 'sess:local_2' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `arch:${PR_PATH}` })).toBeFalsy()
  // The other row keeps its archived session folded away.
  expect(await ui.find({ type: 'Button', key: 'sess:local_3' })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: `arch:${MERGED_PATH}` })).toBeTruthy()
  await ui.unmount()
})

test('a row that cannot be removed says why on its dim pick box', async ($, on) => {
  seed(on)
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Button', key: `pick:${PR_PATH}` })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Cannot be removed: (uncommitted changes|session active)/ })).toBeTruthy()
  // A press says it too, and nothing is picked.
  await ui.press({ key: `nopick:${PR_PATH}` })
  expect(toasts[0]).toMatch(/^Cannot be removed: (uncommitted changes|session active)$/)
  expect(await ui.find({ type: 'Button', key: 'remove' })).toBeFalsy()
  await ui.unmount()
})

test('line counts stay short', async ($, on) => {
  const row = { ...SNAP.worktrees[1]!, commits: 3 }
  const worktrees = [
    { ...row, ins: 8_781_300, del: 3_140 },
    { ...row, path: `${row.path}2`, ins: 133_049, del: 999_600 },
  ]
  seed(on, { snap: { ...SNAP, worktrees } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Text', text: /^\+8\.8M  −3\.1k$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^\+133k  −1\.0M$/ })).toBeTruthy()
  await ui.unmount()
})

// What the shell was asked to open: the session link or PR page a hint opens.
// What the engine answers a session's start: the command and the tool registered, the pane opened.
function startable(on: On): string[] {
  const tools: string[] = []
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => {
    tools.push(e.name)
    return { value: { tool: `mcp__worktrees-panel__${e.name}` } } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  return tools
}

function opened(on: On): string[] {
  const runs: string[] = []
  on('process.run', ($, e) => {
    runs.push(e.argv.join(' '))
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return runs
}

test('a step only a person can take opens the session waiting there', async ($, on) => {
  const waiting = { ...SNAP.worktrees[0]!, dirtyFiles: 0, unpushed: 0 }
  seed(on, { snap: { ...SNAP, worktrees: [waiting, SNAP.worktrees[1]!] } })
  const runs = opened(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /session waiting for you · click to open session: Faster export/ })).toBeTruthy()
  await ui.press({ key: `step:${PR_PATH}` })
  expect(runs.join('\n')).toContain('claude://claude.ai/epitaxy/local_1')
  await ui.unmount()
})

test('the Commit step opens the commit box in the details, without a session', async ($, on) => {
  seed(on)
  const runs = opened(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /commit 2 files · click to open the commit box/ })).toBeTruthy()
  expect(await ui.find({ type: 'Input', key: `msg:${PR_PATH}` })).toBeFalsy()
  await ui.press({ key: `step:${PR_PATH}` })
  expect(await ui.find({ type: 'Input', key: `msg:${PR_PATH}` })).toBeTruthy()
  expect(runs.join('\n')).not.toContain('claude://')
  await ui.unmount()
})

for (const [provider, url] of [
  [GITHUB, 'https://github.com/acme/app/compare/main...alex/Pushed?expand=1'],
  [ADO, 'https://dev.azure.com/acme/App/_git/app/pullrequestcreate?sourceRef=alex%2FPushed&targetRef=main'],
] as const) {
  test(`a pushed branch's hint opens the new PR page on ${provider.name}`, async ($, on) => {
    const pushed = { ...SNAP.worktrees[1]!, branch: 'alex/Pushed', status: 'pushed' as const, remote: true, unpushed: 0 }
    seed(on, { snap: { ...SNAP, provider, worktrees: [pushed] } })
    const runs = opened(on)
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

    await ui.press({ key: `step:${MERGED_PATH}` })
    expect(runs.join('\n')).toContain(url)
    await ui.unmount()
  })
}

test('a ready worktree is picked with its box', async ($, on) => {
  seed(on, { sizes: SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Button', key: 'remove' })).toBeFalsy()
  await ui.press({ key: `pick:${MERGED_PATH}` })
  expect((await ui.find({ type: 'Button', key: 'remove' }))?.text).toBe('Remove 1 Selected · 40 GB…')
  await ui.unmount()
})

test('a press that meets a running action is told to wait', async ($, on) => {
  seed(on, { busy: 'Removing 1 worktree...' })
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'refresh' })
  expect(toasts).toEqual(['Wait for this to finish: Removing 1 worktree...'])
  await ui.unmount()
})

test('the sort orders each group, and is kept', async ($, on) => {
  const base = { ...SNAP.worktrees[1]!, status: 'pushed' as const, remote: true, unpushed: 0 }
  const row = (name: string, lastCommit: number) => ({ ...base, path: `${REPO}\\.claude\\worktrees\\${name}`, name, branch: `x/${name}`, lastCommit })
  // cara oldest, bob newest, abe between; abe largest, bob smallest.
  const worktrees = [row('cara', 1795000000000), row('bob', 1795300000000), row('abe', 1795100000000)]
  const gb = (n: number) => ({ bytes: n * 2 ** 30, obj: 0, bin: 0, at: 1795600000000 })
  const sizes = { [worktrees[0]!.path.toLowerCase()]: gb(5), [worktrees[1]!.path.toLowerCase()]: gb(1), [worktrees[2]!.path.toLowerCase()]: gb(9) }
  seed(on, { snap: { ...SNAP, worktrees }, sizes })
  const stored = new Map<string, unknown>()
  on('store.set', ($, e) => {
    stored.set(e.key, e.value)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  const order = async () => (await ui.findAll({ type: 'Text', text: /^x\// })).map(t => t.text)

  expect(await order()).toEqual(['x/bob', 'x/abe', 'x/cara'])
  for (const [key, want] of [
    ['oldest', ['x/cara', 'x/abe', 'x/bob']],
    ['size', ['x/abe', 'x/cara', 'x/bob']],
    ['name', ['x/abe', 'x/bob', 'x/cara']],
  ] as const) {
    await ui.select({ key: 'sort', value: key })
    expect(await order()).toEqual([...want])
  }
  expect((stored.get('prefs') as { sort?: string }).sort).toBe('name')
  await ui.unmount()
})

test('the search narrows the list and ignores folding', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.input({ key: 'search', text: 'exportformat' })
  expect(await ui.find({ type: 'Text', text: /^Merged$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Draft PR #812/ })).toBeFalsy()
  await ui.input({ key: 'search', text: 'nothing-like-this' })
  expect(await ui.find({ type: 'Text', text: /Nothing matches/ })).toBeTruthy()
  await ui.unmount()
})

test('the filter chips show one group', async ($, on) => {
  seed(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'filter:done' })
  expect(await ui.find({ type: 'Text', text: /^Merged$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Needs You$/ })).toBeFalsy()
  await ui.unmount()
})

test('sizes show on rows, groups and the cleanup bar', async ($, on) => {
  seed(on, { snap: { ...SNAP, disk: { name: 'D:', label: 'Data', total: 2 * 2 ** 40, free: 500 * 2 ** 30 } }, sizes: SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /^2 worktrees use 40 GB · D: Data has 500 GB free of 2\.0 TB$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Ready to Remove$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /1 · 40 GB/ })).toBeTruthy()
  // Every ready worktree can go: the header gives the size, the red button only the count.
  expect((await ui.find({ type: 'Button', key: 'rm-done' }))?.text).toBe('Remove All 1…')
  expect(await ui.find({ type: 'Text', text: /^● Ready to Remove 40 GB$/ })).toBeTruthy()
  await ui.unmount()
})

test('the widget shows actionable counts', async ($, on) => {
  seed(on, { sizes: SIZES })
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget' }, surface: 'desktop' })

  expect((await ui.find({ type: 'Text', text: /need you/ }))?.text).toBe('1 need you')
  expect((await ui.find({ type: 'Text', text: /ready to remove/ }))?.text).toBe('1 ready to remove · 40 GB')
  expect(await ui.find({ type: 'Button', key: 'w-done' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /2 worktrees/ })).toBeTruthy()
  await ui.unmount()
})

test('an empty pane draws its toolbar', async ($, on) => {
  on('session.cwd', () => ({ value: REPO }))
  on('session.root', () => ({ value: REPO }))
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect((await ui.find({ type: 'Text', text: /No data yet/ }))?.text).toBe('No data yet.')
  expect(await ui.find({ type: 'Button', key: 'filter:all' })).toBeTruthy()
  await ui.unmount()
})

test('a running scan keeps the old list under a progress bar', async ($, on) => {
  seed(on, { busy: 'Refreshing...' })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /Showing the scan from/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Draft PR #812/ })).toBeTruthy()
  await ui.unmount()
})

test('a background scan leaves the list as it is', async ($, on) => {
  seed(on, { busy: 'Updating in the background...', selected: [MERGED_PATH] })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /Showing the scan from/ })).toBeFalsy()
  // Nor is it taken for a removal.
  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Text', text: /checking…/ })).toBeFalsy()
  await ui.unmount()
})

// Refresh measures the worktrees used since their last measurement, Fetch every one: the size script's
// input lists the worktrees it measures.
for (const [key, want] of [
  ['refresh', [PR_PATH]],
  ['fetch', [PR_PATH, MERGED_PATH]],
] as const) {
  test(`${key} measures ${want.length === 1 ? 'only the worktrees used since their sizes were measured' : 'every size'}`, async ($, on) => {
    // Both measured a minute ago; a session in the PR worktree was active since.
    const at = Date.now() - 60 * 1000
    const [pr, merged] = SNAP.worktrees
    const snap: WtSnapshot = {
      ...SNAP,
      worktrees: [{ ...pr!, sessions: [{ ...pr!.sessions[0]!, lastActivity: at + 30 * 1000 }] }, merged!],
    }
    const size = { bytes: 2 ** 30, obj: 0, bin: 0, at }
    const sizes = { [PR_PATH.toLowerCase()]: size, [MERGED_PATH.toLowerCase()]: size }
    // Not seed(): the scan writes the snapshot, and a fixed answer for a key the pane writes never lets
    // that write through. The sizes are only read: the size script below answers nothing to store.
    on('state.get', ($, e, next) =>
      e.key === 'sizes' ? { value: { value: { shape: 'sizes-1', value: sizes }, version: 1 } } : next(e),
    )
    on('session.cwd', () => ({ value: ELSEWHERE }))
    on('session.root', () => ({ value: ELSEWHERE }))
    on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
    mock.store(on)
    const clock = mock.clock(on)
    let measured: string[] = []
    on('process.spawn', async function* (_$, e) {
      if (e.argv.some(a => a.endsWith('sizes.ps1'))) {
        measured = JSON.parse(e.input ?? '[]') as string[]
        yield { stream: 'stdout' as const, text: 'measured' }
      } else {
        yield { stream: 'stdout' as const, text: JSON.stringify(snap) }
      }
      return { value: { code: 0, signal: null } }
    })
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

    await ui.press({ key })
    expect(measured).toEqual([...want])
    // Past the scripts' timeouts, so no wait is left for the unmount to cut.
    await clock.advance(11 * 60 * 1000)
    await ui.unmount()
  })
}

test('a removal check shows its progress under the Done header and on the picked rows', async ($, on) => {
  seed(on, { busy: 'Checking 1 worktree before removal...', selected: [MERGED_PATH] })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  // A removal is no scan: the list is not dimmed and no scan note shows.
  expect(await ui.find({ type: 'Text', text: /Showing the scan from/ })).toBeFalsy()
  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Text', text: /checking…/ })).toBeTruthy()
  await ui.unmount()
})

test('a partly deleted worktree reads as a leftover to remove', async ($, on) => {
  const leftover = { ...SNAP.worktrees[1]!, status: 'missing' as const, leftover: true, detail: 'partly deleted' }
  seed(on, { snap: { ...SNAP, worktrees: [leftover] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Text', text: /^Leftover files$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Leftover files · partly deleted/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `pick:${MERGED_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `step:${MERGED_PATH}` })).toBeFalsy()
  await ui.unmount()
})

test('a missing Azure DevOps token shows how to fix it, in the pane and the widget', async ($, on) => {
  seed(on, { snap: { ...SNAP, provider: ADO, prEnabled: false, warnings: [], prIssue: { kind: 'no-token', detail: 'no token' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /no Azure DevOps token/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /organization acme/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'pr-store' })).toBeTruthy()
  await ui.press({ key: 'pr-hide' })
  expect(await ui.find({ type: 'Text', text: /no Azure DevOps token/ })).toBeFalsy()
  await ui.unmount()

  const w = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'widget' }, surface: 'desktop' })
  expect(await w.find({ type: 'Button', key: 'w-pr' })).toBeTruthy()
  await w.unmount()
})

test('a missing GitHub CLI says how to install it, with no token button', async ($, on) => {
  seed(on, { snap: { ...SNAP, prEnabled: false, warnings: [], prIssue: { kind: 'no-gh', detail: 'gh is not on the PATH' } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /the GitHub CLI is not installed/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /winget install GitHub.cli/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'pr-store' })).toBeFalsy()
  await ui.unmount()
})

test('build output can be cleaned in idle worktrees or from one row', async ($, on) => {
  seed(on, { sizes: BUILD_SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  expect(await ui.find({ type: 'Text', text: /^Build output · 53 GB in 2 worktrees$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'clean-idle' }))?.text).toBe('Delete Idle Build Output · 44 GB…')
  await ui.press({ key: 'clean-idle' })
  expect(await ui.find({ type: 'Text', text: /frees about 44 GB/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /Deletes the build output \(out\/\*\/obj\)/ })).toBeTruthy()
  await ui.press({ key: 'clean-bin' })
  expect(await ui.find({ type: 'Text', text: /frees about 53 GB/ })).toBeTruthy()
  await ui.press({ key: 'clean-cancel' })
  expect(await ui.find({ type: 'Button', key: 'clean-go' })).toBeFalsy()

  await ui.press({ key: `row:${PR_PATH}` })
  await ui.press({ key: `clean:${PR_PATH}` })
  expect(await ui.find({ type: 'Text', text: /^Delete build output in 1 worktree\? It frees about/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'clean-go' })).toBeTruthy()
  await ui.unmount()
})

test('without binary folders in the config the clean dialog offers no binaries', async ($, on) => {
  seed(on, { snap: { ...SNAP, build: { dirs: ['out/*/obj'], binaries: [] } }, sizes: BUILD_SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'clean-idle' })
  expect(await ui.find({ type: 'Button', key: 'clean-go' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'clean-bin' })).toBeFalsy()
  await ui.unmount()
})

// The desktop draws the pane as pictures: a row is one SVG strip, its pick box and step strips of their own.
const rowSource = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }, start: string) =>
  String((await ui.findAll({ type: 'Svg' })).find(s => String(s.props.alt).startsWith(start))?.props.source)

test('the desktop draws the pane as pictures, each part pressable', async ($, on) => {
  seed(on)
  const runs = opened(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const alts = async () => (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))

  expect((await alts()).some(a => /^alex\/FasterExport · Draft PR #812 · \+3\.6k  −4\.2k · .+ · Commit 2 Files$/.test(a))).toBe(true)
  expect(await ui.find({ type: 'Button', key: `nopick:${PR_PATH}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'filter:needs' })).toBeTruthy()
  expect(await ui.find({ type: 'Select', key: 'sort' })).toBeTruthy()
  // The drawing follows the app's light or dark mode.
  expect(await rowSource(ui, 'alex/FasterExport')).toContain('prefers-color-scheme:dark')
  // The Commit step opens the details at the commit box; a press on the row folds them again.
  await ui.press({ key: `step:${PR_PATH}` })
  expect(runs.join('\n')).not.toContain('claude://')
  expect(await ui.find({ type: 'Button', key: 'sess:local_1' })).toBeTruthy()
  await ui.press({ key: `row:${PR_PATH}` })
  expect(await ui.find({ type: 'Button', key: 'sess:local_1' })).toBeFalsy()
  // The ready group unfolds to a row with a pick box and no step.
  expect((await alts()).some(a => a.startsWith('alex/ExportFormat'))).toBe(false)
  await ui.press({ key: 'fold:done' })
  expect((await alts()).some(a => a.startsWith('alex/ExportFormat · No session · Merged'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: `step:${MERGED_PATH}` })).toBeFalsy()
  await ui.press({ key: `pick:${MERGED_PATH}` })
  // A picked row offers the removal itself, where the pointer is; no bar pushes the list down.
  expect((await ui.find({ type: 'Button', key: `rmsel:${MERGED_PATH}` }))?.props.label).toBe('Remove 1…')
  expect(await ui.find({ type: 'Button', key: 'remove' })).toBeFalsy()
  // Folded away, it is still offered: by the bar.
  await ui.press({ key: 'fold:done' })
  expect(await ui.find({ type: 'Button', key: 'remove' })).toBeTruthy()
  await ui.unmount()
})

// The app rebuilds a picture whose drawing changed, and one without a height is flat until it has loaded:
// the list then collapses under the pointer and the pane jumps to its top.
test('every desktop picture has its height and width set, and carries only the styles it uses', async ($, on) => {
  seed(on, { sizes: BUILD_SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svgs = await ui.findAll({ type: 'Svg' })
  expect(svgs.length).toBeGreaterThan(10)
  for (const s of svgs) {
    expect(String(s.props.source)).toContain(` height="${s.props.height}"`)
    expect(Number(s.props.width)).toBeGreaterThan(0)
  }
  const source = await rowSource(ui, 'alex/FasterExport')
  expect(source).not.toContain('--done')
  expect(source.length).toBeLessThan(1900)
  await ui.unmount()
})

test('a few columns more or less keep the desktop pictures as they are', async ($, on) => {
  seed(on)
  const drawn = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' })
    const all = (await ui.findAll({ type: 'Svg' })).map(s => `${s.props.width} ${s.props.source}`)
    await ui.unmount()
    return all
  }
  expect(await drawn(112)).toEqual(await drawn(115))
})

// The grey cover: an empty Box over all of its parent, which also takes the presses meant for it.
const covers = async (ui: { findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Box' })).filter(b => b.props.position === 'absolute' && b.props.bottom === 0 && b.props.right === 0).length

test('a removal greys out all but the rows it takes, on the desktop', async ($, on) => {
  const check = { path: MERGED_PATH, name: 'alex/ExportFormat', branch: 'alex/ExportFormat', branchAction: 'force', sessionIds: [], ok: true, reason: '', bytes: 0, unpushed: 0 }
  const confirm = { items: [check], deleteBranches: true, discardSubmodules: false, archiveSessions: false }
  seed(on, { busy: 'Removing 1 worktree...', selected: [MERGED_PATH], confirm })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'fold:done' })
  const alts = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))

  expect(alts.some(a => a.startsWith('alex/ExportFormat') && a.endsWith('⧗ removing…'))).toBe(true)
  expect(alts.some(a => a.startsWith('Worktrees: ⧗ Removing 1 worktree…'))).toBe(true)
  expect(await covers(ui)).toBeGreaterThan(4)
  // The dialog has been answered: its buttons are gone, its progress is there.
  expect(await ui.find({ type: 'Button', key: 'do-remove' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /^Removing 1 worktree\.\.\. Running/ })).toBeTruthy()
  await ui.unmount()
})

test('a scan that reports many steps at once does not draw the pane for each', async ($, on) => {
  mock.store(on)
  const clock = mock.clock(on)
  seed(on)
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  let drawn = 0
  on('state.set', (_$, e, next) => {
    if (e.key === 'progress') drawn++
    return next(e)
  })
  on('process.spawn', async function* (_$, e) {
    if (!e.argv.some(a => a.endsWith('collect.ps1'))) return { value: { code: 0, signal: null } }
    for (let i = 1; i <= 60; i++) yield { stream: 'stderr' as const, text: `@progress ${i} 60 w${i}\n` }
    yield { stream: 'stdout' as const, text: JSON.stringify(SNAP) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await clock.advance(11 * 60 * 1000)
  expect(drawn).toBeGreaterThan(1)
  expect(drawn).toBeLessThan(15)
  await ui.unmount()
})

test('nothing is greyed out at rest or during a scan, and a scan changes no row', async ($, on) => {
  const opts = { busy: '' }
  seed(on, opts)
  const row = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await covers(ui)).toBe(0)
    const source = await rowSource(ui, 'alex/FasterExport')
    await ui.unmount()
    return source
  }
  const atRest = await row()
  opts.busy = 'Refreshing...'
  expect(await row()).toBe(atRest)
})

test('the desktop storage card shows the drive, the build output and its delete button', async ($, on) => {
  seed(on, { snap: { ...SNAP, disk: { name: 'D:', label: 'Data', total: 2 * 2 ** 40, free: 500 * 2 ** 30 } }, sizes: BUILD_SIZES })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const alts = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.alt))

  expect(alts).toContain('2 worktrees use 70 GB · D: Data has 500 GB free of 2.0 TB; Needs You 30 GB; Ready to Remove 40 GB')
  expect(alts).toContain('Build output · 53 GB in 2 worktrees')
  expect((await ui.find({ type: 'Button', key: 'clean-idle' }))?.props.label).toBe('Delete Idle Build Output · 44 GB…')
  expect((await ui.find({ type: 'Button', key: 'rm-done' }))?.props.label).toBe('Remove All 1…')
  await ui.press({ key: 'clean-idle' })
  expect(await ui.find({ type: 'Text', text: /frees about 44 GB/ })).toBeTruthy()
  await ui.unmount()
})

test('a narrow desktop pane drops the line counts before the branch name', async ($, on) => {
  seed(on)
  const drawn = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' })
    const source = await rowSource(ui, 'alex/FasterExport')
    await ui.unmount()
    return source
  }
  expect(await drawn(110)).toContain('+3.6k')
  const narrow = await drawn(60)
  expect(narrow).not.toContain('+3.6k')
  expect(narrow).toContain('alex/FasterExport')
})

test('the desktop drawing escapes names, and its colors can be forced', async ($, on) => {
  seed(on, { snap: { ...SNAP, worktrees: [{ ...SNAP.worktrees[0]!, branch: 'x/<b>&"q"' }] } })
  const stored = new Map<string, unknown>()
  on('store.set', ($, e) => {
    stored.set(e.key, e.value)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await rowSource(ui, 'x/<b>')).toContain('x/&lt;b&gt;&amp;&quot;q&quot;')
  expect(await rowSource(ui, 'x/<b>')).not.toContain('<b>')
  await ui.select({ key: 'colors', value: 'dark' })
  expect(await rowSource(ui, 'x/<b>')).not.toContain('prefers-color-scheme')
  expect(await rowSource(ui, 'x/<b>')).toContain('--fg:#F5F5F7')
  expect((stored.get('prefs') as { colors?: string }).colors).toBe('dark')
  await ui.unmount()
})

test('a worktree no live session works in is marked', async ($, on) => {
  const old = { id: 'local_3', title: 'Old export', archived: true, lastActivity: 1795000000000, turns: 1, waiting: false }
  const [pr, merged] = SNAP.worktrees
  const bare = { ...merged!, path: `${MERGED_PATH}2`, name: 'bare', branch: 'alex/Bare' }
  seed(on, { snap: { ...SNAP, worktrees: [pr!, { ...merged!, sessions: [old] }, bare] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'filter:all' })
  await ui.press({ key: 'filter:done' })
  expect((await ui.findAll({ type: 'Text', text: /^Session archived$/ })).length).toBe(1)
  expect((await ui.findAll({ type: 'Text', text: /^No session$/ })).length).toBe(1)
  await ui.unmount()

  const d = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await d.press({ key: 'filter:done' })
  expect(await rowSource(d, 'alex/Bare')).toContain('>No session<')
  expect(await rowSource(d, 'alex/ExportFormat')).toContain('>Session archived<')
  await d.unmount()
})

test("a row's details list its unpushed commits and changed files", async ($, on) => {
  const pr = {
    ...SNAP.worktrees[0]!,
    unpushed: 25,
    log: ['abc1234\tSpeed up the export', 'def5678\tAdd a test'],
    dirtyFiles: 3,
    dirty: [' M src/export.ts', '?? notes.txt'],
  }
  seed(on, { snap: { ...SNAP, worktrees: [pr, SNAP.worktrees[1]!] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: `row:${PR_PATH}` })
  expect(await ui.find({ type: 'Text', text: /^Unpushed Commits {2}25$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^abc1234 {2}Speed up the export$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^and 23 more$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Uncommitted Changes {2}3$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: `file:${PR_PATH}: M src/export.ts` }))?.text).toBe('☑ modified  src/export.ts')
  expect((await ui.find({ type: 'Button', key: `file:${PR_PATH}:?? notes.txt` }))?.text).toBe('☑ new       notes.txt')
  expect(await ui.find({ type: 'Text', text: /^and 1 more, not listed, which Commit and Discard leave out$/ })).toBeTruthy()
  await ui.unmount()
})

test('a row commits, pushes and reads itself again from its details', async ($, on) => {
  const [pr, merged] = SNAP.worktrees
  const dirtyPr = { ...pr!, dirty: [' M src/export.ts', '?? "notes [draft].txt"'], log: ['abc1234\tSpeed up the export', 'def5678\tAdd a test'] }
  on('session.cwd', () => ({ value: ELSEWHERE }))
  on('session.root', () => ({ value: ELSEWHERE }))
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  mock.store(on)
  const clock = mock.clock(on)
  const runs = opened(on)
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  // The full scan finds the PR worktree with changes; reading it alone after the commit finds it clean.
  const scans: string[][] = []
  on('process.spawn', async function* (_$, e) {
    scans.push([...e.argv])
    const only = e.argv.includes('-Only')
    const worktrees = only ? [{ ...dirtyPr, dirtyFiles: 0, dirty: [] }] : [dirtyPr, merged!]
    if (!e.argv.some(a => a.endsWith('sizes.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify({ ...SNAP, worktrees }) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: `row:${PR_PATH}` })

  // Unticked, the new file stays out of the commit: only the ticked ones are named. Git quotes a name
  // with spaces; the pane shows and passes it plain.
  await ui.press({ key: `file:${PR_PATH}:?? "notes [draft].txt"` })
  expect((await ui.find({ type: 'Button', key: `file:${PR_PATH}:?? "notes [draft].txt"` }))?.text).toBe('☐ new       notes [draft].txt')
  await ui.input({ key: `msg:${PR_PATH}`, text: 'Speed up export' })
  expect(runs).toEqual([`git -C ${PR_PATH} --literal-pathspecs commit -m Speed up export --only -- src/export.ts`])
  expect(scans.some(a => a.includes('-Only') && a.includes(PR_PATH))).toBe(true)
  expect(toasts).toContain('Committed 1 file in alex/FasterExport')
  expect(await ui.find({ type: 'Text', text: /^Uncommitted Changes/ })).toBeFalsy()

  await ui.press({ key: `push:${PR_PATH}` })
  expect(runs).toContain(`git -C ${PR_PATH} push -u origin alex/FasterExport`)
  expect(toasts).toContain('Pushed alex/FasterExport')

  const before = scans.length
  await ui.press({ key: `one:${PR_PATH}` })
  expect(scans.length).toBe(before + 1)

  // The merged worktree can be removed from its details.
  await ui.press({ key: 'filter:done' })
  await ui.press({ key: `row:${MERGED_PATH}` })
  expect(await ui.find({ type: 'Button', key: `rm:${MERGED_PATH}` })).toBeTruthy()
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('a commit needs a message', async ($, on) => {
  seed(on)
  const runs = opened(on)
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  await ui.input({ key: `msg:${PR_PATH}`, text: '  ' })
  expect(toasts).toEqual(['Write a commit message first.'])
  expect(runs).toEqual([])
  await ui.unmount()
})

test('a commit with every listed file unticked commits nothing', async ($, on) => {
  const pr = { ...SNAP.worktrees[0]!, dirty: [' M src/export.ts', '?? notes.txt'] }
  seed(on, { snap: { ...SNAP, worktrees: [pr, SNAP.worktrees[1]!] } })
  const runs = opened(on)
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  await ui.press({ key: `file:${PR_PATH}: M src/export.ts` })
  await ui.press({ key: `file:${PR_PATH}:?? notes.txt` })
  await ui.input({ key: `msg:${PR_PATH}`, text: 'Nothing' })
  expect(toasts).toEqual(['Tick a file to commit.'])
  expect(runs).toEqual([])

  // Ticked again, a new file is added first; the commit names both, and only them.
  await ui.press({ key: `file:${PR_PATH}: M src/export.ts` })
  await ui.press({ key: `file:${PR_PATH}:?? notes.txt` })
  await ui.input({ key: `msg:${PR_PATH}`, text: 'Both' })
  expect(runs).toEqual([
    `git -C ${PR_PATH} --literal-pathspecs add -- notes.txt`,
    `git -C ${PR_PATH} --literal-pathspecs commit -m Both --only -- src/export.ts notes.txt`,
  ])
  await ui.unmount()
})

test('the ticked changes are discarded after a yes', async ($, on) => {
  const dirty = [' M src/export.ts', 'R  a.txt -> "b c.txt"', '?? notes.txt', '?? logs/', '?? keep.txt']
  const pr = { ...SNAP.worktrees[0]!, dirtyFiles: 5, dirty }
  seed(on, { snap: { ...SNAP, worktrees: [pr, SNAP.worktrees[1]!] } })
  const runs = opened(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  await ui.press({ key: `file:${PR_PATH}:?? keep.txt` })

  // The first press only asks, and Cancel takes the question back.
  await ui.press({ key: `discard:${PR_PATH}` })
  expect(
    await ui.find({
      type: 'Text',
      text: /^This puts 2 files back to the last commit and deletes 1 new file and deletes 1 new folder with everything in it\. It can't be undone\.$/,
    }),
  ).toBeTruthy()
  await ui.press({ key: `discard-no:${PR_PATH}` })
  expect(await ui.find({ type: 'Button', key: `discard-yes:${PR_PATH}` })).toBeFalsy()
  expect(runs).toEqual([])

  await ui.press({ key: `discard:${PR_PATH}` })
  await ui.press({ key: `discard-yes:${PR_PATH}` })
  expect(runs).toEqual([
    `git -C ${PR_PATH} --literal-pathspecs restore --source=HEAD --staged --worktree -- src/export.ts a.txt b c.txt`,
    `git -C ${PR_PATH} --literal-pathspecs clean -fdq -- notes.txt logs/`,
  ])
  await ui.unmount()
})

const WORKTREES = { command: 'worktrees', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const

test('the pane shows its version and installs a newer one', async ($, on) => {
  let fetches = 0
  seed(on)
  mock.store(on)
  const clock = mock.clock(on)
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  on('fs.read', ($, e, next) => (e.path.endsWith('plugin.json') ? { value: JSON.stringify({ version: '0.1.9' }) } : next(e)))
  on('http.fetch', () => {
    fetches++
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ version: '0.1.10' }) } }
  })
  on('process.spawn', async function* () {
    return { value: { code: 1, signal: null } }
  })
  const runs = opened(on)
  startable(on)
  await $.session.start({ cwd: ELSEWHERE, surface: 'vscode', isInteractive: true })
  await $.command.run(WORKTREES)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /^Version 0\.1\.9$/ })).toBeTruthy()
  // 0.1.10 is newer than 0.1.9, though it sorts before it as text.
  expect((await ui.find({ type: 'Button', key: 'update' }))?.props.label).toBe('Update to 0.1.10')

  // Within the hour the published version is not read again.
  await $.command.run(WORKTREES)
  expect(fetches).toBe(1)

  await ui.press({ key: 'update' })
  expect(runs.some(r => r.endsWith('scripts/update.ps1'))).toBe(true)
  expect(await ui.find({ type: 'Text', text: /^0\.1\.10 is installed\. Send \/reload-plugins/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'update' })).toBeFalsy()
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test("the worktree this session runs in is marked", async ($, on) => {
  // Started in a folder of the PR worktree, itself inside the main checkout.
  seed(on, { root: `${PR_PATH}\\src` })
  const plain = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await plain.findAll({ type: 'Text', text: /^◆ This session$/ })).length).toBe(1)
  await plain.unmount()
  const drawn = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await rowSource(drawn, 'alex/FasterExport · This session')).toContain('class="c f-ink"')
  await drawn.unmount()
})

test('a worktree made since the last scan marks no row, the main checkout around it neither', async ($, on) => {
  const main = { ...SNAP.worktrees[0]!, main: true, path: REPO, name: 'app', branch: 'develop', dirtyFiles: 0 }
  seed(on, { snap: { ...SNAP, worktrees: [main, ...SNAP.worktrees] }, root: ELSEWHERE })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Button', key: `row:${REPO}` })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /This session$/ })).toBeFalsy()
  await ui.unmount()
})

test('a worktree with unpushed commits is removed after a warning, its branch kept', async ($, on) => {
  const PATH = 'C:\\src\\app\\.claude\\worktrees\\local-only'
  const local = { ...SNAP.worktrees[1]!, path: PATH, name: 'local-only', branch: 'alex/LocalOnly', status: 'local' as const, commits: 3, unpushed: 3 }
  const snap = { ...SNAP, worktrees: [local, SNAP.worktrees[1]!] }
  on('session.cwd', () => ({ value: ELSEWHERE }))
  on('session.root', () => ({ value: ELSEWHERE }))
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  on('ui.toast', () => ({ value: undefined }))
  mock.store(on)
  const clock = mock.clock(on)
  const asked: { dry: boolean; items: { path: string; branch: string; branchAction: string }[] }[] = []
  let scans = 0
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) {
      scans++
      yield { stream: 'stdout' as const, text: JSON.stringify(snap) }
    }
    if (e.argv.some(a => a.endsWith('remove-worktrees.ps1'))) {
      const items = JSON.parse(String(e.input))
      const dry = e.argv.includes('-DryRun')
      asked.push({ dry, items })
      const result = items.map((i: { path: string; branch: string }) => ({ path: i.path, branch: i.branch, ok: true, reason: '', removed: !dry, links: 0, branchDeleted: false, branchError: '' }))
      yield { stream: 'stdout' as const, text: JSON.stringify(result) }
    }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })

  // Remove All keeps to the group that loses nothing.
  expect((await ui.find({ type: 'Button', key: 'rm-done' }))?.props.label).toMatch(/^Remove All 1/)

  await ui.press({ key: `row:${PATH}` })
  await ui.press({ key: `rm:${PATH}` })
  expect(await ui.find({ type: 'Text', text: /^⚠ You can lose work: 3 commits in 1 worktree are only on this computer\.$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: / {2}- 3 unpushed commits, branch kept$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'do-remove' }))?.props.label).toBe('Remove 1 Anyway')

  // The branch option is on, and still this branch is left alone.
  expect((await ui.find({ type: 'Button', key: 'opt-branches' }))?.props.label).toMatch(/^☑/)
  const scansBefore = scans
  await ui.press({ key: 'do-remove' })
  await clock.advance(11 * 60 * 1000)
  expect(asked.map(a => a.dry)).toEqual([true, false])
  // Its row went with it, without a new scan.
  expect(await ui.find({ type: 'Button', key: `row:${PATH}` })).toBeFalsy()
  expect(await ui.find({ type: 'Button', key: `fold:done` })).toBeTruthy()
  expect(scans).toBe(scansBefore)
  expect(asked[1]!.items).toEqual([{ path: PATH, branch: 'alex/LocalOnly', branchAction: 'none' }])
  expect(await ui.find({ type: 'Text', text: /branch kept with 3 unpushed commits\. To open it again: git worktree add <folder> alex\/LocalOnly/ })).toBeTruthy()
  // It can be made again from the list of recent removals.
  await ui.press({ key: 'fold:removed' })
  expect(await ui.find({ type: 'Button', key: `restore:${PATH}` })).toBeTruthy()
  await ui.unmount()
})

test('removing a merged worktree warns of nothing', async ($, on) => {
  const check = { path: MERGED_PATH, name: 'alex/ExportFormat', branch: 'alex/ExportFormat', branchAction: 'force', sessionIds: [], ok: true, reason: '', bytes: 0, unpushed: 0 }
  seed(on, { confirm: { items: [check], deleteBranches: true, discardSubmodules: false, archiveSessions: false } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect((await ui.find({ type: 'Button', key: 'do-remove' }))?.props.label).toBe('Remove 1')
  expect(await ui.find({ type: 'Text', text: /You can lose work/ })).toBeFalsy()
  await ui.unmount()
})

// A row with an open PR and nothing else to do in it.
const prRow = (name: string, pr: object, rest: object = {}) => ({
  ...SNAP.worktrees[0]!,
  path: `${REPO}\\.claude\\worktrees\\${name}`,
  name,
  branch: `alex/${name}`,
  dirtyFiles: 0,
  dirty: [],
  unpushed: 0,
  sessions: [],
  pr: { ...SNAP.worktrees[0]!.pr!, draft: false, ...pr },
  ...rest,
})

// A session in the repository, its store and its clock: what an action that scans needs. After seed, which
// answers the session's folders already, `seeded`.
function live(on: On, seeded = false, stored?: Record<string, unknown>) {
  if (!seeded) {
    on('session.cwd', () => ({ value: ELSEWHERE }))
    on('session.root', () => ({ value: ELSEWHERE }))
  }
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  mock.store(on, stored)
  return mock.clock(on)
}

// The sessions the pane asks the app to start.
function starts(on: On): Record<string, unknown>[] {
  const calls: Record<string, unknown>[] = []
  on('tool.call', ($, e) => {
    calls.push(e as unknown as Record<string, unknown>)
    return { result: {} } as never
  })
  return calls
}

test('a PR with conflicts, failing checks or changes asked for needs you; an approved one says so', async ($, on) => {
  const conflict = prRow('Conflict', { id: 901, conflicts: true, target: 'main' })
  const failing = prRow('Failing', { id: 902, checks: 'failing' }, { sessions: [{ id: 'local_9', title: 'CI', archived: false, lastActivity: 1795590000000, turns: 1, waiting: false }] })
  const asked = prRow('Asked', { id: 903, review: 'changes', checks: 'passing' })
  const approved = prRow('Approved', { id: 904, review: 'approved', checks: 'passing' })
  seed(on, { snap: { ...SNAP, worktrees: [conflict, failing, asked, approved] } })
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: 'app' } }))
  const runs = opened(on)
  const started = starts(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })

  await ui.press({ key: 'filter:needs' })
  expect(await ui.find({ type: 'Text', text: /^Conflicts #901$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Checks failing #902$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^Changes requested #903$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /#904$/ })).toBeFalsy()
  // No session there: the step starts one, told what to do.
  expect(await ui.find({ type: 'Text', text: /PR #901 conflicts with main: merge or rebase · click to start a session to do it/ })).toBeTruthy()
  await ui.press({ key: `step:${conflict.path}` })
  expect(started).toHaveLength(1)
  expect(started[0]).toMatchObject({ tool: 'mcp__ccd_session__start_session', cwd: conflict.path, initiation: 'user_asked', use_worktree: false, context: 'fresh' })
  expect(String(started[0]!.prompt)).toContain('PR #901 conflicts with main')
  expect(String(started[0]!.background).length).toBeGreaterThanOrEqual(80)
  // A session there: the step opens it.
  await ui.press({ key: `step:${failing.path}` })
  expect(runs.join('\n')).toContain('claude://claude.ai/epitaxy/local_9')
  await ui.press({ key: `row:${asked.path}` })
  expect(await ui.find({ type: 'Text', text: /^Reviews: changes requested {2}· {2}Checks: passing$/ })).toBeTruthy()
  // Any worktree's details start a session in it.
  await ui.press({ key: `start:${asked.path}` })
  expect(started[1]).toMatchObject({ cwd: asked.path })
  await ui.press({ key: 'filter:review' })
  expect(await ui.find({ type: 'Text', text: /^Approved #904$/ })).toBeTruthy()
  await ui.unmount()
})

test('a scan says what changed since the last one', async ($, on) => {
  const [pr, merged] = SNAP.worktrees
  const quiet = { ...pr!, sessions: [{ ...pr!.sessions[0]!, waiting: false }] }
  const asked = prRow('Asked', { id: 903, review: 'waiting' })
  const first = { ...SNAP, worktrees: [quiet, asked, merged!] }
  const second = {
    ...SNAP,
    generatedAt: SNAP.generatedAt + 1000,
    worktrees: [{ ...pr!, pr: { ...pr!.pr!, status: 'completed' } }, { ...asked, pr: { ...asked.pr, review: 'changes' } }, merged!],
  }
  const clock = live(on)
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  let scans = 0
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify(scans++ === 0 ? first : second) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  expect(toasts).toEqual([])
  await ui.press({ key: 'refresh' })
  expect(toasts).toEqual([
    'PR #812 merged: alex/FasterExport can be removed\nA session in alex/FasterExport is waiting for you\nPR #903 (alex/Asked): changes requested',
  ])
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('a branch naming a work item links to it in the details, and the search finds it', async ($, on) => {
  const [pr, merged] = SNAP.worktrees
  const wi = { id: 12345, url: 'https://dev.azure.com/acme/App/_workitems/edit/12345', title: 'Faster export', state: 'Active', type: 'Product Backlog Item' }
  seed(on, { snap: { ...SNAP, provider: ADO, worktrees: [{ ...pr!, workItem: wi }, merged!] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  const links = (await ui.findAll({ type: 'Link' })).map(l => String(l.props.label))
  expect(links).toContain('Product Backlog Item 12345 · Faster export (Active)')
  await ui.input({ key: 'search', text: '12345' })
  expect(await ui.find({ type: 'Button', key: `row:${PR_PATH}` })).toBeTruthy()
  await ui.input({ key: 'search', text: '54321' })
  expect(await ui.find({ type: 'Button', key: `row:${PR_PATH}` })).toBeFalsy()
  await ui.unmount()
})

test('New Worktree makes a new branch from the base beside the others and starts a session in it', async ($, on) => {
  const clock = live(on)
  const runs: string[] = []
  on('process.run', ($, e) => {
    runs.push(e.argv.join(' '))
    // Neither a local nor a remote branch of that name.
    const code = e.argv.includes('rev-parse') ? 1 : 0
    return { value: { exitCode: code, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  const NEW = `${REPO}\\.claude\\worktrees\\alex-New`
  const made = { ...SNAP.worktrees[1]!, path: NEW, name: 'alex-New', branch: 'alex/New', status: 'local' as const, commits: 0, unpushed: 0, pr: null }
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) {
      yield { stream: 'stdout' as const, text: JSON.stringify(e.argv.includes('-Only') ? { ...SNAP, worktrees: [made] } : SNAP) }
    }
    return { value: { code: 0, signal: null } }
  })
  const started = starts(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'new' })
  expect(await ui.find({ type: 'Text', text: /new branch from origin\/main\. The folder goes in C:\\src\\app\\\.claude\\worktrees\./ })).toBeTruthy()
  await ui.input({ key: 'new-branch', text: 'alex/New' })
  expect(runs).toContain(`git -C ${REPO} worktree add -b alex/New ${NEW} origin/main`)
  expect(started[0]).toMatchObject({ tool: 'mcp__ccd_session__start_session', cwd: NEW, title: 'alex/New' })
  expect(await ui.find({ type: 'Button', key: `row:${NEW}` })).toBeTruthy()
  expect(await ui.find({ type: 'Input', key: 'new-branch' })).toBeFalsy()
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('Push and Pull steps run in place; a branch behind with commits of its own needs a session', async ($, on) => {
  const base = { ...SNAP.worktrees[1]!, status: 'ahead' as const, remote: true, commits: 2, unpushed: 2, sessions: [] }
  const A = `${REPO}\\.claude\\worktrees\\ahead`
  const B = `${REPO}\\.claude\\worktrees\\behind`
  const C = `${REPO}\\.claude\\worktrees\\both`
  const ahead = { ...base, path: A, name: 'ahead', branch: 'alex/Ahead' }
  const behind = { ...base, path: B, name: 'behind', branch: 'alex/Behind', status: 'pushed' as const, unpushed: 0, behindRemote: 3 }
  const both = { ...base, path: C, name: 'both', branch: 'alex/Both', unpushed: 1, behindRemote: 1 }
  const snap = { ...SNAP, worktrees: [ahead, behind, both] }
  const clock = live(on)
  const runs = opened(on)
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify(snap) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /push 2 · click to push to origin\/alex\/Ahead/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /pull 1: both sides have commits, merge or rebase · click to start a session to do it/ })).toBeTruthy()
  await ui.press({ key: `step:${A}` })
  expect(runs).toContain(`git -C ${A} push -u origin alex/Ahead`)
  await ui.press({ key: `step:${B}` })
  expect(runs).toContain(`git -C ${B} merge --ff-only origin/alex/Behind`)
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('Suggest Message fills the commit box from the ticked changes', async ($, on) => {
  const pr = { ...SNAP.worktrees[0]!, dirty: [' M src/export.ts', '?? notes.txt'] }
  seed(on, { snap: { ...SNAP, worktrees: [pr, SNAP.worktrees[1]!] } })
  on('process.run', ($, e) => {
    const out = e.argv.includes('diff') ? '--- a/src/export.ts\n+++ b/src/export.ts\n+fast' : e.argv.includes('log') ? 'Add a test\nFix the export' : ''
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const asked: string[] = []
  on('model.complete', ($, e) => {
    asked.push(JSON.stringify(e))
    return { value: { isAnswered: true, text: 'Speed up the export\n', usage: { input_tokens: 1, output_tokens: 1 } } } as never
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  await ui.press({ key: `suggest:${PR_PATH}` })
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain('+fast')
  expect(asked[0]).toContain('notes.txt')
  expect(asked[0]).toContain('Fix the export')
  expect(asked[0]).toContain('"model":"haiku"')
  expect((await ui.find({ type: 'Input', key: `msg:${PR_PATH}` }))?.props.value).toBe('Speed up the export')
  await ui.unmount()
})

test('a changed file opens in VS Code: a modified one as a diff, a deleted one not at all', async ($, on) => {
  const pr = { ...SNAP.worktrees[0]!, dirty: [' M src/export.ts', '?? notes.txt', ' D old.txt'] }
  seed(on, { snap: { ...SNAP, worktrees: [pr, SNAP.worktrees[1]!] } })
  const runs = opened(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: `row:${PR_PATH}` })
  expect((await ui.find({ type: 'Button', key: `look:${PR_PATH}: M src/export.ts` }))?.props.label).toBe('Diff')
  expect((await ui.find({ type: 'Button', key: `look:${PR_PATH}:?? notes.txt` }))?.props.label).toBe('Open')
  expect(await ui.find({ type: 'Button', key: `look:${PR_PATH}: D old.txt` })).toBeFalsy()
  await ui.press({ key: `look:${PR_PATH}: M src/export.ts` })
  expect(runs[0]).toMatch(/scripts\/open-diff\.ps1 -Dir .+quiet-river-0f8964 -File src\/export\.ts$/)
  await ui.press({ key: `look:${PR_PATH}:?? notes.txt` })
  expect(runs[1]).toBe(`cmd.exe /c code -g ${PR_PATH}\\notes.txt`)
  await ui.unmount()
})

test('a worktree left alone for a month is marked stale, with a filter of its own', async ($, on) => {
  const OLD = `${REPO}\\.claude\\worktrees\\old`
  const old = { ...SNAP.worktrees[1]!, path: OLD, name: 'old', branch: 'alex/Old', status: 'pushed' as const, remote: true, unpushed: 0, lastCommit: Date.now() - 40 * 86400000 }
  seed(on, { snap: { ...SNAP, worktrees: [SNAP.worktrees[0]!, old, SNAP.worktrees[1]!] } })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /^Stale$/ })).toBeTruthy()
  await ui.press({ key: 'filter:stale' })
  expect(await ui.find({ type: 'Button', key: `row:${OLD}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `row:${PR_PATH}` })).toBeFalsy()
  await ui.unmount()
  const d = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await rowSource(d, 'alex/Old')).toContain('>Stale<')
  await d.unmount()
})

test('branches without a worktree are deleted after a yes, merged ones in one press, lost commits in red', async ($, on) => {
  const at = 1795500000000
  const branches = [
    { name: 'alex/Merged', lastCommit: at, subject: 'a', merged: true, gone: false, remote: false, ahead: 0, unique: 0 },
    { name: 'alex/Gone', lastCommit: at, subject: 'b', merged: false, gone: true, remote: false, ahead: 2, unique: 0 },
    { name: 'alex/Local', lastCommit: at, subject: 'c', merged: false, gone: false, remote: false, ahead: 3, unique: 3 },
  ]
  const clock = live(on)
  const runs = opened(on)
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('process.spawn', async function* (_$, e) {
    // The one-worktree read after Open as Worktree finds alex/Local checked out there.
    const made = { ...SNAP.worktrees[1]!, path: `${REPO}\\.claude\\worktrees\\alex-Local`, name: 'alex-Local', branch: 'alex/Local' }
    if (e.argv.some(a => a.endsWith('collect.ps1')))
      yield { stream: 'stdout' as const, text: JSON.stringify(e.argv.includes('-Only') ? { ...SNAP, worktrees: [made] } : { ...SNAP, branches }) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /^Branches Without Worktree$/ })).toBeTruthy()
  await ui.press({ key: 'pill:branches' })
  expect(await ui.find({ type: 'Text', text: /^Delete 2 local branches\?$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /on no remote/ })).toBeFalsy()
  await ui.press({ key: 'bdel-yes' })
  expect(runs).toContain(`git -C ${REPO} branch -D alex/Merged`)
  expect(runs).toContain(`git -C ${REPO} branch -D alex/Gone`)
  await ui.press({ key: 'bpick:alex/Local' })
  await ui.press({ key: 'bdel' })
  expect(await ui.find({ type: 'Text', text: /^⚠ 3 commits in 1 branch are on no remote and not in the base: deleting loses them\.$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Button', key: 'bdel-yes' }))?.props.label).toBe('Delete 1 Branch Anyway')
  await ui.press({ key: 'bdel-no' })
  // Or opened as a worktree again.
  await ui.press({ key: 'bopen:alex/Local' })
  expect(runs).toContain(`git -C ${REPO} worktree add ${REPO}\\.claude\\worktrees\\alex-Local alex/Local`)
  expect(await ui.find({ type: 'Button', key: 'bopen:alex/Local' })).toBeFalsy()
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('a repository without build folders in its config finds them and saves the config', async ($, on) => {
  const snap = { ...SNAP, build: { dirs: [], binaries: [] } }
  seed(on, { snap })
  const clock = live(on, true)
  on('fs.read', ($, e, next) => {
    if (e.path.endsWith('worktrees-panel.json')) throw new Error('ENOENT')
    return next(e)
  })
  const writes: { path: string; text: string }[] = []
  on('fs.write', ($, e) => {
    writes.push({ path: e.path, text: e.text })
    return { value: { version: 1 } } as never
  })
  on('ui.toast', () => ({ value: undefined }))
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('find-build.ps1'))) {
      yield { stream: 'stdout' as const, text: JSON.stringify([{ path: 'out/app/obj', bytes: 3 * 2 ** 30 }, { path: 'out/app/bin', bytes: 2 ** 30 }]) }
    }
    if (e.argv.some(a => a.endsWith('collect.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify(snap) }
    return { value: { code: 0, signal: null } }
  })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'find-build' })
  expect(await ui.find({ type: 'Text', text: /^Found 4\.0 GB of build output in / })).toBeTruthy()
  await ui.press({ key: 'found-save' })
  expect(writes[0]!.path).toBe(`${REPO}\\.claude\\worktrees-panel.json`)
  expect(JSON.parse(writes[0]!.text)).toEqual({ buildDirs: ['out/app/obj'], binaryDirs: ['out/app/bin'] })
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('a removed worktree is restored on its branch', async ($, on) => {
  const GONE = `${REPO}\\.claude\\worktrees\\gone`
  const removed = [{ path: GONE, branch: 'alex/Gone', head: 'abc1234567', at: Date.now() - 60 * 1000, branchDeleted: false }]
  const clock = live(on, false, { [`removed:${REPO.toLowerCase()}`]: removed })
  const runs = opened(on)
  startable(on)
  on('fs.read', ($, e, next) => (e.path.endsWith('plugin.json') ? { value: JSON.stringify({ version: '0.1.9' }) } : next(e)))
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify(SNAP) }
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: ELSEWHERE, surface: 'vscode', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'fold:removed' })
  expect(await ui.find({ type: 'Text', text: /^removed 1m ago · at abc12345$/ })).toBeTruthy()
  await ui.press({ key: `restore:${GONE}` })
  expect(runs).toContain(`git -C ${REPO} worktree add ${GONE} alex/Gone`)
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('Claude reads the worktrees through a tool of the pane', async ($, on) => {
  seed(on)
  const clock = live(on, true)
  const tools = startable(on)
  on('fs.read', ($, e, next) => (e.path.endsWith('plugin.json') ? { value: JSON.stringify({ version: '0.1.9' }) } : next(e)))
  await $.session.start({ cwd: ELSEWHERE, surface: 'desktop', isInteractive: true })
  expect(tools).toEqual(['worktrees_status'])
  const r = (await $.tool.call({ tool: 'mcp__worktrees-panel__worktrees_status', filter: 'needs' } as never)) as { content?: { text: string }[] }
  const text = r.content?.[0]?.text ?? ''
  expect(text).toContain('Needs You (1):')
  expect(text).toContain('- alex/FasterExport: Draft PR #812; 2 uncommitted files; 2 unpushed; next: commit 2 files')
  expect(text).not.toContain('alex/ExportFormat')
  await clock.advance(11 * 60 * 1000)
})

test('/worktrees takes a filter, clean and new, and says which it knows', async ($, on) => {
  seed(on)
  const clock = live(on, true)
  startable(on)
  opened(on)
  on('fs.read', ($, e, next) => (e.path.endsWith('plugin.json') ? { value: JSON.stringify({ version: '0.1.9' }) } : next(e)))
  on('process.spawn', async function* (_$, e) {
    if (e.argv.some(a => a.endsWith('collect.ps1'))) yield { stream: 'stdout' as const, text: JSON.stringify(SNAP) }
    if (e.argv.some(a => a.endsWith('remove-worktrees.ps1'))) {
      const items = JSON.parse(String(e.input)) as { path: string; branch: string }[]
      yield { stream: 'stdout' as const, text: JSON.stringify(items.map(i => ({ ...i, ok: true, reason: '', removed: false, branchDeleted: false, branchError: '' }))) }
    }
    return { value: { code: 0, signal: null } }
  })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: ELSEWHERE, surface: 'vscode', isInteractive: true })
  const bogus = (await $.command.run({ ...WORKTREES, args: 'bogus' })) as { text?: string }
  expect(bogus.text).toMatch(/^Unknown option "bogus"/)
  await $.command.run({ ...WORKTREES, args: 'review' })
  const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
  expect(await ui.find({ type: 'Text', text: /^Ready to Remove$/ })).toBeFalsy()
  const clean = (await $.command.run({ ...WORKTREES, args: 'clean' })) as { text?: string }
  expect(clean.text).toBe('1 worktree ready to remove: confirm in the pane.')
  expect((await ui.find({ type: 'Button', key: 'do-remove' }))?.props.label).toBe('Remove 1')
  await $.command.run({ ...WORKTREES, args: 'new' })
  expect(await ui.find({ type: 'Input', key: 'new-branch' })).toBeTruthy()
  await clock.advance(11 * 60 * 1000)
  await ui.unmount()
})

test('an opened row draws when its one unpushed commit and one changed file come as plain strings', async ($, on) => {
  // PowerShell unrolls a one-item list it returns, so a scan from before the fix holds a string here.
  const one = { ...SNAP.worktrees[0]!, unpushed: 1, log: 'abc1234\tThe only commit' as never, dirtyFiles: 1, dirty: ' M src/a.ts' as never }
  seed(on, { snap: { ...SNAP, worktrees: [one, SNAP.worktrees[1]!] }, cwd: ELSEWHERE, root: ELSEWHERE })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `row:${PR_PATH}` })
  expect(await ui.find({ type: 'Text', text: /The only commit/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `file:${PR_PATH}: M src/a.ts` })).toBeTruthy()
  await ui.unmount()
})

test('an opened row draws when a held scan has its commit list as an object, as the old cache left it', async ($, on) => {
  const broken = { Length: 1, Rank: 1, IsFixedSize: true, SyncRoot: ['abc1234\tLost commit'] }
  const row = { ...SNAP.worktrees[0]!, unpushed: 1, log: [broken] as never }
  seed(on, { snap: { ...SNAP, worktrees: [row, SNAP.worktrees[1]!] }, cwd: ELSEWHERE, root: ELSEWHERE })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `row:${PR_PATH}` })
  expect(await ui.find({ type: 'Text', text: /^Unpushed Commits/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /cannot be drawn/ })).toBeFalsy()
  await ui.unmount()
})
