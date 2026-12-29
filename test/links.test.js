// What a click on a link of the text opens. Runs out/links.js with a minimal fake `vscode` module.
const assert = require('node:assert/strict')
const { beforeEach, test } = require('node:test')
const Module = require('node:module')
const path = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')

const file = (fsPath) => ({ fsPath: path.resolve(fsPath), toString: () => `file://${path.resolve(fsPath)}` })
const FileType = { File: 1, Directory: 2 }
/** The files that exist, by their paths */
let files
/** The commands of VS Code that were run, with where they lead */
let executed
let errors
/** `workbench.editor.mouseBackForwardToNavigate` */
let mouseSetting
/** What VS Code does while it opens a file */
let onOpen
const vscode = {
  FileType,
  Uri: { file, parse: (text) => (text.startsWith('file:') ? file(fileURLToPath(text)) : { toString: () => text }) },
  commands: {
    executeCommand: async (name, uri) => {
      executed.push(uri ? [name, uri.fsPath ?? uri.toString()] : [name])
      await onOpen?.(uri)
    },
  },
  workspace: {
    getConfiguration: () => ({ get: () => mouseSetting }),
    fs: {
      stat: async ({ fsPath }) => {
        const type = files[fsPath]
        if (!type) throw new Error('No such file')
        return { type }
      },
    },
  },
}
const load = Module._load
Module._load = (request, ...args) => (request === 'vscode' ? vscode : load(request, ...args))
const { HeadingFollower, navigate, openMarkdownLink } = require('../out/links')
Module._load = load

const inProject = (name) => path.resolve('/project', name)
const click = (href, from = '/project/docs/guide.md') => openMarkdownLink(file(from), href, (message) => errors.push(message))
const opened = (name) => [['vscode.open', inProject(name)]]

/** The editor of a file. `posted` has what its webview got. */
const openEditor = (name, active = true) => {
  const listeners = []
  const disposables = []
  const posted = []
  const panel = {
    active,
    webview: { postMessage: (message) => posted.push(message) },
    onDidChangeViewState: (listener) => listeners.push(listener),
  }
  const follower = new HeadingFollower(file(inProject(name)), panel, disposables)
  return {
    posted,
    start: () => follower.start(),
    activate: () => {
      panel.active = true
      listeners.forEach((listener) => listener())
    },
    dispose: () => disposables.forEach((disposable) => disposable.dispose()),
  }
}
const arrival = (heading, isSameFile = false) => ({ command: 'arrive', heading, isSameFile })

beforeEach(() => {
  executed = []
  errors = []
  mouseSetting = true
  onOpen = undefined
  files = {}
  for (const name of ['README.md', 'docs/guide.md', 'docs/my file.md', 'docs/a#b.md', 'docs/100%.md', 'docs/50%25.md', 'docs/été.md']) {
    files[inProject(name)] = FileType.File
  }
  files[inProject('docs/images')] = FileType.Directory
})

for (const [href, name] of [
  ['../README.md', 'README.md'],
  ['../README.md#the-steps', 'README.md'],
  ['my%20file.md', 'docs/my file.md'],
  ['my%20file.md#the-steps', 'docs/my file.md'],
  ['my file.md', 'docs/my file.md'],
  ['<my file.md>', 'docs/my file.md'],
  ['<my file.md#the-steps>', 'docs/my file.md'],
  ['%C3%A9t%C3%A9.md', 'docs/été.md'],
  ['a#b.md', 'docs/a#b.md'],
  ['a%23b.md#the-steps', 'docs/a#b.md'],
  ['a#b.md#the-steps', 'docs/a#b.md'],
  ['100%.md', 'docs/100%.md'],
  ['50%25.md', 'docs/50%25.md'],
]) {
  test(`${href} opens ${name}`, async () => {
    await click(href)
    assert.deepEqual([executed, errors], [opened(name), []])
  })
}

test('a folder is shown in the explorer', async () => {
  await click('images')
  assert.deepEqual([executed, errors], [[['revealInExplorer', inProject('docs/images')]], []])
})

test('a message tells which file does not exist', async () => {
  for (const href of ['gone.md', 'gone%20too.md#the-steps']) await click(href)
  assert.deepEqual(executed, [])
  assert.deepEqual(errors, [`File not found: ${inProject('docs/gone.md')}`, `File not found: ${inProject('docs/gone too.md')}`])
})

test('the links to other places are opened as they are', async () => {
  const links = ['https://example.com/a%20b#c', 'http://example.com', 'mailto:someone@example.com']
  for (const href of [...links, 'mdc:https:/example.com/x']) await click(href)
  assert.deepEqual(executed, [...links, 'https://example.com/x'].map((href) => ['vscode.open', href]))
  assert.deepEqual(errors, [])
})

test('a file: link opens its file, at its heading', async () => {
  const editor = openEditor('docs/my file.md')
  editor.start()
  const href = pathToFileURL(inProject('docs/my file.md')).href
  await click(`${href}#the-steps`)
  assert.deepEqual([executed, errors], [opened('docs/my file.md'), []])
  assert.deepEqual(editor.posted, [arrival('the-steps')])
  await click(href)
  assert.deepEqual(editor.posted.slice(1), [arrival(undefined)])
  await click(pathToFileURL(inProject('docs/a#b.md')).href)
  assert.deepEqual(executed.slice(2), opened('docs/a#b.md'))
  await click(pathToFileURL(inProject('gone.md')).href)
  assert.deepEqual(errors, [`File not found: ${inProject('gone.md')}`])
  editor.dispose()
})

test('nothing for a heading of the same text, where the webview goes itself', async () => {
  await click('#the-steps')
  assert.deepEqual([executed, errors], [[], []])
})

test('the editor that opens gets the heading once its webview is ready, and only once', async () => {
  let editor
  onOpen = () => (editor = openEditor('README.md'))
  await click('../README.md#the-steps')
  assert.deepEqual(editor.posted, [])
  editor.start()
  editor.start()
  assert.deepEqual(editor.posted, [arrival('the-steps')])
  editor.dispose()
})

test('an editor that is open already gets it at once, or when it is shown', async () => {
  const [other, shown, hidden] = [openEditor('docs/guide.md'), openEditor('README.md'), openEditor('docs/my file.md', false)]
  for (const editor of [other, shown, hidden]) editor.start()
  await click('../README.md#the-steps')
  assert.deepEqual(shown.posted, [arrival('the-steps')])
  await click('my%20file.md#the-end')
  assert.deepEqual(hidden.posted, [])
  hidden.activate()
  assert.deepEqual(hidden.posted, [arrival('the-end')])
  await click('../README.md')
  assert.deepEqual(shown.posted.slice(1), [arrival(undefined)], 'a link without a heading')
  assert.deepEqual(other.posted, [])
  await click('guide.md#the-steps')
  assert.deepEqual(other.posted, [arrival('the-steps', true)], 'a link of a file to itself')
  for (const editor of [other, shown, hidden]) editor.dispose()
})

test('the heading is forgotten if the file opened in another editor', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  await click('../README.md#the-steps')
  t.mock.timers.tick(60000)
  const editor = openEditor('README.md')
  editor.start()
  assert.deepEqual(editor.posted, [])
  editor.dispose()
})

test('the buttons of the mouse go to the files before and after, unless the user does not want it', async () => {
  await navigate(true)
  await navigate(false)
  mouseSetting = false
  await navigate(true)
  assert.deepEqual(executed, [['workbench.action.navigateBack'], ['workbench.action.navigateForward']])
})
