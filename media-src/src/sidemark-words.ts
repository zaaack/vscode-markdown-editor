/**
 * Highlights the words that each comment of Sidemark is about, as in the text editor. In the preview,
 * its script puts tags around them, which could end in the file here. So they are drawn over the text.
 */

import { drawnRanges, Place, rangesBetween } from './diff-words'
import { follow, track, Tracked } from './find-again'
import { LineDrawer, LinePlace } from './line-places'
import { ScrollLayer } from './scroll-layer'
import { isMisplaced } from '../../src/older-comments'
import { splitWords } from '../../src/word-diff'

/** What is used of a comment. Its lines start from 1 */
interface SidemarkComment {
  reply_to?: string
  resolved?: boolean
  line?: number
  end_line?: number
  start_column?: number
  end_column?: number
  selected_text?: string
  x_reanchor_status?: string
  /** See `hideLostStatus` */
  vmd_lost?: boolean
}
type Kind = 'open' | 'resolved' | 'orphaned'
interface Position {
  /** From 0 */
  line: number
  column: number
}
interface Words {
  /** The one of the icon */
  kind: Kind
  /** Its words were rewritten: something else is at their place */
  isLost?: boolean
  start: Position
  end: Position
}

/** Where the words of `comment` are in the text, or undefined if it is about whole lines. */
function wordsOf(comment: SidemarkComment, kind: Kind, lines: string[]): Words | undefined {
  const { line, end_line, start_column, end_column, selected_text } = comment
  if (!line || line > lines.length) return
  const first = line - 1
  if (start_column != null && end_column != null) {
    const [start, end] = [{ line: first, column: start_column }, { line: (end_line ?? line) - 1, column: end_column }]
    return end.line > start.line || end.column > start.column ? { kind, start, end } : undefined
  }
  // Written by a tool that only gives the text
  const text = selected_text?.replace(/\r\n?/g, '\n')
  const column = text?.trim() ? lines.slice(first, first + text.split('\n').length).join('\n').indexOf(text) : -1
  if (column < 0 || column > lines[first].length) return
  const parts = text.split('\n')
  const last = parts[parts.length - 1].length
  return {
    kind,
    start: { line: first, column },
    end: { line: first + parts.length - 1, column: parts.length > 1 ? last : column + last },
  }
}

function readComments(data: Element | null, lines: string[]): Words[] {
  if (data?.getAttribute('data-vmd-words') !== 'true') return []
  try {
    const showsResolved = data.getAttribute('data-show-resolved') !== 'false'
    const comments: SidemarkComment[] = JSON.parse(data.getAttribute('data-comments') || '[]')
    const shown = comments.filter(({ reply_to, resolved }) => !reply_to && (showsResolved || !resolved))
    return shown.flatMap((comment) => {
      // As the icon, the same one for all the comments of a line
      const isAlone = shown.filter(({ line }) => line === comment.line).length === 1
      const isOrphaned = comment.x_reanchor_status === 'orphaned'
      const kind = !isAlone ? 'open' : comment.resolved ? 'resolved' : isOrphaned ? 'orphaned' : 'open'
      const words = wordsOf(comment, kind, lines)
      return words ? { ...words, isLost: isOrphaned || comment.vmd_lost || isMisplaced(comment, lines) } : []
    })
  } catch (error) {
    console.warn('The comments of Sidemark cannot be read', error)
    return []
  }
}

/** The words of the lines `start` to `end` (excluded), and which part of them is in `comment`. */
function selectWords(lines: string[], start: number, end: number, comment: Words) {
  const words: string[] = []
  let [first, last, skipStart, skipEnd] = [-1, -1, 0, 0]
  for (let line = start; line < end; line++) {
    const from = line < comment.start.line ? Infinity : line === comment.start.line ? comment.start.column : 0
    const to = line > comment.end.line ? -1 : line === comment.end.line ? comment.end.column : Infinity
    for (const { text, start: at } of splitWords(lines[line])) {
      if (at < to && at + text.length > from) {
        if (first < 0) [first, skipStart] = [words.length, Math.max(0, from - at)]
        ;[last, skipEnd] = [words.length, Math.max(0, at + text.length - to)]
      }
      words.push(text)
    }
  }
  return first < 0 ? undefined : { words, first, last, skipStart, skipEnd }
}

