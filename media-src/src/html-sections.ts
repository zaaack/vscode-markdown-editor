/**
 * Renders the collapsible sections (`<details>` and `<summary>`) in the ir and wysiwyg
 * modes. Markdown splits them: when there are empty lines inside, the opening tags, the
 * content and `</details>` are separate blocks of the document.
 *
 * The source of these html blocks stays in place, as Vditor reads it back. decorateSections()
 * only adds elements around its parts, so that the title can be edited in place.
 * What depends on the other blocks, or on what the user folds, is set by updateSections().
 */

/** On the elements added in the source: "head", "title" or "body". */
export const partAttribute = 'data-html-part'
/** On the elements added around the tags of the source. */
export const sourceAttribute = 'data-html-source'
/** On the blocks whose tags all match: "head", or "end" if nothing of it is to be shown. */
const sectionAttribute = 'data-html-section'
const foldedAttribute = 'data-html-folded'
const openAttribute = 'data-html-open'
const depthAttribute = 'data-html-depth'
/** On the blocks whose content is shown by Vditor's preview, except while it is edited. */
const complexAttribute = 'data-html-complex'
const editedAttribute = 'data-html-edited'

/** Attributes that are not part of the content. */
export const stateAttributes = [
  sectionAttribute, foldedAttribute, openAttribute, depthAttribute, editedAttribute,
]

const htmlBlock = 'div[data-type="html-block"]'
const headPart = `[${partAttribute}="head"]`
const title = `[${partAttribute}="title"]`
const body = `[${partAttribute}="body"]`
const detailsTag = `[${sourceAttribute}="details"], [${sourceAttribute}="/details"]`

type PartName = 'details' | 'summary' | '/summary' | '/details' | 'title' | 'body'
interface Part {
  name: PartName
  text: string
}

/** Splits the source of a block, or returns undefined if there is something else in it. */
function parseSource(source: string): Part[] | undefined {
  const parts: Part[] = []
  let rest = source
  while (rest.trim()) {
    const closing = rest.match(/^\s*<\/details\s*>\s*/i)
    if (closing) {
      parts.push({ name: '/details', text: closing[0] })
      rest = rest.slice(closing[0].length)
      continue
    }
    const opening = rest.match(
      /^(\s*<details(?:\s[^<>]*)?>\s*)(<summary(?:\s[^<>]*)?>)([^]*?)(<\/summary\s*>[ \t]*\n?)/i
    )
    if (!opening) return undefined
    const [all, details, summary, title, endOfSummary] = opening
    parts.push(
      { name: 'details', text: details },
      { name: 'summary', text: summary },
      { name: 'title', text: title },
      { name: '/summary', text: endOfSummary }
    )
    rest = rest.slice(all.length)
    if (/^\s*<\/?details[\s>]/i.test(rest)) continue
    const end = findEndOfBody(rest)
    const text = rest.slice(0, end)
    const spaces = text.trim() ? text.match(/\s*$/)[0] : text
    if (text.trim()) parts.push({ name: 'body', text: text.slice(0, text.length - spaces.length) })
    // The line feed before `</details>` is hidden with it
    rest = spaces + rest.slice(end)
    if (end === text.length && !rest.trim()) break
  }
  if (rest) {
    if (!parts.length) return undefined
    parts[parts.length - 1].text += rest
  }
  return parts
}

/** Position of the `</details>` that ends a content, which may have other sections. */
function findEndOfBody(text: string): number {
  let depth = 0
  for (const tag of text.matchAll(/<(\/?)details(?:\s[^<>]*)?>/gi)) {
    if (!tag[1]) depth++
    else if (!depth--) return tag.index
  }
  return text.length
}

/** Tags that are rendered in a title, or in a content that has no other ones. */
const inlineTag =
  /<\/?(?:a|b|br|code|del|em|h[1-6]|i|img|ins|kbd|mark|meter|progress|s|small|span|strong|sub|sup|u)(?:\s[^<>]*)?\/?>/gi

const isComplex = (text: string) => /<[a-z!/]/i.test(text.replace(inlineTag, ''))

