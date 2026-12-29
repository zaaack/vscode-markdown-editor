/**
 * Finds the words that changed in the text of a block. The extension compares the sources, which
 * also have syntax that the editor hides: each word is searched, in order, in what is rendered.
 */

import { alertTitleOf } from './alerts'
import { samePairs } from '../../src/line-diff'
import { maxDistance, splitWords, Word } from '../../src/word-diff'

export type { Word }

export interface FoundWords {
  /** For each group of words that changed, where each word is: nowhere if it is not in the page */
  changed: Range[][][]
  /** What was typed since the sources were compared */
  added: Range[]
}
export interface Place {
  top: number
  bottom: number
  left: number
  right: number
}
export interface RenderedWord {
  text: string
  /** One for each text node that has a part of the word, without its first and last characters if asked */
  ranges: (skipStart?: number, skipEnd?: number) => Range[]
}

/** Texts that are not in the source */
const ignoredSelector = '.katex, svg, style, script, [data-html-result]'
/** Blocks that have their own words when they are in one of these */
const nestedSelector = 'ul, ol, p, pre, table, blockquote, div, details'
const textBlockSelector = 'h1, h2, h3, h4, h5, h6, p, li, summary'
const previewSelector = '.vditor-ir__preview, .vditor-wysiwyg__preview'

const isWord = (text: string) => /[\p{L}\p{N}]/u.test(text)

function readRendered(block: HTMLElement, isSkipped = (_: Element) => false): RenderedWord[] {
  const isTextBlock = block.matches(textBlockSelector)
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    node instanceof Element &&
      (node.matches(ignoredSelector) || isSkipped(node) || (isTextBlock && node.matches(nestedSelector)))
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT
  )
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (!(node instanceof Text)) continue
    // The browser may split a text where one types
    if (nodes.length && node.previousSibling !== nodes[nodes.length - 1].node) text += '\n'
    nodes.push({ node, start: text.length })
    text += node.data
  }
  let first = 0
  return splitWords(text).map(({ text: word, start }) => {
    const end = start + word.length
    while (nodes[first + 1]?.start <= start) first++
    const from = first
    const ranges = (skipStart = 0, skipEnd = 0) => {
      const result: Range[] = []
      const [wordStart, wordEnd] = [start + skipStart, end - skipEnd]
      for (let i = from; i < nodes.length && nodes[i].start < wordEnd; i++) {
        const { node, start: at } = nodes[i]
        const range = document.createRange()
        if (at + node.length <= wordStart) continue
        range.setStart(node, Math.max(0, wordStart - at))
        range.setEnd(node, Math.min(node.length, wordEnd - at))
        if (!range.collapsed) result.push(range)
      }
      return result
    }
    return { text: word, ranges }
  })
}

/** The type of an alert, `[!NOTE]`: it is not a part of its text. */
const isAlertType = (words: Word[], i: number) =>
  words[i - 2]?.text === '[' && words[i - 1].text === '!' && words[i + 1]?.text === ']'

/** The words of a block before it changes. */
export const readWords = (block: HTMLElement): Word[] =>
  readRendered(block).map(({ text }) => ({ text, line: 0, isChanged: false }))

/** Beyond this share of words that changed, the few others are most often there by chance */
const maxChanged = 0.6
/** Unless the text still starts or ends with this many of the same words */
const minKept = 3

/** Whether too few words are the same for the others to be shown one by one. */
function isRewritten(words: Word[]): boolean {
  const real = words.filter(({ text }, i) => isWord(text) && !isAlertType(words, i))
  const isKept = (part: Word[]) => part.length === minKept && part.every(({ isChanged }) => !isChanged)
  return real.filter(({ isChanged }) => isChanged).length > real.length * maxChanged &&
    !isKept(real.slice(0, minKept)) && !isKept(real.slice(-minKept))
}

/** Code has a source and a preview: only one of them is shown. */
export function readParts(block: HTMLElement): RenderedWord[][] {
  const preview = [...block.children].find((child) => child.matches(previewSelector)) as HTMLElement
  return preview
    ? [readRendered(block, (element) => element === preview), readRendered(preview)]
    : [readRendered(block)]
}

/** The words of the source of a block, where those from `first` to `last` are to be found. */
interface Selected {
  words: string[]
  first: number
  last: number
  /** Characters to leave out in the first word and in the last one */
  skipStart: number
  skipEnd: number
}

/**
 * Where the selected words of `block` are, with all that is between them: what was just typed may
 * not be in `words` yet.
 */
export function rangesBetween(block: HTMLElement, { words, first, last, skipStart, skipEnd }: Selected): Range[] {
  return readParts(block).flatMap((rendered) => {
    const pairs = samePairs(words, rendered.map(({ text }) => text), maxDistance)
    if (!pairs?.length) return []
    const start = pairs.find(([from]) => from >= first)
    const end = pairs.findLast(([from]) => from <= last)
    // None of them is there, but one may be changing: it is between those around it
    const from = start?.[0] === first ? start[1] : (pairs.findLast(([at]) => at < first)?.[1] ?? -1) + 1
    const to = end?.[0] === last ? end[1] : (pairs.find(([at]) => at > last)?.[1] ?? rendered.length) - 1
    return rendered.slice(from, to + 1).flatMap(({ ranges }, i) =>
      ranges(i || start?.[0] !== first ? 0 : skipStart, from + i < to || end?.[0] !== last ? 0 : skipEnd))
  })
}

