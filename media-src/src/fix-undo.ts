import { withoutState } from './inline-html'

/** The preview of a diagram, which may be drawn after a step was recorded: this is not a change. */
const diagram = /<pre class="vditor-(?:ir|wysiwyg)__preview"[^>]*><(code|div) class="language-mermaid"[^]*?<\/\1><\/pre>/g
/** Same, if it is not drawn yet */
const undrawn = /(<pre class="vditor-(?:ir|wysiwyg)__preview" data-render=)"1"(?=><(?:code|div) class="language-mermaid">)/g
const rendered = '[data-render="1"] > :is(.language-math, .language-echarts, .language-plantuml, .language-mindmap)'

/**
 * Vditor adds the changes to the undo history after a delay. Before that delay:
 * - typing just after the document is opened, or the mode changed, could not be undone;
 * - undoing just after typing did nothing, or undid the previous change.
 */
export function fixUndo() {
  const editor = vditor.vditor as any
  const { undo } = editor
  const { addToUndoStack, clearStack } = undo
  /** Gives the content to record. Vditor only draws what has `data-render="2"` when it comes back. */
  const addCaret = (...args: unknown[]): string =>
    Object.getPrototypeOf(undo).addCaret.apply(undo, args).replace(undrawn, '$1"2"')
  undo.addCaret = addCaret
  /** Mode whose content was added to the history since it is shown. */
  let recordedMode = ''

  const withoutCaret = (text: string) => withoutState(text).replace(diagram, '').replace('<wbr>', '')
  const isRecorded = () => {
    const { undoStack, lastText } = undo[editor.currentMode]
    const { element } = editor[editor.currentMode]
    if (!undoStack.length) return false
    const isLast = (text: string) => withoutCaret(lastText) === withoutCaret(text)
    if (editor.currentMode === 'sv') return isLast(element.value)
    // The history has the source of the formulas and charts, not what they show
    return isLast(element.innerHTML) ||
      (!!element.querySelector(rendered) && isLast(addCaret(editor)))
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
    undo.addCaret = () => addCaret(editor)
    undo.addToUndoStack(editor)
    undo.addCaret = addCaret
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
