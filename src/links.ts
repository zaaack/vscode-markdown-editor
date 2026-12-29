import * as vscode from 'vscode'
import * as NodePath from 'path'

/** How long an editor may take to open: after this, the user has moved on */
const openTime = 10000

/** Where the last link leads, until the editor of its file is told */
let wanted: { file: string; heading?: string; isSameFile: boolean; until: number } | undefined
const editors = new Set<HeadingFollower>()

/** Tells the editor of a file that the user comes from a link, and to which heading. */
export class HeadingFollower {
  private _isStarted = false

  constructor(
    private readonly _uri: vscode.Uri,
    private readonly _panel: vscode.WebviewPanel,
    disposables: vscode.Disposable[]
  ) {
    editors.add(this)
    disposables.push({ dispose: () => editors.delete(this) })
    _panel.onDidChangeViewState(() => this.show(), null, disposables)
  }

  /** The webview is ready: it did not get what was sent before. */
  start() {
    this._isStarted = true
    this.show()
  }

  show() {
    if (!wanted || !this._isStarted || !this._panel.active || wanted.file !== this._uri.toString()) return
    const { heading, isSameFile, until } = wanted
    wanted = undefined
    if (Date.now() <= until) this._panel.webview.postMessage({ command: 'arrive', heading, isSameFile })
  }
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch (error) {
    // A `%` that is only a character of the name
    return text
  }
}

/** The files that `href` may lead to, the most likely last: the name of a file may have a `#` or a `%`. */
function targetsOf(href: string): { path: string; heading?: string }[] {
  const at = href.lastIndexOf('#')
  const targets: { path: string; heading?: string }[] = [{ path: href }, { path: decode(href) }]
  if (at > 0) {
    const [path, heading] = [href.slice(0, at), href.slice(at + 1)]
    targets.push({ path, heading }, { path: decode(path), heading })
  }
  return targets
}

/** In `file:///my%20file.md#heading`, a `#` or a `%` of the name is always encoded. */
function targetOfUri(href: string): { path: string; heading?: string }[] {
  const [address, heading] = href.split(/#(.*)/s)
  return [{ path: vscode.Uri.parse(address).fsPath, heading }]
}

/**
 * Opens external URIs directly and resolves local links from the Markdown file.
 */
export async function openMarkdownLink(markdownFileUri: vscode.Uri, href: string, showError: (message: string) => void) {
  if (href.startsWith('mdc:')) {
    href = href.slice(4)
    href = href.replace(/^(https?):\/([^\/])/, '$1://$2')
  }
  // `[text](<my file.md>)`
  href = href.replace(/^<(.*)>$/, '$1')

  // The webview goes itself to the headings of its own text
  if (!href || href.startsWith('#')) return

  const isWindowsPath = /^[a-zA-Z]:[\\/]/.test(href)
  const isFileUri = /^file:/i.test(href)
  if (!isWindowsPath && !isFileUri && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.parse(href))
    return
  }

  const folder = NodePath.dirname(markdownFileUri.fsPath)
  let uri: vscode.Uri
  for (const { path, heading } of isFileUri ? targetOfUri(href) : targetsOf(href)) {
    uri = vscode.Uri.file(isWindowsPath || isFileUri ? path : NodePath.resolve(folder, path))
    let fileStat: vscode.FileStat
    try {
      fileStat = await vscode.workspace.fs.stat(uri)
    } catch (error) {
      continue
    }
    if (fileStat.type === vscode.FileType.Directory) {
      await vscode.commands.executeCommand('revealInExplorer', uri)
      return
    }
    const isSameFile = uri.fsPath === markdownFileUri.fsPath
    wanted = { file: uri.toString(), heading, isSameFile, until: Date.now() + openTime }
    await vscode.commands.executeCommand('vscode.open', uri)
    // It may have been open already
    editors.forEach((editor) => editor.show())
    return
  }
  showError(`File not found: ${uri!.fsPath}`)
}

/** The buttons of the mouse that go back and forward, which VS Code does not get from a webview. */
export async function navigate(isBack: boolean) {
  if (vscode.workspace.getConfiguration('workbench.editor').get('mouseBackForwardToNavigate') === false) return
  await vscode.commands.executeCommand(isBack ? 'workbench.action.navigateBack' : 'workbench.action.navigateForward')
}
