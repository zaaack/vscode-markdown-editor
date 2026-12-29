import * as vscode from 'vscode'
import * as NodePath from 'path'
import { ChangeBars } from './change-bars'
import { DiffEditor, isReadOnly, showLine, usedSide } from './diff-pairs'
import { PreviewScripts } from './preview-scripts'
import { registerRelay } from './relay'
import { ScrollSync, topLines } from './scroll-sync'
import { addComment, allowComments, registerCommentCommand } from './sidemark'
import { maxStickyHeadings } from './sticky-scroll'
import { writeChanges } from './write-changes'
const KeyVditorOptions = 'vditor.options'

function debug(...args: any[]) {
  console.log(...args)
}

function showError(msg: string) {
  vscode.window.showErrorMessage(`[markdown-editor] ${msg}`)
}

/** High contrast themes have their own kinds, one dark and one light. */
function themeKind(theme = vscode.window.activeColorTheme): 'dark' | 'light' {
  const { Dark, HighContrast } = vscode.ColorThemeKind
  return theme.kind === Dark || theme.kind === HighContrast ? 'dark' : 'light'
}

const normalizeEol = (s: string) => s.replace(/\r\n/g, '\n')

function isMarkdownDocument(doc: vscode.TextDocument): boolean {
  return (
    doc.languageId === 'markdown' ||
    /\.(md|markdown|mdc)$/i.test(doc.fileName)
  )
}

/**
 * True when a document change is just the echo of content that was applied into the
 * document from the webview, rather than a change that came from disk.
 *
 * The previous heuristic (`contentChanges.length > 0 && !isDirty`) misfired: VS Code
 * dispatches onDidChangeTextDocument while applyEdit is still running, and on the
 * first edit to a clean document `isDirty` can still read false at that moment, so
 * the webview's own edit was classified as an external reload and pushed back into
 * the webview via setValue, rebuilding the IR DOM and resetting the caret (issue
 * #176). Comparing content against what was last applied from the webview is
 * independent of dirty-flag timing: an echo round-trips identical, a disk change
 * does not. The empty-contentChanges short-circuit (pure dirty-state transitions on
 * save/autosave) stays inline at the call sites.
 */
function isWebviewEcho(
  e: vscode.TextDocumentChangeEvent,
  lastSyncedToDoc: string | undefined
) {
  return (
    lastSyncedToDoc !== undefined &&
    normalizeEol(e.document.getText()) === normalizeEol(lastSyncedToDoc)
  )
}

/**
 * Opens external URIs directly and resolves local links from the Markdown file.
 */
async function openMarkdownLink(markdownFileUri: vscode.Uri, href: string) {
  if (href.startsWith('mdc:')) {
    href = href.slice(4)
    href = href.replace(/^(https?):\/([^\/])/, '$1://$2')
  }

  if (/^https?:\/\//.test(href)) {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.parse(href))
    return
  }

  let localUri: vscode.Uri | undefined

  if (/^[a-zA-Z]:[\\/]/.test(href)) {
    localUri = vscode.Uri.file(href)
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.parse(href))
    return
  } else {
    const targetPath = NodePath.resolve(
      NodePath.dirname(markdownFileUri.fsPath),
      href
    )
    localUri = vscode.Uri.file(targetPath)
  }

  let fileStat: vscode.FileStat
  try {
    fileStat = await vscode.workspace.fs.stat(localUri)
  } catch (error) {
    return
  }

  if (fileStat.type === vscode.FileType.Directory) {
    await vscode.commands.executeCommand('revealInExplorer', localUri)
    return
  }

  await vscode.commands.executeCommand('vscode.open', localUri)
}

export function activate(context: vscode.ExtensionContext) {
  // Register original command (used by context menu/shortcuts)
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'markdown-editor.openEditor',
      (uri?: vscode.Uri, ...args) => {
        debug('command', uri, args)
        EditorPanel.createOrShow(context, uri)
      }
    )
  )

  // For Sidemark, which runs it to show a comment: see "sidemark" in package.json
  context.subscriptions.push(
    vscode.commands.registerCommand('markdown-editor.revealLine', (uri: vscode.Uri, line: number) =>
      showLine(uri, line - 1)
    )
  )

  registerCommentCommand(context.subscriptions, usedSide)

  // Register CustomTextEditorProvider (for "Open With" and default editor)
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      MarkdownEditorProvider.viewType,
      new MarkdownEditorProvider(context),
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
        supportsMultipleEditorsPerDocument: false,
      }
    )
  )

  registerRelay(context, DiffEditor)
  context.globalState.setKeysForSync([KeyVditorOptions])
}

