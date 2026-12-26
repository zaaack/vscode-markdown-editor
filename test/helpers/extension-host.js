// Runs the compiled extension (out/extension.js) against a minimal fake `vscode` module.
const Module = require('module')
const path = require('path')

const outFolder = path.join(__dirname, '..', '..', 'out')
const extensionFile = path.join(outFolder, 'extension.js')

// The extension logs every message it receives, which would drown the test report.
console.log = () => {}

/** The uri of a version of a file in git. */
const gitFile = (fsPath, ref) => ({ ...file(fsPath), scheme: 'git', toString: () => `git:${fsPath}?${ref}` })

const file = (fsPath) => {
  const resolved = path.resolve(fsPath)
  return {
    scheme: 'file',
    fsPath: resolved,
    toString: () => 'file://' + resolved.replace(/\\/g, '/'),
  }
}

/** An event of VS Code: `fire` calls its listeners. */
const createEvent = () => {
  const listeners = new Set()
  const event = (listener, thisArg, disposables) => {
    const bound = listener.bind(thisArg)
    listeners.add(bound)
    const disposable = { dispose: () => listeners.delete(bound) }
    disposables?.push(disposable)
    return disposable
  }
  event.fire = (value) => listeners.forEach((listener) => listener(value))
  return event
}

/** A text view of `text`. `revealed` has the places it was asked to show at its top. */
const createTextEditor = (uri, text, line = 0, character = 0) => {
  const lines = text.split('\n')
  const revealed = []
  return {
    viewColumn: 1,
    document: { uri, version: 1, fileName: uri.fsPath, lineCount: lines.length, lineAt: (i) => ({ text: lines[i] }) },
    visibleRanges: [{ start: { line, character } }],
    revealRange: ({ start }, type) => revealed.push({ ...start, type }),
    revealed,
  }
}

const isInside = (folder, fsPath) => {
  const relative = path.relative(folder, fsPath)
  return (
    relative === '' ||
    (relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative))
  )
}

/**
 * @param {object} options
 * @param {string[]} [options.workspaceFolders] opened folders
 * @param {object} [options.config] `markdown-editor.*` user settings
 * @param {object} [options.workspaceConfig] same, set by the opened project
 * @param {object} [options.vscodeConfig] settings of VS Code, with their full names
 * @param {string} [options.activeFile] file shown in the active text editor
 * @param {object[]} [options.textEditors] text views on the screen, see `createTextEditor`
 * @param {number} [options.themeKind] kind of the color theme of VS Code, dark by default
 */
