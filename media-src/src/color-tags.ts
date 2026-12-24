/**
 * Adds and removes the html tags that color the text, in the elements of the editor.
 *
 * The text is handled as a set of leaves: the text nodes, and what cannot be cut such as
 * inline code. Tags are added around the leaves next to each other, inside the markdown that
 * is only partly selected, so that the pairs never cross it.
 */

import {
  colorAttribute, contentAttribute, findPairAround, isContent, isResult, readTag, removeTags,
  renderPair, stateAttribute, tagSelector,
} from './inline-html'

export type Kind = 'color' | 'highlight'
type Leaf = Text | Element
type Leaves = Set<Leaf>

/** The color of `<mark>` without any style. */
export const defaultHighlight = '#ffff00'

export const blocks =
  'p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, table, thead, tbody, tr, th, td, div, pre, hr'
/** The tags would be shown as text there. */
const excluded = [
  'pre:not(.vditor-reset)', '[data-render]',
  ...['code', 'math', 'html', 'toc', 'link-ref-defs'].map((name) => `[data-type="${name}-block"]`),
  '[data-type="yaml-front-matter"]',
].join(', ')
/** Syntax and tags: they go with the text around them. */
const neutral = `${tagSelector}, .vditor-ir__marker, [data-soft-break], br, wbr, input`
/** Tags cannot be added inside. */
const atoms = [
  'img', 'code',
  ...['code', 'img', 'emoji', 'inline-node', 'math-inline', 'link-ref', 'footnotes-ref'].map(
    (type) => `[data-type="${type}"]`
  ),
].join(', ')
const links = 'a, [data-type="a"]'
/** They have their own color: a text is only colored from inside them. */
const colored = `[${contentAttribute}="mark"], ${links}`

const isBlank = (text: string) => !text.replace(/\u200b/g, '')

/** `<https://...>`, which must stay the same as its url. */
function isAutolink(element: Element): boolean {
  if (!element.matches(links)) return false
  const url = element.getAttribute('href') ?? element.querySelector('.vditor-ir__marker--link')?.textContent
  const text = element.matches('a')
    ? element.textContent
    : [...element.querySelectorAll('.vditor-ir__link')].map((part) => part.textContent).join('')
  return !!url && url === text.replace(/\u200b/g, '')
}

const isAtom = (element: Element) => element.matches(atoms) || isAutolink(element)

/** Leaves of `node`, in the order of the text. */
function leavesOf(node: Node): Leaf[] {
  if (node instanceof Text) {
    // The label of a footnote is directly in its block
    const isLabel = node.parentElement?.matches('[data-type="footnotes-def"]')
    return isBlank(node.data) || isLabel ? [] : [node]
  }
  if (!(node instanceof Element)) return []
  if (node.matches(excluded) || node.matches(neutral) || isResult(node as Node)) return []
  if (isAtom(node)) return [node]
  return Array.from(node.childNodes).flatMap(leavesOf)
}

const isBlock = (node: Node) => node instanceof Element && node.matches(blocks)

/** The leaves in `range`. A text that is partly selected is cut, spaces at the ends left out. */
export function selectLeaves(root: Element, range: Range): Leaf[] {
  const { startContainer, startOffset, endContainer, endOffset } = range
  const byBlock = new Map<Element, { leaf: Leaf; start: number; end: number }[]>()
  for (const leaf of leavesOf(root)) {
    if (!range.intersectsNode(leaf)) continue
    let start = 0
    let end = leaf instanceof Text ? leaf.length : 1
    if (leaf instanceof Text) {
      if (leaf === startContainer) start = startOffset
      if (leaf === endContainer) end = endOffset
    } else {
      // Only touched by the selection
      const inside = document.createRange()
      inside.selectNode(leaf)
      if (range.compareBoundaryPoints(Range.START_TO_END, inside) <= 0) continue
      if (range.compareBoundaryPoints(Range.END_TO_START, inside) >= 0) continue
    }
    if (start >= end) continue
    const block = leaf.parentElement.closest(blocks) || root
    if (!byBlock.has(block)) byBlock.set(block, [])
    byBlock.get(block).push({ leaf, start, end })
  }
  return [...byBlock.values()].flatMap((parts) => {
    const textOf = ({ leaf, start, end }: (typeof parts)[0]) =>
      leaf instanceof Text ? leaf.data.slice(start, end) : 'x'
    while (parts.length && !textOf(parts[0]).trim()) parts.shift()
    while (parts.length && !textOf(parts[parts.length - 1]).trim()) parts.pop()
    if (!parts.length) return []
    const first = textOf(parts[0])
    parts[0].start += first.length - first.trimStart().length
    const last = textOf(parts[parts.length - 1])
    parts[parts.length - 1].end -= last.length - last.trimEnd().length
    return parts.map(({ leaf, start, end }) => {
      if (!(leaf instanceof Text)) return leaf
      if (end < leaf.length) leaf.splitText(end)
      return start ? leaf.splitText(start) : leaf
    })
  })
}

