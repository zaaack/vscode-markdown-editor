/** Finds the lines that differ between two versions of a text. */

import { ignoreTablePadding } from './table-lines'

/** Lines `start` to `end` (excluded) of the original became those of the modified text. */
export interface Change {
  originalStart: number
  originalEnd: number
  modifiedStart: number
  modifiedEnd: number
}
export type Side = 'original' | 'modified'

/** Beyond this many different lines, what differs is shown as a single change, to stay fast. */
const maxDistance = 2000

export const linesOf = (text: string) => ignoreTablePadding(text.split(/\r\n|\r|\n/))

/**
 * Pairs of texts (lines or words) that are the same, in order (Myers' algorithm). Undefined beyond
 * `max` differences, to stay fast.
 */
export function samePairs(a: string[], b: string[], max: number): [number, number][] | undefined {
  const furthest = new Map([[1, 0]])
  const history: Map<number, number>[] = []
  for (let distance = 0; distance <= Math.min(a.length + b.length, max); distance++) {
    const before = new Map<number, number>()
    for (let k = -distance - 1; k <= distance + 1; k++) if (furthest.has(k)) before.set(k, furthest.get(k)!)
    history.push(before)
    for (let k = -distance; k <= distance; k += 2) {
      const isDown = k === -distance || (k !== distance && furthest.get(k - 1)! < furthest.get(k + 1)!)
      let x = isDown ? furthest.get(k + 1)! : furthest.get(k - 1)! + 1
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++
      furthest.set(k, x)
      if (x >= a.length && x - k >= b.length) return readBack(history, a.length, b.length)
    }
  }
}

function readBack(history: Map<number, number>[], x: number, y: number): [number, number][] {
  const pairs: [number, number][] = []
  for (let distance = history.length - 1; distance >= 0; distance--) {
    const furthest = history[distance]
    const k = x - y
    const isDown = k === -distance || (k !== distance && furthest.get(k - 1)! < furthest.get(k + 1)!)
    const previousX = distance ? furthest.get(isDown ? k + 1 : k - 1)! : 0
    const previousY = distance ? previousX - (isDown ? k + 1 : k - 1) : 0
    while (x > previousX && y > previousY) pairs.unshift([--x, --y])
    ;[x, y] = [previousX, previousY]
  }
  return pairs
}

export function diffLines(original: string, modified: string): Change[] {
  const a = linesOf(original)
  const b = linesOf(modified)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const pairs = samePairs(a.slice(start, a.length - end), b.slice(start, b.length - end), maxDistance) || []
  const changes: Change[] = []
  let [originalStart, modifiedStart] = [start, start]
  const last: [number, number] = [a.length - end - start, b.length - end - start]
  for (const [x, y] of [...pairs, last]) {
    const [originalEnd, modifiedEnd] = [x + start, y + start]
    if (originalEnd > originalStart || modifiedEnd > modifiedStart) {
      changes.push({ originalStart, originalEnd, modifiedStart, modifiedEnd })
    }
    ;[originalStart, modifiedStart] = [originalEnd + 1, modifiedEnd + 1]
  }
  return changes
}

/** The changed lines of one side. A range is empty where the other side has more lines. */
export const rangesOf = (changes: Change[], side: Side) =>
  changes.map((change) =>
    side === 'original'
      ? { start: change.originalStart, end: change.originalEnd }
      : { start: change.modifiedStart, end: change.modifiedEnd }
  )

/** The place in the other version of `line` (with decimals) of the `from` side. */
export function translateLine(line: number, changes: Change[], from: Side): number {
  const own = rangesOf(changes, from)
  const other = rangesOf(changes, from === 'original' ? 'modified' : 'original')
  let shift = 0
  for (let i = 0; i < own.length && own[i].start <= line; i++) {
    if (line < own[i].end) {
      const progress = (line - own[i].start) / (own[i].end - own[i].start)
      return other[i].start + progress * (other[i].end - other[i].start)
    }
    shift = other[i].end - own[i].end
  }
  return line + shift
}
