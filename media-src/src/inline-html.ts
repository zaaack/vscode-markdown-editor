/**
 * Renders the html tags written inside the text (`1<sup>st</sup>`, `a<br>b`) in the ir and
 * wysiwyg modes, where Vditor only shows the tags. They are hidden, except around the caret
 * so that they can be edited.
 *
 * Vditor makes an element of each tag, [data-type="html-inline"], that holds its source.
 * They are left as they are: renderInlineHtml() adds elements next to them, which
 * removeInlineHtml() takes away before the content goes back to the converter.
 */

import { alertAttribute, editedAlertAttribute } from './alerts'
import {
  decorateSections, followCaret, forgetSections, handleSectionKey, handleSectionMouse,
  isSectionBlock, leaveSource, partAttribute, removeSections, removeSectionsPartlyIn,
  revealFromOutline, sectionOfHead, sectionOfTag, sourceAttribute, stateAttributes, unwrapSection, updateSections,
} from './html-sections'

/** Tags that apply to the text up to their closing tag. The others are left to Vditor. */
const pairedTags = new Set(
  ['a', 'b', 'del', 'font', 'i', 'ins', 'kbd', 'mark', 'meter', 'progress', 'small', 'span', 'sub', 'sup', 'u']
)
/** Paired tags that show a bar in place of their text. */
const barTags = new Set(['meter', 'progress'])
const barAttributes = ['value', 'min', 'max', 'low', 'high', 'optimum', 'title']
/** Also rendered in the title of a section, where markdown is not possible. */
const pairedTagsOfTitles = new Set(
  ['code', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 's', 'strong']
)
/** Tags that stand alone: they never have a closing tag. */
const voidTags = new Set(['br', 'img'])

/** Other styles are ignored: `position` for instance could cover the editor. */
const textStyles = [
  'color', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration-line',
]
const imageStyles = ['width', 'height']
const imageAttributes = ['src', 'alt', 'title', 'width', 'height']

export const tagSelector = '[data-type="html-inline"]'
/** On the element added around the text of a pair, with the name of the tag. */
export const contentAttribute = 'data-html-content'
/** On the elements added after a `<br>`, an `<img>` or a bar, to show what they render. */
const resultAttribute = 'data-html-result'
/** On the tags: "rendered", or "raw" if they miss the other tag of the pair. */
export const stateAttribute = 'data-html-tag'
/** On the rendered tags that are shown, as the caret is there. */
const shownAttribute = 'data-html-shown'
/**
 * On the tags that only set colors. They are never shown, as the palette changes them: the
 * caret goes over them, see color-keys.ts.
 */
export const colorAttribute = 'data-html-color'

interface Pair {
  open: Element
  close: Element
}

/** Source of a tag, without the zero-width spaces that Vditor adds. */
const sourceOf = (tag: Element) => tag.textContent.replace(/\u200b/g, '')

export function parseTag(tag: Element) {
  const [, slash, name] = sourceOf(tag).match(/^<(\/?)([a-z][a-z\d]*)(?:[\s/][^]*)?>$/i) || []
  return { name: name?.toLowerCase() || '', isClosing: slash === '/' }
}

const isPaired = (tag: Element, name: string) =>
  pairedTags.has(name) || (tag.hasAttribute(sourceAttribute) && pairedTagsOfTitles.has(name))

const isTag = (node: Node): node is Element =>
  node instanceof Element && node.matches(tagSelector)
export const isContent = (node: Node): node is Element =>
  node instanceof Element && node.hasAttribute(contentAttribute)
export const isResult = (node: Node): node is Element =>
  node instanceof Element && node.hasAttribute(resultAttribute)

/** Matches the tags that are directly in `parent`. */
function findPairs(parent: Node): Pair[] {
  const pairs: Pair[] = []
  const opened: { name: string; tag: Element }[] = []
  for (const child of Array.from(parent.childNodes)) {
    if (!isTag(child)) continue
    const { name, isClosing } = parseTag(child)
    if (!isPaired(child, name)) continue
    if (!isClosing) {
      opened.push({ name, tag: child })
      continue
    }
    const index = opened.map((other) => other.name).lastIndexOf(name)
    if (index < 0) continue
    pairs.push({ open: opened[index].tag, close: child })
    opened.length = index
  }
  return pairs
}

export const findPairOf = (tag: Element): Pair | undefined =>
  findPairs(tag.parentNode).find(({ open, close }) => open === tag || close === tag)

