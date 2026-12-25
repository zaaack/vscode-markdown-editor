/**
 * The text of the file that is open. Vditor reformats it a little (blank lines, `~~~`...) when it
 * loads it or changes of mode, but the file only changes with the first edit: until then, the
 * line numbers of the blocks are those of the text that was loaded.
 *
 * In a long file, it takes a second to turn the editor into markdown: this is only done once
 * something has changed in it.
 */

import { endLoading, giveMarkdown, setMarkdown } from './fix-markdown'
import { tablePanelId } from './fix-table-ir'
import { withoutState } from './inline-html'
import { isDrawn } from './match-blocks'
import { listenToModes } from './modes'
import { setConversionTime } from './pace'

interface Loaded {
  markdown: string
  mode: string
  /** Read once the browser has the time, from `html` if the editor has changed since */
  content?: string
  html: string
  /** What Vditor makes of `html` */
  value?: string
}
/** The file, until the first edit */
let loaded: Loaded | undefined
/** The last text that was asked, for what the editor had in it */
let known: { mode: string; content?: string; markdown: string } | undefined
/** Something was typed since `loaded` was read: no need to check that the text is another one */
let isTyped = false

/** Until the whole text is in the editor. `shown` is the start of `markdown` that is there for sure. */
let loading: { markdown: string; shown: string } | undefined
export function setLoading(markdown?: string, shown?: string) {
  loading = markdown === undefined ? undefined : { markdown, shown }
}

/** Whether something may have changed in the editor since `known` was read */
let isTouched = true
const onTouch = (records: MutationRecord[]) => {
  isTouched ||= records.some(({ target }) => !isDrawn(target))
}
const touches = new MutationObserver(onTouch)
/** Whether the editor still has in it what gave `known`. There is no way to know it for the source. */
function isUntouched(): boolean {
  onTouch(touches.takeRecords())
  const { currentMode } = vditor.vditor
  return !isTouched && known?.mode === currentMode && currentMode !== 'sv'
}
function setKnown(markdown: string, content?: string) {
  touches.takeRecords()
  isTouched = false
  known = { mode: vditor.vditor.currentMode, content, markdown }
}

/** What Vditor changes in a tag without changing the text: the ids for its outline, what it hides */
const notContent = /(?<=^<h[1-6]\b[^>]*) id="[^"]*"| style="(?:display: ?[a-z-]+;?)?"/g

/** The tags of a long file are nearly always the same ones */
const tags = new Map<string, string>()

function tagOf(element: Element): string {
  let tag = '<' + element.nodeName.toLowerCase()
  for (const { name, value } of element.attributes) tag += ` ${name}="${value}"`
  tag += '>'
  let content = tags.get(tag)
  if (content === undefined) {
    content = withoutState(tag).replace(notContent, '')
    if (tags.size > 5000) tags.clear()
    tags.set(tag, content)
  }
  return content
}

/**
 * All that the markdown of the editor depends on. Lute does not read what is rendered under the
 * source of a block, such as a diagram, which is drawn later.
 */
function contentOf(root?: Node): string {
  const { currentMode, [currentMode]: { element } } = vditor.vditor
  if (!root && currentMode === 'sv') return vditor.getValue()
  const parts: string[] = []
  const read = (parent: Node) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node instanceof CharacterData) parts.push(node.data)
      else if (
        node instanceof Element && node.id !== tablePanelId && !/^[12]$/.test(node.getAttribute('data-render'))
      ) {
        parts.push('\0', tagOf(node))
        read(node)
        parts.push('\0')
      }
    }
  }
  read(root || element)
  return parts.join('')
}

function toMarkdown(html: string): string {
  const { currentMode, lute } = vditor.vditor
  const markdown = currentMode === 'ir' ? lute.VditorIRDOM2Md(html) : lute.VditorDOM2Md(html)
  // As Vditor does
  return markdown.replace(/\u00a0/g, ' ')
}

/**
 * After a while, Vditor turns the text it was given into markdown for `input`, and then does not
 * call it. Only does the rest. To call at once: later, it could be for what was just typed.
 */
