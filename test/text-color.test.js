// The buttons that color and highlight the text (issue #135), checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inBoth, inEditor, keepsAll, modes, options } = require('./helpers/in-editor')
const { shown, styleOf, press, select, pick } = require('./helpers/html')

const red = '#e03131'
const blue = '#1c7ed6'
const yellow = '#ffff00'
const green = '#b2f2bb'
const span = (color, text) => `<span style="color:${color}">${text}</span>`
const mark = (text, color) =>
  color ? `<mark style="background-color:${color}">${text}</mark>` : `<mark>${text}</mark>`

const colorIt = (editor, color) => pick(editor, 'color', color)
const highlight = (editor, color) => pick(editor, 'highlight', color)

const inAll = (markdown, check) => async (t) => {
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    await t.test(mode, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await check(editor, mode)
    }))
  }
}

/** Checks what a button writes when `from`...`to` is selected, in the three modes. */
const writes = (markdown, [from, to], kind, color, expected) =>
  inAll(markdown, async (editor) => {
    await select(editor, from, to)
    await pick(editor, kind, color)
    assert.equal(await editor.markdown(), expected)
    assert.equal(await editor.lastEdit(), expected)
  })

describe('the buttons write html tags', options, () => {
  test('color', writes('a text b\n', ['text'], 'color', red, `a ${span(red, 'text')} b\n`))
  test('highlight', writes('a text b\n', ['text'], 'highlight', yellow, `a ${mark('text')} b\n`))
  test('other highlight', writes('a text b\n', ['text'], 'highlight', green, `a ${mark('text', green)} b\n`))
  test('without the spaces around', writes('a text b\n', [' text '], 'color', red, `a ${span(red, 'text')} b\n`))
  test('whole paragraph', writes('text\n', ['text'], 'color', red, `${span(red, 'text')}\n`))
  test('title', writes('# a text\n', ['text'], 'color', red, `# a ${span(red, 'text')}\n`))
  test('each paragraph has its tags', writes(
    'a one\n\n- two\n- three\n\n> four b\n', ['one', 'four'], 'highlight', yellow,
    `a ${mark('one')}\n\n- ${mark('two')}\n- ${mark('three')}\n\n> ${mark('four')} b\n`
  ))
  test('each cell has its tags', inAll('| a | b |\n|---|---|\n| c | d |\n', async (editor) => {
    await select(editor, 'c', 'd')
    await highlight(editor, yellow)
    // The columns are only aligned in the ir and wysiwyg modes
    const cells = (await editor.lastEdit()).split('\n')[2].replace(/ +/g, ' ')
    assert.equal(cells, `| ${mark('c')} | ${mark('d')} |`)
  }))
  test('source mode: what is not text is left as it is', inEditor(
    '---\nt: a\n---\n- [ ] one `x` \\<b>\n\n1. two\n\n~~~\ncode\n~~~\n\n$$\nx\n$$\n\n---\n\n[r]: u\n\nend\n',
    async (editor) => {
      await editor.switchTo('sv')
      await select(editor, '---', 'end')
      await highlight(editor, yellow)
      assert.equal(
        await editor.lastEdit(),
        `---\nt: a\n---\n- [ ] ${mark('one `x` \\<b>')}\n\n1. ${mark('two')}\n\n~~~\ncode\n~~~\n\n$$\nx\n$$\n\n---\n\n[r]: u\n\n${mark('end')}\n`
      )
    }
  ))
  test('inline code is not cut', writes('a `code` b\n', ['od'], 'highlight', yellow, `a ${mark('`code`')} b\n`))
  test('link: highlighted from the outside', writes('a [link](u) b\n', ['link'], 'highlight', yellow, `a ${mark('[link](u)')} b\n`))
  test('link: colored from the inside', writes('a [link](u) b\n', ['link'], 'color', red, `a [${span(red, 'link')}](u) b\n`))
  test('code blocks are left as they are', writes(
    'one\n\n```js\ncode\n```\n\ntwo\n', ['one', 'two'], 'color', red,
    `${span(red, 'one')}\n\n\`\`\`js\ncode\n\`\`\`\n\n${span(red, 'two')}\n`
  ))
  test('footnotes', writes(
    'one[^1] b\n\n[^1]: two\n', ['one', 'two'], 'highlight', yellow,
    `${mark('one[^1] b')}\n\n[^1]: ${mark('two')}\n`
  ))
  for (const [name, from, to, expected] of [
    ['whole bold', 'bc', 'bc', `a ${mark('**bc**')} d\n`],
    ['part of a bold text', 'b', 'b', `a **${mark('b')}c** d\n`],
    ['from a bold text to what follows', 'c', 'd', `a **b${mark('c')}** ${mark('d')}\n`],
  ]) {
    test(name, inBoth('a **bc** d\n', async (editor) => {
      await select(editor, from, to)
      await highlight(editor, yellow)
      assert.equal((await editor.markdown()).replace(`${mark(' d')}`, ` ${mark('d')}`), expected)
    }))
  }
  test('nothing without a selection', inAll('a text\n', async (editor) => {
    await editor.placeCaretAfter('text')
    await colorIt(editor, red)
    assert.equal(await editor.markdown(), 'a text\n')
    await editor.type('Z')
    assert.equal(await editor.lastEdit(), 'a textZ\n')
  }))
  test('no tags around a lone space', writes(
    `a${mark(' text')}\n`, ['text'], 'highlight', green, `a ${mark('text', green)}\n`
  ))
})

