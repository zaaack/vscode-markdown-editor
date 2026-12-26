/**
 * The editor aligns the columns of a table again when one of its cells changes, so nearly all its
 * lines change in the file. This is not shown in the rendered text: a diff must leave it out.
 */

const fence = /^(?:[ >]|[-*+] |\d+[.)] )*(`{3,}|~{3,})(.*)$/
const separatorCell = /^:?-+:?$/

/** An escaped `|` is a part of the text, even in code. */
const splitCells = (line: string) => line.split(/(?<!\\)\|/)

/** Whether `line` could be the one under the titles of a table */
export function isSeparator(line: string): boolean {
  const cells = splitCells(line.replace(/^[ >]+/, ''))
  if (cells.length < 2) return false
  return cells.every((cell, i) => {
    const text = cell.trim()
    const isOutside = !text && (i === 0 || i === cells.length - 1)
    return isOutside || separatorCell.test(text)
  }) && cells.some((cell) => cell.trim())
}

/** The line without what only aligns its columns. */
function withoutPadding(line: string): string {
  // What is before the first cell tells whether the table is in a list or a quote
  const [, margin, content] = /^([ >]*)(.*)$/.exec(line)!
  const isSeparatorLine = isSeparator(line)
  const cells = splitCells(content).map((cell) => {
    const text = cell.trim()
    return isSeparatorLine ? text.replace(/-+/, '-') : text
  })
  return margin + cells.join('|')
}

/** The same lines, where those of the tables do not depend on the width of their columns. */
export function ignoreTablePadding(lines: string[]): string[] {
  const result = [...lines]
  let openFence = ''
  for (let i = 0; i < lines.length; i++) {
    const [, marks, info] = fence.exec(lines[i]) || []
    if (openFence) {
      if (marks?.startsWith(openFence) && !info.trim()) openFence = ''
      continue
    }
    if (marks && !(marks[0] === '`' && info.includes('`'))) {
      openFence = marks
      continue
    }
    if (!i || !lines[i - 1].includes('|') || !isSeparator(lines[i])) continue
    result[i - 1] = withoutPadding(lines[i - 1])
    for (; i < lines.length && lines[i].includes('|'); i++) result[i] = withoutPadding(lines[i])
    i--
  }
  return result
}
