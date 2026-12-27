/**
 * Finds what changed in a file since the last commit, for the bars that the webview shows on the
 * left of the text and the marks on its scrollbar, as the text editor does. The commit is read by the Git extension of VS Code.
 */

import * as NodePath from 'path'
import * as vscode from 'vscode'
import { DiffEditor } from './diff-pairs'
import { diffLines } from './line-diff'

/** The part that is used of the API of the Git extension: `git.d.ts` in its folder */
interface Repository {
  readonly state: { readonly HEAD?: { readonly commit?: string }; readonly onDidChange: vscode.Event<void> }
  show(ref: string, path: string): Promise<string>
}
interface GitApi {
  readonly onDidOpenRepository: vscode.Event<Repository>
  readonly onDidCloseRepository: vscode.Event<Repository>
  getRepository(uri: vscode.Uri): Repository | null
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri
}
interface GitExtension {
  readonly enabled: boolean
  readonly onDidChangeEnablement: vscode.Event<boolean>
  getAPI(version: 1): GitApi
}

/** Lines `start` to `end` (excluded) of the file. Empty for lines that were deleted. */
export interface FileChange {
  start: number
  end: number
  kind: 'added' | 'modified' | 'deleted'
}

/** Several changes of the text in a row are compared once */
const compareDelay = 50

export function fileChanges(committed: string, text: string): FileChange[] {
  return diffLines(committed, text).map(({ originalStart, originalEnd, modifiedStart: start, modifiedEnd: end }) => ({
    start,
    end,
    kind: start === end ? 'deleted' : originalStart === originalEnd ? 'added' : 'modified',
  }))
}

/** The setting of the text editor also applies here. */
const wantedPlaces = () => {
  const setting = vscode.workspace.getConfiguration('scm').get<string>('diffDecorations') ?? 'all'
  return ['all', 'gutter', 'overview'].includes(setting) ? setting : undefined
}

export class ChangeBars {
  private _git: GitApi | undefined
  private _repository: Repository | undefined
  private _repositoryListener: vscode.Disposable | undefined
  /** The commit that was read */
  private _commit: string | undefined
  /** The file in this commit. Undefined when it is not in it, or not in a repository. */
  private _committed: string | undefined
  private _isReady = false
  private _isDisposed = false
  private _hasBars = false
  private _timer: NodeJS.Timeout | undefined

  constructor(
    private readonly _document: vscode.TextDocument,
    private readonly _webview: vscode.Webview,
    private readonly _disposables: vscode.Disposable[]
  ) {
    // The versions of a diff have their own colors
    if (_document.uri.scheme !== 'file') return
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (document.uri.toString() === _document.uri.toString()) this._sendLater()
    }, null, _disposables)
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('scm.diffDecorations')) this._sendLater()
    }, null, _disposables)
    _disposables.push({
      dispose: () => {
        this._isDisposed = true
        clearTimeout(this._timer)
        this._repositoryListener?.dispose()
      },
    })
    // Without git, there are no bars
    this._listenToGit().catch((error) => console.warn('No change bars', error))
  }

  /** The webview is ready: it did not get what was sent before. */
  start() {
    this._isReady = true
    this._hasBars = false
    this._send()
  }

  /** Opens the diff since the last commit, on the change that has `line`, in the editor that the user chose for the diffs. */
  async openDiff(line?: number) {
    if (!this._git || this._committed === undefined) return
    const { uri } = this._document
    const original = this._git.toGitUri(uri, 'HEAD')
    const title = `${NodePath.basename(uri.fsPath)} (HEAD ↔ Working Tree)`
    const at = Number.isInteger(line) && line! >= 0 ? line! : 0
    await DiffEditor.showChange(original, uri, at, () =>
      // The selection is for the text diff
      vscode.commands.executeCommand('vscode.diff', original, uri, title, { selection: new vscode.Range(at, 0, at, 0) }))
  }

  private async _listenToGit() {
    const git = await vscode.extensions.getExtension<GitExtension>('vscode.git')?.activate()
    if (!git || this._isDisposed) return
    const listen = () => {
      // It throws when git is disabled
      if (!git.enabled) return
      const api = git.getAPI(1)
      this._git = api
      const find = () => this._follow(api.getRepository(this._document.uri) ?? undefined)
      api.onDidOpenRepository(find, null, this._disposables)
      api.onDidCloseRepository(find, null, this._disposables)
      find()
    }
    if (git.enabled) listen()
    else {
      const waiting = git.onDidChangeEnablement(() => {
        waiting.dispose()
        listen()
      }, null, this._disposables)
    }
  }

  private _follow(repository: Repository | undefined) {
    if (this._isDisposed || repository === this._repository) return
    this._repositoryListener?.dispose()
    this._repository = repository
    this._commit = undefined
    // It also tells every change of the files and of the index
    this._repositoryListener = repository?.state.onDidChange(() => this._read())
    this._read()
  }

  private async _read() {
    const repository = this._repository
    const commit = repository?.state.HEAD?.commit
    if (commit && commit === this._commit) return
    this._commit = commit
    let committed: string | undefined
    try {
      if (commit) committed = await repository!.show(commit, this._document.uri.fsPath)
    } catch {
      // The file is not in this commit
    }
    // Another commit in the meantime
    if (this._isDisposed || repository !== this._repository || commit !== this._commit) return
    this._committed = committed
    this._send()
  }

  private _sendLater() {
    clearTimeout(this._timer)
    this._timer = setTimeout(() => this._send(), compareDelay)
  }

  private _send() {
    clearTimeout(this._timer)
    if (!this._isReady || this._isDisposed) return
    const shown = wantedPlaces()
    const changes = this._committed === undefined || !shown
      ? undefined
      : fileChanges(this._committed, this._document.getText())
    if (!changes && !this._hasBars) return
    this._hasBars = !!changes
    this._webview.postMessage({ command: 'file-changes', changes, shown })
  }
}
