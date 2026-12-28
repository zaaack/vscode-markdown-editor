/**
 * Adds empty spaces between the blocks, to keep the two sides of a diff at the same height. They
 * are the end of animations without duration: these change the style of a block, but not its
 * attributes, so nothing is added to the content, which Vditor reads back.
 */

import { follow, track, Tracked } from './find-again'
import { BlockMatch } from './match-blocks'
import { markUse } from './pace'
import { tellMoved } from './scroll-layer'
import { isPlaced, markPlaced, setScrollTop, stopShowing } from './split-scroll'

/** See src/diff-align.ts */
interface Spaces {
  before: [line: number, height: number][]
  end: number
}
interface Space extends Tracked {
  height: number
  /** Margin or padding of the element without the space, and what the margins around it hide */
  base: number
  animations: Animation[]
  /** The block above when it was drawn */
  above?: Above
}
/** What the margins around a space depend on */
interface Above {
  element: Element | null
  margin: number
}

let wanted: Spaces | undefined
let root: HTMLElement | undefined
let shown: Space[] = []
let endAnimation: Animation | undefined
let shownEnd = 0
/** The blocks that can be moved, with their line */
let targets = new Map<number, HTMLElement>()

const px = (value: string) => parseFloat(value) || 0
const isRow = (element: HTMLElement) => element.tagName === 'TR'

/** The block of the footnotes, for the start of the first one: its line above them moves too. */
function footnotesOf(element: HTMLElement): HTMLElement | undefined {
  const block = element.closest<HTMLElement>('[data-type="footnotes-block"]')
  const first = block?.querySelector('[data-type="footnotes-li"], [data-type="footnotes-def"]')
  return first && (element === first || element === first.firstElementChild) ? block : undefined
}

/** The element to move to put a space before a block, unless it is inside something else. */
function targetOf(element: HTMLElement): HTMLElement | undefined {
  let block = element
  while (block.parentElement !== root) block = block.parentElement
  if (block === element) return element
  if (footnotesOf(element) === block) return block
  if (element.closest('details, [data-type="html-block"]')) return undefined
  if (isRow(element)) {
    const table = element.closest('table')
    return table.rows[0] === element ? table : element
  }
  if (/^(H\d|P|LI)$/.test(element.tagName)) return element
  return /^(UL|OL|BLOCKQUOTE)$/.test(block.tagName) ? undefined : block
}

const setStyle = (element: Element, name: 'marginTop' | 'paddingTop' | 'height', size: number, pseudoElement?: string) =>
  element.animate({ [name]: [`${size}px`, `${size}px`] }, { duration: 0, fill: 'forwards', pseudoElement })

function drawSpace(space: Space) {
  const { element, height, base } = space
  for (const animation of space.animations) animation.cancel()
  space.animations = isRow(element)
    ? [...element.children].map((cell) => setStyle(cell, 'paddingTop', base + height))
    : [setStyle(element, 'marginTop', base + height)]
}

function drawSpaces() {
  shown.forEach(drawSpace)
  drawEnd()
}

function drawEnd() {
  endAnimation?.cancel()
  shownEnd = wanted?.end || 0
  // In the empty block that Vditor has there. Not a padding: when it is higher than the window, it
  // makes the editor higher too, and the page gets a scrollbar. The text is then narrower, so all
  // the heights change.
  endAnimation = shownEnd ? setStyle(root, 'height', shownEnd, '::after') : undefined
}

function hideSpaces() {
  for (const { animations } of shown) for (const animation of animations) animation.cancel()
  endAnimation?.cancel()
}

const originOf = () => root.getBoundingClientRect().top - root.scrollTop
/** The space of a row is inside it. */
const startOf = ({ element, height }: Space, origin: number) =>
  element.getBoundingClientRect().top - origin + (isRow(element) ? height : 0)

/** What must not move on the screen: the caret if it is there, or else the first block. */
function findSeen(): () => number {
  const { top, bottom } = root.getBoundingClientRect()
  const selection = getSelection()
  if (selection.rangeCount && root.contains(selection.focusNode) && document.activeElement === root) {
    const range = document.createRange()
    range.setStart(selection.focusNode, selection.focusOffset)
    const { focusNode } = selection
    const element = focusNode instanceof Element ? focusNode : focusNode.parentElement
    // The browser gives no place to a caret in an empty line
    const heightOfCaret = () => (range.getClientRects()[0] || element.getBoundingClientRect()).top
    const y = heightOfCaret()
    if (y >= top && y <= bottom) return heightOfCaret
  }
  const block = [...targets.values()].find((element) => element.isConnected && element.getBoundingClientRect().top >= top)
  return () => block?.getBoundingClientRect().top ?? 0
}

