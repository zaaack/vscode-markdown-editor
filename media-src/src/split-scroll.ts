/**
 * Keeps the two sides of the split view on the same text. Vditor only compares the total
 * heights, from the source to the preview, so the sides drift apart as soon as a block is
 * taller on one side. Here the blocks are matched (see match-blocks.ts), in both directions.
 * The place is also kept when the mode changes.
 */

import { allBlocks, blockAt, boxOf, isBoxed, matchBlocks } from './match-blocks'
import { listenToModes } from './modes'
import { hiddenHeight, scrollTopFor } from './sticky-headings'

/**
 * Where a line of the markdown is in a scrolled element. Both only grow. What is above the
 * first line (padding, buttons of the preview) counts as a line -1.
 */
interface Point {
  line: number
  y: number
}

/** Reads `points` as a curve, from `from` to `to`. */
function convert(points: Point[], value: number, from: keyof Point, to: keyof Point): number {
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (points[middle][from] <= value) low = middle
    else high = middle
  }
  const [a, b] = [points[low], points[high]]
  const size = b[from] - a[from]
  const ratio = size ? Math.min(1, Math.max(0, (value - a[from]) / size)) : 0
  return a[to] + ratio * (b[to] - a[to])
}

const countLines = (markdown: string) => markdown.split('\n').length

/** Chrome gives a place to the content of a closed `<details>`, as if it was open. */
function isFolded(element: HTMLElement): boolean {
  const inside = element.tagName === 'SUMMARY' ? element.parentElement.parentElement : element
  return !element.getClientRects().length || !!inside.closest('details:not([open])')
}

function renderedPoints(scroller: HTMLElement, root: HTMLElement, markdown: string): Point[] {
  const points: Point[] = [{ line: -1, y: 0 }]
  const top = scroller.getBoundingClientRect().top - scroller.scrollTop
  const add = (line: number, y: number) => {
    const last = points[points.length - 1]
    if (line > last.line && y >= last.y) points.push({ line, y })
  }
  for (const { element, line, end } of matchBlocks(markdown, root)) {
    if (isFolded(element)) continue
    const rect = element.getBoundingClientRect()
    add(line, rect.top - top)
    // An item may hold other blocks
    if (element.tagName !== 'LI') add(end, rect.bottom - top)
  }
  add(countLines(markdown), scroller.scrollHeight)
  return points
}

const copiedStyles = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'fontVariantLigatures',
  'letterSpacing', 'wordSpacing', 'lineHeight', 'tabSize', 'textIndent', 'textTransform',
  'whiteSpace', 'wordBreak', 'overflowWrap', 'direction',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
] as const

/** Makes the text of `copy` take the same place as in `textarea`. */
export function copyTextStyle(textarea: HTMLTextAreaElement, copy: HTMLElement) {
  const style = getComputedStyle(textarea)
  for (const name of copiedStyles) copy.style[name] = style[name]
  Object.assign(copy.style, {
    position: 'absolute', top: '0', left: '0', visibility: 'hidden', boxSizing: 'border-box',
    width: textarea.clientWidth + 'px',
  })
}

/** A textarea does not tell where its lines are: they are measured in a copy of it. */
export function sourcePoints(textarea: HTMLTextAreaElement, wanted: number[]): Point[] {
  const lines = textarea.value.split('\n')
  const starts = [...new Set([0, ...wanted])].filter((line) => line >= 0 && line < lines.length).sort((a, b) => a - b)
  const copy = document.createElement('div')
  copyTextStyle(textarea, copy)
  const parts = starts.map((start, i) => {
    const part = document.createElement('div')
    // Without a last character, an empty last line would have no height
    part.textContent = lines.slice(start, starts[i + 1]).join('\n') + '\u200b'
    return part
  })
  copy.append(...parts)
  document.body.append(copy)
  const points = parts.map((part, i) => ({ line: starts[i], y: part.offsetTop }))
  copy.remove()
  return [{ line: -1, y: 0 }, ...points, { line: lines.length, y: textarea.scrollHeight }]
}

/**
 * How far from the top of the view the two sides are aligned: at a third of it, where one
 * usually reads, but at the very top or bottom at the ends, so that both sides reach them.
 */
function readingOffset({ scrollTop, scrollHeight, clientHeight }: HTMLElement): number {
  const max = scrollHeight - clientHeight
  if (max <= 0) return 0
  if (max < clientHeight) return (scrollTop / max) * clientHeight
  return Math.max(Math.min(clientHeight / 3, scrollTop), clientHeight - (max - scrollTop))
}

