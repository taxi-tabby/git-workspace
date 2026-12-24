import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, UiPressArgument } from 'claude-code'

import type { Activity, RepoDetail, RepoInfo, ScanInfo, TreeNode } from '../types'
import { ACTIVITY_MAX_COMMITS, activitySince, asOne, countCommits, dayNumber, parseDatedCommits, recentDays } from './activity'
import type { DatedCommit } from './activity'
import { bandView } from './band'
import type { Ask, BandModel } from './band'
import { STRINGS, toLang } from './i18n'
import type { Strings } from './i18n'
import { paneView } from './pane'
import {
  allFilterNames,
  ancestorsOf,
  baseName,
  clean,
  configValues,
  emptyRepo,
  filterOffArgs,
  flatten,
  gitKindOfFile,
  innermostHolder,
  isDirty,
  isHomeOrDriveRoot,
  isNetworkPath,
  isUnread,
  joinPath,
  parentOf,
  parseAheadBehind,
  parseChangedFiles,
  parseCommitLines,
  parseGitVersion,
  parseNumstat,
  parseStatus,
  pathFrom,
  pathKey,
  shorten,
  supportsRichText,
  untrustedFilters,
} from './tree'
import type { RawNode } from './tree'
import type { Els } from './ui'

const PANE = 'git-workspace'
// the strings of the language chosen in the plugin's settings (English by default)
let T: Strings = STRINGS.en
// Text `size` / `weight` / `tabular` arrived after 2.1.296; set from the engine's version at session start
let richText = false
// repositories the last scan skipped because their git folder reaches a network path;
// nothing runs git in them, details included (a reload empties it until the next scan,
// and session.start scans first)
let skippedRepos: Set<string> = new Set()
const STORE_RECENT = 'recentRoots'
const STORE_BAND_OFF = 'isBandOff'
const REFRESH_MS = 60_000
/** How long after a command, and after an edit, the pane reads again. */
const AFTER_COMMAND_MS = 1500
const AFTER_EDIT_MS = 700
const GIT_CONCURRENCY = 6
const FS_CONCURRENCY = 8
const MAX_VISITED = 5000
const DEFAULT_DEPTH = 4
/** The days in the strip above the chat box. */
const STRIP_DAYS = 14
const SKIP_DIRS = new Set([
  'node_modules', 'vendor', 'venv', '__pycache__', 'target', 'dist', 'build', 'out', 'obj', 'Pods',
  '$RECYCLE.BIN', 'System Volume Information',
])

const nodes = atom({ plugin: 'git-workspace', key: 'nodes' } as const, [], { shape: 'nodes-2' })
const scan = atom(
  { plugin: 'git-workspace', key: 'scan' } as const,
  {
    root: '', isRootRepo: false, rootRepo: null, sessionDir: '',
    scannedAt: 0, visited: 0, isTruncated: false, error: '', gitVersion: '', gitProblem: '',
  },
  { shape: 'scan-4' },
)
const activity = atom({ plugin: 'git-workspace', key: 'activity' } as const, {}, { shape: 'activity-2' })
const onlyDirty = atom({ plugin: 'git-workspace', key: 'onlyDirty' } as const, false)
const collapsed = atom({ plugin: 'git-workspace', key: 'collapsed' } as const, [], { shape: 'collapsed-1' })
const rootChoice = atom({ plugin: 'git-workspace', key: 'root' } as const, '')
const maxDepth = atom({ plugin: 'git-workspace', key: 'maxDepth' } as const, DEFAULT_DEPTH)
const isEditingRoot = atom({ plugin: 'git-workspace', key: 'isEditingRoot' } as const, false)
const openRepo = atom({ plugin: 'git-workspace', key: 'openRepo' } as const, '')
const detail = atom({ plugin: 'git-workspace', key: 'detail' } as const, null, { shape: 'detail-2' })
const isBusy = atom({ plugin: 'git-workspace', key: 'isBusy' } as const, false)
const isBandOn = atom({ plugin: 'git-workspace', key: 'isBandOn' } as const, false)
const touched = atom({ plugin: 'git-workspace', key: 'touched' } as const, '')
const lines = atom({ plugin: 'git-workspace', key: 'lines' } as const, null, { shape: 'lines-1' })

type Engine = EngineInterface

/** Whether two stored values say the same, so a refresh that finds nothing new redraws nothing. */
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const samePath = (a: string, b: string) => pathKey(a) === pathKey(b)

// ---------------------------------------------------------------- git
//
// The only program this mod runs is the local `git`, read-only, with these fixed commands.
// Scanned repositories are untrusted, so every call switches off each config setting that
// could make git start another program (fsmonitor, hooks, pager, external diff, signature
// programs) and never prompts.

/**
 * Put before every git subcommand. Scanned repositories are untrusted, so these switch off
 * each setting their config could use to start a program (fsmonitor, hooks, pager, external
 * diff, signature programs, ssh command, credential helper, askpass). A repository's own
 * `protocol.<name>.allow` outranks `protocol.allow`, so GIT_ALLOW_PROTOCOL below, which
 * outranks both, is what allows no transport at all.
 */
const SAFE_GIT_ARGS = [
  '-c', 'core.fsmonitor=false',
  '-c', 'core.hooksPath=',
  '-c', 'core.pager=cat',
  '-c', 'diff.external=',
  '-c', 'log.showSignature=false',
  '-c', 'gpg.program=false',
  '-c', 'gpg.ssh.program=false',
  '-c', 'gpg.x509.program=false',
  '-c', 'protocol.allow=never',
  '-c', 'core.sshCommand=',
  '-c', 'credential.helper=',
  '-c', 'core.askPass=',
  '--no-pager',
  '--no-optional-locks',
] as const

const GIT_OPTIONS = {
  timeoutMs: 15_000,
  env: {
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    // a partial clone fetches missing objects by itself, from a URL that can be a command;
    // an older git doesn't know GIT_NO_LAZY_FETCH. 'none' is no protocol's name
    GIT_ALLOW_PROTOCOL: 'none',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  },
}

/** Whether git can start at all, and its version. */
async function gitVersionCommand($: Engine) {
  return $.process.run(['git', '--version'], { timeoutMs: 10_000, env: { GIT_TERMINAL_PROMPT: '0' } })
}

