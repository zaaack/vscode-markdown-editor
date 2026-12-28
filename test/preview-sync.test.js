// The relay: a small text view under the editor, for the markdown previews to scroll with it.
const assert = require('node:assert/strict')
const path = require('node:path')
const { describe, test } = require('node:test')
const { createTabGroups, createTextEditor, file, gitFile, startExtension } = require('./helpers/extension-host')

const note = '/project/note.md'
const other = '/project/other.md'
const command = 'markdown-editor.togglePreviewSync'
const text = Array.from({ length: 100 }, (_, i) => (i === 50 || i === 51 ? '' : `line ${i}`)).join('\n')
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** The relay has shown its first line, and follows. */
const opened = () => wait(450)

const inEditor = (fsPath) => ({ input: { viewType: 'markdown-editor.customEditor', uri: file(fsPath) } })
const inText = (fsPath) => ({ input: { uri: file(fsPath) } })
/** For VS Code, the tab of a diff of custom editors has no input. */
const inDiff = () => ({ input: undefined })

/** Starts the extension in a window that does what VS Code does with the groups and text views. */
function startWindow(groups, hostOptions = {}) {
  const tabGroups = createTabGroups(...groups)
  const textEditors = []
  let host
  /** A text view of one row */
  const createRow = (uri, viewColumn) => {
    const view = createTextEditor(uri, text)
    const lines = text.split('\n')
    const { revealRange } = view
    const show = (line) => {
      const range = { start: { line, character: 0 }, end: { line, character: lines[line].length } }
      const isSame = JSON.stringify(view.visibleRanges) === JSON.stringify([range])
      view.visibleRanges = [range]
      if (!isSame) host.onDidChangeTextEditorVisibleRanges.fire({ textEditor: view })
    }
    Object.assign(view, {
      viewColumn, show,
      revealRange: (range, type) => {
        revealRange(range, type)
        show(range.start.line)
      },
    })
    view.visibleRanges = [{ start: { line: 0, character: 0 }, end: { line: 0, character: lines[0].length } }]
    return view
  }
  const update = () => {
    const isShown = ({ document, viewColumn }) => tabGroups.all.some((group) =>
      group.viewColumn === viewColumn && group.activeTab?.input?.uri?.toString() === document.uri.toString())
    textEditors.splice(0, textEditors.length, ...textEditors.filter(isShown))
  }
  tabGroups.onDidChangeTabs(update)
  for (const { activeTab, viewColumn } of tabGroups.all) {
    if (activeTab?.input?.uri && !activeTab.input.viewType) textEditors.push(createRow(activeTab.input.uri, viewColumn))
  }

  host = startExtension({ textEditors, tabGroups, ...hostOptions })
  host.onCommand = async (name, layout) => {
    const active = tabGroups.all.indexOf(tabGroups.activeTabGroup)
    if (name === 'workbench.action.newGroupBelow') tabGroups.activeTabGroup = tabGroups.addGroup(active + 1)
    if (name === 'workbench.action.focusAboveGroup') tabGroups.activeTabGroup = tabGroups.all[active - 1]
    if (name === 'vscode.getEditorLayout') return { orientation: 1, groups: tabGroups.all.map(() => ({ size: 400 })) }
    if (name === 'vscode.setEditorLayout') host.sizes = layout.groups.map(({ size }) => size)
  }
  host.onShowText = async (uri, { viewColumn }) => {
    const group = tabGroups.all[viewColumn - 1]
    tabGroups.activeTabGroup = group
    textEditors.push(createRow(uri, viewColumn))
    tabGroups.show(group, { input: { uri } })
  }
  const relays = () => textEditors.map(({ document, viewColumn }) => [document.uri.fsPath, viewColumn])
  return { host, tabGroups, textEditors, relays, toggle: () => host.run(command) }
}

describe('the button', () => {
  test('opens a small text view under the editor, and closes it', async () => {
    const { host, tabGroups, relays, toggle } = startWindow([[inEditor(note)]])
    const panel = await host.open.openWith(note)
    await toggle()
    assert.deepEqual(relays(), [[path.resolve(note), 2]])
    assert.deepEqual(host.sizes, [720, 80])
    assert.ok(host.executed.some(([name]) => name === 'workbench.action.lockEditorGroup'))
    assert.equal(tabGroups.activeTabGroup, tabGroups.all[0])
    await opened()
    // The text goes to the line of the editor
    assert.ok(panel.posted.some((m) => m.command === 'get-line' && m.isForced))
    assert.ok(!panel.posted.some((m) => m.command === 'show-line'))
    await toggle()
    assert.deepEqual(relays(), [])
    assert.equal(tabGroups.all.length, 1)
  })

  test('its height can be set', async () => {
    const { host, toggle } = startWindow([[inEditor(note)]], { config: { previewSyncHeight: 120 } })
    await host.open.openWith(note)
    await toggle()
    assert.deepEqual(host.sizes, [680, 120])
  })

  test('without a markdown editor, tells what to do', async () => {
    const { host, relays, toggle } = startWindow([[inText(note)]])
    await toggle()
    assert.equal(host.infos.length, 1)
    assert.deepEqual(relays(), [[path.resolve(note), 1]])
  })

  test('an older version of VS Code only lacks this', async () => {
    const host = startExtension()
    const panel = await host.open.openWith(note)
    await panel.send({ command: 'scroll', top: 10 })
    await host.run(command)
    assert.match(host.infos[0], /1\.67/)
  })
})