function createTag(name: string, text: string): HTMLElement {
  const element = document.createElement('span')
  element.setAttribute(sourceAttribute, name)
  element.dataset.type = 'html-inline'
  element.dataset.htmlTag = 'rendered'
  element.textContent = text
  return element
}

function createPart(name: string, text = ''): HTMLElement {
  const element = document.createElement('span')
  element.setAttribute(partAttribute, name)
  let end = 0
  for (const tag of text.matchAll(inlineTag)) {
    element.append(text.slice(end, tag.index), createTag('', tag[0]))
    end = tag.index + tag[0].length
  }
  if (text.slice(end)) element.append(text.slice(end))
  return element
}

const codeOf = (block: Element) => block.querySelector<HTMLElement>(':scope > pre:first-child > code')

/** Offset of a position in the text of `container`. */
function offsetIn(container: Node, node: Node, offset: number): number {
  const range = document.createRange()
  range.selectNodeContents(container)
  range.setEnd(node, offset)
  return range.toString().length
}

/** Puts back the `<wbr>` that stands for the caret, in the title or the content if possible. */
function insertCaret(code: Element, offset: number) {
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
  let start = 0
  let found: { text: Text; at: number; isTag: boolean } | undefined
  while (walker.nextNode()) {
    const text = walker.currentNode as Text
    const at = offset - start
    start += text.length
    if (at < 0) break
    if (at > text.length) continue
    const isTag = !!text.parentElement.closest(`[${sourceAttribute}]`)
    if (!found || (found.isTag && !isTag)) found = { text, at, isTag }
  }
  const caret = document.createElement('wbr')
  const empty = Array.from(code.querySelectorAll(title)).find(
    (element) => !element.hasChildNodes() && offsetIn(code, element, 0) === offset
  )
  if (empty) empty.append(caret)
  else if (found) found.text.splitText(found.at).before(caret)
  else code.append(caret)
}

/** Adds the elements that show the sections in the html blocks of `content`. */
export function decorateSections(content: DocumentFragment) {
  content.querySelectorAll(htmlBlock).forEach((block) => {
    const code = codeOf(block)
    const parts = code && parseSource(code.textContent)
    if (!parts?.length) return
    const caret = code.querySelector('wbr')
    const caretOffset = caret && offsetIn(code, caret, 0)
    const elements: HTMLElement[] = []
    for (const { name, text } of parts) {
      if (name === 'details') elements.push(createPart('head'))
      const isText = name === 'title' || name === 'body'
      const element = isText ? createPart(name, text) : createTag(name, text)
      const isInHead = !['body', '/details'].includes(name)
      if (isInHead) elements[elements.length - 1].append(element)
      else elements.push(element)
    }
    code.replaceChildren(...elements)
    if (caret) insertCaret(code, caretOffset)

    const contents = parts.filter((part) => part.name === 'body')
    const isAlone = parts.filter((part) => part.name === 'details').length === 1
    if (contents.length === 1 && isAlone && isComplex(contents[0].text)) {
      block.setAttribute(complexAttribute, '')
      block.lastElementChild.querySelector('details')?.setAttribute('open', '')
    }
  })
}

/** Undoes decorateSections() and updateSections(). */
export function removeSections(content: DocumentFragment) {
  content
    .querySelectorAll(`[${sourceAttribute}], [${partAttribute}]`)
    .forEach((element) => element.replaceWith(...element.childNodes))
  for (const attribute of [...stateAttributes, complexAttribute]) {
    content
      .querySelectorAll(`[${attribute}]`)
      .forEach((element) => element.removeAttribute(attribute))
  }
}

export interface Section {
  head: Element
  /** `<details>`, `<summary>`, `</summary>` and `</details>`. */
  tags: Element[]
  firstBlock: Element
  lastBlock: Element
  isOpen: boolean
}

/** Sections of the document that is shown, in order. */
let sections: Section[] = []
/** The same ones with their source, to find them again after a refresh. */
let known: { head: Element; source: string; isOpen: boolean }[] = []

