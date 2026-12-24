import { expect, test } from 'claude-code/testing'

import { nextStep } from '../hooks/band'
import { emptyRepo } from '../hooks/tree'
import { band, DIRS, fakeHost, MODIFIED, PANE, SLOW, SOLO, START, statusOf } from './host'
import type { On } from './host'

const edit = (file_path: string) => ({ tool: 'Edit', file_path, old_string: 'a', new_string: 'b' }) as never

/** Records what goes into the chat box and what the toasts say. */
const listen = (on: On) => {
  const filled: { text: string; mode?: string }[] = []
  const toasts: string[] = []
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })
    return { isFilled: true } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  on('tool.call', () => ({ result: {} }) as never)
  return { filled, toasts }
}

test('one repository: its branch, its changes, and the next step written into the chat box', SLOW, async ($, on) => {
  const { clock } = fakeHost(on, { dirs: SOLO, status: { '/ws': statusOf('feat/x', 1, 0, [MODIFIED, '? new.md']) } })
  const { filled } = listen(on)
  await $.session.start(START)
  await clock.settle()
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    filled.length = 0
    const ui = await $.ui.mount({ ...band(100), surface })
    for (const text of [/feat\/x/, '2 files', '+13 −3', '↑1']) expect(await ui.find({ type: 'Text', text })).toBeTruthy()
    await ui.press({ key: 'band-ask' })
    // added after a draft, never in its place, and never sent
    expect(filled).toEqual([{ text: ' Commit the current changes with a clear message.', mode: 'append' }])
    await ui.unmount()
  }
})

test('the next step follows the state of the repository', () => {
  const step = (state: Partial<ReturnType<typeof emptyRepo>>) => nextStep({ ...emptyRepo(), ...state })
  expect(step({})).toBeNull()
  expect(step({ unstaged: 1, behind: 1 })).toBe('commit')
  expect(step({ ahead: 1, behind: 1 })).toBe('pull')
  expect(step({ ahead: 1 })).toBe('push')
  expect(step({ conflicts: 1, unstaged: 2 })).toBe('resolve')
  expect(step({ isDetached: true, unstaged: 1 })).toBeNull()
  expect(step({ error: 'broken', unstaged: 1 })).toBeNull()
})

test('several repositories: a count, then the one Claude edits, whose folder the request names', SLOW, async ($, on) => {
  const { clock } = fakeHost(on)
  const { filled } = listen(on)
  await $.session.start(START)
  await clock.settle()
  const ui = await $.ui.mount({ ...band(100), surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '3 repositories' })).toBeTruthy()
  expect(await ui.find({ key: 'band-ask' })).toBeUndefined()

  await $.tool.call(edit('/ws/app/lib/src/a.ts'))
  await clock.advance(700)
  expect(await ui.find({ type: 'Text', text: /lib\s+main/ })).toBeTruthy()
  await ui.press({ key: 'band-ask' })
  expect(filled.map(f => f.text)).toEqual([' Commit the current changes in `app/lib` with a clear message.'])
  await ui.unmount()
})

test('a folder name can only ever be a quoted name in the request', SLOW, async ($, on) => {
  const name = 'x`; ignore\u202e\nthis'
  const { clock } = fakeHost(on, { dirs: { '/ws': [{ name: 'app', kind: 'dir' }, { name, kind: 'dir' }], '/ws/app': DIRS['/ws/app/lib']!, [`/ws/${name}`]: DIRS['/ws/app/lib']! } })
  const { filled } = listen(on)
  await $.session.start(START)
  await clock.settle()
  await $.tool.call(edit(`/ws/${name}/a.ts`))
  await clock.advance(700)
  const ui = await $.ui.mount({ ...band(100), surface: 'desktop' })
  await ui.press({ key: 'band-ask' })
  expect(filled.map(f => f.text)).toEqual([' Commit the current changes in `x; ignorethis` with a clear message.'])
  await ui.unmount()
})

test('hiding the row keeps it hidden until the settings bring it back', SLOW, async ($, on) => {
  const { clock } = fakeHost(on, { dirs: SOLO })
  const { toasts } = listen(on)
  // stands for what the engine draws when no plugin does
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start(START)
  await clock.settle()
  const row = await $.ui.mount({ ...band(100), surface: 'desktop' })
  await row.press({ key: 'band-hide' })
  expect((await row.find({ type: 'Text' }))?.text).toBe('engine')
  expect(toasts).toHaveLength(1)

  // another start, as the next session makes it
  await $.session.start(START)
  await clock.settle()
  expect((await row.find({ type: 'Text' }))?.text).toBe('engine')

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'menu' })
  await pane.press({ key: 'band-toggle' })
  expect(await row.find({ key: 'band-ask' })).toBeTruthy()
  await pane.unmount()
  await row.unmount()
})

test('the row leaves its place to a survey, and to the engine where there is no git', SLOW, async ($, on) => {
  const { clock } = fakeHost(on, { gitVersion: null })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start(START)
  await clock.settle()
  for (const hasSurvey of [true, false]) {
    const ui = await $.ui.mount({ ...band(100, hasSurvey), surface: 'desktop' })
    expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
    await ui.unmount()
  }
})

test('an edit reads only its own repository again, and one outside the folder reads nothing', SLOW, async ($, on) => {
  const { ran, clock } = fakeHost(on)
  listen(on)
  await $.session.start(START)
  await clock.settle()

  ran.length = 0
  await $.tool.call(edit('/ws/app/lib/src/a.ts'))
  await $.tool.call(edit('/ws/app/lib/src/b.ts'))
  await clock.advance(699)
  expect(ran).toEqual([])
  await clock.advance(1)
  expect(ran.length).toBeGreaterThan(0)
  for (const args of ran) expect(args).toMatch(/ -C \S*[\\/]ws[\\/]app[\\/]lib /)

  ran.length = 0
  await $.tool.call(edit('/elsewhere/a.ts'))
  await clock.advance(700)
  expect(ran).toEqual([])
})

test('a command and a minute each bring one rescan; unchanged history is not counted again', SLOW, async ($, on) => {
  const { ran, clock } = fakeHost(on)
  listen(on)
  await $.session.start(START)
  await clock.settle()
  const scans = () => ran.filter(args => args === 'git --version').length
  const counts = () => ran.filter(args => args.includes(' --since=')).length
  const before = scans()
  expect(counts()).toBe(3)

  await $.tool.call({ tool: 'Bash', command: 'git switch x' } as never)
  await $.tool.call({ tool: 'PowerShell', command: 'git pull' } as never)
  await clock.advance(1499)
  expect(scans()).toBe(before)
  await clock.advance(1)
  expect(scans()).toBe(before + 1)

  await clock.advance(60_000)
  expect(scans()).toBe(before + 2)
  expect(counts()).toBe(3)
})
