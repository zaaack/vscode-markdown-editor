/**
 * Draws the Mermaid diagrams without blocking the page. Vditor asks for all of them at once, and
 * runs the whole script of Mermaid again for each one.
 * See https://github.com/Vanessa219/vditor/issues/1967
 *
 * Vditor only finds a stand-in for Mermaid. The diagrams are drawn one after the other, starting
 * with those on the screen, in a small page of their own: Mermaid adds each one to the page to
 * measure it, which has the browser place the whole text again. Those that are not on the screen
 * are then shown all together, for the text to only move once, at the same time in both sides of
 * a diff. A diagram that both sides have is only drawn in one of them.
 */

import { isDirect, listenToOther, tellOther } from './diff-spaces'
import { isLoading } from './load-text'
import { markUse, timeSinceUse } from './pace'
import { isPlaced, scrollerOf, setScrollTop } from './split-scroll'

/** Vditor does not load the script when there is an element with this id. */
const vditorScriptId = 'vditorMermaidScript'
/** Without a key or a scroll for this time, the diagrams that are not on the screen are drawn. */
const quietTime = 300
/** How long the other side has to draw a diagram that it has started */
const otherSideTime = 3000
/** How many are kept, for the text to be shown again: undo, change of mode... */
const keptDrawings = 300

interface Mermaid {
  initialize(config: object): void
  render(id: string, text: string): Promise<{ svg: string }>
}
interface Bench {
  mermaid: Mermaid
  page: Document
}
interface Drawing {
  /** The one that Mermaid was given: it is everywhere in the svg */
  id: string
  svg: string
  /** With an error, the svg tells it too */
  error?: string
}
/** What Vditor asked and did not get yet */
interface Diagram {
  /** Undefined if it is not in the page */
  element?: Element
  /** The text and the config, on which the drawing depends */
  key: string
  show: (drawing: Drawing) => void
}

const waiting: Diagram[] = []
/** Several diagrams may have the same text */
const asked = new WeakSet<Element>()
const drawings = new Map<string, Drawing>()
/** What the other side is drawing, and since when */
const drawnByOther = new Map<string, number>()
/** How many the other side did not have yet, and when it told so */
const other = { missing: 0, time: 0 }
let config: string
/** What the script was last given */
let usedConfig: string
let bench: Promise<Bench> | undefined
let isDrawing = false
let timer: number
let idle: number
/** Whether the view is still being put where it was when the file was closed */
let isPlacing = () => false
/** The other side of a diff is to show the same ones */
let shareShown = () => {}

const previews = ['.vditor-ir__preview', '.vditor-wysiwyg__preview', '.vditor-preview']
const diagrams = previews.map((preview) => `${preview} .language-mermaid`).join()

async function openBench(): Promise<Bench> {
  document.querySelector('.vmd-diagram-bench')?.remove()
  const frame = document.createElement('iframe')
  frame.className = 'vmd-diagram-bench'
  frame.tabIndex = -1
  frame.setAttribute('aria-hidden', 'true')
  document.body.append(frame)
  const page = frame.contentDocument
  page.open()
  page.write('<!doctype html><html><head></head><body></body></html>')
  page.close()
  // Mermaid measures the texts with what they inherit
  const { font, letterSpacing, wordSpacing } = getComputedStyle(document.body)
  Object.assign(page.body.style, { margin: '0', font, letterSpacing, wordSpacing })
  await new Promise((resolve, reject) => {
    const script = page.createElement('script')
    script.src = `${window.vditor.vditor.options.cdn}/dist/js/mermaid/mermaid.min.js`
    script.onload = resolve
    script.onerror = reject
    page.head.append(script)
  })
  return { mermaid: (frame.contentWindow as any).mermaid, page }
}

const standIn: Mermaid = {
  initialize: (wanted) => {
    config = JSON.stringify(wanted)
  },
  render: (id, text) => new Promise((resolve, reject) => {
    const element = [...document.querySelectorAll(diagrams)]
      .find((element) => !asked.has(element) && element.textContent === text)
    if (element) asked.add(element)
    const show = ({ id: drawnId, svg: drawn, error }: Drawing) => {
      const svg = drawn.replaceAll(drawnId, id)
      if (error === undefined) {
        resolve({ svg })
        return
      }
      // Vditor takes the drawing from the page, where Mermaid leaves it
      const holder = document.createElement('div')
      holder.innerHTML = svg
      document.body.append(holder)
      reject(new Error(error))
    }
    waiting.push({ element, key: JSON.stringify([config, text]), show })
    drawSoon()
  }),
}

