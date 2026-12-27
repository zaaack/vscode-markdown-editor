/**
 * Runs the scripts that other extensions add to the markdown preview of VS Code, such as the one of
 * Sidemark that shows the comments. They get what they need from the page in the same way as in the
 * preview: from the elements that their markdown-it plugin adds to it. See preview-page.ts of the
 * webview, which keeps them apart from the text.
 */

import * as vscode from 'vscode'

/** VS Code does not tell when a plugin has something else to show: it is asked again */
const askDelay = 500
/** After a change of the text, for the plugins to follow it */
const changeDelay = 150

interface Files {
  scripts: string[]
  styles: string[]
}

async function readFiles(): Promise<Files> {
  const wanted = vscode.workspace.getConfiguration('markdown-editor').get<string[]>('previewExtensions') || []
  const files: Files = { scripts: [], styles: [] }
  for (const id of wanted) {
    const extension = vscode.extensions.getExtension(id)
    if (!extension) continue
    const { 'markdown.previewScripts': scripts, 'markdown.previewStyles': styles } =
      extension.packageJSON.contributes || {}
    const read = async (path: string) => {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extension.extensionUri, path))
      return Buffer.from(bytes).toString('utf8')
    }
    try {
      const all = await Promise.all([scripts, styles].map((paths = []) => Promise.all((paths as string[]).map(read))))
      files.scripts.push(...all[0])
      files.styles.push(...all[1])
    } catch (error) {
      console.warn(`No preview scripts of ${id}`, error)
    }
  }
  return files
}

export class PreviewScripts {
  private _timer: NodeJS.Timeout | undefined
  private _isDisposed = false
  private _isAsking = false
  /** What the webview has */
  private _sent: { html: string; text: string } | undefined
  private _changeTimer: NodeJS.Timeout | undefined

  constructor(
    private readonly _document: vscode.TextDocument,
    private readonly _panel: vscode.WebviewPanel,
    /** Told whether something is shown, next to the text */
    private readonly _onShown: (isShown: boolean) => void,
    disposables: vscode.Disposable[]
  ) {
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (!this._timer || document.uri.toString() !== _document.uri.toString()) return
      clearTimeout(this._changeTimer)
      this._changeTimer = setTimeout(() => {
        this._changeTimer = undefined
        this._ask()
      }, changeDelay)
    }, null, disposables)
    disposables.push({
      dispose: () => {
        this._isDisposed = true
        clearInterval(this._timer)
        clearTimeout(this._changeTimer)
      },
    })
  }

  /** The webview is ready: it did not get what was sent before. */
  async start() {
    clearInterval(this._timer)
    this._sent = undefined
    if (this._document.uri.scheme !== 'file') return
    const files = await readFiles()
    if (this._isDisposed || !files.scripts.length) return
    this._panel.webview.postMessage({ command: 'preview-scripts', ...files })
    clearInterval(this._timer)
    this._timer = setInterval(() => this._ask(), askDelay)
    await this._ask()
  }

  private async _ask() {
    if (this._isAsking || this._changeTimer || !this._panel.visible) return
    this._isAsking = true
    try {
      // With the text whose lines it is about: the one of the webview may already be another one
      const text = this._document.getText()
      const html = await this._render()
      if (this._isDisposed || this._changeTimer) return
      if (html === this._sent?.html && text === this._sent.text) return
      this._sent = { html, text }
      this._panel.webview.postMessage({ command: 'preview-data', html, text })
      this._onShown(/<\w/.test(html))
    } catch (error) {
      // The markdown extension of VS Code is disabled
      console.warn('No preview data', error)
      clearInterval(this._timer)
    } finally {
      this._isAsking = false
    }
  }

  /** What the plugins add to the preview of the file. Without its text, which is of no use here. */
  private async _render(): Promise<string> {
    const { uri } = this._document
    // Without a version, VS Code does not keep this empty text for the real preview
    const empty = { uri, version: -1, getText: () => '' }
    const html = await vscode.commands.executeCommand<string>('markdown.api.render', empty)
    // Sidemark cannot mark the words, as it does not have them: it must always show its icon. See
    // sidemark-words.ts, which marks them if the user wants it
    return (html || '').replace('data-inline-highlights="true"', 'data-inline-highlights="false" data-vmd-words="true"')
  }
}
