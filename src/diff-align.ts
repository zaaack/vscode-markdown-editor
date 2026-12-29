/** Finds the empty spaces that keep the two sides of a diff at the same height. */

import { Change } from './line-diff'

/** What a side measures: the height of the start of its blocks, by line, and the one of its end. */
export interface Layout {
  tops: [line: number, y: number][]
  /** Undefined while the end of a long text is not loaded */
  end?: number
}
/** The heights to add before some lines, and at the end. */
export interface Spaces {
  before: [line: number, height: number][]
  end: number
}

/** Tells which line of the modified text goes with a line of the original, if there is one. */
function pairLines(changes: Change[]) {
  let next = 0
  let shift = 0
  /** To call with lines that only grow */
  return (line: number): number | undefined => {
    while (next < changes.length && changes[next].originalEnd <= line) {
      const { originalEnd, modifiedEnd } = changes[next++]
      shift = modifiedEnd - originalEnd
    }
    const change = changes[next]
    if (!change || line < change.originalStart) return line + shift
    const size = change.modifiedEnd - change.modifiedStart
    if (!size) return undefined
    if (size === change.originalEnd - change.originalStart || line === change.originalStart) {
      return change.modifiedStart + line - change.originalStart
    }
  }
}

export function alignSides(changes: Change[], original: Layout, modified: Layout) {
  const spaces: { original: Spaces; modified: Spaces } = {
    original: { before: [], end: 0 },
    modified: { before: [], end: 0 },
  }
  const modifiedTops = new Map(modified.tops)
  const pairOf = pairLines(changes)
  /** What was added so far on each side */
  let [inOriginal, inModified] = [0, 0]
  /** Heights that only grow, whatever was measured */
  let [lastOriginal, lastModified] = [-Infinity, -Infinity]
  for (const [line, y] of original.tops) {
    const pair = pairOf(line)
    const other = pair === undefined ? undefined : modifiedTops.get(pair)
    if (other === undefined || y < lastOriginal || other < lastModified) continue
    ;[lastOriginal, lastModified] = [y, other]
    const gap = other + inModified - (y + inOriginal)
    // Less than a pixel is kept for the next block
    if (Math.abs(gap) < 1) continue
    if (gap > 0) {
      spaces.original.before.push([line, gap])
      inOriginal += gap
    } else {
      spaces.modified.before.push([pair!, -gap])
      inModified -= gap
    }
  }
  if (original.end === undefined || modified.end === undefined) return spaces
  const gap = modified.end + inModified - (original.end + inOriginal)
  if (gap > 0) spaces.original.end = gap
  else if (gap < 0) spaces.modified.end = -gap
  return spaces
}
