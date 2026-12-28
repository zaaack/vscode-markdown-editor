/**
 * The side where the outline is. The user chooses it with a button in its title, except in a
 * diff: it is then on the outer side of each version, and only in those where it was opened.
 */

import { t } from './lang'

type Side = 'left' | 'right'

const icons = {
  side: 'M7 11 3 15l4 4v-3h7v-2H7v-3zm14-2-4-4v3h-7v2h7v3l4-4z',
  close: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
}

/** Choice of the user */
let chosen: Side = 'left'
/** Undefined when the editor is not in a diff */
let sideInDiff: Side | undefined
let isReady = false

/** Value to save with the options. */
export const savedOutline = () => ({ outlinePosition: chosen })

function place() {
  const { outline, options } = window.vditor.vditor
  const side = sideInDiff || chosen
  if (options.outline.position === side) return
  // Vditor uses it to place its menus
  options.outline.position = side
  outline.element.classList.toggle('vditor-outline--right', side === 'right')
  // The text moves without changing of size: for what is drawn over it
  window.dispatchEvent(new Event('resize'))
}

function close() {
  const { vditor } = window.vditor
  // As the button of the toolbar does
  vditor.options.outline.enable = false
  vditor.outline.toggle(vditor, false)
}

function createButton(name: keyof typeof icons, label: string, onClick: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = `vmd-outline-${name}`
  button.title = label
  button.setAttribute('aria-label', label)
  button.innerHTML = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="14" height="14"><path fill="currentColor" d="${icons[name]}"/></svg>`
  // The caret stays where it is
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', onClick)
  return button
}

/** To call before Vditor is created again. */
export function forgetOutline() {
  isReady = false
}

/** To call each time Vditor is created, with the saved `position`. `onChoose` is called when the user changes it. */
export function initOutline(position: unknown, onChoose: () => void) {
  chosen = position === 'right' ? 'right' : 'left'
  isReady = true
  window.vditor.vditor.outline.element.firstElementChild.append(
    createButton('side', t('outlineSide'), () => {
      chosen = chosen === 'left' ? 'right' : 'left'
      place()
      onChoose()
    }),
    createButton('close', t('closeOutline'), close)
  )
  place()
}

/** `version` is "original" or "modified", or undefined when the editor is not in a diff any more. */
export function setOutlineVersion(version?: string) {
  sideInDiff = version ? (version === 'original' ? 'left' : 'right') : undefined
  if (isReady) place()
}