function skipConversion() {
  const editor = vditor.vditor as any
  const { currentMode, [currentMode]: view, options, undo } = editor
  if (currentMode === 'sv') return
  const timer = currentMode === 'ir' ? 'processTimeoutId' : 'afterRenderTimeoutId'
  clearTimeout(view[timer])
  view[timer] = window.setTimeout(() => {
    if (view.composingLock) return
    editor.devtools?.renderEchart(editor)
    undo.addToUndoStack(editor)
  }, options.undoDelay)
}

/** To call once `markdown` is in the editor, before anything else changes there. */
function setLoaded(markdown: string) {
  const { currentMode, [currentMode]: { element } } = vditor.vditor
  const isSource = currentMode === 'sv'
  const read = { markdown, mode: currentMode, html: isSource ? '' : element.innerHTML, content: isSource ? contentOf() : undefined }
  loaded = read
  isTyped = false
  setKnown(markdown)
  skipConversion()
  // Before the first change: it takes longer after
  requestIdleCallback(() => {
    if (loaded === read) loadedContent()
  }, { timeout: 3000 })
}

function loadedContent(): string {
  if (loaded.content === undefined) {
    const template = document.createElement('template')
    // Nothing has changed since it was loaded, but the user may be about to
    if (known?.content === undefined && known?.markdown === loaded.markdown && isUntouched()) {
      loaded.content = known.content = contentOf()
    } else {
      template.innerHTML = loaded.html
      loaded.content = contentOf(template.content)
    }
  }
  return loaded.content
}

/** Whether the text is still the one that was loaded. */
export function isAsLoaded(content?: string): boolean {
  // Nothing can be typed
  if (loading) return true
  if (!loaded || vditor.vditor.currentMode !== loaded.mode) return false
  if (content === undefined) {
    if (isUntouched() && known.markdown === loaded.markdown) return true
    content = contentOf()
  }
  if (loadedContent() === content) return true
  const { currentMode } = vditor.vditor
  if (currentMode === 'sv') return false
  // Something else than the text may have changed
  loaded.value ??= toMarkdown(loaded.html)
  return vditor.getValue() === loaded.value
}

export function loadMarkdown(markdown: string, clearUndo = false) {
  const start = performance.now()
  setMarkdown(markdown, clearUndo)
  // The other way takes about as long: until it is done, tells how long to wait after a key
  setConversionTime(performance.now() - start)
  setLoaded(markdown)
}

/** As `loadMarkdown`, when `markdown` was put in the editor piece by piece since `start`. */
export function endLoad(markdown: string, time: number) {
  endLoading(true)
  setConversionTime(time)
  setLoaded(markdown)
}

/** To call once the changes are sent: from then on, the file is what Vditor makes of it. */
export function forgetLoaded() {
  if (loaded) known = undefined
  loaded = undefined
}

/** The text of the file, with the changes that are about to be sent. */
export function getFileMarkdown(): string {
  if (loading) return loading.markdown
  if (isUntouched()) return known.markdown
  const content = contentOf()
  const isSame = () => loaded && (isTyped ? loadedContent() === content : isAsLoaded(content))
  const isKnown = known?.content === content && known.mode === vditor.vditor.currentMode
  setKnown(isKnown ? known.markdown : isSame() ? loaded.markdown : vditor.getValue(), content)
  return known.markdown
}

/** Same, but only the part that is in the editor while a long text is loaded. */
export const getShownMarkdown = () => loading ? loading.shown : getFileMarkdown()

/** To call each time Vditor is created. */
export function keepLoadedBetweenModes() {
  listenToModes(() => {
    const isSame = isAsLoaded()
    // As when the file is opened in the other mode
    if (isSame) giveMarkdown(loaded.markdown)
    return (isChanged) => {
      giveMarkdown()
      if (isSame && isChanged) setLoaded(loaded.markdown)
    }
  })
  touches.disconnect()
  isTouched = true
  for (const { element } of [vditor.vditor.ir, vditor.vditor.wysiwyg]) {
    element.addEventListener('beforeinput', () => (isTyped = true))
    touches.observe(element, { childList: true, subtree: true, characterData: true, attributes: true })
  }
}
