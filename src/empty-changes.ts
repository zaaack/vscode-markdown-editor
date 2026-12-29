/** Finds the empty lines that were added or deleted, but not those that only separate two blocks. */

import { Change, rangesOf, Side } from './line-diff'
import { isBlank, isInParagraph } from './text-parts'

export interface EmptyLines {
  start: number
  end: number
}

/** A text ends with a line feed: there is no line after it. */
const endOf = (lines: string[]) => (lines[lines.length - 1] === '' ? lines.length - 1 : lines.length)

/** The empty lines on both sides of `at`. */
function emptyAround(lines: string[], at: number): number {
  let [start, end] = [at, at]
  while (start > 0 && isBlank(lines[start - 1])) start--
  while (end < endOf(lines) && isBlank(lines[end])) end++
  return Math.max(0, end - start)
}

/**
 * The empty lines of `side` that changed, where there are more than what separates two blocks, and
 * more than in the other side. A single one counts too, if nothing else changed there.
 */
export function emptyLinesOf(original: string[], modified: string[], change: Change, side: Side): EmptyLines[] {
  const [lines, other] = side === 'original' ? [original, modified] : [modified, original]
  const [{ start, end: rangeEnd }] = rangesOf([change], side)
  const [others] = rangesOf([change], side === 'original' ? 'modified' : 'original')
  const last = endOf(lines)
  const end = Math.min(rangeEnd, last)
  const isAlone = others.start === others.end && lines.slice(start, end).every(isBlank) &&
    !isInParagraph(other, others.start)
  const result: EmptyLines[] = []
  for (let line = start; line < end; line++) {
    if (!isBlank(lines[line])) continue
    const from = line
    while (line + 1 < end && isBlank(lines[line + 1])) line++
    const inOther = Math.max(
      isAlone ? 0 : 1,
      from === start ? emptyAround(other, others.start) : 0,
      line + 1 === end ? emptyAround(other, others.end) : 0,
    )
    if (emptyAround(lines, from) > inOther) result.push({ start: from, end: line + 1 })
  }
  return result
}