function baseOf(element: HTMLElement): number {
  if (isRow(element)) return px(getComputedStyle((element as HTMLTableRowElement).cells[0]).paddingTop)
  const before = element.previousElementSibling
  return Math.max(px(getComputedStyle(element).marginTop), before ? px(getComputedStyle(before).marginBottom) : 0)
}

/** The block that is seen above `element`: another one when a section is folded. */
function aboveOf(element: HTMLElement): Above {
  let above = element.previousElementSibling
  while (above && !above.getClientRects().length) above = above.previousElementSibling
  return { element: above, margin: above ? px(getComputedStyle(above).marginBottom) : 0 }
}
function isSameAbove({ element, above }: Space): boolean {
  const now = aboveOf(element)
  // Vditor makes a new block when one types in it
  const isSame = now.element === above?.element || (above?.element && !above.element.isConnected)
  return isSame && now.margin === above.margin
}

/** Draws the spaces, once they are hidden. The margins around them change when a section is folded beside. */
function fitSpaces() {
  const spaces = shown.filter(({ element }) => element.getClientRects().length)
  for (const space of spaces) Object.assign(space, { base: baseOf(space.element), above: aboveOf(space.element) })
  const origin = originOf()
  const natural = spaces.map(({ element }) => element.getBoundingClientRect().top - origin)
  drawSpaces()
  // The margins of nested blocks are merged in ways that are easier to measure than to foresee
  for (let pass = 0; pass < 2; pass++) {
    const origin = originOf()
    let sum = 0
    let last = 0
    let isExact = true
    const starts = spaces.map((space) => startOf(space, origin))
    spaces.forEach((space, i) => {
      sum += space.height
      const missing = natural[i] + sum - starts[i]
      if (Math.abs(missing - last) > 0.5) {
        space.base += missing - last
        isExact = false
      }
      last = missing
    })
    if (isExact) break
    drawSpaces()
  }
}

/** Where each block would be without the spaces, when they were last measured */
let natural = new Map<HTMLElement, number>()

/** Measures `natural`, without the spaces of `known`. Returns how high they are in all. */
function measureNatural(known: Map<HTMLElement, number>): number {
  const origin = originOf()
  let sum = 0
  natural = new Map([...targets.values()].map((element) => {
    const space = known.get(element) || 0
    sum += space
    return [element, element.getBoundingClientRect().top - origin + (space && isRow(element) ? space : 0) - sum]
  }))
  return sum
}

/** The blocks with a space, in their order, or undefined if what is around some has changed */
function knownSpaces(): Map<HTMLElement, number> | undefined {
  const inText = new Set(targets.values())
  const known = new Map<HTMLElement, number>()
  for (const space of shown) {
    const { element, height } = space
    if (!element.isConnected || !inText.has(element) || !element.getClientRects().length) return
    if (!isSameAbove(space)) return
    known.set(element, height)
  }
  return known
}

/**
 * What is measured is not exact: for a pixel, both sides would move for ever. In all, and not for
 * each space: in a long text, the bottom would be further and further from the other side.
 */
const tolerance = 1.5

