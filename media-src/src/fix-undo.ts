import { contentOf, htmlOf, keepRead, readContents } from './block-texts'
import { redrawDiagrams } from './diagrams'
import { followBlocks } from './diff-spaces'
import { tablePanelId } from './fix-table-ir'
import { leavePlace } from './keep-place'
import { replaceChanged } from './replace-changed'
import { hiddenHeight } from './sticky-headings'

const rendered = '[data-render="1"] > :is(.language-math, .language-echarts, .language-plantuml, .language-mindmap)'
const diagrams = '[data-render="1"] > .language-mermaid'

const indexOf = (node: Node) => Array.prototype.indexOf.call(node.parentNode.childNodes, node)

/** Where the caret was: in the html of a block, or in the text of the sv mode. */
type Place = { index: number; html: string } | number

const isSame = (a: string[], b: string[]) => a.length === b.length && a.every((text, i) => text === b[i])

/** The keys that do not change the text */
const moves = /^(?:Arrow|Page|Home|End|Shift|Control|Alt|Meta|Escape|CapsLock)/

/** Puts the mark of the caret in a block, if it is still the same. Returns whether it could. */
function putCaret(element: HTMLElement, { index, html }: Exclude<Place, number>): boolean {
  const block = element.childNodes[index]
  if (!(block instanceof Element)) return false
  const template = document.createElement('template')
  template.innerHTML = html
  const contentWithoutCaret = (node: Node) => {
    const copy = node.cloneNode(true) as Element
    copy.querySelector('wbr')?.remove()
    return contentOf(copy)
  }
  if (contentWithoutCaret(block) !== contentWithoutCaret(template.content.firstChild)) return false
  block.replaceWith(template.content)
  return true
}

/** Scrolls to a change when it is not on the screen: to the caret, unless other blocks have changed too. */
function showChange(element: HTMLElement, changed: Node[]) {
  const selection = getSelection()
  if (!selection.rangeCount) return
  const range = selection.getRangeAt(0)
  const { startContainer } = range
  if (!element.contains(startContainer)) return
  const parent = startContainer instanceof Element ? startContainer : startContainer.parentElement
  const { top, bottom } = range.getClientRects()[0] || parent.getBoundingClientRect()
  const view = element.getBoundingClientRect()
  const start = view.top + hiddenHeight(element)
  const isOnScreen = (block: Node) => {
    const { top, bottom } = block instanceof Element && block.getClientRects()[0] || { top: 0, bottom: 0 }
    return bottom > start && top < view.bottom
  }
  const isShown = (top >= start && bottom <= view.bottom) || (changed.length > 1 && changed.some(isOnScreen))
  if (!isShown) element.scrollTop += (top + bottom - view.top - view.bottom) / 2
}

/**
 * Vditor adds the changes to the undo history after a delay. Before that delay:
 * - typing just after the document is opened, or the mode changed, could not be undone;
 * - undoing just after typing did nothing, or undid the previous change.
 *
 * It puts the caret where the previous change was made, which may be far away: puts it where it was
 * before the change that is undone.
 *
 * To record where the caret is, it puts an element there for a while, which splits the text: the
 * browser then has an empty text selected, and what is typed after Enter in the cell of a table
 * replaced the line break. See https://github.com/Vanessa219/vditor/issues/1968
 */