/** Without its closing tag. */
const openingTag = (element: Element) =>
  (element.cloneNode() as Element).outerHTML.replace(/<\/[^>]*>$/, '')

export function hasKind(source: Element | null, kind: Kind): boolean {
  if (!(source instanceof HTMLElement)) return false
  if (kind === 'color') {
    return !!source.style.color || (source.localName === 'font' && source.hasAttribute('color'))
  }
  return source.localName === 'mark' || !!source.style.backgroundColor
}

/** The tag without its color, or null if nothing is left of it. */
function withoutKind(source: HTMLElement, kind: Kind): string | null {
  let element = source.cloneNode() as HTMLElement
  if (kind === 'color') {
    element.style.removeProperty('color')
    if (element.localName === 'font') element.removeAttribute('color')
  } else {
    element.style.removeProperty('background')
    element.style.removeProperty('background-color')
    if (element.localName === 'mark') {
      const span = document.createElement('span')
      for (const { name, value } of Array.from(element.attributes)) span.setAttribute(name, value)
      element = span
    }
  }
  if (!element.getAttribute('style')) element.removeAttribute('style')
  const isUseless = ['span', 'font'].includes(element.localName) && !element.attributes.length
  return isUseless ? null : openingTag(element)
}

function createTag(source: string, isIr: boolean): Element {
  const code = document.createElement('code')
  code.textContent = source
  let tag: Element = code
  if (isIr) {
    code.className = 'vditor-ir__marker'
    tag = document.createElement('span')
    tag.className = 'vditor-ir__node'
    tag.append(code)
  }
  tag.setAttribute('data-type', 'html-inline')
  tag.setAttribute(stateAttribute, 'rendered')
  return tag
}

/** Adds the tag `source` around the `leaves` that are in `parent`. */
function wrapLeaves(parent: Node, leaves: Leaves, source: string, isIr: boolean) {
  const name = source.match(/^<([a-z\d]+)/i)[1]
  const isMark = name.toLowerCase() === 'mark'
  let first: Node | null = null
  let last: Node | null = null
  let hasText = false
  const wrapRun = () => {
    const isUseless = !first || !hasText
    hasText = false
    if (isUseless) {
      first = last = null
      return
    }
    const open = createTag(source, isIr)
    const close = createTag(`</${name}>`, isIr)
    parent.insertBefore(open, first)
    parent.insertBefore(close, last.nextSibling)
    renderPair({ open, close })
    first = last = null
  }
  for (const child of Array.from(parent.childNodes)) {
    const inside = leavesOf(child)
    if (!inside.length) {
      if (isBlock(child)) wrapRun()
      continue
    }
    const count = inside.filter((leaf) => leaves.has(leaf)).length
    const isLeaf = inside[0] === child
    const mustEnter =
      isBlock(child) ||
      (!isMark && !isLeaf && child instanceof Element &&
        (child.matches(colored) || !!child.querySelector(colored)))
    if (count === inside.length && !mustEnter) {
      const pair = isContent(child) && findPairAround(child)
      first = first || (pair ? pair.open : child)
      last = pair ? pair.close : child
      hasText = hasText || inside.some((leaf) => !(leaf instanceof Text) || !isBlank(leaf.data.trim()))
      continue
    }
    wrapRun()
    if (count) wrapLeaves(child, leaves, source, isIr)
  }
  wrapRun()
}

