// The editor as the two sides of a diff of VS Code.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inBoth, inEditor, options } = require('./helpers/in-editor')
const { diffLines, translateLine } = require('../out/line-diff')

const note = '/project/note.md'
const lines = (...all) => all.join('\n')
const change = (originalStart, originalEnd, modifiedStart, modifiedEnd) =>
  ({ originalStart, originalEnd, modifiedStart, modifiedEnd })

describe('lines that differ', () => {
  const cases = {
    'same text': ['a\nb', 'a\nb', []],
    'line changed': ['a\nb\nc', 'a\nX\nc', [change(1, 2, 1, 2)]],
    'lines added': ['a\nc', 'a\nb\nb\nc', [change(1, 1, 1, 3)]],
    'line deleted at the start': ['a\nb\nc', 'b\nc', [change(0, 1, 0, 0)]],
    'several changes': ['a\nb\nc\nd\ne', 'a\nX\nc\ne\nf', [change(1, 2, 1, 2), change(3, 4, 3, 3), change(5, 5, 4, 5)]],
    'columns of a table aligned again': [
      '| a | b |\n|---|:-:|\n| c | d |\n\nend',
      '| a    | b    |\n| ---- | :--: |\n| c    | long |\n\nend',
      [change(2, 3, 2, 3)],
    ],
    'row removed from a table aligned again': [
      '> | a | b |\n> | - | - |\n> | long | 1 |\n> | c | 2 |',
      '> | a | b |\n> | --- | --- |\n> | c   | 2   |',
      [change(2, 3, 2, 2)],
    ],
    'alignment of a column': ['| a |\n| - |\n| b |', '| a |\n| -: |\n| b |', [change(1, 2, 1, 2)]],
    'spaces inside a cell': ['| a |\n| - |\n| b c |', '| a |\n| - |\n| b  c |', [change(2, 3, 2, 3)]],
    'escaped bar in a cell': ['| a |\n| - |\n| b \\| c |', '| a |\n| - |\n| b \\|c |', [change(2, 3, 2, 3)]],
    'table in a block of code': [
      '```\n| a |\n| - |\n| b |\n```', '```\n| a  |\n| -- |\n| b  |\n```', [change(1, 4, 1, 4)],
    ],
    'bars that are not a table': ['a | b', 'a  |  b', [change(0, 1, 0, 1)]],
    'paragraph added before a line that changed': [
      'text\n\n[^1]: Short note.\n\nend', 'text\n\nnew\n\n[^1]: Short note, but fixed.\n\nend',
      [change(2, 2, 2, 4), change(2, 3, 4, 5)],
    ],
    // As above, with other notes: there are several ways to pair the empty lines
    'paragraph added before a note that changed, with another one after': [
      'text\n\n[^1]: Note courte.\n\n[^longue]: Note plus longue.\n',
      'text\n\nLes perfs ca va\n\n[^1]: Note courte, mais corrigée.\n\n[^longue]: Note plus longue.\n',
      [change(2, 2, 2, 4), change(2, 3, 4, 5)],
    ],
    'paragraph added before two lines that changed': [
      'text\n\none two three\n\nfour five six\n\nend', 'text\n\nnew\n\none two 3\n\nfour five 6\n\nend',
      [change(2, 2, 2, 4), change(2, 3, 4, 5), change(4, 5, 6, 7)],
    ],
    'paragraph removed after a line that changed': ['one two three\n\ngone', 'one two 3', [change(0, 1, 0, 1), change(1, 3, 1, 1)]],
    'rows added around a row that changed': [
      '| a |\n| - |\n| one two three |', '| a |\n| - |\n| x |\n| one two 3 |\n| y |',
      [change(2, 2, 2, 3), change(2, 3, 3, 4), change(3, 3, 4, 5)],
    ],
    'the most similar item': [
      '- one two three four', '- one two\n- one two three 4', [change(0, 0, 0, 1), change(0, 1, 1, 2)],
    ],
    'lines that have little in common': ['one two three', 'new\n\nfour five one', [change(0, 1, 0, 3)]],
    'a paragraph is not split': ['one two three\nlast', 'new\none two 3\nlast', [change(0, 1, 0, 2)]],
    'only the ends of lines differ': ['a\r\nb', 'a\nb', []],
  }
  for (const [name, [original, modified, expected]] of Object.entries(cases)) {
    test(name, () => assert.deepEqual(diffLines(original, modified), expected))
  }

  test('random texts: what is out of the changes is the same', () => {
    let seed = 1
    const random = (max) => (seed = (seed * 48271) % 2147483647) % max
    const randomLines = () => Array.from({ length: random(12) + 1 }, () => 'abc'[random(3)])
    for (let i = 0; i < 2000; i++) {
      const [a, b] = [randomLines(), randomLines()]
      const rebuilt = [...a]
      for (const c of diffLines(a.join('\n'), b.join('\n')).reverse()) {
        rebuilt.splice(c.originalStart, c.originalEnd - c.originalStart, ...b.slice(c.modifiedStart, c.modifiedEnd))
      }
      assert.deepEqual(rebuilt, b, `${a} -> ${b}`)
    }
  })

  test('same place in the other version', () => {
    const changes = [change(2, 2, 2, 5), change(10, 14, 13, 15)]
    assert.deepEqual([0, 1.5, 6, 12, 20].map((line) => translateLine(line, changes, 'original')), [0, 1.5, 9, 14, 21])
    assert.deepEqual([9, 14, 21].map((line) => translateLine(line, changes, 'modified')), [6, 12, 20])
  })
})

