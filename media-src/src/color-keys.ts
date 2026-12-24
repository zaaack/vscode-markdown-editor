/**
 * The keys around the tags of the colors, which are never shown (see colorAttribute). As the
 * caret has the same place on both sides of such a tag, it is put on the right side before the
 * text changes:
 * - what is typed after a colored text has its color, what is typed before it does not;
 * - Backspace and Delete remove the visible character, not the color;
 * - Enter in a colored text gives two colored texts, as a pair cannot be in two blocks.
 */

import { blocks, cutColors, hasKind, Kind } from './color-tags'
import {
  colorAttribute, contentAttribute, findBeside, findPairAround, findPairOf, getRangeIn,
  moveOverColorTags, notifyDeletion, parseTag, placeCaret, readTag, tagSelector,
} from './inline-html'

/** Holds the caret where the browser would put it in the colored text next to it. */
const createHost = () => document.createTextNode('\u200b')

/** Where the caret is after the color was removed at the end of a colored text. */
let exit: Text | null = null

export const isLeavingColor = (range: Range) => !!exit && range.startContainer === exit

/** What is typed next at the end of a colored text does not have its color. */
export function leaveColor(range: Range, kind?: Kind) {
  const closing = [true, false]
    .flatMap((isBefore) => findBeside(range, isBefore).colorTags)
    .filter((tag) => parseTag(tag).isClosing)
    .filter((tag) => !kind || hasKind(readTag(findPairOf(tag).open), kind))
  if (!closing.length) return
  const last = closing.reduce((a, b) =>
    a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? b : a
  )
  exit = createHost()
  last.after(exit)
  const caret = document.createRange()
  caret.setStart(exit, exit.length)
  placeCaret(caret)
}

/** The collapsed range at the start or at the end of `range`. */
function endOf(range: Range, isStart: boolean): Range {
  const caret = range.cloneRange()
  caret.collapse(isStart)
  return caret
}

/** Without the color tags that are at the ends of the selection. */
function withoutOuterTags(range: Range): Range {
  const start = moveOverColorTags(endOf(range, true), false)
  const end = moveOverColorTags(endOf(range, false), true)
  const result = range.cloneRange()
  if (start.startContainer instanceof Text) result.setStart(start.startContainer, start.startOffset)
  if (end.startContainer instanceof Text) result.setEnd(end.startContainer, end.startOffset)
  // The end goes before the start if only tags are selected
  return result.collapsed ? range : result
}

/** The same place as `caret`, in a text: the arrow keys do not work well from between tags. */
function inText(caret: Range): Range {
  const before = moveOverColorTags(caret, true)
  if (findBeside(before, true).node instanceof Text) return before
  const after = moveOverColorTags(caret, false)
  return findBeside(after, false).node instanceof Text ? after : caret
}

const blockOf = (node: Node) =>
  (node instanceof Element ? node : node.parentElement).closest(blocks)

const isEmpty = (node: Node) => !node.textContent.replace(/\u200b/g, '')

/** The colored text around `node`, or null. */
function findColorAround(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  const content = element.closest(`[${colorAttribute}] + [${contentAttribute}]`)
  const pair = content && findPairAround(content)
  return pair ? { content, pair } : null
}

/** Whether a part of a colored text is in `range`, or next to it. */
const touchesColors = (range: Range) =>
  !!findColorAround(range.startContainer) ||
  !!findColorAround(range.endContainer) ||
  findBeside(endOf(range, true), true).colorTags.length > 0 ||
  findBeside(endOf(range, false), false).colorTags.length > 0 ||
  !!range.cloneContents().querySelector(`[${colorAttribute}]`)

/**
 * Deletes what is selected next to color tags, where the browser would also delete a part of
 * the tags. Returns where the caret is then, or null if it is left to the browser, which has to
 * join the blocks. Before `typing`, a text that gets empty keeps its color for the next one.
 */
