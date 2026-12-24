import { expect, test } from 'claude-code/testing'

import { ACTIVITY_DAYS, activitySince, asOne, busiestDay, countCommits, dayNumber, daysShown, monthDayOf, parseDatedCommits, recentDays, shadeOf, shadeSteps, total, weekdayOf, weeklyTotals } from '../hooks/activity'
import { diffBlocks, diffShares, dot, heatmap, heatmapCells, meter, rail, railText, sparkline, sparkText, strip, terminalWeeksFor, weeksFor } from '../hooks/charts'
import { lanesUsed, layoutGraph, MAX_LANES } from '../hooks/graph'
import { STRINGS } from '../hooks/i18n'
import { ICONS, SWITCH } from '../hooks/icons'

const NOW = new Date(2026, 11, 24, 15, 30).getTime() // a Thursday afternoon
const TODAY = dayNumber(NOW)
const seconds = (y: number, m: number, d: number, h = 12) => Math.floor(new Date(y, m, d, h).getTime() / 1000)
const count = (text: string, part: string | RegExp) => [...text.matchAll(typeof part === 'string' ? new RegExp(part, 'g') : part)].length

/** Whether markup is one closed tree with nothing unprintable in it: a renderer refuses anything less. */
const isWellFormed = (source: string): boolean => {
  if (/NaN|undefined|Infinity/.test(source)) return false
  const open: string[] = []
  for (const m of source.matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g)) {
    if (m[6]) return false
    if (m[5] !== undefined) {
      if (/&(?!amp;|lt;|gt;|quot;|apos;)/.test(m[5])) return false
    } else if (m[1]) {
      if (open.pop() !== m[2]) return false
    } else if (!m[4]) open.push(m[2]!)
  }
  return open.length === 0
}

test('days are the calendar days of the viewer, and weeks start on Sunday', () => {
  expect(dayNumber(new Date(2026, 11, 24, 0, 0, 1).getTime())).toBe(TODAY)
  expect(dayNumber(new Date(2026, 11, 24, 23, 59, 59).getTime())).toBe(TODAY)
  expect(dayNumber(new Date(2026, 11, 25).getTime())).toBe(TODAY + 1)
  expect(weekdayOf(TODAY)).toBe(4)
  expect(monthDayOf(TODAY)).toEqual({ month: 11, date: 24 })
  expect(activitySince(NOW)).toBe('2025-12-19')
  // whole weeks from a Sunday, then this one up to today
  expect(weekdayOf(TODAY - daysShown(TODAY, 20) + 1)).toBe(0)
  expect(daysShown(TODAY, 20)).toBe(19 * 7 + 5)
})

test('commit times become counts per day; anything else in the output is ignored', () => {
  const commit = (n: number, at: number) => `${String(n).padStart(12, 'a')}${'0'.repeat(28)} ${at}`
  const log = [commit(1, seconds(2026, 11, 24, 1)), commit(2, seconds(2026, 11, 24, 23)), commit(3, seconds(2026, 11, 23))]
  const stdout = [...log, 'fatal: no', '', 'abc 5', commit(4, -5), commit(5, seconds(2020, 0, 1)), commit(6, seconds(2030, 0, 1))].join('\n')
  const seen = new Set<number>()
  const activity = countCommits(parseDatedCommits(stdout), 'abc', NOW, seen)
  // a worktree with the same history and one commit more
  const worktree = countCommits(parseDatedCommits([...log, commit(7, seconds(2026, 11, 24))].join('\n')), 'def', NOW, seen)
  expect(worktree.counts.slice(-2)).toEqual([1, 3])
  expect(worktree.own.slice(-2)).toEqual([0, 1])
  expect(recentDays(asOne([activity, worktree]), TODAY, 2)).toEqual([1, 3])
  expect(activity.counts).toHaveLength(ACTIVITY_DAYS)
  expect(activity.counts.slice(-2)).toEqual([1, 2])
  expect(total(activity.counts)).toBe(3)
  expect(activity.isCapped).toBe(false)
})

test('repositories counted on different days add up by day, not by place in the list', () => {
  const old = { head: 'a', from: TODAY - 3, counts: [1, 2, 3], own: [], isCapped: false }
  const fresh = { head: 'b', from: TODAY - 1, counts: [10, 20], own: [], isCapped: false }
  expect(recentDays([old, fresh], TODAY, 4)).toEqual([1, 2, 13, 20])
  expect(recentDays([], TODAY, 3)).toEqual([0, 0, 0])
  expect(weeklyTotals([9, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2])).toEqual([7, 14])
  expect(busiestDay([0, 3, 1, 3, 0], TODAY)).toEqual({ day: TODAY - 1, count: 3 })
  expect(busiestDay([0, 0], TODAY)).toBeNull()
})

test('shades: each small count has its own, and one huge day leaves the others apart', () => {
  const small = shadeSteps([0, 1, 2, 3, 4])
  expect([0, 1, 2, 3, 4].map(n => shadeOf(n, small))).toEqual([0, 1, 2, 3, 4])
  const busy = shadeSteps([1, 1, 2, 3, 5, 8, 500])
  expect(shadeOf(500, busy)).toBe(4)
  expect(new Set([1, 3, 8].map(n => shadeOf(n, busy))).size).toBe(3)
  for (const counts of [[], [0], [7, 7, 7], [1, 1, 1, 1, 1, 9]]) {
    const [a, b, c] = shadeSteps(counts)
    expect(a < b && b < c).toBe(true)
  }
})

