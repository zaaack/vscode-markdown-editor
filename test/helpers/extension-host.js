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

/**
 * The Git extension of VS Code. `commits` has the files of each commit, by their paths: `commit`
 * goes to one of them, as a commit or a change of branch does.
 */
const createGit = (commits, first, { enabled = true } = {}) => {
  const onDidChange = createEvent()
  const onDidOpenRepository = createEvent()
  const onDidChangeEnablement = createEvent()
  const reads = []
  const repository = {
    state: { HEAD: { commit: first }, onDidChange },
    show: async (ref, fsPath) => {
      reads.push(ref)
      if (commits[ref][fsPath] === undefined) throw new Error('Not in this commit')
      return commits[ref][fsPath]
    },
  }
  const git = {
    enabled,
    onDidChangeEnablement,
    getAPI: () => {
      if (!git.enabled) throw new Error('Git is disabled')
      return { onDidOpenRepository, onDidCloseRepository: createEvent(), getRepository: () => git.repository, toGitUri: ({ fsPath }, ref) => gitFile(fsPath, ref) }
    },
    /** Set to null for a file that is in no repository */
    repository,
    /** The commits that were read */
    reads,
    commit: (ref) => {
      repository.state.HEAD = { commit: ref }
      onDidChange.fire()
    },
    open: () => {
      git.repository = repository
      onDidOpenRepository.fire(repository)
    },
    enable: () => {
      git.enabled = true
      onDidChangeEnablement.fire(true)
    },
    /** What happens when a file or the index changes */
    touch: () => onDidChange.fire(),
  }
  return git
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

/** The tab groups of VS Code. Each of `groups` has the tabs of a group: the last one is shown. */
const createTabGroups = (...groups) => {
  const onDidChangeTabs = createEvent()
  const onDidChangeTabGroups = createEvent()
  const all = []
  const renumber = () => all.forEach((group, i) => (group.viewColumn = i + 1))
  const tabGroups = {
    all,
    onDidChangeTabs,
    onDidChangeTabGroups,
    /** Adds a group after the group `after` */
    addGroup: (after = all.length) => {
      const group = { tabs: [], activeTab: undefined }
      all.splice(after, 0, group)
      renumber()
      return group
    },
    /** Opens a tab in the group, or shows it if it is there */
    show: (group, tab) => {
      tab.group = group
      if (!group.tabs.includes(tab)) group.tabs.push(tab)
      group.activeTab = tab
      onDidChangeTabs.fire()
      return tab
    },
    close: async (tab) => {
      const { group } = tab
      group.tabs.splice(group.tabs.indexOf(tab), 1)
      if (group.activeTab === tab) group.activeTab = group.tabs[group.tabs.length - 1]
      if (!group.tabs.length && all.length > 1) all.splice(all.indexOf(group), 1)
      renumber()
      if (!all.includes(tabGroups.activeTabGroup)) tabGroups.activeTabGroup = all[0]
      onDidChangeTabs.fire()
    },
  }
  for (const tabs of groups) {
    const group = tabGroups.addGroup()
    for (const tab of tabs) tabGroups.show(group, tab)
  }
  tabGroups.activeTabGroup = all[0]
  return tabGroups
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
 * @param {object} [options.git] exports of the Git extension, see `createGit`. Not installed by default
 * @param {object} [options.tabGroups] see `createTabGroups`. Missing by default, as before VS Code 1.67
 * @param {object} [options.workspaceState] what the extension stored for the opened folder
 * @param {object} [options.extensions] other extensions, by their ids: their `contributes`, and their `files` by path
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
  git,
  tabGroups,
  workspaceState = {},
  extensions = {},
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
  const onDidChangeConfiguration = createEvent()
  /** Commands run by the extension, with their arguments */
  const executed = []
  /** Messages shown to the user */
  const infos = []
  /** What the extension tells the `when` clauses of package.json */
  const contexts = {}
  const warnings = []
  const onDidChangeExtensions = createEvent()
  /** Texts of the documents after each edit */
  const edits = []
  /** What each edit put in the document */
  const applied = []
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
        if (panel.isDisposed) return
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
  const documents = []
  const openDocument = (uri, text = '') => {
    const document = {
      uri,
      fileName: uri.fsPath,
      languageId: 'markdown',
      lineCount: 1,
      isDirty: false,
      getText: () => text,
      save: async () => true,
    }
    documents.push(document)
    return document
  }
  /** As VS Code does: all the ranges are those of the text before the changes. */
  const applyEdit = async ({ uri, changes }) => {
    if (host.refusedEdits > 0) {
      host.refusedEdits--
      return false
    }
    const document = documents.findLast((document) => document.uri.toString() === uri.toString())
    const before = document.getText()
    const eol = before.includes('\r\n') ? '\r\n' : '\n'
    const lines = before.split(eol)
    const offsetOf = ({ line, character }) => {
      if (!(character <= lines[line]?.length)) throw new Error(`No place ${line}:${character}`)
      return lines.slice(0, line).join(eol).length + (line ? eol.length : 0) + character
    }
    let text = before
    for (const { range, text: added } of [...changes].reverse()) {
      text = text.slice(0, offsetOf(range.start)) + added.replace(/\n/g, eol) + text.slice(offsetOf(range.end))
    }
    document.getText = () => text
    applied.push(changes.map(({ text }) => text))
    edits.push(text)
    return true
  }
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
      changes = []
      replace(uri, range, text) {
        this.uri = uri
        this.changes.push({ range, text })
      }
    },
    TextEditorRevealType: { InCenter: 1, AtTop: 3 },
    ViewColumn: { One: 1 },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
    commands: {
      registerCommand(name, handler) {
        commands[name] = handler
        return event()
      },
      /** Set `host.onCommand` to do what a command of VS Code does, and give its result */
      executeCommand: async (name, ...args) => {
        if (name === 'setContext') {
          contexts[args[0]] = args[1]
          return
        }
        executed.push([name, ...args])
        if (commands[name]) return commands[name](...args)
        // The extensions that have them are not installed
        if (/^(mrsf|markdown)\./.test(name)) throw new Error(`command '${name}' not found`)
        return host.onCommand?.(name, ...args)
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
      showInformationMessage: (message) => infos.push(message),
      /** Set `host.onShowText` to open the text view */
      showTextDocument: async (...args) => host.onShowText?.(...args),
      ...(tabGroups && { tabGroups }),
      showWarningMessage: (message) => warnings.push(message),
    },
    extensions: {
      onDidChange: onDidChangeExtensions,
      getExtension: (id) => {
        if (id === 'vscode.git' && git) return { activate: async () => git }
        if (extensions[id]) return { extensionUri: file(`/${id}`), packageJSON: { contributes: extensions[id].contributes } }
      },
    },
    workspace: {
      textDocuments: documents,
      onDidChangeConfiguration,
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
      applyEdit,
      onDidChangeTextDocument,
      fs: {
        createDirectory: async () => {},
        readFile: async ({ fsPath }) => {
          const [, id, ...parts] = fsPath.split(path.sep)
          const text = extensions[id]?.files[parts.join('/')]
          if (text === undefined) throw new Error(`No file ${fsPath}`)
          return Buffer.from(text)
        },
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
      workspaceState: {
        get: (key, fallback) => workspaceState[key] ?? fallback,
        update: async (key, value) => void (workspaceState[key] = value),
      },
    })
  } finally {
    Module._load = load
  }

  const host = {
    executed,
    infos,
    /** Calls a command of the extension. */
    run: (name, ...args) => commands[name](...args),
    contexts,
    warnings,
    onDidChangeExtensions,
    extensionPath: extensionUri.fsPath,
    /** Paths written through `vscode.workspace.fs`. Nothing reaches the real disk. */
    writes,
    /** `fire` them as VS Code does. */
    onDidChangeTextEditorVisibleRanges,
    onDidChangeTextDocument,
    onDidChangeActiveColorTheme,
    commands,
    onDidCloseTextDocument,
    onDidChangeConfiguration,
    edits,
    applied,
    /** How many of the next edits VS Code refuses */
    refusedEdits: 0,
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
  return host
}

module.exports = { startExtension, createGit, createTabGroups, createTextEditor, file, gitFile, isInside }