/** The pair around the text of `content`, unless its tags have just been deleted. */
export const findPairAround = (content: Element): Pair | undefined =>
  findPairs(content.parentNode).find(
    ({ open, close }) =>
      open.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING &&
      close.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_PRECEDING
  )

/** Copies the styles of `tag` that are in `allowed`. */
function copyStyle(tag: Element, target: HTMLElement, allowed: string[]) {
  const wanted = document.createElement('span')
  wanted.style.cssText = tag.getAttribute('style') || ''
  for (const property of allowed) {
    const value = wanted.style.getPropertyValue(property)
    if (value) target.style.setProperty(property, value)
  }
}

/** Reads the source of a tag. In a template, nothing is loaded nor run. */
export function readTag(tag: Element): Element | null {
  const template = document.createElement('template')
  template.innerHTML = sourceOf(tag)
  return template.content.firstElementChild
}

function setsOnlyColors(source: Element | null): boolean {
  if (!(source instanceof HTMLElement) || !['span', 'font', 'mark'].includes(source.localName)) return false
  const { style } = source
  const isFontColor = ({ name }: Attr) => name === 'color' && source.localName === 'font'
  const attributes = Array.from(source.attributes).filter((attribute) => !isFontColor(attribute))
  if (attributes.some(({ name }) => name !== 'style')) return false
  if (Array.from(style).some((name) => name !== 'color' && !name.startsWith('background'))) return false
  if (!['', 'none', 'initial'].includes(style.backgroundImage)) return false
  return source.localName === 'mark' || source.hasAttribute('color') || !!(style.color || style.backgroundColor)
}

export function renderPair({ open, close }: Pair) {
  const { name } = parseTag(open)
  const source = readTag(open)
  // Not while a tag is being typed, nor in the title of a section, where the palette has no effect
  const isEdited = [open, close].some((tag) => tag.querySelector('wbr') || tag.hasAttribute(sourceAttribute))
  if (!isEdited && setsOnlyColors(source)) {
    for (const tag of [open, close]) tag.setAttribute(colorAttribute, '')
  }
  const content = document.createElement('span')
  content.setAttribute(contentAttribute, name)
  if (source) {
    if (name === 'font') content.style.color = source.getAttribute('color') || ''
    copyStyle(source, content, textStyles)
    const href = name === 'a' && source.getAttribute('href')
    if (href) content.dataset.htmlHref = href
  }
  while (open.nextSibling !== close) content.append(open.nextSibling)
  // Vditor already renders this one in ir mode
  content.querySelectorAll(':scope > kbd').forEach((kbd) => kbd.replaceWith(...kbd.childNodes))
  open.after(content)
  if (barTags.has(name)) close.after(createResult(name, source, barAttributes))
}

function createResult(name: string, source: Element | null, attributes: string[]): HTMLElement {
  const result = document.createElement(name)
  result.setAttribute(resultAttribute, '')
  for (const attribute of attributes) {
    const value = source?.getAttribute(attribute) ?? null
    if (value !== null) result.setAttribute(attribute, value)
  }
  if (source) copyStyle(source, result, imageStyles)
  return result
}

function renderVoid(tag: Element, name: string) {
  const isImage = name === 'img'
  tag.after(createResult(name, isImage ? readTag(tag) : null, isImage ? imageAttributes : []))
}

/** Adds what the html tags render to a content written by the converter. */
export function renderInlineHtml(html: string): string {
  if (!html.includes('data-type="html-inline"') && !/&lt;\/?details/i.test(html)) return html
  const template = document.createElement('template')
  template.innerHTML = html
  decorateSections(template.content)
  const tags = Array.from(template.content.querySelectorAll(tagSelector))
  const pairs = [...new Set(tags.map((tag) => tag.parentNode))].flatMap(findPairs)
  const paired = new Set(pairs.flatMap(({ open, close }) => [open, close]))
  for (const tag of tags) {
    const { name, isClosing } = parseTag(tag)
    if (!isPaired(tag, name) && !voidTags.has(name)) continue
    // The caret would stop at the zero-width space, as if the arrow key had done nothing
    if (tag.textContent.startsWith('\u200b')) tag.innerHTML = tag.innerHTML.replace(/\u200b/g, '')
    const isVoid = voidTags.has(name) && !isClosing
    if (isVoid) renderVoid(tag, name)
    tag.setAttribute(stateAttribute, isVoid || paired.has(tag) ? 'rendered' : 'raw')
  }
  pairs.forEach(renderPair)
  // The caret would also stop at the zero-width spaces between the hidden tags
  template.content.querySelectorAll(`[${colorAttribute}]`).forEach((tag) => {
    for (const side of ['previousSibling', 'nextSibling'] as const) {
      const node = tag[side]?.nodeName === 'WBR' ? tag[side][side] : tag[side]
      if (node instanceof Text && isBlank(node.data)) node.remove()
    }
  })
  return template.innerHTML
}

