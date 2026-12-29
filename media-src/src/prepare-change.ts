/**
 * In a long file, the first change is the slowest one: all the text is turned into markdown, and all
 * of the table where it is. Does it as soon as the caret is in the text, a little at a time while the
 * user does nothing. In a diff, does not wait for the caret: until the first change is converted, the
 * colors are not complete.
 */

import { prepareChange } from './fix-markdown'
import { isLoading } from './load-text'
import { timeSinceUse } from './pace'

/** How long the user must have done nothing, in ms */
const rest = 150

/** What moves the caret without changing the text */
const isMove = (event: Event) => !(event instanceof KeyboardEvent) || /^(?:Arrow|Page|Home|End|Tab)/.test(event.key)

/** To call once the text of a diff is loaded, if it can be edited. */
export let prepareFirstChange = () => {}

/** To call each time Vditor is created. */
export function prepareChanges() {
  let table: Element | undefined
  let isPlanned = false
  const plan = () => {
    isPlanned = true
    setTimeout(() => requestIdleCallback(run, { timeout: 1000 }), Math.max(0, rest - timeSinceUse()))
  }
  const run = () => {
    if (timeSinceUse() < rest) return plan()
    isPlanned = table?.isConnected === false ? prepareChange() : prepareChange(table)
    if (isPlanned) plan()
  }
  prepareFirstChange = () => {
    if (!isPlanned) plan()
  }
  for (const { element } of [vditor.vditor.ir, vditor.vditor.wysiwyg]) {
    const start = (event: Event) => {
      const { anchorNode } = getSelection()
      if (isLoading() || !isMove(event) || !element.contains(anchorNode) || element.contentEditable !== 'true') return
      table = (anchorNode instanceof Element ? anchorNode : anchorNode.parentElement).closest('table')
      if (!isPlanned) plan()
    }
    element.addEventListener('click', start)
    element.addEventListener('keyup', start)
  }
}