async function checkGit($: Engine): Promise<{ version: string; problem: ScanInfo['gitProblem'] }> {
  try {
    const result = await gitVersionCommand($)
    const parsed = result.exitCode === 0 ? parseGitVersion(result.stdout) : null
    if (!parsed) return { version: '', problem: 'missing' }
    return { version: parsed.version, problem: parsed.isTooOld ? 'old' : '' }
  } catch {
    // the process could not start: git is not installed or not on PATH
    return { version: '', problem: 'missing' }
  }
}

/** Lists filter drivers from every config scope (reading config runs nothing). */
async function gitFilterConfig($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'config', '--show-scope', '--name-only', '--get-regexp', '^filter\\.'],
    GIT_OPTIONS,
  )
}

/** Branch, upstream, ahead/behind and changed files. */
async function gitStatus($: Engine, cwd: string, filterOff: readonly string[]) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, ...filterOff, '-C', cwd, 'status', '--porcelain=v2', '--branch', '--untracked-files=normal', '--ignore-submodules=all'],
    GIT_OPTIONS,
  )
}

/** The current branch name, for a repository whose status is not read. */
async function gitHead($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD'],
    GIT_OPTIONS,
  )
}

/** Full and short hash, subject and time of the last commit. */
async function gitLastCommit($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'log', '-1', '--no-show-signature', '--format=%h%x00%H%x00%P%x00%s%x00%ct%x00%an%x00', '--'],
    GIT_OPTIONS,
  )
}

/**
 * Whether git may read this repository's working files, and the options to do it with. A
 * filter driver set by the repository itself could run a program during `git status` or
 * `git diff`, so such a repository's files are never read (`warning` says why). Drivers from
 * the person's own config (git-lfs, say) are trusted but still switched off (`off`): a
 * repository's .gitattributes alone could otherwise start them.
 */
async function filterCheck($: Engine, path: string): Promise<{ off: string[]; warning: string }> {
  const filters = await gitFilterConfig($, path)
  // exit 1 with no output is git's "no such key"; any other failure fails closed
  const names =
    filters.exitCode === 0 ? allFilterNames(filters.stdout) : filters.exitCode === 1 && filters.stdout.trim() === '' ? [] : null
  if (names === null) return { off: [], warning: T.skippedUnchecked }
  const risky = filters.exitCode === 0 ? untrustedFilters(filters.stdout) : []
  return risky.length > 0 ? { off: [], warning: T.skippedFilters(risky.length) } : { off: filterOffArgs(names), warning: '' }
}

function sanitize(repo: RepoInfo): RepoInfo {
  return {
    ...repo,
    branch: clean(repo.branch),
    upstream: clean(repo.upstream),
    lastCommit: shorten(clean(repo.lastCommit), 120),
    warning: clean(repo.warning),
    error: clean(repo.error),
  }
}

async function inspectRepo($: Engine, path: string): Promise<RepoInfo> {
  let repo = emptyRepo()
  try {
    const filters = await filterCheck($, path)
    if (filters.warning) {
      const head = await gitHead($, path)
      repo.branch = head.exitCode === 0 ? head.stdout.trim() : '(detached)'
      repo.isDetached = head.exitCode !== 0
      repo.warning = filters.warning
    } else {
      const status = await gitStatus($, path, filters.off)
      if (status.exitCode !== 0) {
        return sanitize({ ...repo, error: status.stderr.trim().split(/\r?\n/)[0] || T.statusFailed })
      }
      repo = parseStatus(status.stdout, repo)
    }

    const log = await gitLastCommit($, path)
    const last = log.exitCode === 0 ? parseCommitLines(log.stdout)[0] : undefined
    if (last) {
      repo.head = last.full
      repo.lastHash = last.hash
      repo.lastCommit = last.subject
      repo.lastCommitAt = last.at
    }
  } catch (err) {
    repo.error = err instanceof Error ? err.message : String(err)
  }
  return sanitize(repo)
}

/** Inspects `paths` from a shared cursor; several of these run side by side. */
async function inspectWorker($: Engine, paths: string[], out: RepoInfo[], cursor: { next: number }) {
  while (cursor.next < paths.length) {
    const index = cursor.next++
    out[index] = await inspectRepo($, paths[index]!)
  }
}

async function inspectAll($: Engine, paths: string[]): Promise<RepoInfo[]> {
  const out: RepoInfo[] = new Array(paths.length)
  const cursor = { next: 0 }
  const workers: Promise<void>[] = []
  for (let i = 0; i < Math.min(GIT_CONCURRENCY, paths.length); i++) workers.push(inspectWorker($, paths, out, cursor))
  await Promise.all(workers)
  return out
}

// ---------------------------------------------------------------- commits per day

/** The commits of the last 53 weeks on the checked-out branch: a hash and a Unix time per line. */
async function gitActivity($: Engine, cwd: string, since: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'log', `--max-count=${ACTIVITY_MAX_COMMITS}`, '--no-show-signature', `--since=${since}T00:00:00`, '--format=%H %at', '--'],
    GIT_OPTIONS,
  )
}

// the commits behind the charts, by repository and the commit they were read at; a reload reads them again
const dated: Map<string, { head: string; commits: DatedCommit[] }> = new Map()

/** Reads the commits of `repos` from a shared cursor; several of these run side by side. */
async function activityWorker($: Engine, repos: { path: string; head: string }[], cursor: { next: number }) {
  while (cursor.next < repos.length) {
    const { path, head } = repos[cursor.next++]!
    const log = await gitActivity($, path, activitySince(Date.now())).catch(() => null)
    if (log && log.exitCode === 0) dated.set(path, { head, commits: parseDatedCommits(log.stdout) })
  }
}

