// The pane's small charts, as SVG for the desktop and as characters for the terminal.
// Pure: no `$`, and nothing from a repository goes into the markup, only numbers and the
// mod's own words.
//
// One color means one thing. Commits are a single green whose shades differ only in
// opacity, so they step away from the surface on a light and on a dark theme alike. Gray
// is "nothing to see here". Amber, blue and red are kept for what needs attention.
import { busiestDay, monthDayOf, shadeOf, shadeSteps, weekdayOf } from './activity'
import { MAX_LANES } from './graph'
import type { GraphRow } from './graph'

export const GREEN = '#2fb14b'
export const GRAY = '#8f8f8f'
export const BLUE = '#338ced'
export const AMBER = '#d28e05'
export const RED = '#eb6263'

/** Opacity of each shade of green; the first is a day with no commits, drawn gray. */
const SHADES = [0.17, 0.42, 0.62, 0.81, 1] as const

/** The words a chart shows, from the pane's language. */
export type ChartWords = {
  months: readonly string[]
  weekdays: readonly string[]
  less: string
  more: string
  /** "Wed, Dec 24" */
  day: (date: { month: number; date: number; weekday: number }) => string
  /** what one day's square says under the pointer */
  dayCommits: (day: string, count: number) => string
  /** the line at rest: the busiest day */
  busiest: (day: string, count: number) => string
}

export type Picture = { source: string; width: number; height: number }

