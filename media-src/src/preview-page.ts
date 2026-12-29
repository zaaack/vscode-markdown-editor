/**
 * Runs the scripts that other extensions add to the markdown preview of VS Code. They are made for
 * a page that shows the text, scrolls as a whole and may be changed freely. Here the text is the one
 * that is edited, and what they add to it could end in the file. So they get a page of their own,
 * drawn over the text and scrolled with it, that only tells where the lines are.
 */

import { Change, compareLines } from '../../src/line-diff'
import { hideLostStatus, markLost, placeInOlder } from '../../src/older-comments'
import { addLineDrawer, drawLines, LinePlace, removeLineDrawer } from './line-places'
import { ScrollLayer } from './scroll-layer'
import { initSidemarkBubbles } from './sidemark-bubbles'
import { SidemarkWords } from './sidemark-words'

/** Binds the methods, but not the classes. */
const valueOf = (target: any, key: PropertyKey) => {
  const value = target[key]
  return typeof value === 'function' && !value.prototype ? value.bind(target) : value
}
/** `target`, with other values for the keys of `own` */
const replace = <T extends object>(target: T, own: Record<PropertyKey, unknown>): T =>
  new Proxy(target, {
    get: (_, key) => (Object.prototype.hasOwnProperty.call(own, key) ? own[key] : valueOf(target, key)),
    set: (_, key, value) => Reflect.set(target, key, value),
  })

/** The scripts are about to be told of a change that was just drawn */
let isDrawing = false
/**
 * What the scripts do for the next image. After a change, it is done for this one: what they show
 * would be drawn one image after the text has moved.
 */
function requestFrame(callback: FrameRequestCallback): number {
  if (!isDrawing) return requestAnimationFrame(callback)
  queueMicrotask(() => {
    // What it asks itself is for the next one: it could never end
    isDrawing = false
    callback(performance.now())
  })
  return 0
}

/** The `window` and the `document` of the scripts, where `page` is the whole body */
function globalsFor(page: HTMLElement) {
  const ownDocument: Document = replace(document, {
    body: page,
    querySelector: (selector: string) => page.querySelector(selector),
    querySelectorAll: (selector: string) => page.querySelectorAll(selector),
    getElementById: (id: string) => page.querySelector(`#${CSS.escape(id)}`),
    getElementsByClassName: (names: string) => page.getElementsByClassName(names),
    getElementsByTagName: (name: string) => page.getElementsByTagName(name),
  })
  const own: Record<PropertyKey, unknown> = {
    document: ownDocument,
    requestAnimationFrame: requestFrame,
    // The text scrolls, not the window: such an event is only seen on its way down
    addEventListener: (name: string, listener: EventListener, options?: boolean | AddEventListenerOptions) =>
      window.addEventListener(name, listener, name === 'scroll'
        ? { ...(typeof options === 'object' ? options : {}), capture: true }
        : options),
    removeEventListener: (name: string, listener: EventListener, options?: boolean | EventListenerOptions) =>
      window.removeEventListener(name, listener, name === 'scroll' || options),
  }
  const ownWindow = replace(window, own)
  own.window = own.self = own.globalThis = ownWindow
  return { ownWindow, ownDocument }
}

/** Vditor shows what a block is there, such as "H2" or "</>". The scripts put their icons before it. */
const marksWidth = 22

/**
 * Which line of the text `to` each line of `from` is, or undefined if it has none. The scripts get
 * the lines of the text that their data is about: just after a change, the editor has others.
 */
function lineFinder(from: string, to: string): (line: number) => number | undefined {
  const changes: Change[] = from === to ? [] : compareLines(from.split('\n'), to.split('\n'))
  return (line) => {
    let shift = 0
    for (const { originalStart, originalEnd, modifiedStart, modifiedEnd } of changes) {
      if (line < originalStart) break
      const found = modifiedStart + line - originalStart
      if (line < originalEnd) return found < modifiedEnd ? found : undefined
      shift = modifiedEnd - originalEnd
    }
    return line + shift
  }
}

/** The text of the other side of a diff: the file for its older version, or the older version for the file */
interface OtherText {
  current?: string
  older?: string
}

/**
 * The comments of Sidemark are about the file: tells which ones are lost there, unless their words are in the
 * older version of a diff. When `text` is this older version, they get their place in it. The resolved ones
 * are only shown as resolved.
 */
function prepareComments(data: Element | null, text: string, { current, older }: OtherText) {
  if (!data) return
  let comments = []
  try {
    comments = JSON.parse(data.getAttribute('data-comments') || '[]')
    comments = current !== undefined
      ? placeInOlder(comments, current, text)
      : markLost(comments, text, older === undefined ? [] : placeInOlder(comments, text, older))
    comments = hideLostStatus(comments)
  } catch (error) {
    console.warn('The comments of Sidemark cannot be read', error)
  }
  data.setAttribute('data-comments', JSON.stringify(comments))
}

