/**
 * Finds which part of the file is selected in the editor, to add a comment on it. In the ir and
 * wysiwyg modes, some of the source is not shown, such as the url of a link: the first and the last
 * words of the selection are searched in the source of their block.
 */

import { readParts, RenderedWord } from './diff-words'
import { BlockMatch, extendBlocks, matchBlocks, matchRawBlocks } from './match-blocks'
import { samePairs } from '../../src/line-diff'
import { maxDistance, splitWords } from '../../src/word-diff'

export interface Position {
  /** From 0 */
  line: number
  column: number
}
export interface SelectedPlace {
  start: Position
  end: Position
}
/** Nothing is selected, or it cannot be found in the file for sure */
export type Problem = 'empty' | 'unknown'

/** Parts of the source that may not be in the page: urls and tags */
const maybeHidden = /\]\([^)]*\)|\]\[[^\]]*\]|<[^>]*>/g

/** For each word of `rendered`, the one of `source` that it is for sure, or undefined. */
function pairWords(source: string[], rendered: string[]): Map<number, number> {
  const find = (a: string[], b: string[]) => new Map((samePairs(a, b, maxDistance) || []).map(([x, y]) => [y, x]))
  const forward = find(source, rendered)
  // Where a word could be one or another, this finds the other one
  const backward = find([...source].reverse(), [...rendered].reverse())
  return new Map([...forward].filter(([at, from]) =>
    backward.get(rendered.length - 1 - at) === source.length - 1 - from))
}

/** Where the character `index` of the word `at` of `rendered` is in the source of `block`. */
function findCharacter({ line, end }: BlockMatch, lines: string[], rendered: RenderedWord[], at: number, index: number) {
  const words = lines.slice(line, end).flatMap((text, i) => {
    const hidden = [...text.matchAll(maybeHidden)].map((match) => [match.index, match.index + match[0].length])
    return splitWords(text).map((word) => ({
      ...word,
      line: line + i,
      isHidden: hidden.some(([from, to]) => word.start >= from && word.start < to),
    }))
  })
  const shown = rendered.map(({ text }) => text)
  const found = pairWords(words.map(({ text }) => text), shown).get(at)
    ?? pairWords(words.map(({ text, isHidden }) => (isHidden ? '' : text)), shown).get(at)
  return found === undefined ? undefined : { line: words[found].line, column: words[found].start + index }
}

/** The indexes of the characters of `word` that are selected. */
function selectedIn(word: RenderedWord, selection: Range): number[] {
  let index = 0
  return word.ranges().flatMap(({ startContainer, startOffset, endOffset }) => {
    const inside: number[] = []
    for (let i = startOffset; i < endOffset; i++, index++) {
      if (!selection.comparePoint(startContainer, i) && !selection.comparePoint(startContainer, i + 1)) inside.push(index)
    }
    return inside
  })
}

interface Edge {
  position?: Position
  node: Node
  offset: number
}
/** The first character that is selected, or the last one, in the blocks that have a place in the file. */
function findEdge(blocks: BlockMatch[], lines: string[], selection: Range, isStart: boolean): Edge | undefined {
  const order = <T>(items: T[]) => (isStart ? items : [...items].reverse())
  for (const block of order(blocks)) {
    for (const rendered of order(readParts(block.element))) {
      for (const at of order([...rendered.keys()])) {
        const inside = selectedIn(rendered[at], selection)
        if (!inside.length) continue
        const index = isStart ? inside[0] : inside[inside.length - 1]
        const position = findCharacter(block, lines, rendered, at, index)
        const { startContainer: node, startOffset } = rendered[at].ranges(index)[0]
        return { position, node, offset: startOffset }
      }
    }
  }
}

const isBlank = (range: Range) => !range.toString().replace(/[\s\u200b]/g, '')

/** `markdown` is the text of the file. */
export function selectedPlace(markdown: string): SelectedPlace | Problem {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const { currentMode, [currentMode]: { element: root } } = window.vditor.vditor
  if (currentMode === 'sv') {
    const { value, selectionStart, selectionEnd } = root as HTMLTextAreaElement
    if (!value.slice(selectionStart, selectionEnd).trim()) return 'empty'
    if (value !== lines.join('\n')) return 'unknown'
    const [start, end] = [selectionStart, selectionEnd].map((offset) => {
      const before = value.slice(0, offset).split('\n')
      return { line: before.length - 1, column: before[before.length - 1].length }
    })
    return { start, end }
  }
  const all = getSelection()
  if (!all.rangeCount) return 'empty'
  const selection = all.getRangeAt(0)
  if (!root.contains(selection.commonAncestorContainer) || isBlank(selection)) return 'empty'
  const text = lines.join('\n')
  const matches = matchBlocks(text, root)
  const blocks = [...matches, ...matchRawBlocks(text, root, matches)].sort((a, b) => a.line - b.line)
  extendBlocks(blocks, text)
  const inside = blocks.filter(({ element }) => selection.intersectsNode(element))
  const first = findEdge(inside, lines, selection, true)
  const last = first?.position && findEdge(inside, lines, selection, false)
  if (!last?.position) return 'unknown'
  // Something selected before or after them has no place in the file, such as a formula
  const before = selection.cloneRange()
  before.setEnd(first.node, first.offset)
  const after = selection.cloneRange()
  after.setStart(last.node, last.offset + 1)
  if (!isBlank(before) || !isBlank(after)) return 'unknown'
  return { start: first.position, end: { ...last.position, column: last.position.column + 1 } }
}

/** For the menu of VS Code, which reads it when it opens: see "webview/context" in package.json. */
export function tellSelection(isCommentable: () => boolean) {
  document.addEventListener('contextmenu', () => {
    const { currentMode, [currentMode]: { element } } = window.vditor?.vditor || ({} as any)
    const isSelected = currentMode === 'sv'
      ? element.selectionStart < element.selectionEnd
      : !!element && !getSelection().isCollapsed && element.contains(getSelection().anchorNode)
    document.body.dataset.vscodeContext = JSON.stringify({ vmdCanComment: isSelected && isCommentable() })
  }, true)
}

/**
 * Vditor also gets the keys of "Add Comment on Selection" (Ctrl+Alt+M then Ctrl+I), and would put the
 * selection in italic with the second one. VS Code must still get it: only the shortcut of Vditor is
 * removed, while the key is handled.
 */
export function keepCommentKeys() {
  let isStarted = false
  document.addEventListener('keydown', (event) => {
    if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(event.key)) return
    const isCtrl = event.ctrlKey || event.metaKey
    const isSecond = isStarted && isCtrl && !event.altKey && !event.shiftKey && event.keyCode === 73
    isStarted = isCtrl && event.altKey && !event.shiftKey && event.keyCode === 77
    if (!isSecond) return
    // The browser would do it too
    event.preventDefault()
    const items = (window.vditor?.vditor.options.toolbar || []) as any[]
    const italic = items.flatMap((item) => [item, ...(item.toolbar || [])]).find(({ name }) => name === 'italic')
    if (!italic?.hotkey) return
    const { hotkey } = italic
    italic.hotkey = ''
    setTimeout(() => (italic.hotkey = hotkey))
  }, true)
}
