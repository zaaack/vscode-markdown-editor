/**
 * Whether the cells of the tables wrap, as in the preview of VS Code, or stay on one line and the
 * table scrolls, as Vditor does. See main.css.
 */

let isOff = false

/** To call each time Vditor is created: the choice made with the button is kept. */
export function showTableWrap() {
  document.body.classList.toggle('vmd-table-nowrap', isOff)
  window.vditor.vditor.toolbar.element
    .querySelector('[data-type="table-wrap"]')
    ?.classList.toggle('vditor-icon--current', isOff)
}

export function setTableWrap(isWrapping: boolean) {
  isOff = !isWrapping
  showTableWrap()
}

/** Returns whether the cells wrap now. */
export function toggleTableWrap(): boolean {
  setTableWrap(isOff)
  return !isOff
}
