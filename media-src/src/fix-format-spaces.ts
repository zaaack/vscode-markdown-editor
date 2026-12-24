import { getRangeIn } from './inline-html'

const formatButtons = ['bold', 'italic', 'strike']
  .map((name) => `button[data-type="${name}"]:not(.vditor-menu--current)`)
  .join(', ')
const startBlank = /^[\s\u200b]*/
const endBlank = /[\s\u200b]*$/

/** Leaves the spaces at both ends out of `range`, unless there is nothing else in it. */
function trimRange(range: Range): boolean {
  const parts: { node: Text; start: number; end: number }[] = []
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT)
  // The root itself is not visited by nextNode()
  for (let node: Node | null = walker.currentNode; node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    if (start < end) parts.push({ node, start, end })
  }
  const textOf = ({ node, start, end }: (typeof parts)[0]) => node.data.slice(start, end)
  if (parts.every((part) => !textOf(part).replace(startBlank, ''))) return false

  let isTrimmed = false
  for (const part of parts) {
    const text = textOf(part)
    const { length } = text.match(startBlank)[0]
    if (length) {
      range.setStart(part.node, part.start + length)
      isTrimmed = true
    }
    if (length < text.length) break
  }
  for (const part of parts.reverse()) {
    const text = textOf(part)
    const { length } = text.match(endBlank)[0]
    if (length) {
      range.setEnd(part.node, part.end - length)
      isTrimmed = true
    }
    if (length < text.length) break
  }
  return isTrimmed
}

/**
 * Bold, italic and strikethrough: Vditor adds the marks right around the selection in the ir
 * and sv modes. With a space at one end, as after a double click on Windows, `**word **` is not
 * bold in markdown. The spaces are left out of the selection before Vditor reads it.
 * See https://github.com/Vanessa219/vditor/issues/1961
 */
export function fixFormatSpaces() {
  const editor = vditor.vditor as any
  // The shortcuts also click on the buttons
  editor.toolbar.element.addEventListener(
    'click',
    (event: Event) => {
      const { currentMode } = editor
      // In the wysiwyg mode, the spaces are moved out when the markdown is written
      if (currentMode === 'wysiwyg' || !(event.target as Element).closest(formatButtons)) return
      const { element } = editor[currentMode]
      if (currentMode === 'sv') {
        const { value, selectionStart, selectionEnd } = element as HTMLTextAreaElement
        const text = value.slice(selectionStart, selectionEnd)
        if (!text.trim()) return
        element.setSelectionRange(
          selectionStart + text.length - text.trimStart().length,
          selectionEnd - text.length + text.trimEnd().length
        )
        return
      }
      const range = getRangeIn(element)?.cloneRange()
      if (!range || range.collapsed || !trimRange(range)) return
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    },
    true
  )
}
