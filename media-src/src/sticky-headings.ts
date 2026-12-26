/**
 * Keeps the headings that hold the first visible text at the top of the "ir" and "wysiwyg" modes,
 * as the sticky scroll of VS Code does (see src/sticky-scroll.ts for the text views). They are
 * shown over the editor, outside of what Vditor turns into markdown.
 */

import { endOf, listenToMoves } from './scroll-layer'

/** Height of each heading kept at the top, see main.css */
const rowHeight = 22
/** The browser rounds the scroll positions */
const tolerance = 2
/** Room for the line above, where the caret goes with the up key */
const lineAbove = 40
/** Part of the view that the headings may take */
const maxPart = 1 / 3

/** Its place is from the top of the text, not of the view. */
interface Heading {
  element: HTMLElement
  level: number
  top: number
  bottom: number
}

interface Row {
  heading: Heading
  /** From the top of the view: less than 0 when the next heading pushes it */
  y: number
}

/** Highest number of headings, 0 when this is turned off */
let maxCount = 0

/** Also when it is read-only: "false" is then the value of the attribute. */
const isEditor = (scroller: HTMLElement) => maxCount > 0 && scroller.hasAttribute('contenteditable')

const maxRows = (scroller: HTMLElement) =>
  Math.min(maxCount, Math.floor((scroller.clientHeight * maxPart) / rowHeight))

const originOf = (scroller: HTMLElement) => scroller.getBoundingClientRect().top - scroller.scrollTop

function findHeadings(scroller: HTMLElement): Heading[] {
  const origin = originOf(scroller)
  const headings: Heading[] = []
  for (const element of scroller.children as HTMLCollectionOf<HTMLElement>) {
    const [, level] = /^H([1-6])$/.exec(element.tagName) || []
    if (!level) continue
    const { top, bottom, height } = element.getBoundingClientRect()
    // Not in a closed section
    if (height) headings.push({ element, level: Number(level), top: top - origin, bottom: bottom - origin })
  }
  return headings
}

/** Where the row of a heading takes its place. Not at its very top, even when it is a small one. */
const rowStart = ({ top, bottom }: Heading) => Math.max(top + 2 * tolerance + 1, bottom - rowHeight)

/** The headings that hold the text at `y`: `startOf` tells where each one starts to do it. */
function holdersOf(headings: Heading[], y: number, startOf = ({ bottom }: Heading) => bottom): Heading[] {
  let holders: Heading[] = []
  for (const heading of headings) {
    if (heading.top > y + tolerance) break
    holders = holders.filter(({ level }) => level < heading.level)
    if (startOf(heading) <= y + tolerance) holders.push(heading)
  }
  return holders
}

/** The headings to keep at the top. A row takes the place of its heading, once this one is there. */
function findRows(scroller: HTMLElement, headings: Heading[]): Row[] {
  const rows: Row[] = []
  const { scrollTop } = scroller
  const max = maxRows(scroller)
  while (rows.length < max) {
    const place = rows.length * rowHeight
    const holders = holdersOf(headings, scrollTop + place, rowStart)
    const heading = holders[rows.length]
    if (!heading || (rows.length && holders[rows.length - 1] !== rows[rows.length - 1].heading)) break
    const next = headings.find(({ top, level }) => top > heading.top && level <= heading.level)
    rows.push({ heading, y: Math.min(place, (next ? next.top : Infinity) - scrollTop - rowHeight) })
  }
  return rows
}

const heightOf = (rows: Row[]) => Math.max(0, ...rows.map(({ y }) => y + rowHeight))

/** Height of the headings that are above the text at `y`, once it is the first visible one. */
const heightAbove = (scroller: HTMLElement, headings: Heading[], y: number) =>
  Math.min(maxRows(scroller), holdersOf(headings, y).length) * rowHeight

/** Height of the text that the headings hide now, at the top of `scroller`. */
export const hiddenHeight = (scroller: HTMLElement) =>
  isEditor(scroller) ? heightOf(findRows(scroller, findHeadings(scroller))) : 0

/** Scroll position that shows the text at `y` right under the headings. */
export const scrollTopFor = (scroller: HTMLElement, y: number) =>
  isEditor(scroller) ? Math.max(0, y - heightAbove(scroller, findHeadings(scroller), y)) : y

/** To call before `scrollIntoView`, which would put `target` behind the headings. */
export function leaveRoomAbove(target: Element) {
  const scroller = target.closest<HTMLElement>('.vditor-reset[contenteditable]')
  if (!scroller || !isEditor(scroller)) return
  const y = target.getBoundingClientRect().top - originOf(scroller)
  scroller.style.scrollPaddingTop = heightAbove(scroller, findHeadings(scroller), y) + 'px'
}

function scrollToHeading(heading: HTMLElement) {
  const scroller = heading.parentElement
  scroller.scrollTop = scrollTopFor(scroller, heading.getBoundingClientRect().top - originOf(scroller))
}

/** The heading whose text each row has */
const labelled = new WeakMap<Element, Heading>()

/** The text of a heading, without the markdown that the "ir" mode has in it. */
function labelOf(heading: HTMLElement): string {
  const copy = heading.cloneNode(true) as HTMLElement
  const hidden = '.vditor-ir__marker, .katex-mathml, [data-type="math-inline"] > code, [data-type="html-inline"] > code'
  for (const element of copy.querySelectorAll(hidden)) element.remove()
  return copy.textContent.replace(/\u200b/g, '').trim()
}

