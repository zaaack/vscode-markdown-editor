/**
 * Finds which line of the markdown each rendered block comes from. Lute does not tell it, so
 * the blocks are paired by their text, in order. What has no pair (diagrams that changed too
 * much, comments...) is simply left out: the blocks around it are enough to place it.
 */

interface SourceBlock {
  key: string
  line: number
  /** First line after the block */
  end: number
}
export interface BlockMatch {
  element: HTMLElement
  line: number
  end: number
}

const codeSelector =
  'pre, div[class*="language-"], [data-type="code-block"], [data-type="math-block"], [data-type="html-block"], [data-type="yaml-front-matter"]'
const blockSelector = `h1, h2, h3, h4, h5, h6, p, li, tr, hr, summary, ${codeSelector}`
/** Text that is not in both the source and the rendered block */
const ignoredSelector =
  '.vditor-ir__marker, code[data-html-tag], code[data-type="html-inline"], code[data-type="math-inline"], [data-type="html-entity"], .footnotes-ref, [data-type="footnotes-ref"], .language-math, .katex, style, script'
const nestedSelector = 'ul, ol, p, pre, table, blockquote, div, details'

/** Only the letters and digits: the rest may be markdown syntax. */
const simplify = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 60)

const imageKey = (url: string) => {
  try {
    url = decodeURI(url)
  } catch {
    // Not encoded
  }
  return 'img:' + url.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(-60)
}

const inlineSyntax = new RegExp(
  [
    /(?<ticks>(?<!`)`+(?!`))(?<code>.*?)(?<!`)\k<ticks>(?!`)/,
    /!\[[^\]]*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/,
    /\[\^[^\]]+\]:?/,
    /\[(?<link>(?:[^[\]]|!?\[[^\]]*\](?:\([^)]*\))?)+)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/,
    /<\/?[a-z][a-z\d-]*(?:\s[^<>]*|\/)?>/,
    /\$(?!\s)[^$]+(?<!\s)\$(?!\d)/,
    /&#?[a-z\d]+;/,
    /:[a-z][\w+-]*:/,
  ].map((part) => part.source).join('|'),
  'gi'
)
/** `<br>` becomes a line feed. */
const stripSyntax = (text: string): string =>
  text.replace(inlineSyntax, (...args) => {
    if (/^<br[\s/>]/i.test(args[0])) return '\n'
    const { code, link } = args[args.length - 1]
    return code ?? (link ? stripSyntax(link) : '')
  })

const linePrefix = /^(?:\s*(?:>|[-*+](?=\s)|\d+[.)](?=\s)))*\s*(?:\[[ x]\]\s)?/i

function readSource(lines: string[]): SourceBlock[] {
  const blocks: SourceBlock[] = []
  const add = (key: string, line: number, end = line + 1) => blocks.push({ key, line, end })
  /** Skips to the line after the next one that `isEnd` accepts. */
  const skipTo = (from: number, isEnd: (line: string) => boolean) => {
    while (from < lines.length && !isEnd(lines[from])) from++
    return Math.min(from + 1, lines.length)
  }

  let i = 0
  if (lines[0]?.trim() === '---') {
    const end = skipTo(1, (line) => line.trim() === '---')
    if (lines[end - 1].trim() === '---' && end > 1) i = end
  }
  while (i < lines.length) {
    const start = i++
    const text = lines[start].replace(linePrefix, '').replace(/<!--.*?-->/g, '')
    const fence = text.match(/^(`{3,}|~{3,})(.*)$/)
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      i = skipTo(i, (line) => {
        const mark = line.replace(linePrefix, '').trim()
        return mark.startsWith(fence[1]) && !mark.replaceAll(fence[1][0], '')
      })
      add('code', start, i)
    } else if (text.startsWith('$$')) {
      if (!/^\$\$.*\S.*\$\$\s*$/.test(text)) i = skipTo(i, (line) => line.trimEnd().endsWith('$$'))
      add('math', start, i)
    } else if (text.includes('<!--')) {
      i = skipTo(i, (line) => line.includes('-->'))
    } else if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+\s*)$/.test(lines[start])) {
      const previous = blocks[blocks.length - 1]
      const isUnderline = /^\s*(?:-+|=+)\s*$/.test(lines[start])
      if (isUnderline && previous?.key.startsWith('text:') && previous.line === start - 1) {
        // The line above is a heading
        previous.key = previous.key.replace('text', lines[start].includes('=') ? 'h1' : 'h2')
        previous.end = i
      } else {
        add('hr', start)
      }
    } else {
      const heading = text.match(/^(#{1,6})\s+(.*?)(?:\s*\{#[^}]*\})?\s*$/)
      const shown = stripSyntax(heading ? heading[2] : text)
      // As `firstLine`
      const words = simplify(text.startsWith('|') ? shown : shown.split('\n').find(simplify) || '')
      const image = text.match(/!\[[^\]]*\]\(\s*<?([^\s)>]+)/) || text.match(/<img\s[^>]*?src=["']?([^\s"'>]+)/i)
      if (words) add(`${heading ? 'h' + heading[1].length : 'text'}:${words}`, start)
      else if (image) add(imageKey(image[1]), start)
    }
  }
  return blocks
}

/** First line of text of `element`, without the blocks inside it. */
function firstLine(element: HTMLElement): string {
  const isRow = element.tagName === 'TR'
  let text = ''
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
    node instanceof Element && (node.matches(ignoredSelector) || (!isRow && node.matches(nestedSelector)))
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT
  )
  while (walker.nextNode()) {
    const node = walker.currentNode
    const parts = node.nodeName === 'BR' ? ['', ''] : node.nodeType === 3 ? node.nodeValue.split('\n') : ['']
    for (let i = 0; i < parts.length; i++) {
      if (i && !isRow && simplify(text)) return text
      text += parts[i]
    }
  }
  return text
}

