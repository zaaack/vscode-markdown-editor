// The line numbers on the left of the editor, in all modes.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inBoth, inEditor, options } = require('./helpers/in-editor')

/** Long enough for the numbers to be updated after a change. */
const settle = ({ page }) => page.waitForTimeout(400)

/** The numbers shown, with where their middle is on the screen. */
const read = async (editor) => {
  await settle(editor)
  // Not `$$eval`: it finds the numbers first, and they may be drawn again before it reads them
  return editor.page.evaluate(() =>
    [...document.querySelectorAll('.vmd-line-numbers-gutter:not([hidden]) > div')].map((number) => {
      const { top, height } = number.getBoundingClientRect()
      return { line: Number(number.textContent), y: top + height / 2 }
    })
  )
}
const linesOf = async (editor) => (await read(editor)).map(({ line }) => line)
const upTo = (count) => Array.from({ length: count }, (_, i) => i + 1)

/** Checks that each number is next to a block that starts with the text of this line. */
const areNextToTheirText = async (editor, markdown) => {
  const lines = markdown.split('\n')
  const numbers = await read(editor)
  assert.ok(numbers.length > 5, `${numbers.length} numbers`)
  for (const { line, y } of numbers) {
    const text = await editor.page.evaluate((y) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const isAt = (block) => {
        const { top, bottom } = block.getBoundingClientRect()
        return top <= y && y <= bottom
      }
      return [...element.querySelectorAll('h2, p, li, tr')].filter(isAt).map((block) => block.textContent).join('\n')
    }, y)
    const [word] = lines[line - 1].match(/\w+/)
    assert.ok(text.includes(word), `line ${line}: "${word}" is not in "${text}"`)
  }
}

const all = [
  '---', 'title: a', '---', '', // 1
  '# Title', '', // 5
  'text', 'second line', '', // 7
  '<!-- comment', '', 'end -->', '', // 10
  '~~~js', 'a', '', 'b', '~~~', '', // 14
  '$$', 'x', '', 'y', '$$', '', // 20
  '- item', '- other', '  - nested', '', // 26
  '| a | b |', '| - | - |', '| 1 | 2 |', '', // 30
  '[link]: https://example.com', '', // 34
  '> quote', '', // 36
  'same', '', 'same', '', // 38
  '<div>', 'html', '</div>', '', // 42
  'last', '', // 46
].join('\n')

const long = Array.from({ length: 60 }, (_, i) =>
  `## Heading${i}\n\nparagraph${i} ${'word '.repeat(i * 3)}\n\n- first${i}\n- second${i}\n\n| cell${i} |\n| - |\n| row${i} |\n`
).join('\n')

