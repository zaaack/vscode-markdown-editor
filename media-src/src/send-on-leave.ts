/**
 * Vditor tells what was typed after almost a second. When the user goes elsewhere before that, it
 * is sent at once: VS Code ignores what an editor that is not active any more sends.
 */

const editKeys = ['Enter', 'Backspace', 'Delete', 'Tab']

let isTyped = false

/** What was typed is sent the usual way. */
export function markSent() {
  isTyped = false
}

export function sendOnLeave(send: () => void) {
  const typed = ({ target }: Event) => {
    if ((target as Element).closest?.('.vditor-reset[contenteditable="true"], .vditor-sv')) isTyped = true
  }
  for (const name of ['beforeinput', 'paste', 'cut', 'drop']) document.addEventListener(name, typed, true)
  document.addEventListener('keydown', (event) => {
    if (editKeys.includes(event.key)) typed(event)
  }, true)
  window.addEventListener('blur', () => {
    if (!isTyped) return
    isTyped = false
    send()
  })
}