test('the heatmap has a square per day, today marked, in both languages', () => {
  for (const words of [STRINGS.en.chart, STRINGS.ko.chart]) {
    for (const weeks of [8, 23, 36, 53]) {
      const counts = Array.from({ length: daysShown(TODAY, weeks) }, (_, i) => (i * 7) % 11)
      const full = heatmap({ counts, today: TODAY, words, hasWords: true, hasHover: true })
      expect(isWellFormed(full.source)).toBe(true)
      expect(count(full.source, /<g class="d">/g)).toBe(counts.length)
      expect(count(full.source, / t"/g)).toBe(1)
      expect(full.source).toContain('prefers-reduced-motion')
      expect(full.source.length).toBeLessThan(131_072)
      const plain = heatmap({ counts, today: TODAY, words, hasWords: false, hasHover: false })
      expect(isWellFormed(plain.source)).toBe(true)
      expect(plain.source).not.toMatch(/<text/)
      expect(plain.width).toBe(weeks * 14 - 3)
    }
  }
})

test('every other picture is well-formed at its edges', () => {
  const rows = layoutGraph([{ full: 'a', parents: ['b', 'c', 'd', 'e', 'f'] }, { full: 'b', parents: [] }])
  const sources = [
    ...[[], [0], [5], [0, 0, 9, 1], Array.from({ length: 24 }, (_, i) => i)].map(weeks => sparkline(weeks).source),
    strip(Array.from({ length: 14 }, (_, i) => i % 5), TODAY, STRINGS.en.chart).source,
    strip([], TODAY, STRINGS.ko.chart).source,
    ...[[0, 0], [1, 0], [0, 1], [1, 1], [900, 1]].map(([a, b]) => diffBlocks(a!, b!).source),
    meter([]),
    meter([{ value: 0, color: '#fff' }]),
    meter([{ value: 3, color: '#fff' }, { value: 1, color: '#000', alpha: 0.3 }]),
    dot('#fff', 0.5).source,
    ...rows.flatMap(row => [true, false].map(isUnpushed => rail(row, lanesUsed(rows), isUnpushed).source)),
    ...Object.values(ICONS).map(icon => icon.source),
    SWITCH.on,
    SWITCH.off,
  ]
  for (const source of sources) expect(isWellFormed(source)).toBe(true)
  expect(isWellFormed('<svg><g></svg>')).toBe(false)
})

test('a chart is planned for the room it has', () => {
  expect(weeksFor(20, true)).toBe(10)
  expect(weeksFor(10, true)).toBe(8)
  expect(weeksFor(500, true)).toBe(53)
  for (const columns of [28, 40, 66, 300]) {
    const weeks = terminalWeeksFor(columns)
    const grid = heatmapCells(new Array(daysShown(TODAY, weeks)).fill(1))
    expect(grid.columns).toBeLessThanOrEqual(columns)
    expect(atob(grid.cells)).toHaveLength(grid.columns * grid.rows * 12)
  }
})

test('five squares show how a change splits between added and removed', () => {
  expect(diffShares(0, 0)).toEqual({ added: 0, removed: 0, rest: 5 })
  expect(diffShares(1, 0)).toEqual({ added: 1, removed: 0, rest: 4 })
  expect(diffShares(1, 1)).toEqual({ added: 1, removed: 1, rest: 3 })
  expect(diffShares(500, 1)).toEqual({ added: 4, removed: 1, rest: 0 })
  expect(diffShares(1, 500)).toEqual({ added: 1, removed: 4, rest: 0 })
  expect(sparkText([0, 1, 8])).toBe('▁▂█')
})

test('the commit graph keeps a merged branch in a lane of its own', () => {
  // this repository's own history: merge, its commit, merge, its two commits, one before them
  const commits = [
    { full: 'm4', parents: ['m3', 'c4'] },
    { full: 'c4', parents: ['m3'] },
    { full: 'm3', parents: ['c1', 'c3'] },
    { full: 'c3', parents: ['c2'] },
    { full: 'c2', parents: ['c1'] },
    { full: 'c1', parents: ['c0'] },
  ]
  const rows = layoutGraph(commits)
  expect(rows.map(row => row.lane)).toEqual([0, 1, 0, 1, 1, 0])
  expect(rows.map(row => railText(row, 2, false))).toEqual(['◆ ', '│●', '◆ ', '│●', '│●', '● '])
  expect(railText(rows[5]!, 2, true)).toBe('○ ')
  expect(lanesUsed(rows)).toBe(2)
  // the last commit's line runs on, towards commits that aren't listed
  expect(rows[5]!.toBelow).toEqual([0])

  const octopus = layoutGraph([{ full: 'o', parents: ['1', '2', '3', '4', '5', '6'] }])
  expect(lanesUsed(octopus)).toBe(MAX_LANES)
  expect(layoutGraph([])).toEqual([])
})