describe('line numbers of the blocks', options, () => {
  test('are those of the file', inBoth(all, async (editor) => {
    await editor.page.setViewportSize({ width: 1000, height: 1800 })
    assert.deepEqual(await linesOf(editor), [1, 5, 7, 10, 14, 20, 26, 27, 28, 30, 32, 34, 36, 38, 40, 42, 46])
  }))

  const breaks = [
    'one,<br> two', '', '<br>three', '', '`<br>` four<BR />five', '', 'six <!-- note --> seven', '', '- eight<br>nine', '- ten <!-- note -->', '',
    '| a<br>b | c |', '| - | - |', '| d<br>e | f |', '', 'last', '',
  ].join('\n')
  test('are there beside line breaks and comments in the text', inBoth(breaks, async (editor) => {
    assert.deepEqual(await linesOf(editor), [1, 3, 5, 7, 9, 10, 12, 14, 16])
  }))

  const entities = [
    'one &copy; two', '', '&copy; three', '', '**R&amp;D** four', '', 'caf&eacute; &#233;', '', '## Q&amp;A', '', '- a&nbsp;b', '- &lt;c&gt;', '',
    '| &copy; | d |', '| - | - |', '| e&amp;f | g |', '', 'last', '',
  ].join('\n')
  test('are there beside entities in the text', inBoth(entities, async (editor) => {
    assert.deepEqual(await linesOf(editor), [1, 3, 5, 7, 9, 11, 12, 14, 16, 18])
  }))

  test('count the blank lines that the editor does not keep', inBoth('a\n\n\n\n\nb\n', async (editor) => {
    assert.deepEqual(await linesOf(editor), [1, 6])
    // The file is then saved without them
    await editor.placeCaretAfter('b')
    await editor.type('c')
    assert.equal(await editor.lastEdit(), 'a\n\nbc\n')
    assert.deepEqual(await linesOf(editor), [1, 3])
  }))

  test('are next to their text, also after scrolling', inBoth(long, async (editor, mode) => {
    for (const top of [0, 1500, 4000]) {
      await editor.page.evaluate(([mode, top]) => (window.vditor.vditor[mode].element.scrollTop = top), [mode, top])
      await areNextToTheirText(editor, long)
    }
  }))

  test('follow the typing', inBoth('one\n\ntwo\n\nthree\n', async (editor) => {
    assert.deepEqual(await linesOf(editor), [1, 3, 5])
    await editor.placeCaretAfter('one')
    await editor.page.keyboard.press('Enter')
    await editor.type('new')
    assert.deepEqual(await linesOf(editor), [1, 3, 5, 7])
  }))

  test('do not disappear while typing', inBoth('one\n\ntwo **bold**\n\nthree\n', async (editor) => {
    await settle(editor)
    await editor.placeCaretAfter('two')
    const counts = await editor.page.evaluate(async () => {
      const counts = []
      for (let i = 0; i < 10; i++) {
        document.execCommand('insertText', false, 'x')
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
        counts.push(document.querySelectorAll('.vmd-line-numbers-gutter > div').length)
      }
      return counts
    })
    assert.deepEqual(counts, Array(10).fill(3))
  }))

  test('move with a block that changes of height', inBoth('one\n\ntwo\n', async (editor, mode) => {
    const [, before] = await read(editor)
    await editor.page.evaluate((mode) => {
      window.vditor.vditor[mode].element.firstElementChild.style.height = '200px'
    }, mode)
    const [, after] = await read(editor)
    assert.ok(after.y > before.y + 100, `${before.y}, then ${after.y}`)
  }))

  test('follow a change made outside', inBoth('one\n\ntwo\n', async (editor) => {
    await settle(editor)
    await editor.page.evaluate(() =>
      window.postMessage({ command: 'update', content: 'zero\n\n\n\none\n\ntwo\n' }, '*'))
    assert.deepEqual(await linesOf(editor), [1, 5, 7])
  }))
})

describe('line numbers of the split view', options, () => {
  const inSplit = (markdown, check) => inEditor(markdown, check, { options: { mode: 'sv' } })

  test('each line has one', inSplit(all, async (editor) => {
    await editor.page.setViewportSize({ width: 1000, height: 1800 })
    const numbers = await read(editor)
    assert.deepEqual(numbers.map(({ line }) => line), upTo(47))
    numbers.forEach(({ y }, i) => assert.ok(Math.abs(y - numbers[0].y - i * 22) < 1, `line ${i + 1}`))
  }))

  test('a wrapped line has a single one', inSplit(`a\n${'word '.repeat(100)}\nb\n\n${'x'.repeat(500)}\nc`, async (editor) => {
    const numbers = await read(editor)
    assert.deepEqual(numbers.map(({ line }) => line), upTo(6))
    const rows = numbers.slice(1).map(({ y }, i) => (y - numbers[i].y) / 22)
    assert.ok(rows.every((count) => Math.abs(count - Math.round(count)) < 0.05), String(rows))
    assert.deepEqual([rows[0], rows[2], rows[3]].map(Math.round), [1, 1, 1])
    assert.ok(rows[1] > 2 && rows[4] > 2, String(rows))
    // Same total height as the text itself
    const height = await editor.page.evaluate(() => {
      const { element } = window.vditor.vditor.sv
      element.style.height = '0'
      element.style.paddingBottom = '10px'
      return element.scrollHeight - 20
    })
    assert.equal(Math.round(height / 22), Math.round((numbers[5].y - numbers[0].y) / 22) + 1)
  }))

  test('follow the scrolling to the last line', inSplit(long, async (editor) => {
    await editor.page.evaluate(() => {
      const { element } = window.vditor.vditor.sv
      element.scrollTop = element.scrollHeight
    })
    const lines = await linesOf(editor)
    assert.equal(lines.at(-1), long.split('\n').length)
    assert.ok(lines[0] > 1)
  }))

  test('follow the typing, the buttons and undo', inSplit('one\ntwo', async (editor) => {
    assert.deepEqual(await linesOf(editor), upTo(2))
    await editor.placeCaretAfter('one')
    await editor.page.keyboard.press('Enter')
    assert.deepEqual(await linesOf(editor), upTo(3))
    await editor.page.waitForTimeout(1000) // Vditor saves the state for undo
    await editor.page.locator('button[data-type="line"]').dispatchEvent('click')
    const count = (await editor.page.evaluate(() => window.vditor.vditor.sv.element.value)).split('\n').length
    assert.ok(count > 3)
    assert.deepEqual(await linesOf(editor), upTo(count))
    await editor.page.waitForTimeout(1000)
    await editor.page.locator('button[data-type="undo"]').dispatchEvent('click')
    assert.deepEqual(await linesOf(editor), upTo(3))
  }))

  test('follow a change made outside', inSplit('one\ntwo', async (editor) => {
    await settle(editor)
    await editor.page.evaluate(() => window.postMessage({ command: 'update', content: 'a\nb\nc\nd' }, '*'))
    assert.deepEqual(await linesOf(editor), upTo(4))
  }))
})

