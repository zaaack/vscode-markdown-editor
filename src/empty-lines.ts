/**
 * Lute, the converter of Vditor, does not keep where the empty lines of a file are: it writes its
 * own ones, mostly in lists, and one letter typed anywhere changed hundreds of lines in a long
 * file. Those of the file are put back where the text around them is still the same.
 */

import { linesOf, samePairs } from './line-diff'
import { isSeparator } from './table-lines'

/** Beyond this many different lines, the ones in the middle are left as Lute writes them, to stay fast. */
const maxDistance = 1000

interface Text {
  /** The lines that are not empty */
  lines: string[]
  /** The same ones, without what only aligns them */
  keys: string[]
  /** The block that each one is in, if nothing can start there */
  inside: string[]
  /** The empty lines before each one, then those at the end */
  gaps: string[][]
}

/** Also those of a quote */
const isEmpty = (line: string) => /^[\s>]*$/.test(line)

const fence = /^(?:[\s>]|[-*+] |\d+[.)] )*(`{3,}(?!.*`)|~{3,}|\$\$)(.*)$/
const marginOf = (line: string) => line.match(/^[\s>]*/)![0]
const item = /^[\s>]*(?:[-*+]|(\d+)[.)])(?:\s|$)/
const underline = /^[\s>]*(?:-+|=+)\s*$/
const start = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)*(?:#{1,6}\s+|\||(?:`{3}|~{3}|<|\$\$).*|\[[^\]]+\]:|(?:=+|(?:-\s*)+|(?:\*\s*){3,}|(?:_\s*){3,})$)?/

/**
 * What a line starts, such as an item or a heading. An empty item may not be one after a text, and a
 * table needs the same number of cells in its first two lines.
 */
function kindOf(line: string): string {
  const cells = line.includes('|') ? line.replace(/^[\s>]*\||\|\s*$/g, '').split('|').length : 0
  if (cells && isSeparator(line)) return `separator ${cells}`
  const [text] = line.match(start)!
  return `${text.replace(/\s/g, '')} ${line.length > text.length} ${cells}`
}

function readText(text: string): Text {
  const allKeys = linesOf(text)
  const result: Text = { lines: [], keys: [], inside: [], gaps: [[]] }
  /** What ends the block of code or the formula that is open */
  let openFence = ''
  /** Whether there is HTML since the last empty line */
  let hasHtml = false
  /** The margins of the lists that are open */
  let lists: string[] = []
  text.split(/\r\n|\r|\n/).forEach((line, i) => {
    const gap = result.gaps[result.gaps.length - 1]
    if (isEmpty(line)) {
      gap.push(line)
      hasHtml = false
      return
    }
    const margin = marginOf(line)
    const [isItem, number] = item.exec(line) || []
    // A number other than 1 only starts a list after an empty line
    const isText = isItem && Number(number || 1) !== 1 && !gap.length && result.lines.length && !lists.includes(margin)
    if (isItem && !isText) lists = [...lists.filter(({ length }) => length < margin.length), margin]
    else if (gap.length) lists = lists.filter(({ length }) => length < margin.length)
    result.lines.push(line)
    result.keys.push(allKeys[i].replace(/^[\s>]+/, (marks) => marks.replace(/\s/g, '')))
    result.inside.push(openFence ? 'code' : hasHtml ? 'html' : isText ? 'text' : '')
    result.gaps.push([])
    if (/^[\s>]*</.test(line)) hasHtml = true
    const [, marks, info] = fence.exec(line) || []
    if (!openFence) openFence = marks || ''
    else if (marks?.startsWith(openFence) && !info.trim()) openFence = ''
  })
  return result
}

const isSameGap = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i])

/** For each line of `to`, the same one in `from`, or -1. */
function pairWith(from: string[], to: string[]): number[] {
  const shortest = Math.min(from.length, to.length)
  let start = 0
  while (start < shortest && from[start] === to[start]) start++
  let end = 0
  while (end < shortest - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++
  const shift = from.length - to.length
  const result = to.map((_, i) => (i < start ? i : i >= to.length - end ? i + shift : -1))
  const pairs = samePairs(from.slice(start, from.length - end), to.slice(start, to.length - end), maxDistance)
  for (const [x, y] of pairs || []) result[y + start] = x + start
  return result
}

/** The lines that only differ by their words are paired too, when as many follow each other. */
function pairChanged(pairs: number[], count: number) {
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i] >= 0) continue
    let end = i
    while (end < pairs.length && pairs[end] < 0) end++
    const before = i ? pairs[i - 1] : -1
    const after = end < pairs.length ? pairs[end] : count
    if (after - before === end - i + 1) for (let j = i; j < end; j++) pairs[j] = before + 1 + j - i
    else i = end
  }
}

/**
 * `written` is what Lute gives for `file`. Returns what corrects its text after a change, or
 * nothing if the empty lines of the file are those of Lute.
 */
export function keepEmptyLines(file: string, written: string): ((markdown: string) => string) | undefined {
  const [own, old] = [readText(file), readText(written)]
  const inFile = pairWith(own.keys, old.keys)
  /** The empty lines of the file, where they are others, by the line of `old` that follows them */
  const wanted = new Map<number, string[]>()
  old.gaps.forEach((gap, i) => {
    const before = i ? inFile[i - 1] : -1
    const after = i < old.lines.length ? inFile[i] : own.lines.length
    const isKnown = (!i || before >= 0) && after === before + 1
    if (isKnown && !isSameGap(gap, own.gaps[after])) wanted.set(i, own.gaps[after])
  })
  if (!wanted.size) return

  return (markdown) => {
    const now = readText(markdown)
    const pairs = pairWith(old.keys, now.keys)
    pairChanged(pairs, old.keys.length)
    /** `i` and `at` may be before the first line, or after the last one. */
    const isLike = (i: number, at: number) => {
      if (i < 0 || at < 0) return i === at
      if (i >= now.lines.length || at >= old.lines.length) return i >= now.lines.length && at >= old.lines.length
      return now.inside[i] === old.inside[at] && (!!now.inside[i] || kindOf(now.lines[i]) === kindOf(old.lines[at]))
    }
    const canKeep = (i: number, at: number) => {
      if (!isLike(i - 1, at - 1) || !isLike(i, at)) return false
      if (i === now.lines.length) return true
      if (i && !wanted.get(at)!.length) {
        // Without an empty line, a text would go on in the list above, and dashes make a heading of it
        const isMoved = [0, 1].some((j) => marginOf(now.lines[i - j]) !== marginOf(old.lines[at - j]))
        if (isMoved || (underline.test(now.lines[i]) && !kindOf(now.lines[i - 1]).startsWith('#'))) return false
      }
      // What a line starts may also depend on the one below it, as for a table
      const isAbove = !now.gaps[i + 1].length
      if (now.lines[i].includes('|')) return isAbove === !old.gaps[at + 1].length && isLike(i + 1, at + 1)
      return !isAbove || isLike(i + 1, at + 1)
    }
    const result: string[] = []
    now.gaps.forEach((gap, i) => {
      const after = i < now.lines.length ? pairs[i] : old.lines.length
      const before = i ? pairs[i - 1] : -1
      const place = [after, before < 0 && i ? -1 : before + 1].find((at) =>
        wanted.has(at) && isSameGap(gap, old.gaps[at]) && canKeep(i, at))
      result.push(...(place === undefined ? gap : wanted.get(place)!))
      if (i < now.lines.length) result.push(now.lines[i])
    })
    return result.join('\n')
  }
}
