# Worktrees panel for Claude Code

A Claude Code pane for git worktrees: it groups them by what needs doing, shows PR status (reviews,
checks, conflicts) and work items from Azure DevOps or GitHub, the Claude sessions and disk use of each
worktree, commits, pushes and pulls in place, creates worktrees and starts sessions in them, removes
finished worktrees safely and brings them back, and deletes build output.

![The Worktrees pane, a mockup with made-up data](docs/panel.svg)

Every git worktree of the session's repository lands in one group:

- **Needs You**: uncommitted changes, unpushed commits, commits behind the remote, commits after a
  merged PR, a detached HEAD whose commits are on no branch, a session waiting for you, or a PR with
  conflicts, failing checks or changes requested
- **In Review**: an open or draft PR with none of those
- **Pushed, No PR**: pushed without a PR
- **Ready to Remove**: merged PR, no commits, a detached HEAD whose commits are all on a branch or
  the remote, or folder gone (folded by default)
- **Main Checkout**

The look follows Apple's Human Interface Guidelines as the
[apple-design skill](https://github.com/dickwu/apple-design-skill) reads them: one bold element (the
storage bar), standard controls for filtering and sorting, statuses in words rather than colors, each
color with one meaning, and title-case buttons that say what they do. In the desktop app the pane is
drawn as SVG, so its cards, bar, checkboxes and segmented control look like the mockup in
`docs/panel.svg`; the terminal, VS Code and the phone apps draw it with plain text and buttons.

It also shows each worktree's disk use, removes finished worktrees safely, and can delete build output
that a build makes again.

**Requirements:** Windows with Windows PowerShell 5.1 (built in), git, and the Claude Code desktop app
for the session links. PR status comes from Azure DevOps or GitHub (see below); any other remote works
without it.

## Install

At the prompt of a terminal session:

```
/plugin install worktrees-panel --marketplace Tsacek/claude_worktrees_panel
```

From a shell: `claude plugin install worktrees-panel --marketplace Tsacek/claude_worktrees_panel`. In the desktop app:
click + next to the prompt box, then Plugins, Add marketplace with `Tsacek/claude_worktrees_panel`, then Add plugin.

## Use

- `/worktrees` opens the pane and refreshes if the data is older than a minute. It takes an option:
  `needs`, `review`, `ready` or `stale` sets the filter (`all` clears it); `clean` scans and opens the
  removal dialog for every worktree Remove All would take; `new` opens the New Worktree form and
  `new <branch>` creates it at once; `refresh` and `fetch` do what the buttons do.
- **New Worktree…**, beside the search box, asks for a branch name. A branch you have locally or on
  origin is checked out; any other name becomes a new branch from the base. The folder goes next to
  your other worktrees (their most common parent folder, else `<repo>-worktrees` beside the
  repository), named after the branch. With **Start a Claude session in it** ticked, a session starts
  there as well.
- Under the repository, base branch and scan time, the storage card says what the worktrees take of
  their drive (`11 worktrees use 192 GB · D: Data has 412 GB free of 1.8 TB`), splits it by group in a
  bar with its key, and holds the build output line.
- The segmented control (All, Needs You, In Review, Ready, each with its count) filters the list; the
  search box matches branch, worktree name, PR number or title, work item number or title and session
  titles. Click a group header to fold it. **Stale** joins the control when a worktree has seen no
  commit or session for 30 days and has no open PR; such a worktree is tagged **Stale**.
- **Sort by**, a pop-up at the end of the filter's row, orders the rows within each group: Recent (the
  default), Oldest, Largest or Name. The choice is kept for every session.
