// Stands for the engine in the tests: a fake disk, a fake `git`, a store, and a clock that
// moves only when a test moves it.
import { mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

export type On = Parameters<TestBody>[1]
export type Entry = { name: string; kind: 'dir' | 'file' | 'other' }

/** /ws (a folder) holds app (a repository, which holds lib, another) and group/x (a repository). */
export const DIRS: Record<string, Entry[]> = {
  '/ws': [{ name: 'app', kind: 'dir' }, { name: 'group', kind: 'dir' }],
  '/ws/app': [{ name: '.git', kind: 'dir' }, { name: 'lib', kind: 'dir' }],
  '/ws/app/lib': [{ name: '.git', kind: 'dir' }],
  '/ws/group': [{ name: 'x', kind: 'dir' }],
  '/ws/group/x': [{ name: '.git', kind: 'dir' }],
}

/** One repository and nothing else. */
export const SOLO: Record<string, Entry[]> = { '/ws': [{ name: '.git', kind: 'dir' }] }

/** The engine hands hooks absolute paths as the platform writes them (D:\ws\app on Windows). */
export const norm = (path: string) => path.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/')

export const full = (hash: string) => hash.padEnd(40, '0')

/** `git status --porcelain=v2 --branch` of a repository. */
export const statusOf = (branch: string, ahead: number, behind: number, lines: readonly string[] = [], head = 'def5678') =>
  [`# branch.oid ${full(head)}`, `# branch.head ${branch}`, '# branch.upstream origin/main', `# branch.ab +${ahead} -${behind}`, ...lines].join('\n')

export const MODIFIED = '1 .M N... 1 1 1 a b f'

export type Fake = {
  /** null: git can't start at all */
  gitVersion?: string | null
  dirs?: Record<string, Entry[]>
  files?: Record<string, string>
  /** `git config` output; '' = no filter drivers */
  filters?: string
  /** `git status` by repository; the rest have one modified file and one commit to push */
  status?: Record<string, string>
  /** changed files and their line counts, as `git status -z` and `git diff --numstat -z` write them */
  changed?: string
  numstat?: string
  /** the engine's version, when it says one */
  version?: string
  store?: Record<string, unknown>
  /** awaited before a git command answers */
  before?: (args: string) => unknown
}

const HOUR = 3600
const COMMITS = [
  { hash: 'def5678', subject: 'add the feature', ago: 1 * HOUR, parents: ['abc1234'] },
  { hash: 'abc1234', subject: 'init', ago: 49 * HOUR, parents: [] },
]

/** Answers everything the mod asks the engine for. Returns every git command it ran, and the clock. */
export const fakeHost = (on: On, fake: Fake = {}) => {
  const { gitVersion = '2.52.0', dirs = DIRS, files = {} } = fake
  const ran: string[] = []
  const envs: Record<string, string>[] = []
  const clock = mock.clock(on, { now: Date.now() })
  mock.store(on, fake.store ?? { recentRoots: ['D:/old/place'] })

  on('command.register', () => ({ value: { command: 'git-workspace' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  if (fake.version) on('session.version', () => ({ value: { version: fake.version } }) as never)
  on('fs.stat', (_, e) => {
    const file = files[norm(e.path)]
    return {
      value: {
        kind: file === undefined ? 'dir' : 'file',
        size: file?.length ?? 0,
        mtimeMs: 0,
        isLink: false,
        realPath: norm(e.path).startsWith('/ws') ? norm(e.path) : '/ws',
      },
    }
  })
  on('fs.exists', (_, e) => {
    const path = norm(e.path)
    const cut = path.lastIndexOf('/')
    const isListed = (dirs[path.slice(0, cut)] ?? []).some(entry => entry.name === path.slice(cut + 1))
    return { value: path === '/ws' || !path.startsWith('/ws') || path in dirs || files[path] !== undefined || isListed }
  })
  on('fs.list', (_, e) => ({ value: (dirs[norm(e.path)] ?? []).map(entry => ({ ...entry, size: 0, mtimeMs: 0, isLink: false })) }))
  on('fs.read', (_, e) => {
    const text = files[norm(e.path)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('process.run', async (_, e) => {
    const args = e.argv.join(' ')
    ran.push(args)
    envs.push(e.init?.env ?? {})
    await fake.before?.(args)
    if (gitVersion === null) throw new Error('spawn git ENOENT')
    const answer = (stdout: string, exitCode = 0) => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (args === 'git --version') return answer(`git version ${gitVersion}\n`)

    const repo = norm(e.argv[e.argv.indexOf('-C') + 1] ?? '')
    const now = Math.floor(Date.now() / 1000)
    // written as the command's own --format asks, so a parser that expects another one fails
    const format = (e.argv.find(arg => arg.startsWith('--format=')) ?? '').slice('--format='.length)
    const log = (commits: typeof COMMITS) =>
      commits
        .map(c =>
          format
            .replaceAll('%h', c.hash)
            .replaceAll('%H', full(c.hash))
            .replaceAll('%P', c.parents.map(full).join(' '))
            .replaceAll('%s', c.subject)
            .replaceAll('%ct', String(now - c.ago))
            .replaceAll('%at', String(now - c.ago))
            .replaceAll('%an', 'me')
            .replaceAll('%x00', '\0'),
        )
        .join('\n')
    if (args.includes(' config ')) return fake.filters ? answer(fake.filters) : answer('', 1)
    if (args.includes(' status --porcelain=v1 ')) return answer(fake.changed ?? ' M src/app.ts\0?? notes.md\0R  new.ts\0old.ts\0')
    if (args.includes(' status ')) return answer(fake.status?.[repo] ?? statusOf('main', 1, 0, [MODIFIED]))
    if (args.includes(' --numstat ')) return answer(fake.numstat ?? '12\t3\tsrc/app.ts\0' + '1\t0\t\0old.ts\0new.ts\0')
    if (args.includes(' --since=')) return answer(log(COMMITS))
    if (args.includes(' @{upstream}..HEAD ')) return answer(log(COMMITS.slice(0, 1)))
    if (args.includes(' HEAD..@{upstream} ')) return answer('')
    if (args.includes(' --abbrev-ref --symbolic-full-name @{upstream}')) return answer('origin/main\n')
    if (args.includes(' rev-list --left-right --count ')) return answer('1\t0\n')
    if (args.includes(' rev-parse --git-dir --git-common-dir')) return answer('.git\n.git\n')
    if (args.includes(' log -1 ')) return answer(log(COMMITS.slice(0, 1)))
    if (args.includes(' log -10 ')) return answer(log(COMMITS))
    if (args.includes(' symbolic-ref ')) return answer('main\n')
    return answer('', 128)
  })
  return { ran, envs, clock }
}

export const PANE = {
  plugin: 'git-workspace',
  component: 'Pane',
  requestId: 'git-workspace',
  props: {
    title: 'Git Workspace',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** The row above the chat box, this many columns wide. */
export const band = (bodyColumns: number, hasSurvey = false) => ({
  plugin: 'git-workspace',
  component: 'AbovePrompt',
  props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns, scroll: { offset: 0, bodyRows: 12 }, view: {} },
}) as const

export const START = { cwd: '/ws', surface: 'desktop', isInteractive: true } as const

/** The engine starts each test afresh, which can take seconds on a busy machine. */
export const SLOW = { timeoutMs: 40_000 } as const

type Node = { type: string; props: Record<string, unknown>; children?: unknown[] }

/** Every element of a drawn tree, outermost first. */
export const nodesOf = (tree: unknown): Node[] => {
  if (Array.isArray(tree)) return tree.flatMap(nodesOf)
  if (tree === null || typeof tree !== 'object') return []
  const node = tree as Node
  return [node, ...nodesOf(node.children ?? [])]
}