/** Only changes the spaces that are not the same any more. Returns whether it could. */
function updateSpaces(): boolean {
  const known = knownSpaces()
  if (!known || !natural.size || !wanted) return false
  // A diagram may have been drawn since: with the older heights, the spaces would be wrong for ever
  measureNatural(known)
  const next = new Map<HTMLElement, number>()
  for (const [line, height] of wanted.before) {
    const element = targets.get(line)
    if (!element?.isConnected || !natural.has(element)) return false
    next.set(element, height)
  }
  const old = new Map(shown.map((space) => [space.element, space]))
  const changed: Space[] = []
  shown = []
  // How far the blocks are from where they should be, so far
  let error = 0
  for (const element of targets.values()) {
    const space = old.get(element)
    const height = next.get(element)
    if (space && height !== undefined && Math.abs(error + space.height - height) < tolerance) {
      error += space.height - height
      shown.push(space)
      continue
    }
    for (const animation of space?.animations || []) animation.cancel()
    if (height === undefined) continue
    const drawn = Math.max(0, height - error)
    error += drawn - height
    changed.push({ ...track([element], root)[0], height: drawn, base: 0, animations: [] })
    shown.push(changed.at(-1))
  }
  for (const space of changed) Object.assign(space, { base: baseOf(space.element), above: aboveOf(space.element) })
  changed.forEach(drawSpace)
  if (Math.abs(wanted.end - shownEnd) >= tolerance) drawEnd()
  if (!changed.length) return true
  const isChanged = new Set(changed)
  for (let pass = 0; pass < 2; pass++) {
    const origin = originOf()
    let sum = 0
    let last = 0
    // All is measured before anything is changed
    const starts = shown.map((space) => startOf(space, origin))
    const wrong = shown.filter((space, i) => {
      sum += space.height
      const missing = natural.get(space.element) + sum - starts[i]
      const own = missing - last
      if (!isChanged.has(space) || Math.abs(own) <= 0.5) return false
      last = missing
      space.base += own
      return true
    })
    if (!wrong.length) break
    wrong.forEach(drawSpace)
  }
  return true
}

function applySpaces() {
  const heightOfSeen = findSeen()
  const seenAt = heightOfSeen()

  if (updateSpaces()) {
    setScrollTop(root, root.scrollTop + heightOfSeen() - seenAt)
    tellMoved()
    return
  }
  hideSpaces()
  shown = (wanted?.before || []).flatMap(([line, height]) => {
    const element = targets.get(line)
    return element?.isConnected ? [{ ...track([element], root)[0], height, base: 0, animations: [] }] : []
  })
  fitSpaces()
  setScrollTop(root, root.scrollTop + heightOfSeen() - seenAt)
  tellMoved()
}

/** `spaces` is undefined when the two sides cannot be aligned. */
export function setSpaces(spaces?: Spaces, channelName?: string) {
  wanted = spaces
  link(spaces && channelName)
  if (!root) return
  // It would move the view again, as the height changes
  if (spaces) stopShowing()
  applySpaces()
}

/**
 * Tells VS Code where the `blocks` of `view` are, without the spaces. `view` is undefined when
 * the source is shown: its lines have nothing to do with the blocks of the other side.
 * `lineCount` is the one of the whole text, or undefined while it is loading.
 */
export function sendLayout(view: HTMLElement | undefined, blocks: BlockMatch[], lineCount?: number) {
  const isWhole = lineCount !== undefined
  if (view !== root) {
    hideSpaces()
    shown = []
  }
  root = view
  targets = new Map()
  if (!root) {
    vscode.postMessage({ command: 'diff-layout', step })
    return
  }
  const used = new Set<HTMLElement>()
  /** What is measured, where it is not the element to move: this footnote may not be the first in the other side */
  const measured = new Map<HTMLElement, HTMLElement>()
  for (const { element, line } of blocks) {
    const target = element.getClientRects().length ? targetOf(element) : undefined
    if (!target || used.has(target) || targets.has(line)) continue
    used.add(target)
    targets.set(line, target)
    if (footnotesOf(element) === target) measured.set(target, element)
  }
  const known = knownSpaces()
  let tops: [number, number][]
  let end: number | undefined
  natural = new Map()
  if (known) {
    // The spaces stay: they are only taken off what is measured
    const origin = originOf()
    const sum = measureNatural(known)
    tops = [...targets].map(([line, element]) => {
      const other = measured.get(element)
      const inside = other ? other.getBoundingClientRect().top - element.getBoundingClientRect().top : 0
      return [line, natural.get(element) + inside]
    })
    const last = root.lastElementChild
    end = !isWhole ? undefined : last ? last.getBoundingClientRect().bottom - origin - sum : 0
  } else {
    const { scrollTop } = root
    hideSpaces()
    const origin = originOf()
    tops = [...targets].map(([line, element]) => [line, (measured.get(element) || element).getBoundingClientRect().top - origin])
    const last = root.lastElementChild
    end = !isWhole ? undefined : last ? last.getBoundingClientRect().bottom - origin : 0
    fitSpaces()
    // Without the spaces, the text may have been too short for it
    if (root.scrollTop !== scrollTop) root.scrollTop = scrollTop
  }
  // Those that are not where they should be any more are asked again, even if they are the same
  const placed = new Set(shown.map(({ element }) => element))
  const isLost = wanted?.before.some(([line]) => targets.has(line) && !placed.has(targets.get(line)))
  vscode.postMessage({ command: 'diff-layout', layout: { tops, end }, isLost, step, lineCount })
}

