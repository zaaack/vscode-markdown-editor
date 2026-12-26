/**
 * Runs the scripts that other extensions add to the markdown preview of VS Code. They are made for
 * a page that shows the text, scrolls as a whole and may be changed freely. Here the text is the one
 * that is edited, and what they add to it could end in the file. So they get a page of their own,
 * drawn over the text and scrolled with it, that only tells where the lines are.
 */

import { addLineDrawer, LinePlace, removeLineDrawer } from './line-places'
import { ScrollLayer } from './scroll-layer'
import { initSidemarkBubbles } from './sidemark-bubbles'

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

class PreviewPage {
  readonly layer = new ScrollLayer('vmd-preview-page', 'vmd-preview-page-clip')
  private readonly lines = document.createElement('div')
  private readonly data = document.createElement('div')
  private drawn = ''
  private isShown = false

  constructor() {
    // One can read what the scripts show, and go to it with the keyboard
    this.layer.content.parentElement.removeAttribute('aria-hidden')
    this.data.hidden = true
    this.layer.content.append(this.lines, this.data)
  }

  widthFor(view: HTMLElement) {
    return view.clientWidth
  }

  draw(places: LinePlace[], view: HTMLElement) {
    const { left } = view.getBoundingClientRect()
    const { paddingLeft, paddingRight } = getComputedStyle(view)
    const from = left + parseFloat(paddingLeft) - marksWidth
    const width = left + view.clientWidth - parseFloat(paddingRight) - from
    const drawn = JSON.stringify([left, from, width, places])
    // The scripts would start again for nothing
    if (drawn === this.drawn) return
    this.drawn = drawn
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

  /** Shows what the plugins of the preview gave, or nothing if `html` is empty. */
  setData(html: string) {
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
    const isShown = !!elements.length
    if (isShown !== this.isShown) {
      this.isShown = isShown
      document.body.classList.toggle('vmd-has-preview-page', isShown)
      if (isShown) addLineDrawer(this)
      else {
        removeLineDrawer(this)
        this.layer.hide()
      }
    }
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
      new Function('window', 'self', 'globalThis', 'document', script)(ownWindow, ownWindow, ownWindow, ownDocument)
    } catch (error) {
      console.error('A script of the preview failed', error)
    }
  }
}

export function setPreviewData(html: string) {
  page?.setData(html)
}
