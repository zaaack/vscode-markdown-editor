/**
 * It takes seconds to load a long file. Its beginning is shown at once, and the rest is added
 * under it piece by piece: the page answers in between, for one to read and scroll the text, and
 * for both sides of a diff to stay together.
 *
 * Nothing can be edited before the end: a part of the text must never be saved in place of the
 * whole file.
 */

import { readStyle, renderNodes, toNodes } from './fix-markdown'
import { setLoading } from './file-markdown'

/** A shorter text is loaded at once */
const longText = 40000
/** What is shown first, at most: several screens, in a small part of the time */
const shownLines = 250
const shownLength = 25000
/** How much is converted, then added, before the page answers again: about 50 ms each time */
const partLength = 15000
const pieceElements = 2000
/** How long to wait for the other side of a diff to show its beginning, in ms */
const otherSideTime = 2000

/** The blocks that may have empty lines, and what ends each one */
const openings: [RegExp, (mark: string) => RegExp][] = [
  [/^ {0,3}(`{3,})[^`]*$/, (mark) => new RegExp(`^ {0,3}${mark}\`*\\s*$`)],
  [/^ {0,3}(~{3,})/, (mark) => new RegExp(`^ {0,3}${mark}~*\\s*$`)],
  [/^\s*\$\$(?!.*\$\$)/, () => /\$\$\s*$/],
  [/^ {0,3}<!--(?!.*-->)/, () => /-->/],
  [/^ {0,3}<(?:pre|script|style|textarea)\b(?!.*<\/(?:pre|script|style|textarea)>)/i, () => /<\/(?:pre|script|style|textarea)>/i],
  [/^ {0,3}<[?!](?!--)(?!.*>)/, () => />/],
]

/** The lines where a text can be cut: what is before does not change how the rest is read. */
function findCuts(lines: string[]): number[] {
  const cuts: number[] = []
  // The properties at the top of a file
  let end = lines[0].trimEnd() === '---' && lines.indexOf('---', 1) > 0 ? /^---\s*$/ : undefined
  let isInList = false
  let isInItem = false
  lines.forEach((line, i) => {
    // What is in the item of a list ends with it, and has the empty lines before
    const isUnclosed = end && isInItem && /^ ?\S/.test(line)
    if (isUnclosed) end = undefined
    if (end) {
      if (i && end.test(line)) end = undefined
      return
    }
    if (/^ {0,3}(?:[*+-]|\d+[.)])\s/.test(line)) isInList = true
    else if (/^\S/.test(line) && !lines[i - 1]?.trim()) isInList = false
    // Not in a list, whose items may be apart
    if (i && !isUnclosed && !lines[i - 1].trim() && /^[^\s\d*+>|-]/.test(line)) cuts.push(i)
    for (const [start, endOf] of openings) {
      const match = line.match(start)
      if (!match) continue
      end = endOf(match[1])
      isInItem = isInList && /^ {2}/.test(line)
      break
    }
  })
  return cuts
}

/** Links and footnotes, which may be defined anywhere in the text */
const definition = /^[ \t>*+\d.)-]*\[[^\]\n]+\]:/m
const linkDefinition = /^ {0,3}\[[^\]^\n][^\]\n]*\]:[ \t]*\S.*$/gm

/**
 * Cuts a long text in parts to convert one after the other. The first one is what is shown at
 * once.
 */
export function cutText(markdown: string): string[] | undefined {
  if (markdown.length < longText) return
  const lines = markdown.split('\n')
  const cuts = findCuts(lines)
  const parts: string[] = []
  let start = 0
  let length = 0
  let at = 0
  let last = 0
  const cut = (end: number) => {
    parts.push(lines.slice(start, end).join('\n'))
    start = end
    length = 0
  }
  for (const next of cuts) {
    const added = lines.slice(at, next).join('\n').length + 1
    const isFirst = !parts.length
    const isTooLong = length + added > (isFirst ? shownLength : partLength) || (isFirst && next > shownLines)
    if (isTooLong && last > start) cut(last)
    // Nothing short enough to show
    if (isFirst && !parts.length && isTooLong) return
    length += added
    at = next
    last = next
  }
  if (!parts.length) return
  cut(lines.length)
  return parts
}

interface Beginning {
  element: HTMLElement
  /** What is left to convert, if it can be converted apart */
  parts?: string[]
  /** Its blocks, and what they were before anything was drawn in them */
  nodes: Node[]
  sources: string[]
  unlock: () => void
}
let current: Beginning | undefined

