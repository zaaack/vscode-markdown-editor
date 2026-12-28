/** Follows the text views of the file in VS Code, and tells them which line is shown here. */

import { isPlaced, scrollerOf, setScrollTop, showLine, topLine } from './split-scroll'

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

/** Moves to the `line` that a text view has at its top. */
export function followTextView(line: number, getMarkdown: () => string) {
  const editor = shownEditor()
  if (!editor) return
  // The very top, with the space above the first line
  showLine(editor.mode, markdownOf(editor.element, getMarkdown), line || -1)
}

/** Sends the line at the top, if the user is the one who moved the view. */
export function sendLine(getMarkdown: () => string) {
  const editor = shownEditor()
  if (!editor || isPlaced(editor.element)) return
  const { mode, element } = editor
  setScrollTop(element, element.scrollTop)
  const line = Math.max(0, topLine(mode, markdownOf(element, getMarkdown)))
  vscode.postMessage({ command: 'scroll-line', line })
}