/** Undoes renderInlineHtml(). */
export function removeInlineHtml(html: string): string {
  if (!html.includes('data-html-')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  const { content } = template
  content.querySelectorAll(`[${resultAttribute}]`).forEach((result) => result.remove())
  content
    .querySelectorAll(`[${contentAttribute}]`)
    .forEach((element) => element.replaceWith(...element.childNodes))
  content.querySelectorAll(`[${stateAttribute}]`).forEach((tag) => {
    for (const name of [stateAttribute, shownAttribute, colorAttribute]) tag.removeAttribute(name)
  })
  removeSections(content)
  return template.innerHTML
}

/** Attributes and classes that only tell what is shown, and the style of a source that is shown or hidden */
const stateInHtml = new RegExp(
  ` (?:${[shownAttribute, alertAttribute, editedAlertAttribute, ...stateAttributes].join('|')})="[^"]*"` +
    '| vditor-ir__node--(?:expand|hidden)|(?<=<pre class="vditor-wysiwyg__pre"|<code data-type="(?:math-inline|html-entity)")' +
    ' style="(?:display: ?(?:none|block|inline-block);?)?"',
  'g'
)
/** Only in the tags: the text may have the same words */
const tagWithState = /<[^>]*(?: data-html-| data-vmd-| vditor-ir__node--| style=")[^>]*>/g
/** Showing the tags, the source of a block or an alert, or folding a section, does not change the text. */
export const withoutState = (html: string) => html.replace(tagWithState, (tag) => tag.replace(stateInHtml, ''))

/** Elements added around a text, which the caret goes through. */
const isTransparent = (node: Node): node is Element =>
  isContent(node) || (node instanceof Element && node.hasAttribute(partAttribute))

const isBlank = (text: string) => !text.replace(/\u200b/g, '')

/** Text of `container` before or after a position. */
function textBeside(container: Node, node: Node, offset: number, isBefore: boolean): string {
  const range = document.createRange()
  range.selectNodeContents(container)
  if (isBefore) range.setEnd(node, offset)
  else range.setStart(node, offset)
  return range.toString()
}

/** Whether there is nothing to stop at in `node`. What a tag renders is a part of it. */
function isSkipped(node: Node, isBefore: boolean): boolean {
  if (isResult(node)) return isBefore
  if (node instanceof Text) return isBlank(node.data)
  return node.nodeName === 'WBR' || isTransparent(node)
}

interface Beside {
  /** What the caret touches, or null at the end of the text around it. */
  node: Node | null
  /** Whether the caret is between two characters of the source of a tag. */
  isInside: boolean
  /** The hidden color tags between the caret and `node`. */
  colorTags: Element[]
}

/** What touches a collapsed `range`, before or after it. */
export function findBeside(range: Range, isBefore: boolean): Beside {
  const colorTags: Element[] = []
  const found = (node: Node | null, isInside = false) => ({ node, isInside, colorTags })
  let { startContainer: node, startOffset: offset } = range
  const element = node instanceof Element ? node : node.parentElement
  const current = element?.closest(tagSelector)
  let next: Node | null
  if (current) {
    if (current.hasAttribute(colorAttribute)) {
      colorTags.push(current)
    } else if (!isBlank(textBeside(current, node, offset, isBefore))) {
      return found(current, !isBlank(textBeside(current, node, offset, !isBefore)))
    }
    node = current
    next = isBefore ? current.previousSibling : current.nextSibling
  } else if (node instanceof Element) {
    next = node.childNodes[isBefore ? offset - 1 : offset] || null
    if (!next) {
      if (!isTransparent(node)) return found(null)
      next = isBefore ? node.previousSibling : node.nextSibling
    }
  } else {
    const text = isBefore ? node.textContent.slice(0, offset) : node.textContent.slice(offset)
    if (!isBlank(text)) return found(node)
    next = isBefore ? node.previousSibling : node.nextSibling
  }
  while (true) {
    if (!next) {
      // Only the text of a pair is transparent: `**` is between bold text and what follows
      const parent = node.parentElement
      if (!parent || !isTransparent(parent)) return found(null)
      node = parent
    } else if (isTag(next)) {
      if (!next.hasAttribute(colorAttribute)) return found(next)
      colorTags.push(next)
      node = next
    } else if (isTransparent(next) && next.hasChildNodes()) {
      next = isBefore ? next.lastChild : next.firstChild
      node = next
      continue
    } else if (isSkipped(next, isBefore)) {
      node = next
    } else {
      return found(next)
    }
    next = isBefore ? node.previousSibling : node.nextSibling
  }
}

/** The same place in the text as a collapsed `range`, on the other side of the color tags. */
export function moveOverColorTags(range: Range, isBefore: boolean): Range {
  const { node, colorTags } = findBeside(range, isBefore)
  const last = colorTags[colorTags.length - 1]
  const caret = range.cloneRange()
  // Recording an undo step cuts the text at the caret, and may leave it in an empty part
  const isMoved = !!last || (node instanceof Text && node !== range.startContainer)
  if (!isMoved) return caret
  if (node instanceof Text) caret.setStart(node, isBefore ? node.data.replace(/\u200b+$/, '').length : 0)
  else if (isBefore) caret.setStartBefore(last)
  else caret.setStartAfter(last)
  caret.collapse(true)
  return caret
}

function findTagBeside(range: Range, isBefore: boolean): { tag: Element; isInside: boolean } | undefined {
  const { node, isInside } = findBeside(range, isBefore)
  return node && isTag(node) ? { tag: node, isInside } : undefined
}

/** The tags to show for the current selection. */
function findTagsToShow(root: Element): Set<Element> {
  const shown = new Set<Element>()
  const selection = window.getSelection()
  if (!selection?.rangeCount) return shown
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  if (!root.contains(container)) return shown
  const add = (tag: Element) => {
    const pair = findPairOf(tag)
    const tags = pair ? [pair.open, pair.close] : sectionOfTag(tag)?.tags || [tag]
    tags.forEach((tag) => shown.add(tag))
  }
  const section = sectionOfHead(container)
  if (section) add(section.tags[0])
  let element = container instanceof Element ? container : container.parentElement
  for (; element && element !== root; element = element.parentElement) {
    if (isTag(element)) add(element)
    const pair = isContent(element) && findPairAround(element)
    if (pair) add(pair.open)
  }
  if (range.collapsed) {
    for (const isBefore of [true, false]) {
      const beside = findTagBeside(range, isBefore)
      if (beside) add(beside.tag)
    }
  } else {
    // Hiding a tag while the selection grows would move the text under the mouse
    root.querySelectorAll(`[${shownAttribute}]`).forEach((tag) => {
      if (range.intersectsNode(tag)) add(tag)
    })
  }
  return shown
}

function updateShownTags(root: Element) {
  const shown = findTagsToShow(root)
  root.querySelectorAll(`[${shownAttribute}]`).forEach((tag) => {
    if (!shown.has(tag)) tag.removeAttribute(shownAttribute)
  })
  shown.forEach((tag) => {
    const isHidden = !tag.hasAttribute(shownAttribute) && !tag.hasAttribute(colorAttribute)
    if (isHidden && tag.hasAttribute(stateAttribute)) tag.setAttribute(shownAttribute, '')
  })
}

/** Vditor does not refresh all that a change touches, such as what is before a new paragraph. */
function showSeparatedTags(root: Element) {
  root.querySelectorAll(`[${stateAttribute}='rendered']`).forEach((tag) => {
    if (voidTags.has(parseTag(tag).name) || findPairOf(tag)) return
    tag.setAttribute(stateAttribute, 'raw')
    tag.removeAttribute(colorAttribute)
    if (isResult(tag.nextSibling)) tag.nextSibling.remove()
    if (isContent(tag.nextSibling)) tag.nextSibling.replaceWith(...tag.nextSibling.childNodes)
  })
}

export function placeCaret(range: Range) {
  const selection = window.getSelection()
  selection.removeAllRanges()
  selection.addRange(range)
}

/** Lets Vditor refresh the block, record the undo step and save. */
export function notifyDeletion(root: Element) {
  const init = { bubbles: true, inputType: 'deleteContentBackward' }
  root.dispatchEvent(new InputEvent('input', init))
}

/** Removes tags, and what they render. The text of a pair stays. */
export function removeTags(tags: Element[]) {
  for (const tag of tags) {
    const next = tag.nextSibling
    if (isResult(next)) next.remove()
    if (isContent(next)) next.replaceWith(...next.childNodes)
    tag.remove()
  }
}

/** Removes the tag next to the caret, along with the other tag of its pair. */
function deleteTagBeside(root: Element, range: Range, isBefore: boolean): boolean {
  const beside = findTagBeside(range, isBefore)
  if (!beside || beside.isInside || !beside.tag.hasAttribute(stateAttribute)) return false
  const { tag } = beside
  const isOfSection = !!tag.getAttribute(sourceAttribute)
  if (isOfSection) {
    const section = sectionOfTag(tag)
    if (!section) return false
    unwrapSection(section)
    notifyDeletion(root)
    return true
  }
  const pair = findPairOf(tag)
  // Moving the text of the pair would lose the caret
  const mark = document.createElement('wbr')
  if (tag.contains(range.startContainer)) tag.before(mark)
  else range.insertNode(mark)
  removeTags(pair ? [pair.open, pair.close] : [tag])
  const caret = document.createRange()
  caret.setStartBefore(mark)
  caret.collapse(true)
  mark.remove()
  placeCaret(caret)
  notifyDeletion(root)
  return true
}

/** Whether all the source of `tag` is in `range`. */
function isSelected(tag: Element, range: Range): boolean {
  if (!range.intersectsNode(tag)) return false
  const selected = document.createRange()
  selected.selectNodeContents(tag)
  if (range.compareBoundaryPoints(Range.START_TO_START, selected) > 0) {
    selected.setStart(range.startContainer, range.startOffset)
  }
  if (range.compareBoundaryPoints(Range.END_TO_END, selected) < 0) {
    selected.setEnd(range.endContainer, range.endOffset)
  }
  return selected.toString().replace(/\u200b/g, '') === sourceOf(tag)
}

/** To call before the selection is deleted: a tag goes with the other one of its pair. */
function removePartnersOfSelected(root: Element, range: Range) {
  const partners = Array.from(root.querySelectorAll(tagSelector))
    .filter((tag) => isSelected(tag, range))
    .map((tag) => {
      const pair = findPairOf(tag)
      return pair && (pair.open === tag ? pair.close : pair.open)
    })
    .filter((partner) => partner && !isSelected(partner, range))
  partners.forEach((partner) => partner.remove())
}

const textOfPair = ({ open, close }: Pair) => {
  const range = document.createRange()
  range.setStartAfter(open)
  range.setEndBefore(close)
  return { text: range.toString(), hasImage: !!range.cloneContents().querySelector('img') }
}

/** The selection, if it is in `root`. */
export function getRangeIn(root: Element): Range | null {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null
  if (!range || !root.contains(range.commonAncestorContainer)) return null
  // Recording an undo step leaves an empty node in the selection, which has no other effect
  const isEmpty = !range.toString() && !range.cloneContents().querySelector('br, img, p, li')
  if (!isEmpty) return range
  const caret = range.cloneRange()
  caret.collapse(true)
  return caret
}

function handleEvents(root: HTMLElement) {
  const editor = root.parentElement
  /** Pairs around the caret that have a text, before it is deleted. */
  let filledPairs: Pair[] = []
  let isMouseDown = false
  /** The html link under the mouse, if it is not being edited. */
  let pressedLink: Element | null = null

  const getRange = () => getRangeIn(root)
  const beforeDeletion = () => {
    const range = getRange()
    if (!range) return
    if (!range.collapsed) {
      removeSectionsPartlyIn(root)
      removePartnersOfSelected(root, window.getSelection().getRangeAt(0))
    }
    filledPairs = []
    const container = range.commonAncestorContainer
    let element = container instanceof Element ? container : container.parentElement
    for (; element && element !== root; element = element.parentElement) {
      const pair = isContent(element) && findPairAround(element)
      if (pair && !isBlank(textOfPair(pair).text)) filledPairs.push(pair)
    }
  }

  const deleteTag = (event: Event, isBefore: boolean) => {
    const range = getRange()
    if (!range?.collapsed || !deleteTagBeside(root, range, isBefore)) return
    event.preventDefault()
    event.stopPropagation()
  }
  editor.addEventListener(
    'keydown',
    (event) => {
      const range = !event.isComposing && getRange()
      if (!range || !handleSectionKey(root, event, range)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      updateShownTags(root)
    },
    true
  )
  // Vditor handles some deletions as soon as the key is pressed
  editor.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || (event.key !== 'Backspace' && event.key !== 'Delete')) return
      beforeDeletion()
      deleteTag(event, event.key === 'Backspace')
    },
    true
  )
  editor.addEventListener(
    'beforeinput',
    (event: InputEvent) => {
      if (event.isComposing) return
      const range = event.inputType === 'insertText' && getRange()
      if (range) leaveSource(range)
      beforeDeletion()
      if (/^delete.*(Backward|Forward)$/.test(event.inputType)) {
        deleteTag(event, event.inputType.endsWith('Backward'))
      }
    },
    true
  )
  for (const type of ['cut', 'paste']) editor.addEventListener(type, beforeDeletion, true)

  // Before Vditor refreshes the block: the tags left without any text are removed
  editor.addEventListener(
    'input',
    (event: InputEvent) => {
      const pairs = filledPairs
      filledPairs = []
      if (!event.inputType?.startsWith('delete')) return
      for (const pair of pairs) {
        if (!pair.open.isConnected || !pair.close.isConnected) continue
        const { text, hasImage } = textOfPair(pair)
        if (!isBlank(text) || hasImage) continue
        const caret = document.createRange()
        caret.setStartBefore(pair.open)
        caret.collapse(true)
        removeTags([pair.open, pair.close])
        placeCaret(caret)
      }
    },
    true
  )
  // After Vditor has refreshed it
  editor.addEventListener('input', (event: InputEvent) => {
    if (event.inputType === 'insertParagraph') showSeparatedTags(root)
    updateSections(root, true)
    updateShownTags(root)
  })

  for (const type of ['mousedown', 'click'] as const) {
    editor.addEventListener(
      type,
      (event) => {
        if (!handleSectionMouse(event)) return
        if (type === 'mousedown') event.preventDefault()
        event.stopImmediatePropagation()
        updateShownTags(root)
      },
      true
    )
  }
  editor.addEventListener(
    'mousedown',
    (event) => {
      isMouseDown = true
      pressedLink = (event.target as Element).closest('[data-html-href]')
      const pair = pressedLink && findPairAround(pressedLink)
      if (pair?.open.hasAttribute(shownAttribute)) pressedLink = null
    },
    true
  )
  editor.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element
      const link = target.closest<HTMLElement>('[data-html-href]')
      if (link && link === pressedLink) window.open(link.dataset.htmlHref)
      if (!isResult(target)) return
      // Vditor would show its own way to edit an image, or select the url of another one
      event.stopPropagation()
      const caret = document.createRange()
      caret.setStartAfter(target)
      caret.collapse(true)
      placeCaret(caret)
      updateShownTags(root)
    },
    true
  )

  // Showing the tags moves the text: not while the mouse button is pressed
  const update = () => {
    if (!root.isConnected || !root.offsetParent || isMouseDown) return
    followCaret(root)
    updateShownTags(root)
    // Vditor's own buttons would move or delete only the first block of a section
    const range = getRange()
    const container = range?.commonAncestorContainer
    const element = container instanceof Element ? container : container?.parentElement
    const isInSection = isSectionBlock(element?.closest('div[data-type="html-block"]'))
    editor.toggleAttribute('data-html-in-section', isInSection)
  }
  // Vditor also replaces the content when it loads a document or undoes a change
  const observer = new MutationObserver(() => updateSections(root))
  observer.observe(root, { childList: true, subtree: true })
  const release = () => {
    if (!isMouseDown) return
    isMouseDown = false
    setTimeout(update)
  }
  document.addEventListener('selectionchange', update)
  window.addEventListener('mouseup', release)
  window.addEventListener('blur', release)
  return () => {
    observer.disconnect()
    document.removeEventListener('selectionchange', update)
    window.removeEventListener('mouseup', release)
    window.removeEventListener('blur', release)
  }
}

let stopHandling: (() => void)[] = []

/** To call each time Vditor is created, after fixUndo(), which must record the changes first. */
export function editInlineHtml() {
  stopHandling.forEach((stop) => stop())
  forgetSections()
  document.addEventListener('click', revealFromOutline, true)
  stopHandling = [vditor.vditor.ir, vditor.vditor.wysiwyg].map((mode) => handleEvents(mode.element))
}