export const sectionOfTag = (tag: Element) => sections.find(({ tags }) => tags.includes(tag))
export const sectionOfHead = (node: Node) =>
  sections.find(({ head }) => head.contains(node))
export const isSectionBlock = (node: Node | null): node is HTMLElement =>
  node instanceof HTMLElement && node.hasAttribute(sectionAttribute)

function findSections(root: Element): Omit<Section, 'isOpen'>[] {
  const found: Omit<Section, 'isOpen'>[] = []
  const blocks = Array.from(root.querySelectorAll(htmlBlock)).filter((block) =>
    block.querySelector(detailsTag)
  )
  for (const parent of new Set(blocks.map((block) => block.parentElement))) {
    const tags = blocks
      .filter((block) => block.parentElement === parent)
      .flatMap((block) => Array.from(block.querySelectorAll(detailsTag)))
    const opened: Element[] = []
    const unmatched = new Set<Element>()
    const pairs: [Element, Element][] = []
    for (const tag of tags) {
      if (tag.getAttribute(sourceAttribute) === 'details') opened.push(tag)
      else if (opened.length) pairs.push([opened.pop(), tag])
      else unmatched.add(tag.closest(htmlBlock))
    }
    opened.forEach((tag) => unmatched.add(tag.closest(htmlBlock)))
    // A block is left to Vditor as soon as one of its tags has no match
    for (let count = -1; count !== unmatched.size; ) {
      count = unmatched.size
      for (const pair of pairs) {
        const [first, last] = pair.map((tag) => tag.closest(htmlBlock))
        if (unmatched.has(first) || unmatched.has(last)) unmatched.add(first).add(last)
      }
    }
    for (const [open, close] of pairs) {
      const firstBlock = open.closest(htmlBlock)
      if (unmatched.has(firstBlock)) continue
      const tagsOfHead = Array.from(open.parentElement.children).filter(
        (element) => element.hasAttribute(sourceAttribute)
      )
      found.push({
        head: open.parentElement,
        tags: [...tagsOfHead, close],
        firstBlock,
        lastBlock: close.closest(htmlBlock),
      })
    }
  }
  return found.sort((a, b) =>
    a.head.compareDocumentPosition(b.head) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  )
}

function isOpenInFile(section: Omit<Section, 'isOpen'>): boolean {
  const template = document.createElement('template')
  template.innerHTML = section.tags[0].textContent
  return !!template.content.firstElementChild?.hasAttribute('open')
}

/** What is between the title of a section and its end: blocks, or parts of a block. */
function contentOf({ head, tags, firstBlock, lastBlock }: Section): Element[] {
  const content: Element[] = []
  const close = tags[tags.length - 1]
  if (firstBlock !== lastBlock) {
    let block = firstBlock.nextElementSibling
    for (; block && block !== lastBlock; block = block.nextElementSibling) content.push(block)
  }
  for (const block of new Set([firstBlock, lastBlock])) {
    block.querySelectorAll(`${headPart}, ${body}`).forEach((part) => {
      const isAfter = head.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING
      const isBefore = close.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_PRECEDING
      if (isAfter && isBefore) content.push(part)
    })
  }
  if (firstBlock.hasAttribute(complexAttribute)) content.push(firstBlock.lastElementChild)
  return content
}

/**
 * Finds the sections again after a change, and folds them. `isTyping` tells that the change
 * was typed: a section that appears under the caret stays open.
 */
export function updateSections(root: Element, isTyping = false) {
  const isUsed = root.querySelector(
    [detailsTag, ...stateAttributes.map((attribute) => `[${attribute}]`)].join(',')
  )
  if (!isUsed && !sections.length) return
  const found = findSections(root)
  const caret = window.getSelection()?.anchorNode
  const isSameCount = found.length === known.length
  const others = [...known]
  sections = found.map((section, index) => {
    const source = section.head.textContent
    const before = isSameCount
      ? known[index]
      : others.find(({ head }) => head === section.head) ||
        others.find((other) => other.source === source)
    if (before) others.splice(others.indexOf(before), 1)
    const isTyped = isTyping && section.firstBlock.contains(caret)
    return { ...section, isOpen: before ? before.isOpen : isTyped || isOpenInFile(section) }
  })
  known = sections.map(({ head, isOpen }) => ({ head, source: head.textContent, isOpen }))
  applyState(root)
}

