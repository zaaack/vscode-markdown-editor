/**
 * The browser keeps what is on the screen at its place when something changes above: a diagram that
 * is closed, spaces, images... Not while one types: Vditor replaces the whole table or list, the
 * browser takes something else as a reference, and the text moves. Until then, the same is done here,
 * from a block that is not the one where one types: after a file is opened, what is above may still
 * be drawn.
 */

import { setScrollTop } from './split-scroll'

const afterTyping = 2000
/** To call before something else than typing changes the text in an editor. */
export const leavePlace = (element: HTMLElement) => leave.get(element)?.()
const leave = new WeakMap<HTMLElement, () => void>()

/** A block that only moves when what is above it changes */
interface Reference {
  block: Element
  /** It starts above the screen, and may still change: what does not move is its end */
  isBefore: boolean
  /** Where it is in the text, and where the view was */
  at: number
  scrollTop: number
}

/** The first block that starts on the screen, as in diagrams.ts, or the one before if the caret is in it. */
function findReference(element: HTMLElement): Reference | undefined {
  const { focusNode } = getSelection()
  if (!element.contains(focusNode) || focusNode === element) return
  let typed: Node = focusNode
  while (typed.parentNode !== element) typed = typed.parentNode
  const { top } = element.getBoundingClientRect()
  let block = (typed instanceof Element ? typed : typed.parentElement).previousElementSibling
  if (!block) return
  const isBefore = block.getBoundingClientRect().top < top
  while (!isBefore && block.previousElementSibling?.getBoundingClientRect().top >= top) block = block.previousElementSibling
  const reference = { block, isBefore, at: 0, scrollTop: element.scrollTop }
  reference.at = placeOf(element, reference)
  return reference
}

function placeOf(element: HTMLElement, { block, isBefore }: Reference): number {
  const { top, bottom } = block.getBoundingClientRect()
  return (isBefore ? bottom : top) + element.scrollTop
}

export function keepPlace(element: HTMLElement) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let reference: Reference | undefined
  let frame = 0
  const check = () => {
    frame = 0
    if (!reference) return
    // It was joined with the text where one types
    if (reference.block.parentNode !== element) reference = findReference(element)
    else {
      const at = placeOf(element, reference)
      const top = reference.scrollTop + at - reference.at
      // Something else may have put the view there
      if (Math.abs(at - reference.at) > 0.5 && Math.abs(element.scrollTop - top) > 0.5) setScrollTop(element, top)
      Object.assign(reference, { at, scrollTop: element.scrollTop })
    }
    frame = requestAnimationFrame(check)
  }
  const forget = () => {
    cancelAnimationFrame(frame)
    frame = 0
    reference = undefined
  }
  const keep = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    forget()
    element.style.overflowAnchor = ''
  }
  const stop = () => {
    if (timer === undefined) element.style.overflowAnchor = 'none'
    clearTimeout(timer)
    timer = setTimeout(keep, afterTyping)
  }
  leave.set(element, () => {
    forget()
    stop()
  })
  element.addEventListener('beforeinput', () => {
    stop()
    // What has changed since the last image
    cancelAnimationFrame(frame)
    check()
    cancelAnimationFrame(frame)
    reference = findReference(element)
    frame = reference ? requestAnimationFrame(check) : 0
  }, true)
  for (const name of ['wheel', 'pointerdown']) element.addEventListener(name, keep, { capture: true, passive: true })
}
