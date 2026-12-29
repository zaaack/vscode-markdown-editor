// The editor and the text views of the same file show the same line.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { createTextEditor, file, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')

const note = '/project/note.md'
const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')
const atTop = (line, character = 0) => ({ line, character, type: 3 })

/** Runs `check` for each way to open the editor, next to `textEditors`. */
const beside = (createEditors, check, hostOptions) => async (t) => {
  for (const entryPoint of ['explorerMenu', 'openWith']) {
    await t.test(entryPoint, async (t) => {
      t.mock.timers.enable({ apis: ['Date'], now: 1e6 })
      const textEditors = createEditors()
      const host = startExtension({ textEditors, ...hostOptions })
      const panel = await host.open[entryPoint](note)
      const scrollText = (textEditor, line, character = 0) => {
        textEditor.visibleRanges = [{ start: { line, character } }]
        host.onDidChangeTextEditorVisibleRanges.fire({ textEditor })
      }
      await check({ host, panel, textEditors, scrollText, wait: (ms) => t.mock.timers.tick(ms) })
    })
  }
}
const textView = () => [createTextEditor(file(note), text)]
const linesShown = ({ posted }) => posted.filter((m) => m.command === 'show-line').map((m) => m.line)
const asksLine = ({ posted }) => posted.some((m) => m.command === 'get-line')

describe('extension', () => {
  test('the editor follows the text view', beside(textView, ({ panel, textEditors, scrollText }) => {
    scrollText(textEditors[0], 12)
    scrollText(textEditors[0], 40, 4)
    // "line 40" has 7 characters
    assert.deepEqual(linesShown(panel), [12, 40 + 4 / 9])
  }))

  test('a comment selected in Sidemark is shown in the editor of its file', async () => {
    const { contributes, sidemark } = require('../package.json')
    const [{ viewType, revealCommand }] = sidemark.markdownEditors
    assert.equal(viewType, contributes.customEditors[0].viewType)
    // The scroll does not depend on the text views
    const host = startExtension({ config: { syncScroll: false } })
    const panel = await host.open.openWith(note)
    const other = await host.open.openWith('/project/other.md')
    const reveal = host.commands[revealCommand]
    const asked = ({ posted }) => posted.filter((m) => m.command === 'go-to-line').map((m) => m.line)
    reveal(file(note), 12)
    assert.deepEqual([asked(panel), asked(other)], [[11], []])
    panel.onDidDispose.fire()
    reveal(file(note), 20)
    assert.deepEqual(asked(panel), [11])
  })

  test('the text view follows the editor', beside(textView, async ({ panel, textEditors: [view] }) => {
    await panel.send({ command: 'scroll', top: 500 })
    assert.ok(asksLine(panel))
    await panel.send({ command: 'scroll-line', line: 12 })
    await panel.send({ command: 'scroll-line', line: 40.5 })
    await panel.send({ command: 'scroll-line', line: 1000 })
    assert.deepEqual(view.revealed.map(({ line }) => line), [12, 40, 99])
    assert.deepEqual(view.revealed.slice(0, 2), [atTop(12), atTop(40, 4)])
  }))

  test('the text view does not move the editor back', beside(textView, async ({ panel, textEditors, scrollText, wait }) => {
    await panel.send({ command: 'scroll-line', line: 12 })
    scrollText(textEditors[0], 11)
    wait(200)
    scrollText(textEditors[0], 12)
    assert.deepEqual(linesShown(panel), [])
    wait(200)
    scrollText(textEditors[0], 30)
    assert.deepEqual(linesShown(panel), [30])
  }))

  // The older version is on the left
  const diff = () => [createTextEditor({ ...file(note), scheme: 'git', toString: () => `git:${note}` }, text), ...textView()]
  test('diff: only the side of the file is followed and moved', beside(diff, async ({ panel, textEditors, scrollText, wait }) => {
    const [older, current] = textEditors
    scrollText(older, 50)
    assert.deepEqual(linesShown(panel), [])
    scrollText(current, 20)
    assert.deepEqual(linesShown(panel), [20])
    await panel.send({ command: 'scroll-line', line: 12 })
    assert.deepEqual([older.revealed, current.revealed], [[], [atTop(12)]])
  }))

  const both = () => [...textView(), ...textView()]
  test('a text view and a diff: both follow the editor', beside(both, async ({ panel, textEditors, scrollText }) => {
    scrollText(textEditors[1], 20)
    assert.deepEqual(linesShown(panel), [20])
    await panel.send({ command: 'scroll-line', line: 12 })
    for (const { revealed } of textEditors) assert.deepEqual(revealed, [atTop(12)])
  }))

  const other = () => [createTextEditor(file('/project/other.md'), text)]
  test('another file is left alone', beside(other, async ({ panel, textEditors, scrollText }) => {
    scrollText(textEditors[0], 20)
    await panel.send({ command: 'scroll', top: 500 })
    await panel.send({ command: 'scroll-line', line: 12 })
    assert.deepEqual([linesShown(panel), asksLine(panel), textEditors[0].revealed], [[], false, []])
  }))

  test('typing in the editor does not move it', beside(textView, ({ host, panel, textEditors, scrollText, wait }) => {
    const change = { document: { ...textEditors[0].document, getText: () => '' }, contentChanges: [] }
    host.onDidChangeTextDocument.fire(change)
    scrollText(textEditors[0], 20)
    assert.deepEqual(linesShown(panel), [])
    // Typing in the text view does
    wait(1000)
    panel.active = false
    host.onDidChangeTextDocument.fire(change)
    scrollText(textEditors[0], 30)
    assert.deepEqual(linesShown(panel), [30])
  }))

  test('a hidden editor follows once it is shown', beside(textView, ({ panel, textEditors, scrollText }) => {
    panel.visible = false
    panel.onDidChangeViewState.fire({})
    scrollText(textEditors[0], 20)
    assert.deepEqual(linesShown(panel), [])
    panel.visible = true
    panel.onDidChangeViewState.fire({})
    panel.onDidChangeViewState.fire({})
    assert.deepEqual(linesShown(panel), [20])
  }))

  const opened = ({ posted }) => posted.find((m) => m.type === 'init')
  test('the editor opens on the line of the text view', beside(() => [createTextEditor(file(note), text, 33)], async ({ panel }) => {
    await panel.send({ command: 'ready' })
    assert.equal(opened(panel).line, 33)
  }))

  test('without a text view, the editor opens where it was', beside(() => [], async ({ panel }) => {
    await panel.send({ command: 'scroll', top: 500 })
    await panel.send({ command: 'ready' })
    assert.deepEqual([opened(panel).line, opened(panel).scrollTop, asksLine(panel)], [undefined, 500, false])
  }))

  test('can be turned off', beside(textView, async ({ panel, textEditors, scrollText }) => {
    await panel.send({ command: 'ready' })
    scrollText(textEditors[0], 20)
    await panel.send({ command: 'scroll', top: 500 })
    await panel.send({ command: 'scroll-line', line: 12 })
    assert.equal(opened(panel).line, undefined)
    assert.deepEqual([linesShown(panel), asksLine(panel), textEditors[0].revealed], [[], false, []])
  }, { config: { syncScroll: false } }))
})

