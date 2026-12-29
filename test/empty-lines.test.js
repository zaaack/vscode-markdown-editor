// Lute, the converter of Vditor, writes its own empty lines: those of the file are kept where the
// text around them has not changed. See src/empty-lines.ts
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { keepEmptyLines } = require('../out/empty-lines')
const { inEditor: inRealTime, options, withClock: { inEditor } } = require('./helpers/in-editor')

const texts = {
  'a list under a text, in an item that has an empty line further on': '- one:\n  - a\n  - b\n\n  text\n- two\n',
  'only some of the items are apart': '- one\n- two\n\n- three\n\n\n- four\n',
  'numbered items': '1. one\n2. two\n\n3. three\n\n   text\n4. four\n',
  'tasks': '- [ ] one\n- [x] two\n\n- [ ] three\n',
  'a margin of 4 spaces': '- one\n\n    - a\n    - b\n\n    - c\n- two\n',
  'several empty lines': 'one\n\n\ntwo\n\n\n\n# three\n\n\n- four\n\n\n\nfive\n',
  'no empty line around a heading': 'one\n# two\nthree\n## four\n- five\n### six\n',
  'no empty line before a list, a quote and code': 'one\n- two\n\nthree\n> four\n\nfive\n```js\nsix\n\n\nseven\n```\neight\n',
  'a quote': '> one\n>\n> - a\n> \n> - b\n>\n>\n> two\n',
  'the start and the end of the file': '\n\none\n\ntwo\n\n\n',
  'no line break at the end': '- one\n\n- two',
  'html and a table': 'one\n<!-- note -->\n\n\n<details>\n<summary>two</summary>\n\nthree\n</details>\n\n\n| a   | b   |\n| --- | --- |\n| c   | d   |\nfour\n',
}

/** What can be written in another way than with empty lines */
const words = (text) => text.replace(/^[\s>]+/gm, '')
const emptyLines = (text) => text.split('\n').map((line) => /^[\s>]*$/.test(line) ? line.trimEnd() : 'text')

const inBothModes = (name, markdown, check, open = inEditor) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, open(markdown, (editor) => check(editor, mode), { options: { mode } }))
  }
}

describe('empty lines of the file', options, () => {
  for (const [name, text] of Object.entries(texts)) {
    inBothModes(`stay after an edit: ${name}`, text, async (editor) => {
      const last = text.match(/(\w+)\W*$/)[1]
      const word = name.startsWith('html') ? 'one' : last
      await editor.placeCaretAfter(word)
      await editor.type('Z')
      const expected = text.replace(new RegExp(`\\b${word}\\b`), `${word}Z`)
      const edit = await editor.lastEdit()
      assert.deepEqual(emptyLines(edit), emptyLines(expected))
      if (!name.startsWith('html')) assert.equal(words(edit), words(expected))
    })
  }

  // [what is typed after a text], then what the file must be
  const text = 'one\n- two\n- three\n\n- four\n\n\nfive\n# six\nseven\n'
  const edits = {
    'a new item': ['two', ['Enter', 'n', 'e', 'w'], 'one\n- two\n- new\n- three\n\n- four\n\n\nfive\n# six\nseven\n'],
    'a new paragraph': ['seven', ['Enter', 'n', 'e', 'w'], 'one\n- two\n- three\n\n- four\n\n\nfive\n# six\nseven\n\nnew\n'],
    'text that is joined': ['seven', ['Home', 'Backspace'], 'one\n- two\n- three\n\n- four\n\n\nfive\n# sixseven\n'],
    // Lute writes the empty line between the two items
    'an item inside another one': ['three', ['Home', 'Tab'], 'one\n- two\n\n  - three\n\n- four\n\n\nfive\n# six\nseven\n'],
  }
  for (const [name, [word, keys, expected]] of Object.entries(edits)) {
    inBothModes(`with the change that is made: ${name}`, text, async (editor) => {
      await editor.placeCaretAfter(word)
      for (const key of keys) await editor.page.keyboard.press(key)
      assert.equal(await editor.lastEdit(), expected)
    })
  }

  // Without the empty lines of Lute, these would be a single paragraph
  inBothModes('with the change that is made: an item that is not one any more', 'one\n- two\n- three\n', async (editor) => {
    await editor.placeCaretAfter('two')
    for (const key of ['Home', 'Backspace']) await editor.page.keyboard.press(key)
    assert.equal(await editor.lastEdit(), 'one\n\ntwo\n\n- three\n')
  })

  inBothModes('come back when a change is undone', text, async (editor) => {
    const { page } = editor
    await editor.placeCaretAfter('two')
    for (const key of ['Enter', 'a', 'Enter', 'Enter', 'b']) await page.keyboard.press(key)
    await editor.lastEdit()
    await editor.pass(1000)
    for (let i = 0; i < 10 && (await editor.markdown()) !== text; i++) {
      await page.keyboard.press('Control+z')
      await editor.pass(100)
    }
    assert.equal(await editor.markdown(), text)
  })

  inBothModes('stay when the mode is changed after an edit', text, async (editor, mode) => {
    let expected = text
    let word = 'five'
    for (const next of [mode === 'ir' ? 'wysiwyg' : 'ir', 'sv', mode, 'sv', mode === 'ir' ? 'wysiwyg' : 'ir']) {
      if (await editor.page.evaluate(() => window.vditor.vditor.currentMode) !== 'sv') {
        await editor.placeCaretAfter(word)
        await editor.type('Z')
        expected = expected.replace(word, (word += 'Z'))
        assert.equal(await editor.lastEdit(), expected)
      }
      await editor.switchTo(next)
      assert.equal(await editor.markdown(), expected, next)
    }
  })

  inBothModes('are those of the last text that was received', text, async (editor) => {
    const { page } = editor
    await editor.placeCaretAfter('five')
    await editor.type('Z')
    await editor.lastEdit()
    const other = '- one\n\n- two\n- three\n\n\n\nfour\n'
    await page.evaluate((content) => window.postMessage({ command: 'update', content }, '*'), other)
    await page.waitForFunction(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.textContent.includes('four'))
    await page.waitForFunction(() => !window.vditor.vditor[window.vditor.vditor.currentMode].element.textContent.includes('fiveZ'))
    await editor.placeCaretAfter('three')
    await editor.type('Z')
    assert.equal(await editor.lastEdit(), other.replace('three', 'threeZ'))
  })

  const sections = Array.from({ length: 150 }, (_, i) =>
    `\n## Section ${i}\n- item ${i}:\n  - first ${i}\n  - second ${i}\n\n  text ${i} with **bold** and \`code\`\n- last ${i}\n\n\nEnd ${i}.\n`).join('')
  // It is done when the browser has nothing to do, which the simulated clock never says
  inBothModes('stay in a long text, whose conversion is done beforehand', `start\n${sections}`, async (editor) => {
    const { page } = editor
    await page.waitForFunction(() => !document.querySelector('.vmd-loading'))
    await page.locator('.vditor-reset:visible h2').first().click()
    await editor.pass(2500)
    let expected = `start\n${sections}`
    for (const word of ['first 70', 'End 71', 'item 2:']) {
      await editor.placeCaretAfter(word)
      await editor.type('Z')
      expected = expected.replace(word, `${word}Z`)
      assert.equal(await editor.lastEdit(), expected)
    }
  }, inRealTime)
})

