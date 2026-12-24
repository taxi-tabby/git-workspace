// Commits per day, for the charts. Pure: no `$`, so the tests can call it directly.
//
// Days are whole numbers: the viewer's own calendar day, counted from 1970-01-01. A day
// number has no time zone and no clock change in it, so weeks and gaps are plain arithmetic.
import type { Activity } from '../types'

const DAY_MS = 86_400_000

/** How far back the charts can look: 53 weeks, as a contribution graph does. */
export const ACTIVITY_DAYS = 53 * 7

/** The most commits read per repository; past it the oldest days are left out. */
export const ACTIVITY_MAX_COMMITS = 20_000

/** The viewer's calendar day at a moment. */
export const dayNumber = (ms: number): number => {
  const d = new Date(ms)
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS)
}

/** 0 = Sunday … 6 = Saturday (1970-01-01, day 0, was a Thursday). */
export const weekdayOf = (day: number): number => (((day + 4) % 7) + 7) % 7

/** Month (0-11) and day of the month of a day number. */
export const monthDayOf = (day: number): { month: number; date: number } => {
  const d = new Date(day * DAY_MS)
  return { month: d.getUTCMonth(), date: d.getUTCDate() }
}

/** The day a `git log --since` for the charts starts at, as "YYYY-MM-DD". */
export const activitySince = (nowMs: number): string =>
  new Date((dayNumber(nowMs) - ACTIVITY_DAYS + 1) * DAY_MS).toISOString().slice(0, 10)

/** A commit as the charts need it: which one (48 bits of its hash, as a number) and its day. */
export type DatedCommit = { id: number; day: number }

/** Reads `git log --format="%H %at"`: a hash and a Unix time per line. */
export const parseDatedCommits = (stdout: string): DatedCommit[] => {
  const out: DatedCommit[] = []
  for (const line of stdout.split('\n')) {
    const m = /^([0-9a-f]{12})[0-9a-f]* (\d{1,12})$/.exec(line.trim())
    if (m) out.push({ id: parseInt(m[1]!, 16), day: dayNumber(Number(m[2]) * 1000) })
  }
  return out
}

/**
 * Commits per day, ending today. `seen` holds the commits of the repositories counted before
 * this one, and takes this one's too: worktrees and clones of one project share their history,
 * which a total over all of them must count once.
 */
export const countCommits = (commits: readonly DatedCommit[], head: string, nowMs: number, seen: Set<number>): Activity => {
  const from = dayNumber(nowMs) - ACTIVITY_DAYS + 1
  const counts: number[] = new Array(ACTIVITY_DAYS).fill(0)
  const own: number[] = new Array(ACTIVITY_DAYS).fill(0)
  for (const { id, day } of commits) {
    const index = day - from
    if (index < 0 || index >= ACTIVITY_DAYS) continue
    counts[index]!++
    if (!seen.has(id)) own[index]!++
    seen.add(id)
  }
  return { head, from, counts, own, isCapped: commits.length >= ACTIVITY_MAX_COMMITS }
}

/** The repositories as one: each shared commit is left to the first that has it. */
export const asOne = (list: readonly Activity[]): Activity[] => list.map(a => ({ ...a, counts: a.own }))

/** The last `days` days of one or more repositories added up, oldest first, ending on `today`. */
export const recentDays = (list: readonly Activity[], today: number, days: number): number[] => {
  const out: number[] = new Array(days).fill(0)
  const first = today - days + 1
  for (const activity of list) {
    for (let i = 0; i < activity.counts.length; i++) {
      const index = activity.from + i - first
      if (index >= 0 && index < days) out[index]! += activity.counts[i]!
    }
  }
  return out
}

/** How many days a graph of this many weeks shows: whole weeks from a Sunday, then this one up to today. */
export const daysShown = (today: number, weeks: number): number => (weeks - 1) * 7 + weekdayOf(today) + 1

/** Days added up into weeks, oldest first; the last week is the seven days ending today. */
export const weeklyTotals = (days: readonly number[]): number[] => {
  const weeks = Math.floor(days.length / 7)
  const skip = days.length - weeks * 7
  const out: number[] = new Array(weeks).fill(0)
  for (let i = skip; i < days.length; i++) out[Math.floor((i - skip) / 7)]! += days[i]!
  return out
}

export const total = (values: readonly number[]): number => values.reduce((sum, v) => sum + v, 0)

/**
 * The three counts at which a day moves up a shade. Up to four commits a day each count has
 * its own shade; past that the busy days split into quarters, so one huge day doesn't turn
 * every other day pale.
 */
export const shadeSteps = (counts: readonly number[]): [number, number, number] => {
  const busy = counts.filter(n => n > 0).sort((a, b) => a - b)
  const max = busy[busy.length - 1] ?? 0
  if (max <= 4) return [2, 3, 4]
  const at = (share: number) => busy[Math.min(busy.length - 1, Math.floor(busy.length * share))]!
  const second = Math.max(2, at(0.25))
  const third = Math.max(second + 1, at(0.5))
  return [second, third, Math.max(third + 1, at(0.75))]
}

/** A day's shade: 0 for none, then 1 to 4. */
export const shadeOf = (count: number, steps: readonly [number, number, number]): number =>
  count <= 0 ? 0 : 1 + steps.filter(step => count >= step).length

/** The day with the most commits (the latest of equals), or null when there are none. */
export const busiestDay = (counts: readonly number[], today: number): { day: number; count: number } | null => {
  let best = -1
  for (let i = 0; i < counts.length; i++) if (counts[i]! > 0 && (best < 0 || counts[i]! >= counts[best]!)) best = i
  return best < 0 ? null : { day: today - counts.length + 1 + best, count: counts[best]! }
}
