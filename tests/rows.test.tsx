import { expect, test } from 'claude-code/testing'

import { fakeHost, MODIFIED, PANE, SLOW, SOLO, START, statusOf } from './host'
import type { Entry } from './host'

const SURFACES = ['desktop', 'terminal'] as const

test('opening a row shows its state, activity, changes with line counts, and commits', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: /to push/ })).toBeUndefined()

    await ui.press({ key: 'open:/ws/app/lib' })
    for (const text of ['↑ 1 to push', 'Changes', '3 files', '+13 −3', 'Commits', 'add the feature', 'init']) {
      expect(await ui.find({ type: 'Text', text })).toBeTruthy()
    }
    expect(await ui.find({ type: 'Text', text: /app\.ts/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: '+12' })).toBeTruthy()
    // a rename's old path is not a file of its own
    expect(await ui.find({ type: 'Text', text: /old\.ts/ })).toBeUndefined()
    // the summary's heatmap and the row's own: two of one key would refuse the whole pane
    if (surface === 'terminal') expect(await ui.findAll({ type: 'Raster' })).toHaveLength(2)

    await ui.press({ key: 'open:/ws/app/lib' })
    expect(await ui.find({ type: 'Text', text: 'Commits' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a session in a single repository opens on its details', SLOW, async ($, on) => {
  fakeHost(on, { dirs: SOLO })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    for (const text of ['Activity', 'Changes', 'Commits']) expect(await ui.find({ type: 'Text', text })).toBeTruthy()
    // nothing to filter or to open
    expect(await ui.find({ key: 'filter' })).toBeUndefined()
    expect(await ui.find({ key: 'open:(root)' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a minimized pane is a glance: a line and the wordless heatmap', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await dock.press({ key: 'refresh' })
  await dock.unmount()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, bodyColumns: 34, placement: 'widget' } } as never)
  expect(await ui.find({ type: 'Text', text: /3 repositories · 3 changed/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  expect(String((await ui.find({ type: 'Svg' }))?.props.source)).not.toMatch(/<text/)
  await ui.unmount()
})

test('the copy control on a commit copies its full hash', SLOW, async ($, on) => {
  fakeHost(on)
  const copied: string[] = []
  on('ui.copy', (_, e) => {
    copied.push(e.text)
    return { value: { isCopied: true } }
  })
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'open:/ws/app/lib' })
  // a picture in a Button, or a link where the engine draws no picture in one
  const press = async (key: string) => {
    const control = await ui.find({ key })
    await ui.press(control?.type === 'Markdown' ? { key, link: { href: 'file:///ws#copy' } } : { key })
  }
  await press('copy-hash:recent:def5678')
  await press('copy-file:file:0')
  expect(copied).toEqual(['def5678'.padEnd(40, '0'), 'src/app.ts'])
  await ui.unmount()
})

test('"Changed only" hides clean repositories and says how many', SLOW, async ($, on) => {
  fakeHost(on, { status: { '/ws/group/x': statusOf('main', 0, 0) } })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /^x$/ })).toBeTruthy()
  await ui.press({ key: 'filter' })
  expect(await ui.find({ type: 'Text', text: /^x$/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: '1 clean repository hidden' })).toBeTruthy()
  await ui.press({ key: 'filter' })
  await ui.unmount()
})

test('a folder of very many repositories is cut, not refused', SLOW, async ($, on) => {
  const names = Array.from({ length: 160 }, (_, i) => `r${String(i).padStart(3, '0')}`)
  const dirs: Record<string, Entry[]> = { '/ws': names.map(name => ({ name, kind: 'dir' })) }
  for (const name of names) dirs[`/ws/${name}`] = [{ name: '.git', kind: 'dir' }]
  fakeHost(on, { dirs, status: { '/ws/r000': statusOf('main', 0, 0, [MODIFIED]) } })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: '160 repositories' })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^10 more not shown/ })).toBeTruthy()
  expect(await ui.find({ key: 'open:/ws/r149' })).toBeTruthy()
  expect(await ui.find({ key: 'open:/ws/r150' })).toBeUndefined()
  await ui.unmount()
})
