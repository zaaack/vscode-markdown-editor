/**
 * Links the two editors that VS Code shows in a diff. It opens one for each version, without
 * telling that they go together (the API for it, `customEditorDiffs`, is only a proposal), so
 * they are recognised by their uri: same path, but an older version is not a plain file.
 */

import * as vscode from 'vscode'
import { alignSides, Layout } from './diff-align'
import { Change, diffLines, linesOf, rangesOf, Side, translateLine } from './line-diff'
import { diffWords } from './word-diff'

/** After an edit, for the side that changed to be measured again */
const measureTime = 250

let channelCount = 0
const editors: DiffEditor[] = []

const isFile = ({ scheme }: vscode.Uri) => scheme === 'file'

/** Whether the document can never be edited, such as the version of a commit. */
export function isReadOnly({ scheme }: vscode.Uri): boolean {
  // Since VS Code 1.72
  const { isWritableFileSystem } = vscode.workspace.fs as any
  return scheme === 'git' || isWritableFileSystem?.call(vscode.workspace.fs, scheme) === false
}

export class DiffEditor {
  private _other: DiffEditor | undefined
  private _side: Side = 'modified'
  private _changes: Change[] = []
  /** The words of each change, where only a part of them differs */
  private _words: ReturnType<typeof diffWords>[] = []
  private _layout: Layout | undefined
  /** How this side shows the text, unless it is read-only */
  private _mode: string | undefined
  /** What the webview has, to only send what changes */
  private _sentSpaces: string | undefined
  private _timer: NodeJS.Timeout | undefined
  /** Name of the direct link between the two webviews */
  private _channel = ''

  constructor(
    private readonly _document: vscode.TextDocument,
    private readonly _panel: vscode.WebviewPanel,
    disposables: vscode.Disposable[]
  ) {
    editors.push(this)
    this._findOther()
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (this._other && document.uri.toString() === this._document.uri.toString()) this._compare()
    }, null, disposables)
    this._panel.onDidChangeViewState(() => {
      if (!this._other) this._findOther()
    }, null, disposables)
    disposables.push({ dispose: () => this._dispose() })
  }

  /** In a diff, VS Code may tell that neither of the two sides is active. */
  get isActive(): boolean {
    return this._panel.active || (!!this._other && this._panel.visible)
  }

  get isInDiff(): boolean {
    return !!this._other
  }

  /** Whether both sides have the same height everywhere. */
  get isAligned(): boolean {
    return !!this._layout && !!this._other?._layout
  }

  /**
   * The webview measured its blocks. `layout` is undefined if it shows the source, and `isLost`
   * tells that it needs its spaces again.
   */
  setLayout(layout?: Layout, isLost?: boolean) {
    if (isLost) this._sentSpaces = undefined
    this._layout = layout
    this._align()
  }

  /** The user scrolled this side to the height `top`, or its spaces changed (`isRealigned`). */
  scrollOtherTo(top: number, isRealigned?: boolean) {
    if (this.isAligned && Number.isFinite(top)) {
      this._other!._panel.webview.postMessage({ command: 'scroll-to', top, isRealigned })
    }
  }

  /** The user chose how this side shows the text: the other one follows. */
  setMode(mode: string) {
    this._mode = mode
    this._other?._followMode()
  }

  private _followMode() {
    const mode = this._other?._mode
    if (mode) this._panel.webview.postMessage({ command: 'set-mode', mode })
  }

  /** The webview is ready: it did not get what was sent before. */
  start() {
    this._followMode()
    this._layout = undefined
    this._sentSpaces = undefined
    this.sendChanges()
  }

  sendChanges() {
    this._panel.webview.postMessage({
      command: 'diff',
      side: this._side,
      ranges: this._other
        ? rangesOf(this._changes, this._side).map((range, i) => {
          const words = this._words[i]?.[this._side]
          return words ? { ...range, words } : range
        })
        : undefined,
    })
  }

  /** The user scrolled this side to `line`. */
  scrollOther(line: number) {
    if (!this._other || !Number.isFinite(line)) return
    this._other._panel.webview.postMessage({
      command: 'show-line',
      line: translateLine(line, this._changes, this._side),
    })
  }

  private _findOther() {
    if (!this._panel.visible) return
    let orphan: DiffEditor | undefined
    // From the last one: the file may also be open in a tab of its own
    for (const editor of [...editors].reverse()) {
      if (editor === this || !editor._panel.visible || !this._isOtherVersion(editor)) continue
      if (editor._other) {
        // Only for a newer view of the same file, opened after its older version
        if (editors.indexOf(this) < editors.indexOf(editor._other)) continue
        orphan = editor._other
        orphan._unlink()
      }
      // VS Code opens the original first
      const isOriginal = !isFile(this._document.uri) &&
        (isFile(editor._document.uri) || editors.indexOf(this) < editors.indexOf(editor))
      this._other = editor
      editor._other = this
      this._channel = editor._channel = `vmd-diff-${Date.now()}-${++channelCount}`
      this._side = isOriginal ? 'original' : 'modified'
      editor._side = isOriginal ? 'modified' : 'original'
      this._followMode()
      editor._followMode()
      this._compare()
      // Two diffs of the same file
      orphan?._findOther()
      return
    }
  }

  private _isOtherVersion({ _document: { uri } }: DiffEditor) {
    const own = this._document.uri
    return uri.fsPath === own.fsPath && uri.toString() !== own.toString() && !(isFile(uri) && isFile(own))
  }

  private _compare() {
    const other = this._other!
    const [original, modified] = this._side === 'original' ? [this, other] : [other, this]
    const [a, b] = [original._document.getText(), modified._document.getText()]
    this._changes = other._changes = diffLines(a, b)
    const [aLines, bLines] = [linesOf(a), linesOf(b)]
    this._words = other._words = this._changes.map((change) => diffWords(aLines, bLines, change))
    this.sendChanges()
    other.sendChanges()
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._align(), measureTime)
  }

  private _align() {
    if (!this._other) return
    const [original, modified] = this._side === 'original' ? [this, this._other] : [this._other, this]
    const spaces = this.isAligned
      ? alignSides(this._changes, original._layout!, modified._layout!)
      : { original: undefined, modified: undefined }
    const isChanged = [original._sendSpaces(spaces.original), modified._sendSpaces(spaces.modified)].includes(true)
    // Each side kept what it shows in place: the original goes back in front of the other one
    if (isChanged && this.isAligned) modified._panel.webview.postMessage({ command: 'get-top' })
  }

  private _sendSpaces(spaces: object | undefined): boolean {
    const sent = JSON.stringify([spaces, this._channel])
    if (sent === this._sentSpaces) return false
    this._sentSpaces = sent
    this._panel.webview.postMessage({ command: 'diff-spaces', spaces, channel: this._channel })
    return true
  }

  private _unlink() {
    clearTimeout(this._timer)
    this._other = undefined
    this._sentSpaces = undefined
    this._changes = []
    this._words = []
    this.sendChanges()
  }

  private _dispose() {
    clearTimeout(this._timer)
    editors.splice(editors.indexOf(this), 1)
    const other = this._other
    this._other = undefined
    other?._unlink()
    other?._findOther()
  }
}
