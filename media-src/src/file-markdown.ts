/**
 * The text of the file that is open. Vditor reformats it a little (tables, `~~~`...) when it
 * loads it or changes of mode, but the file only changes with the first edit: until then, the
 * line numbers of the blocks are those of the text that was loaded.
 *
 * In a long file, it takes a second to turn the editor into markdown: this is only done once
 * something has changed in it.
 */

import { readContents } from './block-texts'
import { endLoading, giveMarkdown, setMarkdown, setOrigin } from './fix-markdown'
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

/** All that the markdown of the editor depends on, see `contentOf` in block-texts.ts. */
function readContent(root?: Element | DocumentFragment): string {
  const { currentMode, [currentMode]: { element } } = vditor.vditor
  if (!root && currentMode === 'sv') return vditor.getValue()
  return readContents(root || element).join('')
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

/** The content of the editor, except for the source */
function readEditor(): string {
  const { currentMode, [currentMode]: { element } } = vditor.vditor
  return currentMode === 'sv' ? '' : element.innerHTML
}

/** To call once `markdown` is in the editor, before anything else changes there. */
function setLoaded(markdown: string) {
  const { currentMode } = vditor.vditor
  const read = { markdown, mode: currentMode, html: readEditor(), content: currentMode === 'sv' ? readContent() : undefined }
  loaded = read
  setOrigin(markdown, read.html)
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
      loaded.content = known.content = readContent()
    } else {
      template.innerHTML = loaded.html
      loaded.content = readContent(template.content)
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
    content = readContent()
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
  const content = readContent()
  const isSame = () => loaded && (isTyped ? loadedContent() === content : isAsLoaded(content))
  const isKnown = known?.content === content && known.mode === vditor.vditor.currentMode
  setKnown(isKnown ? known.markdown : isSame() ? loaded.markdown : vditor.getValue(), content)
  return known.markdown
}

/** Same, but only the part that is in the editor while a long text is loaded. */
export const getShownMarkdown = () => withoutReturns(loading ? loading.shown : getFileMarkdown())

/** To find the lines: a text as VS Code has it may end them as Windows does. */
const withoutReturns = (text: string) => text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text

/** To call each time Vditor is created. */
export function keepLoadedBetweenModes() {
  listenToModes(() => {
    const isSame = isAsLoaded()
    // As when the file is opened in the other mode
    const markdown = isSame ? loaded.markdown : vditor.getValue()
    giveMarkdown(markdown)
    return (isChanged) => {
      giveMarkdown()
      if (!isChanged) return
      if (isSame) setLoaded(markdown)
      else setOrigin(markdown, readEditor())
    }
  })
  touches.disconnect()
  isTouched = true
  for (const { element } of [vditor.vditor.ir, vditor.vditor.wysiwyg]) {
    element.addEventListener('beforeinput', () => (isTyped = true))
    touches.observe(element, { childList: true, subtree: true, characterData: true, attributes: true })
  }
}
