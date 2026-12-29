/**
 * In a diff, both sides show the text in the same way: the older version, whose toolbar is
 * disabled, follows the mode (ir, wysiwyg or sv) of the one that can be edited.
 */

const buttonOf = (mode: string) =>
  window.vditor.vditor.toolbar.element.querySelector<HTMLElement>(`button[data-mode="${mode}"]`)

/** The mode of the other side. It may be known before the editor is ready. */
let wanted: string | undefined
let isReady = false
let isFollowing = false

function apply() {
  const { currentMode } = window.vditor.vditor
  if (!wanted || wanted === currentMode) return
  isFollowing = true
  buttonOf(wanted)?.click()
  isFollowing = false
  // Vditor only disables the mode that is shown
  if (document.body.classList.contains('vmd-read-only')) window.vditor.disabled()
}

export function followMode(mode: string) {
  wanted = mode
  if (isReady) apply()
}

/** To call before Vditor is created again. */
export function forgetMode() {
  isReady = false
}

/** To call each time Vditor is created. `send` is given the mode, then each new one. */
export function initDiffMode(isReadOnly: boolean, send: (mode: string) => void) {
  isReady = true
  if (isReadOnly) {
    apply()
    return
  }
  send(window.vditor.vditor.currentMode)
  // The keyboard shortcuts of Vditor click on these buttons too
  window.vditor.vditor.toolbar.element.addEventListener('click', (event) => {
    const mode = (event.target as Element).closest('button[data-mode]')?.getAttribute('data-mode')
    if (mode && !isFollowing && mode !== window.vditor.vditor.currentMode) send(mode)
  }, true)
}
