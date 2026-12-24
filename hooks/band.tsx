// The row above the chat box, from plain data. No `$` here: all it can do is what `act` offers.
import type { LineCount, RepoInfo } from '../types'
import { total } from './activity'
import { diffBlocks, strip } from './charts'
import type { Strings } from './i18n'
import { isDirty } from './tree'
import { kit } from './ui'
import type { Els, Place } from './ui'

/** What the row's button asks Claude for, by writing it into the chat box. */
export type Ask = 'resolve' | 'commit' | 'push' | 'pull'

export type BandModel = {
  T: Strings
  place: Place
  /** the day the strip ends on */
  today: number
  /** the repository the row is about; null = a folder of several, none of them touched yet */
  repo: { name: string; info: RepoInfo; lines: LineCount | null } | null
  /** all repositories, for a folder of several */
  repos: { count: number; changed: number; unsynced: number; unread: number }
  /** commits per day for the strip, oldest first; empty while they are being read */
  days: readonly number[]
}

export type BandActs = {
  open: () => unknown
  ask: (what: Ask) => unknown
  hide: () => unknown
}

/** The one next step a repository's state calls for. */
export const nextStep = (r: RepoInfo): Ask | null =>
  r.error ? null : r.conflicts > 0 ? 'resolve' : r.isDetached ? null : isDirty(r) ? 'commit' : r.behind > 0 ? 'pull' : r.ahead > 0 ? 'push' : null

export const bandView = (els: Els, m: BandModel, act: BandActs) => {
  const { T } = m
  const ui = kit(els, m.place)
  const { Box, Text, Button, Svg } = ui
  const { rt, sp, icon, picture } = ui
  const isWide = m.place.width >= 80
  const r = m.repo?.info
  const files = r ? r.staged + r.unstaged + r.untracked + r.conflicts : 0
  const lines = m.repo?.lines
  const small = rt({ size: 'footnote', tabular: true })
  const ask = r ? nextStep(r) : null

  // what the row says, from most to least important; each part keeps its size but the first
  const facts = r
    ? [
        r.error ? <Text key="error" {...small} color="error">{r.error}</Text> : null,
        !r.error ? (
          <Text key="files" {...small} {...(files > 0 || r.warning ? { color: 'warning' } : { dimColor: true })}>
            {files > 0 ? T.files(files) : r.warning ? T.band.unread : T.band.clean}
          </Text>
        ) : null,
        r.conflicts > 0 ? <Text key="conflicts" {...small} color="error">{T.conflicts(r.conflicts)}</Text> : null,
        lines && lines.added + lines.removed > 0 ? (
          <Text key="lines" {...small}>
            <Text color="success">+{lines.added}</Text> <Text color="error">−{lines.removed}</Text>
          </Text>
        ) : null,
        lines && lines.added + lines.removed > 0 && isWide ? picture(diffBlocks(lines.added, lines.removed), '') : null,
        r.ahead > 0 ? <Text key="ahead" {...small} color="suggestion">↑{r.ahead}</Text> : null,
        r.behind > 0 ? <Text key="behind" {...small} color="suggestion">↓{r.behind}</Text> : null,
      ]
    : [
        m.repos.changed > 0 ? <Text key="changed" {...small} color="warning">{T.changed(m.repos.changed)}</Text> : null,
        m.repos.unsynced > 0 ? <Text key="unsynced" {...small} color="suggestion">{T.unsynced(m.repos.unsynced)}</Text> : null,
        m.repos.unread > 0 ? <Text key="unread" {...small} color="warning">{T.unread(m.repos.unread)}</Text> : null,
        m.repos.changed + m.repos.unsynced + m.repos.unread === 0 ? <Text key="clean" {...small} dimColor>{T.band.clean}</Text> : null,
      ]

  const title = r ? (
    <Text {...rt({ size: 'footnote', weight: 'medium' })} wrap="truncate-end">
      {m.repo?.name ? `${m.repo.name}  ` : ''}
      <Text {...(m.repo?.name ? { dimColor: true } : {})} {...rt({ weight: m.repo?.name ? 'regular' : 'medium' })}>
        {r.branch}
      </Text>
    </Text>
  ) : (
    <Text {...rt({ size: 'footnote', weight: 'medium' })} wrap="truncate-end">
      {T.repos(m.repos.count)}
    </Text>
  )

  const face = (
    <Box flexDirection="row" alignItems="center" flexShrink={1} minWidth={0} columnGap={sp('sm', 2)}>
      <Box flexDirection="row" alignItems="center" flexShrink={1} minWidth={0}>
        {icon(r ? 'branch' : 'folder', '', 'suggestion', 2.4)}
        <Box flexShrink={1} minWidth={0}>{title}</Box>
      </Box>
      {facts.map((fact, i) => (fact ? <Box key={`fact:${i}`} flexShrink={0}>{fact}</Box> : null))}
    </Box>
  )

  const days = m.days.length > 0 && total(m.days) > 0 && isWide && ui.isDesktop && Svg ? strip(m.days, m.today, T.chart) : null
  const askLabel = ask ? T.band[ask] : ''

  return (
    // as high as its button, with or without one: the chat box under it never moves
    <Box key="band" flexDirection="row" alignItems="center" columnGap={sp('sm', 2)} {...(ui.isDesktop ? { minHeight: 1.5 } : {})}>
      {ui.hasCards ? (
        <Button key="band-open" label={T.band.open} plain onPress={() => act.open()}>
          {face}
        </Button>
      ) : (
        face
      )}
      <Box flexGrow={1} />
      {days && Svg ? (
        <Box flexShrink={0}>
          <Svg source={days.source} alt={T.band.stripAlt(total(m.days), m.days.length)} width={days.width} height={days.height} isInteractive />
        </Box>
      ) : null}
      {ui.hasCards ? null : <Button key="band-open" label={T.band.details} plain dimColor onPress={() => act.open()} />}
      {ask ? <Button key="band-ask" label={askLabel} variant="secondary" onPress={() => act.ask(ask)} /> : null}
      {ui.isTerminal ? (
        // its label is what the terminal shows, and the row has few columns to spare
        <Button key="band-hide" label={T.band.hideShort} role="dismiss" plain dimColor onPress={() => act.hide()} />
      ) : (
        <Button key="band-hide" label={T.band.hide} role="dismiss" onPress={() => act.hide()} />
      )}
    </Box>
  )
}
