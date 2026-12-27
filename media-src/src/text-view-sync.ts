/** Follows the text views of the file in VS Code, and tells them which line is shown here. */

import { isAligned, takeAwaited } from './diff-spaces'
import { isPlaced, markPlaced, scrollerOf, showLine, topLine } from './split-scroll'

/** The text of the file, as long as `element` does not change: it is slow to get from Vditor. */
let known: { element: HTMLElement; markdown: string } | undefined
const changes = new MutationObserver(() => (known = undefined))

function markdownOf(element: HTMLElement, getMarkdown: () => string): string {
  if (element instanceof HTMLTextAreaElement) return element.value
  if (known?.element !== element) {
    known = { element, markdown: getMarkdown() }
    changes.disconnect()
    changes.observe(element, { childList: true, characterData: true, subtree: true })
  }
  return known.markdown
}

/** The editor of the current mode, unless it is not shown (preview alone) or not ready. */
function shownEditor() {
  const mode = window.vditor?.vditor?.currentMode
  const element = mode && scrollerOf(mode)
  return element?.offsetParent ? { mode, element } : undefined
}

/** Whether the preview tells the line in its middle, and not the one at its top */
let tellsMiddle = false
let lastPreviewMove = 0

/**
 * Some previews tell the line at their top, others the one in their middle. When the user starts to
 * scroll a preview, it still shows nearly the same text as the editor: the line is close to the one
 * of the editor at one of these heights. Gives `above` for this height: see `topLine`.
 */
function followPreview(line: number, mode: string, markdown: string, above: number, below: number): number {
  const middle = above - (above + window.innerHeight + below) / 2
  const isStart = Date.now() - lastPreviewMove > 500
  lastPreviewMove = Date.now()
  if (isStart) {
    const [atTop, atMiddle] = [topLine(mode, markdown, above), topLine(mode, markdown, middle)]
    const [toTop, toMiddle] = [Math.abs(line - atTop), Math.abs(line - atMiddle)]
    // Too far from both after a big move: as the last time
    if (Math.min(toTop, toMiddle) < (atMiddle - atTop) / 2) tellsMiddle = toMiddle < toTop
  }
  return tellsMiddle ? middle : above
}

/**
 * Moves to the `line` that a text view has at its top, or that a preview tells when there is `below`:
 * how much lower than the editor it ends. `onMove` tells the other side of a diff.
 */
export function followTextView(
  line: number,
  getMarkdown: () => string,
  onMove?: (element: HTMLElement) => void,
  above?: number,
  below?: number
) {
  const editor = shownEditor()
  if (!editor) return
  takeAwaited(editor.element)
  const markdown = markdownOf(editor.element, getMarkdown)
  const place = below === undefined ? above : followPreview(line, editor.mode, markdown, above, below)
  // The very top, with the space above the first line
  showLine(editor.mode, markdown, line || -1, onMove, place)
}

/** Sends the line at the top, if the user is the one who moved the view, or if `isForced`. */
export function sendLine(getMarkdown: () => string, above?: number, isForced = false) {
  const editor = shownEditor()
  if (!editor) return
  const { mode, element } = editor
  if (isForced) takeAwaited(element)
  else if (isAligned(element)) {
    // Not marked as placed: the other side would miss a move that is not told yet
    if (!takeAwaited(element)) return
  } else {
    if (isPlaced(element)) return
    markPlaced(element)
  }
  const line = Math.max(0, topLine(mode, markdownOf(element, getMarkdown), above))
  vscode.postMessage({ command: 'scroll-line', line })
}
