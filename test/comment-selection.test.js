// Adding a comment of Sidemark on what is selected.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')

const note = '/project/note.md'

describe('extension', () => {
  const extensions = { 'wictor.mrsf-vscode': { contributes: {}, files: {} } }
  const place = { start: { line: 0, column: 4 }, end: { line: 1, column: 3 } }
  const start = async (way = 'openWith') => {
    const host = startExtension({ extensions, activeFile: note })
    const calls = []
    host.commands['mrsf.addInlineComment'] = (...args) => calls.push(args)
    const panel = way === 'side' ? await host.openSide(file(note), 'one two\r\nthree') : await host.open[way](note)
    return { host, calls, panel }
  }

  test('the command is only shown with Sidemark', () => {
    const name = 'markdown-editor.hasSidemark'
    assert.equal(startExtension({ extensions }).contexts[name], true)
    const installed = {}
    const host = startExtension({ extensions: installed })
    assert.equal(host.contexts[name], false)
    Object.assign(installed, extensions)
    host.onDidChangeExtensions.fire()
    assert.equal(host.contexts[name], true)
  })

  test('it has the keys of Sidemark, and the other keys are still there', () => {
    const { keybindings } = require('../package.json').contributes
    assert.deepEqual(keybindings.map(({ command, key }) => [command, key]), [
      ['markdown-editor.openEditor', 'ctrl+shift+alt+m'],
      ['markdown-editor.addComment', 'ctrl+alt+m ctrl+i'],
    ])
  })

  for (const way of ['openWith', 'explorerMenu']) {
    test(`it asks the active editor what is selected (${way})`, async () => {
      const { host, panel } = await start(way)
      const asked = () => panel.posted.filter(({ command }) => command === 'get-selection').length
      host.commands['markdown-editor.addComment']()
      assert.equal(asked(), 1)
      panel.active = false
      host.commands['markdown-editor.addComment']()
      assert.equal(asked(), 1)
      panel.active = true
      panel.dispose()
      host.commands['markdown-editor.addComment']()
      assert.equal(asked(), 1)
    })
  }

  test('in a diff, it asks the side that the user used last, or the file', async () => {
    const host = startExtension({ extensions })
    const sides = [await host.openSide(gitFile(note), 'a'), await host.openSide(file(note), 'b')]
    await new Promise((resolve) => setTimeout(resolve, 5))
    const asked = () => {
      host.commands['markdown-editor.addComment']()
      return sides.map(({ posted }) => posted.splice(0).filter(({ command }) => command === 'get-selection').length)
    }
    sides.forEach((side) => (side.active = false))
    assert.deepEqual(asked(), [0, 1])
    // VS Code may tell that none is active, or the wrong one
    for (const active of [undefined, ...sides]) {
      sides.forEach((side) => (side.active = side === active))
      await sides[1].send({ command: 'used' })
      assert.deepEqual(asked(), [0, 1])
      await sides[0].send({ command: 'used' })
      assert.deepEqual(asked(), [1, 0])
    }
  })

  test('Sidemark is given the place in the file', async () => {
    const { calls, panel } = await start('side')
    await panel.send({ command: 'add-comment', content: 'one two\nthree', place })
    const [[uri, range]] = calls
    assert.equal(uri.fsPath, note)
    assert.deepEqual([range.start, range.end], [{ line: 0, character: 4 }, { line: 1, character: 3 }])
  })

  test('once what was just typed is in the file', async () => {
    const { calls, panel } = await start('side')
    await Promise.all([
      panel.send({ command: 'add-comment', content: 'one twos\nthree', place }),
      panel.send({ command: 'edit', content: 'one twos\nthree', isLeaving: true }),
    ])
    assert.equal(calls.length, 1)
  })

  test('nothing is added if the file is another one, or without a place', async () => {
    const { host, calls, panel } = await start('side')
    await panel.send({ command: 'add-comment', content: 'other', place })
    for (const problem of ['empty', 'unknown', 'older']) await panel.send({ command: 'add-comment', content: '', problem })
    assert.deepEqual(calls, [])
    assert.equal(new Set(host.warnings).size, 4)
  })
})