/** To call before the screen is drawn, when blocks changed. */
export function followBlocks() {
  if (root) follow(shown, root).forEach(drawSpace)
}

/** Where the spaces are on the screen. */
export function spacePlaces(): { top: number; bottom: number }[] {
  if (!root || !wanted) return []
  const places = shown.filter(({ element }) => element.isConnected).map(({ element, height }) => {
    const { top } = element.getBoundingClientRect()
    return isRow(element) ? { top, bottom: top + height } : { top: top - height, bottom: top }
  })
  const last = root.lastElementChild?.getBoundingClientRect().bottom
  if (wanted.end >= 1 && last !== undefined) places.push({ top: last, bottom: last + wanted.end })
  return places
}

/** Height of the space that is inside `element`. */
export const spaceInside = (element: HTMLElement) =>
  (isRow(element) && shown.find((space) => space.element === element)?.height) || 0

/** Whether the other side has the same heights as `element`. */
export const isAligned = (element: HTMLElement) => !!wanted && element === root

/** Where the user put the two sides, until the text views are told */
let awaitedTop: number | undefined

/** Whether the text views must follow. Only once for each move. */
export function takeAwaited(element: HTMLElement): boolean {
  const isAwaited = Math.abs(element.scrollTop - awaitedTop) < 2
  awaitedTop = undefined
  return isAwaited
}

/** Where the other side is, further than the text that is loaded in this one */
let missedTop: number | undefined

/** To call when a part of a long text was added. */
export function catchUp() {
  if (missedTop !== undefined) placeAt(missedTop)
}
function placeAt(top: number) {
  setScrollTop(root, top)
  missedTop = top - root.scrollTop > 1 ? top : undefined
}

/** Whether the other side must take the same scroll position as `element`, moved by the user. */
export function leadsOther(element: HTMLElement): boolean {
  if (!isAligned(element) || isPlaced(element)) return false
  missedTop = undefined
  markPlaced(element)
  awaitedTop = element.scrollTop
  return true
}

/** Directly to the other webview: through the extension, which may run on another computer, it lags. */
let channel: BroadcastChannel | undefined
/** Whether the other side answered: what comes through the extension is then late */
let isLinked = false

function link(name?: string) {
  if (channel?.name === name) return
  channel?.close()
  isLinked = false
  channel = name ? new BroadcastChannel(name) : undefined
  if (!channel) return
  channel.onmessage = ({ data }) => {
    // It may have been the first one: it did not get what was sent before
    if (!isLinked) channel.postMessage({})
    isLinked = true
    if (data.top !== undefined) followOther(data.top)
    if (data.message) listeners.get(data.message.command)?.(data.message)
  }
  channel.postMessage({})
}

export const isDirect = () => isLinked

const listeners = new Map<string, (message: any) => void>()
/** `listener` gets these messages that `tellOther` sends from the other side, when they are linked. */
export function listenToOther(commands: string[], listener: (message: any) => void) {
  for (const command of commands) listeners.set(command, listener)
}
export function tellOther(message: object) {
  if (isLinked) channel.postMessage({ message })
  else vscode.postMessage(message)
}

/**
 * The number of the last block opened or section folded, in any side. With it, VS Code knows
 * when both sides have done it: until then, the heights of one are not to be compared.
 */
let step = 0
export const nextStep = () => ++step
export const followStep = (other: number) => {
  step = Math.max(step, other)
}

export function scrollOther(top: number) {
  channel?.postMessage({ top })
}

/** Takes the scroll position of the other side. `isRealigned`: the user did not move it. */
export function followOther(top: number, isRealigned?: boolean) {
  if (!root || !wanted || !Number.isFinite(top)) return
  stopShowing()
  placeAt(top)
  if (isRealigned) return
  awaitedTop = root.scrollTop
  markUse()
}
