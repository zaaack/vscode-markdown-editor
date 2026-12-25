/** Finds, among the lines that changed, those that are two versions of the same line. */

import { Change } from './line-diff'
import { isBlank, isPlain, splitWords } from './text-parts'

/** Beyond this many pairs of lines to compare, the changes are left as they are, to stay fast. */
const maxPairs = 10000
/** From 0, no word in common, to 1. Below this, a line is not a new version of the other one. */
const minLikeness = 0.5

type Words = Map<string, number>

function wordsOf(line: string): Words {
  const words: Words = new Map()
  for (const { text } of splitWords(line)) {
    if (/[\p{L}\p{N}]/u.test(text)) words.set(text, (words.get(text) || 0) + 1)
  }
  return words
}
const countOf = (words: Words) => [...words.values()].reduce((sum, count) => sum + count, 0)

function likeness(a: Words, b: Words): number {
  let common = 0
  for (const [word, count] of a) common += Math.min(count, b.get(word) || 0)
  return common ? (2 * common) / (countOf(a) + countOf(b)) : 0
}

/** The lines that go together, in order, with the most in common. */
function pairLines(a: string[], b: string[]): [number, number][] {
  const [aWords, bWords] = [a.map(wordsOf), b.map(wordsOf)]
  const like = a.map((x, i) => b.map((y, j) => {
    if (x === y) return isBlank(x) ? 0.1 : 1
    const found = likeness(aWords[i], bWords[j])
    return found >= minLikeness ? found : 0
  }))
  // Best sum for the lines from x and from y
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  const withPair = (x: number, y: number) => (like[x][y] ? like[x][y] + best[x + 1][y + 1] : 0)
  for (let x = a.length - 1; x >= 0; x--) {
    for (let y = b.length - 1; y >= 0; y--) best[x][y] = Math.max(best[x + 1][y], best[x][y + 1], withPair(x, y))
  }
  const pairs: [number, number][] = []
  for (let x = 0, y = 0; x < a.length && y < b.length && best[x][y]; ) {
    if (withPair(x, y) === best[x][y]) pairs.push([x++, y++])
    else if (best[x + 1][y] === best[x][y]) x++
    else y++
  }
  return pairs
}

const sizeOf = ({ originalStart, originalEnd, modifiedStart, modifiedEnd }: Change) =>
  [originalEnd - originalStart, modifiedEnd - modifiedStart]

/**
 * Puts the lines that were only modified in front of their other version, when lines were added or
 * removed beside them. Changes with only empty lines between them are seen together: these lines
 * may have been paired by chance. A paragraph is never split.
 */
export function splitChanges(original: string[], modified: string[], changes: Change[]): Change[] {
  const groups: Change[] = []
  let count = 0
  for (const change of changes) {
    const last = groups[groups.length - 1]
    const joined = last && { ...last, originalEnd: change.originalEnd, modifiedEnd: change.modifiedEnd }
    const [aSize, bSize] = joined ? sizeOf(joined) : [0, 0]
    const isNear = joined && original.slice(last.originalEnd, change.originalStart).every(isBlank)
    if (isNear && aSize * bSize <= maxPairs) groups[groups.length - 1] = joined
    else groups.push(change)
  }
  return groups.flatMap((group) => {
    const own: Change[] = []
    for (; count < changes.length && changes[count].originalEnd <= group.originalEnd &&
      changes[count].modifiedEnd <= group.modifiedEnd; count++) own.push(changes[count])
    const [aSize, bSize] = sizeOf(group)
    return aSize && bSize && aSize + bSize > 2 && aSize * bSize <= maxPairs ? splitGroup(original, modified, group) : own
  })
}

function splitGroup(original: string[], modified: string[], group: Change): Change[] {
  const { originalStart, originalEnd, modifiedStart, modifiedEnd } = group
  const [aSize, bSize] = sizeOf(group)
  const startsBlock = (lines: string[], at: number) => !isPlain(lines[at]) || isBlank(lines[at - 1])
  const pairs = pairLines(original.slice(originalStart, originalEnd), modified.slice(modifiedStart, modifiedEnd))
  const result: Change[] = []
  let [a, b] = [originalStart, modifiedStart]
  const endAt = (x: number, y: number) => {
    if (x > a || y > b) result.push({ originalStart: a, originalEnd: x, modifiedStart: b, modifiedEnd: y })
    ;[a, b] = [x, y]
  }
  const cutAt = (x: number, y: number) => {
    if (startsBlock(original, x) && startsBlock(modified, y)) endAt(x, y)
  }
  pairs.forEach(([x, y], i) => {
    const [atX, atY] = [originalStart + x, modifiedStart + y]
    if (original[atX] === modified[atY]) {
      endAt(atX, atY)
      ;[a, b] = [atX + 1, atY + 1]
      return
    }
    const [beforeX, beforeY] = i ? pairs[i - 1] : [-1, -1]
    const [nextX, nextY] = pairs[i + 1] || [aSize, bSize]
    // As many lines on both sides are already in front of each other
    if (x - beforeX !== y - beforeY) cutAt(atX, atY)
    if (nextX - x !== nextY - y) cutAt(atX + 1, atY + 1)
  })
  endAt(originalEnd, modifiedEnd)
  return result
}