export const isLoading = () => !!current

const sourceOf = (node: Node) => node instanceof Element ? node.outerHTML : node.textContent

/** To call before Vditor is created again. */
export function stopLoading() {
  current?.unlock()
  current = undefined
  document.body.removeAttribute('data-vmd-beginning')
}

const actions = ['mousedown', 'mouseup', 'click', 'dblclick', 'keydown', 'beforeinput', 'paste', 'cut', 'drop', 'dragstart']

/**
 * Nothing can be typed, nor changed with a click, but the text can be scrolled. Only stops the
 * events: with an attribute or a style, the browser would compute all the styles again at the end.
 */
function lock(element: HTMLElement): () => void {
  const toolbar: HTMLElement = window.vditor.vditor.toolbar.element
  const progress = document.createElement('div')
  progress.className = 'vmd-loading'
  toolbar.inert = true
  element.after(progress)
  document.body.setAttribute('data-vmd-beginning', '')
  const stop = (event: Event) => {
    if (!element.contains(event.target as Node)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  for (const action of actions) window.addEventListener(action, stop, true)
  return () => {
    for (const action of actions) window.removeEventListener(action, stop, true)
    toolbar.inert = false
    progress.remove()
    setLoading()
  }
}

/** Shows the beginning of `markdown` in the editor, if it is long. Returns whether it does. */
export function showBeginning(markdown: string): boolean {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const cut = currentMode === 'sv' ? undefined : cutText(markdown)
  if (!cut) return false
  const [text, ...rest] = cut
  const isWhole = definition.test(markdown)
  const links = markdown.slice(text.length).match(linkDefinition) || []
  readStyle(markdown)
  const nodes = toNodes(links.length ? `${text}\n\n${links.join('\n')}\n` : text)
  const sources = nodes.map(sourceOf)
  element.replaceChildren(...renderNodes(nodes))
  current = { element, parts: isWhole ? undefined : rest, nodes, sources, unlock: lock(element) }
  setLoading(markdown, text)
  return true
}

/** Lets the browser draw the screen and answer the user, then calls `run`. */
function afterFrame(run: () => void) {
  let isDone = false
  const once = () => {
    if (isDone) return
    isDone = true
    run()
  }
  requestAnimationFrame(() => setTimeout(once))
  // Nothing is drawn in a hidden tab
  setTimeout(once, 200)
}

/**
 * Adds the rest of `markdown` under the beginning. `onPiece` is called each time, `onEnd` once all
 * is there, with the time that the conversion took.
 */
export function loadRest(markdown: string, onPiece: () => void, onEnd: (time: number) => void) {
  const beginning = current
  const { element, nodes, sources } = beginning
  let time = 0
  const convert = (text: string) => {
    const start = performance.now()
    const converted = toNodes(text)
    time += performance.now() - start
    return converted
  }
  /** Converted, but not in the editor yet */
  let ready: Node[] = []
  const parts = beginning.parts || []
  if (!beginning.parts) {
    ready = convert(markdown)
    // What is the same is kept: it is on the screen
    let same = 0
    while (same < nodes.length && element.childNodes[same] === nodes[same] && ready[same] && sourceOf(ready[same]) === sources[same]) same++
    ready.splice(0, same)
    while (element.childNodes.length > same) element.lastChild.remove()
  }
  const addNext = () => {
    if (current !== beginning) return
    if (ready.length) {
      let count = 0
      let elements = 0
      while (count < ready.length && elements < pieceElements) {
        const node = ready[count++]
        elements += node instanceof Element ? 1 + node.getElementsByTagName('*').length : 1
      }
      element.append(...renderNodes(ready.splice(0, count)))
      onPiece()
    } else if (parts.length) ready = convert(parts.shift())
    if (ready.length || parts.length) {
      afterFrame(addNext)
      return
    }
    beginning.unlock()
    current = undefined
    onEnd(time)
  }
  addNext()
}

let load: (() => void) | undefined

/** To call when both sides of the diff show their beginning. */
export function endBeginning() {
  const start = load
  load = undefined
  start?.()
}

/**
 * Calls `start` once the beginning is on the screen. In a diff, loading one side may block the
 * other one: `tellOther` is called instead, and `start` waits for `endBeginning`.
 */
export function afterBeginning(start: () => void, tellOther?: () => void) {
  load = start
  const end = () => {
    if (load === start) endBeginning()
  }
  afterFrame(tellOther || end)
  if (tellOther) setTimeout(end, otherSideTime)
}