/**
 * Manages cat coding webview panels
 */
class EditorPanel {
  /**
   * Track the currently panel. Only allow a single panel to exist at a time.
   */
  public static currentPanel: EditorPanel | undefined

  public static readonly viewType = 'markdown-editor'

  /**
   * Remembers the last scroll position for each file, keyed by fsPath, so that
   * switching to another file and back doesn't reset the reading position.
   * Shared across both the EditorPanel (singleton webview, disposed/recreated per
   * file) and MarkdownEditorProvider (one webview per document via "Open With")
   * entry points, since neither keeps the panel instance alive across a full close.
   */
  static _scrollPositions = new Map<string, number>()

  /**
   * Hides #app until BOTH of these are true: (a) the external main.css has actually
   * finished loading (its <link>'s onload sets data-vmd-css-loaded="1" - see below),
   * and (b) main.ts confirms Vditor has fully finished building its UI and applying
   * the saved scroll position (sets data-vmd-ready="1" - see main.ts), or that it shows
   * the beginning of a long file (data-vmd-beginning - see load-text.ts). Both
   * conditions are necessary: a script's execution is not guaranteed to wait for an
   * earlier stylesheet to finish loading, so Vditor can finish building (and fire
   * its ready signal) *before* its own real CSS sizing has actually loaded, which
   * would flash an intermediate, oddly-scaled paint (e.g. toolbar buttons at native
   * SVG size) - most noticeable right after a file switch recreates the webview.
   * This rule is deliberately inlined into the HTML <head> of both webview templates
   * rather than placed in main.css itself, since that stylesheet is exactly the
   * thing this rule needs to not depend on to take effect.
   */
  static appVisibilityCss = `#app{opacity:0}body:is([data-vmd-ready="1"],[data-vmd-beginning])[data-vmd-css-loaded="1"] #app{opacity:1}`

  private _disposables: vscode.Disposable[] = []
  private readonly _scrollSync: ScrollSync
  private readonly _changeBars: ChangeBars
  private readonly _previewScripts: PreviewScripts
  /**
   * Content last applied into `_document` from the webview; baseline for
   * isWebviewEcho. Seeded with the document text at construction and refreshed in
   * syncToEditor before applyEdit (the change event fires while applyEdit runs, so
   * the baseline must already be updated when the handler reads it).
   */
  private _lastSyncedToDoc: string | undefined

  public static async createOrShow(
    context: vscode.ExtensionContext,
    uri?: vscode.Uri
  ) {
    const { extensionUri } = context
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined
    // Known limitation: switching files disposes and recreates this panel (a brand
    // new webview), which can trigger a VS Code platform-level transition where the
    // new webview briefly renders at the wrong zoom level before VS Code's own
    // zoom-sync (Electron webContents.setZoomFactor, applied outside this page's
    // control) settles - see PR #166. Confirmed this is specific to that dispose+
    // recreate transition, not "any new webview": the *first* panel ever opened in a
    // session does not show it, only switching to a different file does. Reusing the
    // same panel across file switches (updating its bound document in place, the
    // same flash-free mechanism already used for theme changes) would likely avoid
    // it, but requires also keeping <base href> (used to resolve relative image/file
    // links) in sync with whichever file is currently bound instead of baking it into
    // the HTML once at panel-creation time - deliberately not done here for now.
    if (EditorPanel.currentPanel && uri !== EditorPanel.currentPanel?._uri) {
      EditorPanel.currentPanel.dispose()
    }
    // If we already have a panel, show it.
    if (EditorPanel.currentPanel) {
      EditorPanel.currentPanel._panel.reveal(column)
      EditorPanel.currentPanel._panel.webview.postMessage({ command: 'focus' })
      return
    }
    if (!vscode.window.activeTextEditor && !uri) {
      showError(`Did not open markdown file!`)
      return
    }
    let doc: undefined | vscode.TextDocument
    // From context menu: Find if there is a markdown editor for the current active TextEditor, if so bind the document
    if (uri) {
      // Open file from context menu: Open document first then enable auto-sync, otherwise cannot save file or sync to opened document
      doc = await vscode.workspace.openTextDocument(uri)
    } else {
      doc = vscode.window.activeTextEditor?.document
      // from command mode
      if (doc && !isMarkdownDocument(doc)) {
        showError(
          `Current file language is not markdown, got ${doc.languageId}`
        )
        return
      }
    }

    if (!doc) {
      showError(`Cannot find markdown file!`)
      return
    }

    // Otherwise, create a new panel.
    const panel = vscode.window.createWebviewPanel(
      EditorPanel.viewType,
      'markdown-editor',
      column || vscode.ViewColumn.One,
      EditorPanel.getWebviewOptions(extensionUri, doc.uri)
    )

    EditorPanel.currentPanel = new EditorPanel(
      context,
      panel,
      extensionUri,
      doc,
      uri
    )
  }