function syncSplitView() {
  const { sv, preview } = window.vditor.vditor
  const source: HTMLTextAreaElement = sv.element
  const { element: previewScroller, previewElement } = preview
  /** The side that the user moved last: the other one follows. */
  let leader: HTMLElement = source
  let points: { source: Point[]; preview: Point[] }
  let isPreviewChanged = false
  let frame = 0
  /** Positions set here, whose scroll events are not from the user */
  const applied = new Map<HTMLElement, number>()

  const isShown = () => previewScroller.style.display === 'block' && source.offsetParent && previewElement.firstChild
  const sync = () => {
    if (!isShown()) return
    if (!points) {
      const rendered = renderedPoints(previewScroller, previewElement, source.value)
      points = { source: sourcePoints(source, rendered.map(({ line }) => line)), preview: rendered }
    }
    isPreviewChanged = false
    const isSource = leader === source
    const follower = isSource ? previewScroller : source
    const [from, to] = isSource ? [points.source, points.preview] : [points.preview, points.source]
    const offset = readingOffset(leader)
    const line = convert(from, leader.scrollTop + offset, 'y', 'line')
    const before = follower.scrollTop
    follower.scrollTop = convert(to, line, 'line', 'y') - offset
    if (follower.scrollTop !== before) applied.set(follower, follower.scrollTop)
  }
  const syncLater = () => {
    points = undefined
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(sync)
  }

  // On the parent, to run before the listener of Vditor and stop it
  source.parentElement.addEventListener('scroll', (event) => {
    const side = event.target as HTMLElement
    if (side !== source && side !== previewScroller) return
    event.stopPropagation()
    const expected = applied.get(side)
    applied.delete(side)
    if (expected !== undefined && Math.abs(side.scrollTop - expected) < 2) return
    // The browser moves the preview when its new content is shorter
    if (side === previewScroller && leader === source && isPreviewChanged) return
    leader = side
    sync()
  }, true)

  source.addEventListener('input', () => {
    leader = source
    points = undefined
  })
  new MutationObserver(() => {
    isPreviewChanged = true
    syncLater()
  }).observe(previewElement, { childList: true, subtree: true })
  // Images and diagrams that finish loading, sections that are opened, size of the window
  const sizes = new ResizeObserver(syncLater)
  for (const element of [source, previewScroller, previewElement]) sizes.observe(element)
}

/** Where the code put the views, to tell its moves from those of the user */
const placed = new WeakMap<HTMLElement, number>()

/** For a move of the user that is dealt with. Without setting its position: it may already be further. */
export const markPlaced = (element: HTMLElement) => placed.set(element, element.scrollTop)

export function setScrollTop(element: HTMLElement, top: number) {
  element.scrollTop = top
  // It may be less than asked, at the end of the text
  markPlaced(element)
}

/** False once the user has scrolled `element`. */
export const isPlaced = (element: HTMLElement) => Math.abs(element.scrollTop - placed.get(element)) < 2

export const scrollerOf = (mode: string): HTMLElement => window.vditor.vditor[mode].element

/** The last points of each view: they are asked again at each move */
const lastPoints = new WeakMap<HTMLElement, { key: string; markdown: string; points: Point[] }>()

function pointsOf(mode: string, markdown: string): Point[] {
  const element = scrollerOf(mode)
  const key = `${element.scrollHeight} ${element.clientWidth}`
  const last = lastPoints.get(element)
  if (last?.key === key && last.markdown === markdown) return last.points
  const points = mode === 'sv'
    ? sourcePoints(element as HTMLTextAreaElement, [...Array(countLines(markdown)).keys()])
    : renderedPoints(element, element, markdown)
  lastPoints.set(element, { key, markdown, points })
  return points
}

/**
 * Line at the height `y`. Next to the start of a block, it is this block: many lines that are
 * not shown, such as a comment, may be in the few pixels above it.
 */
function lineAt(points: Point[], y: number): number {
  const close = points.filter((point) => Math.abs(point.y - y) < 3)
  return close.length ? close[close.length - 1].line : convert(points, y, 'y', 'line')
}

/**
 * From the top of a preview beside the editor to the top of the view, which is under the toolbar.
 * The preview starts `above` pixels higher than the page of the editor.
 */
const belowPreviewTop = (element: HTMLElement, above: number) => element.getBoundingClientRect().top + above

/**
 * Line at the top of the view, under the headings that stay there. With `above`, line at the height
 * of the top of a preview: the headings do not count, so it does not jump when they change.
 */
export function topLine(mode: string, markdown: string, above?: number): number {
  const element = scrollerOf(mode)
  if (above !== undefined) return lineAt(pointsOf(mode, markdown), element.scrollTop - belowPreviewTop(element, above))
  return lineAt(pointsOf(mode, markdown), element.scrollTop + hiddenHeight(element))
}

/** Stops what `showLine` and `showBlock` do while the height changes. */
export let stopShowing = () => {}

/**
 * Shows `line` at the top, under the headings that stay there. It is done again if the diagrams
 * and images above it change the height. `onMove` is called each time. For `above`, see `topLine`.
 */