function deleteBesideTags(range: Range, before: 'typing' | 'newBlock' | 'nothing'): Range | null {
  const block = blockOf(range.startContainer)
  const selected = range.cloneContents()
  // The browser does not delete a selection that was just moved when Enter is pressed
  if ((before !== 'newBlock' && !touchesColors(range)) || block !== blockOf(range.endContainer)) return null
  // The other tags are deleted along with the other one of their pair, see inline-html.ts
  if (selected.querySelector(`${tagSelector}:not([${colorAttribute}])`)) return null
  const rest = block.cloneNode(true) as Element
  rest.querySelectorAll(tagSelector).forEach((tag) => tag.remove())
  const length = range.toString().length
  const isAll = rest.textContent.replace(/\u200b/g, '').trim().length <= length
  if (isAll && before === 'nothing') return null

  const caret = range.cloneRange()
  caret.deleteContents()
  for (let color = findColorAround(caret.startContainer); color && isEmpty(color.content);) {
    const { content, pair } = color
    if (before === 'typing') {
      const host = createHost()
      content.replaceChildren(host)
      caret.setStart(host, host.length)
      break
    }
    caret.setStartBefore(pair.open)
    for (const node of [pair.open, content, pair.close]) node.remove()
    color = findColorAround(caret.startContainer)
  }
  if (isAll && before === 'newBlock') {
    const host = createHost()
    caret.insertNode(host)
    caret.setStart(host, host.length)
  }
  caret.collapse(true)
  return caret
}

/**
 * What Delete removes if it is before a color tag: the browser would take the first character
 * of the tag. Otherwise, returns `range`.
 */
function selectNext(range: Range, isWord: boolean): Range {
  if (!findBeside(range, false).colorTags.length) return range
  const next = moveOverColorTags(range, false)
  const { startContainer: text, startOffset } = next
  if (!(text instanceof Text)) return next
  const granularity = isWord ? 'word' : 'grapheme'
  const [first] = new Intl.Segmenter(undefined, { granularity }).segment(text.data.slice(startOffset))
  if (first) next.setEnd(text, startOffset + first.segment.length)
  return next
}