  /**
   * Folders the webview may load local files from: the extension's own assets, and the
   * places where the images of this Markdown file are expected to be.
   *
   * A project can set `imageSaveFolder` too, so only the user's own value may add a folder.
   * The project's value still works inside the Markdown file's folder and the workspace.
   */
  static getLocalResourceRoots(
    extensionUri: vscode.Uri,
    uri: vscode.Uri
  ): vscode.Uri[] {
    const extraFolders =
      EditorPanel.config.get<string[]>('additionalResourceFolders') || []
    const userImageFolder =
      EditorPanel.config.inspect<string>('imageSaveFolder')?.globalValue
    const imageFolders = userImageFolder
      ? [EditorPanel.getAssetsFolder(uri, userImageFolder)]
      : []
    return [
      vscode.Uri.joinPath(extensionUri, 'media'),
      vscode.Uri.file(NodePath.dirname(uri.fsPath)),
      ...(vscode.workspace.workspaceFolders || []).map((folder) => folder.uri),
      ...imageFolders
        // Never the whole disk, e.g. `${projectRoot}/` without a workspace
        .filter((folder) => NodePath.dirname(folder) !== folder)
        .map((folder) => vscode.Uri.file(folder)),
      ...extraFolders
        .filter((folder) => NodePath.isAbsolute(folder))
        .map((folder) => vscode.Uri.file(folder)),
    ]
  }

  static getWebviewOptions(
    extensionUri: vscode.Uri,
    uri: vscode.Uri
  ): vscode.WebviewOptions & vscode.WebviewPanelOptions {
    return {
      // Enable javascript in the webview
      enableScripts: true,

      localResourceRoots: EditorPanel.getLocalResourceRoots(extensionUri, uri),
      retainContextWhenHidden: true,
      enableCommandUris: true,
      enableFindWidget: true,
    }
  }
  private get _fsPath() {
    return this._uri.fsPath
  }

  static get config() {
    return vscode.workspace.getConfiguration('markdown-editor')
  }

  /**
   * Builds initial Vditor options from VS Code settings and saved options.
   */
  static getVditorOptions(context: vscode.ExtensionContext, uri: vscode.Uri): any {
    return {
      useVscodeThemeColor: EditorPanel.config.get<boolean>(
        'useVscodeThemeColor'
      ),
      showLineNumbers: EditorPanel.config.get<boolean>(
        'showLineNumbers'
      ),
      stickyHeadings: maxStickyHeadings(uri),
      outline: {
        enable: EditorPanel.config.get<boolean>(
          'defaultOpenOutline'
        ) === true,
      },
      ...context.globalState.get(KeyVditorOptions),
    }
  }