function readRendered(root: HTMLElement): { key: string; element: HTMLElement }[] {
  const blocks: { key: string; element: HTMLElement }[] = []
  let code: HTMLElement
  for (const element of root.querySelectorAll<HTMLElement>(blockSelector)) {
    if (code?.contains(element) || element.closest('#fix-table-ir-wrapper')) continue
    let key: string
    if (element.matches(codeSelector)) {
      code = element
      const type = element.dataset.type
      if (type === 'html-block' || type === 'yaml-front-matter') continue
      key = type === 'math-block' || element.matches('.language-math') ? 'math' : 'code'
    } else if (element.tagName === 'HR') {
      key = 'hr'
    } else {
      const words = simplify(firstLine(element))
      const image = !words && element.tagName === 'P' && element.querySelector('img')
      if (words) key = `${/^H\d$/.test(element.tagName) ? element.tagName.toLowerCase() : 'text'}:${words}`
      else if (image) key = imageKey(image.getAttribute('src') || image.dataset.src || '')
    }
    if (key) blocks.push({ key, element })
  }
  return blocks
}

/** The longest list of `pairs` (sorted by their first index) whose second index only grows. */
function longestGrowing(pairs: [number, number][]): [number, number][] {
  const lasts: number[] = []
  const previous: number[] = []
  pairs.forEach(([, second], index) => {
    let low = 0
    let high = lasts.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (pairs[lasts[middle]][1] < second) low = middle + 1
      else high = middle
    }
    previous[index] = low ? lasts[low - 1] : -1
    lasts[low] = index
  })
  const result: [number, number][] = []
  for (let at = lasts.length ? lasts[lasts.length - 1] : -1; at >= 0; at = previous[at]) result.unshift(pairs[at])
  return result
}

/**
 * Pairs the keys that are as many times in both lists, then does the same between those pairs,
 * where the keys that were repeated too often may now be told apart.
 */
