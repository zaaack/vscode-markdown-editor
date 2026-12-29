/**
 * Finds where the comments of Sidemark were in an older version of the file. They only have a place in
 * the current one, and none anymore once their words were rewritten: the older version still has them.
 */

import { Change, compareLines, samePairs, translateLine } from './line-diff'
import { splitWords } from './word-diff'

/** What is used of a comment. Its lines start from 1 */
export interface PlacedComment {
  id?: string
  reply_to?: string
  line?: number
  end_line?: number
  start_column?: number
  end_column?: number
  selected_text?: string
  /** The words that Sidemark follows now, when they are not `selected_text` anymore */
  anchored_text?: string
  x_reanchor_status?: string
  resolved?: boolean
  /** Ours: the words are gone, but its status does not tell it. See `hideLostStatus` */
  vmd_lost?: boolean
}

const withoutReturns = (text: string) => text.replace(/\r\n?/g, '\n')
/** Whole lines are selected with the end of the last one */
const wordsOf = (text = '') => withoutReturns(text).replace(/\n+$/, '')

/** Under this many words, their letters are compared */
const fewWords = 4

const countSame = (a: string[], b: string[]) => (samePairs(a, b, a.length + b.length) || []).length

/**
 * Whether most of `text` is still at its place: a word that is being corrected is not lost. `inside` is
 * what is there now, and `around` the whole lines.
 */
function isAlike(text: string, inside: string, around: string): boolean {
  const words = splitWords(text).map((word) => word.text)
  if (words.length >= fewWords) return countSame(words, splitWords(around).map((word) => word.text)) * 2 >= words.length
  return countSame([...text], [...inside]) * 4 >= text.length + inside.length
}

/** Whether the words of `comment` are not at its place in `lines` anymore. */
export function isMisplaced(comment: PlacedComment, lines: string[]): boolean {
  const { line, end_line, start_column, end_column } = comment
  const texts = [comment.selected_text, comment.anchored_text].map(wordsOf).filter((text) => text.trim())
  if (!texts.length || !line) return false
  const first = line - 1
  const isIn = (text: string) => lines.slice(first, first + text.split('\n').length).join('\n').includes(text)
  if (texts.some(isIn)) return false
  const inside = lines.slice(first, end_line ?? line)
  if (start_column != null && end_column != null && inside.length) {
    inside[inside.length - 1] = inside[inside.length - 1].slice(0, end_column)
    inside[0] = inside[0].slice(start_column)
  }
  const around = lines.slice(first, end_line ?? line).join('\n')
  return !texts.some((text) => isAlike(text, wordsOf(inside.join('\n')), around))
}

/**
 * Tells which comments have lost their words. Sidemark nearly never does: when it does not find them, it
 * keeps the comment on the line with the same number.
 * See https://github.com/wictorwilen/MRSF/issues/43
 *
 * This is the only status that is not the one of Sidemark. The comments `inOlder` keep theirs: their words
 * are in the older version of a diff, which is where to look.
 */
export function markLost<T extends PlacedComment>(comments: T[], text: string, inOlder: T[] = []): T[] {
  const now = withoutReturns(text)
  const lines = now.split('\n')
  const found = new Set(inOlder.map(({ id }) => id).filter(Boolean))
  return comments.map((comment) =>
    // They may only have moved: Sidemark will find them
    !comment.reply_to && !found.has(comment.id) && isMisplaced(comment, lines) && !now.includes(wordsOf(comment.selected_text))
      ? { ...comment, x_reanchor_status: 'orphaned' }
      : comment)
}

/**
 * Sidemark shows a lost comment as such, even if it is resolved. But then, it does not matter that its
 * words are gone: only the editor needs to know, not to outline what is at their place.
 */
export function hideLostStatus<T extends PlacedComment>(comments: T[]): T[] {
  return comments.map((comment) =>
    comment.resolved && comment.x_reanchor_status === 'orphaned'
      ? { ...comment, x_reanchor_status: undefined, vmd_lost: true }
      : comment)
}

/** Where `words` start in `text`, from 0. */
function findAll(text: string, words: string): { line: number; column: number }[] {
  const found: { line: number; column: number }[] = []
  let [line, lineStart] = [0, 0]
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    for (let next = text.indexOf('\n', lineStart); next >= 0 && next < at; next = text.indexOf('\n', lineStart)) {
      line++
      lineStart = next + 1
    }
    found.push({ line, column: at - lineStart })
  }
  return found
}

/** The lines of the older version that `line` comes from. */
function originOf(line: number, changes: Change[]): { start: number; end: number } {
  const change = changes.find(({ modifiedStart, modifiedEnd }) => line >= modifiedStart && line < modifiedEnd)
  if (change) return { start: change.originalStart, end: change.originalEnd }
  const start = translateLine(line, changes, 'modified')
  return { start, end: start + 1 }
}

/** The comments whose words are in `older`, placed there, with their replies. `current` is the text of the file. */
export function placeInOlder<T extends PlacedComment>(comments: T[], current: string, older: string): T[] {
  const [now, before] = [withoutReturns(current), withoutReturns(older)]
  const lines = now.split('\n')
  const changes = compareLines(before.split('\n'), lines)
  const placed = comments.flatMap((comment) => {
    const words = wordsOf(comment.selected_text)
    if (comment.reply_to || !words.trim() || !comment.line) return []
    const line = comment.line - 1
    const isThere = !isMisplaced(comment, lines)
    const origin = originOf(line, changes)
    let places = findAll(before, words)
    // The same words elsewhere are not the ones of this comment, such as in a paragraph that was added
    if (isThere) places = places.filter((place) => place.line >= origin.start && place.line < origin.end)
    // Its line may not have been followed since its words were lost
    const distance = (place: { line: number }) => Math.min(Math.abs(place.line - line), Math.abs(place.line - origin.start))
    const column = comment.start_column ?? 0
    const [place] = places.sort((a, b) =>
      distance(a) - distance(b) || Math.abs(a.column - column) - Math.abs(b.column - column))
    if (!place) return []
    const parts = words.split('\n')
    const last = parts[parts.length - 1].length
    return [{
      ...comment,
      line: place.line + 1,
      end_line: place.line + parts.length,
      start_column: place.column,
      end_column: parts.length > 1 ? last : place.column + last,
    }]
  })
  const ids = new Set(placed.map(({ id }) => id))
  return [...placed, ...comments.filter(({ reply_to }) => reply_to && ids.has(reply_to))]
}
