/**
 * Links the two editors that VS Code shows in a diff. It opens one for each version, without
 * telling that they go together (the API for it, `customEditorDiffs`, is only a proposal), so
 * they are recognised by their uri: same path, but an older version is not a plain file.
 */

import * as vscode from 'vscode'
import { alignSides, Layout } from './diff-align'
import { emptyLinesOf } from './empty-changes'
import { Change, diffLines, linesOf, rangesOf, Side, translateLine } from './line-diff'
import { placeOf } from './relay'
import { ScrollSync, topLines } from './scroll-sync'
import { tellSidemark } from './sidemark'
import { diffWords } from './word-diff'

/** After an edit, for the side that changed to be measured again */
const measureTime = 250
/** How long to wait at most for the other side to open the same block */
const openTime = 500
/** How long to wait at most for a side to measure the text that was compared, after an edit */
const textTime = 1500

/** How long to wait at most for VS Code to open the two sides of a diff */
const openDiffTime = 30000

let channelCount = 0
let useCount = 0
/** The change to show in a diff that is about to open. `known` are the editors that were there before. */
let wanted: { original: string; modified: string; line: number; known: DiffEditor[]; until: number } | undefined
const editors: DiffEditor[] = []

const isFile = ({ scheme }: vscode.Uri) => scheme === 'file'

/** Whether the document can never be edited, such as the version of a commit. */
export function isReadOnly({ scheme }: vscode.Uri): boolean {
  // Since VS Code 1.72
  const { isWritableFileSystem } = vscode.workspace.fs as any
  return scheme === 'git' || isWritableFileSystem?.call(vscode.workspace.fs, scheme) === false
}

let pairTimer: NodeJS.Timeout | undefined
function updatePairs() {
  DiffEditor.pair([...editors])
  followShownDiff()
  DiffEditor.onPair()
}

/** The newer versions of the diffs that are on the screen */
let shownDiffs: DiffEditor[] = []
let activeDiff: DiffEditor | undefined

function followShownDiff() {
  const previous = shownDiffs
  shownDiffs = editors.filter((editor) => editor.isShownDiff)
  // VS Code may tell that none is active: the one that just appeared, or the last one that was
  activeDiff = shownDiffs.find((editor) => editor.isFocused) ||
    [...shownDiffs].reverse().find((editor) => !previous.includes(editor)) ||
    shownDiffs.find((editor) => editor === activeDiff) || shownDiffs[shownDiffs.length - 1]
  tellSidemark(activeDiff?.uri)
}

/** The side of the active diff, or of the one of `active`, that the user used last. Undefined if it is not a diff. */
export function usedSide(active?: vscode.WebviewPanel): vscode.WebviewPanel | undefined {
  return (active ? editors.find((editor) => editor.isIn(active)) : activeDiff)?.usedSide
}

/** Shows a line of the file, counted from 0, in its editor, and puts the caret in it. */
export function showLine(uri: vscode.Uri, line: number) {
  // The last one first: the file may be open in a tab and in a diff
  const open = editors.filter((editor) => editor.uri.toString() === uri.toString()).reverse()
  const shown = open.find((editor) => editor.isShownAlone) || open.find((editor) => editor.isActive) || open[0]
  shown?.showLine(line)
}

export class DiffEditor {
  private _other: DiffEditor | undefined
  private _side: Side = 'modified'
  private _changes: Change[] = []
  /** The words of each change, where only a part of them differs */
  private _words: ReturnType<typeof diffWords>[] = []
  /** The empty lines of each change, in this side */
  private _emptyLines: ReturnType<typeof emptyLinesOf>[] = []
  private _layout: Layout | undefined
  /** The last block opened or section folded, in any side, when it was measured */
  private _step = 0
  private _openTimer: NodeJS.Timeout | undefined
  /** How many lines the text had when it was measured, and when it was compared */
  private _measuredLines: number | undefined
  private _comparedLines = 0
  private _textTimer: NodeJS.Timeout | undefined
  /** How this side shows the text, unless it is read-only */
  private _mode: string | undefined
  /** This side shows at least the beginning of its text */
  hasBeginning = false
  /** What the webview has, to only send what changes */
  private _sentSpaces: string | undefined
  private _timer: NodeJS.Timeout | undefined
  /** Name of the direct link between the two webviews */
  private _channel = ''
  /** The webview gets the messages */
  private _isStarted = false
  /** Something is shown between the line numbers and the text, such as the comments of Sidemark */
  private _hasGutter = false
  /** The webview keeps the same room as the other side */
  private _sentGutter = false
  /** Grows each time the user goes to a side of a diff */
  private _usedAt = 0
  /** A line of the change to show, until the webview is ready */
  private _wantedLine: number | undefined
  /** It opens on a change, and not where the file was */
  private _isOnChange = false

