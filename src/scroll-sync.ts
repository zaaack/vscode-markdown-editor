/**
 * Keeps the editor and the text views of the same file on the same line. The text views are also
 * a relay: the markdown previews follow them, and move them when they are scrolled. VS Code has
 * no API for the previews to follow the editor itself.
 * See https://github.com/microsoft/vscode/issues/354842
 */

import * as vscode from 'vscode'
import { isOpening, isRelay, lastLines, lineOf, placeOf, relayHeight, relayLine, revealLine } from './relay'
import { revealAtTop, topPlaceOf } from './sticky-scroll'

/**
 * How long the moves of a text view are ignored after it was moved from here. VS Code does not
 * tell who moved it, and tells it several times when the scrolling is smooth.
 */
const echoTime = 300

/** Line at the top of the editor of each file, by its path, the last time it was scrolled */
export const topLines = new Map<string, number>()

/** Line at the top of a text view. The decimals are how far it is in a wrapped line. */
function topLineOf(editor: vscode.TextEditor): number | undefined {
  if (isRelay(editor)) return lineOf(editor)
  const place = topPlaceOf(editor)
  return place && place.line + place.character / (editor.document.lineAt(place.line).text.length + 2)
}

function showAtTop(editor: vscode.TextEditor, top: number) {
  if (isRelay(editor)) return revealLine(editor, top)
  const { document } = editor
  const line = Math.min(Math.floor(top), document.lineCount - 1)
  const character = Math.round(Math.min(1, top - line) * document.lineAt(line).text.length)
  revealAtTop(editor, { line, character })
}

export class ScrollSync {
  private _ignoredUntil = 0
  private _wasVisible = true
  /** In a diff, only one of the two sides follows the text views: see `DiffEditor` */
  followsText = () => true
  /** Called when a text view moved the editor to `line`. */
  onFollow = (_line: number, _below?: number) => {}

  constructor(
    private readonly _panel: vscode.WebviewPanel,
    private readonly _uri: vscode.Uri,
    disposables: vscode.Disposable[]
  ) {
    vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => {
      if (!this._isSameFile(textEditor.document) || isOpening(this._uri) || Date.now() < this._ignoredUntil) return
      const line = topLineOf(textEditor)
      // It only shows what it was asked, late
      if (isRelay(textEditor) && line === relayLine(textEditor.document, lastLines.get(this._uri.toString()) || 0)) return
      if (line !== undefined) lastLines.set(this._uri.toString(), line)
      this._showInWebview(line, isRelay(textEditor) ? relayHeight() : undefined)
    }, null, disposables)
    // What is typed in the editor replaces the text of the text views, which may move them
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (this._panel.active && this._isSameFile(document)) this._ignoreMoves()
    }, null, disposables)
    // A hidden editor does not follow
    this._panel.onDidChangeViewState(() => {
      if (this._panel.visible && !this._wasVisible) this._showInWebview(this.topLine())
      this._wasVisible = this._panel.visible
    }, null, disposables)
  }

  /** Line that the text view of the file shows, if there is one on the screen. */
  topLine(): number | undefined {
    // The relay is not there yet
    if (isOpening(this._uri)) return lastLines.get(this._uri.toString()) || 0
    const [editor] = this._textEditors()
    return editor && topLineOf(editor)
  }

  /** The editor was scrolled. It only searches its line when a text view needs it. */
  onScroll() {
    if (this.hasText && this.followsText()) this._panel.webview.postMessage({ command: 'get-line', ...placeOf(this._uri) })
  }

  showInText(line: number) {
    if (!Number.isFinite(line) || line < 0) return
    const editors = this._textEditors()
    lastLines.set(this._uri.toString(), line)
    if (editors.length) this._ignoreMoves()
    for (const editor of editors) showAtTop(editor, line)
  }

  /** Whether a text view of the file is on the screen, and must be on the same line. */
  get hasText(): boolean {
    return this._textEditors().length > 0
  }

  private _ignoreMoves() {
    this._ignoredUntil = Date.now() + echoTime
  }

  /** In a diff, the side of an older version has another uri: its lines are not the same. */
  private _isSameFile({ uri }: vscode.TextDocument) {
    return uri.toString() === this._uri.toString()
  }

  private get _isEnabled() {
    return vscode.workspace.getConfiguration('markdown-editor').get<boolean>('syncScroll') !== false
  }

  private _textEditors(): vscode.TextEditor[] {
    if (!this._isEnabled) return []
    return vscode.window.visibleTextEditors.filter(({ document }) => this._isSameFile(document))
  }

  /** `below` is only for a line that a preview tells: see `followPreview` in the webview. */
  private _showInWebview(line: number | undefined, below?: number) {
    if (line === undefined || !this._isEnabled || !this._panel.visible || !this.followsText()) return
    this._panel.webview.postMessage({ command: 'show-line', line, below, ...placeOf(this._uri) })
    this.onFollow(line, below)
  }
}