function pairKeys(a: string[], b: string[], aStart = 0, aEnd = a.length, bStart = 0, bEnd = b.length): [number, number][] {
  if (aStart >= aEnd || bStart >= bEnd) return []
  const places = new Map<string, [number[], number[]]>()
  const collect = (keys: string[], start: number, end: number, side: 0 | 1) => {
    for (let i = start; i < end; i++) {
      if (!places.has(keys[i])) places.set(keys[i], [[], []])
      places.get(keys[i])[side].push(i)
    }
  }
  collect(a, aStart, aEnd, 0)
  collect(b, bStart, bEnd, 1)
  const pairs: [number, number][] = []
  for (const [inA, inB] of places.values()) {
    if (inA.length === inB.length) inA.forEach((at, i) => pairs.push([at, inB[i]]))
  }
  const kept = longestGrowing(pairs.sort((x, y) => x[0] - y[0]))
  if (!kept.length) return []
  const result: [number, number][] = []
  let [aFrom, bFrom] = [aStart, bStart]
  for (const [aAt, bAt] of kept) {
    for (const pair of pairKeys(a, b, aFrom, aAt, bFrom, bAt)) result.push(pair)
    result.push([aAt, bAt])
    ;[aFrom, bFrom] = [aAt + 1, bAt + 1]
  }
  for (const pair of pairKeys(a, b, aFrom, aEnd, bFrom, bEnd)) result.push(pair)
  return result
}

/**
 * Adds the rows whose text was not recognized (html, repeated or empty cells...): the others tell
 * where the table is, and each row has its own line.
 */
function addRows(matches: BlockMatch[], root: HTMLElement): BlockMatch[] {
  const lineOf = new Map(matches.map(({ element, line }) => [element, line]))
  const added: BlockMatch[] = []
  for (const table of root.querySelectorAll('table')) {
    const rows = [...table.rows]
    // The line under the header is not a row
    const offsetOf = (index: number) => (index ? index + 1 : 0)
    const starts = new Set(
      rows.flatMap((row, i) => (lineOf.has(row) ? [lineOf.get(row) - offsetOf(i)] : []))
    )
    if (starts.size !== 1) continue
    const [start] = starts
    rows.forEach((element, i) => {
      const line = start + offsetOf(i)
      if (!lineOf.has(element)) added.push({ element, line, end: line + 1 })
    })
  }
  return added.length ? [...matches, ...added].sort((a, b) => a.line - b.line) : matches
}

/** Pairs the blocks shown in `root` with the lines (from 0) of `markdown`, in order. */
function findMatches(markdown: string, root: HTMLElement): BlockMatch[] {
  const lines = markdown.split('\n')
  const source = readSource(lines)
  const rendered = readRendered(root)
  const pairs = pairKeys(source.map(({ key }) => key), rendered.map(({ key }) => key))
  const matches = pairs.map(([from, to], i) => {
    const { element } = rendered[to]
    let { line, end } = source[from]
    if (element.tagName === 'P') while (end < lines.length && lines[end].trim()) end++
    const next = pairs[i + 1]
    return { element, line, end: next ? Math.min(end, source[next[0]].line) : end }
  })
  return addRows(matches, root)
}

/** What Vditor draws from the source of a block: colors of the code, formulas, diagrams... */
const drawnSelector = ['ir', 'wysiwyg']
  .map((mode) => `[data-type]:not([data-type="html-block"]) > .vditor-${mode}__preview[data-render]`).join()

/** Whether only something drawn from the text changed at `node`, later: not the text. */
export function isDrawn(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement
  return !!element?.closest(drawnSelector)
}

/** Whether a long text is being added under what is matched */
let isAdding = false
export const setAdding = (value: boolean) => (isAdding = value)
/** Whether nothing changed in what was matched before */
export const isApart = ({ target, addedNodes, removedNodes }: MutationRecord): boolean =>
  isDrawn(target) || (isAdding && !removedNodes.length && !!addedNodes.length && target instanceof Element && target.matches('.vditor-reset'))

/** The last blocks of each editor: several parts ask for the same ones */
const found = new WeakMap<HTMLElement, { markdown: string; matches: BlockMatch[]; changes: MutationObserver }>()

