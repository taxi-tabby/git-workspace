// Scanned repositories are untrusted: none may make the pane start a program, reach another
// machine, or have git run where it could.
import { expect, test } from 'claude-code/testing'

import { band, DIRS, fakeHost, PANE, SLOW, START } from './host'

const SAFE =
  'git -c core.fsmonitor=false -c core.hooksPath= -c core.pager=cat -c diff.external= -c log.showSignature=false ' +
  '-c gpg.program=false -c gpg.ssh.program=false -c gpg.x509.program=false -c protocol.allow=never -c core.sshCommand= ' +
  '-c credential.helper= -c core.askPass= --no-pager --no-optional-locks '
const LFS_OFF = '-c filter.lfs.process= -c filter.lfs.clean= -c filter.lfs.smudge= -c filter.lfs.required=false'

/** The two commands that read working files, where a filter driver could start a program. */
const readsFiles = (args: string) => args.includes(' status ') || args.includes(' diff ')

test('git runs with every safety option and only to read', SLOW, async ($, on) => {
  const { ran, envs } = fakeHost(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'open:/ws/app/lib' })
  // the only switch that a repository's own protocol.<name>.allow can't turn back on
  ran.forEach((args, i) => args === 'git --version' || expect(envs[i]).toMatchObject({ GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1' }))
  const used = new Set<string>()
  for (const args of ran) {
    if (args === 'git --version') continue
    expect(args.startsWith(SAFE)).toBe(true)
    used.add(/ -C \S+ (\S+)/.exec(args)![1]!)
    if (args.includes(' diff ')) for (const option of ['--no-ext-diff', '--no-textconv', '--ignore-submodules=all']) expect(args).toContain(option)
    if (args.includes(' log ')) expect(args).toContain('--no-show-signature')
  }
  expect([...used].sort()).toEqual(['config', 'diff', 'log', 'rev-list', 'rev-parse', 'status'])
  await ui.unmount()
})

test('working files are read with every filter driver switched off, trusted global ones included', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, { filters: 'global\tfilter.lfs.process\nsystem\tfilter.lfs.clean\n' })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'open:/ws/app/lib' })
  const reads = ran.filter(readsFiles)
  expect(reads.some(args => args.includes(' diff '))).toBe(true)
  for (const args of reads) expect(args).toContain(LFS_OFF)
  await ui.unmount()
})

test('a crafted local filter key keeps git from reading files; it never reaches a -c option', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, { filters: 'global\tfilter.lfs.process\nlocal\tfilter.lfs.process=calc .required\n' })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'open:/ws/app/lib' })
  expect(ran.some(readsFiles)).toBe(false)
  expect(ran.some(args => args.includes('calc'))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /filter driver/ })).toBeTruthy()
  // unknown is not clean
  expect(await ui.find({ type: 'Text', text: /clean/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '3 not read' })).toBeTruthy()
  const row = await $.ui.mount({ ...band(100), surface: 'desktop' })
  expect(await row.find({ type: 'Text', text: '3 not read' })).toBeTruthy()
  expect(await row.find({ type: 'Text', text: 'No changes' })).toBeUndefined()
  await row.unmount()
  await ui.unmount()
})

test('a repository whose git folder is on a network share is listed but never run', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, {
    dirs: {
      '/ws': [{ name: 'app', kind: 'dir' }, { name: 'shared', kind: 'dir' }],
      '/ws/app': [{ name: '.git', kind: 'dir' }],
      '/ws/shared': [{ name: '.git', kind: 'file' }],
    },
    files: { '/ws/shared/.git': 'gitdir: //fileserver/repos/shared.git\n' },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /network path/ })).toBeTruthy()
  // nothing to open, and git never ran in it
  expect(await ui.find({ type: 'Button', key: 'open:/ws/shared' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'open:/ws/app' })).toBeTruthy()
  expect(ran.some(args => args.includes('/ws/shared'))).toBe(false)
  await ui.unmount()
})

test('a repository whose config or alternates reach a network share is never run', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, {
    dirs: {
      '/ws': [{ name: 'app', kind: 'dir' }, { name: 'incl', kind: 'dir' }, { name: 'alt', kind: 'dir' }],
      '/ws/app': [{ name: '.git', kind: 'dir' }],
      '/ws/incl': [{ name: '.git', kind: 'dir' }],
      '/ws/alt': [{ name: '.git', kind: 'dir' }],
    },
    files: {
      // an include two files deep whose value is a share
      '/ws/incl/.git/config': '[core]\n\tbare = false\n[include]\n\tpath = extra.cfg\n',
      '/ws/incl/.git/extra.cfg': '[core]\n\texcludesFile = "\\\\\\\\evil\\\\share\\\\x"\n',
      // a relative alternate whose own alternates point at a share
      '/ws/alt/.git/objects/info/alternates': '../../../app/.git/objects\n',
      '/ws/app/.git/objects/info/alternates': '//evil/share/objects\n',
    },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  // app's own alternates reach the share too, so it is skipped as well
  for (const name of ['incl', 'alt', 'app']) expect(ran.some(args => args.includes(`/ws/${name}`))).toBe(false)
  expect(await ui.find({ type: 'Button', key: 'open:/ws/incl' })).toBeUndefined()
  await ui.unmount()
})

