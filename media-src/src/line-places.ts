/**
 * Finds where the lines of the file are in the editor, in all modes, for what is drawn next to them.
 * The source of the split view shows every line. The other modes do not show the lines of the file:
 * there, only the first line of each block (paragraph, list item, table row...) has a place, and
 * none when this line is not known.
 */

import { hasAlertTitle } from './alerts'
import { BlockMatch, extendBlocks, isApart, matchBlocks, matchRawBlocks } from './match-blocks'
import { pauseAfterKey } from './pace'
import { Drawn, listenToMoves, ScrollLayer } from './scroll-layer'
import { copyTextStyle } from './split-scroll'

/** Everything is measured from the top of the text */
export interface LinePlace {
  line: number
  /** Middle of the first line of text */
  y: number
  /** Where the line or the block starts and ends, without the list inside it */
  top: number
  bottom: number
  /** The first line after it */
  end: number
  /** The block, which may be out of the page once it was changed. For a source, the line in a copy of it */
  element: HTMLElement
}

export interface LineDrawer {
  layer: ScrollLayer
  /** Width of the layer. By default, it is the one of its styles */
  widthFor?(view: HTMLElement): number
  /** `markdown` is the text where the lines were found: what was just typed may not be in it. */
  draw(places: LinePlace[], view: HTMLElement, markdown: string): void
}

/** Vditor renders a block again after each key: the lines are searched once the typing pauses. */
const matchDelay = 150

/** Middle of the first line of text of `element`, from its top. */
function firstLineMiddle(element: HTMLElement): number {
  const style = getComputedStyle(element)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6
  const title = hasAlertTitle(element) ? lineHeight : 0
  return parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) - title + lineHeight / 2
}

function placeOf({ element, line, end }: Block, y: number, origin: number): LinePlace {
  const { top, bottom } = element.getBoundingClientRect()
  const nested = element.tagName === 'LI' && element.querySelector(':scope > ul, :scope > ol')
  return { element, line, end, y, top: top - origin, bottom: (nested ? nested.getBoundingClientRect().top : bottom) - origin }
}

interface Block extends BlockMatch {
  place?: LinePlace
}

/** The places of the blocks shown in `root`, the editor of the "ir" or "wysiwyg" mode. */
function blockPlaces(root: HTMLElement, getMarkdown: () => string) {
  let blocks: Block[] = []
  return {
    refresh(): string {
      const markdown = getMarkdown()
      const matches = matchBlocks(markdown, root)
      blocks = [...matches, ...matchRawBlocks(markdown, root, matches)].sort((a, b) => a.line - b.line)
      extendBlocks(blocks, markdown)
      return markdown
    },
    between(from: number, to: number, origin: number): LinePlace[] {
      const places: LinePlace[] = []
      for (const block of blocks) {
        // The text of a table row is in its cells
        const element = (block.element as HTMLTableRowElement).cells?.[0] || block.element
        // A block that was just rendered again keeps its place, until its line is searched
        if (element.isConnected) {
          const rect = element.getBoundingClientRect()
          const isNear = rect.height && rect.bottom - origin > from && rect.top - origin < to
          block.place = isNear ? placeOf(block, rect.top - origin + firstLineMiddle(element), origin) : undefined
        }
        if (block.place) places.push(block.place)
      }
      return places
    },
  }
}

/**
 * The places of the lines of a textarea. It does not tell where they are: they are measured in a
 * copy, where only the lines that change are replaced, to stay fast in a long file.
 */
function sourcePlaces(textarea: HTMLTextAreaElement, copy: HTMLElement) {
  let lines: string[] = []
  const createLine = (text: string) => {
    const line = document.createElement('div')
    // An empty line would have no height
    line.textContent = text || '\u200b'
    return line
  }
  return {
    refresh(): string {
      const before = lines
      const { value } = textarea
      lines = value.split('\n')
      const shortest = Math.min(before.length, lines.length)
      let start = 0
      while (start < shortest && before[start] === lines[start]) start++
      let end = 0
      while (end < shortest - start && before[before.length - 1 - end] === lines[lines.length - 1 - end]) end++
      const next = copy.children[before.length - end] || null
      if (before.length - end > start) {
        const removed = document.createRange()
        removed.setStart(copy, start)
        removed.setEnd(copy, before.length - end)
        removed.deleteContents()
      }
      const added = document.createDocumentFragment()
      added.append(...lines.slice(start, lines.length - end).map(createLine))
      copy.insertBefore(added, next)
      return value
    },
    resize() {
      copyTextStyle(textarea, copy)
    },
    between(from: number, to: number): LinePlace[] {
      const all = copy.children as HTMLCollectionOf<HTMLElement>
      let low = 0
      let high = all.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (all[middle].offsetTop <= from) low = middle
        else high = middle - 1
      }
      const half = parseFloat(getComputedStyle(textarea).lineHeight) / 2
      const places: LinePlace[] = []
      for (let line = low; line < all.length; line++) {
        const { offsetTop: top, offsetHeight } = all[line]
        if (top > to) break
        places.push({ element: all[line], line, end: line + 1, y: top + half, top, bottom: top + offsetHeight })
      }
      return places
    },
  }
}