/** Counts commits per day where the checked-out commit changed since they were last counted. */
async function loadActivity($: Engine, repos: { path: string; head: string }[]) {
  const born = repos.filter(r => r.head !== '')
  for (const path of dated.keys()) if (!born.some(r => r.path === path)) dated.delete(path)
  const stale = born.filter(r => dated.get(r.path)?.head !== r.head)
  const cursor = { next: 0 }
  const workers: Promise<void>[] = []
  for (let i = 0; i < Math.min(GIT_CONCURRENCY, stale.length); i++) workers.push(activityWorker($, stale, cursor))
  await Promise.all(workers)
  const known = await read($, activity)
  const have = born.filter(r => dated.has(r.path))
  if (stale.length === 0 && isSame(Object.keys(known), have.map(r => r.path))) return
  const seen = new Set<number>()
  const next: Record<string, Activity> = {}
  for (const { path } of have) {
    const { head, commits } = dated.get(path)!
    next[path] = countCommits(commits, head, Date.now(), seen)
  }
  if (!isSame(known, next)) await update($, activity, () => next)
}

// ---------------------------------------------------------------- repository details
//
// Read only for an opened repository, with the same safety options; nothing here contacts a
// remote: "to pull" is measured against the remote-tracking branch as the last `git fetch`
// left it, and the pane says when that was.

/** The last 10 commits of the checked-out branch, with their parents for the graph. */
async function gitRecent($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'log', '-10', '--topo-order', '--no-show-signature', '--format=%h%x00%H%x00%P%x00%s%x00%ct%x00%an%x00', '--'],
    GIT_OPTIONS,
  )
}

/** Up to 20 commits on the upstream that this branch doesn't have yet (what a pull brings). */
async function gitIncoming($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'log', '-20', '--no-show-signature', '--format=%h%x00%H%x00%P%x00%s%x00%ct%x00%an%x00', 'HEAD..@{upstream}', '--'],
    GIT_OPTIONS,
  )
}

/** Up to 20 commits on this branch that the upstream doesn't have yet (what a push sends). */
async function gitOutgoing($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'log', '-20', '--no-show-signature', '--format=%h%x00%H%x00%P%x00%s%x00%ct%x00%an%x00', '@{upstream}..HEAD', '--'],
    GIT_OPTIONS,
  )
}

/** The upstream's name ("origin/main"); fails when the branch has none. */
async function gitUpstreamName($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
    GIT_OPTIONS,
  )
}

/** "<ahead>\t<behind>": commits only on HEAD, and only on the upstream. */
async function gitAheadBehind($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'rev-list', '--left-right', '--count', 'HEAD...@{upstream}', '--'],
    GIT_OPTIONS,
  )
}

/** The changed files, NUL-separated so any file name reads back whole. */
async function gitChangedFiles($: Engine, cwd: string, filterOff: readonly string[]) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, ...filterOff, '-C', cwd, 'status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=all'],
    GIT_OPTIONS,
  )
}

/**
 * Lines added and removed per file since the last commit, staged or not. It reads working
 * files like `git status` does, so it runs under the same rule: filter drivers off, and never
 * in a repository that sets its own.
 */
async function gitLineCounts($: Engine, cwd: string, filterOff: readonly string[]) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, ...filterOff, '-C', cwd, 'diff', '--no-ext-diff', '--no-textconv', '--find-renames', '--ignore-submodules=all', '--numstat', '-z', 'HEAD', '--'],
    GIT_OPTIONS,
  )
}

/** How many stashes there are (exits non-zero when there are none). */
async function gitStashCount($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'rev-list', '--walk-reflogs', '--count', 'refs/stash', '--'],
    GIT_OPTIONS,
  )
}

/** The repository's own git folder and its shared one, one per line (equal outside worktrees). */
async function gitDirs($: Engine, cwd: string) {
  return $.process.run(
    ['git', ...SAFE_GIT_ARGS, '-C', cwd, 'rev-parse', '--git-dir', '--git-common-dir'],
    GIT_OPTIONS,
  )
}

/**
 * When `git fetch` last wrote FETCH_HEAD, in ms; 0 when it never has. FETCH_HEAD lives in a
 * worktree's own folder when fetched there, else in the shared one, so the newer of the two
 * counts. A folder on a network path is never looked at.
 */
async function lastFetchTime($: Engine, cwd: string): Promise<number> {
  let newest = 0
  try {
    const out = await gitDirs($, cwd)
    if (out.exitCode !== 0) return 0
    for (const line of out.stdout.split(/\r?\n/)) {
      const dir = line.trim()
      if (!dir || isNetworkPath(dir)) continue
      const stat = await $.fs.stat(joinPath(resolveFrom(cwd, dir), 'FETCH_HEAD')).catch(() => undefined)
      if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs
    }
  } catch {
    // unreadable: the pane then says nothing was fetched
  }
  return newest
}

const emptyDetail = (path: string): RepoDetail => ({
  path, hasLoaded: false, fetchedAt: 0, upstream: '', ahead: 0, behind: 0,
  incoming: [], outgoing: [], recent: [], files: [], filesTotal: 0, added: 0, removed: 0, stashes: 0, error: '',
})

/** The changed files with their line counts, the largest list the pane shows, and the totals. */
async function readChanges($: Engine, path: string): Promise<Pick<RepoDetail, 'files' | 'filesTotal' | 'added' | 'removed'>> {
  const none = { files: [], filesTotal: 0, added: 0, removed: 0 }
  const filters = await filterCheck($, path)
  if (filters.warning) return none
  const [changed, counted] = await Promise.all([
    gitChangedFiles($, path, filters.off),
    // no commit to compare with yet, or too long to wait for: the files are listed without counts
    gitLineCounts($, path, filters.off).catch(() => null),
  ])
  if (changed.exitCode !== 0) return none
  const files = parseChangedFiles(changed.stdout)
  const counts = counted?.exitCode === 0 ? parseNumstat(counted.stdout) : new Map<string, { added: number; removed: number }>()
  let added = 0
  let removed = 0
  for (const count of counts.values()) {
    added += count.added
    removed += count.removed
  }
  return { files: files.slice(0, 12).map(file => ({ ...file, ...counts.get(file.raw) })), filesTotal: files.length, added, removed }
}

/**
 * Reads the opened repository's details. Every write checks that this row is still the
 * open one, so a slower read for another row never lands on it.
 */
