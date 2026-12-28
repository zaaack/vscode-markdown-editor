/**
 * Shows what changed when the editor is one of the two sides of a diff. Out of a diff, bars on the
 * left show what changed since the last commit. The marks are drawn over the editor, as
 * line-numbers.ts does: its content, which Vditor reads back, is left as it is. In both cases,
 * the scrollbar shows where the changes are, see change-overview.ts.
 */

import { ChangeOverview, OverviewMark } from './change-overview'
import { showDiagrams } from './diagrams'
import {
  followBlocks, followStep, listenToOther, nextStep, sendLayout, setSpaces, spaceInside, spacePlaces, tellOther,
} from './diff-spaces'
import { followView, View } from './diff-view'
import { drawnWords, FoundWords, findWords, readWords, Word } from './diff-words'
import { follow, track, Tracked } from './find-again'
import { foldedTitleIn, foldedTitleOf, foldSection, listenToFolds, listSections } from './html-sections'
import { t } from './lang'
import { isLoading } from './load-text'
import { BlockMatch, isApart, isDrawn, matchBlocks, matchRawBlocks } from './match-blocks'
import {
  closeOthers, closeSourcesLeftOpen, isBeingEdited, isInline, listSourceBlocks, openAttributes, openBlockOf, openOnly,
  sourceTextOf,
} from './open-blocks'
import { setOutlineVersion } from './outline'
import { pauseAfterKey } from './pace'
import { listenToMoves, ScrollLayer } from './scroll-layer'
import { sourcePoints } from './split-scroll'
import { scrollTopFor } from './sticky-headings'

/** Lines `start` to `end` (excluded). Empty where the other side has more lines. */
interface LineRange {
  start: number
  end: number
  /** When only a part of the words differs */
  words?: Word[]
  /** The empty lines to show, see empty-changes.ts of the extension */
  emptyLines?: { start: number; end: number }[]
}
/** Same, for the bars: deleted lines are an empty range. See change-bars.ts of the extension */
interface FileChange extends LineRange {
  kind: 'added' | 'modified' | 'deleted'
}
interface Place {
  top: number
  bottom: number
  /** The title of the folded section that hides the change: the place is the one of this title */
  fold?: HTMLElement
  /** The block is the end of this section */
  isEnd?: boolean
}
interface Mark {
  /** Index of the change, the same in both sides. Undefined for what was just typed. */
  change?: number
  /** The block that changed, or the one before the place */
  block?: Tracked
  /** Where the mark is on the screen now, or undefined if it is not shown */
  place: () => Place | undefined
  /** "block": the text that changed. "empty": empty lines. "place": what changed here is not shown in this side. */
  type: 'block' | 'empty' | 'place'
  /** Only the other side has something here: a space says it as well */
  isMissing?: boolean
  /** The words of the source of the block, if only a part of them changed */
  words?: Word[]
  /** Where they are, with the version of the content where they were searched */
  found?: { words?: FoundWords; version: number }
}

/** Where a section or a block is, told in the same way for both sides: their lines are not the same */
interface SharedPlace {
  /** The change where it is, or the last one before it (-1 if there is none) */
  change: number
  /** How many lines after the end of this change, or after its start when it is inside */
  offset: number
  inLine: Rank
  /** When it is inside the change, which has `lineCount` lines */
  inside?: { lineCount: number; rank: Rank }
}
/** The place of a section or a block among `count` similar ones */
interface Rank {
  index: number
  count: number
}
/** What the user did in a side, that the other one does too */
type Opening = { step: number } & (
  | { command: 'view'; view: View }
  /** Those that are drawn, but not shown yet */
  | { command: 'show-diagrams' }
  | { command: 'fold'; isOpen: boolean; title: string; place: SharedPlace }
  /** The block whose source is shown, if there is one */
  | { command: 'open-block'; kind?: string; source?: string; place?: SharedPlace; isAgain: boolean }
)

const refreshDelay = 150
/** See fix-table-ir.ts */
const tableButtons = '#fix-table-ir-wrapper'
const placeHeight = 4
/** Space left above the change where one goes */
const marginAbove = 24
/** How long a change is kept in its place, once shown: the diagrams, the spaces... may still move it */
const settleTime = 3000
/** Longer than the time between a key and the changes that the extension finds */
const typedDelay = 3000

/**
 * `lineCount` is how many lines the text had when it was compared. `removed` tells, for each change,
 * whether the older version has some text there: only known in the new one.
 */
