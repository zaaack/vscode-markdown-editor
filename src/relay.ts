/**
 * The relay: a tiny text view of the file, under the markdown editor. The markdown previews only
 * follow the text views: this one passes the scrolling on, in both directions (`ScrollSync`).
 * Temporary: to be removed once the previews can follow a custom editor, see
 * https://github.com/microsoft/vscode/issues/354842
 */

import * as vscode from 'vscode'
import { hasTabGroups, Tab, tabGroups } from './tab-groups'

const viewType = 'markdown-editor.customEditor'

/** With the tab and the path above the text, this leaves one line. More lines would be less exact. */
const defaultHeight = 80

interface Layout {
  size?: number
  groups?: Layout[]
}

const run = (command: string, ...args: any[]): Thenable<any> => vscode.commands.executeCommand(command, ...args)

/** The tab of the relay of each file */
const relays = new Map<string, Tab>()
/** The relays found when VS Code started, until their file is really open */
const restored = new Set<string>()
/** The files of the relays, for the next start of VS Code */
const storageKey = 'relays'
let storage: vscode.Memento
const save = () => storage.update(storageKey, [...relays.keys()])

/** The file whose relay is being opened: its first place is not a move of the user */
let opening: string | undefined
export const isOpening = (uri: vscode.Uri): boolean => opening === uri.toString()

const allTabs = () => tabGroups().all.flatMap((group) => group.tabs)
const isEditorOf = ({ input }: Tab, uri: string) => input?.viewType === viewType && input.uri?.toString() === uri

/** The file whose diff is shown in the group `column`, and whether an editor of `uri` is open */
interface Diffs {
  fileIn(column: number): vscode.Uri | undefined
  isOpen(uri: string): boolean
  /** Asks the line that the editor of `uri` shows, for the text views */
  askLine(uri: string): void
}
let diffs: Diffs

/** The file that the active tab shows in Markdown Editor. VS Code does not tell it for a diff. */
function activeFile(): vscode.Uri | undefined {
  const { activeTab, viewColumn } = tabGroups().activeTabGroup
  return activeTab?.input?.viewType === viewType ? activeTab.input.uri : diffs.fileIn(viewColumn)
}

export function isRelay({ document, viewColumn }: vscode.TextEditor): boolean {
  const tab = relays.get(document.uri.toString())
  return !!tab && tab.group.viewColumn === viewColumn
}

const relayOf = (uri: string) =>
  vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === uri && isRelay(editor))

/** Also how much lower than the editor a preview ends */
export const relayHeight = () =>
  vscode.workspace.getConfiguration('markdown-editor').get<number>('previewSyncHeight') || defaultHeight

/** Height of the path of the file, which VS Code shows above an editor but not above a preview */
const breadcrumbs = 22

/**
 * For the messages about lines, when a relay is there: the same text is then at the same height on the
 * screen in the editor and in the preview, which starts `above` pixels higher.
 */
export function placeOf(uri: vscode.Uri): { above: number } | undefined {
  if (!relayOf(uri.toString())) return undefined
  const isShown = vscode.workspace.getConfiguration('breadcrumbs').get('enabled', true)
  return { above: isShown ? breadcrumbs : 0 }
}

/** The first line that the relay shows: it has room for one. */
export const lineOf = ({ visibleRanges }: vscode.TextEditor): number | undefined => visibleRanges[0]?.start.line

/**
 * The line that the relay shows for the place `top` of the editor. Not an empty one: it has no width,
 * and a preview may not find where the text view is in it.
 */
export function relayLine(document: vscode.TextDocument, top: number): number {
  const { lineCount } = document
  const first = Math.max(0, Math.min(Math.round(top), lineCount - 1))
  let line = first
  while (line < lineCount && !document.lineAt(line).text.trim()) line++
  return line < lineCount ? line : first
}

/** The previews put the first line of a text view at their top. */
export function revealLine(editor: vscode.TextEditor, top: number) {
  const line = relayLine(editor.document, top)
  editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter)
}

const wait = (delay: number) => new Promise((resolve) => setTimeout(resolve, delay))

/**
 * Shows each line of the active relay on one row: its number is then all there is to tell. The
 * command does the same as the menu View > Word Wrap.
 */
async function unwrap(uri: vscode.Uri) {
  const editor = relayOf(uri.toString())
  if (!editor) return
  const { document } = editor
  let longest = 0
  for (let line = 1; line < document.lineCount; line++) {
    if (document.lineAt(line).text.length > document.lineAt(longest).text.length) longest = line
  }
  revealLine(editor, longest)
  await wait(80)
  const { start, end } = editor.visibleRanges[0] || {}
  const isWrapped = start?.line === longest && end.line === longest && end.character < document.lineAt(longest).text.length
  if (isWrapped) await run('editor.action.toggleWordWrap')
}

/** The groups, in the order of the view columns, with those they share their height with */
function leavesOf(layout: Layout): { leaf: Layout; siblings: Layout[] }[] {
  return (layout.groups || []).flatMap((child) =>
    child.groups ? leavesOf(child) : [{ leaf: child, siblings: layout.groups! }]
  )
}

async function resize(column: number, height: number) {
  const layout: Layout = await run('vscode.getEditorLayout')
  const { leaf, siblings } = leavesOf(layout)[column - 1] || {}
  const above = siblings && siblings[siblings.indexOf(leaf!) - 1]
  if (!leaf?.size || !above?.size) return
  above.size += leaf.size - height
  leaf.size = height
  await run('vscode.setEditorLayout', layout)
}