function startExtension({
  workspaceFolders = [],
  config = {},
  workspaceConfig = {},
  vscodeConfig = {},
  activeFile,
  textEditors = [],
  themeKind = 2,
} = {}) {
  const extensionUri = file('/extension')
  const commands = {}
  const writes = []
  let customEditorProvider
  let lastPanel

  const event = () => ({ dispose() {} })
  const onDidChangeTextEditorVisibleRanges = createEvent()
  const onDidChangeTextDocument = createEvent()
  const onDidChangeActiveColorTheme = createEvent()
  const onDidCloseTextDocument = createEvent()
  /** Texts written in the documents */
  const edits = []
  const createPanel = (options) => {
    const onDidChangeViewState = createEvent()
    const onDidDispose = createEvent()
    const posted = []
    const panel = {
      active: true,
      visible: true,
      /** Messages sent to the webview */
      posted,
      title: '',
      onDidDispose,
      onDidChangeViewState,
      reveal() {},
      isDisposed: false,
      dispose() {
        panel.isDisposed = true
        onDidDispose.fire()
      },
      webview: {
        options,
        html: '',
        cspSource: 'https://webview.test',
        asWebviewUri: (uri) => uri,
        postMessage: (message) => posted.push(message),
        onDidReceiveMessage(listener) {
          panel.send = listener
          return event()
        },
      },
    }
    return panel
  }
  const openDocument = (uri, text = '') => ({
    uri,
    fileName: uri.fsPath,
    languageId: 'markdown',
    lineCount: 1,
    isDirty: false,
    getText: () => text,
  })
  const folders = workspaceFolders.map((folder) => ({ uri: file(folder) }))

  const vscode = {
    Uri: {
      file,
      joinPath: (uri, ...parts) => file(path.join(uri.fsPath, ...parts)),
    },
    Range: class {
      constructor(line, character, endLine, endCharacter) {
        this.start = { line, character }
        this.end = { line: endLine, character: endCharacter }
      }
    },
    WorkspaceEdit: class {
      replace(uri, range, text) {
        this.text = text
      }
    },
    TextEditorRevealType: { AtTop: 3 },
    ViewColumn: { One: 1 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
    commands: {
      registerCommand(name, handler) {
        commands[name] = handler
        return event()
      },
    },
    window: {
      activeColorTheme: { kind: themeKind },
      activeTextEditor: activeFile && { document: openDocument(file(activeFile)) },
      registerCustomEditorProvider(viewType, provider) {
        customEditorProvider = provider
        return event()
      },
      createWebviewPanel(viewType, title, column, options) {
        lastPanel = createPanel(options)
        return lastPanel
      },
      onDidChangeActiveColorTheme,
      visibleTextEditors: textEditors,
      onDidChangeTextEditorVisibleRanges,
      showErrorMessage() {},
    },
    workspace: {
      workspaceFolders: folders.length ? folders : undefined,
      getWorkspaceFolder: (uri) =>
        folders.find((folder) => isInside(folder.uri.fsPath, uri.fsPath)),
      getConfiguration: (section) => ({
        get: (key, fallback) =>
          (section === 'markdown-editor'
            ? workspaceConfig[key] ?? config[key]
            : vscodeConfig[`${section}.${key}`]) ?? fallback,
        inspect: (key) => ({
          globalValue: config[key],
          workspaceValue: workspaceConfig[key],
        }),
      }),
      openTextDocument: async (uri) => openDocument(uri),
      onDidCloseTextDocument,
      applyEdit: async ({ text }) => edits.push(text),
      onDidChangeTextDocument,
      fs: {
        createDirectory: async () => {},
        writeFile: async (uri) => {
          writes.push(uri.fsPath)
        },
      },
    },
  }

  const load = Module._load
  Module._load = (request, ...args) =>
    request === 'vscode' ? vscode : load(request, ...args)
  try {
    // Its modules keep the `vscode` they were loaded with
    for (const name of Object.keys(require.cache)) {
      if (isInside(outFolder, name)) delete require.cache[name]
    }
    require(extensionFile).activate({
      subscriptions: [],
      extensionUri,
      globalState: { setKeysForSync() {}, get() {}, update() {} },
    })
  } finally {
    Module._load = load
  }

  return {
    extensionPath: extensionUri.fsPath,
    /** Paths written through `vscode.workspace.fs`. Nothing reaches the real disk. */
    writes,
    /** `fire` them as VS Code does. */
    onDidChangeTextEditorVisibleRanges,
    onDidChangeTextDocument,
    onDidChangeActiveColorTheme,
    onDidCloseTextDocument,
    edits,
    /** Opens `uri` as VS Code does for a side of a diff. */
    openSide: async (uri, text) => {
      const panel = createPanel({})
      panel.active = false
      panel.document = openDocument(uri, text)
      await customEditorProvider.resolveCustomTextEditor(panel.document, panel)
      return panel
    },
    /** Every way to open the editor; each returns its webview panel. */
    open: {
      explorerMenu: async (fsPath) => {
        await commands['markdown-editor.openEditor'](file(fsPath))
        return lastPanel
      },
      shortcut: async () => {
        await commands['markdown-editor.openEditor']()
        return lastPanel
      },
      openWith: async (fsPath) => {
        const panel = createPanel({})
        await customEditorProvider.resolveCustomTextEditor(
          openDocument(file(fsPath)),
          panel
        )
        return panel
      },
    },
  }
}

module.exports = { startExtension, createTextEditor, file, gitFile, isInside }