class PreviewPage {
  /** Before the layer of the page, to be under its icons */
  private readonly words = new SidemarkWords((markdown) => this.finderFor(markdown), (lines) => {
    // Rather than the whole block, as for a comment without words
    for (const element of this.lines.children as HTMLCollectionOf<HTMLElement>) {
      element.classList.toggle('vmd-has-words', lines.has(Number(element.dataset.line)))
    }
  })
  readonly layer = new ScrollLayer('vmd-preview-page', 'vmd-preview-page-clip')
  private readonly lines = document.createElement('div')
  private readonly data = document.createElement('div')
  private drawn = ''
  private isShown = false
  /** The text that the data is about */
  private text = ''
  private found?: { from: string; to: string; lineOf: ReturnType<typeof lineFinder> }

  constructor() {
    // One can read what the scripts show, and go to it with the keyboard
    this.layer.content.parentElement.removeAttribute('aria-hidden')
    this.data.hidden = true
    this.layer.content.append(this.lines, this.data)
  }

  widthFor(view: HTMLElement) {
    return view.clientWidth
  }

  private finderFor(markdown: string) {
    if (this.found?.from !== markdown || this.found.to !== this.text) {
      this.found = { from: markdown, to: this.text, lineOf: lineFinder(markdown, this.text) }
    }
    return this.found.lineOf
  }

  draw(all: LinePlace[], view: HTMLElement, markdown: string) {
    const lineOf = this.finderFor(markdown)
    const places = all.flatMap(({ line: own, top, bottom }) => {
      const line = lineOf(own)
      return line === undefined ? [] : { line, top, bottom }
    })
    const { left } = view.getBoundingClientRect()
    const { paddingLeft, paddingRight } = getComputedStyle(view)
    const from = left + parseFloat(paddingLeft) - marksWidth
    const width = left + view.clientWidth - parseFloat(paddingRight) - from
    const drawn = JSON.stringify([left, from, width, places])
    // The scripts would start again for nothing
    if (drawn === this.drawn) return
    this.drawn = drawn
    isDrawing = true
    setTimeout(() => (isDrawing = false))
    // As the scripts measure it, the page starts on the left of the window
    this.layer.content.style.left = `${-left}px`
    this.lines.replaceChildren(...places.map(({ line, top, bottom }) => {
      const element = document.createElement('div')
      element.dataset.line = String(line)
      const styles = { position: 'absolute', left: `${from}px`, width: `${width}px`, top: `${top}px`, height: `${bottom - top}px` }
      // The styles of the scripts may place it otherwise
      for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, name === 'position' ? 'important' : '')
      return element
    }))
  }

  /**
   * Shows what the plugins of the preview gave for `text`, or nothing if `html` is empty. In an older
   * version of the file, it was given for the text `other.current`.
   */
  setData(html: string, text: string, other: OtherText) {
    this.text = text.replace(/\r\n?/g, '\n')
    const { body } = new DOMParser().parseFromString(html, 'text/html')
    // Only the data: nothing that could load or run something
    const elements = [...body.children].map((element) => {
      const copy = document.createElement('div')
      for (const { name, value } of element.attributes) {
        if (/^(id|class|data-.+)$/.test(name)) copy.setAttribute(name, value)
      }
      copy.textContent = element.textContent
      return copy
    })
    this.data.replaceChildren(...elements)
    prepareComments(this.data.querySelector('#mrsf-comment-data'), this.text, other)
    document.body.classList.toggle('vmd-older-comments', other.current !== undefined)
    this.words.setData(this.data.querySelector('#mrsf-comment-data'), this.text)
    const isShown = !!elements.length
    if (isShown !== this.isShown) {
      this.isShown = isShown
      document.body.classList.toggle('vmd-has-preview-page', isShown)
      // The words after the lines, whose elements they change
      for (const drawer of [this, this.words]) {
        if (isShown) addLineDrawer(drawer)
        else {
          removeLineDrawer(drawer)
          drawer.layer.hide()
        }
      }
    }
    // Now, for the scripts to never see the new data with the lines of the other text
    if (isShown) drawLines()
    // As the preview does
    window.dispatchEvent(new CustomEvent('vscode.markdown.updateContent'))
  }
}

let page: PreviewPage | undefined

/** Once for all: a script cannot be stopped. */
export function runPreviewScripts({ scripts, styles }: { scripts: string[]; styles: string[] }) {
  if (page) return
  page = new PreviewPage()
  const style = document.createElement('style')
  style.textContent = styles.join('\n')
  document.head.append(style)
  initSidemarkBubbles(page.layer.content)
  const { ownWindow, ownDocument } = globalsFor(page.layer.content)
  for (const script of scripts) {
    try {
      new Function('window', 'self', 'globalThis', 'document', 'requestAnimationFrame', script)(
        ownWindow, ownWindow, ownWindow, ownDocument, requestFrame
      )
    } catch (error) {
      console.error('A script of the preview failed', error)
    }
  }
}

export function setPreviewData(html: string, text: string, other: OtherText) {
  page?.setData(html, text, other)
}
