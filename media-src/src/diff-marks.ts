/**
 * Shows what changed when the editor is one of the two sides of a diff. The marks are drawn over
 * the editor, as line-numbers.ts does: its content, which Vditor reads back, is left as it is.
 */

import { followBlocks, sendLayout, setSpaces, spaceInside, spacePlaces } from './diff-spaces'
import { drawnWords, FoundWords, findWords, readWords, Word } from './diff-words'
import { follow, track, Tracked } from './find-again'
import { BlockMatch, matchBlocks, matchRawBlocks } from './match-blocks'
import { pauseAfterKey } from './pace'
import { sourcePoints } from './split-scroll'
import { scrollTopFor } from './sticky-headings'

/** Lines `start` to `end` (excluded). Empty where the other side has more lines. */
interface LineRange {
  start: number
  end: number
  /** When only a part of the words differs */
  words?: Word[]
}
interface Place {
  top: number
  bottom: number
}
interface Mark {
  /** Index of the change, the same in both sides. Undefined for what was just typed. */
  change?: number
  /** The block that changed, or the one before the place */
  block?: Tracked
  /** Where the mark is on the screen now, or undefined if it is not shown */
  place: () => Place | undefined
  /** "block": the text that changed. "place": what changed here is not shown in this side. */
  type: 'block' | 'place'
  /** Only the other side has something here: a space says it as well */
  isMissing?: boolean
  /** The words of the source of the block, if only a part of them changed */
  words?: Word[]
  /** Where they are, with the version of the content where they were searched */
  found?: { words?: FoundWords; version: number }
}

const refreshDelay = 150
const placeHeight = 4
/** Space left above the change where one goes */
const marginAbove = 24
/** Longer than the time between a key and the changes that the extension finds */
const typedDelay = 3000

let diff: { side: string; ranges: LineRange[] } | undefined
/** Blocks typed in since the last changes were received. `words` is what they had before. */
let typed: (Tracked & { words?: Word[] })[] = []
let refreshNow = () => {}
let drawNow = () => {}
let goTo = (_step: 1 | -1) => {}
let stop = () => {}

/** The part of a block that is not in the blocks inside it. */
function ownPlace(element: HTMLElement) {
  if (!element.isConnected || !element.getClientRects().length) return
  const { top, bottom } = element.getBoundingClientRect()
  const nested = element.tagName === 'LI' && element.querySelector(':scope > ul, :scope > ol')
  return { top: top + spaceInside(element), bottom: nested ? nested.getBoundingClientRect().top : bottom }
}

/** The space that shows what is missing at `at`: the margin of a block may be between them. */
const spaceAt = (spaces: Place[], at: Place) =>
  spaces.find(({ top, bottom }) => top < at.bottom + 40 && bottom > at.top)

function findBlocks(root: HTMLElement, markdown: string): BlockMatch[] {
  const matches = matchBlocks(markdown, root)
  return [...matches, ...matchRawBlocks(markdown, root, matches)].sort((a, b) => a.line - b.line)
}

function renderedMarks(root: HTMLElement, blocks: BlockMatch[], markdown: string, ranges: LineRange[]): Mark[] {
  const lines = markdown.split('\n')
  // The lines that touch a block are a part of it: rest of a list item, line under the header of a table
  blocks.forEach((block, i) => {
    const limit = blocks[i + 1]?.line ?? lines.length
    while (block.end < limit && lines[block.end].trim()) block.end++
  })
  const marks: Mark[] = []
  ranges.forEach(({ start, end, words }, change) => {
    const changed = blocks.filter((block) => block.line < end && block.end > start)
    track(changed.map(({ element }) => element), root).forEach((block, i) => {
      const own = words?.filter(({ line }) => line >= changed[i].line && line < changed[i].end)
      marks.push({ type: 'block', change, block, words: own, place: () => ownPlace(block.element) })
    })
    const isKnown = (line: number) => changed.some((block) => block.line <= line && line < block.end)
    let isHidden = start === end
    for (let line = start; line < end; line++) isHidden ||= !!lines[line]?.trim() && !isKnown(line)
    if (!isHidden) return
    // Nothing shows this change (comment, lines that are only in the other side...): mark its place
    const last = blocks.filter((block) => block.line < start).pop()
    const [before] = last ? track([last.element], root) : []
    marks.push({
      type: 'place',
      change,
      isMissing: start === end,
      block: before,
      place: () => {
        const place = before && ownPlace(before.element)
        const top = place ? place.bottom : before ? undefined : root.getBoundingClientRect().top - root.scrollTop
        return top === undefined ? undefined : { top, bottom: top + placeHeight }
      },
    })
  })
  return marks
}

function sourceMarks(source: HTMLTextAreaElement, ranges: LineRange[]): Mark[] {
  const points = sourcePoints(source, ranges.flatMap(({ start, end }) => [start, end]))
  const heightOf = (line: number) => (points.find((point) => point.line >= line) || points[points.length - 1]).y
  return ranges.map(({ start, end }, change) => {
    const top = heightOf(start)
    const bottom = start === end ? top + placeHeight : heightOf(end)
    return {
      type: start === end ? 'place' : 'block',
      change,
      place: () => {
        const shift = source.getBoundingClientRect().top - source.scrollTop
        return { top: top + shift, bottom: bottom + shift }
      },
    }
  })
}

