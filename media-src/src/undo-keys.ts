/**
 * VS Code also gets Ctrl+Z, and undoes the last change of the file after Vditor has undone its own.
 * That change could be what Vditor had just undone: the text came back, and the view went to the
 * beginning of the file. Only one of them must do it.
 */

/** Whether VS Code can undo the changes of the file: it cannot in a diff. */
let canUndoFile = false
export const setCanUndoFile = (value: boolean) => {
  canUndoFile = value
}
export const isFileUndone = () => canUndoFile && !document.body.classList.contains('vmd-in-diff')

export function handleUndoKeys() {
  // Once Vditor has handled the key, and before VS Code gets it
  document.addEventListener('keydown', (event) => {
    // As VS Code recognises them
    const isRedo = event.keyCode === 89 || (event.keyCode === 90 && event.shiftKey)
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !(isRedo || event.keyCode === 90)) return
    const editor = window.vditor?.vditor as any
    if (!editor) return
    const { currentMode, [currentMode]: { element }, undo, toolbar } = editor
    const { undoStack, redoStack } = undo[currentMode]
    const target = event.target as Element
    const isInField = target !== element && target.matches('input, textarea')
    // Nothing was changed in this mode: the changes that were made elsewhere can still be undone
    if (!isInField && isFileUndone() && undoStack.length < 2 && !redoStack.length) return
    event.stopPropagation()
    if (isInField || event.defaultPrevented) return
    event.preventDefault()
    toolbar.elements[isRedo ? 'redo' : 'undo'].firstElementChild.dispatchEvent(new CustomEvent('click'))
  })
}