async function loadDetail($: Engine, path: string) {
  if ((await read($, openRepo)) !== path || skippedRepos.has(path)) return
  if ((await read($, detail))?.path !== path) await update($, detail, () => emptyDetail(path))
  const next = emptyDetail(path)
  try {
    const [recent, incoming, outgoing, upstream, counts, changes, stash, fetchedAt] = await Promise.all([
      gitRecent($, path),
      gitIncoming($, path),
      gitOutgoing($, path),
      gitUpstreamName($, path),
      gitAheadBehind($, path),
      readChanges($, path),
      gitStashCount($, path),
      lastFetchTime($, path),
    ])
    next.recent = recent.exitCode === 0 ? parseCommitLines(recent.stdout) : []
    next.incoming = incoming.exitCode === 0 ? parseCommitLines(incoming.stdout) : []
    next.outgoing = outgoing.exitCode === 0 ? parseCommitLines(outgoing.stdout) : []
    next.upstream = upstream.exitCode === 0 ? clean(upstream.stdout.trim()) : ''
    const ab = counts.exitCode === 0 ? parseAheadBehind(counts.stdout) : null
    next.ahead = ab?.ahead ?? 0
    next.behind = ab?.behind ?? 0
    Object.assign(next, changes)
    next.stashes = stash.exitCode === 0 ? Number(stash.stdout.trim()) || 0 : 0
    next.fetchedAt = fetchedAt
  } catch (err) {
    next.error = clean(err instanceof Error ? err.message : String(err))
  }
  next.hasLoaded = true
  if ((await read($, openRepo)) === path && !isSame(await read($, detail), next)) await update($, detail, () => next)
}

/** Opens a repository row's details, or closes them when that row is already open. */
async function toggleDetail($: Engine, path: string) {
  if (skippedRepos.has(path)) return
  if ((await read($, openRepo)) === path) {
    await closeDetail($)
    return
  }
  await update($, openRepo, () => path)
  await update($, detail, () => emptyDetail(path))
  await loadDetail($, path)
}

async function closeDetail($: Engine) {
  await update($, openRepo, () => '')
  await update($, detail, () => null)
}

// ---------------------------------------------------------------- scan

type Walk = { visited: number; isTruncated: boolean; active: number; waiting: (() => void)[]; unsafe: Set<string> }

async function acquireSlot(walk: Walk) {
  if (walk.active >= FS_CONCURRENCY) await new Promise<void>(resolve => walk.waiting.push(resolve))
  walk.active++
}

function releaseSlot(walk: Walk) {
  walk.active--
  walk.waiting.shift()?.()
}

async function listDir($: Engine, walk: Walk, path: string) {
  await acquireSlot(walk)
  try {
    return await $.fs.list(path)
  } catch {
    return []
  } finally {
    releaseSlot(walk)
  }
}

/** A text file's content, or '' when it is missing or unreadable. */
/**
 * A text file for the pre-git checks: 'missing' when it isn't there, 'refused' when it is
 * there but is no plain regular file of sane size or can't be read (the checks treat that
 * as unsafe: git would still read it), else its text.
 */
async function readCheckFile($: Engine, path: string): Promise<{ state: 'missing' } | { state: 'refused' } | { state: 'ok'; text: string }> {
  if (!(await $.fs.exists(path).catch(() => true))) return { state: 'missing' }
  if (await isLinkEntry($, path)) return { state: 'refused' }
  try {
    const stat = await $.fs.stat(path)
    if (stat.kind !== 'file' || stat.size > MAX_READ_BYTES) return { state: 'refused' }
    const content = await $.fs.read(path)
    return typeof content === 'string' ? { state: 'ok', text: content } : { state: 'refused' }
  } catch {
    return { state: 'refused' }
  }
}

/** Whether `path` itself is a symbolic link, read from its folder's listing (which never follows it). */
async function isLinkEntry($: Engine, path: string): Promise<boolean> {
  const name = baseName(path)
  const entries = await $.fs.list(parentOf(path)).catch(() => null)
  if (!entries) return false
  const entry = entries.find(e => e.name.toLowerCase() === name.toLowerCase())
  return entry ? entry.isLink || entry.kind === 'other' : false
}

/** Resolves `target` against `base` unless it is absolute already. */
function resolveFrom(base: string, target: string): string {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(target) ? target : joinPath(base, target)
}

/** How deep git itself follows includes and alternates; a chain past this is refused. */
const MAX_CHAIN = 5
/** Per repository: config/alternates files read before git runs, and their size cap. */
const MAX_CHECK_FILES = 64
const MAX_READ_BYTES = 1_048_576
/** Per repository: folder listings spent looking for links inside the git folders. */
const MAX_LINK_LISTINGS = 400

/** One repository's pre-git check: files already seen, and how many were read. */
type Check = { seen: Set<string>; reads: number; listings: number }

/** Counts a file against the budget; false (fail closed) once the budget is spent. */
function withinBudget(check: Check, file: string): boolean | 'seen' {
  const key = file.replace(/\\/g, '/').toLowerCase()
  if (check.seen.has(key)) return 'seen'
  check.seen.add(key)
  check.reads++
  return check.reads <= MAX_CHECK_FILES
}

/**
 * Whether a git config file, or any file it includes, holds a value that is a network
 * path (include.path, includeIf, core.worktree, core.excludesFile, core.attributesFile, or
 * any other). Read as text, never through git. A value written in a form this simple
 * reader might decode differently from git (quotes, backslashes, comment marks, line
 * continuations) fails closed when it is an include path.
 */
async function configReachesNetwork($: Engine, check: Check, file: string, depth: number): Promise<boolean> {
  if (depth > MAX_CHAIN) return true
  const budget = withinBudget(check, file)
  if (budget === 'seen') return false
  if (!budget) return true
  const read = await readCheckFile($, file)
  if (read.state === 'missing') return false
  if (read.state === 'refused') return true
  const values = configValues(read.text)
  if (values.some(v => isNetworkPath(v.value) || isNetworkPath(v.loose))) return true
  for (const v of values) {
    if (!v.isIncludePath) continue
    if (v.isOdd) return true
    if (!v.value || v.value.startsWith('~')) continue
    const included = resolveFrom(parentOf(file), v.value)
    if (await isLinkEntry($, included)) return true
    if (await configReachesNetwork($, check, included, depth + 1)) return true
  }
  return false
}

