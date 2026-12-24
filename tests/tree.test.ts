import { expect, test } from 'claude-code/testing'

import {
  actionHref, actionOf, allFilterNames, ancestorsOf, clean, configValues, elapsed, emptyRepo, filterOffArgs, flatten, gitKindOfFile, innermostHolder,
  isHomeOrDriveRoot, isNetworkPath, joinPath, parentOf, parseAheadBehind, parseChangedFiles, parseCommitLines, parseGitVersion, parseNumstat, parseStatus,
  pathFrom, pathKey, shorten, shownPath, shownUpstream, subtreeCounts, supportsRichText, untrustedFilters, visibleRows,
} from '../hooks/tree'
import type { RawNode } from '../hooks/tree'

const repo = (path: string, children: RawNode[] = []): RawNode => ({
  path, name: path.split('/').pop()!, isRepo: true, gitKind: 'repo', children,
})
const folder = (path: string, children: RawNode[]): RawNode => ({
  path, name: path.split('/').pop()!, isRepo: false, gitKind: 'repo', children,
})

// root (plain folder)
//   a (repo) -> nested (repo)                      repo → repo
//   group (folder) -> x (repo), y (repo)           folder → many repos
//   deep (folder) -> one (folder) -> two (repo)    folder chain → repo, merged into one row
//   b (repo) -> sub (folder) -> c (repo)           repo → folder → repo
const tree = folder('/r', [
  repo('/r/a', [repo('/r/a/nested')]),
  folder('/r/group', [repo('/r/group/x'), repo('/r/group/y')]),
  folder('/r/deep', [folder('/r/deep/one', [repo('/r/deep/one/two')])]),
  repo('/r/b', [folder('/r/b/sub', [repo('/r/b/sub/c')])]),
])

const dirty = { ...emptyRepo(), unstaged: 2 }
const infos = new Map<string, ReturnType<typeof emptyRepo>>([
  ['/r/a', emptyRepo()], ['/r/a/nested', emptyRepo()], ['/r/group/x', dirty], ['/r/group/y', emptyRepo()],
  ['/r/deep/one/two', emptyRepo()], ['/r/b', emptyRepo()], ['/r/b/sub/c', dirty],
])

test('flatten keeps hierarchy and merges plain folder chains', async () => {
  const rows = flatten(tree, infos)
  expect(rows.map(r => `${r.depth}:${r.label}`)).toEqual([
    '0:a', '1:nested', '0:group', '1:x', '1:y', '0:deep/one', '1:two', '0:b', '1:sub', '2:c',
  ])
  expect(rows.find(r => r.label === 'deep/one')!.path).toBe('/r/deep/one')
  expect(rows.find(r => r.label === 'two')!.parent).toBe('/r/deep/one')
})

test('collapsing hides descendants; changed-only keeps ancestors', async () => {
  const rows = flatten(tree, infos)
  expect(visibleRows(rows, new Set(['/r/b']), false).map(r => r.label)).toEqual([
    'a', 'nested', 'group', 'x', 'y', 'deep/one', 'two', 'b',
  ])
  expect(visibleRows(rows, new Set(), true).map(r => r.label)).toEqual(['group', 'x', 'b', 'sub', 'c'])
  const counts = subtreeCounts(rows)
  expect(counts.get('/r/group')).toEqual({ repos: 2, changed: 1 })
  expect(counts.get('/r/b')).toEqual({ repos: 2, changed: 1 })
})