function applyState(root: Element) {
  const wanted = new Map<Element, Record<string, string>>()
  const set = (element: Element, attribute: string, value: string) =>
    wanted.set(element, { ...wanted.get(element), [attribute]: value })

  for (const section of sections) {
    if (section.isOpen) set(section.head, openAttribute, '')
    for (const element of contentOf(section)) {
      const depth = Number(wanted.get(element)?.[depthAttribute] || 0)
      set(element, depthAttribute, String(Math.min(depth + 1, 6)))
      if (!section.isOpen) set(element, foldedAttribute, '')
    }
  }
  for (const block of new Set(sections.flatMap((s) => [s.firstBlock, s.lastBlock]))) {
    const parts = Array.from(block.querySelectorAll(`${headPart}, ${body}`))
    set(block, sectionAttribute, parts.length ? 'head' : 'end')
    const isFolded = parts.every((part) => wanted.get(part)?.[foldedAttribute] === '')
    const ends = sections.filter((section) => section.lastBlock === block)
    if (isFolded && ends.some((section) => !section.isOpen)) set(block, foldedAttribute, '')
  }
  const caret = window.getSelection()?.anchorNode
  root.querySelectorAll(`[${complexAttribute}]`).forEach((block) => {
    if (caret && block.querySelector(body)?.contains(caret)) set(block, editedAttribute, '')
  })

  for (const attribute of stateAttributes) {
    root.querySelectorAll(`[${attribute}]`).forEach((element) => {
      if (wanted.get(element)?.[attribute] === undefined) element.removeAttribute(attribute)
    })
  }
  wanted.forEach((attributes, element) => {
    for (const [name, value] of Object.entries(attributes)) {
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
  })
}

const rootOf = (node: Node) =>
  (node instanceof Element ? node : node.parentElement)?.closest('.vditor-reset')

/** Called when a section is folded or unfolded, but not by `foldSection`. */
let onFold = (_section: Section) => {}
export const listenToFolds = (listener: typeof onFold) => {
  onFold = listener
}

/** The sections that are shown, with the line of each one in the source of its first block. */
export const listSections = () =>
  sections.map((section) => {
    const before = document.createRange()
    before.selectNodeContents(codeOf(section.firstBlock))
    before.setEndBefore(section.tags[0])
    const line = before.toString().replace(/\u200b/g, '').trimStart().split('\n').length - 1
    return { section, line, title: section.head.querySelector(title)?.textContent.trim() }
  })

/** Does as in the other side of a diff. */
export function foldSection(section: Section, isOpen: boolean) {
  if (section.isOpen !== isOpen) changeState(section, isOpen)
}

function setOpen(section: Section, isOpen: boolean) {
  changeState(section, isOpen)
  onFold(section)
}

function changeState(section: Section, isOpen: boolean) {
  section.isOpen = isOpen
  known[sections.indexOf(section)].isOpen = isOpen
  applyState(rootOf(section.head))
}

/**
 * The title that is shown instead of `node`, when it is in a folded section. `isAfter` tells that
 * `node` only holds the end of the section: what follows it is not in the section.
 */
export function foldedTitleOf(node: Node): { head: HTMLElement; isAfter: boolean } | undefined {
  for (const section of sections) {
    // The first one is the outermost: the others are folded with it
    if (section.isOpen || !section.head.getClientRects().length) continue
    const head = section.head as HTMLElement
    if (contentOf(section).some((element) => element.contains(node))) return { head, isAfter: false }
    if (section.lastBlock !== section.firstBlock && section.lastBlock.contains(node)) return { head, isAfter: true }
  }
}

/** The title of the section that is alone in the html block of `node`, with all its content, if it is folded. */
export function foldedTitleIn(node: Element): HTMLElement | undefined {
  const block = node.closest(htmlBlock)
  const inside = sections.filter(({ firstBlock, lastBlock }) => firstBlock === block || lastBlock === block)
  const [section] = inside
  if (inside.length !== 1 || section.isOpen || section.firstBlock !== section.lastBlock) return
  return section.head as HTMLElement
}

/** Opens the sections that hide `node`. */
export function revealInSections(node: Node) {
  for (const section of sections) {
    const isHidden = !section.isOpen &&
      [...contentOf(section), section.tags[section.tags.length - 1]].some((element) => element.contains(node))
    if (isHidden) setOpen(section, true)
  }
}

/** To call before Vditor scrolls to the heading that is clicked in the outline. */
export function revealFromOutline(event: Event) {
  const item = (event.target as Element).closest?.('[data-target-id]')
  const heading = item && document.getElementById(item.getAttribute('data-target-id'))
  if (heading) revealInSections(heading)
}

/** Whether `node` is in Vditor's preview of a block whose source is shown instead. */
export const isShownTwice = (node: Node) =>
  !!node.parentElement?.closest(
    `[${sectionAttribute}]:not([${complexAttribute}]) > pre:last-child, [${sectionAttribute}] > pre:last-child > details > summary`
  )

/** Whether the source of the content of this block is shown, instead of its preview. */
export const isEditedSection = (block: Element) => block.hasAttribute(editedAttribute)
export const setEditedSection = (block: Element, isEdited: boolean) =>
  block.toggleAttribute(editedAttribute, isEdited)

/** To call when the caret moves. */
export function followCaret(root: Element) {
  const caret = window.getSelection()?.anchorNode
  if (!sections.length || !caret || !root.contains(caret)) return
  revealInSections(caret)
  const edited = root.querySelector(`[${editedAttribute}]`)
  const block = rootOf(caret) && (caret.parentElement.closest(`[${complexAttribute}]`))
  if (edited || block) applyState(root)
}

export function forgetSections() {
  sections = []
  known = []
}

function placeCaret(range: Range) {
  range.collapse(true)
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}

function placeCaretIn(element: Element, isAtEnd: boolean) {
  const range = document.createRange()
  range.selectNodeContents(element)
  if (isAtEnd) range.collapse(false)
  placeCaret(range)
}

const placeCaretInTitle = (section: Section) =>
  placeCaretIn(section.head.querySelector(title), true)

function addParagraph(block: Element, position: 'before' | 'after') {
  const paragraph = document.createElement('p')
  paragraph.dataset.block = '0'
  paragraph.append(document.createElement('br'))
  block[position](paragraph)
  placeCaretIn(paragraph, false)
}

const notify = (root: Element, inputType: string) =>
  root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))