  constructor(
    private readonly _document: vscode.TextDocument,
    private readonly _panel: vscode.WebviewPanel,
    private readonly _scrollSync: ScrollSync,
    disposables: vscode.Disposable[]
  ) {
    editors.push(this)
    _scrollSync.followsText = () => !this._other || this._textSide === this
    // When the sides are aligned, the webview moves the other one itself, to the same height
    _scrollSync.onFollow = (line, below) => {
      if (!this.isAligned) this._scrollOther(line, below)
    }
    updatePairs()
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (this._other && document.uri.toString() === this._document.uri.toString()) this._compare()
    }, null, disposables)
    this._panel.onDidChangeViewState(() => {
      // VS Code tells it for each editor in turn: once it has told all
      clearTimeout(pairTimer)
      pairTimer = setTimeout(updatePairs)
    }, null, disposables)
    disposables.push({ dispose: () => this._dispose() })
  }

  /** Called when the editors that are shown, or shown together, may have changed */
  static onPair = () => {}

  /** The file whose diff is shown in the group `column`, if there is one. */
  static fileIn(column: number): vscode.Uri | undefined {
    return editors.find(({ _other, _panel, _document: { uri } }) =>
      _other && _panel.visible && _panel.viewColumn === column && isFile(uri))?._document.uri
  }

  /** Whether the file is open, alone or in a diff. */
  static isOpen(uri: string): boolean {
    return editors.some(({ _document }) => _document.uri.toString() === uri)
  }

  /** Asks the line that the editor of the file shows, even if the user did not scroll it. */
  static askLine(uri: string) {
    for (const { _document, _panel } of editors) {
      if (_document.uri.toString() !== uri || !_panel.visible) continue
      _panel.webview.postMessage({ command: 'get-line', isForced: true, ...placeOf(_document.uri) })
    }
  }

  /** In a diff, VS Code may tell that neither of the two sides is active. */
  get isActive(): boolean {
    return this._panel.active || (!!this._other && this._panel.visible)
  }

  get uri(): vscode.Uri {
    return this._document.uri
  }

  /** Active in a tab of its own. */
  get isShownAlone(): boolean {
    return this._panel.active && !this._other
  }

  /** Whether it is the newer version of a diff that is on the screen. */
  get isShownDiff(): boolean {
    return !!this._other && this._side === 'modified' && this._panel.visible
  }

  /** Whether VS Code tells that one of the two sides is active. */
  get isFocused(): boolean {
    return this._panel.active || !!this._other?._panel.active
  }

  isIn(panel: vscode.WebviewPanel): boolean {
    return this._panel === panel
  }

  /** The user goes to this side. */
  setUsed() {
    this._usedAt = ++useCount
  }

  /** The file, until the user goes to one of them */
  get usedSide(): vscode.WebviewPanel | undefined {
    if (!this._other) return undefined
    const [first, second] = isFile(this._document.uri) ? [this, this._other] : [this._other, this]
    return (second._usedAt > first._usedAt ? second : first)._panel
  }

  /** The lines are as long in both sides: the same text then has the same height. */
  setGutter(hasGutter: boolean) {
    this._hasGutter = hasGutter
    this._other?._sendGutter()
  }

  private _sendGutter() {
    const isShown = !!this._other?._hasGutter
    if (isShown === this._sentGutter) return
    this._sentGutter = isShown
    this._panel.webview.postMessage({ command: 'other-gutter', isShown })
  }

  get isInDiff(): boolean {
    return !!this._other
  }

  /** The text of the older version that is shown beside the file, if it is one that shows comments. */
  get olderText(): string | undefined {
    const older = this._side === 'modified' ? this._other?._document : undefined
    return older?.uri.scheme === 'git' ? older.getText() : undefined
  }

  /** Whether both sides have the same height everywhere. */
  get isAligned(): boolean {
    return !!this._layout && !!this._other?._layout
  }

  /**
   * The webview measured its blocks. `layout` is undefined if it shows the source, and `isLost`
   * tells that it needs its spaces again. `step` is the number of the last block that was opened
   * or section that was folded. `lineCount` is undefined while the text is loading.
   */
  setLayout(layout?: Layout, isLost?: boolean, step = 0, lineCount?: number) {
    if (isLost) this._sentSpaces = undefined
    this._layout = layout
    this._step = step
    this._measuredLines = lineCount
    if (!this._other) return
    clearTimeout(this._openTimer)
    clearTimeout(this._other._openTimer)
    // Before the other side has done the same, a space would be added for nothing
    if (this.isAligned && step !== this._other._step) {
      this._openTimer = setTimeout(() => this._align(), openTime)
    } else this._align()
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

  /** The user folded a section, opened a block... in this side, and the two webviews are not linked. */
  tellOther(message: object) {
    this._other?._panel.webview.postMessage(message)
  }

  private _followMode() {
    const mode = this._other?._mode
    if (mode) this._panel.webview.postMessage({ command: 'set-mode', mode })
  }

  /**
   * This side shows the beginning of its text. Loading the rest of a long file may block both
   * sides: they only do it once each of them shows something.
   */
  showBeginning() {
    this.hasBeginning = true
    if (this._other && !this._other.hasBeginning) return
    for (const side of [this, this._other]) side?._panel.webview.postMessage({ command: 'load' })
  }

  /**
   * The line where this side opens, or undefined for the start of the text. Both sides of a diff
   * open on the same text: the one of the text view, or where the file was the last time.
   */
  startLine(): number | undefined {
    const other = this._other
    if (!other) return this._scrollSync.topLine()
    if (this._isOnChange || other._isOnChange) return
    const file = this._side === 'modified' ? this : other
    const side = this._textSide || file
    const { uri } = side._document
    const line = side._scrollSync.topLine() ?? (isFile(uri) ? topLines.get(uri.fsPath) : undefined)
    if (!line) return
    return side === this ? line : translateLine(line, this._changes, side._side)
  }

  /** The user, or a button, moved this side to `line`. */
  setLastLine(line: number) {
    if (!isFile(this._document.uri) || !Number.isFinite(line)) return
    this._isOnChange = false
    topLines.set(this._document.uri.fsPath, line)
  }

  /** The webview is ready: it did not get what was sent before. */
  start() {
    this._isStarted = true
    this._sentGutter = false
    this._sendGutter()
    if (!this._other) return
    this._followMode()
    this._layout = undefined
    this._measuredLines = undefined
    this._sentSpaces = undefined
    this.sendChanges()
    this._sendWanted()
  }

  /** Opens a diff with `open`, then shows its change that has `line` in the modified text. */
  static async showChange(original: vscode.Uri, modified: vscode.Uri, line: number, open: () => Thenable<unknown>) {
    const uris = { original: original.toString(), modified: modified.toString() }
    const request = { ...uris, line, known: [...editors], until: Date.now() + openDiffTime }
    wanted = request
    await open()
    if (wanted !== request) return
    // VS Code went back to the tab of this diff, if there was one
    const shown = editors.find((editor) => editor._panel.visible && editor._isDiffOf(uris))
    if (!shown) return
    wanted = undefined
    shown._show(line)
  }

  private _isDiffOf({ original, modified }: { original: string; modified: string }) {
    return this._side === 'modified' && this._document.uri.toString() === modified &&
      this._other?._document.uri.toString() === original
  }

  private _show(line: number) {
    this._wantedLine = line
    this._isOnChange = true
    if (this._isStarted) this._sendWanted()
  }

  private _sendWanted() {
    if (this._wantedLine === undefined) return
    this._panel.webview.postMessage({ command: 'show-change', line: this._wantedLine })
    this._wantedLine = undefined
  }

  sendChanges() {
    this._panel.webview.postMessage({
      command: 'diff',
      side: this._side,
      // For the webview to know whether these lines are still those of its text
      lineCount: this._other && this._comparedLines,
      // For its scrollbar, which shows the changes of both sides
      ...(this._other && this._side === 'modified' && {
        removed: rangesOf(this._changes, 'original').map(({ start, end }) => end > start),
      }),
      ranges: this._other
        ? rangesOf(this._changes, this._side).map((range, i) => {
          const words = this._words[i]?.[this._side]
          const emptyLines = this._emptyLines[i]
          return { ...range, ...(words && { words }), ...(emptyLines?.length && { emptyLines }) }
        })
        : undefined,
    })
  }

  /**
   * The side that goes with the text views: the file, unless only the older version has some.
   * With both, as in a text diff, VS Code already keeps them together.
   */
  private get _textSide(): DiffEditor | undefined {
    const sides = this._side === 'modified' ? [this, this._other] : [this._other, this]
    return sides.find((side) => side?._scrollSync.hasText)
  }

  /** Where the lines are in both sides, when a preview follows them. */
  get place() {
    const side = this._textSide
    return side && placeOf(side._document.uri)
  }

  /** The user scrolled this side to `line`: the text views follow, and the other side too. */
  onLine(line: number) {
    if (!Number.isFinite(line)) return
    const side = this._other ? this._textSide : this
    side?._scrollSync.showInText(side === this ? line : translateLine(line, this._changes, this._side))
    if (!this.isAligned) this._scrollOther(line)
  }

  /** Shows `line`. If this moves the text, the other side follows, as when the user scrolls. */
  showLine(line: number) {
    this._panel.webview.postMessage({ command: 'go-to-line', line })
  }

  private _scrollOther(line: number, below?: number) {
    if (!this._other || !Number.isFinite(line)) return
    this._other._panel.webview.postMessage({
      command: 'show-line',
      line: translateLine(line, this._changes, this._side),
      below,
      ...this.place,
    })
  }

  /** Links the editors that are shown together, and separates those that are not any more. */
  static pair(all: DiffEditor[]) {
    const pairs = new Map<DiffEditor, DiffEditor>()
    const add = (original: DiffEditor, modified: DiffEditor) => {
      pairs.set(original, modified)
      pairs.set(modified, original)
    }
    // A diff that is hidden stays as it is
    for (const editor of all) {
      if (editor._other && !editor._panel.visible && !editor._other._panel.visible) add(editor, editor._other)
    }
    const isFree = (editor: DiffEditor) => editor._panel.visible && !pairs.has(editor)
    const isDiff = (a: DiffEditor, b: DiffEditor) =>
      isFree(a) && isFree(b) && a._isOtherVersion(b) && a._panel.viewColumn === b._panel.viewColumn
    const shown = all.filter(isFree)
    // In a tab group only one tab is shown, so two versions at once are a diff. But VS Code may
    // tell late that the previous tab is hidden: first those opened one after the other, the
    // original then the modified text, as VS Code does.
    for (let i = shown.length - 1; i > 0; i--) {
      const { fsPath } = shown[i]._document.uri
      const previous = shown.slice(0, i).reverse().find((editor) => editor._document.uri.fsPath === fsPath)
      if (previous && !isFile(previous._document.uri) && isDiff(previous, shown[i])) add(previous, shown[i])
    }
    for (let i = shown.length - 1; i > 0; i--) {
      const other = shown.slice(0, i).reverse().find((editor) => isDiff(editor, shown[i]))
      if (other && isFile(other._document.uri)) add(shown[i], other)
      else if (other) add(other, shown[i])
    }
    for (const editor of all) if (editor._other && editor._other !== pairs.get(editor)) editor._unlink()
    for (const [editor, other] of pairs) if (!editor._other) editor._link(other)
  }

  /** `other` is the modified side of this original. */
  private _link(other: DiffEditor) {
    this._other = other
    other._other = this
    this._channel = other._channel = `vmd-diff-${Date.now()}-${++channelCount}`
    this._side = 'original'
    other._side = 'modified'
    this._followMode()
    other._followMode()
    this._sendGutter()
    other._sendGutter()
    this._compare()
    // Not the editor where the user clicked: for a moment, it is on the screen with the older version
    if (wanted && Date.now() <= wanted.until && !wanted.known.includes(other) && other._isDiffOf(wanted)) {
      other._show(wanted.line)
      wanted = undefined
    }
    // One that was ready before the other was there did not know that it is in a diff: the older
    // version is at the start of its text, and the file at the same height as without the other
    for (const side of [this, other]) {
      const line = side._isStarted ? side.startLine() : undefined
      if (line) side._panel.webview.postMessage({ command: 'show-line', line })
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
    original._comparedLines = aLines.length
    modified._comparedLines = bLines.length
    this._words = other._words = this._changes.map((change) => diffWords(aLines, bLines, change))
    for (const side of [original, modified]) {
      side._emptyLines = this._changes.map((change) => emptyLinesOf(aLines, bLines, change, side._side))
    }
    this.sendChanges()
    other.sendChanges()
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._align(), measureTime)
  }

  /**
   * Whether the lines that were measured are those that were compared. After an edit, one of them
   * is known before the other: many blocks would get a wrong space, and move until both are.
   */
  private get _isInStep(): boolean {
    return this._measuredLines === undefined || this._measuredLines === this._comparedLines
  }

  private _align(isLate = false) {
    if (!this._other) return
    const [original, modified] = this._side === 'original' ? [this, this._other] : [this._other, this]
    clearTimeout(original._textTimer)
    clearTimeout(modified._textTimer)
    if (this.isAligned && !isLate && !(original._isInStep && modified._isInStep)) {
      this._textTimer = setTimeout(() => this._align(true), textTime)
      return
    }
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
    clearTimeout(this._openTimer)
    clearTimeout(this._textTimer)
    this._other = undefined
    this._sentSpaces = undefined
    this._changes = []
    this._words = []
    this._emptyLines = []
    this.sendChanges()
    this._sendGutter()
  }

  private _dispose() {
    clearTimeout(this._timer)
    clearTimeout(this._openTimer)
    clearTimeout(this._textTimer)
    editors.splice(editors.indexOf(this), 1)
    this._other?._unlink()
    this._other = undefined
    updatePairs()
  }
}
