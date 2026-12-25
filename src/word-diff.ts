/** Finds the words that differ inside the lines that changed. Also used by the webview. */

import { Change, samePairs, Side } from './line-diff'

export interface Word {
  text: string
  /** Line of the document, from 0 */
  line: number
  isChanged: boolean
}

/** Beyond this many different words, the lines are shown as changed as a whole. */
export const maxDistance = 400
const maxWords = 5000

// In some languages nothing separates the words: each character is on its own
const alone = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]'
const wordPattern = new RegExp(`${alone}|(?:(?!${alone})[\\p{L}\\p{M}\\p{N}_])+|[^\\s\\u200b]`, 'gu')

/** The words of `text`, and each other character but the spaces, with their places. */
export const splitWords = (text: string): { text: string; start: number }[] =>
  Array.from(text.matchAll(wordPattern), ({ 0: word, index }) => ({ text: word, start: index! }))

const read = (lines: string[], start: number, end: number): Word[] =>
  lines.slice(start, end).flatMap((text, i) =>
    splitWords(text).map((word) => ({ text: word.text, line: start + i, isChanged: true })))

const quotePrefix = /^\s*(?:>\s?)*\s*/
const itemStart = /^(?:[-*+]|\d+[.)])\s/
/** What starts another block, or ends one */
const blockStart = /^(?:#{1,6}\s|\||`{3}|~{3}|<|\$\$|\[[^\]]+\]:|(?:=+|-+|[*_]{3,})\s*$)/

const isItem = (line = '') => itemStart.test(line.replace(quotePrefix, ''))
/** Whether `line` may be the rest of the paragraph of the line above. */
function isPlain(line = '') {
  const text = line.replace(quotePrefix, '')
  return !!text.trim() && !itemStart.test(text) && !blockStart.test(text)
}

/**
 * For lines that are only in one side, but inside a paragraph (or an item) that both have: the
 * words of this paragraph. In the other side, none of them is changed.
 */
function wordsAround(original: string[], modified: string[], change: Change): Record<Side, Word[]> | undefined {
  let { originalStart: aStart, originalEnd: aEnd, modifiedStart: bStart, modifiedEnd: bEnd } = change
  if (aStart < aEnd && bStart < bEnd) return
  const own = [...original.slice(aStart, aEnd), ...modified.slice(bStart, bEnd)]
  if (!own.every(isPlain)) return
  const isSame = (a: number, b: number) => a >= 0 && b >= 0 && a < original.length && original[a] === modified[b]
  while (isSame(aStart - 1, bStart - 1) && isPlain(original[aStart - 1])) {
    aStart--
    bStart--
  }
  if (isSame(aStart - 1, bStart - 1) && isItem(original[aStart - 1])) {
    aStart--
    bStart--
  }
  while (isSame(aEnd, bEnd) && isPlain(original[aEnd])) {
    aEnd++
    bEnd++
  }
  if (aEnd - aStart > maxWords || bEnd - bStart > maxWords) return
  const mark = (words: Word[], start: number, end: number) =>
    words.map((word) => ({ ...word, isChanged: word.line >= start && word.line < end }))
  const a = mark(read(original, aStart, aEnd), change.originalStart, change.originalEnd)
  const b = mark(read(modified, bStart, bEnd), change.modifiedStart, change.modifiedEnd)
  return a.length && b.length ? { original: a, modified: b } : undefined
}

/**
 * The words of both sides of a change. Undefined when there is nothing to tell apart: a side is
 * empty (unless `wordsAround` finds a paragraph), all is different, or only spaces differ.
 */
export function diffWords(original: string[], modified: string[], change: Change): Record<Side, Word[]> | undefined {
  const a = read(original, change.originalStart, change.originalEnd)
  const b = read(modified, change.modifiedStart, change.modifiedEnd)
  if (!a.length || !b.length) return wordsAround(original, modified, change)
  if (a.length + b.length > maxWords) return
  const pairs = samePairs(a.map(({ text }) => text), b.map(({ text }) => text), maxDistance)
  if (!pairs?.length || (pairs.length === a.length && pairs.length === b.length)) return
  for (const [x, y] of pairs) a[x].isChanged = b[y].isChanged = false
  return { original: a, modified: b }
}