let diff: { side: string; ranges: LineRange[]; lineCount?: number; removed?: boolean[] } | undefined
/** The changes were received, but not shown yet */
let isNew = false
/** Only shown out of a diff */
let bars: FileChange[] | undefined
/** Where the user wants them, out of a diff: on the left of the text, on the scrollbar */
let barsShown: 'all' | 'gutter' | 'overview' = 'all'
/** The change to go to, once the text is loaded. `until` is known once it was shown. */
let target: { line: number; until?: number } | undefined
/** Blocks typed in since the last changes were received. `words` is what they had before. */
let typed: (Tracked & { words?: Word[] })[] = []
let refreshNow = () => {}
let drawNow = () => {}
let goTo = (_step: 1 | -1) => {}
let open = (_opening: Opening) => {}
let share = (_view: View) => {}
let shareShown = () => {}
let stop = () => {}

function foldPlace(head: HTMLElement): Place {
  const { top, bottom } = head.getBoundingClientRect()
  return { top, bottom, fold: head }
}

/** The part of a block that is not in the blocks inside it, or the title of the section that hides it. */
function ownPlace(element: HTMLElement): Place | undefined {
  if (!element.isConnected) return
  if (!element.getClientRects().length) {
    const title = foldedTitleOf(element)
    return title && { ...foldPlace(title.head), isEnd: title.isAfter }
  }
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

/** The lines that touch a block are a part of it: rest of a list item, line under the header of a table. */
function extendBlocks(blocks: BlockMatch[], markdown: string) {
  const lines = markdown.split('\n')
  blocks.forEach((block, i) => {
    const limit = blocks[i + 1]?.line ?? lines.length
    while (block.end < limit && lines[block.end].trim()) block.end++
  })
}

function renderedMarks(root: HTMLElement, blocks: BlockMatch[], markdown: string, ranges: LineRange[]): Mark[] {
  const lines = markdown.split('\n')
  /** Whether `line` is under the title of a section, in the same html block: it may be folded */
  const isInSection = (block: BlockMatch, line: number) =>
    line < block.end && /<\/summary\s*>/i.test(lines.slice(block.line, line).join('\n'))
  const placeIn = (element: HTMLElement, isInSection: boolean) => {
    const place = ownPlace(element)
    const head = place && !place.fold && isInSection && foldedTitleIn(element)
    return head ? foldPlace(head) : place
  }
  const marks: Mark[] = []
  /** Where empty lines are: between two blocks, without the space that is there for the other side. */
  const emptyMark = (start: number, end: number, change: number): Mark | undefined => {
    // In some code, the block is marked
    if (blocks.some((block) => block.line < start && block.end > start)) return
    const last = blocks.findLast((block) => block.line < start)
    const following = blocks.find((block) => block.line >= end)
    const [before] = last ? track([last.element], root) : []
    const [after] = following ? track([following.element], root) : []
    return {
      type: 'empty',
      change,
      block: before,
      place: () => {
        const above = before && ownPlace(before.element)
        const below = after && ownPlace(after.element)
        if (above?.fold && !above.isEnd) return above
        if (below?.fold && !above?.fold) return below
        const top = above ? above.bottom : before ? undefined : root.getBoundingClientRect().top - root.scrollTop
        if (top === undefined) return
        const next = below && !below.fold ? below.top : top
        const bottom = Math.min(next, ...spacePlaces().filter((space) => space.bottom > top && space.top < next).map((space) => space.top))
        // Nothing separates these blocks
        return { top, bottom: Math.max(bottom, top + placeHeight) }
      },
    }
  }
  ranges.forEach(({ start, end, words, emptyLines }, change) => {
    const isParagraph = ({ element }: BlockMatch) => /^(P|LI)$/.test(element.tagName)
    // Words out of the range: those of the paragraph where a side has more lines, or of the two that it became
    const isAround = !!words?.length && (words[0].line < start || words[words.length - 1].line >= end)
    const around = isAround
      ? blocks.filter((block) => isParagraph(block) && words.some(({ line }) => line >= block.line && line < block.end))
      : []
    const changed = start === end && around.length
      ? around
      : blocks.filter((block) => (block.line < end && block.end > start) || around.includes(block))
    track(changed.map(({ element }) => element), root).forEach((block, i) => {
      const own = isAround && !isParagraph(changed[i]) ? undefined : words?.filter(({ line }) => line >= changed[i].line && line < changed[i].end)
      const isInside = isInSection(changed[i], start)
      marks.push({ type: 'block', change, block, words: own, place: () => placeIn(block.element, isInside) })
    })
    marks.push(...(emptyLines || []).flatMap((empty) => emptyMark(empty.start, empty.end, change) || []))
    const isKnown = (line: number) => changed.some((block) => block.line <= line && line < block.end)
    let isHidden = start === end && !around.length
    for (let line = start; line < end; line++) isHidden ||= !!lines[line]?.trim() && !isKnown(line)
    if (!isHidden) return
    // Nothing shows this change (comment, lines that are only in the other side...): mark its place
    const last = blocks.filter((block) => block.line < start).pop()
    const [before] = last ? track([last.element], root) : []
    const isInside = !!last && isInSection(last, start)
    const following = blocks.find((block) => block.line >= start)
    const [after] = following ? track([following.element], root) : []
    marks.push({
      type: 'place',
      change,
      isMissing: start === end,
      block: before,
      place: () => {
        const place = before && placeIn(before.element, isInside)
        if (place?.fold && !place.isEnd) return place
        // Between the title of a folded section and its content
        const next = !place?.fold && after && ownPlace(after.element)
        if (next && next.fold) return next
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

/** The changes as the blocks show them: a line added to a block of code, or deleted from it, modifies the block. */
function changesOfBlocks(blocks: BlockMatch[], changes: FileChange[]): FileChange[] {
  return changes.map((change) => {
    const { start, end, kind } = change
    if (kind === 'deleted') {
      const isInside = blocks.some((block) => block.line < start && start < block.end)
      return isInside ? { start: start - 1, end: start, kind: 'modified' } : change
    }
    const isPart = blocks.some((block) =>
      block.line < end && block.end > start && (block.line < start || block.end > end))
    return isPart ? { start, end, kind: 'modified' } : change
  })
}

/** `changes` is undefined when they are not known: the file is not in git, or was never committed. */
export function setChangeBars(changes?: FileChange[], shown: typeof barsShown = 'all') {
  bars = changes
  barsShown = shown
  if (diff) return
  typed = []
  refreshNow()
}

/** `ranges` is undefined when the editor is not in a diff any more. */
export function setDiff(side: string, ranges?: LineRange[], lineCount?: number, removed?: boolean[]) {
  diff = ranges && { side, ranges, lineCount, removed }
  isNew = true
  if (!diff) {
    typed = []
    setSpaces()
  }
  // Shows the buttons
  document.body.classList.toggle('vmd-in-diff', !!diff)
  // For the band between the two versions
  if (diff) document.body.dataset.diffSide = diff.side
  else delete document.body.dataset.diffSide
  setOutlineVersion(diff?.side)
  refreshNow()
}

/** To call when a button changed how this side shows the text: in a diff, the other one does the same. */
export const shareView = (view: View) => share(view)

/** The user folded a section in the other side, opened a block to see its source, or changed how the text is shown. */
export const openAsOther = (opening: Opening) => open(opening)
listenToOther(['fold', 'open-block', 'show-diagrams', 'view'], openAsOther)

/** To call when diagrams are about to be shown: the other side shows them at the same time. */
export const shareDiagrams = () => shareShown()

/** To call once a long text is loaded. */
export const refreshDiffMarks = () => refreshNow()

/** Goes to the change that has `line` once this side of the diff is ready, unless the user goes elsewhere. */
export function showChange(line: number) {
  target = { line }
  drawNow()
}
for (const name of ['wheel', 'pointerdown', 'keydown']) {
  document.addEventListener(name, () => { target = undefined }, { capture: true, passive: true })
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

/** To call each time Vditor is created. `openChange` opens the diff of the file on the change that has a line. */
export function initDiffMarks(getMarkdown: () => string, openChange: (line?: number) => void) {
  stop()
  const { ir, wysiwyg, sv } = window.vditor.vditor
  const views: HTMLElement[] = [ir.element, wysiwyg.element, sv.element]
  const layer = new ScrollLayer('vmd-diff-marks', 'vmd-diff-clip')
  const overview = new ChangeOverview()
  /** Whether the changes may have moved in the text since the overview was drawn */
  let isMoved = true
  let marks: Mark[] = []
  /** The editor where the marks are, once they were placed on the lines that were compared */
  let placed: HTMLElement | undefined
  /** Lines were added or removed since the text was compared: the changes are not on the same ones any more */
  let isWaiting = false
  /** The kind of each change, for the bars */
  let kinds: FileChange['kind'][] = []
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
      const { element } = mark.block
      const block = typed.find((block) => block.element === element)
      // With several changes in the block, what was typed is only drawn with the first one
      const isFirst = !!block && marks.find((other) => other.type === 'block' && other.block?.element === element) === mark
      mark.found = { words: findWords(element, mark.words, isFirst ? block.words || mark.words : undefined), version }
    }
    return mark.found.words && drawnWords(mark.found.words)
  }

  /** Whether the user scrolled since the last change where one went */
  const hasLeft = () => current && Math.abs(current.top - shown.scrollTop) > 2

  const draw = () => {
    frame = 0
    const view = views.find((element) => element.getClientRects().length)
    if (!view || !(diff || bars)) {
      layer.hide()
      overview.hide()
      return
    }
    if (view !== shown) {
      shown = view
      refresh()
      isMoved = true
    }
    const { left } = view.getBoundingClientRect()
    const { from, to, origin } = layer.begin(view, view.clientWidth)
    layer.content.dataset.side = diff ? diff.side : 'file'
    layer.content.style.setProperty('--vmd-background', getComputedStyle(view).backgroundColor)
    const elements: HTMLElement[] = []
    const spaces = view === sv.element ? [] : spacePlaces()
    const add = (type: string, at: { top: number; bottom: number; left?: number; right?: number }) => {
      const element = document.createElement('div')
      element.className = `vmd-diff-${type}`
      element.style.top = at.top - origin + 'px'
      element.style.height = at.bottom - at.top + 'px'
      if (at.left !== undefined) {
        element.style.left = at.left - left + 'px'
        element.style.width = at.right - at.left + 'px'
      }
      elements.push(element)
      return element
    }
    const folds = new Set<HTMLElement>()
    const isNear = (at: Place) => at.bottom - origin >= from && at.top - origin <= to
    if (!diff) {
      const places: { at: Place; kind: FileChange['kind']; line?: number }[] = [...changePlaces()]
        .map(([change, at]) => ({ at, kind: kinds[change], line: bars[change]?.start }))
      // Where one types, until the changes are known
      for (const mark of marks) {
        const at = mark.change === undefined && mark.place()
        if (at) places.push({ at, kind: 'modified', line: known?.blocks.find(({ element }) => element === mark.block.element)?.line })
      }
      for (const { at, kind, line } of places) {
        if (barsShown === 'overview' || !isNear(at)) continue
        const bar = add(`bar vmd-diff-${kind}`, at)
        bar.title = t('openChange')
        if (line !== undefined) bar.dataset.line = String(line)
      }
      layer.content.replaceChildren(...elements)
      if (barsShown === 'gutter') overview.hide()
      else drawOverview()
      return
    }
    // Several changes may be in the same paragraph: its color is only drawn once
    const colors = new Set<HTMLElement>()
    const changesOf = new Map<HTMLElement, Mark[]>()
    for (const mark of marks) {
      if (mark.type !== 'block' || !mark.block) continue
      const { element } = mark.block
      changesOf.set(element, [...(changesOf.get(element) || []), mark])
    }
    for (const mark of marks) {
      const at = mark.place()
      if (!at || !isNear(at)) continue
      if (at.fold) {
        // Once for each section, whatever changed in it
        if (!folds.has(at.fold)) add('hidden', at)
        folds.add(at.fold)
        continue
      }
      if (mark.isMissing && spaceAt(spaces, at)) continue
      const words = wordsOf(mark)
      const element = mark.type === 'block' ? mark.block?.element : undefined
      const others = (changesOf.get(element) || []).filter((other) => other !== mark)
      const isWhole = !words || others.some((other) => !wordsOf(other))
      if (!colors.has(element)) {
        add(mark.type, at).classList.toggle('vmd-diff-partial', !isWhole)
        if (element) colors.add(element)
      }
      // What changed but is not shown, such as the url of a link, must not go unnoticed
      if (words?.isHidden) add('hidden', at)
      if (!isWhole) for (const place of words.places) if (isNear(place)) add('word', place)
    }
    for (const at of spaces) if (isNear(at)) add('space', at)
    if (hasLeft()) {
      current = undefined
      isMoved = true
    }
    const at = current && changePlaces().get(current.change)
    if (at) add('current', at)
    layer.content.replaceChildren(...elements)
    drawOverview()
    if (target) goToTarget()
  }
  const drawOverview = () => {
    // The other side of the diff shows them all
    if (diff?.side === 'original') overview.hide()
    else overview.draw(shown, diff ? diff.side : 'file', isMoved, listOverview)
    isMoved = false
  }
  const listOverview = (): OverviewMark[] => {
    const origin = originOf()
    const inText = ({ top, bottom }: Place) => ({ top: top - origin, bottom: bottom - origin })
    const withBlock = new Set(marks.filter(({ type }) => type === 'block').map(({ change }) => change))
    const all = [...changePlaces()].flatMap(([change, at]): OverviewMark[] => {
      const place = inText(at)
      if (!diff) return [{ ...place, kind: kinds[change] }]
      const range = diff.ranges[change]
      const isMissing = range?.start === range?.end && !withBlock.has(change)
      const found: OverviewMark[] = []
      if (isMissing || diff.removed?.[change]) found.push({ ...place, kind: 'deleted' })
      if (!isMissing) found.push({ ...place, kind: 'added' })
      if (current?.change === change) found.push({ ...place, kind: 'current' })
      return found
    })
    // Where one types, until the changes are known
    for (const mark of marks) {
      const at = mark.change === undefined && mark.place()
      if (at) all.push({ ...inText(at), kind: diff ? 'added' : 'modified' })
    }
    return all
  }
  /** Where each change is on the screen, but those that are not shown at all */
  const changePlaces = () => {
    const places = new Map<number, Place>()
    const spaces = shown === sv.element ? [] : spacePlaces()
    for (const { change, isMissing, place } of marks) {
      let at = change !== undefined && place()
      if (!at) continue
      if (isMissing && !at.fold) at = spaceAt(spaces, at) || at
      const { top, bottom, fold } = places.get(change) || at
      places.set(change, {
        top: Math.min(top, at.top),
        bottom: Math.max(bottom, at.bottom),
        fold: fold === at.fold ? fold : undefined,
      })
    }
    return places
  }
  const originOf = () => shown.getBoundingClientRect().top - shown.scrollTop
  const topOf = ({ top }: Place, origin: number) => scrollTopFor(shown, top - origin) - marginAbove
  const goToTarget = () => {
    if (isLoading() || !diff.ranges.length) return
    if (target.until && performance.now() > target.until) {
      target = undefined
      return
    }
    // The text may have changed a little since the click
    const { line } = target
    const change = Math.max(0, diff.ranges.findLastIndex(({ start }) => start <= line))
    const at = changePlaces().get(change)
    if (!at) return
    target.until ||= performance.now() + settleTime
    const before = shown.scrollTop
    const top = topOf(at, originOf())
    if (current?.change === change && Math.abs(before - top) <= 2) return
    shown.scrollTop = top
    // It is already there, or at the end of the text
    if (current?.change === change && shown.scrollTop === before) return
    current = { change, top: shown.scrollTop }
    drawLater()
  }
  goTo = (step) => {
    if (!diff || !shown?.isConnected) return
    const origin = originOf()
    const targets = [...changePlaces()]
      // The changes of a folded section are at the same place: only one stop
      .filter(([, { fold }], i, all) => !fold || all.findIndex(([, other]) => other.fold === fold) === i)
      .map(([change, place]) => ({ change, top: topOf(place, origin) }))
      .sort((a, b) => a.change - b.change)
    if (!targets.length) return
    const from = shown.scrollTop
    let index = current && !hasLeft()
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
  let known: { view: HTMLElement; version: number; markdown: string; blocks: BlockMatch[] } | undefined
  /** The text and its blocks. Opening a block or folding a section does not change them. */
  const readContent = () => {
    // A change that the observer was not told yet
    onMutation(mutations.takeRecords())
    if (known?.view !== shown || known.version !== version) {
      const markdown = getMarkdown()
      known = { view: shown, version, markdown, blocks: findBlocks(shown, markdown) }
    }
    return known
  }

  const canOpen = () => diff && shown?.isConnected && shown !== sv.element
  interface Line {
    line: number
  }
  const linesIn = <T extends Line>(all: T[], change: number) => {
    const { start, end } = diff.ranges[change]
    return all.filter(({ line }) => line >= start && line < end)
  }
  const sharePlace = <T extends Line>(all: T[], found: T): SharedPlace => {
    const { line } = found
    const rankIn = (similar: T[]) => ({ index: similar.indexOf(found), count: similar.length })
    const inLine = rankIn(all.filter((other) => other.line === line))
    const change = diff.ranges.findIndex(({ start, end }) => line >= start && line < end)
    if (change >= 0) {
      const { start, end } = diff.ranges[change]
      return { change, offset: line - start, inLine, inside: { lineCount: end - start, rank: rankIn(linesIn(all, change)) } }
    }
    const before = diff.ranges.findLastIndex(({ end }) => end <= line)
    return { change: before, offset: line - (diff.ranges[before]?.end ?? 0), inLine }
  }
  /** `isSame` is for when the other side does not have as many similar ones. */
  const findShared = <T extends Line>(all: T[], place: SharedPlace, isSame = (_: T) => false): T | undefined => {
    const { change, offset, inLine, inside } = place
    // The two sides may not have the same changes yet
    if (change >= diff.ranges.length) return
    const findIn = (similar: T[], { index, count }: Rank) => {
      if (similar.length === count) return similar[index]
      const same = similar.filter(isSame)
      return same.length === 1 ? same[0] : undefined
    }
    const { start, end } = diff.ranges[change] ?? { start: 0, end: 0 }
    const findAt = (line: number) => findIn(all.filter((other) => other.line === line), inLine)
    if (!inside) return findAt(end + offset)
    // With as many lines, each one is most often the new version of the same one
    return (end - start === inside.lineCount && findAt(start + offset)) || findIn(linesIn(all, change), inside.rank)
  }

  /** Whether the other side waits for what is measured here */
  let isAwaited = false
  /** Once the page is laid out: most of the time, the change of size was already told */
  const measureSoon = () => {
    isAwaited = true
    requestAnimationFrame(() => setTimeout(() => {
      if (isAwaited) refresh()
    }))
  }
  const tell = (opening: Opening) => {
    tellOther(opening)
    measureSoon()
  }
  share = (view) => {
    if (diff) tell({ command: 'view', step: nextStep(), view })
  }
  shareShown = () => {
    if (diff) tell({ command: 'show-diagrams', step: nextStep() })
  }

  /** The sections, with their lines in the file */
  const sectionLines = () => {
    const { blocks } = readContent()
    return listSections().flatMap(({ section, line, title }) => {
      const block = blocks.find(({ element }) => element === section.firstBlock)
      return block ? { section, title, line: block.line + line } : []
    })
  }
  listenToFolds((section) => {
    if (!canOpen()) return
    const all = sectionLines()
    const found = all.find((other) => other.section === section)
    if (!found) return
    tell({ command: 'fold', step: nextStep(), isOpen: section.isOpen, title: found.title, place: sharePlace(all, found) })
  })
  const findSection = (title: string, place: SharedPlace) => {
    const all = sectionLines()
    const isInChange = !!place.inside && place.change < diff.ranges.length
    // Its title may be what changed
    return (isInChange && linesIn(all, place.change).find((other) => other.title === title)) || findShared(all, place)
  }

  const kindOf = (block: HTMLElement) => isInline(block) ? 'inline' : block.dataset.type
  /** The blocks that have a source to show, with their lines in the file: for a formula, the one of its text */
  const sourceLines = (kind: string) => {
    const lines = new Map(readContent().blocks.map(({ element, line }) => [element, line]))
    return listSourceBlocks(shown).flatMap((element) => {
      if (kindOf(element) !== kind) return []
      let block = element
      if (kind === 'inline') while (block !== shown && !lines.has(block)) block = block.parentElement
      return lines.has(block) ? { element, line: lines.get(block) } : []
    })
  }
  /** The block that is open in this side */
  let opened: HTMLElement | undefined
  /** Whether it was opened by the user in this side */
  let isLeader = false
  /** `isAgain`: the changes are not the same any more, but the same block is open. */
  const tellOpened = (isAgain = false) => {
    const kind = opened && kindOf(opened)
    const all = opened ? sourceLines(kind) : []
    const found = all.find(({ element }) => element === opened)
    tell({
      command: 'open-block',
      step: nextStep(),
      isAgain,
      ...(found && { kind, source: sourceTextOf(opened), place: sharePlace(all, found) }),
    })
  }
  const checkOpened = () => {
    if (!canOpen()) return
    const block = openBlockOf(shown)
    closeSourcesLeftOpen(shown, block)
    if (block === opened || (!block && opened && isBeingEdited(opened))) return
    if (!block && shown.contains(opened) && !document.hasFocus()) {
      // Vditor closes it when the editor loses the focus: the text would move under the mouse, in both sides
      openOnly(shown, opened)
      return
    }
    // Vditor renders it again when one types in it
    const isSame = block && opened && !shown.contains(opened)
    opened = block
    if (isSame) return
    isLeader = !!block
    tellOpened()
  }
  open = (opening) => {
    followStep(opening.step)
    // Also when the source is shown: it is for the other modes too
    if (opening.command === 'view') {
      followView(opening.view)
      measureSoon()
      return
    }
    if (opening.command === 'show-diagrams') {
      showDiagrams()
      measureSoon()
      return
    }
    if (!canOpen()) return
    if (opening.command === 'fold') {
      const found = findSection(opening.title, opening.place)
      if (found) foldSection(found.section, opening.isOpen)
    } else {
      const { kind, place, source, isAgain } = opening
      const found = place && findShared(sourceLines(kind), place, ({ element }) => sourceTextOf(element) === source)
      isLeader = false
      if (found || !isAgain) {
        // Set first: it was not opened here
        opened = found?.element
        openOnly(shown, opened)
      }
    }
    measureSoon()
  }
  const drawSoon = () => {
    frame ||= requestAnimationFrame(draw)
  }
  const drawLater = () => {
    isMoved = true
    drawSoon()
  }
  const blockMark = (block: typeof typed[0]): Mark =>
    ({ type: 'block', block, words: block.words, place: () => ownPlace(block.element) })
  const refresh = () => {
    isAwaited = false
    isWaiting = false
    const changes = diff ? diff.ranges : bars
    const forgetTyped = () => {
      if (isNew) typed = []
      isNew = false
    }
    if (!changes || !shown) {
      marks = []
      placed = undefined
    } else if (shown === sv.element) {
      forgetTyped()
      placed = undefined
      marks = sourceMarks(sv.element, changes)
      kinds = (bars || []).map(({ kind }) => kind)
      if (diff) sendLayout(undefined, [])
    } else {
      const { markdown, blocks } = readContent()
      const lineCount = markdown.split(/\r\n|\r|\n/).length
      const known = isLoading() ? changes.filter(({ start }) => start < lineCount) : changes
      // First: it gives to the blocks all their lines
      extendBlocks(blocks, markdown)
      const ranges = diff ? known : changesOfBlocks(blocks, known as FileChange[])
      if (!diff) kinds = (ranges as FileChange[]).map(({ kind }) => kind)
      isWaiting = !!diff && !isLoading() && diff.lineCount !== undefined && diff.lineCount !== lineCount
      if (isWaiting && placed === shown) {
        // The marks followed their blocks: with the lines of the older text, others would be marked
        marks = marks.filter(({ change }) => change !== undefined)
      } else {
        forgetTyped()
        marks = renderedMarks(shown, blocks, markdown, ranges)
        placed = isWaiting ? undefined : shown
      }
      typed = typed.filter(({ element }) => shown.contains(element))
      marks.push(...typed.filter(({ element }) => !isMarked(element)).map(blockMark))
      if (diff) sendLayout(shown, blocks, isLoading() ? undefined : lineCount)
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
    if (!(diff || bars) || shown === sv.element || !shown?.contains(node) || node === shown) return
    const parent = node instanceof Element ? node : node.parentElement
    let element: Element = parent.closest('tr, li') || parent.closest('p, h1, h2, h3, h4, h5, h6')
    if (!shown.contains(element)) {
      element = parent
      while (element.parentElement !== shown) element = element.parentElement
    }
    return element as HTMLElement
  }
  /** The block that is about to change, and its words */
  let before: (Tracked & { words?: Word[] }) | undefined
  const readBefore = () => {
    const element = findTyped()
    const known = typed.find((block) => block.element === element)
    before = element && { ...track([element], shown)[0], words: known ? known.words : readWords(element) }
  }
  const addTyped = (block: typeof typed[0]) => {
    typed.push(block)
    if (!isMarked(block.element)) marks.push(blockMark(block))
    drawLater()
  }
  /** Whether `element` has the start of what was in the block before: the rest is in a new one. */
  const isStart = (element: HTMLElement, words: Word[] = []) => {
    const left = shown.contains(element) ? readWords(element) : []
    return !!left.length && left.length < words.length && left.every(({ text }, i) => text === words[i].text)
  }
  /** Marks at once the block where one types. What is really changed is known after a pause. */
  const markTyped = () => {
    // Vditor may have made new elements
    onMutation(mutations.takeRecords())
    const element = findTyped()
    if (!element) return
    clearTimeout(typedTimer)
    // Nothing is received when the text is as before in the end
    const forget = () => {
      if (isWaiting) {
        typedTimer = window.setTimeout(forget, typedDelay)
        return
      }
      typed = []
      refreshNow()
    }
    typedTimer = window.setTimeout(forget, typedDelay)
    const isKnown = (element: HTMLElement) => typed.some((block) => block.element === element)
    // Enter splits a paragraph: the caret is in its second part
    if (before && before.element !== element && !isKnown(before.element) && isStart(before.element, before.words)) {
      addTyped({ ...before })
    }
    if (!isKnown(element)) addTyped({ ...track([element], shown)[0], words: before?.words })
  }

  /** Finds the words again in the blocks where `nodes` are: the same text was drawn again */
  const forgetWords = (nodes: Node[]) => {
    const redrawn = marks.filter(({ found, block }) => found && nodes.some((node) => block.element.contains(node)))
    if (!redrawn.length) return
    for (const mark of redrawn) mark.found = undefined
    drawLater()
  }

  const onMutation = (all: MutationRecord[]) => {
    const records = isLoading() ? all.filter((record) => !isApart(record)) : all
    if (!records.length) return
    // The buttons of the tables are in the page, but not in the text
    const isButtons = (node: Node) => node instanceof Element && !!node.closest(tableButtons)
    const isText = ({ target, addedNodes }: MutationRecord) =>
      !isButtons(target) && !(addedNodes.length && [...addedNodes].every(isButtons)) && !isDrawn(target)
    if (!records.some(isText)) {
      forgetWords(records.map(({ target }) => target))
      return
    }
    // Before the screen is drawn: otherwise the marks and the spaces would blink at each key
    followBlocks()
    version++
    if (shown && shown !== sv.element) follow([...new Set([...typed, ...(before ? [before] : []), ...marks.flatMap(({ block }) => block || [])])], shown)
    refreshLater()
  }
  const mutations = new MutationObserver(onMutation)
  const openings = new MutationObserver(() => {
    checkOpened()
    // A source moves what follows it in its line, even when the block keeps its height
    drawLater()
  })
  const closeWhenReadOnly = ({ target, currentTarget }: MouseEvent) => {
    const view = currentTarget as HTMLElement
    if (view.getAttribute('contenteditable') === 'false') closeOthers(view, target as Element)
  }
  for (const view of [ir.element, wysiwyg.element]) {
    mutations.observe(view, { childList: true, subtree: true, characterData: true })
    openings.observe(view, { childList: true, subtree: true, attributeFilter: openAttributes })
    // After Vditor
    view.addEventListener('click', closeWhenReadOnly)
    // Before Vditor renders the block again
    view.addEventListener('beforeinput', readBefore)
    view.addEventListener('input', markTyped)
  }
  // A diagram or an image that is loaded, a section that is opened...
  const heights = new WeakMap<Element, number>()
  const sizes = new ResizeObserver((entries) => {
    let isResized = false
    let isView = false
    for (const { target, contentRect: { height } } of entries) {
      if (views.includes(target as HTMLElement)) isView = true
      // Each one is told once when it is added
      else if (heights.has(target) && heights.get(target) !== height) isResized = true
      heights.set(target, height)
    }
    // A block that is opened or a section that is folded: before the screen is drawn
    if (isResized && !isView && known?.view === shown && known.version === version) {
      refresh()
      drawLater()
    } else if (isView || isResized) refreshLater()
  })
  let observed = new Set<Element>()
  const observeBlocks = () => {
    const blocks = new Set<Element>([...views, ...shown.children])
    for (const element of observed) if (!blocks.has(element)) sizes.unobserve(element)
    for (const element of blocks) if (!observed.has(element)) sizes.observe(element)
    observed = blocks
  }
  for (const view of views) sizes.observe(view)
  sv.element.addEventListener('input', refreshLater)
  const onScroll = ({ target }: Event) => {
    if (layer.scrolled(target) || hasLeft()) drawSoon()
  }
  document.addEventListener('scroll', onScroll, true)
  // The caret stays where it is
  layer.content.addEventListener('mousedown', (event) => event.preventDefault())
  layer.content.addEventListener('click', ({ target }) => {
    const bar = (target as Element).closest<HTMLElement>('.vmd-diff-bar')
    if (bar) openChange(bar.dataset.line === undefined ? undefined : Number(bar.dataset.line))
  })
  layer.content.addEventListener('wheel', ({ deltaY }) => shown.scrollBy(0, deltaY), { passive: true })
  const stopListening = listenToMoves(drawLater)
  // An image that is loaded or a section that is opened moves what is below
  document.addEventListener('load', drawLater, true)
  document.addEventListener('toggle', drawLater, true)
  window.addEventListener('resize', drawLater)
  refreshNow = () => {
    refresh()
    // The changes may not have been those of the other side when it was opened
    if (isLeader && canOpen()) tellOpened(true)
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
    openings.disconnect()
    for (const view of [ir.element, wysiwyg.element]) {
      view.removeEventListener('beforeinput', readBefore)
      view.removeEventListener('input', markTyped)
      view.removeEventListener('click', closeWhenReadOnly)
    }
    sizes.disconnect()
    sv.element.removeEventListener('input', refreshLater)
    document.removeEventListener('scroll', onScroll, true)
    stopListening()
    document.removeEventListener('load', drawLater, true)
    document.removeEventListener('toggle', drawLater, true)
    window.removeEventListener('resize', drawLater)
    layer.remove()
    overview.remove()
  }
}
