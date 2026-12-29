/**
 * The marks of markdown around a text, such as **, have no size until the caret goes in them (see
 * main.css). The browser does not scroll to a caret without a size: it could be out of the
 * screen, or behind the headings that stay at the top.
 */

import { leaveRoomAbove } from './sticky-headings'

/** The line of the caret, if it is in a mark. */
function lineOfMark(root: HTMLElement): DOMRect | undefined {
  const mark = getSelection().focusNode?.parentElement?.closest('.vditor-ir__marker')
  if (!mark || !root.contains(mark)) return
  const own = mark.getBoundingClientRect()
  if (own.height) return own
  // Still hidden, inside something that is open: the text beside it is on the same line
  const lines = [...mark.closest('.vditor-ir__node').getClientRects()]
  return lines.find(({ top, bottom }) => top <= own.top && bottom >= own.top)
}

/** To call each time Vditor is created. */
export function showCaretInMarks() {
  const { element }: { element: HTMLElement } = window.vditor.vditor.ir
  // After Vditor, which opens what the caret is in
  element.addEventListener('keyup', () => {
    if (!lineOfMark(element)) return
    leaveRoomAbove(getSelection().focusNode.parentElement)
    const { top, bottom } = lineOfMark(element)
    const view = element.getBoundingClientRect()
    const above = view.top + parseFloat(element.style.scrollPaddingTop || '0')
    if (top < above) element.scrollTop += top - above
    else if (bottom > view.bottom) element.scrollTop += bottom - view.bottom
  })
}