  private constructor(
    private readonly _context: vscode.ExtensionContext,
    private readonly _panel: vscode.WebviewPanel,
    private readonly _extensionUri: vscode.Uri,
    public _document: vscode.TextDocument,
    public _uri = _document.uri // Opened from explorer, only uri exists, no _document
  ) {
    // Set the webview's initial html content

    this._init()
    this._scrollSync = new ScrollSync(this._panel, this._uri, this._disposables)
    this._changeBars = new ChangeBars(this._document, this._panel.webview, this._disposables)
    this._previewScripts = new PreviewScripts(this._document, this._panel, () => {}, this._disposables)
    allowComments(this._document, this._panel, this._disposables)

    // Seed echo detection with the content the webview is about to receive.
    this._lastSyncedToDoc = this._document.getText()

    // Listen for when the panel is disposed
    // This happens when the user closes the panel or when the panel is closed programmatically
    this._panel.onDidDispose(() => this.dispose(), null, this._disposables)
    let textEditTimer: NodeJS.Timeout | void
    // close EditorPanel when vsc editor is close
    vscode.workspace.onDidCloseTextDocument((e) => {
      if (e.fileName === this._fsPath) {
        this.dispose()
      }
    }, this._disposables)
    // re-init webview when VS Code theme changes
    vscode.window.onDidChangeActiveColorTheme((theme) => {
      this._update({
        type: 'init',
        options: EditorPanel.getVditorOptions(this._context, this._uri),
        theme: themeKind(theme),
      })
    }, null, this._disposables)
    // update EditorPanel when vsc editor changes
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.fileName !== this._document.fileName) {
        return
      }
      // Don't echo the webview's own edits back at it, but always take a change that
      // came from disk: the panel stays "active" while another program has focus, so
      // this would otherwise drop every external edit.
      if (
        this._panel.active &&
        (e.contentChanges.length === 0 || isWebviewEcho(e, this._lastSyncedToDoc))
      ) {
        return
      }
      if (this._document.getText() === this._lastSyncedContent) {
        return
      }
      textEditTimer && clearTimeout(textEditTimer)
      textEditTimer = setTimeout(() => {
        this._update()
        this._updateEditTitle()
      }, 300)
    }, this._disposables)
    // Handle messages from the webview
    this._panel.webview.onDidReceiveMessage(
      async (message) => {
        debug('msg from webview review', message, this._panel.active)

        const syncToEditor = async () => {
          debug('sync to editor', this._document, this._uri)
          if (this._document) {
            // Record before awaiting applyEdit: the document-change event fires
            // while applyEdit is still running, and its handler compares the
            // document against this baseline to recognize our own echo.
            this._lastSyncedToDoc = message.content
            await writeChanges(this._document, message.content)
            this._lastSyncedContent = this._document.getText()
          } else if (this._uri) {
            await vscode.workspace.fs.writeFile(this._uri, message.content)
          } else {
            showError(`Cannot find original file to save!`)
          }
        }
        switch (message.command) {
          case 'ready': {
            this._update({
              type: 'init',
              options: EditorPanel.getVditorOptions(this._context, this._uri),
              theme: themeKind(),
            })
            this._changeBars.start()
            this._previewScripts.start()
            break
          }
          case 'open-changes':
            await this._changeBars.openDiff(message.line)
            break
          case 'save-options':
            this._context.globalState.update(KeyVditorOptions, message.options)
            break
          case 'top-line':
            topLines.set(this._fsPath, message.line)
            break
          case 'scroll':
            EditorPanel._scrollPositions.set(this._fsPath, message.top || 0)
            this._scrollSync.onScroll()
            break
          case 'scroll-line':
            this._scrollSync.showInText(message.line)
            break
          case 'info':
            vscode.window.showInformationMessage(message.content)
            break
          case 'error':
            showError(message.content)
            break
          case 'edit': {
            // Only sync to VS Code editor when webview is in edit mode to avoid repeated refresh
            if (this._panel.active || message.isLeaving) {
              await syncToEditor()
              this._updateEditTitle()
            }
            break
          }
          case 'reset-config': {
            await this._context.globalState.update(KeyVditorOptions, {})
            break
          }
          case 'save': {
            await syncToEditor()
            await this._document.save()
            this._updateEditTitle()
            break
          }
          case 'upload': {
            const assetsFolder = EditorPanel.getAssetsFolder(this._uri)
            try {
              await vscode.workspace.fs.createDirectory(
                vscode.Uri.file(assetsFolder)
              )
            } catch (error) {
              console.error(error)
              showError(`Invalid image folder: ${assetsFolder}`)
            }
            await Promise.all(
              message.files.map(async (f: any) => {
                const content = Buffer.from(f.base64, 'base64')
                return vscode.workspace.fs.writeFile(
                  vscode.Uri.file(NodePath.join(assetsFolder, f.name)),
                  content
                )
              })
            )
            const files = message.files.map((f: any) =>
              NodePath.relative(
                NodePath.dirname(this._fsPath),
                NodePath.join(assetsFolder, f.name)
              ).replace(/\\/g, '/')
            )
            this._panel.webview.postMessage({
              command: 'uploaded',
              files,
            })
            break
          }
          case 'open-link': {
            await openMarkdownLink(this._uri, message.href)
            break
          }
          case 'add-comment':
            await addComment(this._document, message)
            break
        }
      },
      null,
      this._disposables
    )
  }

  static getAssetsFolder(
    uri: vscode.Uri,
    setting = EditorPanel.config.get<string>('imageSaveFolder') || 'assets'
  ) {
    const imageSaveFolder = setting
      .replace(
        '${projectRoot}',
        vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath || ''
      )
      .replace('${file}', uri.fsPath)
      .replace(
        '${fileBasenameNoExtension}',
        NodePath.basename(uri.fsPath, NodePath.extname(uri.fsPath))
      )
      .replace('${dir}', NodePath.dirname(uri.fsPath))
    const assetsFolder = NodePath.resolve(
      NodePath.dirname(uri.fsPath),
      imageSaveFolder
    )
    return assetsFolder
  }

  public dispose() {
    EditorPanel.currentPanel = undefined

    // Clean up our resources
    this._panel.dispose()

    while (this._disposables.length) {
      const x = this._disposables.pop()
      if (x) {
        x.dispose()
      }
    }
  }

  private _init() {
    const webview = this._panel.webview

    this._panel.webview.html = this._getHtmlForWebview(webview)
    this._panel.title = NodePath.basename(this._fsPath)
  }
  private _isEdit = false
  private _lastSyncedContent: string | undefined
  private _updateEditTitle() {
    const isEdit = this._document.isDirty
    if (isEdit !== this._isEdit) {
      this._isEdit = isEdit
      this._panel.title = `${isEdit ? `[edit]` : ''}${NodePath.basename(
        this._fsPath
      )}`
    }
  }

  // private fileToWebviewUri = (f: string) => {
  //   return this._panel.webview.asWebviewUri(vscode.Uri.file(f)).toString()
  // }

  private async _update(
    props: {
      type?: 'init' | 'update'
      options?: any
      theme?: 'dark' | 'light'
    } = { options: void 0 }
  ) {
    const md = this._document
      ? this._document.getText()
      : (await vscode.workspace.fs.readFile(this._uri)).toString()
    // const dir = NodePath.dirname(this._document.fileName)
    this._lastSyncedContent = undefined
    this._panel.webview.postMessage({
      command: 'update',
      content: md,
      ...(props.type === 'init'
        ? {
          scrollTop: EditorPanel._scrollPositions.get(this._fsPath) || 0,
          line: this._scrollSync.topLine(),
        }
        : {}),
      ...props,
    })
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    const toUri = (f: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, f))
    const baseHref =
      NodePath.dirname(
        webview.asWebviewUri(vscode.Uri.file(this._fsPath)).toString()
      ) + '/'
    const toMediaPath = (f: string) => `media/dist/${f}`
    const JsFiles = ['main.js'].map(toMediaPath).map(toUri)
    const CssFiles = ['main.css'].map(toMediaPath).map(toUri)

    return (
      `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">

				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<base href="${baseHref}" />

				<style>${EditorPanel.appVisibilityCss}</style>

				${CssFiles.map((f) => `<link href="${f}" rel="stylesheet" onload="document.body.setAttribute('data-vmd-css-loaded','1')" onerror="document.body.setAttribute('data-vmd-css-loaded','1')">`).join('\n')}

				<title>markdown editor</title>
        <style>` +
      EditorPanel.config.get<string>('customCss') +
      `</style>
			</head>
			<body>
				<div id="app"></div>


				${JsFiles.map((f) => `<script src="${f}"></script>`).join('\n')}
			</body>
			</html>`
    )
  }
}