describe('webview', options, () => {
  /** Selects from the start of `from` to the end of `to`, in what is shown. */
  const select = ({ page }, from, to = from) => page.evaluate(([from, to]) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    if (currentMode === 'sv') {
      element.focus()
      element.setSelectionRange(element.value.indexOf(from), element.value.indexOf(to) + to.length)
      return
    }
    const find = (text, isEnd) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const { data, parentElement } = walker.currentNode
        const at = data.indexOf(text)
        if (at >= 0 && parentElement.getClientRects().length) return [walker.currentNode, at + (isEnd ? text.length : 0)]
      }
      throw new Error(`Not found: ${text}`)
    }
    element.focus()
    getSelection().setBaseAndExtent(...find(from), ...find(to, true))
  }, [from, to])
  const ask = async ({ page }) => {
    await page.evaluate(() => window.postMessage({ command: 'get-selection' }, '*'))
    await page.waitForFunction(() => window.sent.some((m) => m.command === 'add-comment'))
    return page.evaluate(() => window.sent.splice(0).filter((m) => m.command === 'add-comment').pop())
  }
  const textAt = ({ content, place: { start, end } }) => {
    const lines = content.split('\n')
    const offsetOf = ({ line, column }) => lines.slice(0, line).join('\n').length + (line ? 1 : 0) + column
    return content.slice(offsetOf(start), offsetOf(end))
  }
  const inAll = (markdown, check) => async (t) => {
    for (const mode of ['ir', 'wysiwyg', 'sv']) {
      await t.test(mode, inEditor(markdown, async (editor) => {
        await editor.switchTo(mode)
        await check(editor, mode)
      }))
    }
  }

  const text = [
    '---', 'title: "One"', '', 'author: "Two"', '---', '', '# Title of it', '',
    'one two **three** four [here](http://here.b/four) or `code` four', 'next line', '',
    '- item one', '- item two', '  - inside', '', '> quoted text', '',
    '| cell a | cell b |', '| ------ | ------ |', '| cell c | cell d |', '',
    '```js', 'first()', '', 'second()', '```', '', 'one two again', '',
  ].join('\n')
  // What is selected, then what is found in the file
  const cases = {
    'a word': ['two', 'two', 'two'],
    'a part of a word': ['hre', 'hre', 'hre'],
    'across what is bold': ['two', ' four ', 'two **three** four'],
    'a link and more': ['here', ' or ', 'here](http://here.b/four) or'],
    'two lines': ['next', 'line', 'next line'],
    'several blocks': ['Title', 'item two', text.slice(text.indexOf('Title'), text.indexOf('item two') + 8)],
    'a quote': ['quoted text', 'quoted text', 'quoted text'],
    'two cells': ['cell c', 'cell d', 'cell c | cell d'],
    'the front matter': ['title', 'author', 'title: "One"\n\nauthor'],
    code: ['first', 'second', 'first()\n\nsecond'],
    'words that are repeated': ['two again', 'two again', 'two again'],
  }
  for (const [name, [from, to, expected]] of Object.entries(cases)) {
    test(name, inAll(text, async (editor, mode) => {
      // The source has more than what is shown: one case is enough
      if (mode === 'sv' && name !== 'a word') return
      await select(editor, from, to)
      const answer = await ask(editor)
      assert.ok(answer.place, answer.problem)
      assert.equal(textAt(answer).trim(), expected)
      assert.equal(answer.content, text)
      assert.ok(!(await editor.commands()).includes('edit'))
    }))
  }

  test('what was just typed is sent first', inAll('one two\n\nlast\n', async (editor, mode) => {
    await editor.placeCaretAfter('one')
    await editor.type('XY')
    await select(editor, 'two')
    await editor.page.evaluate(() => window.postMessage({ command: 'get-selection' }, '*'))
    await editor.page.waitForFunction(() => window.sent.some((m) => m.command === 'add-comment'))
    const sent = (await editor.page.evaluate(() => window.sent)).filter((m) => ['edit', 'add-comment'].includes(m.command))
    // Vditor may tell the same text again after that
    const at = sent.findIndex(({ command }) => command === 'add-comment')
    const [edit, answer] = sent.slice(at - 1)
    assert.equal(edit.command, 'edit', mode)
    assert.equal(edit.content, answer.content)
    assert.equal(answer.content, 'oneXY two\n\nlast\n')
    assert.equal(textAt(answer), 'two')
  }))

  test('nothing is selected', inAll(text, async (editor) => {
    await editor.placeCaretAfter('two')
    assert.equal((await ask(editor)).problem, 'empty')
  }))

  test('a formula cannot be found', inEditor('one $x^2$ two\n', async (editor) => {
    await editor.page.waitForSelector('.katex')
    await editor.page.evaluate(() => {
      const formula = window.vditor.vditor.ir.element.querySelector('.katex-html')
      getSelection().selectAllChildren(formula)
    })
    assert.equal((await ask(editor)).problem, 'unknown')
  }))

  test('in a diff', inAll(text, async (editor) => {
    const ranges = [{ start: 8, end: 9, kind: 'modified' }]
    await editor.page.evaluate((ranges) => window.postMessage({ command: 'diff', side: 'modified', ranges }, '*'), ranges)
    await select(editor, 'two')
    assert.equal(textAt(await ask(editor)), 'two')
  }))

  test('not in an older version', inEditor(text, async (editor) => {
    await select(editor, 'two')
    assert.equal((await ask(editor)).problem, 'older')
    assert.equal(await isInMenu(editor), false)
  }, { readOnly: true }))

  const isInMenu = (editor) => editor.page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
    return JSON.parse(document.body.dataset.vscodeContext).vmdCanComment
  })
  test('the menu knows whether something is selected', inAll(text, async (editor) => {
    await editor.placeCaretAfter('two')
    assert.equal(await isInMenu(editor), false)
    await select(editor, 'two')
    assert.equal(await isInMenu(editor), true)
  }))
})

describe('keys', options, () => {
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: they do not put the selection in italic`, inEditor('one two three\n', async (editor) => {
      const { page } = editor
      const select = () => page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.focus()
        if (currentMode === 'sv') return element.setSelectionRange(4, 7)
        const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        while (!text.nextNode().data.includes('two'));
        const at = text.currentNode.data.indexOf('two')
        getSelection().setBaseAndExtent(text.currentNode, at, text.currentNode, at + 3)
      })
      await page.evaluate(() => {
        window.keysOfCode = []
        window.addEventListener('keydown', ({ code }) => window.keysOfCode.push(code))
      })
      await select()
      await page.keyboard.press('Control+Alt+m')
      await page.keyboard.press('Control+i')
      await page.waitForTimeout(300)
      assert.equal(await editor.markdown(), 'one two three\n')
      // VS Code listens there
      assert.ok((await page.evaluate(() => window.keysOfCode)).includes('KeyI'))
      // Alone, it still does
      await select()
      await page.keyboard.press('Control+i')
      await page.waitForTimeout(300)
      assert.equal(await editor.markdown(), 'one *two* three\n')
    }, { options: { mode } }))
  }
})