export function showLine(mode: string, markdown: string, line: number, onMove?: (element: HTMLElement) => void, above?: number) {
  const element = scrollerOf(mode)
  showWhileChanging(element, () => {
    const y = convert(pointsOf(mode, markdown), line, 'line', 'y')
    // Both reach their very top
    const isBeside = above !== undefined && line > 0
    setScrollTop(element, isBeside ? y + belowPreviewTop(element, above) : scrollTopFor(element, y))
    onMove?.(element)
  })
}

/** Calls `show` now, then for a while each time the height of the text changes, until the user does something. */
function showWhileChanging(element: HTMLElement, show: () => void) {
  stopShowing()
  let height: number
  // Before each image, for the text not to be seen elsewhere: sections are folded right after this
  const watch = () => {
    frame = requestAnimationFrame(watch)
    if (element.scrollHeight === height) return
    height = element.scrollHeight
    show()
  }
  let frame = 0
  watch()
  const stop = () => {
    cancelAnimationFrame(frame)
    clearTimeout(end)
    for (const name of userEvents) document.removeEventListener(name, stop, true)
  }
  const userEvents = ['wheel', 'pointerdown', 'keydown', 'click']
  const end = setTimeout(stop, 2000)
  stopShowing = stop
  for (const name of userEvents) document.addEventListener(name, stop, true)
}

/** Where the block that has `line` is, from the top of the text. */
function placeOfBlock(mode: string, markdown: string, line: number): { top: number; bottom: number } | undefined {
  const element = scrollerOf(mode)
  const lineBox = () => {
    const top = convert(pointsOf(mode, markdown), line, 'line', 'y')
    return { top, bottom: top + (parseFloat(getComputedStyle(element).lineHeight) || 24) }
  }
  if (mode === 'sv') {
    const { top } = lineBox()
    return { top, bottom: convert(pointsOf(mode, markdown), line + 1, 'line', 'y') }
  }
  const block = blockAt(allBlocks(markdown, element).filter((block) => !isFolded(block.element)), line)?.element
  if (!block) return undefined
  const origin = element.getBoundingClientRect().top - element.scrollTop
  const box = boxOf(block)
  const place = { top: box.top - origin, bottom: box.bottom - origin }
  const isTooTall = place.bottom > scrollTopFor(element, place.top) + element.clientHeight
  // Of a long text, the line itself
  return isTooTall && !isBoxed(block) ? lineBox() : place
}

/**
 * Shows the block that has `line`, and moves as little as possible for this: not at all if it is
 * seen, else to the closest end of the view. This is a move of the user: the other views follow it.
 */
export function showBlock(markdown: string, line: number) {
  const mode = window.vditor.vditor.currentMode
  const element = scrollerOf(mode)
  if (!element.offsetParent) return
  showWhileChanging(element, () => {
    const place = placeOfBlock(mode, markdown, line)
    if (!place) return
    const isUnderTop = () => place.top >= element.scrollTop + hiddenHeight(element) - 1
    const lowest = Math.ceil(place.bottom) - element.clientHeight
    if (isUnderTop() && element.scrollTop >= lowest - 1) return
    if (isUnderTop()) element.scrollTop = lowest
    // It was above, or it is too tall
    if (!isUnderTop()) element.scrollTop = scrollTopFor(element, place.top)
  })
}

/** Vditor leaves the caret at the end, where the first key typed would bring the view back. */
export function setSourceCaret(line: number) {
  const source = scrollerOf('sv') as HTMLTextAreaElement
  const before = source.value.split('\n').slice(0, Math.max(0, Math.ceil(line)))
  const caret = Math.min(source.value.length, before.join('\n').length + (before.length ? 1 : 0))
  source.setSelectionRange(caret, caret)
}

/** For a file opened in the split view: puts the caret at the top of the view, at `scrollTop`. */
export function placeSourceCaret(scrollTop = 0) {
  if (window.vditor.vditor.currentMode !== 'sv') return
  const source = scrollerOf('sv') as HTMLTextAreaElement
  setSourceCaret(scrollTop ? lineAt(pointsOf('sv', source.value), scrollTop) : -1)
  setScrollTop(source, scrollTop)
}

function keepPlaceBetweenModes(getMarkdown: () => string) {
  listenToModes((mode) => {
    const { currentMode } = window.vditor.vditor
    const markdown = getMarkdown()
    const line = scrollerOf(currentMode).scrollTop ? topLine(currentMode, markdown) : -1
    return (isChanged) => {
      if (!isChanged) return
      if (mode === 'sv') setSourceCaret(line)
      showLine(mode, markdown, line)
    }
  })
}

/** To call each time Vditor is created. `getMarkdown` gives the text of the file. */
export function syncScroll(getMarkdown: () => string) {
  syncSplitView()
  keepPlaceBetweenModes(getMarkdown)
}
