// The pane's drawing, from plain data. No `$` here: all it can do is what `act` offers.
import type { RenderChildren } from 'claude-code'

import type { Activity, ChangedFile, CommitLine, RepoDetail, RepoInfo, ScanInfo, TreeNode } from '../types'
import { asOne, dayNumber, daysShown, recentDays, total, weeklyTotals } from './activity'
import { AMBER, BLUE, diffBlocks, dot, GRAY, heatmap, heatmapCells, meter, rail, railText, sparkline, sparkText, terminalWeeksFor, weeksFor } from './charts'
import { lanesUsed, layoutGraph } from './graph'
import type { Strings } from './i18n'
import type { IconName } from './icons'
import { actionHref, baseName, clean, elapsed, isDirty, isUnread, MIN_GIT, needsAttention, parentOf, pathKey, shownPath, shownUpstream, subtreeCounts, visibleRows } from './tree'
import { FOLD_W, ICON_W, kit } from './ui'
import type { Els, Kit, Place } from './ui'

type Surface = Parameters<Parameters<Kit['iconButton']>[3]>[0]['surface']

export type PaneModel = {
  T: Strings
  place: Place
  /** where the pane sits; 'widget' is the small form of a minimized one */
  seat: string
  now: number
  info: ScanInfo
  rows: readonly TreeNode[]
  /** commits per day, by repository path */
  activity: Readonly<Record<string, Activity>>
  /** the repository row whose details are open; '' = none */
  opened: string
  detail: RepoDetail | null
  folded: ReadonlySet<string>
  isOnlyChanged: boolean
  isMenuOpen: boolean
  isBandOn: boolean
  /** a refresh someone asked for is running */
  isBusy: boolean
  depth: number
  recentRoots: readonly string[]
}

export type PaneActs = {
  refresh: () => unknown
  toggleOnlyChanged: () => unknown
  toggleMenu: () => unknown
  toggleBand: () => unknown
  toggleRepo: (path: string) => unknown
  toggleFold: (path: string) => unknown
  /** folds these rows, or unfolds everything when any row is folded */
  toggleAll: (paths: readonly string[]) => unknown
  changeDepth: (delta: number) => unknown
  /** '' = the session's own folder */
  setRoot: (path: string) => unknown
  copy: (text: string, surface: Surface) => unknown
}

/** Below this many columns a row's right-hand columns move under its name. */
const NARROW = 48
const MAX_FILES = 12
/** Rows drawn at once: an engine refuses a tree of more than 20,000 parts, about 300 rows. */
const MAX_ROWS = 150
/** The right-hand columns: an age, and a row's whole block (what changed; bars and age). */
const AGE_W = 6
const STATE_W = 20

/** What the signs in a row mean, each in its color. */
const SIGNS = [
  ['+', 'success'], ['~', 'warning'], ['?', 'subtle'], ['!', 'error'], ['↑', 'suggestion'], ['↓', 'suggestion'], ['✓', 'subtle'], ['⚠', 'warning'],
] as const

const pad2 = (n: number) => String(n).padStart(2, '0')
const clock = (ms: number) => (ms ? `${pad2(new Date(ms).getHours())}:${pad2(new Date(ms).getMinutes())}` : '')

/** A changed file's state as one letter: git's own, `?` for a new file, `!` for a conflict. */
const letterOf = (code: string): string =>
  code === '??' ? '?' : code.includes('U') || code === 'AA' || code === 'DD' ? '!' : code[0] !== ' ' ? code[0]! : code[1]!
const letterColor = (code: string) =>
  code === '??' ? 'subtle' : letterOf(code) === '!' ? 'error' : code[0] !== ' ' && code[1] === ' ' ? 'success' : 'warning'

