/**
 * Renders the alerts of GitHub (`> [!NOTE]`) in the ir and wysiwyg modes, and in the preview.
 *
 * Vditor can do it, but then it rewrites `> [!NOTE]` as `> [!NOTE] ✏️ Note` in the file, so its
 * option is turned off. Here the content is left as it is: only an attribute is set on the quote,
 * and main.css shows a title in place of its first line, except while the caret is there.
 * See https://github.com/88250/lute/issues/251
 */

/** On the quotes that are alerts, with their type. */
export const alertAttribute = 'data-vmd-alert'
/** On those whose first line is shown as it is written, to edit it. */
export const editedAlertAttribute = 'data-vmd-alert-edited'

/** The whole first line, as on GitHub: with a title after it, it is a simple quote. */
const firstLine = /^[\u200b\s]*\[!(note|tip|important|warning|caution)\][ \t\u200b]*(\n|$)/i

interface Alert {
  type: string
  /** The texts that start the quote: typing cuts them in several nodes. */
  texts: Text[]
  /** The length of the first line in these texts, with its line feed. */
  length: number
}

/** The first line of `quote`, if it makes it an alert. */
function readAlert(quote: Element): Alert | undefined {
  const paragraph = quote.firstElementChild
  if (paragraph?.tagName !== 'P') return
  const texts: Text[] = []
  let next = paragraph.firstChild
  for (; next instanceof Text; next = next.nextSibling) texts.push(next)
  const start = texts.map(({ data }) => data).join('')
  const found = start.match(firstLine)
  if (!found) return
  // What follows is on the next line, or in another block
  const endsLine = found[2] || !next || next.nodeName === 'BR' ||
    (next instanceof Element && next.hasAttribute('data-soft-break'))
  const isAlone = start.length === found[0].length && !paragraph.textContent.slice(start.length).trim()
  if (!endsLine || (isAlone && !paragraph.nextElementSibling)) return
  return { type: found[1].toLowerCase(), texts, length: found[0].length }
}

/** Whether this place is in the first line of the alert, or at one of its ends. */
function isInFirstLine({ texts, length }: Alert, node: Node, offset: number): boolean {
  let end = texts.map(({ data }) => data).join('').slice(0, length).trimEnd().length
  const last = texts.find(({ data }) => {
    if (end <= data.length) return true
    end -= data.length
    return false
  })
  const line = document.createRange()
  line.setStart(texts[0].parentNode, 0)
  line.setEnd(last, end)
  return line.isPointInRange(node, offset)
}

/** Whether the selection starts or ends in the first line of the alert. */
function isEdited(quote: Element, alert: Alert): boolean {
  const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection()
  return (quote.contains(anchorNode) && isInFirstLine(alert, anchorNode, anchorOffset)) ||
    (quote.contains(focusNode) && isInFirstLine(alert, focusNode, focusOffset))
}

function setAttribute(element: Element, name: string, value: string | undefined) {
  if (value === undefined) element.removeAttribute(name)
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

/** `isUsed`: whether the caret is where the user put it. */
export function markAlerts(root: Element, isUsed: boolean) {
  for (const quote of root.querySelectorAll('blockquote')) {
    const alert = readAlert(quote)
    setAttribute(quote, alertAttribute, alert?.type)
    setAttribute(quote, editedAlertAttribute, alert && isUsed && isEdited(quote, alert) ? '' : undefined)
  }
}

/**
 * In the preview, a line feed is a space: the first line is hidden by an element, which can be
 * added there as this content is never read back.
 */
function markPreview(root: Element) {
  for (const quote of root.querySelectorAll(`blockquote:not([${alertAttribute}])`)) {
    const alert = readAlert(quote)
    if (!alert) continue
    const { type, texts: [text], length } = alert
    quote.setAttribute(alertAttribute, type)
    const next = text.nextSibling
    if (length === text.data.length && next?.nodeName === 'BR') next.remove()
    text.splitText(length)
    const line = document.createElement('span')
    line.className = 'vmd-alert-line'
    text.replaceWith(line)
    line.append(text)
  }
}

/** Whether the title of an alert is above the text of `element`, in its padding. */
export const hasAlertTitle = (element: Element) =>
  element.matches(`[${alertAttribute}]:not([${editedAlertAttribute}]) > p:first-child`)

/** Where the title of the alert is shown, if `node` is in the first line that it replaces. */
export function alertTitleOf(node: Node, offset: number): DOMRect | undefined {
  const paragraph = node.parentElement
  if (!paragraph || !hasAlertTitle(paragraph)) return
  const alert = readAlert(paragraph.parentElement)
  if (!alert || !isInFirstLine(alert, node, offset)) return
  const { left, top } = paragraph.getBoundingClientRect()
  const { paddingLeft, paddingTop } = getComputedStyle(paragraph)
  const { width, height } = getComputedStyle(paragraph, '::before')
  return new DOMRect(left + parseFloat(paddingLeft), top, parseFloat(width), Math.min(parseFloat(height), parseFloat(paddingTop)))
}

let stop = () => {}

/** To call each time Vditor is created. */
export function initAlerts() {
  stop()
  const { ir, wysiwyg, preview } = window.vditor.vditor
  const editors = [ir.element, wysiwyg.element]
  const shown = preview.element as HTMLElement
  let isMouseDown = false
  // Vditor puts the caret at the start of the text when it is loaded, and when the mode changes
  let isUsed = false
  let mode = window.vditor.vditor.currentMode
  const mark = (editor: HTMLElement) => {
    const { currentMode } = window.vditor.vditor
    if (mode !== currentMode) isUsed = false
    mode = currentMode
    markAlerts(editor, isUsed)
  }
  // Before the screen is drawn: Vditor renders the block again at each key
  const observers = editors.map((editor) => {
    const observer = new MutationObserver(() => mark(editor))
    observer.observe(editor, { childList: true, subtree: true, characterData: true })
    return observer
  })
  const previewObserver = new MutationObserver(() => markPreview(shown))
  previewObserver.observe(shown, { childList: true, subtree: true })
  const update = () => {
    // The text would move under the mouse
    if (isMouseDown) return
    for (const editor of editors) if (editor.offsetParent) mark(editor)
  }
  const press = ({ target }: MouseEvent) => {
    isMouseDown = true
    isUsed ||= editors.some((editor) => editor.contains(target as Node))
  }
  const useKeys = () => {
    if (isUsed) return
    isUsed = true
    setTimeout(update)
  }
  const release = () => {
    isMouseDown = false
    setTimeout(update)
  }
  document.addEventListener('selectionchange', update)
  document.addEventListener('mousedown', press, true)
  document.addEventListener('keydown', useKeys, true)
  window.addEventListener('mouseup', release)
  window.addEventListener('blur', release)
  editors.forEach(mark)
  markPreview(shown)
  stop = () => {
    for (const observer of [...observers, previewObserver]) observer.disconnect()
    document.removeEventListener('selectionchange', update)
    document.removeEventListener('mousedown', press, true)
    document.removeEventListener('keydown', useKeys, true)
    window.removeEventListener('mouseup', release)
    window.removeEventListener('blur', release)
  }
}
