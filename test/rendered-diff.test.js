// The editor as the two sides of a diff of VS Code.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')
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
    return ranges && { side, ranges }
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

  test('the marks go away with the diff', inEditor(text, async (editor) => {
    assert.equal((await marksOf(editor, 'modified', [{ start: 2, end: 3 }])).length, 1)
    assert.deepEqual(await marksOf(editor, 'modified', undefined), [])
  }))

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

  test('the marks are under the headings that stay at the top', inEditor(long, async (editor) => {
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

  test('the older version cannot be edited', inEditor(text, async (editor) => {
    await editor.placeCaretAfter('First')
    await editor.type('Z')
    assert.equal(await editor.markdown(), text)
    assert.ok(!(await editor.commands()).includes('edit'))
    const opacity = await editor.page.evaluate(() => getComputedStyle(window.vditor.vditor.ir.element).opacity)
    assert.equal(opacity, '1', 'readable')
  }, { readOnly: true }))
})
