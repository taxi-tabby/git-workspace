// The commit graph beside a list of commits: which lane each one sits in, and the lines
// that pass, join and leave its row. Pure: no `$`, so the tests can call it directly.

/** One row of the graph. Lanes count from 0 at the left. */
export type GraphRow = {
  lane: number
  isMerge: boolean
  /** lanes with a line running straight through this row */
  through: number[]
  /** lanes whose line comes in from the row above and ends at this commit */
  fromAbove: number[]
  /** lanes this commit's lines leave to, towards its parents below */
  toBelow: number[]
}

/** The most lanes drawn; a busier history shares the last one. */
export const MAX_LANES = 4

/**
 * Lays out commits listed newest first, each with its parents. A line keeps its lane until
 * the commit it leads to shows up; a commit outside the list leaves its line running on.
 */
export const layoutGraph = (commits: readonly { full: string; parents: readonly string[] }[]): GraphRow[] => {
  // what each lane is waiting for; null = free
  const lanes: (string | null)[] = []
  const free = () => {
    const at = lanes.indexOf(null)
    if (at >= 0) return at
    lanes.push(null)
    return lanes.length - 1
  }
  const cap = (list: number[]) => [...new Set(list.map(lane => Math.min(lane, MAX_LANES - 1)))].sort((a, b) => a - b)

  return commits.map(commit => {
    const fromAbove = lanes.flatMap((want, i) => (want === commit.full ? [i] : []))
    const lane = fromAbove[0] ?? free()
    for (const i of fromAbove) lanes[i] = null
    const through = lanes.flatMap((want, i) => (want !== null ? [i] : []))

    const toBelow: number[] = []
    commit.parents.forEach((parent, i) => {
      const known = lanes.indexOf(parent)
      const at = known >= 0 ? known : i === 0 ? lane : free()
      lanes[at] = parent
      toBelow.push(at)
    })
    return {
      lane: Math.min(lane, MAX_LANES - 1),
      isMerge: commit.parents.length > 1,
      through: cap(through),
      fromAbove: cap(fromAbove),
      toBelow: cap(toBelow),
    }
  })
}

/** How many lanes a laid-out list uses, so every row leaves the same room. */
export const lanesUsed = (rows: readonly GraphRow[]): number =>
  rows.reduce((max, row) => Math.max(max, row.lane, ...row.through, ...row.fromAbove, ...row.toBelow), -1) + 1
