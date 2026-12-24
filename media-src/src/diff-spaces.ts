/**
 * Adds empty spaces between the blocks, to keep the two sides of a diff at the same height. They
 * are only made of css rules, which find the blocks by their place: nothing is added to the
 * content, which Vditor reads back.
 */

import { BlockMatch } from './match-blocks'
import { isPlaced, setScrollTop, stopShowing } from './split-scroll'

/** See src/diff-align.ts */
interface Spaces {
  before: [line: number, height: number][]
  end: number
}
interface Space {
  element: HTMLElement
  height: number
  /** Margin or padding of the element without the space, and what the margins around it hide */
  base: number
  path: string
}

const sheet = new CSSStyleSheet()
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]

let wanted: Spaces | undefined
let root: HTMLElement | undefined
let shown: Space[] = []
let endBase = 0
/** The blocks that can be moved, with their line */
let targets = new Map<number, HTMLElement>()

const px = (value: string) => parseFloat(value) || 0
const isRow = (element: HTMLElement) => element.tagName === 'TR'

/** The element to move to put a space before a block, unless it is inside something else. */
function targetOf(element: HTMLElement): HTMLElement | undefined {
  let block = element
  while (block.parentElement !== root) block = block.parentElement
  if (block === element) return element
  if (element.closest('details, [data-type="html-block"]')) return undefined
  if (isRow(element)) {
    const table = element.closest('table')
    return table.rows[0] === element ? table : element
  }
  if (/^(H\d|P|LI)$/.test(element.tagName)) return element
  return /^(UL|OL|BLOCKQUOTE)$/.test(block.tagName) ? undefined : block
}

const pathOf = (element: HTMLElement) => {
  const parts: string[] = []
  for (let at = element; at !== root; at = at.parentElement) {
    parts.unshift(`:nth-child(${[...at.parentElement.children].indexOf(at) + 1})`)
  }
  return parts.join(' > ')
}

function writeRules() {
  if (!root || !wanted) return sheet.replaceSync('')
  const view = `.${root.parentElement.classList[0]} > .vditor-reset`
  const rules = shown.map(({ element, height, base, path }) =>
    isRow(element)
      ? `${view} > ${path} > * { padding-top: ${base + height}px !important }`
      : `${view} > ${path} { margin-top: ${base + height}px !important }`
  )
  if (wanted.end) rules.push(`${view} { padding-bottom: ${endBase + wanted.end}px !important }`)
  sheet.replaceSync(rules.join('\n'))
}

const originOf = () => root.getBoundingClientRect().top - root.scrollTop
/** The space of a row is inside it. */
const startOf = ({ element, height }: Space, origin: number) =>
  element.getBoundingClientRect().top - origin + (isRow(element) ? height : 0)

function applySpaces() {
  const { scrollTop } = root
  const top = root.getBoundingClientRect().top
  /** What the user looks at must not move */
  const seen = [...targets.values()].find((element) => element.isConnected && element.getBoundingClientRect().top >= top)
  const seenAt = seen?.getBoundingClientRect().top

  sheet.replaceSync('')
  shown = []
  endBase = px(getComputedStyle(root).paddingBottom)
  for (const [line, height] of wanted?.before || []) {
    const element = targets.get(line)
    if (!element?.isConnected) continue
    const before = element.previousElementSibling
    const base = isRow(element)
      ? px(getComputedStyle((element as HTMLTableRowElement).cells[0]).paddingTop)
      : Math.max(px(getComputedStyle(element).marginTop), before ? px(getComputedStyle(before).marginBottom) : 0)
    shown.push({ element, height, base, path: pathOf(element) })
  }
  const origin = originOf()
  const natural = shown.map(({ element }) => element.getBoundingClientRect().top - origin)
  writeRules()
  // The margins of nested blocks are merged in ways that are easier to measure than to foresee
  for (let pass = 0; pass < 2; pass++) {
    const origin = originOf()
    let sum = 0
    let last = 0
    let isExact = true
    const starts = shown.map((space) => startOf(space, origin))
    shown.forEach((space, i) => {
      sum += space.height
      const missing = natural[i] + sum - starts[i]
      if (Math.abs(missing - last) > 0.5) {
        space.base += missing - last
        isExact = false
      }
      last = missing
    })
    if (isExact) break
    writeRules()
  }
  setScrollTop(root, scrollTop + (seen ? seen.getBoundingClientRect().top - top - (seenAt - top) + root.scrollTop - scrollTop : 0))
}

/** `spaces` is undefined when the two sides cannot be aligned. */
export function setSpaces(spaces?: Spaces) {
  wanted = spaces
  if (!root) return
  // It would move the view again, as the height changes
  if (spaces) stopShowing()
  applySpaces()
}

/**
 * Tells VS Code where the `blocks` of `view` are, without the spaces. `view` is undefined when
 * the source is shown: its lines have nothing to do with the blocks of the other side.
 */
export function sendLayout(view: HTMLElement | undefined, blocks: BlockMatch[]) {
  root = view
  targets = new Map()
  if (!root) {
    shown = []
    writeRules()
    vscode.postMessage({ command: 'diff-layout' })
    return
  }
  const used = new Set<HTMLElement>()
  for (const { element, line } of blocks) {
    const target = element.getClientRects().length ? targetOf(element) : undefined
    if (!target || used.has(target) || targets.has(line)) continue
    used.add(target)
    targets.set(line, target)
  }
  const { scrollTop } = root
  sheet.replaceSync('')
  const origin = originOf()
  const tops = [...targets].map(([line, element]) => [line, element.getBoundingClientRect().top - origin])
  const end = root.lastElementChild ? root.lastElementChild.getBoundingClientRect().bottom - origin : 0
  writeRules()
  // Without the spaces, the text may have been too short for it
  if (root.scrollTop !== scrollTop) root.scrollTop = scrollTop
  vscode.postMessage({ command: 'diff-layout', layout: { tops, end } })
}

/** To call before the screen is drawn, when blocks were added or removed: they are found by place. */
export function followBlocks() {
  if (!shown.length) return
  for (const space of shown) if (root.contains(space.element)) space.path = pathOf(space.element)
  writeRules()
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

/** Whether the other side must take the same scroll position as `element`, moved by the user. */
export function leadsOther(element: HTMLElement): boolean {
  if (!wanted || element !== root || isPlaced(element)) return false
  setScrollTop(element, element.scrollTop)
  return true
}

/** Takes the scroll position of the other side. */
export function followOther(top: number) {
  if (!root || !wanted) return
  stopShowing()
  setScrollTop(root, top)
}
