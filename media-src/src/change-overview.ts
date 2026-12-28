/**
 * Small marks over the scrollbar, where the changes are in the whole text, as in the text editor.
 * In a diff, only the side on the right has them, for both: red for what was in the older version,
 * and green beside it for what is in the new one.
 * They let the mouse through: the scrollbar works as without them. What one drags in it is drawn
 * again over them, for both to be seen.
 */

export interface OverviewMark {
  /** From the top of the text */
  top: number
  bottom: number
  /** "current" is a frame around the change where the buttons went */
  kind: 'added' | 'modified' | 'deleted' | 'current'
}

/** For a change to be seen in a long text */
const minHeight = 8
/** Changes that are closer make a single mark: many small ones would be hard to see */
const minSpace = 2
/** Between a change and its frame */
const frameSpace = 2
/** The one of VS Code, for the scrollbars that take no room */
const usualWidth = 14
/** The same as in main.css */
const minThumb = 24

const canFollow = 'ScrollTimeline' in window

export class ChangeOverview {
  private readonly bar = document.createElement('div')
  /** What one drags in the scrollbar */
  private readonly thumb = document.createElement('div')
  private motion?: Animation
  private drawn?: { view: HTMLElement; sizes: string }

  constructor() {
    this.bar.className = 'vmd-overview'
    this.bar.setAttribute('aria-hidden', 'true')
    this.bar.hidden = true
    this.thumb.className = 'vmd-overview-thumb'
    document.body.append(this.bar)
    if (!canFollow) document.addEventListener('scroll', this.moveThumb, true)
  }

  hide() {
    this.bar.hidden = true
    this.drawn = undefined
    this.motion?.cancel()
    document.body.classList.remove('vmd-has-overview')
  }

  /** `list` is only called when needed: scrolling does not move the marks. */
  draw(view: HTMLElement, side: string, isChanged: boolean, list: () => OverviewMark[]) {
    const { top, right } = view.getBoundingClientRect()
    const { clientHeight, scrollHeight } = view
    const width = Math.max(view.offsetWidth - view.clientWidth, usualWidth)
    const sizes = [top, right, width, clientHeight, scrollHeight].join()
    if (!isChanged && this.drawn?.view === view && this.drawn.sizes === sizes) return
    this.drawn = { view, sizes }
    this.bar.hidden = false
    this.bar.dataset.side = side
    this.bar.style.setProperty('--vmd-background', getComputedStyle(view).backgroundColor)
    Object.assign(this.bar.style, {
      top: top + 'px', left: right - width + 'px', width: width + 'px', height: clientHeight + 'px',
    })
    document.body.classList.add('vmd-has-overview')
    const scale = clientHeight / scrollHeight
    const placeOf = ({ top, bottom }: OverviewMark) => {
      const height = Math.min(clientHeight, Math.max(minHeight, (bottom - top) * scale))
      const start = Math.max(0, Math.min((top + bottom) / 2 * scale - height / 2, clientHeight - height))
      return { start, end: start + height }
    }
    const all = list()
    // The last ones are over the others: what was deleted has almost no height
    const elements = (['modified', 'added', 'deleted', 'current'] as const).flatMap((kind) => {
      const places: { start: number; end: number }[] = []
      for (const place of all.filter((mark) => mark.kind === kind).map(placeOf).sort((a, b) => a.start - b.start)) {
        const last = places[places.length - 1]
        if (last && place.start - last.end < minSpace) last.end = Math.max(last.end, place.end)
        else places.push(place)
      }
      const around = kind === 'current' ? frameSpace : 0
      return places.map(({ start, end }) => {
        const element = document.createElement('div')
        element.className = `vmd-overview-${kind}`
        const from = Math.max(0, start - around)
        element.style.top = from + 'px'
        element.style.height = Math.min(clientHeight, end + around) - from + 'px'
        return element
      })
    })
    this.bar.replaceChildren(...elements, this.thumb)
    this.followView(view)
  }

  private followView(view: HTMLElement) {
    const { clientHeight, scrollHeight } = view
    this.motion?.cancel()
    this.thumb.hidden = scrollHeight <= clientHeight
    if (this.thumb.hidden) return
    const height = Math.min(clientHeight, Math.max(minThumb, clientHeight * clientHeight / scrollHeight))
    this.thumb.style.height = height + 'px'
    // The browser moves it with the text, see scroll-layer.ts
    if (canFollow) {
      this.motion = this.thumb.animate(
        { transform: ['translateY(0)', `translateY(${clientHeight - height}px)`] },
        { timeline: new ScrollTimeline({ source: view }), fill: 'both' } as any
      )
    } else this.moveThumb()
  }

  private readonly moveThumb = () => {
    const { view } = this.drawn || {}
    if (canFollow || !view || this.thumb.hidden) return
    const { clientHeight, scrollHeight, scrollTop } = view
    const part = scrollTop / (scrollHeight - clientHeight)
    this.thumb.style.transform = `translateY(${part * (clientHeight - this.thumb.offsetHeight)}px)`
  }

  remove() {
    this.hide()
    document.removeEventListener('scroll', this.moveThumb, true)
    this.bar.remove()
  }
}