const escapeXml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const svg = (width: number, height: number, body: string, attributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${attributes}>${body}</svg>`

const dayWords = (day: number, words: ChartWords): string => words.day({ ...monthDayOf(day), weekday: weekdayOf(day) })

/** At most how wide a short label draws at 11px, whatever the font: CJK letters are square. */
const labelWidth = (text: string): number =>
  Array.from(text).reduce((sum, c) => sum + (c.codePointAt(0)! > 0x2e80 ? 11 : 7), 0)

// ---------------------------------------------------------------- commit heatmap

const PITCH = 14
const SQUARE = 11

export type HeatmapOptions = {
  /** commits per day, oldest first, from a Sunday to today (`daysShown` of them) */
  counts: readonly number[]
  today: number
  words: ChartWords
  /** month and weekday names, and the line under the squares */
  hasWords: boolean
  /** each square names its day under the pointer (only where the surface has hover) */
  hasHover: boolean
}

/**
 * Commits per day as a contribution graph: a column per week, a row per weekday, today
 * outlined. It comes in from the left once; without motion it simply is there.
 */
export const heatmap = ({ counts, today, words, hasWords, hasHover }: HeatmapOptions): Picture => {
  const weeks = Math.ceil(counts.length / 7)
  const left = hasWords ? 28 : 0
  const top = hasWords ? 17 : 0
  const width = left + weeks * PITCH - (PITCH - SQUARE)
  const gridBottom = top + 7 * PITCH - (PITCH - SQUARE)
  const height = gridBottom + (hasWords ? 22 : 0)
  const baseline = height - 3
  const firstSunday = today - counts.length + 1
  const steps = shadeSteps(counts)

  let columns = ''
  for (let week = 0; week < weeks; week++) {
    let squares = ''
    for (let row = 0; row < 7; row++) {
      const day = firstSunday + week * 7 + row
      if (day > today) break
      const count = counts[week * 7 + row] ?? 0
      const x = left + week * PITCH
      const y = top + row * PITCH
      const square = `<rect class="s${shadeOf(count, steps)}${day === today ? ' t' : ''}" x="${x}" y="${y}" width="${SQUARE}" height="${SQUARE}" rx="2.5"/>`
      squares += hasHover
        ? `<g class="d"><path class="h" d="M${x - 1.5} ${y - 1.5}h${PITCH}v${PITCH}h-${PITCH}z"/>${square}` +
          (hasWords ? `<text class="r" y="${baseline}">${escapeXml(words.dayCommits(dayWords(day, words), count))}</text>` : '') +
          `</g>`
        : square
    }
    columns += `<g class="w w${week}">${squares}</g>`
  }

  let axes = ''
  let footer = ''
  if (hasWords) {
    // a month is named over the first week that starts in it, where its name has room
    let lastX = -1000
    for (let week = 0; week < weeks; week++) {
      const sunday = monthDayOf(firstSunday + week * 7)
      if (sunday.date > 7 || (week === 0 && sunday.date > 1)) continue
      const x = left + week * PITCH
      if (x - lastX < 36 || x + 24 > width) continue
      axes += `<text x="${x}" y="10">${escapeXml(words.months[sunday.month]!)}</text>`
      lastX = x
    }
    for (const row of [1, 3, 5]) axes += `<text x="0" y="${top + row * PITCH + 9.5}">${escapeXml(words.weekdays[row]!)}</text>`

    const busiest = busiestDay(counts, today)
    if (busiest) footer += `<text class="b" y="${baseline}">${escapeXml(words.busiest(dayWords(busiest.day, words), busiest.count))}</text>`
    if (weeks >= 24) {
      const scale = width - labelWidth(words.more) - 6 - 5 * PITCH + (PITCH - SQUARE)
      footer += `<text x="${width}" y="${baseline}" text-anchor="end">${escapeXml(words.more)}</text>`
      for (let i = 0; i < 5; i++) footer += `<rect class="s${i}" x="${scale + i * PITCH}" y="${baseline - 10}" width="${SQUARE}" height="${SQUARE}" rx="2.5"/>`
      footer += `<text x="${scale - 6}" y="${baseline}" text-anchor="end">${escapeXml(words.less)}</text>`
    }
  }

  const shades = SHADES.map((alpha, i) => `.s${i}{fill:${i === 0 ? GRAY : GREEN};fill-opacity:${alpha}}`).join('')
  const delays = Array.from({ length: weeks }, (_, i) => `.w${i}{animation-delay:${i * 10}ms}`).join('')
  const style =
    `<style>text{font:11px system-ui,"Segoe UI","Malgun Gothic",sans-serif;fill:${GRAY};pointer-events:none;user-select:none}` +
    `${shades}.t{stroke:${GRAY};stroke-width:1}` +
    (hasHover ? `.h{fill:transparent;pointer-events:all}.r{opacity:0}.d:hover .r{opacity:1}.d:hover rect{stroke:${GRAY};stroke-width:1.5}.g:hover~.b{opacity:0}` : '') +
    `@media (prefers-reduced-motion:no-preference){.w{animation:in .35s ease-out backwards}${delays}}@keyframes in{from{opacity:0}}</style>`
  // the footer comes after the squares, so a hovered day can take the resting line's place
  return { source: svg(width, height, `${style}${axes}<g class="g">${columns}</g>${footer}`), width, height }
}

/** How many weeks a heatmap this many cells wide can show. */
export const weeksFor = (cells: number, hasWords: boolean): number =>
  // a cell is 7 to 8.5 pixels wide depending on the font. Planned on the wide side: the
  // drawing then fills its slot, scaled down a little, instead of stopping short of it.
  Math.max(8, Math.min(53, Math.ceil((cells * 8 - (hasWords ? 28 : 0)) / PITCH)))

/** The last days as one row of squares, a tooltip on each: the graph for a place one line high. */
export const strip = (counts: readonly number[], today: number, words: ChartWords): Picture => {
  const steps = shadeSteps(counts)
  const width = counts.length * 12 - 2
  const squares = counts
    .map((count, i) => {
      const day = today - counts.length + 1 + i
      const paint = `fill="${count > 0 ? GREEN : GRAY}" fill-opacity="${SHADES[shadeOf(count, steps)]}"`
      return `<rect x="${i * 12}" width="10" height="10" rx="2.5" ${paint}><title>${escapeXml(words.dayCommits(dayWords(day, words), count))}</title></rect>`
    })
    .join('')
  return { source: svg(width, 10, squares), width, height: 10 }
}

// ---------------------------------------------------------------- small charts

/**
 * Commits per week as small bars, the last seven days in green. The tallest week fills the
 * height, so two of these compare rhythm, not size.
 */
export const sparkline = (weeks: readonly number[], height = 14): Picture => {
  const max = Math.max(1, ...weeks)
  const width = weeks.length * 4 - 1
  const last = weeks.length - 1
  // one path per paint: a pane may hold a hundred of these
  let none = ''
  let some = ''
  let now = ''
  weeks.forEach((n, i) => {
    const h = n > 0 ? Math.max(2.5, (n / max) * height) : 1.5
    const top = Number((height - h).toFixed(1))
    const bar = `M${i * 4} ${height}V${top + 1}q0-1 1-1h1q1 0 1 1V${height}z`
    if (n === 0) none += bar
    else if (i === last) now = bar
    else some += bar
  })
  const paths = [
    none && `<path d="${none}" fill="${GRAY}" fill-opacity=".3"/>`,
    some && `<path d="${some}" fill="${GRAY}" fill-opacity=".65"/>`,
    now && `<path d="${now}" fill="${GREEN}"/>`,
  ]
  return { source: svg(width, height, paths.join('')), width, height }
}

/** How five squares split between lines added and removed, as a diff's size is often drawn. */
export const diffShares = (added: number, removed: number): { added: number; removed: number; rest: number } => {
  const all = added + removed
  if (all === 0) return { added: 0, removed: 0, rest: 5 }
  const filled = Math.min(5, all)
  let plus = Math.round((added / all) * filled)
  // a side that changed at all keeps a square, as long as there are two to share
  if (filled > 1 && added > 0) plus = Math.max(1, plus)
  if (filled > 1 && removed > 0) plus = Math.min(filled - 1, plus)
  return { added: plus, removed: filled - plus, rest: 5 - filled }
}

export const diffBlocks = (added: number, removed: number): Picture => {
  const share = diffShares(added, removed)
  const paints = [
    ...new Array<string>(share.added).fill(`fill="${GREEN}"`),
    ...new Array<string>(share.removed).fill(`fill="${RED}"`),
    ...new Array<string>(share.rest).fill(`fill="${GRAY}" fill-opacity=".3"`),
  ]
  return { source: svg(43, 7, paints.map((paint, i) => `<rect x="${i * 9}" width="7" height="7" rx="1.5" ${paint}/>`).join('')), width: 43, height: 7 }
}

/** Parts of one whole on a thin bar, two pixels apart. Stretches to its slot. */
export const meter = (parts: readonly { value: number; color: string; alpha?: number }[]): string => {
  const all = parts.reduce((sum, part) => sum + part.value, 0)
  const some = parts.filter(part => part.value > 0)
  const gap = 0.4
  let x = 0
  const bars = some.map((part, i) => {
    const w = (part.value / all) * (100 - gap * (some.length - 1))
    const bar = `<rect x="${x.toFixed(2)}" width="${w.toFixed(2)}" height="4" rx=".4" ry="2" fill="${part.color}"${part.alpha ? ` fill-opacity="${part.alpha}"` : ''}/>`
    x += w + (i < some.length - 1 ? gap : 0)
    return bar
  })
  // a large width of its own: the image box takes it capped at the slot, so the bar spans it
  return `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="4" viewBox="0 0 100 4" preserveAspectRatio="none">${bars.join('') || `<rect width="100" height="4" fill="${GRAY}" fill-opacity=".2"/>`}</svg>`
}

/** A dot that keys a figure to its part of the meter. */
export const dot = (color: string, alpha = 1): Picture => ({
  source: svg(8, 8, `<rect width="8" height="8" rx="2.5" fill="${color}" fill-opacity="${alpha}"/>`),
  width: 8,
  height: 8,
})

// ---------------------------------------------------------------- commit graph

const LANE = 10
const NODE = 3.4
export const RAIL_HEIGHT = 22
// the app's own chart hues, in their fixed order
const LANE_COLORS = [BLUE, '#e76624', '#00a888', AMBER] as const

/**
 * One commit's piece of the graph. Pieces of rows that touch join into unbroken lines.
 * A ring is a commit the upstream doesn't have yet; a small dot is a merge.
 */
export const rail = (row: GraphRow, lanes: number, isUnpushed: boolean): Picture => {
  const count = Math.max(1, Math.min(lanes, MAX_LANES))
  // a lone line runs under the middle of the icons above it; more of them start further left
  const first = count === 1 ? 7.5 : 4.5
  const width = first * 2 + (count - 1) * LANE
  const x = (lane: number) => first + lane * LANE
  const mid = RAIL_HEIGHT / 2
  const cx = x(row.lane)
  const colorOf = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length]!
  const line = (lane: number, d: string) => `<path d="${d}" stroke="${colorOf(lane)}"/>`
  // a line to another lane leaves its commit sideways, then turns into the lane with a
  // round corner and runs to the row's top or bottom (`end`)
  const turn = (lane: number, end: number) => {
    const side = lane > row.lane ? 1 : -1
    const to = x(lane)
    const corner = 4.5 * (end > mid ? 1 : -1)
    return `M${to} ${end}V${mid + corner}Q${to} ${mid} ${to - side * 4.5} ${mid}H${cx + side * (NODE + 0.8)}`
  }
  let lines = ''
  for (const lane of row.through) if (lane !== row.lane) lines += line(lane, `M${x(lane)} 0V${RAIL_HEIGHT}`)
  for (const lane of row.fromAbove) lines += line(lane, lane === row.lane ? `M${cx} 0V${mid - NODE - 1}` : turn(lane, 0))
  for (const lane of row.toBelow) lines += line(lane, lane === row.lane ? `M${cx} ${mid + NODE + 1}V${RAIL_HEIGHT}` : turn(lane, RAIL_HEIGHT))
  const color = colorOf(row.lane)
  const node = isUnpushed
    ? `<circle cx="${cx}" cy="${mid}" r="${NODE - 0.6}" fill="none" stroke="${color}" stroke-width="1.7"/>`
    : `<circle cx="${cx}" cy="${mid}" r="${row.isMerge ? NODE - 0.9 : NODE}" fill="${color}"/>`
  return {
    source: svg(width, RAIL_HEIGHT, `<g fill="none" stroke-width="1.6" stroke-linecap="round" stroke-opacity=".75">${lines}</g>${node}`),
    width,
    height: RAIL_HEIGHT,
  }
}

// ---------------------------------------------------------------- terminal

const BARS = '▁▂▃▄▅▆▇█'

/** The sparkline in block characters. */
export const sparkText = (weeks: readonly number[]): string => {
  const max = Math.max(1, ...weeks)
  return weeks.map(n => BARS[n === 0 ? 0 : Math.max(1, Math.round((n / max) * (BARS.length - 1)))]!).join('')
}

/** One commit's piece of the graph in characters: a dot in its lane, bars for the others. */
export const railText = (row: GraphRow, lanes: number, isUnpushed: boolean): string =>
  Array.from({ length: Math.max(1, Math.min(lanes, MAX_LANES)) }, (_, lane) =>
    lane === row.lane ? (isUnpushed ? '○' : row.isMerge ? '◆' : '●') : row.through.includes(lane) ? '│' : ' ',
  ).join('')

const TERMINAL_SHADES = [0x808080, 0x2a7a3b, 0x2c9643, 0x2fb14b, 0x5fdc7a] as const
const DEFAULT_COLOR = 0x01000000

/** Weeks a terminal heatmap this many columns wide can show: two columns a week. */
export const terminalWeeksFor = (columns: number): number => Math.max(6, Math.min(53, Math.floor((columns + 1) / 2)))

/** The heatmap as the terminal's grid of cells: a square per day, a blank column between weeks. */
export const heatmapCells = (counts: readonly number[]): { columns: number; rows: number; cells: string } => {
  const columns = Math.ceil(counts.length / 7) * 2 - 1
  const rows = 7
  const steps = shadeSteps(counts)
  const bytes = new Uint8Array(columns * rows * 12)
  const view = new DataView(bytes.buffer)
  const put = (index: number, glyph: number, color: number) => {
    view.setUint32(index * 12, glyph, true)
    view.setUint32(index * 12 + 4, color, true)
    view.setUint32(index * 12 + 8, DEFAULT_COLOR, true)
  }
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = (column / 2) * 7 + row
      const isDay = column % 2 === 0 && index < counts.length
      const shade = isDay ? shadeOf(counts[index]!, steps) : 0
      put(row * columns + column, !isDay ? 0x20 : shade === 0 ? 0xb7 : 0x25a0, isDay ? TERMINAL_SHADES[shade]! : DEFAULT_COLOR)
    }
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return { columns, rows, cells: btoa(binary) }
}