export const paneView = (els: Els, m: PaneModel, act: PaneActs) => {
  const { T, info } = m
  const ui = kit(els, m.place)
  const { Box, Text, Button, Link, Svg, Raster, Input } = ui
  const { rt, sp, line, cell, gutter, caption, picture, icon, heading, card, pill, iconButton, onHover, hoverRow } = ui

  const width = m.place.width
  const isNarrow = width < NARROW
  // what a card leaves for its content: its padding and border take about four cells
  const inner = width - (ui.isTerminal ? 0 : 4)
  const today = dayNumber(m.now)
  const age = (seconds: number) => (seconds > 0 ? T.short(elapsed(seconds * 1000, m.now)) : '')

  const root = info.isRootRepo ? info.rootRepo : null
  const isSingle = root !== null && m.rows.length === 0
  const repos = [root, ...m.rows.map(row => row.repo)].filter((r): r is RepoInfo => r !== null)
  const repoCount = m.rows.filter(row => row.kind === 'repo').length + (info.isRootRepo ? 1 : 0)
  const changed = repos.filter(isDirty).length
  const unsynced = repos.filter(r => !isDirty(r) && (r.ahead > 0 || r.behind > 0)).length
  const unread = repos.filter(r => isUnread(r) && !isDirty(r) && r.ahead + r.behind === 0).length
  const quiet = Math.max(0, repos.length - changed - unsynced - unread)

  // ---------------------------------------------------------------- charts

  /** The commit graph of one or more repositories: a square per day, as wide as its slot. */
  const activityChart = (key: string, list: readonly Activity[], cells: number, hasWords = true) => {
    const weeks = Raster ? Math.min(terminalWeeksFor(cells), 40) : weeksFor(cells, hasWords)
    const days = recentDays(list, today, daysShown(today, weeks))
    const count = total(days)
    const alt = `${T.sectionActivity}: ${T.activityTotal(count, weeks, list.some(a => a.isCapped))}`
    if (count === 0) return { weeks, count, chart: null }
    if (Raster) {
      const grid = heatmapCells(days)
      return { weeks, count, chart: <Raster key={`heatmap:${key}`} columns={grid.columns} rows={grid.rows} cells={grid.cells} /> }
    }
    if (!Svg) return { weeks, count, chart: null }
    const drawn = heatmap({ counts: days, today, words: T.chart, hasWords, hasHover: ui.isDesktop })
    // no width: the drawing fills its slot up to its own size, and its height follows
    return { weeks, count, chart: ui.isDesktop ? <Svg source={drawn.source} alt={alt} isInteractive /> : <Svg source={drawn.source} alt={alt} /> }
  }

  const activitySection = (key: string, list: readonly Activity[], cells: number) => {
    if (list.length === 0) return null
    const { weeks, count, chart } = activityChart(key, list, cells)
    return (
      <Box key="activity" flexDirection="column" gap={sp('sm', 0)}>
        {heading(T.sectionActivity, caption(count === 0 ? T.noActivity(weeks) : T.activityTotal(count, weeks, list.some(a => a.isCapped))))}
        {chart}
      </Box>
    )
  }

  const plusMinus = (added: number, removed: number) => (
    <Text {...rt({ size: 'caption', tabular: true })}>
      <Text color="success">+{added}</Text> <Text color="error">−{removed}</Text>
    </Text>
  )

  // ---------------------------------------------------------------- one repository's details

  /** Branch, where it stands against its upstream, and when that was last known. */
  const stateSection = (r: RepoInfo, d: RepoDetail | null, controls: RenderChildren) => {
    if (r.error) return <Box key="state">{line(r.error, { color: 'error', wrap: 'wrap', ...rt({ size: 'footnote' }) })}</Box>
    const isRead = d !== null && d.hasLoaded
    const ahead = isRead ? d.ahead : r.ahead
    const behind = isRead ? d.behind : r.behind
    const upstream = (isRead && d.upstream) || r.upstream
    const hasCommits = r.lastCommitAt > 0
    const pills = [
      r.conflicts > 0 ? pill('conflicts', T.conflicts(r.conflicts), 'bad') : null,
      r.isDetached ? pill('detached', T.detached, 'warn') : null,
      !hasCommits ? pill('empty', T.noCommits, 'quiet') : null,
      hasCommits && !r.isDetached && !upstream ? pill('local', T.notPublished, 'quiet') : null,
      behind > 0 ? pill('behind', `↓ ${T.toPull(behind)}`, 'sync') : null,
      ahead > 0 ? pill('ahead', `↑ ${T.toPush(ahead)}`, 'sync') : null,
      upstream && ahead + behind === 0 ? pill('even', `✓ ${T.upToDate}`, 'quiet') : null,
    ].filter(Boolean)
    const notes = [
      r.warning || (isDirty(r) ? '' : T.noChanges),
      ahead > 0 && behind > 0 ? T.hintDiverged : r.isDetached ? T.hintDetached : hasCommits && !upstream ? T.hintNotPublished : '',
      shownUpstream(upstream, r.branch),
      isRead && upstream ? (d.fetchedAt > 0 ? T.fetched(T.ago(elapsed(d.fetchedAt, m.now))) : T.neverFetched) : '',
      isRead && d.stashes > 0 ? T.stashes(d.stashes) : '',
    ].filter(Boolean)
    const state = (
      <Box flexShrink={0} flexDirection="row" gap={sp('xs', 1)} marginLeft={isNarrow ? 0 : 1}>
        {pills}
      </Box>
    )
    return (
      <Box key="state" flexDirection="column" gap={sp('xs', 0)}>
        <Box flexDirection="row" alignItems="center">
          {icon('branch', T.branch, 'suggestion')}
          {line(r.branch, rt({ weight: 'medium' }))}
          {isNarrow ? null : state}
        </Box>
        {isNarrow ? (
          <Box flexDirection="row" alignItems="center">
            {gutter(ui.isTerminal ? 2 : ICON_W)}
            {state}
            <Box flexGrow={1} />
            {controls}
          </Box>
        ) : null}
        <Box flexDirection="row">
          {gutter(ui.isTerminal ? 2 : ICON_W)}
          {line(notes.join(' · '), { ...rt({ size: 'caption' }), ...(r.warning ? { color: 'warning' } : { dimColor: true }) })}
        </Box>
      </Box>
    )
  }

  const fileRow = (f: ChangedFile, i: number) => {
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
    const name = f.path.slice(dir ? dir.length + 1 : 0)
    return (
      <Box key={`file:${i}`} flexDirection="row" alignItems="center" {...hoverRow}>
        <Box width={ui.isTerminal ? 2 : ICON_W} flexShrink={0}>
          <Text {...rt({ size: 'caption', mono: true })} color={letterColor(f.code)}>
            {letterOf(f.code)}
          </Text>
        </Box>
        {line(
          [
            name,
            dir ? (
              <Text key="dir" dimColor {...rt({ size: 'caption' })}>
                {'  '}
                {dir}
              </Text>
            ) : null,
          ],
          rt({ size: 'footnote' }),
        )}
        {onHover(`file:${i}`, [{ id: 'copy-file', label: T.copyFile(f.path), icon: 'copy', href: actionHref(info.root || '/', 'copy'), onPress: p => act.copy(f.raw, p.surface) }])}
        {f.added === null || f.removed === null
          ? cell(12, caption(f.code === '??' ? T.newFile : ''))
          : [
              cell(6, <Text {...rt({ size: 'caption', tabular: true })} color="success">+{f.added}</Text>),
              cell(6, <Text {...rt({ size: 'caption', tabular: true })} color="error">−{f.removed}</Text>),
            ]}
      </Box>
    )
  }

  const changesSection = (d: RepoDetail) =>
    d.filesTotal === 0 ? null : (
      <Box key="changes" flexDirection="column" gap={sp('sm', 0)}>
        {heading(T.sectionChanges, [
          caption(T.files(d.filesTotal), { key: 'files' }),
          d.added + d.removed > 0 ? plusMinus(d.added, d.removed) : null,
          d.added + d.removed > 0 ? picture(diffBlocks(d.added, d.removed), '') : null,
        ])}
        <Box flexDirection="column">
          {d.files.slice(0, MAX_FILES).map(fileRow)}
          {d.filesTotal > Math.min(d.files.length, MAX_FILES) ? (
            <Box flexDirection="row">
              {gutter(ui.isTerminal ? 2 : ICON_W)}
              {caption(T.moreFiles(d.filesTotal - Math.min(d.files.length, MAX_FILES)))}
            </Box>
          ) : null}
        </Box>
      </Box>
    )

  const commitRow = (c: CommitLine, list: string, mark: RenderChildren) => (
    <Box key={`${list}:${c.hash}`} flexDirection="row" alignItems="center" {...hoverRow}>
      {mark}
      {line(c.subject, rt({ size: 'footnote' }))}
      {onHover(`${list}:${c.hash}`, [{ id: 'copy-hash', label: T.copyHash(c.hash), icon: 'copy', href: actionHref(info.root || '/', 'copy'), onPress: p => act.copy(c.full || c.hash, p.surface) }])}
      {isNarrow ? null : cell(8, <Text {...rt({ size: 'caption', mono: true })} dimColor>{c.hash.slice(0, 8)}</Text>)}
      {cell(AGE_W, caption(age(c.at)))}
    </Box>
  )

  const incomingSection = (d: RepoDetail) =>
    d.incoming.length === 0 ? null : (
      <Box key="incoming" flexDirection="column" gap={sp('sm', 0)}>
        {heading(T.sectionIncoming, caption(T.commits(d.behind)))}
        <Box flexDirection="column">
          {d.incoming.slice(0, 5).map(c =>
            commitRow(
              c,
              'in',
              <Box width={ui.isTerminal ? 2 : ICON_W} flexShrink={0}>
                <Text color="suggestion" {...rt({ size: 'footnote' })}>↓</Text>
              </Box>,
            ),
          )}
          {d.behind > Math.min(5, d.incoming.length) ? (
            <Box flexDirection="row">
              {gutter(ui.isTerminal ? 2 : ICON_W)}
              {caption(T.moreFiles(d.behind - Math.min(5, d.incoming.length)))}
            </Box>
          ) : null}
        </Box>
      </Box>
    )

  /** The latest commits beside their graph; a ring is one the upstream doesn't have yet. */
  const commitsSection = (d: RepoDetail) => {
    if (d.recent.length === 0) return null
    const unpushed = new Set(d.outgoing.map(c => c.full))
    const layout = layoutGraph(d.recent)
    const lanes = lanesUsed(layout)
    return (
      <Box key="commits" flexDirection="column" gap={sp('sm', 0)}>
        {heading(
          T.sectionCommits,
          d.recent.some(c => unpushed.has(c.full))
            ? caption([<Text key="ring" color="suggestion">○</Text>, ` ${T.notPushedYet}`])
            : null,
        )}
        <Box flexDirection="column">
          {d.recent.map((c, i) => {
            const isUnpushed = unpushed.has(c.full)
            const drawn = Svg ? rail(layout[i]!, lanes, isUnpushed) : null
            return commitRow(
              c,
              'recent',
              <Box flexShrink={0} flexDirection="row" width={!drawn ? lanes + 1 : lanes <= 2 ? ICON_W : lanes * 1.4 + 0.5}>
                {drawn ? picture(drawn, isUnpushed ? T.notPushedYet : '') : <Text color="subtle" wrap="truncate-end">{railText(layout[i]!, lanes, isUnpushed)}</Text>}
              </Box>,
            )
          })}
        </Box>
      </Box>
    )
  }

  /** Everything known about one repository, as sections; a card each, or stacked in its row's card. */
  const sections = (path: string, r: RepoInfo, d: RepoDetail | null, cells: number, isInCards: boolean, controls: RenderChildren = null) => {
    const activity = m.activity[path]
    const list: [string, RenderChildren][] = [
      ['state', stateSection(r, d, controls)],
      ['activity', activity && !r.error ? activitySection(path, [activity], cells) : null],
      ...(d && d.hasLoaded
        ? ([
            ['changes', changesSection(d)],
            ['incoming', incomingSection(d)],
            ['commits', commitsSection(d)],
            ['error', d.error ? <Text key="error" color="error" {...rt({ size: 'caption' })}>{d.error}</Text> : null],
          ] as [string, RenderChildren][])
        : r.error
          ? []
          : ([['loading', caption(T.loading, { key: 'loading' })]] as [string, RenderChildren][])),
    ]
    return list.filter(([, section]) => section !== null).map(([key, section]) => (isInCards ? card(`card:${key}`, section) : section))
  }

  // ---------------------------------------------------------------- repository rows

  /** Changed files by kind, then commits to push and to pull. */
  const kindsOfChange = (r: RepoInfo) => {
    const kinds: [number, string, 'success' | 'warning' | 'error' | 'subtle' | 'suggestion'][] = [
      [r.conflicts, '!', 'error'],
      [r.staged, '+', 'success'],
      [r.unstaged, '~', 'warning'],
      [r.untracked, '?', 'subtle'],
      [r.ahead, '↑', 'suggestion'],
      [r.behind, '↓', 'suggestion'],
    ]
    return kinds.filter(([n]) => n > 0)
  }

  /** All of them on one line; a dim check when there is nothing. */
  const chips = (r: RepoInfo) => {
    const shown = kindsOfChange(r)
    return (
      <Text {...rt({ size: 'footnote', tabular: true })} wrap="truncate-end">
        {shown.map(([n, sign, color], i) => (
          <Text key={sign} color={color}>
            {i > 0 ? '  ' : ''}
            {sign}
            {n}
          </Text>
        ))}
        {r.warning ? <Text color="warning">{shown.length > 0 ? '  ' : ''}⚠</Text> : shown.length === 0 ? <Text color="subtle">✓</Text> : null}
      </Text>
    )
  }

  /** The checked-out branch, cut short before whatever follows it is. */
  const branchText = (r: RepoInfo) => [
    icon('branch', T.branch, 'suggestion', 2.4),
    <Box key="branch" flexShrink={1} minWidth={0}>
      <Text {...rt({ size: 'footnote' })} wrap="truncate-end" {...(r.isDetached ? { color: 'warning' } : {})}>
        {r.branch}
      </Text>
    </Box>,
  ]

  const rowControls = (path: string) => [
    { id: 'root', label: T.setRoot, icon: 'target' as IconName, href: actionHref(path, 'scan'), onPress: () => act.setRoot(path) },
    { id: 'copy', label: T.copy, icon: 'copy' as IconName, href: actionHref(path, 'copy'), onPress: (p: { surface: Surface }) => act.copy(path, p.surface) },
  ]

  // the same two actions as Buttons, where nothing can hover: shown while the settings are open
  const rowButtons = (path: string) =>
    ui.isDesktop || !m.isMenuOpen ? null : (
      <Box flexDirection="row" gap={1}>
        {gutter(4)}
        <Button key={`root:${path}`} label={T.setRoot} variant="secondary" onPress={() => act.setRoot(path)} />
        <Button key={`copy:${path}`} label={T.copy} variant="secondary" onPress={p => act.copy(path, p.surface)} />
      </Box>
    )

  /**
   * One repository in two lines: its name and what changed in it, then its branch and last
   * commit beside how busy it has been. Where the surface can press a whole block, the left
   * one opens the details; elsewhere the chevron does.
   */
  const repoRow = (node: { id: string; path: string; label: string; depth: number; kind: IconName; note: string; repo: RepoInfo | null }) => {
    const r = node.repo
    const canOpen = r !== null && !r.isNetworkGitdir
    const isOpen = canOpen && m.opened === node.path
    const room = inner - node.depth * 2
    const fold = ui.isTerminal ? 2 : FOLD_W
    const mark = ui.isTerminal ? 2 : ICON_W
    const controls = onHover(node.id, rowControls(node.path))
    // four kinds of change or more don't fit beside the controls, or in a narrow pane at all
    const stateW = (isNarrow ? 10 : STATE_W) + (r && kindsOfChange(r).length > 3 ? 6 : 0)
    const activity = m.activity[node.path]
    // a week is four pixels, or one column on the terminal
    const weeks = activity && !isNarrow ? weeklyTotals(recentDays([activity], today, (Svg ? 24 : 12) * 7)) : []
    const isPressable = ui.hasCards && canOpen

    const chevron = !canOpen ? (
      gutter(fold)
    ) : isPressable ? (
      icon(isOpen ? 'open' : 'closed', '', 'subtle', fold)
    ) : (
      <Box width={fold} flexShrink={0}>
        <Button key={`open:${node.id}`} label={isOpen ? '▾' : '▸'} plain dimColor={!isOpen} onPress={() => act.toggleRepo(node.path)} />
      </Box>
    )
    const problem = r ? r.error || r.warning : ''
    // an opened row keeps to its name: the details under it say the rest
    const about = !r || isOpen ? null : problem ? (
      line(problem, { ...rt({ size: 'caption' }), color: r.error ? 'error' : 'warning' })
    ) : (
      [
        branchText(r),
        gutter(1),
        // starts at no width and grows into what the branch leaves, so the branch is cut
        // only when this would get fewer than its smallest width
        isNarrow ? null : (
          <Box key="commit" width={0} flexGrow={1} flexShrink={1} minWidth={12}>
            <Text wrap="truncate-end" dimColor {...rt({ size: 'caption' })}>
              {r.lastCommit || T.noCommits}
            </Text>
          </Box>
        ),
      ]
    )
    const left = (
      <Box flexDirection="column" width={Math.max(8, room - stateW)} flexShrink={1} minWidth={0} gap={sp('xs', 0)}>
        <Box flexDirection="row" alignItems="center">
          {chevron}
          {icon(node.kind, '', 'subtle')}
          {line(
            [
              node.label,
              node.note ? (
                <Text key="note" dimColor {...rt({ size: 'caption', weight: 'regular' })}>
                  {'  '}
                  {node.note}
                </Text>
              ) : null,
            ],
            rt({ weight: 'medium' }),
          )}
        </Box>
        {about ? (
          <Box flexDirection="row" alignItems="center">
            {gutter(fold + mark)}
            {about}
          </Box>
        ) : null}
      </Box>
    )
    const right = r ? (
      <Box flexDirection="column" flexGrow={1} flexShrink={0} width={stateW} gap={sp('xs', 0)}>
        <Box flexDirection="row" alignItems="center" justifyContent="flex-end">
          {isNarrow ? null : [controls, ui.isDesktop ? gutter(1) : null]}
          {r.error ? null : <Box flexShrink={1} minWidth={0}>{chips(r)}</Box>}
        </Box>
        {isOpen ? null : (
          <Box flexDirection="row" alignItems="center" justifyContent="flex-end">
            {weeks.length === 0 ? null : Svg ? picture(sparkline(weeks), T.sparkAlt(total(weeks), weeks.length)) : <Text color="subtle" wrap="truncate-end">{sparkText(weeks)}</Text>}
            {cell(AGE_W, caption(age(r.lastCommitAt)))}
          </Box>
        )}
      </Box>
    ) : null

    return (
      <Box key={`row:${node.id}`} flexDirection="row">
        {gutter(node.depth * 2)}
        <Box key={`card:${node.id}`} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} {...ui.frame} {...(isOpen ? {} : hoverRow)}>
          <Box flexDirection="row" alignItems="center">
            {isPressable ? (
              <Button key={`open:${node.id}`} label={node.label} plain onPress={() => act.toggleRepo(node.path)}>
                {left}
              </Button>
            ) : (
              left
            )}
            {right}
          </Box>
          {rowButtons(node.path)}
          {isOpen && r ? (
            <Box flexDirection="column" gap={sp('md', 1)} marginTop={sp('md', 1)} marginBottom={sp('xs', 1)}>
              {sections(node.path, r, m.detail, room, false, isNarrow ? controls : null)}
            </Box>
          ) : null}
        </Box>
      </Box>
    )
  }

  const counts = subtreeCounts(m.rows)

  /** A plain folder that leads to repositories: a name over its group, folded by its chevron. */
  const folderRow = (node: TreeNode) => {
    const c = counts.get(node.path) ?? { repos: 0, changed: 0 }
    const isFolded = m.folded.has(node.path)
    const fold = ui.isTerminal ? 2 : FOLD_W
    const label = [
      node.label,
      <Text key="count" dimColor {...rt({ size: 'caption', weight: 'regular' })}>
        {'  '}
        {T.repos(c.repos)}
        {isFolded && c.changed > 0 ? <Text color="warning"> · {T.changed(c.changed)}</Text> : null}
      </Text>,
    ]
    const room = inner - node.depth * 2
    const face = (
      <Box flexDirection="row" alignItems="center" width={ui.hasCards ? Math.max(8, room - 8) : undefined}>
        {ui.hasCards ? (
          icon(isFolded ? 'closed' : 'open', '', 'subtle', fold)
        ) : (
          <Box width={fold} flexShrink={0}>
            <Button key={`fold:${node.path}`} label={isFolded ? '▸' : '▾'} plain dimColor onPress={() => act.toggleFold(node.path)} />
          </Box>
        )}
        {icon('folder', '', 'subtle')}
        {line(label, { ...rt({ size: 'footnote', weight: 'medium' }) })}
      </Box>
    )
    return (
      <Box key={`row:${node.path}`} flexDirection="column" {...ui.bare}>
        <Box flexDirection="row" alignItems="center">
          {gutter(node.depth * 2)}
          {ui.hasCards ? (
            <Button key={`fold:${node.path}`} label={node.label} plain onPress={() => act.toggleFold(node.path)}>
              {face}
            </Button>
          ) : (
            face
          )}
          {ui.hasCards ? <Box flexGrow={1} /> : null}
          {onHover(node.path, rowControls(node.path))}
        </Box>
        {rowButtons(node.path)}
      </Box>
    )
  }

  // ---------------------------------------------------------------- the whole folder

  const summaryCard = () => {
    const keyed = (color: string, alpha: number, text: string) =>
      Svg ? (
        <Box key={text} flexDirection="row" flexShrink={0} alignItems="center">
          <Box width={2} flexShrink={0}>
            {picture(dot(color, alpha), '')}
          </Box>
          {caption(text, { dimColor: false, color: 'subtle' })}
        </Box>
      ) : (
        <Box key={text} flexShrink={0}>
          <Text color={color === AMBER ? 'warning' : color === BLUE ? 'suggestion' : 'subtle'}>{text}</Text>
        </Box>
      )
    const list = Object.entries(m.activity).flatMap(([path, activity]) =>
      pathKey(path) === pathKey(info.root) || m.rows.some(row => row.path === path) ? [activity] : [],
    )
    const counted = [
      changed > 0 ? keyed(AMBER, 1, T.changed(changed)) : null,
      unsynced > 0 ? keyed(BLUE, 1, T.unsynced(unsynced)) : null,
      unread > 0 ? keyed(GRAY, 1, T.unread(unread)) : null,
      quiet > 0 && !isNarrow ? keyed(GRAY, 0.45, T.clean(quiet)) : null,
    ].filter(Boolean)
    return card(
      'summary',
      [
        <Box key="count" flexDirection="column" gap={sp('sm', 0)}>
          {heading(T.repos(repoCount), counted.length > 0 ? <Box flexDirection="row" flexShrink={0} columnGap={2}>{counted}</Box> : null)}
          {Svg && repos.length > 0 ? (
            <Svg
              source={meter([
                { value: changed, color: AMBER },
                { value: unsynced, color: BLUE },
                { value: unread, color: GRAY },
                { value: quiet, color: GRAY, alpha: 0.32 },
              ])}
              alt={T.meterAlt(changed, unsynced, quiet, unread)}
              height={4}
            />
          ) : null}
        </Box>,
        activitySection('all', asOne(list), inner),
      ],
      'md',
    )
  }

  const shown = visibleRows(m.rows, m.folded, m.isOnlyChanged)
  const isRootShown = root !== null && (!m.isOnlyChanged || needsAttention(root))
  const hiddenCount = m.isOnlyChanged ? repos.filter(r => !needsAttention(r)).length : 0

  const list = () => (
    <Box key="list" flexDirection="column" gap={sp('sm', ui.isTerminal ? 1 : 0)}>
      {isRootShown && root
        ? repoRow({ id: '(root)', path: info.root, label: clean(baseName(info.root)), depth: 0, kind: 'repo', note: T.thisFolder, repo: root })
        : null}
      {shown.slice(0, MAX_ROWS).map(node => {
        if (node.kind === 'folder') return folderRow(node)
        const below = (counts.get(node.path)?.repos ?? 1) - 1
        const note = [T.kind[node.gitKind], m.folded.has(node.path) && below > 0 ? `+ ${T.repos(below)}` : ''].filter(Boolean).join(' · ')
        return repoRow({ id: node.path, path: node.path, label: node.label, depth: node.depth, kind: node.gitKind, note, repo: node.repo })
      })}
      {repoCount === 0 && !m.isBusy && info.scannedAt > 0 && !info.error ? card('none', caption(T.noRepos(m.depth))) : null}
      {repoCount > 0 && m.isOnlyChanged && shown.length === 0 && !isRootShown ? card('all-clean', caption(T.noChangedRepos)) : null}
      {shown.length > MAX_ROWS ? (
        <Box key="more" {...ui.bare}>
          {caption(T.moreRows(shown.length - MAX_ROWS), { wrap: 'wrap' })}
        </Box>
      ) : null}
      {hiddenCount > 0 && (shown.length > 0 || isRootShown) ? (
        <Box key="hidden" {...ui.bare}>
          {caption(T.hiddenClean(hiddenCount))}
        </Box>
      ) : null}
    </Box>
  )

  // ---------------------------------------------------------------- header, notices, settings

  const isSessionRoot = info.root !== '' && pathKey(info.root) === pathKey(info.sessionDir)
  const header = (
    <Box key="header" flexDirection="row" alignItems="center" flexWrap={ui.hasCards ? 'nowrap' : 'wrap'} gap={sp('sm', 1)} {...ui.bare} paddingRight={0}>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={ui.hasCards ? 0 : 18}>
        <Box flexDirection="row" alignItems="center">
          {icon(info.isRootRepo ? 'repo' : 'folder', '', 'suggestion')}
          {line(clean(baseName(info.root)) || shownPath(info.root) || T.computing, rt({ size: 'heading', weight: 'semibold' }))}
        </Box>
        {info.root ? (
          <Box flexDirection="row">
            {gutter(ui.isTerminal ? 2 : ICON_W)}
            {line([shownPath(parentOf(info.root)), isSessionRoot ? ` · ${T.sessionFolder}` : ''], { ...rt({ size: 'caption' }), dimColor: true })}
          </Box>
        ) : null}
      </Box>
      <Box flexDirection="row" flexWrap={ui.hasCards ? 'nowrap' : 'wrap'} flexShrink={ui.hasCards ? 0 : 1} alignItems="center" columnGap={ui.hasCards ? 0 : 1}>
        {iconButton('refresh', T.refresh, m.isBusy ? 'refreshing' : 'refresh', act.refresh, 'r')}
        {isSingle ? null : iconButton('filter', m.isOnlyChanged && !ui.hasCards ? `✓ ${T.changedOnly}` : T.changedOnly, m.isOnlyChanged ? 'filterOn' : 'filter', act.toggleOnlyChanged, 'f')}
        {iconButton('menu', m.isMenuOpen ? T.closeMenu : T.menu, m.isMenuOpen ? 'settingsOn' : 'settings', act.toggleMenu, 'p')}
      </Box>
    </Box>
  )

  const gitNotice =
    info.gitProblem === ''
      ? null
      : card('git', [
          <Box key="title" flexDirection="row" alignItems="center">
            {icon('warning', '', 'warning')}
            {line(info.gitProblem === 'missing' ? T.gitMissingTitle : T.gitOldTitle(info.gitVersion, MIN_GIT.join('.')), rt({ weight: 'semibold' }))}
          </Box>,
          <Text key="body" {...rt({ size: 'footnote' })}>
            {info.gitProblem === 'missing' ? T.gitMissingBody : T.gitOldBody}
          </Text>,
          <Box key="fix" flexDirection="row" gap={1} alignItems="center" flexWrap="wrap">
            <Link href="https://git-scm.com/downloads" label={T.gitDownload} />
            <Button key="git-recheck" label={T.checkAgain} variant="secondary" onPress={() => act.refresh()} />
          </Box>,
        ])

  /** A setting's name at the left, its control at the right edge. */
  const setting = (label: string, control: RenderChildren) => (
    <Box key={label} flexDirection="row" alignItems="center" flexWrap="wrap" columnGap={2} rowGap={sp('xs', 0)}>
      <Box flexGrow={1} flexShrink={1} minWidth={16}>
        <Text wrap="truncate-end" {...rt({ size: 'footnote' })}>
          {label}
        </Text>
      </Box>
      <Box flexShrink={0} flexDirection="row" alignItems="center" gap={1}>
        {control}
      </Box>
    </Box>
  )

  const settings = () => {
    const foldable = m.rows.filter(row => row.hasChildren).map(row => row.path)
    return card(
      'settings',
      [
        heading(T.menu, caption(T.gitVersion(info.gitVersion))),
        <Box key="folder" flexDirection="column" gap={sp('xs', 0)}>
          {setting(T.settingFolder, [
            <Button key="session-root" label={T.sessionFolderButton} variant="secondary" onPress={() => act.setRoot('')} />,
            <Button key="parent-root" label={T.parentFolderButton} variant="secondary" onPress={() => act.setRoot(parentOf(info.root || info.sessionDir))} />,
          ])}
          {Input ? (
            <Input key="root-input" placeholder={T.rootPlaceholder} value={info.root} submitLabel={T.apply} onSubmit={value => act.setRoot(value)} />
          ) : (
            caption(T.rootCommandHint)
          )}
        </Box>,
        m.recentRoots.length > 0 ? (
          <Box key="recent" flexDirection="column">
            <Text {...rt({ size: 'footnote' })}>{T.settingRecent}</Text>
            {m.recentRoots.map(path => (
              <Box key={`recent-row:${path}`} flexDirection="row" alignItems="center" {...hoverRow}>
                {icon('folder', '', 'subtle')}
                <Box flexShrink={0}>
                  <Button key={`recent:${path}`} label={clean(baseName(path)) || shownPath(path)} plain onPress={() => act.setRoot(path)} />
                </Box>
                {gutter(1)}
                {line(shownPath(parentOf(path)), { ...rt({ size: 'caption' }), dimColor: true })}
              </Box>
            ))}
          </Box>
        ) : null,
        setting(T.settingDepth, [
          <Button key="depth-down" label="−" variant="secondary" onPress={() => act.changeDepth(-1)} />,
          <Box key="depth" width={3} flexShrink={0} flexDirection="row" justifyContent="center">
            <Text {...rt({ size: 'footnote', tabular: true })}>{m.depth}</Text>
          </Box>,
          <Button key="depth-up" label="+" variant="secondary" onPress={() => act.changeDepth(1)} />,
        ]),
        foldable.length > 0
          ? setting(T.settingRows, <Button key="fold-all" label={m.folded.size > 0 ? T.expandAll : T.collapseAll} variant="secondary" onPress={() => act.toggleAll(foldable)} />)
          : null,
        setting(T.settingBand, ui.toggle('band-toggle', T.settingBand, m.isBandOn, T, act.toggleBand)),
        isSingle ? null : (
          <Box key="legend" flexDirection="column" gap={sp('xs', 0)}>
            <Text {...rt({ size: 'footnote' })}>{T.settingLegend}</Text>
            <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
              {(['repo', 'folder', 'worktree', 'submodule'] as const).map(name => (
                <Box key={`legend:${name}`} flexDirection="row" flexShrink={0} alignItems="center">
                  {icon(name, '')}
                  {caption(T.legendIcon[name])}
                </Box>
              ))}
            </Box>
            <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
              {SIGNS.map(([sign, color]) => (
                <Box key={`legend:${sign}`} flexShrink={0}>
                  {caption([<Text key="sign" color={color}>{sign}</Text>, ` ${T.legendSign[sign]}`])}
                </Box>
              ))}
            </Box>
          </Box>
        ),
      ],
      'md',
    )
  }

  const problems =
    info.error || info.isTruncated ? (
      <Box key="problems" flexDirection="column" {...ui.bare}>
        {info.error ? <Text {...rt({ size: 'footnote' })} color="error">{info.error}</Text> : null}
        {info.isTruncated ? <Text {...rt({ size: 'footnote' })} color="warning">{T.truncated(info.visited)}</Text> : null}
      </Box>
    ) : null

  const footer = info.scannedAt > 0 ? (
    <Box key="footer" {...ui.bare}>
      {caption(T.updated(clock(info.scannedAt)))}
    </Box>
  ) : null

  // ---------------------------------------------------------------- the small form

  if (m.seat === 'widget') {
    const activityList = asOne(Object.values(m.activity))
    const { chart } = activityChart('all', activityList, width, false)
    return (
      <Box flexDirection="column" gap={sp('sm', 0)}>
        {isSingle && root ? (
          <Box flexDirection="row" alignItems="center">
            {branchText(root)}
            <Box flexGrow={1} />
            <Box flexShrink={0} marginLeft={1}>{chips(root)}</Box>
          </Box>
        ) : (
          line([T.repos(repoCount), changed > 0 ? <Text key="changed" color="warning"> · {T.changed(changed)}</Text> : null, unsynced > 0 ? <Text key="unsynced" color="suggestion"> · {T.unsynced(unsynced)}</Text> : null], rt({ size: 'footnote' }))
        )}
        {chart}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={sp('sm', 1)}>
      {header}
      {gitNotice}
      {problems}
      {m.isMenuOpen ? settings() : null}
      {isSingle && root ? sections(info.root, root, m.detail, inner, true) : info.scannedAt > 0 ? [repoCount > 1 ? summaryCard() : null, list()] : null}
      {footer}
    </Box>
  )
}