- Each group is a card, one worktree a line: pick box, branch, status in words (`Draft PR #812`,
  `Conflicts #820`, `Checks failing #821`, `Approved #822`, `3 unpushed`, `Merged #57`, `Folder gone`;
  its detail is in the line's details), `+ins −del` since the branch-off from the base, last activity,
  disk size and, when you have something to do, the step as a blue text button: **Commit 2 Files**,
  **Push 3**, **Pull 1**, **Reply**, **Resolve Conflicts**, **Fix Checks**, **Address Review**,
  **Rebase**, **Create PR**, **New PR** or **Create Branch** (the sentence shows on hover).
  **Commit** opens the details at the commit box; **Push** pushes the branch and **Pull** fast-forwards
  it to origin (offered only when it has no commits of its own), both in place; **Create PR** opens the
  host's new-PR page for the branch. The other steps open the worktree's session, the one waiting for
  you first, or start one there with the step as its task when it has none.
  A worktree ready to remove has no step: its pick box is it. A tag after the branch marks a worktree
  no live session works in: **No session**, or **Session archived** when all of its sessions are. The
  worktree you are in has a solid tag, **This session**, and a bar at the start of its line.
  Click a line for the details: path, counts, the PR link with its reviews, checks and conflicts, the
  work item (see PR status), the uncommitted files (`modified`, `new`, `deleted` and so on, the first
  100), the unpushed commits (hash and subject, the newest 20), the sessions in that worktree
  (`+N archived` shows that row's archived ones) and Copy Path / Copy Branch / Show in Explorer /
  Open in VS Code / **Start Session**.
- The details act on that worktree: each changed file has a tick box, ticked to begin with, and
  **Diff** (a modified file, against the last commit) or **Open** (a new one) to open it in VS Code;
  type a message under them, or press **Suggest Message** to have Claude's small model write one from
  the diff of the ticked files and the branch's recent subjects (the diff, cut to 20,000 characters, is
  sent to the model), and press Enter or **Commit N Files** to commit the ticked ones and nothing else:
  not the unticked ones, not files past the first 100 listed, not changes staged before (they stay
  staged). New files are added with `git add`, so `.gitignore` holds;
  **Discard N Files…** throws the ticked ones away after asking: new files are deleted, the others go
  back to the last commit, and nothing brings them back;
  **Push N Commits** pushes the branch to its namesake on origin (not offered while the remote branch
  has commits this one lacks); **Refresh** reads that worktree alone again; **Remove…** opens the
  removal dialog for it. A failure stays on screen at the top of the pane. Outside the desktop app, pointing at a
  line shows Session, Explorer and Copy buttons at its end. A narrow pane drops the line counts first,
  then the age, then the status.
- **Colors**, at the bottom of the pane in the desktop app, draws the pane light or dark. The default,
  Match the App, follows the app's mode as its images see it; pick Light or Dark if the cards come out
  in the wrong one.
- The last line shows the plugin's version, and **Update to X** when a newer one is on GitHub, which
  the pane asks at most once an hour. The button installs it; send `/reload-plugins` to load it in this
  session, or restart the app.
- While an action runs (a removal, deleting build output, a commit, a push, a discard) the line under the
  title says what it does and how far it is, the worktrees it works on say so at their end, and the rest
  is greyed out, since only one action runs at a time. During a scan nothing is greyed out; a button that
  has to wait says so in a toast.
- **↻ Refresh** re-reads local refs and measures again the worktrees used since their last measurement;
  **⇣ Fetch** runs `git fetch origin --prune` first and measures every size again. A progress bar shows
  how far a scan is; the old list stays until the new one arrives. When a scan finds that a PR was
  merged, got conflicts, failing checks, a review asking for changes or an approval, or that a session
  started waiting for you, a toast says so.
- **Branches Without Worktree** (under the groups, in All and Ready) lists local branches no worktree
  has checked out: merged, gone from the remote, on origin, or with commits that are nowhere else.
  **Open as Worktree** checks one out in a new worktree; tick some and **Delete N Branches…** deletes
  them after asking, warning in red when commits would be lost. **Delete N Merged…** on its header
  ticks the merged ones, and those gone from the remote with no commits of their own, and asks.
- **Recently Removed** (under the groups, in All) keeps the last 10 worktrees removed from the pane,
  with the commit each was at. **Restore** adds the worktree back at its old folder, on its branch, or
  on a new branch at that commit when the branch was deleted; **Forget** drops it from the list.
- **The widget** (on by default; the option is at the bottom of the pane) shows `2 need you`,
  `3 in review`, `6 ready to remove · 41 GB` above the prompt of every session in a git repository.
- While the pane or widget is shown, it refreshes every 10 minutes in the background, leaving the list
  as it is until the new one arrives. Sessions share the result through the mod's store, so only one
  of them runs the scan.
- **Claude can read the pane** through its `worktrees_status` tool (in a session in a git repository):
  ask "which of my worktrees need me?" or "what can I clean up?" and it gets each worktree's group,
  status, counts and next step, from the last scan or a new one. The tool only reads.

## Repository config

A repository can commit `.claude/worktrees-panel.json`, so that everyone working in it gets the same
behavior. Every key is optional:

```json
{
  "base": "main",
  "buildDirs": ["build/*/obj"],
  "binaryDirs": ["build/*/bin"],
  "beforeRemove": ["powershell.exe", "-File", "tools/unlink.ps1", "{path}"],
  "adoTokenName": "MyOrg-AzureDevOps-PAT"
}
```

| Key | Without it | What it does |
|---|---|---|
| `base` | the remote's default branch (`origin/HEAD`) | the branch line counts and "merged" are measured against |
| `buildDirs` | the build output line is hidden | folders, relative to a worktree, that hold build output; `*` and `?` match within one folder name |
| `binaryDirs` | no binaries option | built binaries, deleted only when ticked in the delete dialog |
| `beforeRemove` | nothing runs | a command run from the main checkout before a worktree is removed; `{path}` is the worktree |
| `adoTokenName` | `worktrees-panel:ado:<organization>` | the Windows Credential Manager entry holding the Azure DevOps token |

The file is read from the checkout the session runs in, else from the main checkout, so a branch can
try changes to it before they are merged.

## PR status

The host comes from the `origin` remote URL:

- **Azure DevOps** (`dev.azure.com`, `*.visualstudio.com`, or their SSH forms): a personal access
  token with Code > Read, kept in Windows Credential Manager. When it is missing, refused or blocked,
  a card at the top of the pane says how to fix it; **Store Token…** opens a window that asks for
  the token (hidden input), checks it and saves it. It never passes through the panel.
  Reviews come from the reviewers' votes, conflicts from the PR's merge status, checks from its build
  and status policies (blank when the token cannot read them). A branch name with a work item number
  (`feature/12345-export`, `alex/AB#12345`; not `release/…`) links the work item; its title and state
  need Work Items > Read on the token, without which the link alone shows.
- **GitHub** (`github.com`): the GitHub CLI and its own sign-in (`gh auth login`); no token to store.
  Reviews, checks and conflicts come from the PR's review decision, check rollup and mergeable state.
- **Anything else**: no PR data. A branch reaches Ready to Remove only when it has no commits beyond the
  base, so a squash-merged branch is not recognized as merged.

## Removing worktrees

- **Remove All N…** (red) on the Ready to Remove header, or tick worktrees and press **Remove N…** at the
  end of one of them (**Remove N Selected…** outside the desktop app, or when the ticked ones are out of
  sight).
  Worktrees with uncommitted changes, commits on no branch, a session active in the last 15 minutes,
  the main checkout and the session's own worktree cannot be picked (their dim box says why on hover or
  a press, and the details say it too).