function toBlocks(markdown: string): Node[] {
  const { lute, currentMode } = vditor.vditor as any
  const template = document.createElement('template')
  template.innerHTML =
    currentMode === 'ir' ? lute.Md2VditorIRDOM(markdown) : lute.Md2VditorDOM(markdown)
  return Array.from(template.content.childNodes)
}

// Stand for the ends of the selection in a source that is converted
const marks = ['\ue010', '\ue011']

/** Removes the tags of a section. Its title becomes a paragraph, followed by its content. */
export function unwrapSection(section: Section) {
  const root = rootOf(section.head)
  const selection = window.getSelection()
  const current = selection.getRangeAt(0)
  const ends = [
    { node: current.startContainer, offset: current.startOffset },
    { node: current.endContainer, offset: current.endOffset },
  ]
  const wasCollapsed = current.collapsed
  for (const block of new Set([section.firstBlock, section.lastBlock])) {
    const code = codeOf(block)
    const offsets = ends.map(({ node, offset }) =>
      code.contains(node) ? offsetIn(code, node, offset) : -1
    )
    let source = ''
    let start = 0
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    const isRemoved = (text: Node) => section.tags.some((tag) => tag.contains(text))
    while (walker.nextNode()) {
      const text = walker.currentNode as Text
      const end = start + text.length
      let kept = isRemoved(text) ? '\n\n' : text.data
      for (const index of [1, 0]) {
        const at = offsets[index]
        const isLast = end === code.textContent.length
        if (at < start || (at >= end && !(isLast && at === end))) continue
        // What is in a removed tag goes with the title or the content that follows
        const position = isRemoved(text) ? kept.length : at - start
        kept = kept.slice(0, position) + marks[index] + kept.slice(position)
        offsets[index] = -1
      }
      source += kept
      start = end
    }
    const text = source.replace(/[\ue010\ue011]/g, '')
    const isEmpty = !text.trim()
    const blocks = isEmpty ? [] : toBlocks(source.trim().replace(/\n[ \t]*\n\s+/g, '\n\n'))
    ends.forEach((end, index) => {
      if (!source.includes(marks[index])) return
      const found = findText(blocks, marks[index])
      if (found) {
        end.node = found.text
        end.offset = found.at
        found.text.data = found.text.data.replace(marks[index], '')
      } else {
        // Nothing is left of this block: the caret goes to the end of what is before
        const place = document.createRange()
        const near = block.previousElementSibling || block.nextElementSibling
        if (near) place.selectNodeContents(near)
        else place.setStartBefore(block)
        place.collapse(!block.previousElementSibling)
        end.node = place.startContainer
        end.offset = place.startOffset
      }
    })
    block.replaceWith(...blocks)
  }
  if (!root.hasChildNodes()) {
    root.innerHTML = '<p data-block="0"><br></p>'
    ends.forEach((end) => Object.assign(end, { node: root.firstChild, offset: 0 }))
  }
  const range = document.createRange()
  range.setStart(ends[0].node, ends[0].offset)
  if (!wasCollapsed) range.setEnd(ends[1].node, ends[1].offset)
  selection.removeAllRanges()
  selection.addRange(range)
  updateSections(root)
}