describe('extension', () => {
  const lastDiff = ({ posted }) => {
    const { side, ranges } = posted.filter((m) => m.command === 'diff').pop() || {}
    // The words are in diff-words.test.js
    return ranges && { side, ranges: ranges.map(({ start, end }) => ({ start, end })) }
  }
  const sides = (original, modified) => [
    { side: 'original', ranges: [original] },
    { side: 'modified', ranges: [modified] },
  ]
  const openDiff = async (host = startExtension()) => [
    await host.openSide(gitFile(note, 'HEAD'), 'a\nb'),
    await host.openSide(file(note), 'a\nb\nc'),
  ]
  const expected = sides({ start: 2, end: 2 }, { start: 2, end: 3 })

  test('the two sides get their changes', async () => {
    const panels = await openDiff()
    assert.deepEqual(panels.map(lastDiff), expected)
    for (const panel of panels) {
      panel.posted.length = 0
      await panel.send({ command: 'ready' })
      assert.deepEqual(panel.posted.map((m) => m.command), ['update', 'diff'])
    }
  })

  test('both sides show their beginning before one of them loads the rest', async () => {
    const [original, modified] = await openDiff()
    const loads = () => [original, modified].map(({ posted }) => posted.filter((m) => m.command === 'load').length)
    // The second time, as when the theme changes
    for (const count of [0, 1]) {
      for (const panel of [original, modified]) await panel.send({ command: 'ready' })
      assert.deepEqual([original, modified].map(({ posted }) => posted.filter((m) => m.type === 'init').pop().isInDiff), [true, true])
      await modified.send({ command: 'beginning' })
      assert.deepEqual(loads(), [count, count])
      await original.send({ command: 'beginning' })
      assert.deepEqual(loads(), [count + 1, count + 1])
    }
  })

  test('an editor that is alone does not wait for another one', async () => {
    const panel = await startExtension().openSide(file(note), 'a')
    await panel.send({ command: 'ready' })
    assert.equal(panel.posted.find((m) => m.type === 'init').isInDiff, false)
    await panel.send({ command: 'beginning' })
    assert.equal(panel.posted.filter((m) => m.command === 'load').length, 1)
  })

  test('two versions in git: the first one opened is the original', async () => {
    const host = startExtension()
    const panels = [
      await host.openSide(gitFile(note, 'HEAD'), 'a\nb'),
      await host.openSide(gitFile(note, ''), 'a\nb\nc'),
    ]
    assert.deepEqual(panels.map(lastDiff), expected)
  })

  test('not a diff: other file, or alone', async () => {
    const host = startExtension()
    const panels = [
      await host.openSide(gitFile('/project/other.md', 'HEAD'), 'a'),
      await host.openSide(file(note), 'b'),
    ]
    assert.deepEqual(panels.map(lastDiff), [undefined, undefined])
  })

  test('the file is also open in its own tab', async () => {
    const host = startExtension()
    const tab = await host.openSide(file(note), 'a\nb\nc')
    assert.deepEqual((await openDiff(host)).map(lastDiff), expected)
    assert.equal(lastDiff(tab), undefined)
  })

  /** What VS Code tells when another tab is shown: first what is hidden. */
  const show = async (hidden, shown) => {
    for (const panel of hidden) panel.visible = false
    for (const panel of shown) panel.visible = true
    for (const panel of [...hidden, ...shown]) panel.onDidChangeViewState.fire({})
    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  test('the file is opened in its own tab after the diff', async () => {
    const host = startExtension()
    const diff = await openDiff(host)
    // VS Code may tell later that the diff is hidden
    const tab = await host.openSide(file(note), 'a\nb\nc')
    await tab.send({ command: 'ready' })
    assert.equal(lastDiff(tab), undefined)
    assert.deepEqual(diff.map(lastDiff), expected)
    for (const panel of diff) panel.posted.length = 0
    for (let i = 0; i < 2; i++) {
      await show(diff, [tab])
      await show([tab], diff)
    }
    assert.equal(lastDiff(tab), undefined)
    assert.deepEqual(diff.map(({ posted }) => posted.length), [0, 0], 'the diff did not change')
  })

  test('the file is in its own tab beside the diff', async () => {
    for (const isFirst of [true, false]) {
      const host = startExtension()
      const openTab = async () => {
        const panel = await host.openSide(file(note), 'a\nb\nc')
        panel.viewColumn = 2
        return panel
      }
      const before = isFirst && await openTab()
      const diff = await openDiff(host)
      const tab = before || await openTab()
      for (const panel of diff) panel.viewColumn = 1
      await show([], [...diff, tab])
      assert.equal(lastDiff(tab), undefined)
      assert.deepEqual(diff.map(lastDiff), expected)
    }
  })

  test('a wrong pair is undone when VS Code tells what is shown', async () => {
    const host = startExtension()
    // The older version alone in its tab, then the file: only one of them is shown
    const older = await host.openSide(gitFile(note, 'HEAD'), 'a')
    const tab = await host.openSide(file(note), 'b')
    await show([older], [tab])
    assert.deepEqual([older, tab].map(lastDiff), [undefined, undefined])
    // Then their diff
    const diff = await openDiff(host)
    await show([tab], diff)
    assert.deepEqual([older, tab].map(lastDiff), [undefined, undefined])
    assert.deepEqual(diff.map(lastDiff), expected)
  })

  test('two diffs of the same file', async () => {
    const host = startExtension()
    const first = await openDiff(host)
    const second = await openDiff(host)
    assert.deepEqual([...first, ...second].map(lastDiff), [...expected, ...expected])
  })

  test('closing a side does not close the other', async () => {
    const host = startExtension()
    const [original, modified] = await openDiff(host)
    host.onDidCloseTextDocument.fire(original.document)
    assert.deepEqual([original.isDisposed, modified.isDisposed], [true, false])
    assert.equal(lastDiff(modified), undefined)
  })

  test('only the file can be edited, even if VS Code says it is not active', async () => {
    const host = startExtension()
    const [original, modified] = await openDiff(host)
    await original.send({ command: 'ready' })
    await modified.send({ command: 'ready' })
    const isReadOnly = ({ posted }) => posted.find((m) => m.type === 'init').readOnly
    assert.deepEqual([isReadOnly(original), isReadOnly(modified)], [true, false])
    for (const command of ['edit', 'save', 'upload']) await original.send({ command, content: 'wrong', files: [] })
    assert.deepEqual(host.edits, [])
    await modified.send({ command: 'edit', content: 'right' })
    assert.deepEqual(host.edits, ['right'])
  })

  test('the older version follows the mode of the file', async () => {
    const host = startExtension()
    const modes = ({ posted }) => posted.filter((m) => m.command === 'set-mode').map((m) => m.mode)
    const original = await host.openSide(gitFile(note, 'HEAD'), 'a')
    const modified = await host.openSide(file(note), 'b')
    await modified.send({ command: 'mode', mode: 'ir' })
    await modified.send({ command: 'mode', mode: 'wysiwyg' })
    assert.deepEqual([modes(original), modes(modified)], [['ir', 'wysiwyg'], []])
    // Loaded again, or opened after the file
    original.posted.length = 0
    await original.send({ command: 'ready' })
    assert.deepEqual(modes(original), ['wysiwyg'])
    original.dispose()
    assert.deepEqual(modes(await host.openSide(gitFile(note, 'HEAD~1'), 'c')), ['wysiwyg'])
  })

  test('the two sides scroll together', async () => {
    const host = startExtension()
    const original = await host.openSide(gitFile(note, 'HEAD'), lines('a', 'b', 'c'))
    const modified = await host.openSide(file(note), lines('a', 'new', 'new', 'b', 'c'))
    const shown = ({ posted }) => posted.filter((m) => m.command === 'show-line').map((m) => m.line)
    await original.send({ command: 'scroll', top: 10 })
    assert.ok(original.posted.some((m) => m.command === 'get-line'))
    await original.send({ command: 'scroll-line', line: 2 })
    await modified.send({ command: 'scroll-line', line: 3 })
    assert.deepEqual([shown(original), shown(modified)], [[1], [4]])
  })
})

describe('sidebar of Sidemark', () => {
  const { contributes, sidemark } = require('../package.json')
  const { viewType } = contributes.customEditors[0]
  const [{ revealCommand }] = sidemark.markdownEditors
  const command = 'mrsf.setActiveDocument'
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  const start = () => {
    const host = startExtension()
    host.commands[command] = () => {}
    return host
  }
  const openDiff = async (host, path = note) => [
    await host.openSide(gitFile(path, 'HEAD'), 'a\nb'),
    await host.openSide(file(path), 'a\nX\nb\nc'),
  ]
  const told = async (host) => {
    await settle()
    return host.executed.splice(0).map(([name, uri, type]) => {
      assert.equal(name, command)
      assert.equal(type, uri && viewType)
      return uri?.toString()
    })
  }
  const setState = (panels, state) => panels.forEach((panel) => {
    Object.assign(panel, state)
    panel.onDidChangeViewState.fire({ webviewPanel: panel })
  })
  const url = (path = note) => file(path).toString()

  test('it is told which file the diff shows, once, then that there is none', async () => {
    const host = start()
    await host.open.openWith('/project/other.md')
    assert.deepEqual(await told(host), [], 'nothing without a diff')
    const panels = await openDiff(host)
    assert.deepEqual(await told(host), [url()])
    setState(panels, { visible: false })
    assert.deepEqual(await told(host), [undefined])
    setState(panels, { visible: true })
    assert.deepEqual(await told(host), [url()])
    panels.forEach((panel) => panel.dispose())
    assert.deepEqual(await told(host), [undefined])
  })

  test('two diffs side by side: the active one, even when the focus leaves it', async () => {
    const host = start()
    const [first, second] = [await openDiff(host), await openDiff(host, '/project/other.md')]
    assert.deepEqual(await told(host), [url(), url('/project/other.md')])
    setState([first[0]], { active: true })
    assert.deepEqual(await told(host), [url()])
    setState([first[0]], { active: false })
    assert.deepEqual(await told(host), [])
    setState([second[1]], { active: true })
    assert.deepEqual(await told(host), [url('/project/other.md')])
    setState([second[1]], { active: false })
    setState(first, { visible: false })
    await settle()
    setState(first, { visible: true })
    assert.deepEqual(await told(host), [url()], 'the one that comes back')
  })

  test('nothing happens without Sidemark', async () => {
    const host = startExtension()
    const panels = await openDiff(host)
    await settle()
    assert.equal(host.executed.length, 1)
    setState(panels, { visible: false })
    await settle()
  })

  const sent = ({ posted }) => JSON.parse(JSON.stringify(posted.filter((m) => ['go-to-line', 'show-line'].includes(m.command))))
  test('a selected comment is shown in both sides', async () => {
    const host = start()
    const [original, modified] = await openDiff(host)
    host.commands[revealCommand](file(note), 4)
    assert.deepEqual([original, modified].map(sent), [[], [{ command: 'go-to-line', line: 3 }]])
    // The text moved: the original follows
    await modified.send({ command: 'scroll-line', line: 3 })
    assert.deepEqual(sent(original), [{ command: 'show-line', line: 2 }])
    for (const panel of [original, modified]) {
      await panel.send({ command: 'diff-layout', layout: { tops: [], end: 0 } })
      panel.posted.length = 0
    }
    host.commands[revealCommand](file(note), 4)
    assert.deepEqual([original, modified].map(sent), [
      [], [{ command: 'go-to-line', line: 3 }],
    ], 'the webview moves the original itself')
  })

  test('the file is also open in its own tab: the comment is shown where the user is', async () => {
    const host = start()
    const tab = await host.open.openWith(note)
    setState([tab], { active: false, visible: false })
    const [, modified] = await openDiff(host)
    host.commands[revealCommand](file(note), 1)
    assert.deepEqual([tab, modified].map((panel) => sent(panel).length), [0, 1])
    setState([tab], { active: true, visible: true })
    host.commands[revealCommand](file(note), 1)
    assert.deepEqual([tab, modified].map((panel) => sent(panel).length), [1, 1])
  })
})

describe('webview', options, () => {
  const text = lines(
    '# Title', '', 'First words', '', '- one', '- two', '  - inside', '', '<!-- hidden -->', '',
    '| a | b |', '| - | - |', '| c | d |', '', 'Last words', ''
  )
  /** The marks, with the text of the blocks at the same place. */
  const marksOf = async ({ page }, side, ranges) => {
    await page.evaluate(([side, ranges]) => window.postMessage({ command: 'diff', side, ranges }, '*'), [side, ranges])
    await page.waitForTimeout(400)
    return page.evaluate(() => {
      const layer = document.querySelector('.vmd-diff-marks')
      if (layer.hidden) return []
      const { currentMode } = window.vditor.vditor
      const view = window.vditor.vditor[currentMode].element
      return [...layer.children].map((mark) => {
        const { top, bottom } = mark.getBoundingClientRect()
        const type = mark.className.replace('vmd-diff-', '')
        if (type === 'place') return type
        const block = [...view.querySelectorAll('h1, p, li, tr')].find((element) => Math.abs(element.getBoundingClientRect().top - top) < 1)
        return `${type} ${block?.textContent.replace(/[\s\u200b]+/g, ' ').trim()} ${bottom > top}`
      })
    })
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the blocks that changed are marked`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      const marks = await marksOf(editor, 'modified', [{ start: 2, end: 3 }, { start: 5, end: 6 }, { start: 12, end: 13 }])
      assert.equal(marks.length, 3)
      assert.match(marks[0], /^block First words true$/)
      assert.match(marks[1], /^block two ?inside true$/)
      assert.match(marks[2], /^block c ?d true$/)
      assert.equal(await editor.markdown(), text)
    }))

    test(`${mode}: lines that are only in the other side have a mark`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      assert.deepEqual(await marksOf(editor, 'original', [{ start: 4, end: 4 }]), ['place'])
      assert.deepEqual(await marksOf(editor, 'original', [{ start: 0, end: 0 }]), ['place'])
      assert.equal((await marksOf(editor, 'modified', [{ start: 8, end: 9 }])).length, 1, 'comment')
    }))
  }

  // Rows that cannot be told by their text
  const rows = ['| 1 | first |', '|  |  |', '| 3 | <details><summary>See</summary>more</details> |', '| same | x |', '|  |  |', '| last | y |']
  const inRows = lines('before', '', '| a | b |', '| - | - |', ...rows, '', 'end', '')
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the mark is on the row that changed, whatever is in it`, inEditor(inRows, async (editor) => {
      await editor.switchTo(mode)
      for (let i = 0; i < rows.length; i++) {
        await marksOf(editor, 'modified', [{ start: 4 + i, end: 5 + i }])
        const [marks, expected] = await editor.page.evaluate((i) => {
          const at = (element) => {
            const { top, bottom } = element.getBoundingClientRect()
            return [Math.round(top), Math.round(bottom)]
          }
          const row = window.vditor.vditor[window.vditor.vditor.currentMode].element.querySelectorAll('tbody tr')[i]
          return [[...document.querySelectorAll('.vmd-diff-marks > div')].map(at), [at(row)]]
        }, i)
        assert.deepEqual(marks, expected, rows[i])
      }
    }))

    for (const [word, expected] of [['First', /^block FirstZ words/], ['two', /^block twoZ/], ['c', /^block cZ ?d/]]) {
      test(`${mode}: the block is marked as soon as one types in it: ${word}`, inEditor(text, async (editor) => {
        await editor.switchTo(mode)
        const look = async (wait) => {
          await editor.page.waitForTimeout(wait)
          return editor.page.evaluate(() => {
            const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
            return [...document.querySelectorAll('.vmd-diff-marks:not([hidden]) > .vmd-diff-block')].map((mark) => {
              const { top } = mark.getBoundingClientRect()
              const block = [...view.querySelectorAll('h1, p, li, tr')].find((element) => Math.abs(element.getBoundingClientRect().top - top) < 1)
              return `block ${block?.textContent.replace(/[\s\u200b]+/g, ' ').trim()}`
            })
          })
        }
        assert.deepEqual(await marksOf(editor, 'modified', []), [])
        await editor.placeCaretAfter(word)
        await editor.type('Z')
        for (const wait of [50, 400]) {
          const marks = await look(wait)
          assert.equal(marks.length, 1)
          assert.match(marks[0], expected)
        }
        // The extension finds no change: the text is as before
        assert.deepEqual(await marksOf(editor, 'modified', []), [])
        // Nothing is received any more
        await editor.type('Y')
        assert.equal((await look(50)).length, 1)
        assert.deepEqual(await look(3500), [])
      }))
    }

    test(`${mode}: typing marks nothing out of a diff`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('First')
      await editor.type('Z')
      await editor.page.waitForTimeout(100)
      assert.equal(await editor.page.evaluate(() => document.querySelectorAll('.vmd-diff-block').length), 0)
    }))
  }

  test('sv: the lines that changed are marked', inEditor(text, async (editor) => {
    await editor.switchTo('sv')
    assert.equal((await marksOf(editor, 'modified', [{ start: 2, end: 3 }, { start: 5, end: 7 }])).length, 2)
  }))

  test('the marks go away with the diff', inBoth(text, async (editor) => {
    assert.equal((await marksOf(editor, 'modified', [{ start: 2, end: 3 }])).length, 1)
    assert.deepEqual(await marksOf(editor, 'modified', undefined), [])
  }))

  // What each line of a folded section shows when it changes, then when lines are missing before it
  const folded = {
    'in several blocks': [
      ['<details>', 'block', 'place'], ['<summary>Title</summary>', 'block'], [''],
      ['inside', 'hidden', 'hidden'], [''], ['- item', 'hidden', 'hidden'], [''], ['</details>', 'hidden', 'hidden'],
    ],
    'in one block': [
      ['<details><summary>Title</summary>', 'block', 'place'], ['inside', 'hidden', 'hidden'], ['</details>', 'hidden', 'hidden'],
    ],
    'with another one inside': [
      ['<details>'], ['<summary>Title</summary>'], [''], ['<details>', 'hidden', 'hidden'], ['<summary>Inside</summary>', 'hidden', 'hidden'], [''],
      ['deep', 'hidden', 'hidden'], [''], ['</details>', 'hidden', 'hidden'], [''], ['</details>', 'hidden', 'hidden'],
    ],
  }
  for (const mode of ['ir', 'wysiwyg']) {
    for (const [name, section] of Object.entries(folded)) {
      const all = [['before', 'block'], [''], ...section, [''], ['after', 'block', 'place'], ['']]
      const markdown = all.map(([line]) => line).join('\n')
      const types = async (editor, ranges) => (await marksOf(editor, 'modified', ranges)).map((mark) => mark.split(' ')[0])
      test(`${mode}: folded section ${name}: its title tells the changes inside`, inEditor(markdown, async (editor) => {
        for (const [i, [line, changed, missing]] of all.entries()) {
          if (changed) assert.deepEqual(await types(editor, [{ start: i, end: i + 1 }]), [changed], `${line} changed`)
          if (missing) assert.deepEqual(await types(editor, [{ start: i, end: i }]), [missing], `before ${line}`)
        }
        assert.equal(await editor.markdown(), markdown)
      }, { options: { mode } }))
    }

    const text = lines('first', '', '<details>', '<summary>Title</summary>', '', 'one', '', 'two', '', '</details>', '', 'last', '')
    test(`${mode}: folded section: one stop of the buttons, and the colors once it is open`, inEditor(text, async (editor) => {
      const { page } = editor
      const ranges = [[0, 1], [5, 6], [7, 8], [11, 12]].map(([start, end]) => ({ start, end }))
      const types = () => page.evaluate(() => [...document.querySelectorAll('.vmd-diff-marks > div')].map((mark) => mark.className))
      await marksOf(editor, 'modified', ranges)
      assert.deepEqual(await types(), ['vmd-diff-block', 'vmd-diff-hidden', 'vmd-diff-block'])
      const seen = []
      for (let i = 0; i < 4; i++) {
        await page.locator('button[data-type="next-change"]').click()
        await page.waitForTimeout(150)
        seen.push(await page.evaluate(() => {
          const { top } = document.querySelector('.vmd-diff-current').getBoundingClientRect()
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          return [...view.querySelectorAll('p, [data-html-part="title"]')].filter((e) => e.getClientRects().length)
            .find((e) => Math.abs(e.getBoundingClientRect().top - top) < 8)?.textContent.trim()
        }))
      }
      assert.deepEqual(seen, ['first', 'Title', 'last', 'first'])
      // On the arrow of the title
      await page.locator('[data-html-part="head"]:visible').first().click({ position: { x: 4, y: 10 } })
      await page.waitForTimeout(500)
      assert.deepEqual((await types()).filter((type) => !type.includes('current')), Array(4).fill('vmd-diff-block'))
      assert.equal(await editor.markdown(), text)
    }, { options: { mode } }))
  }

  test('the marks stay after typing and changing mode', inEditor(text, async (editor) => {
    await marksOf(editor, 'modified', [{ start: 2, end: 3 }])
    for (const mode of ['wysiwyg', 'ir']) {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('First')
      await editor.type('Z')
      await editor.lastEdit()
      const marks = await marksOf(editor, 'modified', [{ start: 2, end: 3 }])
      assert.match(marks.join(), /^block First/, mode)
    }
  }))

  // The headings are at the lines 0 and 2, the paragraph `n` at the line 4 + 2n
  const long = lines('# Title', '', '## Part', '', ...Array.from({ length: 60 }, (_, i) => `text ${i}\n`))
  for (const readOnly of [false, true]) {
    for (const mode of ['ir', 'wysiwyg']) {
      test(`${mode}: the line is shown under the headings${readOnly ? ' in the older version' : ''}`, inEditor(long, async ({ page }) => {
        await page.evaluate(() => window.postMessage({ command: 'show-line', line: 44 }, '*'))
        await page.waitForTimeout(400)
        const { rows, gap } = await page.evaluate(() => {
          const list = document.querySelector('.vmd-sticky-headings')
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const target = [...view.querySelectorAll('p')].find((p) => p.textContent.trim() === 'text 20')
          return {
            rows: list.children.length,
            gap: target.getBoundingClientRect().top - list.getBoundingClientRect().bottom,
          }
        })
        assert.equal(rows, 2)
        assert.ok(Math.abs(gap) < 2, `${gap}px`)
      }, { readOnly, options: { mode } }))
    }
  }

  test('the marks are under the headings that stay at the top', inBoth(long, async (editor) => {
    const { page } = editor
    await page.evaluate(() => window.postMessage({ command: 'show-line', line: 44 }, '*'))
    await marksOf(editor, 'modified', [{ start: 4, end: 120 }])
    const [heading, text] = await page.evaluate(() => {
      // Only what gets the mouse is found at a place
      for (const mark of document.querySelectorAll('.vmd-diff-marks > div')) mark.style.pointerEvents = 'auto'
      const { left, top, bottom } = document.querySelector('.vmd-sticky-headings').getBoundingClientRect()
      return [top + 5, bottom + 5].map((y) => document.elementFromPoint(left + 200, y).closest('.vmd-sticky-headings, .vmd-diff-marks')?.className)
    })
    assert.deepEqual([heading, text], ['vmd-sticky-headings', 'vmd-diff-marks'])
  }))

  test('the older version changes of mode, and still cannot be edited', inEditor(long, async (editor) => {
    const { page } = editor
    for (const mode of ['wysiwyg', 'sv', 'ir', 'ir', 'wysiwyg']) {
      await page.evaluate((mode) => window.postMessage({ command: 'set-mode', mode }, '*'), mode)
      await page.waitForTimeout(700)
      const seen = await page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return [currentMode, element.disabled || element.getAttribute('contenteditable') === 'false']
      })
      assert.deepEqual(seen, [mode, true])
      assert.equal(await editor.markdown(), long)
    }
    const commands = await editor.commands()
    assert.ok(!commands.includes('edit') && !commands.includes('mode'))
  }, { readOnly: true }))

  test('the file tells its mode', inEditor(text, async (editor) => {
    await editor.switchTo('wysiwyg')
    await editor.switchTo('wysiwyg')
    await editor.switchTo('ir')
    const modes = await editor.page.evaluate(() => window.sent.filter((m) => m.command === 'mode').map((m) => m.mode))
    assert.deepEqual(modes, ['ir', 'wysiwyg', 'ir'])
  }))

  // Paragraph n at the line 4 + 2n: changes at the top, under a heading, missing here, and two at the end
  const changes = [[4, 5], [44, 45], [80, 80], [120, 121], [122, 123]].map(([start, end]) => ({ start, end }))
  const click = ({ page }, name) => page.locator(`button[data-type="${name}-change"]`).click()
  /** The text of the change that is outlined, if it is on the screen under the headings. */
  const currentOf = async ({ page }) => {
    await page.waitForTimeout(150)
    return page.evaluate(() => {
      const outlines = document.querySelectorAll('.vmd-diff-current')
      if (outlines.length !== 1) return `${outlines.length} outlines`
      const { top, bottom } = outlines[0].getBoundingClientRect()
      const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
      const rect = view.getBoundingClientRect()
      if (top < rect.top + (currentMode === 'sv' ? 0 : 20) || bottom > rect.bottom) return `out of the screen: ${top} ${bottom}`
      if (currentMode === 'sv') return 'shown'
      const above = [...view.querySelectorAll('p')].filter((p) => p.getBoundingClientRect().top <= top + 1).pop()
      return above.textContent.trim()
    })
  }
  for (const mode of ['ir', 'wysiwyg']) {
    for (const readOnly of [false, true]) {
      test(`${mode}: the buttons go from change to change${readOnly ? ' in the older version' : ''}`, inEditor(long, async (editor) => {
        if (!readOnly) await editor.switchTo(mode)
        await marksOf(editor, 'modified', changes)
        const seen = []
        for (const step of ['next', 'next', 'next', 'next', 'next', 'next', 'previous', 'previous', 'previous']) {
          await click(editor, step)
          seen.push(await currentOf(editor))
        }
        assert.deepEqual(seen, ['text 0', 'text 20', 'text 37', 'text 58', 'text 59', 'text 0', 'text 59', 'text 58', 'text 37'])
        // From what is on the screen, once the user has scrolled
        await editor.page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          view.scrollTop = 0
          view.querySelectorAll('p')[10].scrollIntoView()
        })
        assert.equal(await currentOf(editor), '0 outlines')
        await editor.page.keyboard.press('Alt+F5')
        assert.equal(await currentOf(editor), 'text 20')
        await editor.page.keyboard.press('Shift+Alt+F5')
        assert.equal(await currentOf(editor), 'text 0')
        assert.equal(await editor.markdown(), long)
      }, { readOnly, options: { mode } }))
    }
  }

  test('sv: the buttons go from change to change', inEditor(long, async (editor) => {
    await editor.switchTo('sv')
    await marksOf(editor, 'modified', changes)
    const tops = []
    for (let i = 0; i < 6; i++) {
      await click(editor, 'next')
      assert.equal(await currentOf(editor), 'shown')
      tops.push(await editor.page.evaluate(() => window.vditor.vditor.sv.element.scrollTop))
    }
    assert.ok(tops[0] < tops[1] && tops[1] < tops[2] && tops[2] <= tops[3], tops.join())
    assert.equal(tops[5], tops[0])
  }))

  test('the buttons are only shown in a diff', inBoth(long, async (editor) => {
    const count = () => editor.page.locator('button[data-type$="-change"]:visible').count()
    assert.equal(await count(), 0)
    await marksOf(editor, 'modified', [])
    assert.equal(await count(), 2)
    await click(editor, 'next')
    assert.equal(await currentOf(editor), '0 outlines', 'no change')
    await marksOf(editor, 'modified', undefined)
    assert.equal(await count(), 0)
    await editor.page.keyboard.press('Alt+F5')
    assert.equal(await editor.page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.scrollTop
    }), 0)
  }))

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the older version cannot be edited`, inEditor(text, async (editor) => {
      await editor.placeCaretAfter('First')
      await editor.type('Z')
      assert.equal(await editor.markdown(), text)
      assert.ok(!(await editor.commands()).includes('edit'))
      const seen = await editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return [currentMode, getComputedStyle(element).opacity]
      })
      assert.deepEqual(seen, [mode, '1'], 'readable')
    }, { readOnly: true, options: { mode } }))
  }
})
