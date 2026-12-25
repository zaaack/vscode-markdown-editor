/**
 * Html, code, formulas and diagrams: Vditor shows the source of the block where the caret is,
 * above its preview, and the one of a formula inside a text or a table beside it. In a diff, the
 * same source is shown in the other side too.
 */

import { isEditedSection, setEditedSection } from './html-sections'

const expandedClass = 'vditor-ir__node--expand'
const wysiwygBlock = '.vditor-wysiwyg__block'
const previewSelector = '.vditor-ir__preview, .vditor-wysiwyg__preview'
const section = '[data-html-section]'
/** The content of a section that is shown by the preview, see html-sections.ts */
const complexSection = `${section}[data-html-complex]`

/** What changes when a block is opened or closed. */
export const openAttributes = ['class', 'style', 'data-html-edited']

/** In a text, and not a block of its own: a formula, or an entity such as `&copy;` */
export const isInline = (block: HTMLElement) => block.tagName !== 'DIV'

/** What Vditor opens to show the source of `preview`: in ir mode, with the bold text or the heading around it. */
function blockOf(preview: Element): HTMLElement {
  let block = preview.parentElement
  if (!isInline(block)) return block
  for (let node = block; node; node = node.parentElement?.closest('.vditor-ir__node')) block = node
  return block
}

/** The blocks of `view` that have a source to open. */
export const listSourceBlocks = (view: HTMLElement): HTMLElement[] =>
  [...new Set([...view.querySelectorAll(previewSelector)].map(blockOf))]
    .filter((block) => !block.matches(section) || block.matches(complexSection))

/** The text of the source, or of all those that are opened together. */
export const sourceTextOf = (block: HTMLElement): string =>
  [...block.querySelectorAll(previewSelector)]
    .map((preview) => preview.previousElementSibling?.textContent.replace(/\u200b/g, '').trim())
    .join('\n')

const sourceOf = (block: HTMLElement) => block.firstElementChild as HTMLElement

/** Vditor shows all the sources of a text without their previews, while something is deleted in it. */
export const isBeingEdited = (block: HTMLElement) =>
  block.matches(wysiwygBlock) && (block.lastElementChild as HTMLElement).style.display === 'none'

function isOpen(block: HTMLElement): boolean {
  if (block.matches(section)) return isEditedSection(block)
  if (!block.matches(wysiwygBlock)) return block.classList.contains(expandedClass)
  // Typing in it removes "display: block"
  return sourceOf(block).style.display !== 'none' && !isBeingEdited(block)
}

function setOpen(block: HTMLElement, isOpen: boolean) {
  if (block.matches(section)) setEditedSection(block, isOpen)
  else if (!block.matches(wysiwygBlock)) block.classList.toggle(expandedClass, isOpen)
  else sourceOf(block).style.display = !isOpen ? 'none' : isInline(block) ? 'inline-block' : 'block'
}

const openBlocksOf = (view: HTMLElement) => listSourceBlocks(view).filter(isOpen)

function closeAllBut(view: HTMLElement, kept?: HTMLElement) {
  for (const other of openBlocksOf(view)) if (other !== kept) setOpen(other, false)
}

/** The block of `view` whose source is shown: the one with the caret, if there are several. */
export function openBlockOf(view: HTMLElement): HTMLElement | undefined {
  const all = openBlocksOf(view)
  if (all.length < 2) return all[0]
  const { focusNode } = getSelection()
  return all.find((other) => other.contains(focusNode)) || all[0]
}

/**
 * Works around a bug of Vditor: in wysiwyg mode, a click on a formula or an entity inside a text
 * shows its source, but leaves open the one that was shown before. Only one source at a time is
 * shown in the other side of a diff, so the two sides would not show the same thing, nor have the
 * same height. To remove once Vditor fixes it.
 * See https://github.com/Vanessa219/vditor/issues/1965
 */
export function closeSourcesLeftOpen(view: HTMLElement, current?: HTMLElement) {
  if (current?.matches(wysiwygBlock)) closeAllBut(view, current)
}

/** Shows the source of `block`, and only this one. */
export function openOnly(view: HTMLElement, block?: HTMLElement) {
  closeAllBut(view, block)
  if (block) setOpen(block, true)
}

/** When the text cannot be edited, Vditor opens the blocks of the wysiwyg mode but never closes them. */
export function closeOthers(view: HTMLElement, target: Element) {
  for (const block of openBlocksOf(view)) if (!block.contains(target)) setOpen(block, false)
}