export function fixUndo() {
  const editor = vditor.vditor as any
  const { undo } = editor
  const { addToUndoStack, clearStack, renderDiff } = undo
  const vditorAddCaret = Object.getPrototypeOf(undo).addCaret
  /**
   * What to record of a block: the source of the formulas and charts, not what they show. Vditor
   * only draws what has `data-render="2"` when it comes back.
   */
  const toRecord = (block: Node): string => {
    // Nobody has written these buttons
    if (block instanceof Element && block.id === tablePanelId) return ''
    if (!(block instanceof Element) || !block.querySelector(`${rendered}, ${diagrams}`)) return htmlOf(block)
    const copy = document.createElement('div')
    copy.append(block.cloneNode(true))
    // Vditor takes the source of a formula from there, and it is only there once it is drawn
    copy.querySelectorAll('[data-render="1"] > .language-math:not([data-math])').forEach((math) =>
      math.setAttribute('data-math', math.textContent))
    copy.querySelectorAll(diagrams).forEach((diagram) => {
      const preview = diagram.parentElement
      preview.setAttribute('data-render', '2')
      // Vditor does not do it for these: the history would have the whole drawings, and it would take
      // more than a second to compare them after each change
      if (!diagram.hasAttribute('data-processed')) return
      diagram.removeAttribute('data-processed')
      diagram.textContent = preview.previousElementSibling.textContent
    })
    const element = { cloneNode: () => copy, contains: () => false, querySelector: () => null, querySelectorAll: () => [] }
    return vditorAddCaret.call(undo, { currentMode: editor.currentMode, [editor.currentMode]: { element } })
  }
  const readRecords = keepRead(toRecord)
  /** The block that has the caret, with a mark there. */
  const readCaret = (element: HTMLElement): Place | undefined => {
    const selection = getSelection()
    if (!selection.rangeCount) return
    const { startContainer, startOffset } = selection.getRangeAt(0)
    if (startContainer === element || !element.contains(startContainer)) return
    const path: number[] = []
    let block: Node = startContainer
    for (; block.parentNode !== element; block = block.parentNode) path.unshift(indexOf(block))
    const copy = block.cloneNode(true)
    const range = document.createRange()
    range.setStart(path.reduce((node, index) => node.childNodes[index], copy), startOffset)
    range.insertNode(document.createElement('wbr'))
    return { index: indexOf(block), html: toRecord(copy) }
  }
  /** Gives the content to record, with the caret, without changing anything in the editor. */
  const readAll = (caret?: Place): string => {
    const { currentMode, [currentMode]: { element } } = editor
    if (currentMode === 'sv') return vditorAddCaret.call(undo, editor)
    const texts = readRecords(element)
    const selection = getSelection()
    if (!selection.rangeCount || element.querySelector('wbr')) return texts.join('')
    const { startContainer, startOffset } = selection.getRangeAt(0)
    caret ??= readCaret(element)
    if (startContainer === element) texts.splice(startOffset, 0, '<wbr>')
    else if (caret && typeof caret === 'object') texts[caret.index] = caret.html
    return texts.join('')
  }
  const addCaret = () => readAll()
  undo.addCaret = addCaret
  /** Mode whose content was added to the history since it is shown. */
  let recordedMode = ''
  /** Where the caret was before each change of the history */
  const places = new WeakMap<object, Place>()
  /** Where the caret was before the change that is not in the history yet, and the text then */
  let before: { place: Place; contents: string[]; node: Node; offset: number; isChanged?: boolean } | undefined
  /** The text of each mode when it was last added to the history */
  let recorded: { [mode: string]: string[] } = {}
  const contentsNow = (): string[] => {
    const { currentMode, [currentMode]: { element } } = editor
    return currentMode === 'sv' ? [element.value] : readContents(element).filter(Boolean)
  }
  const keepCaret = () => {
    if (before?.isChanged) return
    const { currentMode, [currentMode]: { element } } = editor
    const contents = contentsNow()
    if (before && !isSame(before.contents, contents)) {
      before.isChanged = true
      return
    }
    // Several events tell the same change
    const { anchorNode: node, anchorOffset: offset } = getSelection()
    if (before && currentMode !== 'sv' && before.node === node && before.offset === offset) return
    const place = currentMode === 'sv' ? element.selectionStart : readCaret(element)
    // What is drawn after the file is opened, such as the colors of the code, would be lost if one
    // comes back to the first step
    const history = undo[currentMode]
    const isFirst = history.undoStack.length === 1 && !history.redoStack.length
    if (isFirst && recorded[currentMode] && isSame(recorded[currentMode], contents)) {
      history.lastText = history.undoStack[0][0].diffs[0][1] = readAll(place)
    }
    before = place === undefined ? undefined : { place, contents, node, offset }
  }

  undo.addToUndoStack = (...args: unknown[]) => {
    const { currentMode } = editor
    recordedMode = currentMode
    const { undoStack } = undo[currentMode]
    const place = before?.place
    before = undefined
    const contents = contentsNow()
    // A step that only moves the caret, or draws a formula, would look like an undo that does nothing
    if (undoStack.length && recorded[currentMode] && isSame(recorded[currentMode], contents)) return
    recorded[currentMode] = contents
    const text = addCaret()
    undo.addCaret = () => text
    addToUndoStack.apply(undo, args)
    undo.addCaret = addCaret
    if (place !== undefined && undoStack.length > 1) places.set(undoStack[undoStack.length - 1], place)
  }
  undo.renderDiff = (state: object, _editor: unknown, isRedo?: boolean) => {
    const { element } = editor[editor.currentMode]
    const place = isRedo ? undefined : places.get(state)
    const innerHTML = Object.getOwnPropertyDescriptor(element, 'innerHTML')
    const { scrollTop } = element
    let kept = new Set<Node>()
    let changed: Node[] = []
    const replace = (html: string) => {
      const nodes = replaceChanged(element, readRecords(element), html)
      if (nodes) changed.push(...nodes)
      else {
        // The buttons of the tables are not in the history
        const tablePanel = element.querySelector(`#${tablePanelId}`)
        innerHTML.set.call(element, html)
        if (tablePanel) element.append(tablePanel)
        changed = [...element.childNodes]
      }
    }
    const set = (html: string) => {
      if (typeof place === 'object') replace(html.replace('<wbr>', ''))
      if (typeof place !== 'object' || !putCaret(element, place)) replace(html)
      changed = changed.filter((node) => node.parentNode === element)
      const isChanged = new Set(changed)
      kept = new Set([...element.childNodes].filter((node) => !isChanged.has(node)))
      // Nor are the diagrams: puts them back at once
      redrawDiagrams(element)
    }
    // Vditor draws all the charts again
    const blockOf = (node: Node) => {
      while (node.parentNode !== element) node = node.parentNode
      return node
    }
    const findPreviews = (selector: string) =>
      [...Element.prototype.querySelectorAll.call(element, selector)]
        .filter((found) => !selector.includes('__preview') || !kept.has(blockOf(found)))
    if (innerHTML) {
      leavePlace(element)
      Object.defineProperty(element, 'innerHTML', { ...innerHTML, set })
      element.querySelectorAll = findPreviews
    }
    try {
      renderDiff.call(undo, state, editor, isRedo)
    } finally {
      if (innerHTML) {
        Object.defineProperty(element, 'innerHTML', innerHTML)
        delete element.querySelectorAll
      }
    }
    before = undefined
    recorded[editor.currentMode] = contentsNow()
    if (editor.currentMode !== 'sv') {
      // The space above a block is not on the new one: it would seem to be somewhere else
      followBlocks()
      if (element.scrollTop !== scrollTop) element.scrollTop = scrollTop
      return showChange(element, changed)
    }
    if (typeof place === 'number') element.setSelectionRange(place, place)
    // The browser only scrolls to the caret of a field when it gets the focus
    element.blur()
    element.focus()
  }
  undo.clearStack = (...args: unknown[]) => {
    recordedMode = ''
    recorded = {}
    clearStack.apply(undo, args)
  }

  const record = () => {
    if (editor[editor.currentMode].composingLock) return
    undo.addToUndoStack(editor)
  }
  const recordBeforeEdit = (event: Event) => {
    if (recordedMode !== editor.currentMode) record()
    if (!(event instanceof KeyboardEvent && moves.test(event.key))) keepCaret()
  }
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    const { parentElement } = editor[mode].element
    for (const type of ['keydown', 'beforeinput', 'paste', 'cut', 'drop']) {
      parentElement.addEventListener(type, recordBeforeEdit, true)
    }
  }
  // The shortcuts also click on the buttons
  editor.toolbar.element.addEventListener(
    'click',
    (event: Event) => {
      const target = event.target as Element
      if (target.closest('[data-type="undo"], [data-type="redo"]')) record()
      else keepCaret()
    },
    true
  )
}