describe('a text that already has a color', options, () => {
  test('is replaced', writes(`a ${span(red, 'text')} b\n`, ['text'], 'color', blue, `a ${span(blue, 'text')} b\n`))
  test('is removed', writes(`a ${span(red, 'text')} b\n`, ['text'], 'color', '', 'a text b\n'))
  test('highlight is replaced', writes(`a ${mark('text')} b\n`, ['text'], 'highlight', green, `a ${mark('text', green)} b\n`))
  test('highlight is removed', writes(`a ${mark('text', green)} b\n`, ['text'], 'highlight', '', 'a text b\n'))
  test('<font> is replaced', writes('a <font color="red">text</font> b\n', ['text'], 'color', blue, `a ${span(blue, 'text')} b\n`))
  test('only a part is replaced', writes(
    `${span(red, 'a text b')}\n`, ['text'], 'color', blue,
    `${span(red, 'a ')}${span(blue, 'text')}${span(red, ' b')}\n`
  ))
  test('only a part is removed', writes(
    `${mark('a text b')}\n`, ['text'], 'highlight', '', `${mark('a ')}text${mark(' b')}\n`
  ))
  test('the other styles are kept', writes(
    'a <span style="color:red;font-size:30px">text</span> b\n', ['text'], 'color', '',
    'a <span style="font-size: 30px;">text</span> b\n'
  ))
  test('color goes inside the highlight', writes(
    `a ${mark('text')} b\n`, ['text'], 'color', red, `a ${mark(span(red, 'text'))} b\n`
  ))
  test('highlight goes outside the color', writes(
    `${span(red, 'a text b')}\n`, ['text'], 'highlight', yellow,
    `${span(red, 'a ')}${mark(span(red, 'text'))}${span(red, ' b')}\n`
  ))
  test('removing the color keeps the highlight', writes(
    `a ${mark(span(red, 'text'))} b\n`, ['text'], 'color', '', `a ${mark('text')} b\n`
  ))
})

describe('in the editor', options, () => {
  test('the text is shown in color, without its tags', inBoth('a text b\n', async (editor) => {
    await select(editor, 'text')
    await colorIt(editor, red)
    assert.equal(await shown(editor), 'a text b')
    assert.equal(await styleOf(editor, 'text', 'color'), 'rgb(224, 49, 49)')
    // The text is still selected
    await highlight(editor, green)
    assert.equal(await editor.markdown(), `a ${mark(span(red, 'text'), green)} b\n`)
    assert.equal(await shown(editor), 'a text b')
    assert.equal(await styleOf(editor, 'text', 'color'), 'rgb(224, 49, 49)')
  }))
  test('a colored link', inBoth('a [link](u) b\n', async (editor) => {
    await select(editor, 'link')
    await colorIt(editor, red)
    assert.equal(await styleOf(editor, 'link', 'color'), 'rgb(224, 49, 49)')
  }))
  test('<font> is rendered', inBoth('end\n\na <font color="red">text</font>\n', async (editor) => {
    await editor.placeCaretAfter('end')
    assert.equal(await shown(editor), 'end\n\na text')
    assert.equal(await styleOf(editor, 'text', 'color'), 'rgb(255, 0, 0)')
  }))
  test('<font> is saved as it was written', keepsAll('a <font color="red">b</font> end\n'))
  test('one undo, then one redo', inAll('a text b\n\nc end\n', async (editor) => {
    await editor.placeCaretAfter('end')
    await editor.type('Z')
    await select(editor, 'text', 'c')
    await highlight(editor, yellow)
    const highlighted = `a ${mark('text b')}\n\n${mark('c')} endZ\n`
    assert.equal(await editor.markdown(), highlighted)
    await press(editor, 'Control+z')
    assert.equal(await editor.markdown(), 'a text b\n\nc endZ\n')
    await press(editor, 'Control+y')
    assert.equal(await editor.markdown(), highlighted)
  }))
  test('typing after each change of mode', inEditor('a text b end\n', async (editor) => {
    await select(editor, 'text')
    await colorIt(editor, red)
    let end = 'end'
    for (const mode of modes) {
      await editor.switchTo(mode)
      await editor.placeCaretAfter(end)
      await editor.type('Z')
      end += 'Z'
      assert.equal(await editor.lastEdit(), `a ${span(red, 'text')} b ${end}\n`, mode)
    }
  }))
  test('any other color', inAll('a text b\n', async (editor) => {
    await select(editor, 'text')
    await editor.page.click('.vditor-toolbar button[data-type="text-color"]')
    await editor.page.fill('.vmd-palette input[type="color"]', '#123456')
    assert.equal(await editor.markdown(), `a ${span('#123456', 'text')} b\n`)
  }))
  test('Escape and a click elsewhere close the palette', inEditor('a text b\n', async (editor) => {
    const button = '.vditor-toolbar button[data-type="text-color"]'
    const count = () => editor.page.locator('.vmd-palette').count()
    await editor.page.click(button)
    assert.equal(await count(), 1)
    await press(editor, 'Escape')
    assert.equal(await count(), 0)
    await editor.page.click(button)
    await editor.page.mouse.click(400, 400)
    assert.equal(await count(), 0)
  }))
})