export class SidemarkWords implements LineDrawer {
  readonly layer = new ScrollLayer('vmd-comment-words', 'vmd-comment-words-clip')
  private lines: string[] = []
  private comments: Words[] = []
  /** The blocks that have comments, by the element where they were found */
  private blocks = new Map<HTMLElement, Tracked>()

  constructor(
    /** Tells which line of the text of the data a line of `markdown` is */
    private readonly finderFor: (markdown: string) => (line: number) => number | undefined,
    /** Given the lines, in the text of the data, of the blocks whose comments all have their words shown */
    private readonly onDrawn: (lines: Set<number>) => void
  ) {}

  widthFor(view: HTMLElement) {
    return view.clientWidth
  }

  setData(data: Element | null, text: string) {
    this.lines = text.split('\n')
    this.comments = readComments(data, this.lines)
  }

  draw(places: LinePlace[], view: HTMLElement, markdown: string) {
    const lineOf = this.finderFor(markdown)
    const found = places.flatMap(({ element, line, end }) => {
      const start = lineOf(line)
      if (start === undefined) return []
      const last = lineOf(end - 1)
      const limit = Math.min(this.lines.length, last === undefined || last < start ? start + end - line : last + 1)
      const comments = this.comments.filter((comment) => comment.start.line < limit && comment.end.line >= start)
      return comments.length ? [{ element, start, limit, comments }] : []
    })
    const isSource = view instanceof HTMLTextAreaElement
    if (!isSource) this.follow(found.map(({ element }) => element), view)
    const { left, top } = view.getBoundingClientRect()
    const shown = new Set<number>()
    const elements: HTMLElement[] = []
    for (const { element, start, limit, comments } of found) {
      const block = isSource ? element : this.blocks.get(element)?.element
      if (!block?.isConnected) continue
      // The lines of a textarea are measured in a copy of it, which does not scroll
      const origin = isSource ? element.parentElement.getBoundingClientRect() : { left, top: top - view.scrollTop }
      let isAllShown = true
      for (const comment of comments) {
        const selected = selectWords(this.lines, start, limit, comment)
        const drawn = selected ? drawnRanges(rangesBetween(block, selected)) : []
        // Of the whole comment, it is the first block that Sidemark marks
        if (comment.start.line >= start) isAllShown &&= !!drawn.length
        elements.push(...drawn.map((place) => this.create(comment, place, origin)))
      }
      if (isAllShown) shown.add(start)
    }
    this.layer.content.replaceChildren(...elements)
    this.onDrawn(shown)
  }

  private create({ kind, isLost }: Words, place: Place, origin: { left: number; top: number }) {
    const element = document.createElement('div')
    element.className = `vmd-comment-${kind}`
    element.classList.toggle('vmd-comment-lost', !!isLost)
    Object.assign(element.style, {
      left: place.left - origin.left + 'px',
      top: place.top - origin.top + 'px',
      width: place.right - place.left + 'px',
      height: place.bottom - place.top + 'px',
    })
    return element
  }

  /** Vditor makes new elements at each key: those of `wanted` may be out of the page until the lines are searched. */
  private follow(wanted: HTMLElement[], root: HTMLElement) {
    const isNew = wanted.filter((element) => !this.blocks.has(element) && root.contains(element))
    const added = track(isNew, root)
    this.blocks = new Map(wanted.flatMap((element) => {
      const block = this.blocks.get(element) || added[isNew.indexOf(element)]
      return block ? [[element, block]] : []
    }))
    follow([...this.blocks.values()], root)
  }
}
