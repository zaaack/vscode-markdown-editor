/**
 * The browser keeps what is on the screen at its place when something changes above: a diagram that
 * is closed, spaces, images... Not while one types: Vditor replaces the whole table or list, the
 * browser takes something else as a reference, and the text moves.
 */
const afterTyping = 2000
/** To call before something else than typing changes the text in an editor. */
export const leavePlace = (element: HTMLElement) => leave.get(element)?.()
const leave = new WeakMap<HTMLElement, () => void>()

export function keepPlace(element: HTMLElement) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const keep = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    element.style.overflowAnchor = ''
  }
  const stop = () => {
    if (timer === undefined) element.style.overflowAnchor = 'none'
    clearTimeout(timer)
    timer = setTimeout(keep, afterTyping)
  }
  leave.set(element, stop)
  element.addEventListener('beforeinput', stop, true)
  for (const name of ['wheel', 'pointerdown']) element.addEventListener(name, keep, { capture: true, passive: true })
}
