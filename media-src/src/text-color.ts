/**
 * The two buttons that color and highlight the selected text (issue #135). Markdown has no
 * syntax for this, so they write html tags, which inline-html.ts renders:
 * `<span style="color:#e03131">` and `<mark>`.
 */

import { isLeavingColor, leaveColor } from './color-keys'
import { defaultHighlight, hasKind, Kind, rangeAround, selectLeaves, setColor } from './color-tags'
import {
  contentAttribute, findPairAround, getRangeIn, moveOverColorTags, parseTag, readTag, renderPair, tagSelector,
} from './inline-html'
import { t } from './lang'

/** Readable on both light and dark backgrounds. */
const textColors = [
  '#e03131', '#d9480f', '#a87000', '#2b8a3e', '#0c8599', '#1c7ed6', '#9c5fd6', '#808080',
]
/** Behind a black text. */
const highlightColors = [
  defaultHighlight, '#ffd8a8', '#ffc9c9', '#fcc2d7', '#e5dbff', '#a5d8ff', '#99e9f2', '#b2f2bb',
]

/* ── Source mode: each line is turned into the same elements as in the ir mode ── */

const sourceTokens = new RegExp(
  [
    /(?<text>\\[^])/,
    /(?<atom>(?<ticks>(?<!`)`+(?!`))[^]*?(?<!`)\k<ticks>(?!`)|\$(?!\s)[^$]+(?<!\s)\$(?!\d)|!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])|\[\^[^\]]+\]|\[[^\]]*\]\[[^\]]*\]|<[a-z][a-z\d+.-]+:[^\s<>]*>)/,
    /\[(?<link>[^\][]+)\](?<url>\([^)]*\))/,
    /(?<tag><\/?[a-z][a-z\d]*(?:\s[^<>]*|\/)?>|<!--[^]*?-->)/,
  ].map((part) => part.source).join('|'),
  'gi'
)

function parseInline(parent: Element, source: string) {
  const add = (className: string, type: string, text: string, target = parent) => {
    const element = document.createElement('span')
    element.className = className
    if (type) element.dataset.type = type
    element.textContent = text
    target.append(element)
    return element
  }
  let end = 0
  for (const match of source.matchAll(sourceTokens)) {
    const { text, atom, link, url, tag } = match.groups
    parent.append(source.slice(end, match.index))
    end = match.index + match[0].length
    if (text) parent.append(text)
    else if (atom) add('', 'code', atom)
    else if (tag) add('', 'html-inline', tag)
    else {
      const element = add('', 'a', '')
      add('vditor-ir__marker', '', '[', element)
      parseInline(element, link)
      add('vditor-ir__marker', '', `]${url}`, element)
    }
  }
  parent.append(source.slice(end))
  parent.normalize()
  renderPairs(parent)
}

function renderPairs(parent: Element) {
  const opened: { name: string; tag: Element }[] = []
  for (const tag of Array.from(parent.children).filter((child) => child.matches(tagSelector))) {
    const { name, isClosing } = parseTag(tag)
    const index = opened.map((other) => other.name).lastIndexOf(name)
    if (!isClosing) opened.push({ name, tag })
    else if (index >= 0) {
      // Not the bars, which would hide their text
      if (/^(span|font|mark|[abiu]|del|ins|kbd|small|sub|sup)$/.test(name)) {
        renderPair({ open: opened[index].tag, close: tag })
      }
      opened.length = index
    }
  }
}

const linePrefix = /^(?:\s+|>|[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|\[[ x]\]\s+|\[\^[^\]]+\]:)*/i
/** Rules, underlines of titles, second line of tables, definitions of links. */
const lineWithoutText = /^[\s>]*(?:[-=|:*_\s]*|\[[^\]^][^\]]*\]:.*)$/

/** Numbers of the lines that are in a block of code or math, or in the front matter. */
function findCodeLines(lines: string[]): Set<number> {
  const found = new Set<number>()
  let fence = ''
  lines.forEach((line, index) => {
    const text = line.replace(linePrefix, '').trimEnd()
    if (fence) {
      found.add(index)
      const isEnd = fence === '---' ? line.trimEnd() === fence
        : fence === '$$' ? text.endsWith(fence)
        : text.startsWith(fence) && !text.replaceAll(fence[0], '')
      if (isEnd) fence = ''
      return
    }
    if (index === 0 && line.trimEnd() === '---' && lines.slice(1).some((other) => other.trimEnd() === '---')) {
      fence = '---'
    } else if (/^(`{3,}[^`]*|~{3,}.*)$/.test(text)) fence = text.match(/^(`+|~+)/)[0]
    else if (text.startsWith('$$') && !/^\$\$.+\$\$$/.test(text)) fence = '$$'
    if (fence || /^\$\$.+\$\$$/.test(text)) found.add(index)
  })
  return found
}

function colorLine(line: string, start: number, end: number, kind: Kind, color: string | null): string {
  const [prefix] = line.match(linePrefix)
  const root = document.createElement('div')
  const rest = line.slice(prefix.length)
  // A pair cannot go from a cell to another
  const cells = /^\|/.test(rest) ? rest.match(/(?:\\[^]|[^\\|])+|\||\\$/g) : [rest]
  for (const cell of cells) {
    const element = document.createElement(cell === '|' ? 'pre' : 'p')
    if (cell === '|') element.textContent = cell
    else parseInline(element, cell)
    root.append(element)
  }
  const range = document.createRange()
  range.selectNodeContents(root)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let offset = prefix.length
  let isStarted = false
  while (walker.nextNode()) {
    const { length } = walker.currentNode as Text
    if (!isStarted && start < offset + length) {
      range.setStart(walker.currentNode, Math.max(0, start - offset))
      isStarted = true
    }
    if (end <= offset + length) {
      range.setEnd(walker.currentNode, Math.max(0, end - offset))
      break
    }
    offset += length
  }
  if (!isStarted || range.collapsed) return line
  const selected = selectLeaves(root, range)
  if (!selected.length) return line
  setColor(root, new Set(selected), kind, color, true)
  return prefix + root.textContent
}

function colorSource(kind: Kind, color: string | null) {
  const editor = vditor.vditor as any
  const element: HTMLTextAreaElement = editor.sv.element
  const { value, selectionStart, selectionEnd } = element
  const lines = value.split('\n')
  const codeLines = findCodeLines(lines)
  let offset = 0
  const changed = lines.map((line, index) => {
    const start = selectionStart - offset
    const end = selectionEnd - offset
    offset += line.length + 1
    if (start >= line.length || end <= 0 || codeLines.has(index) || lineWithoutText.test(line)) return line
    return colorLine(line, Math.max(0, start), Math.min(line.length, end), kind, color)
  }).join('\n')
  if (changed === value) return
  // Only what differs is replaced, and selected
  let start = 0
  while (value[start] === changed[start]) start++
  let same = 0
  const most = Math.min(value.length, changed.length) - start
  while (same < most && value[value.length - 1 - same] === changed[changed.length - 1 - same]) same++
  start = Math.min(start, selectionStart)
  same = Math.min(same, value.length - selectionEnd)
  editor.undo.addToUndoStack(editor)
  element.setRangeText(changed.slice(start, changed.length - same), start, value.length - same, 'select')
  editor.undo.addToUndoStack(editor)
  // Refreshes the preview and saves
  element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }))
}