describe('empty lines around a change', () => {
  const keep = (file, written, changed) => (keepEmptyLines(file, written) || ((text) => text))(changed)
  // What Lute writes for the file, for the text that is changed, then what is saved
  const cases = {
    'nothing to keep': ['a\n\nb\n', 'a\n\nb\n', 'a\n\nbc\n', 'a\n\nbc\n'],
    'a text that is not a heading any more': ['a\n# b\nc\n', 'a\n\n# b\n\nc\n', 'a\n\nb\n\nc\n', 'a\n\nb\n\nc\n'],
    'a text that is not an item any more': ['a\n- b\n', 'a\n\n- b\n', 'a\n\nb\n', 'a\n\nb\n'],
    'an item that is empty': ['a\n- b\n', 'a\n\n- b\n', 'a\n\n-\n', 'a\n\n-\n'],
    'the first of the numbers': ['a\n1. b\n2. c\n', 'a\n\n1. b\n2. c\n', 'a\n\n2. c\n', 'a\n\n2. c\n'],
    'a table without its second line': [
      'a\n\n\n| b | c |\n|---|---|\n| d | e |\n', 'a\n\n| b | c |\n| - | - |\n| d | e |\n', 'a\n| b | c |\n| d | e |\n', 'a\n| b | c |\n| d | e |\n',
    ],
    'a block of code that is not closed': [
      '```\na\n```\nb\n\n\nc\n', '```\na\n```\n\nb\n\nc\n', '```\na\n\nb\n\nc\n```\n', '```\na\n\nb\n\nc\n```\n',
    ],
    'a formula': ['$$\na\n$$\nb\n', '$$\na\n$$\n\nb\n', '$$\nac\n$$\n\nb\n', '$$\nac\n$$\nb\n'],
    'a table with other widths': [
      'a\n\n\n|b|c|\n|-|-|\n|d|e|\nf\n', 'a\n\n| b | c |\n| - | - |\n| d | e |\n\nf\n',
      'a\n\n| bbb | c |\n| --- | - |\n| d   | e |\n\nf\n', 'a\n\n\n| bbb | c |\n| --- | - |\n| d   | e |\nf\n',
    ],
    'dashes under a text': ['# a\n---\nb\n', '# a\n\n---\n\nb\n', 'a\n\n---\n\nbc\n', 'a\n\n---\nbc\n'],
    'a table that is not in the list above': [
      '- a\n  | b | c |\n  |---|---|\n', '- a\n\n  | b | c |\n  | - | - |\n', '- a\n\n| b | c |\n| - | - |\n', '- a\n\n| b | c |\n| - | - |\n',
    ],
    'lines that end as on Windows': ['a\r\n\r\n\r\nb\r\n', 'a\n\nb\n', 'a\n\nbc\n', 'a\n\n\nbc\n'],
    'all is deleted': ['a\n\n\nb\n', 'a\n\nb\n', '', ''],
  }
  for (const [name, [file, written, changed, expected]] of Object.entries(cases)) {
    test(name, () => assert.equal(keep(file, written, changed), expected))
  }
})