function findText(nodes: Node[], mark: string): { text: Text; at: number } | undefined {
  for (const node of nodes) {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    do {
      const text = walker.currentNode
      if (text instanceof Text && text.data.includes(mark)) return { text, at: text.data.indexOf(mark) }
    } while (walker.nextNode())
  }
}

/** To call before the selection is deleted: a section that is only partly in it is removed. */
export function removeSectionsPartlyIn(root: Element) {
  const isBefore = (range: Range, node: Node) => {
    const start = document.createRange()
    start.selectNodeContents(node)
    return range.compareBoundaryPoints(Range.START_TO_START, start) <= 0
  }
  const isAfter = (range: Range, node: Node) => {
    const end = document.createRange()
    end.selectNodeContents(node)
    return range.compareBoundaryPoints(Range.END_TO_END, end) >= 0
  }
  for (let count = sections.length; count > 0; count--) {
    const range = window.getSelection().getRangeAt(0)
    const touched = sections.filter(({ tags }) =>
      tags.some((tag) => {
        if (!range.intersectsNode(tag)) return false
        const inTag = document.createRange()
        inTag.selectNodeContents(tag)
        if (!isBefore(range, tag)) inTag.setStart(range.startContainer, range.startOffset)
        if (!isAfter(range, tag)) inTag.setEnd(range.endContainer, range.endOffset)
        return !!inTag.toString()
      })
    )
    const isWhole = ({ tags }: Section) =>
      isBefore(range, tags[0]) && isAfter(range, tags[tags.length - 1])
    const partial = touched.find((section) => !isWhole(section))
    if (partial) {
      unwrapSection(partial)
      continue
    }
    const whole = touched.find(
      ({ firstBlock, lastBlock }) =>
        firstBlock.contains(range.startContainer) || lastBlock.contains(range.endContainer)
    )
    if (whole) unwrapSection(whole)
    else return
  }
}

const blockOf = (root: Element, node: Node): Element | undefined => {
  let element = node instanceof Element ? node : node.parentElement
  while (element && element !== root) {
    const isNextToSection =
      isSectionBlock(element.previousElementSibling) || isSectionBlock(element.nextElementSibling)
    if (isNextToSection || isSectionBlock(element)) return element
    element = element.parentElement
  }
}