/** `ranges` is undefined when the editor is not in a diff any more. */
export function setDiff(side: string, ranges?: LineRange[]) {
  diff = ranges && { side, ranges }
  typed = []
  if (!diff) setSpaces()
  // Shows the buttons
  document.body.classList.toggle('vmd-in-diff', !!diff)
  refreshNow()
}

/** Shows the next change, or the previous one. After the last one, goes back to the first one. */
export const goToChange = (step: 1 | -1) => goTo(step)

document.addEventListener('keydown', (event) => {
  // As in the text diffs of VS Code
  if (!diff || event.key !== 'F5' || !event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  event.stopPropagation()
  goToChange(event.shiftKey ? -1 : 1)
}, true)

/** The empty spaces that align this side with the other one. */
export function setDiffSpaces(...args: Parameters<typeof setSpaces>) {
  setSpaces(...args)
  drawNow()
}

/** To call each time Vditor is created. */
export function initDiffMarks(getMarkdown: () => string) {
  stop()
  const { ir, wysiwyg, sv } = window.vditor.vditor
  const views: HTMLElement[] = [ir.element, wysiwyg.element, sv.element]
  const layer = document.createElement('div')
  layer.className = 'vmd-diff-marks'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)
  let marks: Mark[] = []
  let shown: HTMLElement
  let frame = 0
  let timer: number
  /** The change where one went, as long as the view stays there */
  let current: { change: number; top: number } | undefined
  /** Grows when the content changes */
  let version = 0

  /** Where the changed words are. Undefined if the whole block is to be shown as changed. */
  const wordsOf = (mark: Mark) => {
    if (!mark.words) return
    if (mark.found?.version !== version) {
      const isTyped = typed.some(({ element }) => element === mark.block.element)
      mark.found = { words: findWords(mark.block.element, mark.words, isTyped), version }
    }
    return mark.found.words && drawnWords(mark.found.words)
  }

  const draw = () => {
    frame = 0
    const view = views.find((element) => element.getClientRects().length)
    layer.hidden = !view || !diff
    if (layer.hidden) return
    if (view !== shown) {
      shown = view
      refresh()
    }
    const rect = view.getBoundingClientRect()
    Object.assign(layer.style, {
      left: rect.left + 'px',
      top: rect.top + 'px',
      width: view.clientWidth + 'px',
      height: view.clientHeight + 'px',
    })
    layer.dataset.side = diff.side
    layer.style.setProperty('--vmd-background', getComputedStyle(view).backgroundColor)
    const elements: HTMLElement[] = []
    const spaces = view === sv.element ? [] : spacePlaces()
    const add = (type: string, at: { top: number; bottom: number; left?: number; right?: number }) => {
      const element = document.createElement('div')
      element.className = `vmd-diff-${type}`
      element.style.top = at.top - rect.top + 'px'
      element.style.height = at.bottom - at.top + 'px'
      if (at.left !== undefined) {
        element.style.left = at.left - rect.left + 'px'
        element.style.width = at.right - at.left + 'px'
      }
      elements.push(element)
      return element
    }
    const isSeen = (at: Place) => at.bottom >= rect.top && at.top <= rect.bottom
    for (const mark of marks) {
      const at = mark.place()
      if (!at || !isSeen(at)) continue
      if (mark.isMissing && spaceAt(spaces, at)) continue
      const words = wordsOf(mark)
      add(mark.type, at).classList.toggle('vmd-diff-partial', !!words)
      // What changed but is not shown, such as the url of a link, must not go unnoticed
      if (words?.isHidden) add('hidden', at)
      for (const place of words?.places || []) if (isSeen(place)) add('word', place)
    }
    for (const at of spaces) if (isSeen(at)) add('space', at)
    if (current && Math.abs(current.top - view.scrollTop) > 2) current = undefined
    const at = current && changePlaces().get(current.change)
    if (at) add('current', at)
    layer.replaceChildren(...elements)
  }
  /** Where each change is on the screen, but those that are not shown at all */
  const changePlaces = () => {
    const places = new Map<number, Place>()
    const spaces = shown === sv.element ? [] : spacePlaces()
    for (const { change, isMissing, place } of marks) {
      let at = change !== undefined && place()
      if (!at) continue
      if (isMissing) at = spaceAt(spaces, at) || at
      const { top, bottom } = places.get(change) || at
      places.set(change, { top: Math.min(top, at.top), bottom: Math.max(bottom, at.bottom) })
    }
    return places
  }
  goTo = (step) => {
    if (!diff || !shown?.isConnected) return
    const origin = shown.getBoundingClientRect().top - shown.scrollTop
    const targets = [...changePlaces()]
      .map(([change, { top }]) => ({ change, top: scrollTopFor(shown, top - origin) - marginAbove }))
      .sort((a, b) => a.change - b.change)
    if (!targets.length) return
    const from = shown.scrollTop
    let index = current && Math.abs(current.top - from) <= 2
      ? targets.findIndex(({ change }) => change === current.change)
      : -1
    if (index >= 0) index += step
    // From what is shown. At the very top, the first change may already be on the screen
    else if (step > 0) index = from < 1 ? 0 : targets.findIndex(({ top }) => top > from + 2)
    else index = targets.findLastIndex(({ top }) => top < from - 2)
    // After the last one, or before the first one
    const target = targets[index] || targets[step > 0 ? 0 : targets.length - 1]
    shown.scrollTop = target.top
    current = { change: target.change, top: shown.scrollTop }
    drawLater()
  }
  const drawLater = () => {
    frame ||= requestAnimationFrame(draw)
  }
  const blockMark = (block: typeof typed[0]): Mark =>
    ({ type: 'block', block, words: block.words, place: () => ownPlace(block.element) })
  const refresh = () => {
    if (!diff || !shown) marks = []
    else if (shown === sv.element) {
      marks = sourceMarks(sv.element, diff.ranges)
      sendLayout(undefined, [])
    } else {
      const markdown = getMarkdown()
      const blocks = findBlocks(shown, markdown)
      marks = renderedMarks(shown, blocks, markdown, diff.ranges)
      typed = typed.filter(({ element }) => shown.contains(element))
      marks.push(...typed.filter(({ element }) => !isMarked(element)).map(blockMark))
      sendLayout(shown, blocks)
      observeBlocks()
    }
  }
  const refreshLater = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      refresh()
      drawLater()
    }, pauseAfterKey(refreshDelay))
    drawLater()
  }

  const isMarked = (element: HTMLElement) =>
    marks.some(({ type, block }) => type === 'block' && block?.element.contains(element))
  let typedTimer: number
  /** The block where the caret is */
  const findTyped = (): HTMLElement | undefined => {
    const node = getSelection().focusNode
    if (!diff || shown === sv.element || !shown?.contains(node) || node === shown) return
    const parent = node instanceof Element ? node : node.parentElement
    let element: Element = parent.closest('tr, li') || parent.closest('p, h1, h2, h3, h4, h5, h6')
    if (!shown.contains(element)) {
      element = parent
      while (element.parentElement !== shown) element = element.parentElement
    }
    return element as HTMLElement
  }
  /** The block that is about to change, and its words */
  let before: { element: HTMLElement; words: Word[] } | undefined
  const readBefore = () => {
    const element = findTyped()
    before = element && !typed.some((block) => block.element === element)
      ? { element, words: readWords(element) }
      : undefined
  }
  /** Marks at once the block where one types. What is really changed is known after a pause. */
  const markTyped = () => {
    const element = findTyped()
    if (!element) return
    clearTimeout(typedTimer)
    // Nothing is received when the text is as before in the end
    typedTimer = window.setTimeout(() => {
      typed = []
      refreshNow()
    }, typedDelay)
    if (typed.some((block) => block.element === element)) return
    const block = { ...track([element], shown)[0], words: before?.words }
    typed.push(block)
    if (!isMarked(element)) marks.push(blockMark(block))
    drawLater()
  }

  const mutations = new MutationObserver(() => {
    // Before the screen is drawn: otherwise the marks and the spaces would blink at each key
    followBlocks()
    version++
    if (shown && shown !== sv.element) follow([...new Set([...typed, ...marks.flatMap(({ block }) => block || [])])], shown)
    refreshLater()
  })
  for (const view of [ir.element, wysiwyg.element]) {
    mutations.observe(view, { childList: true, subtree: true, characterData: true })
    // Before Vditor renders the block again
    view.addEventListener('beforeinput', readBefore)
    view.addEventListener('input', markTyped)
  }
  // A diagram or an image that is loaded, a section that is opened...
  const sizes = new ResizeObserver(refreshLater)
  /** Those already observed: each one is told once when it is added */
  let observed = new Set<Element>()
  const observeBlocks = () => {
    const blocks = new Set<Element>([...views, ...shown.children])
    for (const element of observed) if (!blocks.has(element)) sizes.unobserve(element)
    for (const element of blocks) if (!observed.has(element)) sizes.observe(element)
    observed = blocks
  }
  for (const view of views) sizes.observe(view)
  sv.element.addEventListener('input', refreshLater)
  document.addEventListener('scroll', drawLater, true)
  // An image that is loaded or a section that is opened moves what is below
  document.addEventListener('load', drawLater, true)
  document.addEventListener('toggle', drawLater, true)
  window.addEventListener('resize', drawLater)
  refreshNow = () => {
    refresh()
    drawLater()
  }
  drawNow = drawLater
  drawLater()

  stop = () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    clearTimeout(typedTimer)
    typed = []
    mutations.disconnect()
    for (const view of [ir.element, wysiwyg.element]) {
      view.removeEventListener('beforeinput', readBefore)
      view.removeEventListener('input', markTyped)
    }
    sizes.disconnect()
    sv.element.removeEventListener('input', refreshLater)
    document.removeEventListener('scroll', drawLater, true)
    document.removeEventListener('load', drawLater, true)
    document.removeEventListener('toggle', drawLater, true)
    window.removeEventListener('resize', drawLater)
    layer.remove()
  }
}