/**
 * Whether an objects folder's alternates, followed as git follows them (relative to that
 * objects folder, up to MAX_CHAIN deep), reach a network path. A quoted line (git C-unquotes
 * it) or a linked entry fails closed.
 */
async function alternatesReachNetwork($: Engine, check: Check, objectsDir: string, depth: number): Promise<boolean> {
  if (depth > MAX_CHAIN) return true
  const budget = withinBudget(check, objectsDir)
  if (budget === 'seen') return false
  if (!budget) return true
  const read = await readCheckFile($, joinPath(objectsDir, 'info/alternates'))
  if (read.state === 'missing') return false
  if (read.state === 'refused') return true
  for (const line of read.text.split(/\r?\n/)) {
    const entry = line.trim()
    if (!entry || entry.startsWith('#')) continue
    if (entry.startsWith('"') || isNetworkPath(entry)) return true
    const target = resolveFrom(objectsDir, entry)
    if (await isLinkEntry($, target)) return true
    if (await alternatesReachNetwork($, check, target, depth + 1)) return true
  }
  return false
}

/**
 * Whether any entry git reads for this pane's commands is a symbolic link (a link can point
 * at a share, and following it would reach that host): the git folder itself and its info,
 * refs, logs, worktrees, objects/info and objects/pack folders, walked without following
 * links. A walk past its budget fails closed.
 */
async function linksInside($: Engine, check: Check, gitDir: string): Promise<boolean> {
  const queue: [string, number][] = [[gitDir, 0]]
  const deepInto = new Set(['refs', 'logs', 'worktrees', 'info'])
  while (queue.length > 0) {
    const [dir, level] = queue.shift()!
    check.listings++
    if (check.listings > MAX_LINK_LISTINGS) return true
    const entries = await $.fs.list(dir).catch(() => null)
    if (!entries) continue
    for (const entry of entries) {
      if (entry.isLink || entry.kind === 'other') return true
      if (entry.kind !== 'dir') continue
      const child = joinPath(dir, entry.name)
      if (level === 0 && entry.name === 'objects') {
        queue.push([joinPath(child, 'info'), 2], [joinPath(child, 'pack'), 2])
        // the objects folder's own entries (loose object folders) are listed once, not walked
        const objects = await $.fs.list(child).catch(() => null)
        check.listings++
        if (objects?.some(o => o.isLink || o.kind === 'other')) return true
      } else if (level === 0 ? deepInto.has(entry.name) : level < 8) {
        queue.push([child, level + 1])
      }
    }
  }
  return false
}

/**
 * Whether running git in this repository could reach another machine, read from the files
 * alone before git ever runs there: the `.git` file's gitdir, the git folder's real path,
 * its `commondir`, links inside the git folders, the config files of both folders with
 * everything they include, and the object alternates of both. Any network path means yes;
 * so does a chain deeper than git would follow, an unreadable or oversized file git would
 * still read, or a check that runs out of budget.
 */
async function reachesNetwork($: Engine, repoPath: string, isGitFile: boolean, gitFile: string): Promise<boolean> {
  const declared = isGitFile ? gitFile.replace(/^gitdir:\s*/i, '').trim() : '.git'
  if (!declared || isNetworkPath(declared) || declared.startsWith('"')) return true
  const gitDir = resolveFrom(repoPath, declared)
  if (await isLinkEntry($, gitDir)) return true
  const real = await $.fs.stat(gitDir, { resolve: true }).catch(() => undefined)
  if (real?.realPath && isNetworkPath(real.realPath)) return true
  const local = real?.realPath ?? gitDir
  const commondir = await readCheckFile($, joinPath(local, 'commondir'))
  if (commondir.state === 'refused') return true
  const commonRaw = commondir.state === 'ok' ? commondir.text.trim() : ''
  if (commonRaw && (isNetworkPath(commonRaw) || commonRaw.startsWith('"'))) return true
  const common = commonRaw ? resolveFrom(local, commonRaw) : local
  if (commonRaw && (await isLinkEntry($, common))) return true
  const commonReal = await $.fs.stat(common, { resolve: true }).catch(() => undefined)
  if (commonReal?.realPath && isNetworkPath(commonReal.realPath)) return true
  const shared = commonReal?.realPath ?? common
  const check: Check = { seen: new Set(), reads: 0, listings: 0 }
  for (const dir of new Set([local, shared])) {
    if (await linksInside($, check, dir)) return true
    if (await configReachesNetwork($, check, joinPath(dir, 'config'), 0)) return true
    if (await configReachesNetwork($, check, joinPath(dir, 'config.worktree'), 0)) return true
    if (await alternatesReachNetwork($, check, joinPath(dir, 'objects'), 0)) return true
  }
  return false
}

async function readGitFile($: Engine, path: string): Promise<string> {
  try {
    const content = await $.fs.read(joinPath(path, '.git'))
    return typeof content === 'string' ? content : ''
  } catch {
    return ''
  }
}

/**
 * One folder of the walk: a repository, or a folder that leads to one. It goes
 * on through repositories too (a repository can hold more repositories).
 */
async function visitDir($: Engine, walk: Walk, path: string, level: number, depth: number): Promise<RawNode | null> {
  if (walk.visited >= MAX_VISITED) {
    walk.isTruncated = true
    return null
  }
  walk.visited++
  const entries = await listDir($, walk, path)
  const dotGit = entries.find(entry => entry.name === '.git')
  const gitFile = dotGit?.kind === 'file' ? await readGitFile($, path) : ''
  const gitKind: RawNode['gitKind'] = dotGit?.kind === 'file' ? gitKindOfFile(gitFile) : 'repo'
  // a git folder on a network share: running git there would reach out to that host
  if (dotGit && (await reachesNetwork($, path, dotGit.kind === 'file', gitFile))) walk.unsafe.add(path)
  const children: RawNode[] = []
  if (level < depth) {
    const dirs = entries
      .filter(entry => entry.kind === 'dir' && !entry.isLink && !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name))
      .map(entry => entry.name)
      .sort((a, b) => a.localeCompare(b))
    const pending: Promise<RawNode | null>[] = []
    for (const name of dirs) pending.push(visitDir($, walk, joinPath(path, name), level + 1, depth))
    for (const child of await Promise.all(pending)) if (child) children.push(child)
  }
  const isRepo = dotGit !== undefined
  if (!isRepo && children.length === 0 && level > 0) return null
  return { path, name: clean(baseName(path) || path), isRepo, gitKind, children }
}