export function matchBlocks(markdown: string, root: HTMLElement): BlockMatch[] {
  const last = found.get(root)
  const isSame = last?.markdown === markdown && last.changes.takeRecords().every(isApart)
  if (isSame) return last.matches.map((match) => ({ ...match }))
  last?.changes.disconnect()
  const matches = findMatches(markdown, root)
  const changes = new MutationObserver((records) => {
    if (records.every(isApart)) return
    changes.disconnect()
    found.delete(root)
  })
  changes.observe(root, { childList: true, subtree: true, characterData: true })
  found.set(root, { markdown, matches, changes })
  return matches.map((match) => ({ ...match }))
}

/**
 * Finds the blocks of `root` that `matchBlocks` leaves out, but whose source is in the page: html
 * blocks (comments too), link definitions and the front matter. Each one is searched between the
 * blocks of `matches` that are around it.
 */
export function matchRawBlocks(markdown: string, root: HTMLElement, matches: BlockMatch[]): BlockMatch[] {
  const lines = markdown.split('\n')
  const result: BlockMatch[] = []
  const selector = ['html-block', 'link-ref-defs-block', 'yaml-front-matter'].map((type) => `div[data-type="${type}"]`)
  let next = 0
  let from = 0
  for (const element of root.querySelectorAll<HTMLElement>(selector.join())) {
    while (
      next < matches.length &&
      matches[next].element.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING
    ) {
      from = Math.max(from, matches[next++].end)
    }
    if (element.dataset.type === 'yaml-front-matter') {
      // It may have empty lines
      const last = lines.findIndex((text, i) => i > 0 && text.trim() === '---')
      if (lines[0].trim() === '---') result.push({ element, line: 0, end: Math.max(last, 0) + 1 })
      continue
    }
    const raw = (element.querySelector('pre > code') || element).textContent.replace(/\u200b/g, '').trim().split('\n')
    // What is inside the block may be matched too
    let after = next
    while (after < matches.length && element.contains(matches[after].element)) after++
    const limit = matches[after]?.line ?? lines.length
    const first = raw[0].trim()
    // It may be in a list or a quote
    const line = first ? lines.findIndex((text, i) => i >= from && i < limit && text.trim().endsWith(first)) : -1
    if (line < 0) continue
    from = line + raw.length
    result.push({ element, line, end: from })
  }
  return result
}

/** The lines that touch a block are a part of it: rest of a list item, line under the header of a table. */
export function extendBlocks(blocks: BlockMatch[], markdown: string) {
  const lines = markdown.split('\n')
  blocks.forEach((block, i) => {
    const limit = blocks[i + 1]?.line ?? lines.length
    while (block.end < limit && lines[block.end].trim()) block.end++
  })
}

/** All the blocks of `root` whose lines are known, in order. */
export function allBlocks(markdown: string, root: HTMLElement): BlockMatch[] {
  const matches = matchBlocks(markdown, root)
  const blocks = [...matches, ...matchRawBlocks(markdown, root, matches)].sort((a, b) => a.line - b.line)
  extendBlocks(blocks, markdown)
  return blocks
}

/** The smallest of `blocks` that has this line, or the last one before it. */
export function blockAt<T extends { line: number; end: number }>(blocks: T[], line: number): T | undefined {
  const before = blocks.filter((block) => block.line <= line)
  return before.filter(({ end }) => end > line).pop() || before.pop()
}

/** Without the list inside an item: it has its own lines. */
export function boxOf(block: HTMLElement): { top: number; bottom: number } {
  const { top, bottom } = block.getBoundingClientRect()
  const nested = block.tagName === 'LI' && block.querySelector(':scope > ul, :scope > ol')
  return { top, bottom: nested ? nested.getBoundingClientRect().top : bottom }
}

/** Whether the lines of `block` have no place in the text: diagrams, formulas, and code, which scrolls in its own box. */
export const isBoxed = (block: HTMLElement) => block.matches('[data-type="code-block"], [data-type="math-block"]')