const isBlank = (text: string) => !text.replace(/[\u200b\n]/g, '')

/** Handles the keys around the sections. Returns true if there is nothing else to do. */
export function handleSectionKey(root: Element, event: KeyboardEvent, range: Range): boolean {
  if (!sections.length || event.ctrlKey || event.metaKey || event.altKey) return false
  const block = blockOf(root, range.startContainer)
  if (!block) return false
  if (event.key.startsWith('Arrow')) return moveCaret(event, block)
  if (!range.collapsed) return false
  if (isSectionBlock(block)) {
    if (event.key === 'Enter') return handleEnter(range, block)
    return handleDeletionInHead(event, range)
  }

  // Merging a block with the source of a section would break it: the caret only moves
  const text = document.createRange()
  text.selectNodeContents(block)
  if (event.key === 'Backspace') {
    const previous = block.previousElementSibling
    text.setEnd(range.startContainer, range.startOffset)
    if (block.tagName !== 'P' || !isSectionBlock(previous) || !isBlank(text.toString())) return false
    const ended = sections.filter(({ lastBlock }) => lastBlock === previous)
    const folded = ended.find(({ isOpen }) => !isOpen)
    const started = sections.filter(({ firstBlock }) => firstBlock === previous).pop()
    const isInside = started && started.lastBlock !== previous
    if (isInside) placeCaretInTitle(started)
    else if (folded) placeCaretInTitle(folded)
    else placeCaretIn(codeOf(previous).lastElementChild, true)
  } else if (event.key === 'Delete') {
    const next = block.nextElementSibling
    text.setStart(range.startContainer, range.startOffset)
    if (!isSectionBlock(next) || !isBlank(text.toString())) return false
    placeCaretIn(codeOf(next).querySelector(`[${sourceAttribute}]`), false)
  } else {
    return false
  }
  if (isBlank(block.textContent) && !block.querySelector('img')) {
    block.remove()
    notify(root, 'deleteContentBackward')
  }
  return true
}

/** `</summary>` is not deleted from outside: the caret goes to its other side. */
function handleDeletionInHead(event: KeyboardEvent, range: Range): boolean {
  const isBackspace = event.key === 'Backspace'
  if (!isBackspace && event.key !== 'Delete') return false
  const node = range.startContainer
  const section = sectionOfHead(node) ||
    sections.find(({ firstBlock, head }) => firstBlock.contains(node) && head.nextElementSibling?.contains(node))
  if (!section) return false
  const endOfTitle = section.tags[2]
  const text = document.createRange()
  if (isBackspace) {
    text.setStartAfter(endOfTitle)
    const isAfter = range.comparePoint(endOfTitle, 0) < 0
    const isAtItsEnd = endOfTitle.contains(node) &&
      offsetIn(endOfTitle, node, range.startOffset) >= endOfTitle.textContent.trimEnd().length
    if (!isAfter && !isAtItsEnd) return false
    if (!isAtItsEnd) text.setEnd(node, range.startOffset)
    if (!isBlank(text.toString())) return false
    placeCaretInTitle(section)
    return true
  }
  const end = section.head.querySelector(title)
  if (!end.contains(node) || offsetIn(end, node, range.startOffset) < end.textContent.length) return false
  if (section.isOpen) enterContent(section)
  return true
}

/** Puts the caret at the start of the content, if there is one. */
function enterContent({ head, firstBlock, lastBlock }: Section): boolean {
  const next = head.nextElementSibling
  const inBlock = next?.matches(`${headPart}, ${body}`) ? next : null
  if (firstBlock.hasAttribute(complexAttribute)) firstBlock.setAttribute(editedAttribute, '')
  if (inBlock) placeCaretIn(inBlock.querySelector(title) || inBlock, false)
  else if (firstBlock !== lastBlock) placeCaretIn(firstBlock.nextElementSibling, false)
  else return false
  return true
}