describe('headings that stay at the top of the text view', () => {
  // As VS Code does it: https://github.com/microsoft/vscode, `_computeScrollTopToRevealRange`
  const sticky = { 'editor.stickyScroll.enabled': true, 'editor.stickyScroll.maxLineCount': 5 }
  const fill = (count) => Array.from({ length: count }, (_, i) => `text ${i}`)
  const lines = [
    '---', 'title: not a heading', '---', '# Title', ...fill(10), // 4 to 13
    '## A', ...fill(10), // 15 to 24
    '### B', '```sh', '# not a heading', '```', ...fill(10), // 29 to 38
    'C', '---', ...fill(10), // 41 to 50
    '# Last', ...fill(30),
  ]
  const view = () => [createTextEditor(file(note), lines.join('\n'))]
  /** Line of the text, and how many headings are above it */
  const cases = [[3, 0], [8, 1], [14, 1], [20, 2], [25, 2], [27, 3], [33, 3], [39, 1], [46, 2], [51, 0], [60, 1]]

  const inText = (createEditors, vscodeConfig, rowsAbove, isSticky = true) =>
    beside(createEditors, async ({ panel, textEditors, scrollText, wait }) => {
      const view = textEditors[0]
      for (const [line, headings] of cases) {
        await panel.send({ command: 'scroll-line', line })
        const hidden = isSticky ? headings : 0
        const first = view.revealed.pop().line - rowsAbove
        assert.equal(first, line - hidden, `line ${line} is right under ${hidden} headings`)
        // And back: the editor stays on the same line
        wait(1000)
        scrollText(view, first)
        assert.equal(linesShown(panel).pop(), line)
      }
    }, { vscodeConfig })

  test('are left out, in both directions', inText(view, sticky, 5))
  test('sticky scroll turned off', inText(view, { ...sticky, 'editor.stickyScroll.enabled': false }, 0, false))
  test('lines kept around the caret', inText(view, { ...sticky, 'editor.cursorSurroundingLines': 8 }, 8))

  const inDiff = () => view().map((editor) => ({ ...editor, viewColumn: undefined }))
  test('diff', inText(inDiff, sticky, 5))
  test('diff that hides the unchanged regions: no headings', inText(
    inDiff, { ...sticky, 'diffEditor.hideUnchangedRegions.enabled': true }, 0, false
  ))

  test('no more headings than the setting', beside(view, async ({ panel, textEditors: [view], scrollText, wait }) => {
    await panel.send({ command: 'scroll-line', line: 33 })
    // Two of the three headings: the line is on the third row
    assert.equal(view.revealed.pop().line - 2, 31)
    wait(1000)
    scrollText(view, 31)
    assert.deepEqual(linesShown(panel), [33])
  }, { vscodeConfig: { ...sticky, 'editor.stickyScroll.maxLineCount': 2 } }))

  const wrapped = () => [createTextEditor(file(note), ['# Title', 'x'.repeat(200), 'y'.repeat(200), 'end'].join('\n'))]
  test('the rows of a wrapped line count', beside(wrapped, async ({ panel, textEditors: [view], scrollText, wait }) => {
    // 4 rows below: the end of line 1 has 2 more, then line 2 has 5
    await panel.send({ command: 'scroll-line', line: 1.4 })
    assert.deepEqual(view.revealed.pop(), atTop(2, 40))
    wait(1000)
    scrollText(view, 1, 80)
    assert.deepEqual(linesShown(panel), [1 + 120 / 202])
  }, { vscodeConfig: { ...sticky, 'editor.wordWrap': 'wordWrapColumn', 'editor.wordWrapColumn': 40 } }))
})