async function walkTree($: Engine, root: string, depth: number) {
  const walk: Walk = { visited: 0, isTruncated: false, active: 0, waiting: [], unsafe: new Set() }
  const tree = (await visitDir($, walk, root, 0, depth)) ?? { path: root, name: root, isRepo: false, gitKind: 'repo', children: [] }
  return { tree, visited: walk.visited, isTruncated: walk.isTruncated, unsafe: walk.unsafe }
}

function repoPaths(node: RawNode, into: string[] = []): string[] {
  if (node.isRepo) into.push(node.path)
  for (const child of node.children) repoPaths(child, into)
  return into
}

// The folder the session started in, read once at session.start: the process's '.' moves
// with every `cd` Claude runs in Bash, and the pane must not wander after it.
let startDir = ''

/**
 * The session's own folder, which a shell `cd` never moves: the engine's project root
 * where the engine has one (it follows `/cd`, a host's directory change, a worktree
 * move), else the folder the session started in.
 */
async function sessionBase($: Engine): Promise<string> {
  try {
    const root = await $.session.root()
    if (root) return root
  } catch {
    // an engine without it: fall back to the start folder
  }
  if (!startDir) {
    try {
      startDir = (await $.fs.stat('.', { resolve: true })).realPath ?? '.'
    } catch {
      startDir = '.'
    }
  }
  return startDir
}

/**
 * Where git means something for `dir`: the repository it sits in (the nearest folder
 * above with a `.git`), or `dir` itself when it is in none, where the scan shows the
 * repositories below it. File checks only; a home folder or a drive's top is never
 * taken (a dotfiles repository is not the workspace), nor is a network path walked.
 */
async function gitAnchor($: Engine, dir: string): Promise<string> {
  if (isNetworkPath(dir)) return dir
  for (const p of ancestorsOf(dir)) {
    if (isHomeOrDriveRoot(p) || isNetworkPath(p)) break
    if (await $.fs.exists(joinPath(p, '.git')).catch(() => false)) return p
  }
  return dir
}

async function sessionDir($: Engine): Promise<string> {
  return gitAnchor($, await sessionBase($))
}

async function currentRoot($: Engine): Promise<{ root: string; session: string }> {
  const session = await sessionDir($)
  const chosen = (await read($, rootChoice)).trim()
  return { root: chosen || session, session }
}

/** Every repository the last scan found, the scanned folder's own first. */
async function knownRepos($: Engine): Promise<{ path: string; info: RepoInfo | null }[]> {
  const { root, isRootRepo, rootRepo } = await read($, scan)
  const rows = (await read($, nodes)).filter(row => row.kind === 'repo')
  return [...(isRootRepo ? [{ path: root, info: rootRepo }] : []), ...rows.map(row => ({ path: row.path, info: row.repo }))]
}

/**
 * The repository the row above the chat box is about: the one Claude last edited a file in,
 * else the scanned folder's own, else the only one there is; '' for a folder of several.
 */
async function focusedRepo($: Engine): Promise<string> {
  const repos = await knownRepos($)
  const last = await read($, touched)
  if (last && repos.some(r => r.path === last)) return last
  return repos.length === 1 || (await read($, scan)).isRootRepo ? (repos[0]?.path ?? '') : ''
}

/** Counts the changed lines the row above the chat box shows, unless the open details just did. */
async function loadLines($: Engine) {
  const path = (await read($, isBandOn)) ? await focusedRepo($) : ''
  const info = path ? (await knownRepos($)).find(r => r.path === path)?.info : null
  let next = null
  if (info && isDirty(info) && !info.error && !skippedRepos.has(path)) {
    const open = await read($, detail)
    const { added, removed } = open?.path === path && open.hasLoaded ? open : await readChanges($, path)
    next = { path, added, removed }
  }
  if (!isSame(await read($, lines), next)) await update($, lines, () => next)
}

/** Finds the repositories and reads each one's state; what takes longer comes after it. */
async function scanOnce($: Engine) {
  const reads = await scanFolder($)
  if (!reads) return
  // extras to a list that already stands: one that fails leaves what was there
  const opened = await read($, openRepo)
  await Promise.allSettled([opened && reads.length > 0 ? loadDetail($, opened) : undefined, loadActivity($, reads)])
  await loadLines($).catch(() => undefined)
}

/** Returns the repositories git may be run in, or null when the folder couldn't be scanned. */
async function scanFolder($: Engine): Promise<{ path: string; head: string }[] | null> {
  const { root, session } = await currentRoot($)
  const depth = await read($, maxDepth)
  const before = await read($, scan)
  if (before.root !== root || before.sessionDir !== session) await update($, scan, s => ({ ...s, root, sessionDir: session }))
  // another folder was chosen while this one was read: what was found here must not be shown,
  // or run git, under the other's name
  const isStale = async () => {
    if ((await currentRoot($)).root === root && (await read($, scan)).root === root) return false
    scanner.again = true
    return true
  }
  try {
    if (!(await $.fs.exists(root))) throw new Error(T.folderMissing(root))
    const git = await checkGit($)
    const { tree, visited, isTruncated, unsafe } = await walkTree($, root, depth)
    const paths = repoPaths(tree)
    // without git the tree still shows where the repositories are, with no status
    const safePaths = paths.filter(p => !unsafe.has(p))
    const safeInfos = git.problem === 'missing' ? [] : await inspectAll($, safePaths)
    const bySafe = new Map(safePaths.map((p, i) => [p, safeInfos[i]!]))
    if (await isStale()) return null
    skippedRepos = unsafe
    const infos = git.problem === 'missing' ? [] : paths.map(p => bySafe.get(p) ?? { ...emptyRepo(), error: T.networkGitdir, isNetworkGitdir: true })
    const byPath = new Map(infos.map((info, i) => [paths[i]!, info]))
    const rows = flatten(tree, byPath)
    if (!isSame(await read($, nodes), rows)) await update($, nodes, () => rows)
    await update($, scan, s => (s.root !== root ? s : {
      ...s,
      gitVersion: git.version,
      gitProblem: git.problem,
      isRootRepo: tree.isRepo,
      rootRepo: tree.isRepo ? (byPath.get(tree.path) ?? null) : null,
      scannedAt: Date.now(),
      visited,
      isTruncated,
      error: '',
    }))
    if (await isStale()) {
      await update($, nodes, () => [])
      return null
    }
    // a folder that is one repository has its details open from the start; an opened row's
    // are kept current, or closed if the row is gone
    if (tree.isRepo && paths.length === 1 && !unsafe.has(tree.path)) await update($, openRepo, () => tree.path)
    const opened = await read($, openRepo)
    if (opened && !safePaths.includes(opened)) await closeDetail($)
    return git.problem === 'missing' ? [] : safePaths.map(p => ({ path: p, head: bySafe.get(p)?.head ?? '' }))
  } catch (err) {
    if (await isStale()) return null
    const message = clean(err instanceof Error ? err.message : String(err))
    await update($, nodes, () => [])
    await update($, scan, s => ({ ...s, isRootRepo: false, rootRepo: null, scannedAt: Date.now(), error: message }))
    return null
  }
}

