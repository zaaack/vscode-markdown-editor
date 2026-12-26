/**
 * Moves both sides of a diff at once with the wheel. Without this, the browser moves the side under
 * the mouse by itself, and the page is only told afterwards: the other side is always late.
 */

import { isAligned, isDirect, listenToOther, tellOther } from './diff-spaces'
import { markUse } from './pace'
import { scrollerOf, setScrollTop } from './split-scroll'

/**
 * The way to the place that was asked, as a function of time only: each side computes for itself
 * where it is at the time of the image, and both find the same place without waiting for a message.
 */
interface Move {
  from: number
  to: number
  /** In ms, on the clock that both pages share */
  start: number
}
/** In ms: nearly all the way is done after three times this */
const pace = 28

let move: Move | undefined
let frame = 0
/** What was set for the last image, to notice when something else moves the text */
let last: number | undefined

const placeAt = ({ from, to, start }: Move, time: number) => to - (to - from) * Math.exp(-Math.max(0, time - start) / pace)

function shownView(): HTMLElement | undefined {
  const mode = window.vditor?.vditor?.currentMode
  return mode && scrollerOf(mode)
}

function step(time: number) {
  frame = 0
  const view = shownView()
  if (!move || !view) return
  if (last !== undefined) {
    const moved = view.scrollTop - last
    // The spaces changed, or the browser kept what is on the screen at its place
    if (Math.abs(moved) > 1.5) move = { ...move, from: move.from + moved, to: move.to + moved }
  }
  const at = placeAt(move, performance.timeOrigin + time)
  const isEnd = Math.abs(move.to - at) < 0.7
  setScrollTop(view, isEnd ? move.to : Math.round(at))
  last = view.scrollTop
  if (isEnd) {
    move = undefined
    last = undefined
  } else frame = requestAnimationFrame(step)
}
function follow(next: Move) {
  move = next
  frame ||= requestAnimationFrame(step)
}
/** Whether something inside `view`, such as a block of code, scrolls with this wheel */
function scrollsInside(target: Element, view: HTMLElement, deltaY: number): boolean {
  for (let element = target; element && element !== view; element = element.parentElement) {
    if (element.scrollHeight <= element.clientHeight + 1) continue
    if (!/auto|scroll/.test(getComputedStyle(element).overflowY)) continue
    if (deltaY < 0 ? element.scrollTop > 0 : element.scrollTop < element.scrollHeight - element.clientHeight - 1) return true
  }
  return false
}

const lineHeight = 40

export function shareWheel() {
  listenToOther(['wheel'], ({ next }) => {
    markUse()
    follow(next)
  })
  for (const name of ['pointerdown', 'keydown']) {
    document.addEventListener(name, () => (move = undefined), true)
  }
  document.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    const mode = window.vditor?.vditor?.currentMode
    const view = mode && scrollerOf(mode)
    const target = event.target as Element
    if (!view?.contains(target) || !isAligned(view) || !isDirect() || scrollsInside(target, view, event.deltaY)) return
    event.preventDefault()
    const unit = [1, lineHeight, view.clientHeight][event.deltaMode]
    const now = performance.timeOrigin + performance.now()
    const from = move ? placeAt(move, now) : view.scrollTop
    const max = view.scrollHeight - view.clientHeight
    const to = Math.round(Math.min(max, Math.max(0, (move ? move.to : from) + event.deltaY * unit)))
    // The text views follow where this one goes
    const next = { from, to, start: now }
    tellOther({ command: 'wheel', next })
    follow(next)
  }, { passive: false })
}
