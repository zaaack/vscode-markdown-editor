// Bold, italic and strikethrough when the selection has spaces at its ends, as after a double
// click on Windows, checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')
const { press, select } = require('./helpers/html')

const formats = [['bold', '**', 'Control+b'], ['italic', '*', 'Control+i'], ['strike', '~~', 'Control+d']]

const inModes = (modes, markdown, check) => async (t) => {
  for (const mode of modes) {
    await t.test(mode, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await check(editor, mode)
    }))
  }
}
const inAll = (markdown, check) => inModes(['ir', 'wysiwyg', 'sv'], markdown, check)

const click = (editor, name) => editor.page.click(`.vditor-toolbar button[data-type="${name}"]`)

const selected = (editor) =>
  editor.page.evaluate(() => {
    const { currentMode, sv } = window.vditor.vditor
    const text = currentMode === 'sv'
      ? sv.element.value.slice(sv.element.selectionStart, sv.element.selectionEnd)
      : getSelection().toString()
    return text.replace(/\u200b/g, '')
  })

/** Checks what is written when the text `from`...`to` is selected, then formatted. */
const writes = (modes, markdown, [from, to], format, expected) =>
  inModes(modes, markdown, async (editor) => {
    await select(editor, from, to)
    await format(editor)
    assert.equal(await editor.markdown(), expected)
    assert.equal(await editor.lastEdit(), expected)
  })
const all = ['ir', 'wysiwyg', 'sv']
const withMarks = ['ir', 'sv']

describe('the spaces around the selection stay out of the marks', options, () => {
  for (const [name, mark, keys] of formats) {
    const button = (editor) => click(editor, name)
    const expected = `a ${mark}word${mark} b\n`
    test(`${name}: space after`, writes(all, 'a word b\n', ['word '], button, expected))
    test(`${name}: spaces around`, writes(withMarks, 'a word b\n', [' word '], button, expected))
    test(`${name}: no space`, writes(all, 'a word b\n', ['word'], button, expected))
    test(`${name}: shortcut`, writes(withMarks, 'a word b\n', ['word '], (editor) => press(editor, keys), expected))
  }
  const bold = (editor) => click(editor, 'bold')
  test('several words', writes(all, 'a two words b\n', ['two words '], bold, 'a **two words** b\n'))
  test('end of a selection with other marks', writes(withMarks, 'a *b* c d\n', ['c '], bold, 'a *b* **c** d\n'))

  test('the word stays selected, without the space', inModes(withMarks, 'a word b\n', async (editor) => {
    await select(editor, 'word ')
    await click(editor, 'bold')
    assert.equal(await selected(editor), 'word')
  }))

  test('the text is bold in the ir mode', inModes(['ir'], 'a word b\n', async (editor) => {
    await select(editor, 'word ')
    await click(editor, 'bold')
    const text = await editor.page.locator('.vditor-ir .vditor-reset strong').textContent()
    assert.equal(text, 'word')
  }))

  test('the selection keeps its space for the other keys', inAll('a word b\n', async (editor) => {
    await select(editor, 'word ')
    await press(editor, 'Delete')
    assert.equal(await editor.lastEdit(), 'a b\n')
  }))

  test('after each change of mode', inEditor('one two three four end\n', async (editor) => {
    let expected = 'one two three four end\n'
    for (const [mode, word] of [['ir', 'one'], ['wysiwyg', 'two'], ['sv', 'three'], ['ir', 'four']]) {
      await editor.switchTo(mode)
      await select(editor, `${word} `)
      await click(editor, 'bold')
      expected = expected.replace(word, `**${word}**`)
      assert.equal(await editor.lastEdit(), expected, mode)
      await editor.placeCaretAfter('end')
      await editor.type('Z')
      expected = expected.replace(/end/, 'endZ')
      assert.equal(await editor.lastEdit(), expected, `${mode}, after typing`)
    }
  }))
})