describe('the small text view', () => {
  test('follows the editor, and moves it', async () => {
    const { host, textEditors, toggle } = startWindow([[inEditor(note)]])
    const panel = await host.open.openWith(note)
    await toggle()
    await opened()
    const [relay] = textEditors
    await panel.send({ command: 'scroll', top: 500 })
    assert.ok(panel.posted.some((m) => m.command === 'get-line' && !m.isForced))
    await panel.send({ command: 'scroll-line', line: 40 })
    assert.deepEqual(relay.revealed.pop(), { line: 40, character: 0, type: 1 })
    // Not an empty line
    await panel.send({ command: 'scroll-line', line: 50 })
    assert.equal(relay.revealed.pop().line, 52)
    await wait(350)
    // The preview was scrolled
    relay.show(60)
    assert.deepEqual(panel.posted.pop(), { command: 'show-line', line: 60, above: 22, below: 80 })
  })

  test('is closed with the editor', async () => {
    const { host, tabGroups, relays, toggle } = startWindow([[inEditor(note)]])
    const panel = await host.open.openWith(note)
    await toggle()
    await opened()
    panel.dispose()
    await tabGroups.close(tabGroups.all[0].tabs[0])
    await wait(20)
    assert.deepEqual(relays(), [])
  })

  test('switches files with the editor', async () => {
    const { host, tabGroups, relays, toggle } = startWindow([[inEditor(note)]])
    await host.open.openWith(note)
    await toggle()
    await opened()
    await host.open.openWith(other)
    tabGroups.show(tabGroups.all[0], inEditor(other))
    await opened()
    assert.deepEqual(relays(), [[path.resolve(other), 2]])
    assert.equal(tabGroups.activeTabGroup, tabGroups.all[0])
  })

  test('is found again when VS Code starts', async () => {
    const workspaceState = {}
    const first = startWindow([[inEditor(note)]], { workspaceState })
    await first.host.open.openWith(note)
    await first.toggle()
    await opened()
    const second = startWindow([[inEditor(note)], [inText(note)]], { workspaceState })
    // The editor is only there later
    second.tabGroups.onDidChangeTabs.fire()
    await second.host.open.openWith(note)
    assert.deepEqual(second.relays(), [[path.resolve(note), 2]])
    await second.toggle()
    assert.deepEqual(second.relays(), [])
  })

  test('a text view that the user opened is left alone', async () => {
    const { host, relays, tabGroups } = startWindow([[inEditor(note)], [inText(note)]])
    await host.open.openWith(note)
    tabGroups.onDidChangeTabs.fire()
    assert.deepEqual(relays(), [[path.resolve(note), 2]])
  })

  test('in a diff', async () => {
    const { host, relays, toggle, tabGroups } = startWindow([[inDiff()]])
    const older = await host.openSide(gitFile(note, 'HEAD'), text)
    const current = await host.openSide(file(note), text)
    for (const panel of [older, current]) panel.viewColumn = 1
    tabGroups.onDidChangeTabs.fire()
    // For the button to be there
    assert.equal(host.contexts['markdown-editor.isDiffActive'], true)
    await toggle()
    await opened()
    assert.deepEqual(relays(), [[path.resolve(note), 2]])
    await toggle()
    assert.deepEqual(relays(), [])
  })

  test('in a diff, a comment of Sidemark is shown at the same height in both sides', async () => {
    const { host, toggle, tabGroups } = startWindow([[inDiff()]])
    const older = await host.openSide(gitFile(note, 'HEAD'), text)
    const current = await host.openSide(file(note), text)
    for (const panel of [older, current]) panel.viewColumn = 1
    tabGroups.onDidChangeTabs.fire()
    await toggle()
    await opened()
    for (const panel of [older, current]) panel.posted.length = 0
    // At the top of the editor, and not of the preview, which starts higher
    host.run('markdown-editor.revealLine', file(note), 21)
    assert.deepEqual([older, current].map(({ posted }) => JSON.parse(JSON.stringify(posted))), [
      [{ command: 'show-line', line: 20 }],
      // The caret only goes there in the file
      [{ command: 'show-line', line: 20 }, { command: 'go-to-line', line: 20 }],
    ])
  })
})