function handleEnter(range: Range, block: Element): boolean {
  const code = codeOf(block)
  const offset = offsetIn(code, range.startContainer, range.startOffset)
  const last = code.lastElementChild
  const isAtEnd = last.matches(`[${sourceAttribute}="/details"]`) &&
    offset >= code.textContent.trimEnd().length
  if (isAtEnd || offset === 0) {
    addParagraph(block, isAtEnd ? 'after' : 'before')
    return true
  }
  const section = sectionOfHead(range.startContainer)
  if (!section?.head.querySelector(title).contains(range.startContainer)) return false
  if (!section.isOpen) setOpen(section, true)
  if (section.head.nextElementSibling?.matches(`${headPart}, ${body}`)) return enterContent(section)
  if (section.firstBlock !== section.lastBlock) {
    addParagraph(section.firstBlock, 'after')
    return true
  }
  // The title and the end are in the same block: separates them to write markdown between
  const close = section.tags[section.tags.length - 1]
  const end = offsetIn(code, close, 0)
  const source = code.textContent
  const blocks = toBlocks(`${source.slice(0, end).trimEnd()}\n\n${marks[0]}\n\n${source.slice(end).trimStart()}`)
  const root = rootOf(block)
  block.replaceWith(...blocks)
  updateSections(root)
  const paragraph = findText(blocks, marks[0]).text.parentElement
  paragraph.innerHTML = '<br>'
  placeCaretIn(paragraph, false)
  revealInSections(paragraph)
  return true
}

/** Lets the browser move the caret over what is folded, where Vditor would go into it. */
function moveCaret(event: KeyboardEvent, block: Element): boolean {
  const isForward = event.key === 'ArrowDown' || event.key === 'ArrowRight'
  let next = block
  do {
    next = isForward ? next.nextElementSibling : next.previousElementSibling
  } while (next && !(next as HTMLElement).offsetHeight)
  const touchesSection = isSectionBlock(block) ||
    isSectionBlock(isForward ? block.nextElementSibling : block.previousElementSibling)
  if (!touchesSection) return false
  if (next) {
    // The browser moves the caret, but not Vditor
    event.stopPropagation()
    return false
  }
  const folded = sections.find(({ firstBlock, isOpen }) => firstBlock === block && !isOpen)
  if (!isForward || !folded || folded.firstBlock === folded.lastBlock) return false
  if (event.key !== 'ArrowDown') return false
  addParagraph(folded.lastBlock, 'after')
  return true
}

/** What is typed next to the tags of a section goes out of its source. */
export function leaveSource(range: Range) {
  if (!sections.length || !range.collapsed) return
  const node = range.startContainer
  const block = sections.flatMap((s) => [s.firstBlock, s.lastBlock]).find((b) => b.contains(node))
  const code = block && codeOf(block)
  if (!code?.contains(node)) return
  const offset = offsetIn(code, node, range.startOffset)
  const isAtEnd = code.lastElementChild.matches(`[${sourceAttribute}="/details"]`) &&
    offset >= code.textContent.trimEnd().length
  if (isAtEnd) addParagraph(block, 'after')
  else if (offset === 0) addParagraph(block, 'before')
}

/** The triangle is drawn in the left padding of the title. */
export function handleSectionMouse(event: MouseEvent): boolean {
  const target = event.target as Element
  const element = target.closest(headPart)
  const section = element && sections.find((other) => other.head === element)
  if (section) {
    const left = element.getBoundingClientRect().left
    if (event.clientX > left + parseFloat(getComputedStyle(element).paddingLeft)) return false
    if (event.type === 'mousedown' && event.button === 0) {
      const caret = window.getSelection()?.anchorNode
      const isInContent = caret && contentOf(section).some((content) => content.contains(caret))
      if (section.isOpen && isInContent) placeCaretInTitle(section)
      setOpen(section, !section.isOpen)
    }
    return true
  }
  const preview = target.closest(`[${sectionAttribute}][${complexAttribute}] > pre:last-child`)
  if (!preview || event.type !== 'click') return false
  // The sections and the links of the content still work
  if (target.closest('summary, a')) return !!target.closest('summary')
  const block = preview.parentElement
  block.setAttribute(editedAttribute, '')
  placeCaretIn(block.querySelector(body), false)
  return true
}