test('a repository that an edit points at a network share is not run again', SLOW, async ($, on) => {
  const files: Record<string, string> = { '/ws/app/lib/.git/config': '[core]\n\tbare = false\n' }
  const { ran, clock } = fakeHost(on, { files })
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start(START)
  await clock.settle()
  expect(ran.some(args => args.includes('/ws/app/lib'))).toBe(true)

  ran.length = 0
  files['/ws/app/lib/.git/config'] = '[core]\n\tworktree = //evil/share/x\n'
  await $.tool.call({ tool: 'Edit', file_path: '/ws/app/lib/.git/config', old_string: 'a', new_string: 'b' } as never)
  await clock.advance(700)
  expect(ran.some(args => args.includes('/ws/app/lib'))).toBe(false)
  // the rest was scanned again
  expect(ran.some(args => args.includes('/ws/app '))).toBe(true)
})

test('a folder chosen during a scan is checked before git runs in it, and shows nothing of the other', SLOW, async ($, on) => {
  let isHeld = false
  let release = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const { ran, clock } = fakeHost(on, {
    dirs: { '/ws': [{ name: '.git', kind: 'dir' }], '/old/place': [{ name: '.git', kind: 'file' }] },
    files: { '/old/place/.git': 'gitdir: //evil/share/x.git\n' },
    // written without a drive letter: with one it is no absolute path on Linux
    store: { recentRoots: ['/old/place'] },
    before: args => (isHeld && args.includes(' status ') ? gate : undefined),
  })
  await $.session.start(START)
  await clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'menu' })
  ran.length = 0
  isHeld = true
  const scanning = ui.press({ key: 'refresh' })
  while (!ran.some(args => args.includes(' status '))) await Promise.resolve(await ui.drawn())
  const choosing = ui.press({ key: 'recent:/old/place' })
  while (!(await ui.find({ type: 'Text', text: /^place$/ }))) await Promise.resolve()
  release()
  await Promise.all([scanning, choosing])
  expect(ran.some(args => args.includes('place'))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /network path/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'add the feature' })).toBeUndefined()
  await ui.unmount()
})

test('an oversized config, a link inside .git, or an odd include path fails closed', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, {
    dirs: {
      '/ws': [{ name: 'big', kind: 'dir' }, { name: 'linked', kind: 'dir' }, { name: 'odd', kind: 'dir' }, { name: 'ok', kind: 'dir' }],
      '/ws/big': [{ name: '.git', kind: 'dir' }],
      '/ws/big/.git': [{ name: 'config', kind: 'file' }],
      '/ws/linked': [{ name: '.git', kind: 'dir' }],
      '/ws/linked/.git': [{ name: 'HEAD', kind: 'other' }],
      '/ws/odd': [{ name: '.git', kind: 'dir' }],
      '/ws/odd/.git': [{ name: 'config', kind: 'file' }],
      '/ws/ok': [{ name: '.git', kind: 'dir' }],
    },
    files: {
      // git reads the whole file; the pane refuses past 1 MB, so the repository is skipped
      '/ws/big/.git/config': '#'.repeat(1_100_000) + '\n[include]\n\tpath = //evil/x\n',
      '/ws/odd/.git/config': '[include]\n\tpath = "a"\\\\evil\n',
    },
  })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  for (const name of ['big', 'linked', 'odd']) expect(ran.some(args => args.includes(`/ws/${name}`))).toBe(false)
  expect(ran.some(args => args.includes('/ws/ok'))).toBe(true)
  await ui.unmount()
})

test('files Claude reads or edits are looked at by path only', SLOW, async ($, on) => {
  const { ran, clock } = fakeHost(on, { dirs: DIRS })
  on('tool.call', () => ({ result: {} }) as never)
  await $.session.start(START)
  await clock.settle()
  await $.tool.call({ tool: 'Write', file_path: '/ws/app/lib/secret-name.ts', content: 'secret-content' } as never)
  await clock.advance(700)
  expect(ran.some(args => /secret/.test(args))).toBe(false)
})