async function draw(key: string): Promise<Drawing> {
  const [config, text] = JSON.parse(key)
  bench ||= openBench()
  const { mermaid, page } = await bench
  if (usedConfig !== config) mermaid.initialize(JSON.parse(config))
  usedConfig = config
  const id = `mermaid${Date.now()}n${drawings.size}`
  try {
    return { id, svg: (await mermaid.render(id, text)).svg }
  } catch (error) {
    const element = page.getElementById(id)
    if (!element) throw error
    element.parentElement.remove()
    return { id, svg: element.outerHTML, error: error.message }
  }
}

function keep(key: string, drawing: Drawing) {
  drawings.set(key, drawing)
  drawnByOther.delete(key)
  if (drawings.size > keptDrawings) drawings.delete(drawings.keys().next().value)
}

/**
 * Before the text moves, to call `end` after: what is on the screen stays there. Returns
 * undefined if there is nothing to do.
 */
function keepPlace(): (() => void) | undefined {
  const { currentMode } = window.vditor.vditor
  const scroller = scrollerOf(currentMode)
  if (currentMode === 'sv' || !scroller.scrollTop || isPlacing()) return
  const { top } = scroller.getBoundingClientRect()
  const block = [...scroller.children].find((block) => block.getBoundingClientRect().top >= top)
  if (!block) return
  const before = block.getBoundingClientRect().top
  return () => {
    const moved = block.getBoundingClientRect().top - before
    if (moved) setScrollTop(scroller, scroller.scrollTop + moved)
  }
}

/** Shows those that are drawn. */
export function showDiagrams() {
  const ready = waiting.filter(({ key }) => drawings.has(key))
  if (!ready.length) return
  const elements = new Set(ready.flatMap(({ element }) => element?.isConnected ? [element] : []))
  const end = keepPlace()
  if (end && elements.size) {
    // Vditor puts them in the page right after, before the screen is drawn
    const observer = new MutationObserver((records) => {
      for (const { target } of records) elements.delete(target as Element)
      if (elements.size) return
      observer.disconnect()
      end()
    })
    for (const element of elements) observer.observe(element, { childList: true })
  }
  for (const diagram of ready) {
    waiting.splice(waiting.indexOf(diagram), 1)
    diagram.show(drawings.get(diagram.key))
  }
}

/** Draws at once those of `root` that were already drawn: Vditor then leaves them as they are. */
export function redrawDiagrams(root: Element) {
  for (const element of root.querySelectorAll(diagrams)) {
    const { parentElement: preview, textContent } = element
    const drawing = drawings.get(JSON.stringify([config, textContent]))
    if (preview.getAttribute('data-render') !== '2' || !drawing || drawing.error !== undefined) continue
    element.innerHTML = drawing.svg.replaceAll(drawing.id, `${drawing.id}u${++redrawn}`)
    element.setAttribute('data-processed', 'true')
    preview.setAttribute('data-render', '1')
  }
}
let redrawn = 0

/** More than the height of any text */
const below = 1e9
/** How far a diagram is from the screen, first those above it: they move what is on the screen. */
function distanceOf({ element }: Diagram): number {
  if (!element) return 0
  if (!element.getClientRects().length) return Infinity
  const { top, bottom } = element.getBoundingClientRect()
  if (bottom <= 0) return -bottom
  return top < window.innerHeight ? 0 : below + top
}

const isMissing = ({ key }: Diagram) => !drawings.has(key)
const isOtherBusy = () => other.missing > 0 && performance.now() - other.time < otherSideTime
const isWithOther = (key: string) => performance.now() - drawnByOther.get(key) < otherSideTime

/** Both sides wait for each other to show the diagrams at the same time. */
function tellMissing() {
  if (isDirect()) tellOther({ command: 'missing', missing: waiting.filter(isMissing).length })
}