async function open() {
  const uri = activeFile()
  if (!uri) {
    vscode.window.showInformationMessage('Open a markdown file with Markdown Editor first.')
    return
  }
  const column = tabGroups().activeTabGroup.viewColumn + 1
  await run('workbench.action.newGroupBelow')
  await showIn(column, uri)
  // The other files do not open in it
  await run('workbench.action.lockEditorGroup')
  await resize(column, relayHeight())
  await unwrap(uri)
  await run('workbench.action.focusAboveGroup')
  started(uri)
}

/** It takes the focus, as the previews switch files with the active text view. */
async function showIn(column: number, uri: vscode.Uri) {
  opening = uri.toString()
  const line = Math.floor(lastLines.get(opening) || 0)
  const selection = line ? new vscode.Range(line, 0, line, 0) : undefined
  await vscode.window.showTextDocument(uri, { viewColumn: column, preview: false, selection })
  // Not in the order of the columns
  const tab = tabGroups().all.find(({ viewColumn }) => viewColumn === column)?.activeTab
  if (tab) relays.set(uri.toString(), tab)
  save()
}

/** The text goes to the line of the editor, and not the other way round. */
async function started(uri: vscode.Uri) {
  const editor = relayOf(uri.toString())
  if (editor) {
    revealLine(editor, lastLines.get(uri.toString()) || 0)
    await wait(50)
  }
  diffs.askLine(uri.toString())
  setTimeout(() => {
    if (isOpening(uri)) opening = undefined
  }, 300)
}

/** The last line of each file, where a preview that switches files starts */
export const lastLines = new Map<string, number>()

let isFollowing = false

/** Tells the line again to a preview that was still loading its new file. */
function remind(uri: vscode.Uri) {
  const editor = relayOf(uri.toString())
  const line = Math.round(lastLines.get(uri.toString()) || 0)
  if (opening || !editor || !line || line >= editor.document.lineCount) return
  // It must move to be told, but the editor stays where it is
  opening = uri.toString()
  revealLine(editor, line - 1)
  setTimeout(() => started(uri), 100)
}

/** Another file is shown above a relay: the relay switches to it too. */
async function follow() {
  const uri = activeFile()
  if (isFollowing || opening || !uri || relays.has(uri.toString())) return
  const column = tabGroups().activeTabGroup.viewColumn + 1
  const [old, tab] = [...relays].find(([, { group }]) => group.viewColumn === column) || []
  if (!old) return
  isFollowing = true
  try {
    await showIn(column, uri)
    await unwrap(uri)
    relays.delete(old)
    restored.delete(old)
    save()
    if (tab && allTabs().includes(tab)) await tabGroups().close(tab, true)
    await run('workbench.action.focusAboveGroup')
    started(uri)
    for (const delay of [800, 2000]) setTimeout(() => remind(uri), delay)
  } finally {
    isFollowing = false
    // The user may have switched files again
    setTimeout(updateRelays, 350)
  }
}

/** VS Code opens the relays again when it starts, as any text view. */
function restore() {
  for (const uri of storage.get<string[]>(storageKey, [])) {
    const group = tabGroups().all.find(({ tabs, viewColumn }) =>
      viewColumn > 1 && tabs.length === 1 && !tabs[0].input?.viewType && tabs[0].input?.uri?.toString() === uri)
    if (!group) continue
    relays.set(uri, group.tabs[0])
    restored.add(uri)
  }
  save()
}

async function close(uri: string) {
  const tab = relays.get(uri)
  relays.delete(uri)
  restored.delete(uri)
  save()
  if (tab && allTabs().includes(tab)) await tabGroups().close(tab, true)
}

let isDiffShown = false

/** The tabs changed, or the editors that are shown together in a diff. */
function updateRelays() {
  const { activeTab, viewColumn } = tabGroups().activeTabGroup
  const isDiff = !activeTab?.input && !!diffs.fileIn(viewColumn)
  // For the button
  if (isDiff !== isDiffShown) run('setContext', 'markdown-editor.isDiffActive', (isDiffShown = isDiff))
  follow()
  if (isFollowing) return
  const tabs = allTabs()
  for (const [uri, tab] of relays) {
    const isOpen = tabs.some((other) => isEditorOf(other, uri)) || diffs.isOpen(uri)
    if (isOpen) restored.delete(uri)
    // Closed by the user, or left alone
    if (!tabs.includes(tab) || !(isOpen || restored.has(uri))) close(uri)
  }
}

const command = 'markdown-editor.togglePreviewSync'

export function registerRelay(context: vscode.ExtensionContext, shownDiffs: Diffs & { onPair: () => void }) {
  if (!hasTabGroups()) {
    const explain = () => vscode.window.showInformationMessage('This needs VS Code 1.67 or later.')
    context.subscriptions.push(vscode.commands.registerCommand(command, explain))
    return
  }
  diffs = shownDiffs
  shownDiffs.onPair = updateRelays
  storage = context.workspaceState
  restore()
  context.subscriptions.push(
    vscode.commands.registerCommand(command, async () => {
      const uri = activeFile()?.toString()
      if (uri && relays.has(uri)) await close(uri)
      else await open()
    }),
    tabGroups().onDidChangeTabs(updateRelays),
    tabGroups().onDidChangeTabGroups(updateRelays)
  )
}
