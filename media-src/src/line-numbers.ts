/**
 * Shows the line numbers of the file on the left, in all modes. The source of the split view has
 * one per line. The other modes do not show the lines of the file, so each block (paragraph, list
 * item, table row...) has the number of its first line, and none when this line is not known.
 */

import { hasAlertTitle } from './alerts'
import { isDrawn, matchBlocks, matchRawBlocks } from './match-blocks'
import { pauseAfterKey } from './pace'
import { listenToMoves, ScrollLayer } from './scroll-layer'
import { copyTextStyle } from './split-scroll'

interface LineNumber {
  line: number
  /** Middle of the first line of text, from the top of the text */
  y: number
}

const numberHeight = 11
/** Vditor renders a block again after each key: the lines are searched once the typing pauses. */
const matchDelay = 150

/** Middle of the first line of text of `element`, from its top. */
function firstLineMiddle(element: HTMLElement): number {
  const style = getComputedStyle(element)
  const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.6
  const title = hasAlertTitle(element) ? lineHeight : 0
  return parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) - title + lineHeight / 2
}

/** The numbers of the blocks shown in `root`, the editor of the "ir" or "wysiwyg" mode. */
function blockNumbers(root: HTMLElement, getMarkdown: () => string) {
  let blocks: { element: HTMLElement; line: number; y?: number }[] = []
  return {
    refresh(): number {
      const markdown = getMarkdown()
      const matches = matchBlocks(markdown, root)
      blocks = [...matches, ...matchRawBlocks(markdown, root, matches)].sort((a, b) => a.line - b.line)
      return markdown.split('\n').length
    },
    between(from: number, to: number, origin: number): LineNumber[] {
      const numbers: LineNumber[] = []
      for (const block of blocks) {
        // The text of a table row is in its cells
        const element = (block.element as HTMLTableRowElement).cells?.[0] || block.element
        // A block that was just rendered again keeps its number, until its line is searched
        if (element.isConnected) {
          const rect = element.getBoundingClientRect()
          const isNear = rect.height && rect.bottom - origin > from && rect.top - origin < to
          block.y = isNear ? rect.top - origin + firstLineMiddle(element) : undefined
        }
        if (block.y !== undefined) numbers.push({ line: block.line, y: block.y })
      }
      return numbers
    },
  }
}

/**
 * The numbers of the lines of a textarea. It does not tell where they are: they are measured in a
 * copy, where only the lines that change are replaced, to stay fast in a long file.
 */
function sourceNumbers(textarea: HTMLTextAreaElement, copy: HTMLElement) {
  let lines: string[] = []
  const createLine = (text: string) => {
    const line = document.createElement('div')
    // An empty line would have no height
    line.textContent = text || '\u200b'
    return line
  }
  return {
    refresh(): number {
      const before = lines
      lines = textarea.value.split('\n')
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
      return lines.length
    },
    resize() {
      copyTextStyle(textarea, copy)
    },
    between(from: number, to: number): LineNumber[] {
      const all = copy.children as HTMLCollectionOf<HTMLElement>
      let low = 0
      let high = all.length - 1
      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (all[middle].offsetTop <= from) low = middle
        else high = middle - 1
      }
      const half = parseFloat(getComputedStyle(textarea).lineHeight) / 2
      const numbers: LineNumber[] = []
      for (let line = low; line < all.length; line++) {
        const y = all[line].offsetTop
        if (y > to) break
        numbers.push({ line, y: y + half })
      }
      return numbers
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

let isShown = true
let stop: () => void
/** Gives the text of the file */
let getMarkdown: () => string

const setLineCount = (count: number) =>
  document.body.style.setProperty('--vmd-line-digits', String(Math.max(4, String(count).length)))

function start(): () => void {
  const { ir, wysiwyg, sv } = window.vditor.vditor
  const source: HTMLTextAreaElement = sv.element
  const layer = new ScrollLayer('vmd-line-numbers-gutter', 'vmd-line-numbers-clip')
  const copy = document.createElement('div')
  const hidden = document.createElement('div')
  hidden.className = 'vmd-line-numbers-copy'
  hidden.setAttribute('aria-hidden', 'true')
  hidden.append(copy)
  document.body.append(hidden)

  const sourceView = sourceNumbers(source, copy)
  const views = new Map<HTMLElement, ReturnType<typeof blockNumbers>>([
    [ir.element, blockNumbers(ir.element, getMarkdown)],
    [wysiwyg.element, blockNumbers(wysiwyg.element, getMarkdown)],
    [source, sourceView],
  ])
  /** Editors whose lines must be searched again */
  const changed = new Set(views.keys())
  let shown: HTMLElement
  let frame = 0
  let timer: number

  const draw = () => {
    frame = 0
    const editor = [...views.keys()].find((element) => element.getClientRects().length)
    if (!editor) {
      layer.hide()
      return
    }
    // The lines are not known at all yet: no need to wait
    if (editor !== shown && changed.has(editor)) refresh(editor)
    shown = editor
    const { from, to, origin } = layer.begin(editor)
    const numbers: HTMLElement[] = []
    let last = -Infinity
    for (const { line, y } of views.get(editor).between(from, to, origin)) {
      // Several blocks may start on the same line of the screen
      if (y - last < numberHeight) continue
      last = y
      const number = document.createElement('div')
      number.textContent = String(line + 1)
      number.style.top = y - numberHeight / 2 + 'px'
      numbers.push(number)
    }
    layer.content.replaceChildren(...numbers)
  }
  const drawLater = () => {
    frame ||= requestAnimationFrame(draw)
  }
  const refresh = (editor: HTMLElement) => {
    changed.delete(editor)
    const count = views.get(editor).refresh()
    setLineCount(count)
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
      drawLater()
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
      if (!records.every(({ target }) => isDrawn(target))) refreshLater(element)
    })
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return observer
  })
  watchValue(source, refreshSource)
  source.addEventListener('input', refreshSource)
  const onScroll = ({ target }: Event) => {
    if (layer.scrolled(target)) drawLater()
  }
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', drawLater)
  const stopListening = listenToMoves(drawLater)
  document.body.classList.add('vmd-line-numbers')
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
    document.body.classList.remove('vmd-line-numbers')
    layer.remove()
    hidden.remove()
  }
}

function update(isEnabled: boolean) {
  stop?.()
  stop = isEnabled && isShown ? start() : undefined
  window.vditor.vditor.toolbar.element
    .querySelector('[data-type="line-numbers"]')
    ?.classList.toggle('vditor-menu--current', isShown)
}

/** For a new editor: the choice made with the button is kept. */
export function initLineNumbers(isEnabled: boolean, getFileMarkdown: () => string) {
  getMarkdown = getFileMarkdown
  update(isEnabled)
}

export function setLineNumbers(isWanted: boolean) {
  isShown = isWanted
  update(true)
}

/** Returns whether they are shown now. */
export function toggleLineNumbers(): boolean {
  setLineNumbers(!isShown)
  return isShown
}