function drawNext() {
  if (isDrawing) return
  // Those whose text has changed since are asked again
  for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].element?.isConnected === false) waiting.splice(i, 1)
  if (!waiting.length) return
  const distances = new Map(waiting.map((diagram) => [diagram, distanceOf(diagram)]))
  const isSeen = (diagram: Diagram) => distances.get(diagram) === 0
  const isAbove = (diagram: Diagram) => distances.get(diagram) < below
  // The view is put back at its place once all those above it are there
  const isNeeded = isPlacing() ? !waiting.some((diagram) => isMissing(diagram) && isAbove(diagram)) : waiting.some((diagram) => !isMissing(diagram) && isSeen(diagram))
  if (isNeeded || !(waiting.some(isMissing) || isOtherBusy())) {
    shareShown()
    showDiagrams()
    if (!waiting.length) return
  }
  const missing = waiting.filter((diagram) => isMissing(diagram) && !isWithOther(diagram.key))
    .sort((a, b) => distances.get(a) - distances.get(b))
  // The older version of a diff starts with the last one, for both sides to meet in the middle
  const isBackwards = isDirect() && !isPlacing() && document.body.classList.contains('vmd-read-only')
  const next = isBackwards && missing.length && !isSeen(missing[0]) ? missing.pop() : missing[0]
  if (!next) {
    // The other side draws those that are left, or some that this one does not have
    timer = window.setTimeout(drawSoon, quietTime)
    return
  }
  const isUrgent = isSeen(next) || (isAbove(next) && isPlacing())
  const rest = quietTime - timeSinceUse()
  if (!isUrgent && (rest > 0 || isLoading())) {
    timer = window.setTimeout(drawSoon, Math.max(rest, 50))
    return
  }
  isDrawing = true
  const { key } = next
  if (isDirect()) tellOther({ command: 'drawing', key })
  const end = () => {
    isDrawing = false
    drawSoon()
  }
  draw(key).then((drawing) => {
    keep(key, drawing)
    if (isDirect()) tellOther({ command: 'drawn', key, drawing })
    tellMissing()
    end()
  }, () => {
    // Without the network, as with Vditor: the sources stay on the screen
    bench = undefined
    waiting.length = 0
    end()
  })
}

/** Whether what is on the screen will still move. */
export const isDrawingAbove = () => waiting.some((diagram) => distanceOf(diagram) < below)

let soon = 0
/** Lets the browser answer the user before each one. The distances are measured ten times a second at most. */
function drawSoon() {
  if (!waiting.length) return
  soon ||= window.setTimeout(() => {
    soon = 0
    clearTimeout(timer)
    cancelIdleCallback(idle)
    if (!waiting.length) return
    if (waiting.some((diagram) => distanceOf(diagram) === 0) || isPlacing()) timer = window.setTimeout(drawNext)
    else idle = requestIdleCallback(drawNext, { timeout: 2000 })
  }, 100)
}

/**
 * `isPlacingView` tells whether the scroll position is still being restored. `share` is called
 * before diagrams are shown.
 */
export function queueDiagrams(isPlacingView: () => boolean, share: () => void) {
  isPlacing = isPlacingView
  shareShown = share
  if (document.getElementById(vditorScriptId)) return
  const script = document.createElement('script')
  script.id = vditorScriptId
  script.type = 'text/plain'
  document.head.append(script)
  ;(window as any).mermaid = standIn
  listenToOther(['drawing'], ({ key }) => drawnByOther.set(key, performance.now()))
  listenToOther(['missing'], ({ missing }) => Object.assign(other, { missing, time: performance.now() }))
  listenToOther(['drawn'], ({ key, drawing }) => {
    keep(key, drawing)
    tellMissing()
    drawSoon()
  })
  for (const name of ['wheel', 'keydown', 'pointerdown']) {
    document.addEventListener(name, markUse, { capture: true, passive: true })
  }
  document.addEventListener('scroll', ({ target }) => {
    if (!isPlaced(target as HTMLElement)) markUse()
    // Another one may be on the screen now
    if (waiting.length) drawSoon()
  }, true)
}