test('parsers', async () => {
  const s = parseStatus(
    ['# branch.oid 0123456789abcdef', '# branch.head (detached)', '1 M. N... 1 1 1 a b f', '? new.txt', 'u UU x'].join('\n'),
    emptyRepo(),
  )
  expect(s.branch).toBe('(detached 0123456)')
  expect([s.staged, s.unstaged, s.untracked, s.conflicts]).toEqual([1, 0, 1, 1])
  expect(gitKindOfFile('gitdir: D:/x/.git/worktrees/wt')).toBe('worktree')
  expect(gitKindOfFile('gitdir: ../.git/modules/lib')).toBe('submodule')
  expect(untrustedFilters('global\tfilter.lfs.clean\nlocal\tfilter.evil.smudge\nlocal\tfilter.evil.required')).toHaveLength(2)
  // a crafted local key is untrusted whatever its last part
  expect(untrustedFilters('local\tfilter.lfs.process=calc .required')).toEqual(['filter.lfs.process=calc .required'])
  expect(parentOf('D:\\projects\\x')).toBe('D:\\projects')
  expect(parentOf('D:\\projects')).toBe('D:/')
  expect(parentOf('D:/')).toBe('D:/')
  expect(parseGitVersion('git version 2.52.0.windows.1\n')).toEqual({ version: '2.52.0', isTooOld: false })
  expect(parseGitVersion('git version 2.26.0')).toEqual({ version: '2.26.0', isTooOld: false })
  expect(parseGitVersion('git version 2.25.4')).toEqual({ version: '2.25.4', isTooOld: true })
  expect(parseGitVersion('bash: git: command not found')).toBeNull()
  expect(supportsRichText('2.1.317')).toBe(true)
  expect(supportsRichText('2.2.0')).toBe(true)
  expect(supportsRichText('2.1.320-dev')).toBe(true)
  expect(supportsRichText('2.1.296')).toBe(false)
  expect(supportsRichText('1.9.999')).toBe(false)
  expect(supportsRichText('')).toBe(false)
  expect(actionHref('D:\\a b\\c(1)', 'scan')).toBe('file:///D:/a%20b/c%281%29#scan')
  expect(actionHref('/home/me/x', 'copy')).toBe('file:///home/me/x#copy')
  expect(actionOf(actionHref('D:\\x', 'copy'))).toBe('copy')
  expect(actionOf('https://example.com')).toBeNull()
  expect(s.head).toBe('')
  expect(parseStatus(`# branch.oid ${'ab'.repeat(20)}\n# branch.head main`, emptyRepo()).head).toBe('ab'.repeat(20))
  // trusted global drivers are listed too, so they can be switched off for status
  // only the person's own drivers are switched off; local ones make status skip instead
  expect(allFilterNames('system\tfilter.lfs.clean\nglobal\tfilter.lfs.process\nlocal\tfilter.x.y.smudge')).toEqual(['lfs'])
  // a name that could split into another key and value inside -c fails closed
  expect(allFilterNames('global\tfilter.lfs.process=calc .required')).toBeNull()
  expect(filterOffArgs(['ok', 'bad=x', 'sp ace'])).toEqual(['-c', 'filter.ok.process=', '-c', 'filter.ok.clean=', '-c', 'filter.ok.smudge=', '-c', 'filter.ok.required=false'])
  // config lines this reader cannot parse fail closed
  expect(configValues('[include "a\\\\b"]\n\tpath = x\n').some(v => v.isOdd)).toBe(true)
  expect(configValues('[core]\n\tbare\n').some(v => v.isOdd)).toBe(false)
  expect(configValues('[core]\n\t"weird line\n').some(v => v.isOdd)).toBe(true)
  expect(filterOffArgs(['lfs'])).toEqual(['-c', 'filter.lfs.process=', '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false'])
  expect(clean('a\u00adb\u3164c\u2028d\u{e0041}e\ufe0f')).toBe('abcde')
  expect(shorten('😀'.repeat(10), 4)).toBe('😀😀😀…')
  expect(() => actionHref('D:\\x\ud800y', 'scan')).not.toThrow()
  expect(parseAheadBehind('3\t5\n')).toEqual({ ahead: 3, behind: 5 })
  expect(parseAheadBehind('fatal: no upstream')).toBeNull()
  expect(isNetworkPath('\\\\host\\share\\.git')).toBe(true)
  expect(isNetworkPath('//host/share/.git')).toBe(true)
  expect(isNetworkPath('D:/project/.git')).toBe(false)
  expect(isNetworkPath('.git')).toBe(false)
  // bidi and zero-width marks are stripped, so a name cannot reorder what is shown
  expect(clean('evil\u202etxt.exe\u200b')).toBe('eviltxt.exe')
  expect(configValues('[include]\n\tpath = a.cfg\n[includeIf "gitdir:x/"]\n  path = "b.cfg" ; note\n[core]\n\tworktree = //h/s\n'))
    .toEqual([
      { value: 'a.cfg', loose: 'a.cfg', isIncludePath: true, isOdd: false },
      { value: 'b.cfg', loose: 'b.cfg ; note', isIncludePath: true, isOdd: false },
      { value: '//h/s', loose: '//h/s', isIncludePath: false, isOdd: false },
    ])
  // forms git may decode differently are flagged: escapes, partial quotes, glued comments, continuations
  for (const odd of ['p\\\\ath', 'a"b"', 'x#y', 'line\\']) {
    expect(configValues(`[include]\n\tpath = ${odd}\n`)[0]?.isOdd).toBe(true)
  }
  // a quoted, escaped share is still seen as a share by the loose reading
  expect(isNetworkPath(configValues('[core]\n\tworktree = "\\\\\\\\h\\\\s"\n')[0]!.loose)).toBe(true)
  expect(isNetworkPath('\\??\\UNC\\h\\s')).toBe(true)
})

const A = 'a1'.repeat(20)
const B = 'b2'.repeat(20)
const record = (...fields: string[]) => `${fields.join('\0')}\0`

test('commits are read field by field, so no message can pass for another commit', () => {
  expect(parseCommitLines(`${record('a1a1', A, B, 'subj', '1700000000', 'me')}\n${record('b2b2', B, '', 'other', '1600000000', 'you')}`)).toEqual([
    { hash: 'a1a1', full: A, parents: [B], subject: 'subj', at: 1_700_000_000, author: 'me' },
    { hash: 'b2b2', full: B, parents: [], subject: 'other', at: 1_600_000_000, author: 'you' },
  ])
  // separators an older format used, inside a subject
  const forged = record('a1a1', A, '', `real\x1e\ndeadbee\x1f${'d'.repeat(40)}\x1ffake`, '1', 'me')
  expect(parseCommitLines(forged)).toHaveLength(1)
  // a record whose hashes are not hex ends the reading
  expect(parseCommitLines(record('zz', 'zz', '', 's', '1', 'b'))).toEqual([])
  expect(parseCommitLines(record('a1a1', A, '--upload-pack=x', 's', '1', 'b'))).toEqual([])
  expect(parseCommitLines('')).toEqual([])
})