const blocks = [
  '```js\n' + 'const a = 1\n'.repeat(25) + '```',
  'some text\n'.repeat(12).trimEnd(),
  '| a  | b |\n| -- | - |\n' + '| 10 | x |\n'.repeat(15).trimEnd(),
  '- a\n- b\n- c',
]
const markdown = Array.from({ length: 24 }, (_, i) => `## Section ${i + 1}\n\n${blocks[i % 4]}\n`).join('\n')
const lineOf = (name) => markdown.split('\n').indexOf(`## ${name}`)

describe('webview', options, () => {
  const settle = ({ page }) => page.waitForTimeout(250)
  const post = async (editor, message) => {
    await editor.page.evaluate((message) => window.postMessage(message, '*'), message)
    await settle(editor)
  }
  const sentLines = ({ page }) =>
    page.evaluate(() => window.sent.filter((m) => m.command === 'scroll-line').map((m) => m.line))
  const scrollTopOf = ({ page }) =>
    page.evaluate(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.scrollTop)
  /** Distance of a heading from the top of the view, in pixels. */
  const distanceOf = ({ page }, name) =>
    page.evaluate((name) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      if (currentMode === 'sv') {
        return 10 + element.value.split('\n').indexOf(`## ${name}`) * 22 - element.scrollTop
      }
      const heading = [...element.querySelectorAll('h2')].find((h) => h.textContent.trim().endsWith(name))
      return heading.getBoundingClientRect().top - element.getBoundingClientRect().top
    }, name)
  const scrollBy = async (editor, distance) => {
    await editor.page.evaluate((distance) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.scrollTop += distance
    }, distance)
    await settle(editor)
  }
  const isAtTop = async (editor, name, message = name) => {
    let distance = await distanceOf(editor, name)
    // The editor corrects its place while the blocks above change of height, for 2 seconds
    for (let i = 0; i < 20 && Math.abs(distance) >= 3; i++) {
      await editor.page.waitForTimeout(100)
      distance = await distanceOf(editor, name)
    }
    assert.ok(Math.abs(distance) < 3, `${message}: ${distance}px from the top`)
  }

  const inMode = (mode, check) =>
    inEditor(markdown, async (editor) => {
      await editor.page.setViewportSize({ width: 1400, height: 900 })
      await editor.switchTo(mode)
      await settle(editor)
      await check(editor)
    })

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: follows the text view, and does not answer`, inMode(mode, async (editor) => {
      for (const name of ['Section 5', 'Section 14', 'Section 3']) {
        await post(editor, { command: 'show-line', line: lineOf(name) })
        await isAtTop(editor, name)
        // As the extension does after each scroll
        await post(editor, { command: 'get-line' })
      }
      await post(editor, { command: 'show-line', line: 0 })
      await post(editor, { command: 'get-line' })
      assert.equal(await scrollTopOf(editor), 0)
      assert.deepEqual(await sentLines(editor), [])
    }))

    test(`${mode}: tells the line once the user scrolls`, inMode(mode, async (editor) => {
      for (const name of ['Section 5', 'Section 14', 'Section 3']) {
        await scrollBy(editor, await distanceOf(editor, name))
        await post(editor, { command: 'get-line' })
        await post(editor, { command: 'get-line' })
      }
      await scrollBy(editor, -1e6)
      await post(editor, { command: 'get-line' })
      const lines = await sentLines(editor)
      const expected = [...['Section 5', 'Section 14', 'Section 3'].map(lineOf), 0]
      assert.equal(lines.length, expected.length, `sent ${lines}`)
      lines.forEach((line, i) => assert.ok(Math.abs(line - expected[i]) < 0.5, `${line}, not ${expected[i]}`))
    }))

    test(`${mode}: opens on the line of the text view`, inEditor(markdown, async (editor) => {
      await settle(editor)
      await isAtTop(editor, 'Section 14')
      await post(editor, { command: 'get-line' })
      assert.deepEqual(await sentLines(editor), [])
    }, { line: lineOf('Section 14'), scrollTop: 100, options: { mode } }))
  }

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: with a preview, the same text is at the same height on the screen`, inMode(mode, async (editor) => {
      const top = await editor.page.evaluate(() =>
        window.vditor.vditor[window.vditor.vditor.currentMode].element.getBoundingClientRect().top)
      await scrollBy(editor, (await distanceOf(editor, 'Section 14')) + top + 22)
      await post(editor, { command: 'get-line', above: 22 })
      const lines = await sentLines(editor)
      assert.equal(lines.length, 1)
      assert.ok(Math.abs(lines[0] - lineOf('Section 14')) < 0.5, `${lines[0]}, not ${lineOf('Section 14')}`)
      await post(editor, { command: 'show-line', line: lineOf('Section 5'), above: 22 })
      await editor.page.waitForTimeout(600)
      const distance = await distanceOf(editor, 'Section 5')
      assert.ok(Math.abs(distance + top + 22) < 3, `${distance}px, not ${-top - 22}px`)
      await post(editor, { command: 'show-line', line: 0, above: 22 })
      assert.equal(await scrollTopOf(editor), 0)
    }))
  }

  for (const [name, part] of [['top', 0], ['middle', 0.5]]) {
    test(`follows a preview that tells the line at its ${name}`, inMode('ir', async (editor) => {
      const [top, height] = await editor.page.evaluate(() =>
        [window.vditor.vditor.ir.element.getBoundingClientRect().top, window.innerHeight])
      const [above, below] = [22, 80]
      /** Where the heading must be, from the top of the view */
      const expected = part * (above + height + below) - above - top
      await scrollBy(editor, (await distanceOf(editor, 'Section 10')) - expected)
      // The second one goes further, in the same move
      for (const section of ['Section 10', 'Section 14']) {
        await post(editor, { command: 'show-line', line: lineOf(section), above, below })
        const distance = await distanceOf(editor, section)
        assert.ok(Math.abs(distance - expected) < 3, `${section}: ${distance}px, not ${expected}px`)
      }
    }))
  }

  test('tells the line without a scroll when a relay opens', inMode('ir', async (editor) => {
    await post(editor, { command: 'show-line', line: lineOf('Section 14') })
    await isAtTop(editor, 'Section 14')
    await post(editor, { command: 'get-line', isForced: true })
    const [line, ...others] = await sentLines(editor)
    assert.deepEqual(others, [])
    assert.ok(Math.abs(line - lineOf('Section 14')) < 0.5, `${line}`)
  }))

  test('follows after each change of mode, with typing', inEditor(markdown, async (editor) => {
    await editor.page.setViewportSize({ width: 1400, height: 900 })
    let added = 0
    for (const mode of ['ir', 'sv', 'wysiwyg', 'ir', 'sv', 'wysiwyg']) {
      await editor.switchTo(mode)
      await settle(editor)
      await editor.placeCaretAfter('Section 1')
      await editor.type('Z')
      await editor.page.keyboard.press('Backspace')
      if (mode === 'sv') {
        await editor.type('\n\nadded')
        added += 2
      }
      await settle(editor)
      const before = (await sentLines(editor)).length
      await post(editor, { command: 'show-line', line: lineOf('Section 14') + added })
      await isAtTop(editor, 'Section 14', mode)
      await post(editor, { command: 'get-line' })
      assert.equal((await sentLines(editor)).length, before, mode)
    }
  }))

  test('a change made in the text view does not count as a scroll', inMode('ir', async (editor) => {
    await post(editor, { command: 'show-line', line: lineOf('Section 14') })
    await post(editor, { command: 'update', content: markdown + '\nmore\n' })
    await post(editor, { command: 'get-line' })
    assert.deepEqual(await sentLines(editor), [])
  }))
})