function handleKeys(root: HTMLElement, isIr: boolean) {
  const editor = root.parentElement
  const getRange = () => (root.querySelector(`[${colorAttribute}]`) ? getRangeIn(root) : null)

  /** Until the browser has changed the text, see main.css. */
  const keepTags = () => {
    editor.setAttribute('data-html-editing', '')
    setTimeout(releaseTags)
  }
  const releaseTags = () => editor.removeAttribute('data-html-editing')

  /** Puts the caret in the text next to the tags. */
  const settle = () => {
    const range = getRange()
    if (!range?.collapsed || isLeavingColor(range)) return
    const { startContainer, startOffset } = range
    const caret = inText(range)
    if (caret.startContainer === startContainer && caret.startOffset === startOffset) return
    placeCaret(caret)
    if (startContainer instanceof Text && startContainer.data === '\u200b') startContainer.remove()
  }

  /** Whether the selection is deleted, otherwise the browser has to do it. */
  const deleteSelection = (range: Range, isReplaced: boolean): boolean => {
    const selected = cutColors(root, withoutOuterTags(range), false, isIr)
    const caret = deleteBesideTags(selected, isReplaced ? 'typing' : 'nothing')
    if (!caret) keepTags()
    placeCaret(caret || selected)
    return !!caret
  }

  const beforeTyping = () => {
    let range = getRange()
    if (!range || isLeavingColor(range)) return
    if (!range.collapsed) {
      if (!deleteSelection(range, true)) return
      range = getRangeIn(root)
      const { startContainer } = range
      if (isEmpty(startContainer) && findColorAround(startContainer)) return
    }
    const caret = moveOverColorTags(range, true)
    const isAfterText = findBeside(caret, true).node instanceof Text
    if (!isAfterText && findBeside(caret, false).colorTags.length) {
      const host = createHost()
      caret.insertNode(host)
      caret.setStart(host, host.length)
      caret.collapse(true)
    }
    placeCaret(caret)
  }

  /** Alone in the block that Enter adds before a colored text. */
  let blockHost: Text | null = null

  /**
   * Deletes a selection that goes from a block to another, and leaves these two blocks: it is
   * what Enter gives. The browser would copy the tags. Returns whether it is done.
   */
  const deleteBetweenBlocks = (range: Range): boolean => {
    const ends = [blockOf(range.startContainer), blockOf(range.endContainer)]
    const selected = cutColors(root, withoutOuterTags(range), true, isIr)
    placeCaret(selected)
    const otherTags = `${tagSelector}:not([${colorAttribute}])`
    // Neither cells nor code can be joined like this
    const isInText = ends.every((block) => block !== root && !block.closest('table, pre:not(.vditor-reset)'))
    if (!isInText || selected.cloneContents().querySelector(otherTags)) return false
    selected.deleteContents()
    for (const block of ends) {
      if (isEmpty(block) && !block.querySelector('br, img, input')) block.append(document.createElement('br'))
    }
    selected.setStart(ends[1], 0)
    selected.collapse(true)
    placeCaret(inText(selected))
    return true
  }

  /** To call before Enter. Returns whether there is nothing left to do. */
  const beforeNewBlock = (): boolean => {
    let range = getRange()
    if (!range || (!range.collapsed && !touchesColors(range))) return false
    keepTags()
    if (!range.collapsed && blockOf(range.startContainer) !== blockOf(range.endContainer)) {
      return deleteBetweenBlocks(range)
    }
    if (!range.collapsed) range = withoutOuterTags(range)
    range = cutColors(root, range, true, isIr)
    if (!range.collapsed) range = deleteBesideTags(range, 'newBlock') || range
    if (range.collapsed && findBeside(range, false).colorTags.length) {
      // One of the blocks gets the host, the other one has the text next to the tags
      const host = createHost()
      const isAtStart = !findBeside(range, true).node
      range.insertNode(host)
      blockHost = isAtStart ? host : null
      range.setStart(host, isAtStart ? host.length : 0)
      range.collapse(true)
    }
    placeCaret(range)
    setTimeout(settle)
    return false
  }

  editor.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing) return
      // The next key may come before the timers
      releaseTags()
      if (event.key.startsWith('Arrow')) return settle()
      const hasModifier = event.ctrlKey || event.metaKey || event.altKey
      const replace = () => {
        event.preventDefault()
        event.stopImmediatePropagation()
        notifyDeletion(root)
      }
      if (event.key === 'Enter' && !event.shiftKey && !hasModifier) {
        if (beforeNewBlock()) replace()
        return
      }
      if (event.key !== 'Backspace' && event.key !== 'Delete') return
      let range = getRange()
      if (!range) return
      if (range.collapsed && event.key === 'Delete') range = selectNext(range, hasModifier)
      if (range.collapsed) {
        keepTags()
        placeCaret(moveOverColorTags(range, event.key === 'Backspace'))
      } else if (deleteSelection(range, false)) {
        replace()
      }
    },
    true
  )
  editor.addEventListener(
    'beforeinput',
    (event: InputEvent) => {
      if (event.isComposing) return
      if (event.inputType === 'insertText') beforeTyping()
      if (/^(delete|insertParagraph)/.test(event.inputType)) keepTags()
    },
    true
  )
  editor.addEventListener(
    'cut',
    () => {
      const range = getRange()
      if (!range || range.collapsed) return
      keepTags()
      placeCaret(cutColors(root, withoutOuterTags(range), false, isIr))
    },
    true
  )
  editor.addEventListener(
    'paste',
    (event) => {
      if (event.clipboardData?.getData('text/plain').includes('\n')) beforeNewBlock()
      else beforeTyping()
    },
    true
  )
  // After Vditor has refreshed the block
  editor.addEventListener('input', (event: InputEvent) => {
    if (event.isComposing) return
    if (event.inputType === 'insertParagraph' && blockHost?.isConnected && isEmpty(blockOf(blockHost))) {
      // As the browser does, otherwise the empty line is not saved
      blockHost.replaceWith(document.createElement('br'))
    }
    blockHost = null
    const range = event.data === '>' && getRange()
    // The end of a closing tag typed by hand
    if (range && range.collapsed) leaveColor(range)
    settle()
  })
}

/** To call each time Vditor is created, before editInlineHtml() which handles the other tags. */
export function handleColorKeys() {
  exit = null
  const { ir, wysiwyg } = vditor.vditor
  handleKeys(ir.element, true)
  handleKeys(wysiwyg.element, false)
}
