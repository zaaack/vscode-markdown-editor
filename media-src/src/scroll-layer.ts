/**
 * What is drawn over the text: the colors of a diff, the line numbers. The browser scrolls the
 * text without waiting for the page. What the page moves after that comes late, apart from the
 * text when there is much to do. Here, the browser moves both together, and there is nothing to
 * draw or to measure again before the user has scrolled for several screens.
 */

/** What is drawn above and below the screen, in screens */
const drawnAround = 3
/** The rest is drawn before the user gets this close to the end of what is drawn */
const drawnMin = 1.5
/** More than any scroll position */
const farAway = 1e7

const canFollow = 'ScrollTimeline' in window

const listeners = new Set<() => void>()
/** To call when blocks are moved by something else than a change of the text or of their size. */
export const tellMoved = () => listeners.forEach((listener) => listener())
export function listenToMoves(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export interface Drawn {
  /** The part of the text to draw. As all that is drawn, from the top of the text. */
  from: number
  to: number
  /** Where the top of the text is on the screen */
  origin: number
}

/** Where the text ends, which tells most of the changes of height */
export function endOf(view: HTMLElement): number {
  const last = view.lastElementChild
  return last ? last.getBoundingClientRect().bottom - view.getBoundingClientRect().top + view.scrollTop : 0
}

export class ScrollLayer {
  /** Its children are placed from the top of the text */
  readonly content = document.createElement('div')
  private readonly clip = document.createElement('div')
  private view?: HTMLElement
  private motion?: Animation
  private drawn?: { from: number; to: number; height: number; end: number }

  constructor(className: string, clipClassName: string) {
    this.content.className = className
    this.clip.className = `vmd-scroll-layer ${clipClassName}`
    this.clip.setAttribute('aria-hidden', 'true')
    this.clip.append(this.content)
    document.body.append(this.clip)
  }

  /** Over the layers that were made since. */
  toFront() {
    document.body.append(this.clip)
  }

  hide() {
    this.clip.hidden = this.content.hidden = true
    this.drawn = undefined
  }

  /** Puts the layer over `view`, and tells what to draw in it. */
  begin(view: HTMLElement, width?: number): Drawn {
    const { left, top } = view.getBoundingClientRect()
    const { scrollTop, clientHeight: height } = view
    this.clip.hidden = this.content.hidden = false
    Object.assign(this.clip.style, {
      left: left + 'px', top: top + 'px', height: height + 'px', width: width === undefined ? '' : width + 'px',
    })
    if (view !== this.view) this.follow(view)
    this.move()
    const from = scrollTop - drawnAround * height
    const to = scrollTop + (1 + drawnAround) * height
    this.drawn = { from, to, height, end: endOf(view) }
    return { from, to, origin: top - scrollTop }
  }

  /** To call when something was scrolled. Returns whether to draw again. */
  scrolled(target: EventTarget): boolean {
    const { view, drawn } = this
    if (!view || !drawn) return false
    // A long table, a block of code... in the text
    if (target !== view) return view.contains(target as Node)
    this.move()
    const { scrollTop } = view
    const { from, to, height } = drawn
    const min = drawnMin * height
    if (scrollTop - from < min && from > 0) return true
    if (to - scrollTop - height < min && to < view.scrollHeight) return true
    // Something above changed of height, and nobody told it yet
    return Math.abs(endOf(view) - drawn.end) > 0.5
  }

  remove() {
    this.motion?.cancel()
    this.clip.remove()
  }

  private follow(view: HTMLElement) {
    this.view = view
    this.motion?.cancel()
    if (!canFollow) return
    // The range is in pixels: it does not depend on the height of the text
    this.motion = this.content.animate(
      { transform: ['translateY(0)', `translateY(${-farAway}px)`] },
      { timeline: new ScrollTimeline({ source: view }), rangeStart: '0px', rangeEnd: `${farAway}px`, fill: 'both' } as any
    )
  }

  private move() {
    if (!canFollow) this.content.style.transform = `translateY(${-this.view.scrollTop}px)`
  }
}