let stop: () => void

function start(): () => void {
  const { ir, wysiwyg, element: container } = window.vditor.vditor
  const editors: HTMLElement[] = [ir.element, wysiwyg.element]
  const list = document.createElement('div')
  list.className = 'vmd-sticky-headings'
  list.setAttribute('aria-hidden', 'true')
  list.hidden = true
  container.append(list)

  let shown: HTMLElement
  let rows: Row[] = []
  let frame = 0
  let headings: Heading[] = []
  let end = 0
  /** Whether the headings may not be where they were: scrolling does not move them in the text */
  let isMoved = true

  let paddingTimer = 0
  let setPadding: (() => void) | undefined
  for (const name of ['keydown', 'beforeinput', 'click']) document.addEventListener(name, () => setPadding?.(), true)

  const draw = () => {
    frame = 0
    const view = editors.find((element) => element.getClientRects().length)
    isMoved ||= view !== shown || !view || Math.abs(endOf(view) - end) > 0.5
    shown = view
    if (isMoved) {
      headings = shown ? findHeadings(shown) : []
      end = shown ? endOf(shown) : 0
    }
    const isPlaced = !isMoved && !list.hidden
    isMoved = false
    rows = shown ? findRows(shown, headings) : []
    list.hidden = !rows.length
    if (!shown) return

    const height = heightOf(rows)
    // The caret and the search results are not brought behind the headings
    const above = heightAbove(shown, headings, shown.scrollTop + height - lineAbove)
    const padding = Math.max(height, above) + 'px'
    if (shown.style.scrollPaddingTop !== padding) {
      clearTimeout(paddingTimer)
      const view = shown
      setPadding = () => {
        clearTimeout(paddingTimer)
        setPadding = undefined
        view.style.scrollPaddingTop = padding
      }
      paddingTimer = window.setTimeout(() => setPadding?.(), 200)
    }
    if (!rows.length) return

    list.style.height = height + 'px'
    if (!isPlaced) {
      const { left, top } = shown.getBoundingClientRect()
      Object.assign(list.style, {
        left: left + 'px', top: top + 'px', width: shown.clientWidth + 'px',
        paddingLeft: getComputedStyle(shown).paddingLeft,
      })
    }
    // The same elements are kept, for the clicks
    while (list.children.length > rows.length) list.lastChild.remove()
    rows.forEach(({ heading, y }, i) => {
      const row = (list.children[i] || list.appendChild(document.createElement('div'))) as HTMLElement
      if (!isPlaced || labelled.get(row) !== heading) {
        const label = labelOf(heading.element)
        if (row.textContent !== label) row.textContent = label
        labelled.set(row, heading)
      }
      row.style.top = y + 'px'
      // The next heading pushes a row behind the ones before
      row.style.zIndex = String(rows.length - i)
    })
  }
  const drawLater = () => {
    frame ||= requestAnimationFrame(draw)
  }
  const measureLater = () => {
    isMoved = true
    drawLater()
  }

  // The caret stays where it is
  list.addEventListener('mousedown', (event) => event.preventDefault())
  list.addEventListener('click', ({ target }) => {
    const row = rows[[...list.children].indexOf(target as Element)]
    if (row?.heading.element.isConnected) scrollToHeading(row.heading.element)
  })
  list.addEventListener('wheel', ({ deltaY, deltaMode }) => {
    const unit = [1, rowHeight, shown.clientHeight][deltaMode]
    shown.scrollTop += deltaY * unit
  }, { passive: true })

  // Vditor puts the heading that is clicked in the outline at the very top
  const followOutline = (event: Event) => {
    const target = event.target as Element
    const item = target.closest?.('[data-target-id]')
    if (!item || target.closest('.vditor-outline__action')) return
    requestAnimationFrame(() => {
      const heading = document.getElementById(item.getAttribute('data-target-id'))
      if (heading && heading.parentElement === shown) scrollToHeading(heading)
    })
  }

  // A block changes of height when an image is loaded, a section is opened...
  const sizes = new ResizeObserver(measureLater)
  const observeSizes = () => {
    sizes.disconnect()
    for (const editor of editors) {
      sizes.observe(editor)
      for (const block of editor.children) sizes.observe(block)
    }
  }
  const mutations = new MutationObserver((changes) => {
    if (changes.some(({ target }) => editors.includes(target as HTMLElement))) observeSizes()
    measureLater()
  })
  for (const editor of editors) mutations.observe(editor, { childList: true, subtree: true, characterData: true })
  observeSizes()
  document.addEventListener('scroll', drawLater, true)
  document.addEventListener('click', followOutline, true)
  window.addEventListener('resize', measureLater)
  const stopListening = listenToMoves(measureLater)
  drawLater()

  return () => {
    cancelAnimationFrame(frame)
    sizes.disconnect()
    mutations.disconnect()
    document.removeEventListener('scroll', drawLater, true)
    document.removeEventListener('click', followOutline, true)
    window.removeEventListener('resize', measureLater)
    stopListening()
    list.remove()
  }
}

/** For a new editor. `max` is the highest number of headings, 0 for none. */
export function initStickyHeadings(max: number) {
  stop?.()
  maxCount = max
  stop = max > 0 ? start() : undefined
}