test('changed files and their line counts meet by path, renamed and binary ones too', () => {
  const none = { added: null, removed: null }
  expect(parseChangedFiles(' M a.ts\0R  new.ts\0old.ts\0?? c.md\0')).toEqual([
    { code: ' M', path: 'a.ts', raw: 'a.ts', ...none },
    { code: 'R ', path: 'new.ts', raw: 'new.ts', ...none },
    { code: '??', path: 'c.md', raw: 'c.md', ...none },
  ])
  // a rename in the working folder is followed by its original path too
  expect(parseChangedFiles(' R new.ts\0old.ts\0 M a.ts\0').map(f => f.path)).toEqual(['new.ts', 'a.ts'])
  // what git 2.52 writes for a binary file, an edited one, a renamed one and one with a tab in its name
  expect([...parseNumstat('-\t-\tbin.dat\0' + '1\t2\tkeep.txt\0' + '3\t0\t\0old.txt\0new.txt\0' + '-\t-\t\0o.png\0n.png\0' + '4\t5\ta\tb.txt\0')]).toEqual([
    ['keep.txt', { added: 1, removed: 2 }],
    ['new.txt', { added: 3, removed: 0 }],
    ['a\tb.txt', { added: 4, removed: 5 }],
  ])
  expect(parseNumstat('').size).toBe(0)
  expect(parseNumstat('1\t0\t\0').size).toBe(0)
})

test('a length of time is said in one unit', () => {
  const H = 3_600_000
  const D = 24 * H
  const said = (ms: number) => { const { value, unit } = elapsed(0, ms); return `${value}${unit}` }
  expect([-5, 59 * 60_000, 3 * H, 23 * H, 3 * D, 13 * D, 14 * D, 60 * D, 61 * D, 364 * D, 365 * D, 900 * D].map(said)).toEqual([
    '0m', '59m', '3h', '23h', '3d', '13d', '2w', '8w', '2mo', '11mo', '1y', '2y',
  ])
})

test('paths: joined as the folder writes its own, compared without case, shown with slashes', () => {
  expect(joinPath('D:\\ws', 'app')).toBe('D:\\ws\\app')
  expect(joinPath('D:/ws', 'app')).toBe('D:/ws/app')
  expect(joinPath('D:\\', 'ws')).toBe('D:\\ws')
  expect(joinPath('/ws', 'a\\b')).toBe('/ws/a\\b')
  expect(shownPath('D:\\ws\\app')).toBe('D:/ws/app')
  expect(shownPath('/ws/a\\b')).toBe('/ws/a\\b')
  expect(pathKey('D:\\WS\\App\\')).toBe('d:/ws/app')
  const folders = ['D:/ws', 'D:/ws/app', 'D:/ws/app-two']
  expect(innermostHolder('d:\\ws\\app\\src\\a.ts', folders)).toBe('D:/ws/app')
  expect(innermostHolder('D:/ws/app-two/a.ts', folders)).toBe('D:/ws/app-two')
  expect(innermostHolder('D:/ws', folders)).toBe('D:/ws')
  expect(innermostHolder('E:/ws/app/a.ts', folders)).toBe('')
  expect(pathFrom('D:\\ws\\', 'D:\\ws\\apps\\web')).toBe('apps/web')
  expect(pathFrom('D:/ws', 'D:/ws')).toBe('ws')
  // the remote alone when the branch has the same name there
  expect(shownUpstream('origin/main', 'main')).toBe('origin')
  expect(shownUpstream('origin/feat/x', 'feat/x')).toBe('origin')
  expect(shownUpstream('origin/feat/main', 'main')).toBe('origin/feat/main')
  expect(shownUpstream('origin/trunk', 'main')).toBe('origin/trunk')
})

test('the session folder is anchored to the repository it sits in, never a home or drive top', () => {
  expect(ancestorsOf('D:/ws/app/src')).toEqual(['D:/ws/app/src', 'D:/ws/app', 'D:/ws', 'D:/'])
  expect(ancestorsOf('/ws/app')).toEqual(['/ws/app', '/ws', '/'])
  expect(ancestorsOf('C:\\')).toEqual(['C:\\'])
  for (const top of ['C:\\', 'D:/', '/', 'C:\\Users\\me', '/home/me', '/Users/me', '/root']) {
    expect(isHomeOrDriveRoot(top)).toBe(true)
  }
  for (const not of ['D:/ws', 'C:\\Users\\me\\code', '/home/me/src', 'C:\\Users']) {
    expect(isHomeOrDriveRoot(not)).toBe(false)
  }
})
