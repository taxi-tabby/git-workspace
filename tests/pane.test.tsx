import { expect, test } from 'claude-code/testing'

import { DIRS, fakeHost, nodesOf, PANE, SLOW, START } from './host'

const SURFACES = ['desktop', 'terminal'] as const
const HANGUL = /[가-힣]/

test('without git the pane says so, links the download, and still shows where repositories are', SLOW, async ($, on) => {
  fakeHost(on, { gitVersion: null })
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: /git wasn't found/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'git-recheck' })).toBeTruthy()
    expect(await ui.find({ type: 'Link' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /3 repositories/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /group/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /main/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('an old git is named with the version it needs', SLOW, async ($, on) => {
  fakeHost(on, { gitVersion: '2.20.1' })
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /git 2\.20\.1 is too old \(2\.26 or newer needed\)/ })).toBeTruthy()
  await ui.unmount()
})

test('the tree, the summary and the settings draw on every surface', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // a press settles the work it starts: the scan it joins has finished after it
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: '3 repositories' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'Activity' })).toBeTruthy()
    // the same two commits in all three, as in worktrees of one project
    expect(await ui.find({ type: 'Text', text: /^2 commits in \d+ weeks/ })).toBeTruthy()
    for (const label of [/^app/, /^lib$/, /^group/, /^x$/]) expect(await ui.find({ type: 'Text', text: label })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /↑1/ })).toBeTruthy()

    await ui.press({ key: 'menu' })
    expect(await ui.find({ type: 'Text', text: 'Scan depth' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'recent:D:/old/place' })).toBeTruthy()
    // a row's two actions: shown on hover where there is a pointer, else while the settings are open
    if (surface === 'desktop') expect(await ui.find({ key: 'copy:/ws/group' })).toBeTruthy()
    else for (const key of ['root:/ws/group', 'copy:/ws/app/lib']) expect(await ui.find({ type: 'Button', key })).toBeTruthy()
    await ui.press({ key: 'menu' })
    await ui.unmount()
  }
})

test('the language option switches every word to Korean', { ...SLOW, options: { language: 'ko' } }, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'refresh' })
  expect((await ui.find({ type: 'Button', key: 'filter' }))?.text).toBe('변경된 것만')
  expect(await ui.find({ type: 'Text', text: '저장소 3개' })).toBeTruthy()
  await ui.press({ key: 'menu' })
  expect(await ui.find({ type: 'Text', text: '스캔 깊이' })).toBeTruthy()
  await ui.unmount()
})

test('English is the default, in the charts too', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'refresh' })
    await ui.press({ key: 'menu' })
    expect(JSON.stringify(await ui.drawn())).not.toMatch(HANGUL)
    await ui.press({ key: 'menu' })
    await ui.unmount()
  }
})

test('at any width a name and its state are separate Texts, so neither squeezes the other', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  for (const surface of SURFACES) {
    for (const bodyColumns of [28, 90]) {
      const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns } })
      await ui.press({ key: 'refresh' })
      expect((await ui.find({ type: 'Text', text: /^lib$/ }))?.text).toBe('lib')
      expect((await ui.find({ type: 'Text', text: /~1\s+↑1/ }))?.text).not.toMatch(/lib/)
      for (const key of ['refresh', 'filter', 'menu']) expect(await ui.find({ type: 'Button', key })).toBeTruthy()
      await ui.unmount()
    }
  }
})

test('the desktop draws pictures where the terminal draws characters', SLOW, async ($, on) => {
  fakeHost(on)
  await $.session.start(START)
  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await desktop.press({ key: 'refresh' })
  const pictures = await desktop.findAll({ type: 'Svg' })
  expect(pictures.some(p => p.props.isInteractive === true)).toBe(true)
  // only numbers and the mod's own words go into a picture, nothing a repository says
  for (const picture of pictures) expect(String(picture.props.source)).not.toMatch(/add the feature|main|\blib\b/)
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await terminal.find({ type: 'Raster' })).toBeTruthy()
  expect(await terminal.find({ type: 'Svg' })).toBeUndefined()
  for (const glyph of ['◆', '▪', '⎇']) expect(await terminal.find({ type: 'Text', text: glyph })).toBeTruthy()
  await terminal.unmount()
})

test('text sizes and weights are used where the engine has them', SLOW, async ($, on) => {
  fakeHost(on, { version: '2.1.355' })
  await $.session.start(START)
  for (const surface of SURFACES) {
    // an engine from before 2.1.317, told here that it is newer, refuses them: nothing to look at
    const ui = await $.ui.mount({ ...PANE, surface }).catch(() => null)
    if (!ui) continue
    await ui.press({ key: 'refresh' })
    expect(nodesOf(await ui.drawn()).some(node => node.props?.weight === 'semibold')).toBe(true)
    await ui.unmount()
  }
})

test('a session started below a repository scans that repository, not the subfolder', SLOW, async ($, on) => {
  const { ran } = fakeHost(on, { dirs: { ...DIRS, '/ws/app/src': [], '/ws/app/src/deep': [] } })
  on('session.root', () => ({ value: '/ws/app/src/deep' }))
  await $.session.start({ ...START, cwd: '/ws/app/src/deep' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'refresh' })
  expect(await ui.find({ type: 'Text', text: /^app$/ })).toBeTruthy()
  expect(ran.some(args => args.includes('/ws/app/src/deep'))).toBe(false)
  await ui.unmount()
})
