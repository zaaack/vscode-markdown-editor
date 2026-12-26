import { htmlOf, keepRead } from './block-texts'
import { redrawDiagrams } from './diagrams'
import { withoutState } from './inline-html'

const rendered = '[data-render="1"] > :is(.language-math, .language-echarts, .language-plantuml, .language-mindmap)'
const diagrams = '[data-render="1"] > .language-mermaid'

const indexOf = (node: Node) => Array.prototype.indexOf.call(node.parentNode.childNodes, node)

/**
 * Vditor adds the changes to the undo history after a delay. Before that delay:
 * - typing just after the document is opened, or the mode changed, could not be undone;
 * - undoing just after typing did nothing, or undid the previous change.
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
    if (!(block instanceof Element) || !block.querySelector(`${rendered}, ${diagrams}`)) return htmlOf(block)
    const copy = document.createElement('div')
    copy.append(block.cloneNode(true))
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
  /** Gives the content to record, with the caret, without changing anything in the editor. */
  const addCaret = (): string => {
    const { currentMode, [currentMode]: { element } } = editor
    if (currentMode === 'sv') return vditorAddCaret.call(undo, editor)
    const texts = readRecords(element)
    const selection = getSelection()
    if (!selection.rangeCount || element.querySelector('wbr')) return texts.join('')
    const { startContainer, startOffset } = selection.getRangeAt(0)
    if (startContainer === element) texts.splice(startOffset, 0, '<wbr>')
    else if (element.contains(startContainer)) {
      const path: number[] = []
      let block: Node = startContainer
      for (; block.parentNode !== element; block = block.parentNode) path.unshift(indexOf(block))
      const copy = block.cloneNode(true)
      const range = document.createRange()
      range.setStart(path.reduce((node, index) => node.childNodes[index], copy), startOffset)
      range.insertNode(document.createElement('wbr'))
      texts[indexOf(block)] = toRecord(copy)
    }
    return texts.join('')
  }
  undo.addCaret = addCaret
  /** Mode whose content was added to the history since it is shown. */
  let recordedMode = ''

  const withoutCaret = (text: string) => withoutState(text).replace('<wbr>', '')
  undo.addToUndoStack = (...args: unknown[]) => {
    recordedMode = editor.currentMode
    const { undoStack, lastText } = undo[editor.currentMode]
    const text = addCaret()
    // A step that only moves the caret would look like an undo that does nothing
    if (undoStack.length && withoutCaret(lastText) === withoutCaret(text)) return
    undo.addCaret = () => text
    addToUndoStack.apply(undo, args)
    undo.addCaret = addCaret
  }
  // The diagrams are not in the history: puts them back before Vditor scrolls to the caret
  undo.renderDiff = (...args: unknown[]) => {
    const { element } = editor[editor.currentMode]
    const innerHTML = Object.getOwnPropertyDescriptor(element, 'innerHTML')
    if (innerHTML) {
      const set = (html: string) => {
        innerHTML.set.call(element, html)
        redrawDiagrams(element)
      }
      Object.defineProperty(element, 'innerHTML', { ...innerHTML, set })
    }
    try {
      renderDiff.apply(undo, args)
    } finally {
      if (innerHTML) Object.defineProperty(element, 'innerHTML', innerHTML)
    }
  }
  undo.clearStack = (...args: unknown[]) => {
    recordedMode = ''
    clearStack.apply(undo, args)
  }

  const record = () => {
    if (editor[editor.currentMode].composingLock) return
    undo.addToUndoStack(editor)
  }
  const recordBeforeEdit = () => {
    if (recordedMode !== editor.currentMode) record()
  }
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    const { parentElement } = editor[mode].element
    for (const type of ['keydown', 'paste', 'cut', 'drop']) {
      parentElement.addEventListener(type, recordBeforeEdit, true)
    }
  }
  // The shortcuts also click on the buttons
  editor.toolbar.element.addEventListener(
    'click',
    (event: Event) => {
      const target = event.target as Element
      if (target.closest('[data-type="undo"], [data-type="redo"]')) record()
    },
    true
  )
}
