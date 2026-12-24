/**
 * Finds the line that is really at the top of a text view, under the headings that VS Code keeps
 * there ("sticky scroll"). VS Code does not take them into account:
 * - its first visible line is hidden behind them;
 * - what is revealed "at the top" is put under the place of the highest number of headings, even
 *   when there are fewer of them.
 */

import * as vscode from 'vscode'

interface Place {
  line: number
  character: number
}

/** VS Code does not tell where it wraps the lines: this is a usual width, for an estimate. */
const usualWidth = 100

/** Lines and levels of the headings, without what looks like one in the code blocks. */
function findHeadings(document: vscode.TextDocument) {
  const headings: { line: number; level: number }[] = []
  let fence = ''
  let isFrontMatter = false
  let isParagraph = false
  for (let line = 0; line < document.lineCount; line++) {
    const { text } = document.lineAt(line)
    if (line === 0 && /^---\s*$/.test(text)) {
      isFrontMatter = true
      continue
    }
    if (isFrontMatter) {
      isFrontMatter = !/^(---|\.\.\.)\s*$/.test(text)
      continue
    }
    const [, marks = '', info = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text) || []
    if (fence) {
      if (marks.startsWith(fence) && !info.trim()) fence = ''
      continue
    }
    if (marks && !(marks[0] === '`' && info.includes('`'))) {
      fence = marks
      isParagraph = false
      continue
    }
    const [, sharps] = /^ {0,3}(#{1,6})(?:\s|$)/.exec(text) || []
    const [, underline] = /^ {0,3}(=+|-+)\s*$/.exec(text) || []
    if (sharps) headings.push({ line, level: sharps.length })
    else if (underline && isParagraph) headings.push({ line: line - 1, level: underline[0] === '=' ? 1 : 2 })
    isParagraph = !sharps && !underline && /^ {0,3}[^\s>|]/.test(text) && !/^ {0,3}([-*+]|\d+[.)])\s/.test(text)
  }
  return headings
}

const known = new WeakMap<vscode.TextDocument, { version: number; headings: ReturnType<typeof findHeadings> }>()

function headingsOf(document: vscode.TextDocument) {
  let last = known.get(document)
  if (last?.version !== document.version) {
    last = { version: document.version, headings: findHeadings(document) }
    known.set(document, last)
  }
  return last!.headings
}

/** How many headings hold `line`: a heading of the same level or above ends the one before. */
function countHeadings(document: vscode.TextDocument, line: number): number {
  let levels: number[] = []
  for (const heading of headingsOf(document)) {
    if (heading.line > line) break
    levels = levels.filter((level) => level < heading.level)
    // A heading does not hold itself
    if (heading.line < line) levels.push(heading.level)
  }
  return levels.length
}

function layoutOf({ document, viewColumn }: vscode.TextEditor) {
  const editor = vscode.workspace.getConfiguration('editor', document)
  const diff = vscode.workspace.getConfiguration('diffEditor', document)
  // The two sides of a diff are not in a column by themselves
  const isDiff = viewColumn === undefined
  const isSticky =
    editor.get('stickyScroll.enabled', false) && !(isDiff && diff.get('hideUnchangedRegions.enabled', false))
  const maxHeadings = isSticky ? editor.get('stickyScroll.maxLineCount', 5) : 0

  const diffWrap = isDiff ? diff.get('wordWrap', 'inherit') : 'inherit'
  const wrap = diffWrap === 'inherit' ? editor.get('wordWrap', 'off') : diffWrap
  const column = editor.get('wordWrapColumn', 80)
  const widths: Record<string, number> = {
    on: usualWidth,
    wordWrapColumn: column,
    bounded: Math.min(column, usualWidth),
  }
  return {
    maxHeadings,
    /** Rows that VS Code leaves above what it reveals "at the top" */
    rowsAbove: Math.max(maxHeadings, editor.get('cursorSurroundingLines', 0)),
    width: widths[wrap] ?? Infinity,
  }
}

/** The place `rows` rows below: a wrapped line has several ones. */
function moveDown(document: vscode.TextDocument, { line, character }: Place, rows: number, width: number): Place {
  for (; rows > 0; rows--) {
    if (character + width < document.lineAt(line).text.length) character += width
    else if (line + 1 < document.lineCount) [line, character] = [line + 1, 0]
    else break
  }
  return { line, character }
}

/** First place that is not hidden by the headings. */
export function topPlaceOf(editor: vscode.TextEditor): Place | undefined {
  const { document, visibleRanges } = editor
  if (!visibleRanges.length || visibleRanges[0].start.line >= document.lineCount) return undefined
  const { maxHeadings, width } = layoutOf(editor)
  const { line, character } = visibleRanges[0].start
  let place = { line, character }
  for (let rows = 0; rows < maxHeadings && countHeadings(document, place.line) > rows; rows++) {
    place = moveDown(document, place, 1, width)
  }
  return place
}

/** Shows `place` right under the headings. */
export function revealAtTop(editor: vscode.TextEditor, place: Place) {
  const { document } = editor
  const { maxHeadings, rowsAbove, width } = layoutOf(editor)
  const headings = Math.min(maxHeadings, countHeadings(document, place.line))
  const { line, character } = moveDown(document, place, rowsAbove - headings, width)
  editor.revealRange(
    new vscode.Range(line, character, line + 1, 0),
    vscode.TextEditorRevealType.AtTop
  )
}

/** How many headings the markdown editor keeps at its top: as the text views, unless it is set. */
export function maxStickyHeadings(uri: vscode.Uri): number {
  const editor = vscode.workspace.getConfiguration('editor', { uri, languageId: 'markdown' })
  const choice = vscode.workspace.getConfiguration('markdown-editor').get<string>('stickyScroll', 'auto')
  const isSticky = choice === 'auto' ? editor.get('stickyScroll.enabled', false) : choice === 'on'
  return isSticky ? editor.get('stickyScroll.maxLineCount', 5) : 0
}