// one scan at a time; a request during a scan runs one more after it
const scanner: { running: Promise<void> | undefined; again: boolean } = { running: undefined, again: false }

async function scanLoop($: Engine) {
  try {
    do {
      scanner.again = false
      await scanOnce($)
    } while (scanner.again)
  } finally {
    scanner.running = undefined
  }
}

/** Scans in the background: the pane changes only where something did. */
function rescan($: Engine): Promise<void> {
  if (scanner.running) {
    scanner.again = true
    return scanner.running
  }
  scanner.running = scanLoop($)
  return scanner.running
}

/** A scan someone asked for: the pane shows that it is running. */
async function refresh($: Engine) {
  await update($, isBusy, () => true)
  try {
    await rescan($)
  } finally {
    await update($, isBusy, () => false)
  }
}

// ---------------------------------------------------------------- after an edit

// files Claude edited since the pane last looked
const edited: Set<string> = new Set()

/** Reads the repositories of the edited files again, without walking the whole folder. */
async function readEdited($: Engine) {
  const files = [...edited]
  edited.clear()
  const folders = (await knownRepos($)).map(r => r.path).filter(p => !skippedRepos.has(p))
  const repos = [...new Set(files.map(file => innermostHolder(file, folders)).filter(Boolean))]
  const last = repos[repos.length - 1]
  if (!last || (await read($, scan)).gitProblem === 'missing') return
  if ((await read($, touched)) !== last) await update($, touched, () => last)
  if (scanner.running) return rescan($)
  for (const path of repos) {
    // the edit may have been to the repository's own git folder: check again before git runs
    if ((await walkTree($, path, 0)).unsafe.size > 0) return rescan($)
    await readAgain($, path)
  }
  await loadLines($)
}

async function readAgain($: Engine, path: string) {
  const info = await inspectRepo($, path)
  const { root, isRootRepo, rootRepo } = await read($, scan)
  if (isRootRepo && samePath(root, path)) {
    if (!isSame(rootRepo, info)) await update($, scan, s => ({ ...s, rootRepo: info }))
  } else if (!isSame((await read($, nodes)).find(row => row.path === path)?.repo, info)) {
    await update($, nodes, rows => rows.map(row => (row.path === path ? { ...row, repo: info } : row)))
  }
  await loadDetail($, path)
}

// ---------------------------------------------------------------- what a press does

async function rememberRoot($: Engine, root: string) {
  const list = await recentRoots($)
  await $.store.set(STORE_RECENT, [root, ...list.filter(x => x !== root)].slice(0, 6))
}

async function recentRoots($: Engine): Promise<string[]> {
  const stored = await $.store.get(STORE_RECENT)
  return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []
}

/** '' goes back to the session's folder. */
async function setRoot($: Engine, value: string) {
  const root = value.trim().replace(/^"(.*)"$/, '$1')
  await update($, rootChoice, () => root)
  await update($, collapsed, () => [])
  await update($, isEditingRoot, () => false)
  await closeDetail($)
  await update($, nodes, () => [])
  await update($, scan, s => ({ ...s, root: root || s.sessionDir, isRootRepo: false, rootRepo: null, scannedAt: 0, error: '' }))
  if (root) await rememberRoot($, root)
  await refresh($)
}

async function toggleFold($: Engine, path: string) {
  await update($, collapsed, list => (list.includes(path) ? list.filter(p => p !== path) : [...list, path]))
}

async function changeDepth($: Engine, delta: number) {
  await update($, maxDepth, d => Math.min(10, Math.max(1, d + delta)))
  await refresh($)
}

/** Puts text on the clipboard of the surface that asked, and says so. */
async function copyText($: Engine, text: string, surface: UiPressArgument['surface']) {
  const safe = clean(text)
  if (!safe) return
  const result = await $.ui.copy({ text: safe, surface })
  if (result.isCopied) $.ui.toast(T.copied(shorten(safe, 48)))
}

async function openPane($: Engine) {
  await $.ui.open({ id: PANE, title: T.title })
}

/** Shows or hides the row above the chat box, for this and later sessions. */
async function setBand($: Engine, isOn: boolean) {
  await update($, isBandOn, () => isOn)
  await $.store.set(STORE_BAND_OFF, !isOn)
  if (isOn) await loadLines($)
}

async function hideBand($: Engine) {
  await setBand($, false)
  $.ui.toast(T.band.hidden)
}

/**
 * Writes a request into the chat box after whatever is there. Nothing is sent: the person
 * reads it, changes it or deletes it, and presses Enter.
 */