/* ── Buttons ──────────────────────────────────────────────────────────────── */

/** The selection, if it is in the editor. */
function getSelectedRange(): Range | null {
  const { currentMode, [currentMode]: mode } = vditor.vditor as any
  return currentMode === 'sv' ? null : getRangeIn(mode.element)?.cloneRange() || null
}

function applyColor(kind: Kind, color: string | null, range: Range | null) {
  const editor = vditor.vditor as any
  const { currentMode } = editor
  const root: HTMLElement = editor[currentMode].element
  root.focus({ preventScroll: true })
  if (currentMode === 'sv') return colorSource(kind, color)
  if (!range || !root.contains(range.commonAncestorContainer)) return
  const selection = window.getSelection()
  const select = (range: Range) => {
    selection.removeAllRanges()
    selection.addRange(range)
  }
  select(range)
  if (range.collapsed) {
    if (!color) leaveColor(range, kind)
    return
  }
  // What was just typed must be undone separately
  editor.undo.addToUndoStack(editor)
  const selected = selectLeaves(root, selection.getRangeAt(0))
  if (!selected.length) return
  setColor(root, new Set(selected), kind, color, currentMode === 'ir')
  select(rangeAround(selected))
  root.normalize()
  editor.undo.addToUndoStack(editor)
  editor.options.input(vditor.getValue())
}

