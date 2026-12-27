/** Finds, among the lines that changed, those that are two versions of the same line. */

import { Change, samePairs } from './line-diff'
import { isBlank, isPlain, splitWords } from './text-parts'

/** Beyond this many pairs of lines to compare, the changes are left as they are, to stay fast. */
const maxPairs = 10000
/** From 0, no word in common, to 1. Below this, a line is not a new version of the other one. */
const minLikeness = 0.5

/** A paragraph is searched in at most this many ones that follow each other. */
const maxParts = 8
/** Beyond this, the paragraphs that were split are not searched any more, to stay fast. */
const maxTries = 60
const maxWords = 2000

type Words = Map<string, number>

const listWords = (text: string) => splitWords(text).map((word) => word.text).filter((word) => /[\p{L}\p{N}]/u.test(word))
function countWords(list: string[]): Words {
  const words: Words = new Map()
  for (const word of list) words.set(word, (words.get(word) || 0) + 1)
  return words
}
const wordsOf = (line: string) => countWords(listWords(line))
const countOf = (words: Words) => [...words.values()].reduce((sum, count) => sum + count, 0)

function countCommon(a: Words, b: Words): number {
  let common = 0
  for (const [word, count] of a) common += Math.min(count, b.get(word) || 0)
  return common
}
function likeness(a: Words, b: Words): number {
  const common = countCommon(a, b)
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

/** A paragraph, an item, a heading... or the part of it that changed */
interface Block {
  start: number
  end: number
  list: string[]
  words: Words
}
function blocksOf(lines: string[], start: number, end: number): Block[] {
  const ranges: { start: number; end: number }[] = []
  for (let line = start; line < end; line++) {
    if (isBlank(lines[line])) continue
    const last = ranges[ranges.length - 1]
    if (last?.end === line && isPlain(lines[line])) last.end++
    else ranges.push({ start: line, end: line + 1 })
  }
  return ranges.map((range) => {
    const list = listWords(lines.slice(range.start, range.end).join('\n'))
    return { ...range, list, words: countWords(list) }
  })
}

/** A block of one side, and those from `first` to `last` that it became in the other one. */
interface Split {
  block: Block
  first: Block
  last: Block
  common: number
}

/** How many words `block` shares with `parts`, in order, if each end of `parts` comes from it. */
function commonWith(block: Block, parts: Block[]): number {
  const pairs = samePairs(block.list, parts.flatMap(({ list }) => list), maxWords) || []
  let [from, common, size] = [0, 0, block.list.length]
  for (const [i, { list }] of parts.entries()) {
    const own = pairs.filter(([, at]) => at >= from && at < from + list.length)
    from += list.length
    let [run, longest] = [0, 0]
    own.forEach(([x, y], j) => {
      run = j && own[j - 1][0] === x - 1 && own[j - 1][1] === y - 1 ? run + 1 : 1
      longest = Math.max(longest, run)
    })
    // A few common words, here and there, are in any text
    const isPart = own.length >= list.length * minLikeness && longest >= Math.min(3, Math.ceil(list.length / 2))
    if (isPart) {
      common += own.length
      size += list.length
    } else if (!i || i === parts.length - 1) return 0
  }
  return (2 * common) / size >= minLikeness ? common : 0
}

/** The blocks that were split by empty lines: `lines` are those of `parts`. */
function findSplits(blocks: Block[], parts: Block[], lines: string[]): Split[] {
  const found: Split[] = []
  let tries = 0
  for (const block of blocks) {
    if (block.list.length < 2 || block.list.length > maxWords) continue
    const shared = parts.map(({ words }) => countCommon(block.words, words))
    const most = Math.max(0, ...shared)
    /** Those that have enough of its words, and are not rather another block that changed */
    const mayBePart = parts.map(({ words, list }, i) => shared[i] > 0 && shared[i] >= list.length * minLikeness &&
      !blocks.some((other) => other !== block && likeness(other.words, words) >= shared[i] / list.length))
    let best: Split | undefined
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; mayBePart[i] && j < parts.length && j < i + maxParts; j++) {
        if (!mayBePart[j] || !isPlain(lines[parts[j].start]) || !isBlank(lines[parts[j].start - 1])) continue
        const all = parts.slice(i, j + 1)
        const list = all.flatMap((part) => part.list)
        // One of them has as many of its words as all of them
        if (list.length > maxWords || countCommon(block.words, countWords(list)) <= Math.max(most, best?.common || 0)) continue
        if (++tries > maxTries) return found
        const common = commonWith(block, all)
        if (common > (best?.common || 0)) best = { block, first: parts[i], last: parts[j], common }
      }
    }
    if (best) found.push(best)
  }
  return found
}

/** The paragraphs that were split, or joined, in a group: each one is a change of its own. */
function splitParagraphs(original: string[], modified: string[], group: Change): Change[] {
  const a = blocksOf(original, group.originalStart, group.originalEnd)
  const b = blocksOf(modified, group.modifiedStart, group.modifiedEnd)
  const all = [
    ...findSplits(a, b, modified).map(({ block, first, last, common }) => ({
      common,
      change: { originalStart: block.start, originalEnd: block.end, modifiedStart: first.start, modifiedEnd: last.end },
    })),
    ...findSplits(b, a, original).map(({ block, first, last, common }) => ({
      common,
      change: { originalStart: first.start, originalEnd: last.end, modifiedStart: block.start, modifiedEnd: block.end },
    })),
  ].sort((x, y) => y.common - x.common)
  const isBefore = (x: Change, y: Change) => x.originalEnd <= y.originalStart && x.modifiedEnd <= y.modifiedStart
  const kept: Change[] = []
  for (const { change } of all) {
    if (kept.every((other) => isBefore(change, other) || isBefore(other, change))) kept.push(change)
  }
  return kept.sort((x, y) => x.originalStart - y.originalStart)
}

const sizeOf = ({ originalStart, originalEnd, modifiedStart, modifiedEnd }: Change) =>
  [originalEnd - originalStart, modifiedEnd - modifiedStart]

/**
 * Puts the lines that were only modified in front of their other version, when lines were added or
 * removed beside them. Changes with only empty lines between them are seen together: these lines
 * may have been paired by chance. A paragraph is never cut, but one that became several ones, or the
 * opposite, is a single change with all of them.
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
  const result: Change[] = []
  let { originalStart, modifiedStart } = group
  for (const change of splitParagraphs(original, modified, group)) {
    const before = { originalStart, originalEnd: change.originalStart, modifiedStart, modifiedEnd: change.modifiedStart }
    result.push(...pairGroup(original, modified, before), change)
    ;[originalStart, modifiedStart] = [change.originalEnd, change.modifiedEnd]
  }
  return [...result, ...pairGroup(original, modified, { ...group, originalStart, modifiedStart })]
}

function pairGroup(original: string[], modified: string[], group: Change): Change[] {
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
