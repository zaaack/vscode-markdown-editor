/**
 * Calls `listener` when the user is about to change the mode, also with the shortcuts of Vditor:
 * they click on these buttons too. What it returns is called once Vditor has tried to change it,
 * before the screen is drawn. To call each time Vditor is created.
 */
export function listenToModes(listener: (mode: string) => (isChanged: boolean) => void) {
  const editor = window.vditor.vditor
  editor.toolbar.element.addEventListener('click', (event) => {
    const button = (event.target as Element).closest?.<HTMLElement>('button[data-mode]')
    const mode = button?.dataset.mode
    if (!mode || mode === editor.currentMode) return
    const end = listener(mode)
    const onClick = () => finish(editor.currentMode === mode)
    const finish = (isChanged: boolean) => {
      button.removeEventListener('click', onClick)
      clearTimeout(timer)
      end(isChanged)
    }
    // Vditor listens to the button, and stops the event there
    button.addEventListener('click', onClick)
    // If the event is stopped before
    const timer = setTimeout(() => finish(false))
  }, true)
}
