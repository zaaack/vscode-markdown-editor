/**
 * Html, code, formulas and diagrams: Vditor shows the source of the block where the caret is,
 * above its preview. In a diff, the source of the same block is shown in the other side too.
 */

import { isEditedSection, setEditedSection } from './html-sections'

const expandedClass = 'vditor-ir__node--expand'
const wysiwygBlock = '.vditor-wysiwyg__block'
const section = '[data-html-section]'
/** The content of a section that is shown by the preview, see html-sections.ts */
const complexSection = `${section}[data-html-complex]`

/** What changes when a block is opened or closed. */
export const openAttributes = ['class', 'style', 'data-html-edited']

/** The blocks of `view` that have a source to open. */
export const listSourceBlocks = (view: HTMLElement): HTMLElement[] =>
  [...view.querySelectorAll('div > .vditor-ir__preview, div > .vditor-wysiwyg__preview')]
    .map((preview) => preview.parentElement)
    .filter((block) => !block.matches(section) || block.matches(complexSection))

const sourceOf = (block: HTMLElement) => block.firstElementChild as HTMLElement

function isOpen(block: HTMLElement): boolean {
  if (block.matches(section)) return isEditedSection(block)
  // Typing in it removes "display: block"
  return block.matches(wysiwygBlock) ? sourceOf(block).style.display !== 'none' : block.classList.contains(expandedClass)
}

function setOpen(block: HTMLElement, isOpen: boolean) {
  if (block.matches(section)) setEditedSection(block, isOpen)
  else if (block.matches(wysiwygBlock)) sourceOf(block).style.display = isOpen ? 'block' : 'none'
  else block.classList.toggle(expandedClass, isOpen)
}

const openBlocksOf = (view: HTMLElement) => listSourceBlocks(view).filter(isOpen)

/** The block of `view` whose source is shown. */
export const openBlockOf = (view: HTMLElement): HTMLElement | undefined => openBlocksOf(view)[0]

/** Shows the source of `block`, and only this one. */
export function openOnly(view: HTMLElement, block?: HTMLElement) {
  for (const other of openBlocksOf(view)) if (other !== block) setOpen(other, false)
  if (block) setOpen(block, true)
}

/** When the text cannot be edited, Vditor opens the blocks of the wysiwyg mode but never closes them. */
export function closeOthers(view: HTMLElement, target: Element) {
  for (const block of openBlocksOf(view)) if (!block.contains(target)) setOpen(block, false)
}