/** Changes the color of `selected`, or removes it if `color` is null. */
export function setColor(root: Element, selected: Leaves, kind: Kind, color: string | null, isIr: boolean) {
  // The pairs around the selection are taken away, then added again around the rest of their
  // text. For a highlight, those that color a part of it too: `<mark>` has its own text color,
  // so it must stay outside.
  const contents = Array.from(root.querySelectorAll(`[${contentAttribute}]`)).reverse()
  const removed = contents.flatMap((content) => {
    const leaves = leavesOf(content)
    const inside = new Set(leaves.filter((leaf) => selected.has(leaf)))
    const rest = new Set(leaves.filter((leaf) => !selected.has(leaf)))
    const pair = inside.size && findPairAround(content)
    const source = pair && readTag(pair.open)
    if (!pair || !(source instanceof HTMLElement)) return []
    const isSameKind = hasKind(source, kind)
    const isColor = hasKind(source, 'color')
    if (!isSameKind && !(kind === 'highlight' && isColor && rest.size)) return []
    const original = pair.open.textContent.replace(/\u200b/g, '')
    return [{ pair, inside, rest, isColor, original, kept: isSameKind ? withoutKind(source, kind) : original }]
  })
  removed.forEach(({ pair }) => removeTags([pair.open, pair.close]))

  const wrap = (leaves: Leaves, source: string | null) => {
    if (source && leaves.size) wrapLeaves(root, leaves, source, isIr)
  }
  if (color && kind === 'color') wrap(selected, `<span style="color:${color}">`)
  // From the inner ones to the outer ones
  for (const isColor of [true, false]) {
    for (const pair of removed.filter((pair) => pair.isColor === isColor)) {
      wrap(pair.inside, pair.kept)
      wrap(pair.rest, pair.original)
    }
  }
  if (color && kind === 'highlight') {
    wrap(selected, color === defaultHighlight ? '<mark>' : `<mark style="background-color:${color}">`)
  }
}

/** Selects the leaves, along with their tags so that these stay hidden. */
export function rangeAround(leaves: Leaf[]): Range {
  const outermost = (leaf: Leaf, side: 'previousSibling' | 'nextSibling') => {
    let node: Node = leaf
    while (isContent(node.parentNode) && !node[side]) {
      const pair = findPairAround(node.parentNode)
      if (!pair) break
      node = side === 'previousSibling' ? pair.open : pair.close
    }
    return node
  }
  const range = document.createRange()
  const first = outermost(leaves[0], 'previousSibling')
  const last = outermost(leaves[leaves.length - 1], 'nextSibling')
  if (first instanceof Text) range.setStart(first, 0)
  else range.setStartBefore(first)
  if (last instanceof Text) range.setEnd(last, last.length)
  else range.setEndAfter(last)
  return range
}

/** Whether a part of the text of `content` is in `range`. */
function selectsText(content: Element, range: Range): boolean {
  const selected = document.createRange()
  selected.selectNodeContents(content)
  if (content.contains(range.startContainer)) selected.setStart(range.startContainer, range.startOffset)
  if (content.contains(range.endContainer)) selected.setEnd(range.endContainer, range.endOffset)
  return !isBlank(selected.toString())
}

/**
 * To call before what is in `range` is deleted, so that the rest of the colored text keeps its
 * color: a pair that is partly in `range` only stays around the rest. With `isSplit`, a pair
 * around `range` is also cut in two. Returns the range that then has the same text.
 */
export function cutColors(root: Element, range: Range, isSplit: boolean, isIr: boolean): Range {
  const isCaret = range.collapsed
  const contents = Array.from(root.querySelectorAll(`[${colorAttribute}] + [${contentAttribute}]`))
    .reverse()
    .filter((content) => {
      const hasStart = content.contains(range.startContainer)
      const hasEnd = content.contains(range.endContainer)
      if (isSplit) return hasStart || hasEnd
      return hasStart !== hasEnd && selectsText(content, range)
    })
  if (!contents.length) return range

  const start = document.createElement('wbr')
  const end = document.createElement('wbr')
  const caret = range.cloneRange()
  caret.collapse(false)
  caret.insertNode(end)
  if (isCaret) {
    end.before(start)
  } else {
    caret.setStart(range.startContainer, range.startOffset)
    caret.collapse(true)
    caret.insertNode(start)
  }
  const { DOCUMENT_POSITION_FOLLOWING: following, DOCUMENT_POSITION_PRECEDING: preceding } = Node
  const pairs = contents.map((content) => {
    const leaves = leavesOf(content)
    const pair = findPairAround(content)
    return {
      pair,
      source: pair.open.textContent.replace(/\u200b/g, ''),
      before: new Set(leaves.filter((leaf) => start.compareDocumentPosition(leaf) & preceding)),
      after: new Set(leaves.filter((leaf) => end.compareDocumentPosition(leaf) & following)),
    }
  })
  pairs.forEach(({ pair }) => removeTags([pair.open, pair.close]))
  for (const { source, before, after } of pairs) {
    for (const leaves of [before, after]) if (leaves.size) wrapLeaves(root, leaves, source, isIr)
  }
  const result = document.createRange()
  result.setStartAfter(start)
  result.setEndBefore(end)
  if (isCaret) result.collapse(true)
  start.remove()
  end.remove()
  return result
}