/**
 * MarkdownEditorProvider implements CustomTextEditorProvider interface
 * Supports opening markdown files via "Open With"
 */
class MarkdownEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'markdown-editor.customEditor'

  constructor(private readonly context: vscode.ExtensionContext) { }

  /**
   * Called when user selects Markdown Editor via "Open With"
   */
  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    // Set webview options
    webviewPanel.webview.options = this.getWebviewOptions(document.uri)

    // Init webview content
    const uri = document.uri
    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, uri)
    webviewPanel.title = NodePath.basename(uri.fsPath)

    const disposables: vscode.Disposable[] = []
    const scrollSync = new ScrollSync(webviewPanel, uri, disposables)
    const diff = new DiffEditor(document, webviewPanel, scrollSync, disposables)
    const changeBars = new ChangeBars(document, webviewPanel.webview, disposables)
    const previewScripts = new PreviewScripts(document, webviewPanel, (isShown) => diff.setGutter(isShown), disposables, () => diff.olderText)
    allowComments(document, webviewPanel, disposables)
    const readOnly = isReadOnly(uri)
    let isEditing = false
    // Echo-detection baseline for isWebviewEcho; refreshed in syncToEditor below.
    let lastSyncedToDoc: string | undefined = document.getText()

    let lastSyncedContent: string | undefined

    // Update title to show edit status
    const updateEditTitle = () => {
      const isDirty = document.isDirty
      if (isDirty !== isEditing) {
        isEditing = isDirty
        webviewPanel.title = `${isDirty ? '[edit]' : ''}${NodePath.basename(uri.fsPath)}`
      }
    }

    // Send update to webview
    const updateWebview = (props: { type?: 'init' | 'update'; options?: any; theme?: 'dark' | 'light'; isUndo?: boolean } = {}) => {
      lastSyncedContent = undefined
      if (props.type === 'init') diff.hasBeginning = false
      webviewPanel.webview.postMessage({
        command: 'update',
        content: document.getText(),
        ...(props.type === 'init'
          ? {
            // The two sides of a diff start together
            scrollTop: (!readOnly && !diff.isInDiff && EditorPanel._scrollPositions.get(uri.fsPath)) || 0,
            readOnly,
            isInDiff: diff.isInDiff,
            canUndoFile: true,
            line: diff.startLine(),
          }
          : {}),
        ...props,
      })
    }

    // Follow the theme of VS Code
    vscode.window.onDidChangeActiveColorTheme((theme) => {
      updateWebview({
        type: 'init',
        options: EditorPanel.getVditorOptions(this.context, uri),
        theme: themeKind(theme),
      })
    }, null, disposables)

    // Listen for document close
    vscode.workspace.onDidCloseTextDocument((e) => {
      // Not the path, which is the same for the older versions
      if (e.uri.toString() === uri.toString()) {
        webviewPanel.dispose()
      }
    }, null, disposables)

    // Listen for document changes (sync from external editor to webview)
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== uri.toString()) {
        return
      }
      // Don't echo the webview's own edits back at it, but always take a change that
      // came from disk - see isWebviewEcho.
      if (
        diff.isActive &&
        (e.contentChanges.length === 0 || isWebviewEcho(e, lastSyncedToDoc))
      ) {
        return
      }
      if (document.getText() === lastSyncedContent) {
        return
      }
      // Not in the types of the oldest version of VS Code that is supported
      const { reason } = e as { reason?: number }
      updateWebview({ isUndo: reason !== undefined })
      updateEditTitle()
    }, null, disposables)

    // Handle messages from webview
    webviewPanel.webview.onDidReceiveMessage(async (message) => {
      debug('msg from webview', message, webviewPanel.active)

      const syncToEditor = async () => {
        // Record before awaiting applyEdit - see the EditorPanel twin.
        lastSyncedToDoc = message.content
        await writeChanges(document, message.content)
        lastSyncedContent = document.getText()
      }

      if (readOnly && ['edit', 'save', 'upload'].includes(message.command)) return

      switch (message.command) {
        case 'ready':
          updateWebview({
            type: 'init',
            options: EditorPanel.getVditorOptions(this.context, uri),
            theme: themeKind(),
          })
          diff.start()
          changeBars.start()
          previewScripts.start()
          break
        case 'open-changes':
          await changeBars.openDiff(message.line)
          break
        case 'save-options': {
          const options = { ...message.options }
          // The older version of a diff only follows the mode of the other side
          if (readOnly && diff.isInDiff) options.mode = EditorPanel.getVditorOptions(this.context, uri).mode
          this.context.globalState.update(KeyVditorOptions, options)
          break
        }
        case 'beginning':
          diff.showBeginning()
          break
        case 'mode':
          diff.setMode(message.mode)
          break
        case 'used':
          diff.setUsed()
          break
        case 'fold':
        case 'open-block':
        case 'show-diagrams':
        case 'view':
          diff.tellOther(message)
          break
        case 'scroll':
          if (!readOnly) EditorPanel._scrollPositions.set(uri.fsPath, message.top || 0)
          if (message.isLeader) diff.scrollOtherTo(message.top, message.isRealigned)
          // Without the same heights, the other side needs the line too
          if (diff.isInDiff && !diff.isAligned) webviewPanel.webview.postMessage({ command: 'get-line', ...diff.place })
          else scrollSync.onScroll()
          break
        case 'top-line':
          diff.setLastLine(message.line)
          break
        case 'diff-layout':
          diff.setLayout(message.layout, message.isLost, message.step, message.lineCount)
          break
        case 'scroll-line':
          diff.onLine(message.line)
          break
        case 'info':
          vscode.window.showInformationMessage(message.content)
          break
        case 'error':
          showError(message.content)
          break
        case 'edit':
          if (diff.isActive || message.isLeaving) {
            await syncToEditor()
            updateEditTitle()
          }
          break
        case 'reset-config':
          await this.context.globalState.update(KeyVditorOptions, {})
          // This one asks for the new options itself
          diff.tellOther({ command: 'restart' })
          break
        case 'save':
          await syncToEditor()
          await document.save()
          updateEditTitle()
          break
        case 'upload': {
          const assetsFolder = EditorPanel.getAssetsFolder(uri)
          try {
            await vscode.workspace.fs.createDirectory(vscode.Uri.file(assetsFolder))
          } catch (error) {
            console.error(error)
            showError(`Invalid image folder: ${assetsFolder}`)
          }
          await Promise.all(
            message.files.map(async (f: any) => {
              const content = Buffer.from(f.base64, 'base64')
              return vscode.workspace.fs.writeFile(
                vscode.Uri.file(NodePath.join(assetsFolder, f.name)),
                content
              )
            })
          )
          const files = message.files.map((f: any) =>
            NodePath.relative(NodePath.dirname(uri.fsPath), NodePath.join(assetsFolder, f.name)).replace(/\\/g, '/')
          )
          webviewPanel.webview.postMessage({
            command: 'uploaded',
            files,
          })
          break
        }
        case 'open-link': {
          await openMarkdownLink(uri, message.href)
          break
        }
        case 'add-comment':
          await addComment(document, message)
          break
      }
    }, null, disposables)

    // Clean up resources
    webviewPanel.onDidDispose(() => {
      disposables.forEach((d) => d.dispose())
    })
  }

  private getWebviewOptions(uri: vscode.Uri): vscode.WebviewOptions & vscode.WebviewPanelOptions {
    return {
      enableScripts: true,
      localResourceRoots: EditorPanel.getLocalResourceRoots(this.context.extensionUri, uri),
      retainContextWhenHidden: true,
      enableFindWidget: true,
    }
  }

  private getHtmlForWebview(webview: vscode.Webview, uri: vscode.Uri): string {
    const toUri = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, f))
    const baseHref = NodePath.dirname(webview.asWebviewUri(vscode.Uri.file(uri.fsPath)).toString()) + '/'
    const toMediaPath = (f: string) => `media/dist/${f}`
    const JsFiles = ['main.js'].map(toMediaPath).map(toUri)
    const CssFiles = ['main.css'].map(toMediaPath).map(toUri)

    return (
      `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">

				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<base href="${baseHref}" />

				<style>${EditorPanel.appVisibilityCss}</style>

				${CssFiles.map((f) => `<link href="${f}" rel="stylesheet" onload="document.body.setAttribute('data-vmd-css-loaded','1')" onerror="document.body.setAttribute('data-vmd-css-loaded','1')">`).join('\n')}

				<title>markdown editor</title>
        <style>` +
      EditorPanel.config.get<string>('customCss') +
      `</style>
			</head>
			<body>
				<div id="app"></div>


				${JsFiles.map((f) => `<script src="${f}"></script>`).join('\n')}
			</body>
			</html>`
    )
  }
}