/**
 * Finds `words`, those of the source of `block`: only the lines of a change, in a paragraph that has
 * others. `before` is all that the block had before one typed in it: what is not there was added
 * since. Undefined when it is clearer to show the whole block as changed.
 */
export function findWords(block: HTMLElement, words: Word[], before?: Word[]): FoundWords | undefined {
  if (!words.length || isRewritten(words)) return
  const parts = readParts(block)
  const ranges: Range[][] = words.map(() => [])
  const added: Range[] = []
  let isFound = false
  for (const rendered of parts) {
    const pairWith = (all: Word[]) => samePairs(all.map(({ text }) => text), rendered.map(({ text }) => text), maxDistance)
    const pairs = pairWith(words)
    // The block is not the one of these words any more: lines were added before it
    if (!pairs || pairs.length < Math.min(words.length, rendered.length) * 0.4) continue
    const kept = before && before !== words ? pairWith(before) : pairs
    if (!kept) continue
    isFound = true
    const known = new Set([...pairs, ...kept].map(([, at]) => at))
    for (const [from, to] of pairs) if (words[from].isChanged) ranges[from].push(...rendered[to].ranges())
    if (before) rendered.forEach((word, i) => known.has(i) || added.push(...word.ranges()))
  }
  if (!isFound) return
  // The syntax around a new word (bold, link) is seen with it
  const changed: Range[][][] = []
  words.forEach((word, i) => {
    if (!word.isChanged) return
    if (!words[i - 1]?.isChanged) changed.push([])
    changed[changed.length - 1].push(ranges[i])
  })
  return { changed, added }
}

/** Sources that are hidden, except when they are open: what they give is shown after them */
const sourceSelector = 'code[data-type="math-inline"], code[data-type="html-entity"], [data-type="math-block"] > pre'

/** The formula or the character that is shown instead of `element`, if it is in a source that is hidden. */
function resultOf(element: Element): Element | undefined {
  const source = element.closest(sourceSelector)
  const result = source?.nextElementSibling
  if (!result?.matches(previewSelector)) return
  const { width, height } = source.getBoundingClientRect()
  return width < 1 || height < 1 ? result : undefined
}

/** Where a formula is, line by line: its parts do not have the same height. */
function linesOfResult(result: Element): Place[] {
  const parts = result.querySelectorAll('.katex-html > .base')
  if (!parts.length) return [...result.getClientRects()]
  const lines: Place[] = []
  for (const part of parts) {
    const { top, bottom, left, right } = part.getBoundingClientRect()
    const line = lines[lines.length - 1]
    if (line && left > line.right - 1) {
      Object.assign(line, { top: Math.min(line.top, top), bottom: Math.max(line.bottom, bottom), right })
    } else lines.push({ top, bottom, left, right })
  }
  return lines
}

/** The part of `range` that is on the screen: syntax may be hidden, and long tables and code scroll. */
function placesOf(range: Range): Place[] {
  // The type of an alert is not shown, but its title tells it
  const title = alertTitleOf(range.startContainer, range.startOffset)
  if (title) return [title]
  const source = range.startContainer.parentElement
  const result = source && resultOf(source)
  const shown = result || source
  // A tag that is hidden has no size, but its text still has places, one letter under the other
  const clips = ['.vditor-ir__marker', 'code[data-html-tag]', 'table', 'pre:not(.vditor-reset)']
    .flatMap((selector) => shown?.closest(selector)?.getBoundingClientRect() || [])
  const places: Place[] = result ? linesOfResult(result) : [...range.getClientRects()]
  return places.flatMap(({ top, bottom, left, right }) => {
    for (const clip of clips) {
      left = Math.max(left, clip.left)
      right = Math.min(right, clip.right)
      if (clip.height < 1) return []
    }
    return right - left > 0.5 && bottom > top ? [{ top, bottom, left, right }] : []
  })
}

/** Where the words are on the screen. `isHidden`: a change is not shown there. */
export function drawnWords({ changed, added }: FoundWords): { places: Place[]; isHidden: boolean } {
  const found = changed.map((words) => words.map((ranges) => ranges.flatMap(placesOf)))
  const places = joinPlaces([...found.flat(2), ...added.flatMap(placesOf)])
  return { places, isHidden: found.some((words) => words.every((word) => !word.length)) }
}

/** Where a text that goes on from the first of `ranges` to the last one is on the screen. */
export const drawnRanges = (ranges: Range[]) => joinPlaces(ranges.flatMap(placesOf), 1)

/** `maxGap`: the space between two words that are shown together, compared to their height */
function joinPlaces(found: Place[], maxGap = 0.4): Place[] {
  const places: Place[] = []
  const all = found.sort((a, b) => a.top - b.top || a.left - b.left)
  for (const { top, bottom, left, right } of all) {
    const last = places[places.length - 1]
    // Words that follow each other are a single change
    const isNext = last && Math.abs(last.top - top) < 2 && left - last.right < (bottom - top) * maxGap
    if (isNext) Object.assign(last, { bottom: Math.max(last.bottom, bottom), right: Math.max(last.right, right) })
    else places.push({ top, bottom, left, right })
  }
  return places
}
