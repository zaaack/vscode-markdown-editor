import { withoutShownTags } from './inline-html'

const rendered = '[data-render="1"] > :is(.language-math, .language-echarts, .language-plantuml, .language-mindmap)'

/**
 * Vditor adds the changes to the undo history after a delay. Before that delay:
 * - typing just after the document is opened, or the mode changed, could not be undone;
 * - undoing just after typing did nothing, or undid the previous change.
 */
export function fixUndo() {
  const editor = vditor.vditor as any
  const { undo } = editor
  const { addToUndoStack, addCaret, clearStack } = undo
  /** Mode whose content was added to the history since it is shown. */
  let recordedMode = ''

  // Nor which block shows its source
  const withoutCaret = (text: string) =>
    withoutShownTags(text)
      .replace('<wbr>', '')
      .replace(/ vditor-ir__node--expand/g, '')
      .replace(/(<pre class="vditor-wysiwyg__pre") style="(?:display: ?(?:none|block);?)?"/g, '$1')
  const isRecorded = () => {
    const { undoStack, lastText } = undo[editor.currentMode]
    const { element } = editor[editor.currentMode]
    if (!undoStack.length) return false
    const isLast = (text: string) => withoutCaret(lastText) === withoutCaret(text)
    if (editor.currentMode === 'sv') return isLast(element.value)
    // The history has the source of the formulas and charts, not what they show
    return isLast(element.innerHTML) ||
      (!!element.querySelector(rendered) && isLast(addCaret.call(undo, editor)))
  }
  undo.addToUndoStack = (...args: unknown[]) => {
    recordedMode = editor.currentMode
    // A step that only moves the caret would look like an undo that does nothing
    if (!isRecorded()) addToUndoStack.apply(undo, args)
  }
  undo.clearStack = (...args: unknown[]) => {
    recordedMode = ''
    clearStack.apply(undo, args)
  }

  const record = () => {
    if (editor[editor.currentMode].composingLock) return
    // Setting the focus while a key is pressed breaks the first input, see Vditor's
    // recordFirstPosition()
    undo.addCaret = () => addCaret.call(undo, editor)
    undo.addToUndoStack(editor)
    delete undo.addCaret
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
