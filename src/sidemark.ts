import * as vscode from 'vscode'

const viewType = 'markdown-editor.customEditor'
let told: string | undefined

/**
 * Tells the sidebar of Sidemark which file the active diff shows, or that there is none: VS Code
 * does not. See https://github.com/microsoft/vscode/issues/271526
 */
export function tellSidemark(uri?: vscode.Uri) {
  const name = uri?.toString()
  if (name === told) return
  told = name
  vscode.commands.executeCommand('mrsf.setActiveDocument', ...(uri ? [uri, viewType] : []))
    // Not installed
    .then(undefined, () => {
      if (told === name) told = undefined
    })
}

const sidemarkId = 'wictor.mrsf-vscode'

interface Commentable {
  document: vscode.TextDocument
  panel: vscode.WebviewPanel
}
const editors = new Set<Commentable>()

/** To call for each editor. Then its webview is asked what is selected in it, see `addComment`. */
export function allowComments(document: vscode.TextDocument, panel: vscode.WebviewPanel, disposables: vscode.Disposable[]) {
  const editor = { document, panel }
  editors.add(editor)
  disposables.push({ dispose: () => editors.delete(editor) })
}

/** The command that adds a comment on the selection. It is only shown when Sidemark is installed. */
export function registerCommentCommand(
  subscriptions: vscode.Disposable[],
  /** In a diff, VS Code may tell that neither of the two sides is active: see `usedSide` */
  usedSide: (active?: vscode.WebviewPanel) => vscode.WebviewPanel | undefined
) {
  const tell = () => vscode.commands.executeCommand(
    'setContext', 'markdown-editor.hasSidemark', !!vscode.extensions.getExtension(sidemarkId))
  tell()
  subscriptions.push(
    vscode.extensions.onDidChange(tell),
    vscode.commands.registerCommand('markdown-editor.addComment', () => {
      const active = [...editors].find(({ panel }) => panel.active)?.panel
      const panel = usedSide(active) || active
      panel?.webview.postMessage({ command: 'get-selection' })
    })
  )
}

/** What the webview answers */
interface Selection {
  /** The text where the places are */
  content: string
  place?: Record<'start' | 'end', { line: number; column: number }>
  problem?: 'empty' | 'unknown' | 'older'
}
const problems = {
  empty: 'Select some text to add a comment on it.',
  unknown: 'This selection cannot be found in the file for sure. Select the words around it too, or use the source mode.',
  older: 'Comments can only be added to the current version of the file.',
}

const withoutReturns = (text: string) => text.replace(/\r\n?/g, '\n')

export async function addComment(document: vscode.TextDocument, { content, place, problem }: Selection) {
  if (!place) {
    vscode.window.showWarningMessage(problems[problem || 'unknown'])
    return
  }
  // What was just typed is still being written in the document
  const isSame = () => withoutReturns(document.getText()) === withoutReturns(content)
  for (let i = 0; i < 40 && !isSame(); i++) await new Promise((done) => setTimeout(done, 50))
  if (!isSame()) {
    vscode.window.showWarningMessage('The file has changed. Select the text again to add a comment on it.')
    return
  }
  const { start, end } = place
  try {
    await vscode.commands.executeCommand(
      'mrsf.addInlineComment', document.uri, new vscode.Range(start.line, start.column, end.line, end.column))
  } catch (error) {
    vscode.window.showErrorMessage(`Sidemark could not add the comment: ${error instanceof Error ? error.message : error}`)
  }
}