- A worktree with unpushed commits can be removed, though **Remove All** never takes it. The dialog
  warns in red that those commits are only on this computer. Its local branch is always kept, whatever
  the branch option says, and the result says how to open it again (`git worktree add`).
- The dialog opens under the line it was asked on. It first checks each worktree with
  `scripts/remove-worktrees.ps1 -DryRun` and lists what will be removed or skipped, with the space it
  frees. Options: delete the local branches, discard edits inside submodules, archive their sessions.
- Removal runs the config's `beforeRemove`, then unlinks every junction and symlink inside the worktree
  without following it, and runs `git worktree remove`. `--force` is used only when git refuses because
  of submodules, after the check found nothing but ignored files to lose. What was removed leaves the list
  at once, without a new scan.

## Deleting build output

Without `buildDirs` in the config, the storage card offers **Find Build Output**: it looks in the
largest worktree for folders git ignores that take space (`bin`, `obj`, `node_modules`, `target` and
the like) and lists them; **Save to Config** writes them to `.claude/worktrees-panel.json` in the
checkout the session runs in (`bin` folders as `binaryDirs`), for you to commit.

With `buildDirs` in the config, the storage card shows the build output of all worktrees and offers
**Delete Idle Build Output · N GB…** (worktrees with no session active in the last 15 minutes, not
this session's, not the main checkout); a row's details offer **Delete Build Output** for that
worktree alone. A folder
is deleted only when git ignores it and it is no link; links inside it are unlinked first.

## How it works

`scripts/collect.ps1` does the scan: git runs sequentially, the PR lookups in parallel, and merge-bases,
branch-off line counts and counts against the remote branch are cached by commit pair in
`%LOCALAPPDATA%\claude-worktrees-panel\stat-cache-<repository>.json`, so a scan without a fetch asks git little
beyond `git status`. The scripts call Git for Windows' `mingw64\bin\git.exe` directly rather than the
`cmd\git.exe` launcher on the PATH, which halves the cost of each call.
Session data comes from the desktop app's session records under `%LOCALAPPDATA%\Claude-Data`; a session
opens through its `claude://` app link. `scripts/sizes.ps1` measures each worktree after a scan,
skipping junctions and symlinks; sizes are kept for an hour in the mod's store. The scripts report their
steps as `@progress <done> <total> <what>` lines on stderr, which the panel shows as progress bars.
In the desktop app, `hooks/art.ts` draws each part of the pane as an SVG strip as wide as its slot; a
Button around a strip makes it pressable, and small strips laid over a row's ends are its pick box and
its step. The app asks for the whole pane again on every scroll step and gives each changed picture a new
element, so a strip carries only the styles it uses, always has its height set, and changes only when its
data does: greying out lays a cover over the strips instead of drawing them again.

## Development

- `claude plugin validate <folder>` and `claude plugin test <folder>` check the pane (`tests/panel.test.tsx`).
- `powershell -File tests/config.check.ps1` checks the remote URL parsing, the folder patterns and the
  work item numbers in branch names.
- To work on the mod, clone this repository and start Claude Code with `--plugin-dir <clone>`.

## License

MIT, see [LICENSE](LICENSE).