describe('line numbers', options, () => {
  test('stay right when the mode changes, with typing', inEditor('one\n\ntwo\n\nend', async (editor) => {
    let end = 'end'
    for (const mode of ['ir', 'sv', 'wysiwyg', 'sv', 'ir', 'wysiwyg', 'ir']) {
      await editor.switchTo(mode)
      await settle(editor)
      await editor.placeCaretAfter(end)
      await editor.type('Z')
      end += 'Z'
      const markdown = await editor.markdown()
      const expected = mode === 'sv'
        ? upTo((await editor.page.evaluate(() => window.vditor.vditor.sv.element.value)).split('\n').length)
        : [1, 3, 5]
      assert.ok(markdown.includes(end))
      assert.deepEqual(await linesOf(editor), expected, mode)
    }
  }))

  test('stay those of the file when the mode changes', inEditor('a\n\n\n\n~~~\nb\n~~~\n\n\nc\n', async (editor) => {
    for (const mode of ['ir', 'wysiwyg', 'ir', 'sv', 'wysiwyg', 'sv', 'ir']) {
      await editor.switchTo(mode)
      if (mode !== 'sv') assert.deepEqual(await linesOf(editor), [1, 5, 10], mode)
    }
    assert.ok(!(await editor.commands()).includes('edit'))
    await editor.placeCaretAfter('c')
    await editor.type('d')
    const lines = (await editor.lastEdit()).split('\n')
    assert.deepEqual(await linesOf(editor), [1, lines.findIndex((line) => /^(~~~|```)/.test(line)) + 1, lines.indexOf('cd') + 1])
  }))

  test('the button hides them in all modes', inEditor('one\n\ntwo\n', async (editor) => {
    const button = editor.page.locator('button[data-type="line-numbers"]')
    const paddingOf = (mode) => editor.page.evaluate(
      (mode) => parseFloat(getComputedStyle(window.vditor.vditor[mode].element).paddingLeft), mode)
    for (const mode of ['ir', 'wysiwyg', 'sv']) {
      await editor.switchTo(mode)
      assert.ok((await linesOf(editor)).length, mode)
      const padding = await paddingOf(mode)
      await button.click()
      assert.deepEqual(await linesOf(editor), [], mode)
      assert.ok((await paddingOf(mode)) < padding, mode)
      await button.click()
      assert.ok((await linesOf(editor)).length, mode)
    }
    assert.equal(await editor.markdown(), 'one\n\ntwo\n')
  }))

  test('stay hidden when the editor is created again', inEditor('one\n', async (editor) => {
    const reload = () => editor.page.evaluate(() =>
      window.postMessage({ command: 'update', type: 'init', theme: 'dark', options: {}, content: 'one\n\ntwo\n' }, '*'))
    await reload()
    assert.deepEqual(await linesOf(editor), [1, 3])
    assert.equal(await editor.page.locator('.vmd-line-numbers-gutter').count(), 1)
    await editor.page.locator('button[data-type="line-numbers"]').click()
    await reload()
    assert.deepEqual(await linesOf(editor), [])
  }))

  test('the setting removes them, with their button', inEditor('one\n', async (editor) => {
    assert.deepEqual(await linesOf(editor), [])
    assert.equal(await editor.page.locator('button[data-type="line-numbers"]').count(), 0)
  }, { options: { showLineNumbers: false } }))

  test('are not on the preview that replaces the editor', inEditor('one\n', async (editor) => {
    await editor.page.locator('button[data-type="preview"]').dispatchEvent('click')
    assert.deepEqual(await linesOf(editor), [])
  }))
})
