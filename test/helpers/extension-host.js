// Runs the compiled extension (out/extension.js) against a minimal fake `vscode` module.
const Module = require('module')
const path = require('path')

const extensionFile = path.join(__dirname, '..', '..', 'out', 'extension.js')

// The extension logs every message it receives, which would drown the test report.
console.log = () => {}

const file = (fsPath) => {
  const resolved = path.resolve(fsPath)
  return {
    scheme: 'file',
    fsPath: resolved,
    toString: () => 'file://' + resolved.replace(/\\/g, '/'),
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
 * @param {string} [options.activeFile] file shown in the active text editor
 */
function startExtension({
  workspaceFolders = [],
  config = {},
  workspaceConfig = {},
  activeFile,
} = {}) {
  const extensionUri = file('/extension')
  const commands = {}
  const writes = []
  let customEditorProvider
  let lastPanel

  const event = () => ({ dispose() {} })
  const createPanel = (options) => {
    const panel = {
      active: true,
      title: '',
      onDidDispose: event,
      reveal() {},
      dispose() {},
      webview: {
        options,
        html: '',
        cspSource: 'https://webview.test',
        asWebviewUri: (uri) => uri,
        postMessage() {},
        onDidReceiveMessage(listener) {
          panel.send = listener
          return event()
        },
      },
    }
    return panel
  }
  const openDocument = (uri) => ({
    uri,
    fileName: uri.fsPath,
    languageId: 'markdown',
    lineCount: 1,
    isDirty: false,
    getText: () => '',
  })
  const folders = workspaceFolders.map((folder) => ({ uri: file(folder) }))

  const vscode = {
    Uri: {
      file,
      joinPath: (uri, ...parts) => file(path.join(uri.fsPath, ...parts)),
    },
    ViewColumn: { One: 1 },
    ColorThemeKind: { Light: 1, Dark: 2 },
    commands: {
      registerCommand(name, handler) {
        commands[name] = handler
        return event()
      },
    },
    window: {
      activeColorTheme: { kind: 2 },
      activeTextEditor: activeFile && { document: openDocument(file(activeFile)) },
      registerCustomEditorProvider(viewType, provider) {
        customEditorProvider = provider
        return event()
      },
      createWebviewPanel(viewType, title, column, options) {
        lastPanel = createPanel(options)
        return lastPanel
      },
      onDidChangeActiveColorTheme: event,
      showErrorMessage() {},
    },
    workspace: {
      workspaceFolders: folders.length ? folders : undefined,
      getWorkspaceFolder: (uri) =>
        folders.find((folder) => isInside(folder.uri.fsPath, uri.fsPath)),
      getConfiguration: () => ({
        get: (key) => workspaceConfig[key] ?? config[key],
        inspect: (key) => ({
          globalValue: config[key],
          workspaceValue: workspaceConfig[key],
        }),
      }),
      openTextDocument: async (uri) => openDocument(uri),
      onDidCloseTextDocument: event,
      onDidChangeTextDocument: event,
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
    delete require.cache[extensionFile]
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

module.exports = { startExtension, isInside }
