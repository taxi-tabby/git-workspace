export type GitKind = 'repo' | 'worktree' | 'submodule'

export type RepoInfo = {
  branch: string
  isDetached: boolean
  upstream: string
  ahead: number
  behind: number
  staged: number
  unstaged: number
  untracked: number
  conflicts: number
  /** the checked-out commit's full hash; '' while there is none or it wasn't read */
  head: string
  lastHash: string
  /** the last commit's subject; '' when there is no commit */
  lastCommit: string
  /** when it was committed, in Unix seconds; 0 when there is no commit */
  lastCommitAt: number
  /** why `git status` was not run (untrusted filter drivers), or '' */
  warning: string
  error: string
  /** skipped: its git folder reaches a network path, so git never runs there */
  isNetworkGitdir?: boolean
}

/** One row of the tree, in pre-order. `parent` is '' for a top-level row. */
export type TreeNode = {
  path: string
  parent: string
  depth: number
  kind: 'folder' | 'repo'
  gitKind: GitKind
  label: string
  hasChildren: boolean
  repo: RepoInfo | null
}

export type ScanInfo = {
  root: string
  isRootRepo: boolean
  rootRepo: RepoInfo | null
  sessionDir: string
  scannedAt: number
  visited: number
  isTruncated: boolean
  error: string
  /** `git --version`'s number ("2.52.0"), or '' when git did not run */
  gitVersion: string
  /** '' when git is usable; 'missing' when it cannot start; 'old' when older than the mod needs */
  gitProblem: '' | 'missing' | 'old'
}

/** One commit as a detail list shows it. */
export type CommitLine = {
  hash: string
  /** the full hash, what the copy button puts on the clipboard */
  full: string
  /** the full hashes of its parents, for the commit graph */
  parents: string[]
  subject: string
  /** when it was committed, in Unix seconds */
  at: number
  author: string
}

/** A changed file: its two-letter porcelain code ("M ", " M", "??", "UU") and path. */
export type ChangedFile = {
  code: string
  /** cleaned for display */
  path: string
  /** as git wrote it, for the clipboard */
  raw: string
  /** lines added and removed since the last commit; null for a new or a binary file */
  added: number | null
  removed: number | null
}

/** Commits per day on the checked-out branch, for the charts. */
export type Activity = {
  /** the commit the counts were read at; they are read again when it changes */
  head: string
  /** the day of `counts[0]`, as a whole number of days since 1970-01-01 */
  from: number
  /** one count per day, oldest first */
  counts: number[]
  /** the same without the commits that a repository listed before it has too */
  own: number[]
  /** more commits than the pane reads, so the oldest days are left out */
  isCapped: boolean
}

/** Lines changed since the last commit in the repository the row above the chat box names. */
export type LineCount = { path: string; added: number; removed: number }

/** What an opened repository row shows below itself. Read on demand, never fetched. */
export type RepoDetail = {
  path: string
  /** true once this row's details were read at least once (no flicker on refreshes) */
  hasLoaded: boolean
  /** when `git fetch` last updated this repository, in ms (0 when it never has) */
  fetchedAt: number
  /** the upstream as git names it ("origin/main"); '' when the branch has none */
  upstream: string
  ahead: number
  behind: number
  incoming: CommitLine[]
  outgoing: CommitLine[]
  recent: CommitLine[]
  files: ChangedFile[]
  filesTotal: number
  /** lines added and removed in all changed files, those past `files` included */
  added: number
  removed: number
  stashes: number
  error: string
}

declare module 'claude-code' {
  interface PluginState {
    'git-workspace': {
      nodes: Shaped<TreeNode[]>
      scan: Shaped<ScanInfo>
      onlyDirty: boolean
      collapsed: Shaped<string[]>
      /** scan root chosen in this session; '' = the session's own folder */
      root: string
      maxDepth: number
      isEditingRoot: boolean
      /** the repository row opened to show its details; '' = none */
      openRepo: string
      detail: Shaped<RepoDetail | null>
      /** commits per day, by repository path */
      activity: Shaped<Record<string, Activity>>
      /** a refresh someone asked for is running (the quiet ones never show) */
      isBusy: boolean
      /** whether the row above the chat box is drawn */
      isBandOn: boolean
      /** the repository Claude last edited a file in; '' = none yet */
      touched: string
      lines: Shaped<LineCount | null>
    }
  }
}