/** Calls `onChange` when a script changes the text, as there is no event for it. */
function watchValue(textarea: HTMLTextAreaElement, onChange: () => void) {
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
  Object.defineProperty(textarea, 'value', {
    configurable: true,
    get,
    set(value: string) {
      set.call(this, value)
      onChange()
    },
  })
  textarea.setRangeText = function (...args: any[]) {
    HTMLTextAreaElement.prototype.setRangeText.apply(this, args)
    onChange()
  }
}

const drawers = new Set<LineDrawer>()
/** Set while the lines are followed */
let stop: (() => void) | undefined
let redraw = () => {}
let drawNow = () => {}
/** Gives the text of the file */
let getMarkdown: (() => string) | undefined

const setLineCount = (count: number) =>
  document.body.style.setProperty('--vmd-line-digits', String(Math.max(4, String(count).length)))

function start(): () => void {
  const { ir, wysiwyg, sv } = window.vditor.vditor
  const source: HTMLTextAreaElement = sv.element
  const copy = document.createElement('div')
  const hidden = document.createElement('div')
  hidden.className = 'vmd-line-numbers-copy'
  hidden.setAttribute('aria-hidden', 'true')
  hidden.append(copy)
  document.body.append(hidden)

  const sourceView = sourcePlaces(source, copy)
  const views = new Map<HTMLElement, ReturnType<typeof blockPlaces>>([
    [ir.element, blockPlaces(ir.element, getMarkdown)],
    [wysiwyg.element, blockPlaces(wysiwyg.element, getMarkdown)],
    [source, sourceView],
  ])
  /** Editors whose lines must be searched again */
  const changed = new Set(views.keys())
  let shown: HTMLElement
  /** The text of `shown`, when its lines were searched */
  let markdown = ''
  let frame = 0
  let timer: number

  const draw = () => {
    frame = 0
    const editor = [...views.keys()].find((element) => element.getClientRects().length)
    if (!editor) {
      for (const { layer } of drawers) layer.hide()
      return
    }
    // The lines are not known at all yet: no need to wait
    if (editor !== shown && changed.has(editor)) refresh(editor)
    shown = editor
    let drawn: Drawn
    for (const drawer of drawers) drawn = drawer.layer.begin(editor, drawer.widthFor?.(editor))
    const places = views.get(editor).between(drawn.from, drawn.to, drawn.origin)
    for (const drawer of drawers) drawer.draw(places, editor, markdown)
  }
  const drawLater = () => {
    frame ||= requestAnimationFrame(draw)
  }
  const refresh = (editor: HTMLElement) => {
    changed.delete(editor)
    markdown = views.get(editor).refresh()
    setLineCount(markdown.split('\n').length)
    if (editor === source) return
    // A block changes of height when an image is loaded, a section is opened...
    sizes.disconnect()
    for (const element of [...views.keys(), ...editor.children]) sizes.observe(element)
  }
  const refreshLater = (editor: HTMLElement) => {
    changed.add(editor)
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (changed.has(shown)) refresh(shown)
      // At once: with a key before the next image, Vditor would replace a block that has no place yet
      drawNow()
    }, pauseAfterKey(matchDelay))
    drawLater()
  }
  const refreshSource = () => {
    // At once: only the lines that changed are measured
    if (shown === source) refresh(source)
    else changed.add(source)
    drawLater()
  }

  const sizes = new ResizeObserver((entries) => {
    if (entries.some(({ target }) => target === source)) sourceView.resize()
    drawLater()
  })
  for (const element of views.keys()) sizes.observe(element)
  const mutations = [ir.element, wysiwyg.element].map((element: HTMLElement) => {
    const observer = new MutationObserver((records) => {
      if (!records.every(isApart)) refreshLater(element)
    })
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return observer
  })
  watchValue(source, refreshSource)
  source.addEventListener('input', refreshSource)
  const onScroll = ({ target }: Event) => {
    // Each of them follows, even if the first one is to be drawn again
    if ([...drawers].filter(({ layer }) => layer.scrolled(target)).length) drawLater()
  }
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', drawLater)
  const stopListening = listenToMoves(drawLater)
  redraw = drawLater
  drawNow = () => {
    cancelAnimationFrame(frame)
    draw()
  }
  drawLater()

  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    sizes.disconnect()
    for (const observer of mutations) observer.disconnect()
    delete source.value
    delete source.setRangeText
    source.removeEventListener('input', refreshSource)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', drawLater)
    stopListening()
    hidden.remove()
  }
}

function restart() {
  stop?.()
  stop = drawers.size && getMarkdown && window.vditor ? start() : undefined
}

/** For a new editor. */
export function followLines(getFileMarkdown: () => string) {
  getMarkdown = getFileMarkdown
  restart()
}

/** Without waiting for the next image. */
export function drawLines() {
  if (stop) drawNow()
}

export function addLineDrawer(drawer: LineDrawer) {
  drawers.add(drawer)
  if (stop) redraw()
  else restart()
}

export function removeLineDrawer(drawer: LineDrawer) {
  drawers.delete(drawer)
  if (!drawers.size) restart()
}
