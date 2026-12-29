/**
 * Writes in the document what was typed in the editor. Only what changed is replaced: with the
 * whole text, the extensions that follow places in the file, such as the comments of Sidemark,
 * could not tell where they went.
 */

import * as vscode from 'vscode'
import { compareLines } from './line-diff'

/** `start` to `end` (excluded), in the text before all the changes, becomes `text`. */
export interface TextChange {
  start: number
  end: number
  text: string
}

const isHigh = (text: string, at: number) => /[\uD800-\uDBFF]/.test(text.charAt(at))

/** Without what is the same at both ends. A character made of two parts, as an emoji, is not cut. */
function trim(before: string, { start, end, text }: TextChange): TextChange {
  const size = Math.min(end - start, text.length)
  let first = 0
  while (first < size && before[start + first] === text[first]) first++
  if (first && isHigh(text, first - 1)) first--
  let last = 0
  while (last < size - first && before[end - 1 - last] === text[text.length - 1 - last]) last++
  if (last && isHigh(before, end - last - 1)) last--
  return { start: start + first, end: end - last, text: text.slice(first, text.length - last) }
}

function apply(before: string, changes: TextChange[]): string {
  let at = 0
  let result = ''
  for (const { start, end, text } of changes) {
    result += before.slice(at, start) + text
    at = end
  }
  return result + before.slice(at)
}

/** What to replace in `before` to get `after`, in order. Both have simple line feeds. */
export function changesBetween(before: string, after: string): TextChange[] {
  if (before === after) return []
  const [a, b] = [before, after].map((text) => text.split('\n').map((line) => line + '\n'))
  const starts = [0]
  for (const line of a) starts.push(starts[starts.length - 1] + line.length)
  const changes: TextChange[] = []
  for (const { originalStart, originalEnd, modifiedStart, modifiedEnd } of compareLines(a, b)) {
    let change = trim(before + '\n', {
      start: starts[originalStart], end: starts[originalEnd], text: b.slice(modifiedStart, modifiedEnd).join(''),
    })
    // Whole lines: they are added after the line feed that is before them, and what follows a place
    // at the start of the next line, such as a comment, would stay above them. As when they are
    // typed, they are added before this line feed. The last line of the file has no other one.
    const { start, end, text } = change
    const isWhole = start === end ? text.endsWith('\n') : !text && (before + '\n')[end - 1] === '\n'
    if (end > before.length || (isWhole && before[start - 1] === '\n')) {
      change = { start: start - 1, end: end - 1, text: ('\n' + text).slice(0, -1) }
    }
    const last = changes[changes.length - 1]
    // At the same place, their order would not be sure
    if (last && change.start <= last.end) {
      changes[changes.length - 1] = {
        start: last.start, end: change.end, text: last.text + before.slice(last.end, change.start) + change.text,
      }
    } else if (change.end > change.start || change.text) changes.push(change)
  }
  // The file must have exactly what the editor shows
  return apply(before, changes) === after ? changes : [{ start: 0, end: before.length, text: after }]
}

const withLineFeeds = (text: string) => text.replace(/\r\n?/g, '\n')

async function write(document: vscode.TextDocument, content: string): Promise<boolean> {
  const before = withLineFeeds(document.getText())
  const changes = changesBetween(before, withLineFeeds(content))
  if (!changes.length) return true
  const starts = [0]
  for (let at = before.indexOf('\n'); at >= 0; at = before.indexOf('\n', at + 1)) starts.push(at + 1)
  let line = 0
  /** To call in order */
  const placeOf = (offset: number): [number, number] => {
    while (line + 1 < starts.length && starts[line + 1] <= offset) line++
    return [line, offset - starts[line]]
  }
  const edit = new vscode.WorkspaceEdit()
  for (const { start, end, text } of changes) {
    edit.replace(document.uri, new vscode.Range(...placeOf(start), ...placeOf(end)), text)
  }
  return vscode.workspace.applyEdit(edit)
}

/** What is being written: the next changes are searched once it is in the document */
const pending = new WeakMap<vscode.TextDocument, Promise<void>>()

/** Makes `content` the text of the document. */
export function writeChanges(document: vscode.TextDocument, content: string): Promise<void> {
  const run = async () => {
    // VS Code refuses the changes if the document has changed since they were searched
    if (!(await write(document, content))) await write(document, content)
  }
  const written = (pending.get(document) || Promise.resolve()).then(run, run)
  pending.set(document, written)
  return written
}