/** Color of the text at the caret, or at the start of the selection. */
function findCurrentColor(kind: Kind, range: Range | null): string {
  if (!range || isLeavingColor(range)) return ''
  const start = range.cloneRange()
  start.collapse(true)
  const { startContainer } = moveOverColorTags(start, range.collapsed)
  const element = startContainer instanceof Element ? startContainer : startContainer.parentElement
  let content = element.closest(`[${contentAttribute}]`)
  for (; content; content = content.parentElement.closest(`[${contentAttribute}]`)) {
    const pair = findPairAround(content)
    if (!pair || !hasKind(readTag(pair.open), kind)) continue
    const style = getComputedStyle(content)
    return kind === 'color' ? style.color : style.backgroundColor
  }
  return ''
}

/** `rgb(224, 49, 49)` as `#e03131`. */
const toHex = (color: string) =>
  '#' + (color.match(/\d+/g) || []).slice(0, 3).map((part) => (+part).toString(16).padStart(2, '0')).join('')

let closePalette: (() => void) | null = null

function openPalette(button: HTMLElement, kind: Kind) {
  const range = getSelectedRange()
  const palette = document.createElement('div')
  palette.className = 'vmd-palette'
  const apply = (color: string | null) => {
    closePalette?.()
    applyColor(kind, color, range)
  }

  const colors = kind === 'color' ? textColors : highlightColors
  const currentColor = findCurrentColor(kind, range)
  const current = currentColor && toHex(currentColor)
  const swatches = document.createElement('div')
  swatches.className = 'vmd-palette__colors'
  for (const color of colors) {
    const swatch = document.createElement('button')
    swatch.type = 'button'
    swatch.dataset.color = color
    swatch.title = color
    swatch.setAttribute('aria-label', color)
    swatch.setAttribute('aria-pressed', String(color === current))
    swatch.style.backgroundColor = color
    swatch.addEventListener('click', () => apply(color))
    swatches.append(swatch)
  }

  const other = document.createElement('label')
  other.className = 'vmd-palette__item'
  const input = document.createElement('input')
  input.type = 'color'
  input.value = current || colors[0]
  other.toggleAttribute('data-current', !!current && !colors.includes(current))
  input.addEventListener('change', () => apply(input.value))
  other.append(input, t('otherColor'))

  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'vmd-palette__item'
  remove.dataset.color = ''
  remove.textContent = t(kind === 'color' ? 'removeColor' : 'removeHighlight')
  remove.addEventListener('click', () => apply(null))

  palette.append(swatches, other, remove)
  // The editor keeps its selection
  palette.addEventListener('mousedown', (event) => {
    if (!other.contains(event.target as Node)) event.preventDefault()
  })
  button.after(palette)

  const onMouseDown = (event: Event) => {
    if (!button.parentElement.contains(event.target as Node)) closePalette?.()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    closePalette?.()
  }
  document.addEventListener('mousedown', onMouseDown, true)
  document.addEventListener('keydown', onKeyDown, true)
  closePalette = () => {
    closePalette = null
    palette.remove()
    document.removeEventListener('mousedown', onMouseDown, true)
    document.removeEventListener('keydown', onKeyDown, true)
  }
}

const icons = {
  color:
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="M11 3 5.5 17h2.25l1.12-3h6.25l1.12 3h2.25L13 3h-2zm-1.38 9L12 5.67 14.38 12H9.62z"/><path style="fill:#e03131" d="M3 19h18v3H3z"/></svg>',
  highlight:
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="M16.6 2.6 8 11.2V14l-2.5 3H10l1-1h1.8l8.6-8.6-4.8-4.8zm0 2.8 2 2-6.6 6.6-2-2 6.6-6.6z"/><path style="fill:#fcc419" d="M3 19h18v3H3z"/></svg>',
}

export const colorButton = (kind: Kind) => ({
  name: kind === 'color' ? 'text-color' : 'text-highlight',
  tip: t(kind === 'color' ? 'textColor' : 'textHighlight'),
  icon: icons[kind],
  className: 'vmd-color-button',
  click(event: MouseEvent & { currentTarget: HTMLElement }) {
    const button = event.currentTarget
    const isOpen = !!button.parentElement.querySelector('.vmd-palette')
    closePalette?.()
    if (!isOpen) openPalette(button, kind)
  },
})