async function askClaude($: Engine, what: Ask) {
  const path = await focusedRepo($)
  const { root } = await read($, scan)
  // a folder's name is not the mod's own words: quoted, so it reads as a name and nothing else
  const folder = (await knownRepos($)).length > 1 ? shorten(clean(pathFrom(root, path)).replace(/`/g, ''), 80) : ''
  const where = folder ? `\`${folder}\`` : ''
  // the space keeps it apart from a draft; the draft itself is never read
  const box = await $.prompt.fill({ text: ` ${T.band.ask[what](where)}`, mode: 'append' })
  if (!box.isFilled) $.ui.toast(T.band.noChatBox)
}

// ---------------------------------------------------------------- drawing

type Drawn = { surface: string; props: { bodyColumns: number }; viewport?: { columns: number } }

const placeOf = (e: Drawn, isRich: boolean) => ({
  surface: e.surface,
  width: e.props.bodyColumns > 0 ? e.props.bodyColumns : (e.viewport?.columns ?? 80),
  isRich,
})

/** What the row above the chat box says, or null when there is nothing git to say. */
async function bandModel($: Engine, place: BandModel['place']): Promise<BandModel | null> {
  const info: ScanInfo = await read($, scan)
  const repos = await knownRepos($)
  if (info.gitProblem === 'missing' || repos.length === 0) return null
  const path = await focusedRepo($)
  const focused = repos.find(r => r.path === path)?.info
  if (path && !focused) return null
  const counts = await read($, activity)
  const changedLines = await read($, lines)
  const all = repos.flatMap(r => (r.info ? [r.info] : []))
  const today = dayNumber(Date.now())
  return {
    T,
    place,
    today,
    repo: focused
      ? {
          name: repos.length > 1 ? clean(baseName(path)) : '',
          info: focused,
          lines: changedLines?.path === path ? changedLines : null,
        }
      : null,
    repos: {
      count: repos.length,
      changed: all.filter(isDirty).length,
      unsynced: all.filter(r => !isDirty(r) && (r.ahead > 0 || r.behind > 0)).length,
      unread: all.filter(isUnread).length,
    },
    days: recentDays(path ? (counts[path] ? [counts[path]] : []) : asOne(Object.values(counts)), today, STRIP_DAYS),
  }
}

export const register: Register = (on, options) => {
  T = STRINGS[toLang(options.language)]

  let afterCommand: { cancel: () => void } | undefined
  let afterEdit: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    // an engine that doesn't say its version gets the plain look, which every one draws
    richText = await $.session.version().then(v => supportsRichText(v.version), () => false)
    // before Claude can `cd` anywhere
    if (!startDir) await sessionBase($)
    const isOff = (await $.store.get(STORE_BAND_OFF)) === true
    await update($, isBandOn, () => !isOff)
    await $.command.register({
      name: 'git-workspace',
      description: T.commandDescription,
    })
    void openPane($)
    void refresh($)
    $.clock.every(REFRESH_MS, () => rescan($))
    return next(e)
  })

  on('command.run', { command: 'git-workspace' }, async ($, e) => {
    if (e.args.trim()) await setRoot($, e.args)
    else void refresh($)
    await openPane($)
    const { root } = await currentRoot($)
    return { text: T.commandOpened(root) }
  })

  // a command may have switched branches, committed or pulled: scan again shortly after
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const result = await next(e)
    afterCommand?.cancel()
    afterCommand = $.clock.after(AFTER_COMMAND_MS, () => rescan($))
    return result
  })

  // an edit changes one repository: read that one again. The file's path says which one.
  on('tool.call', { tool: ['Edit', 'Write', 'NotebookEdit'] }, async ($, e, next) => {
    const result = await next(e)
    const file = 'notebook_path' in e ? e.notebook_path : 'file_path' in e ? e.file_path : ''
    if (typeof file === 'string' && file !== '') edited.add(file)
    afterEdit?.cancel()
    afterEdit = $.clock.after(AFTER_EDIT_MS, () => readEdited($))
    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isBandOn))) return next(e)
    const model = await bandModel($, placeOf(e, richText))
    if (!model) return next(e)
    return bandView($.ui.resolve(e) as Els, model, {
      open: () => openPane($),
      ask: what => askClaude($, what),
      hide: () => hideBand($),
    })
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const info: ScanInfo = await read($, scan)
    const rows: TreeNode[] = await read($, nodes)
    const counts: Record<string, Activity> = await read($, activity)
    const isMenuOpen = await read($, isEditingRoot)
    const opened = await read($, openRepo)
    const openDetail: RepoDetail | null = await read($, detail)
    return paneView(
      $.ui.resolve(e) as Els,
      {
        T,
        place: placeOf(e, richText),
        seat: e.props.placement,
        now: Date.now(),
        info,
        rows,
        activity: counts,
        opened,
        detail: openDetail?.path === opened ? openDetail : null,
        folded: new Set(await read($, collapsed)),
        isOnlyChanged: await read($, onlyDirty),
        isMenuOpen,
        isBandOn: await read($, isBandOn),
        isBusy: await read($, isBusy),
        depth: await read($, maxDepth),
        recentRoots: isMenuOpen ? (await recentRoots($)).filter(p => !samePath(p, info.root)).slice(0, 5) : [],
      },
      {
        refresh: () => refresh($),
        toggleOnlyChanged: () => update($, onlyDirty, v => !v),
        toggleMenu: () => update($, isEditingRoot, v => !v),
        toggleBand: async () => setBand($, !(await read($, isBandOn))),
        toggleRepo: path => toggleDetail($, path),
        toggleFold: path => toggleFold($, path),
        toggleAll: paths => update($, collapsed, list => (list.length > 0 ? [] : [...paths])),
        changeDepth: delta => changeDepth($, delta),
        setRoot: path => setRoot($, path),
        copy: (text, surface) => copyText($, text, surface),
      },
    )
  }).catch(async ($, e) => {
    // an engine that refuses the drawing still shows each repository's branch, in plain lines
    const { Box, Text } = $.ui.resolve(e)
    const repos = await knownRepos($)
    return (
      <Box flexDirection="column">
        {repos.slice(0, 200).map(r => (
          <Text key={r.path}>{`${clean(baseName(r.path))}  ${r.info?.error || r.info?.branch || ''}`}</Text>
        ))}
      </Box>
    )
  })
}
