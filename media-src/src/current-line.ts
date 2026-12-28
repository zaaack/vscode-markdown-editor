/**
 * Shows where the caret is, as the text editor does: the background of its line in the source, and
 * of its block (paragraph, list item, table row...) in the other modes. It is also where the lines
 * asked by an extension are shown, such as the one of a comment.
 */

import { addLineDrawer, drawLines, LineDrawer, LinePlace } from './line-places'
import { ScrollLayer } from './scroll-layer'
import { setSourceCaret } from './split-scroll'

const blocks = 'p, h1, h2, h3, h4, h5, h6, li, tr, [data-block]'

/** How long a line that was asked is lit, in milliseconds */
const flashTime = 1000

interface Box {
  top: number
  bottom: number
}

/** The block of `node`, in an editor that shows the text. */
function blockOf(node: Node, view: HTMLElement): HTMLElement | undefined {
  const element = node instanceof HTMLElement ? node : node.parentElement
  // A cell of a table may have paragraphs
  const block = element?.closest<HTMLElement>('tr') || element?.closest<HTMLElement>(blocks)
  return block && block !== view && view.contains(block) ? block : undefined
}

/** Without the list inside an item: it has its own lines. */
function boxOf(block: HTMLElement): Box {
  const { top, bottom } = block.getBoundingClientRect()
  const nested = block.tagName === 'LI' && block.querySelector(':scope > ul, :scope > ol')
  return { top, bottom: nested ? nested.getBoundingClientRect().top : bottom }
}

/** Puts the caret before the first text that is seen in `block`. Returns whether there is one. */
function placeCaret(block: HTMLElement, view: HTMLElement): boolean {
  const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode as Text
    // The whole view is one when the file is read-only
    const locked = text.parentElement.closest('[contenteditable="false"]')
    if (!text.data.trim() || (locked && locked !== view && view.contains(locked))) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    if (!range.getClientRects().length) continue
    range.collapse(true)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    return true
  }
  return false
}

class CurrentLine implements LineDrawer {
  readonly layer = new ScrollLayer('vmd-current-line', 'vmd-current-line-clip')
  private readonly mark = document.createElement('div')
  private view?: HTMLElement
  private places: LinePlace[] = []
  /** The last block of the caret: it stays when the caret goes out of the text, such as in the search */
  private block?: HTMLElement
  /** A line that was asked, until the caret moves */
  private asked?: { line: number; node: Node; offset: number }
  private frame = 0
  private flash?: Animation

  constructor() {
    this.layer.content.append(this.mark)
    document.addEventListener('selectionchange', () => {
      const { anchorNode, anchorOffset, isCollapsed } = getSelection()
      const { asked } = this
      if (asked && !(isCollapsed && anchorNode === asked.node && anchorOffset === asked.offset)) {
        this.asked = undefined
        this.flash?.cancel()
      }
      this.frame ||= requestAnimationFrame(() => {
        this.frame = 0
        this.show()
      })
    })
  }

  widthFor(view: HTMLElement) {
    return view.clientWidth
  }

  draw(places: LinePlace[], view: HTMLElement) {
    this.places = places
    this.view = view
    this.show()
  }

  /** Shows `line` of the file, from 0, and puts the caret in it. */
  ask(line: number) {
    if (this.view instanceof HTMLTextAreaElement) setSourceCaret(line)
    // Where the lines are now that the text was scrolled
    drawLines()
    const { view } = this
    if (!view) return
    if (view instanceof HTMLTextAreaElement) return this.light()
    const place = this.placeAt(line)
    if (place) placeCaret(place.element, view)
    const { anchorNode: node, anchorOffset: offset } = getSelection()
    this.asked = { line, node, offset }
    this.show()
    this.light()
  }

  /** The text may have jumped far away: tells where to look. It ends with the usual background. */
  private light() {
    this.flash?.cancel()
    // The frame is seen on any background, such as the green of a diff
    const lit = {
      backgroundColor: 'color-mix(in srgb, var(--vmd-accent) 40%, transparent)',
      boxShadow: 'inset 0 0 0 3px var(--vmd-accent)',
    }
    this.flash = this.mark.animate([lit, { ...lit, offset: 0.3 }, {}], flashTime)
  }

  /** The smallest block that has this line. */
  private placeAt(line: number): LinePlace | undefined {
    const before = this.places.filter((place) => place.line <= line && place.element.isConnected)
    return before.filter(({ end }) => end > line).pop() || before.pop()
  }

  /** On the screen */
  private find(view: HTMLElement): Box | undefined {
    if (view instanceof HTMLTextAreaElement) {
      const { value, selectionStart, selectionEnd } = view
      if (selectionStart !== selectionEnd) return undefined
      const line = value.slice(0, selectionStart).split('\n').length - 1
      const place = this.places.find((place) => place.line === line)
      const origin = view.getBoundingClientRect().top - view.scrollTop
      return place && { top: place.top + origin, bottom: place.bottom + origin }
    }
    const selection = getSelection()
    if (this.asked) this.block = this.placeAt(this.asked.line)?.element
    else if (view.contains(selection.anchorNode)) {
      // As in the text editor: what is selected is enough
      this.block = selection.isCollapsed ? blockOf(selection.anchorNode, view) : undefined
    }
    return this.block && view.contains(this.block) ? boxOf(this.block) : undefined
  }

  private show() {
    const { view, mark } = this
    const box = view?.isConnected && !this.layer.content.hidden ? this.find(view) : undefined
    mark.hidden = !box || box.bottom <= box.top
    if (mark.hidden) return
    mark.style.top = box.top - view.getBoundingClientRect().top + view.scrollTop + 'px'
    mark.style.height = box.bottom - box.top + 'px'
  }
}

let current: CurrentLine | undefined

/** To call each time Vditor is created, after the colors of a diff: they would change the ones of the mark. */
export function initCurrentLine() {
  if (current) return current.layer.toFront()
  current = new CurrentLine()
  addLineDrawer(current)
}

/** Puts the caret in `line` of the file, counted from 0. The text must be scrolled there first. */
export function goToLine(line: number) {
  current?.ask(line)
}
