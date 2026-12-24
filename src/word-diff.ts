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

/**
 * The words of both sides of a change. Undefined when there is nothing to tell apart: a side is
 * empty, all is different, or only spaces differ.
 */
export function diffWords(original: string[], modified: string[], change: Change): Record<Side, Word[]> | undefined {
  const read = (lines: string[], start: number, end: number): Word[] =>
    lines.slice(start, end).flatMap((text, i) =>
      splitWords(text).map((word) => ({ text: word.text, line: start + i, isChanged: true })))
  const a = read(original, change.originalStart, change.originalEnd)
  const b = read(modified, change.modifiedStart, change.modifiedEnd)
  if (!a.length || !b.length || a.length + b.length > maxWords) return
  const pairs = samePairs(a.map(({ text }) => text), b.map(({ text }) => text), maxDistance)
  if (!pairs?.length || (pairs.length === a.length && pairs.length === b.length)) return
  for (const [x, y] of pairs) a[x].isChanged = b[y].isChanged = false
  return { original: a, modified: b }
}
