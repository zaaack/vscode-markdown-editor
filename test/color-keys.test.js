// Editing a colored text, whose tags are never shown (issue #135), in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inBoth, inEditor, options } = require('./helpers/in-editor')
const { shown, styleOf, press, select, pick } = require('./helpers/html')

const red = '#e03131'
const span = (text) => `<span style="color:${red}">${text}</span>`

describe('the tags that only set colors are not shown', options, () => {
  const shows = (html, expected) =>
    inBoth(`a ${html} b\n`, async (editor) => {
      await editor.placeCaretAfter('wo')
      assert.equal(await shown(editor), `a ${expected} b`)
    })
  test('color', shows(span('word'), 'word'))
  test('highlight', shows('<mark>word</mark>', 'word'))
  test('highlight with a color', shows('<mark style="background-color:#b2f2bb">word</mark>', 'word'))
  test('background', shows('<span style="background:red">word</span>', 'word'))
  test('<font>', shows('<font color="red">word</font>', 'word'))
  test('both', shows(`<mark>${span('word')}</mark>`, 'word'))
  test('only the other tags around', shows(`<u>${span('word')}</u>`, '<u>word</u>'))
  test('only the other tags inside', shows(span('<u>word</u>'), '<u>word</u>'))
  for (const [name, html] of [
    ['with another style', '<span style="color:red;font-size:30px">word</span>'],
    ['with a class', '<span class="k" style="color:red">word</span>'],
    ['with an image', '<span style="background:url(u.png)">word</span>'],
    ['without a color', '<span>word</span>'],
    ['not closed', '<span style="color:red">word'],
  ]) {
    test(`shown: ${name}`, shows(html, html))
  }
  test('shown: crossed pairs', shows('<u>x <mark>word</u> y</mark>', '<u>x <mark>word</u> y</mark>'))
  test('a click in the text does not move it', inBoth(`a <mark>${span('word')}</mark> b\n`, async (editor) => {
    const word = editor.page.locator('[data-html-content="span"]:visible')
    const before = await word.boundingBox()
    await word.click()
    assert.equal(await shown(editor), 'a word b')
    assert.deepEqual(await word.boundingBox(), before)
  }))
  test('nor does another color', inBoth(`a ${span('word')} b\n`, async (editor) => {
    await select(editor, 'word')
    await pick(editor, 'highlight', '#ffff00')
    assert.equal(await shown(editor), 'a word b')
    assert.equal(await editor.page.evaluate(() => getSelection().toString()), 'word')
  }))
  test('the source mode shows them', inEditor(`a ${span('word')} b\n`, async (editor) => {
    await editor.switchTo('sv')
    assert.equal(await editor.page.inputValue('textarea.vditor-sv'), `a ${span('word')} b\n`)
  }))
})

/** Puts the caret after `text`, presses `keys`, then checks the file and that no tag is shown. */
const gives = (markdown, text, keys, expected, inWysiwyg = expected) =>
  inBoth(markdown, async (editor, mode) => {
    await editor.placeCaretAfter(text)
    for (const key of keys) {
      if (key.length > 1 && !key.startsWith('"')) await press(editor, key)
      else await editor.type(key.replace(/^"/, ''))
    }
    assert.equal(await editor.lastEdit(), mode === 'ir' ? expected : inWysiwyg)
    assert.doesNotMatch(await shown(editor), /</)
  })

describe('keys around a colored text', options, () => {
  const word = `AB ${span('CD')} EF\n`
  test('the arrows go over the tags', gives(word, 'AB', [...Array(4).fill('ArrowRight'), 'X'], `AB ${span('CD')} XEF\n`))
  test('and back', gives(word, ' E', [...Array(4).fill('ArrowLeft'), 'X'], `AB X${span('CD')} EF\n`))
  test('typing in it', gives(word, 'C', ['"XY'], `AB ${span('CXYD')} EF\n`))
  test('typing at its end', gives(word, 'CD', ['"XY'], `AB ${span('CDXY')} EF\n`))
  test('typing after it, from the right', gives(word, ' E', ['ArrowLeft', 'ArrowLeft', '"XY'], `AB ${span('CDXY')} EF\n`))
  test('typing before it', gives(word, 'AB ', ['"XY'], `AB XY${span('CD')} EF\n`))
  test('typing before it, from the left', gives(word, 'C', ['ArrowLeft', '"XY'], `AB XY${span('CD')} EF\n`))
  test('typing before it, at the start of a line', gives(`${span('CD')} EF\n`, 'C', ['ArrowLeft', '"XY'], `XY${span('CD')} EF\n`))
  test('typing before it, in a title', gives(`# ${span('CD')} EF\n`, 'C', ['ArrowLeft', '"XY'], `# XY${span('CD')} EF\n`))
  test('typing at the end of a line', gives(`AB ${span('CD')}\n`, 'CD', ['"XY'], `AB ${span('CDXY')}\n`))
  test('typing at the end of two colors', gives(`AB <mark>${span('CD')}</mark> EF\n`, 'CD', ['"XY'], `AB <mark>${span('CDXY')}</mark> EF\n`))
  test('typing between two colors', gives(`${span('AB')}<mark>CD</mark>\n`, 'AB', ['"XY'], `${span('ABXY')}<mark>CD</mark>\n`))

  test('Backspace after it', gives(word, 'CD', ['Backspace'], `AB ${span('C')} EF\n`))
  test('Backspace after it, from the right', gives(word, ' E', ['ArrowLeft', 'ArrowLeft', 'Backspace'], `AB ${span('C')} EF\n`))
  test('Backspace before it', gives(word, 'C', ['ArrowLeft', 'Backspace', 'X'], `ABX${span('CD')} EF\n`))
  test('Delete before it', gives(word, 'AB ', ['Delete'], `AB ${span('D')} EF\n`))
  test('Delete after it', gives(word, 'CD', ['Delete'], `AB ${span('CD')}EF\n`))
  test('Backspace on all its text', gives(word, 'CD', ['Backspace', 'Backspace', 'X'], 'AB X EF\n'))
  test('Delete on all its text', gives(word, 'AB ', ['Delete', 'Delete', 'X'], 'AB X EF\n'))
  test('Backspace after two colors', gives(`AB <mark>${span('CD')}</mark> EF\n`, 'CD', ['Backspace'], `AB <mark>${span('C')}</mark> EF\n`))
  test('typing after bold text', gives(`AB ${span('**CD**')} EF\n`, ' E', ['ArrowLeft', 'ArrowLeft', 'X'], `AB ${span('**CD**X')} EF\n`, `AB ${span('**CDX**')} EF\n`))
  test('Backspace joins two lines', gives(`AB\n\n${span('CD')} EF\n`, 'C', ['ArrowLeft', 'Backspace', 'X'], `ABX${span('CD')} EF\n`))
  test('Delete joins two lines', gives(`AB\n\n${span('CD')} EF\n`, 'AB', ['Delete', 'X'], `ABX${span('CD')} EF\n`))
  test('Backspace joins two colored lines', gives(`${span('AB')}\n\n${span('CD')}\n`, 'C', ['ArrowLeft', 'Backspace'], `${span('AB')}${span('CD')}\n`))
  test('Backspace after another tag removes only that one', inBoth(`<u>${span('AB')}</u>C\n`, async (editor) => {
    await editor.placeCaretAfter('</u>')
    await press(editor, 'Backspace')
    assert.equal(await editor.lastEdit(), `${span('AB')}C\n`)
  }))

  test('Enter in it', gives(word, 'C', ['Enter', 'X'], `AB ${span('C')}\n\nX${span('D')} EF\n`))
  test('Enter at its end', gives(word, 'CD', ['Enter', 'X'], `AB ${span('CD')}\n\nX EF\n`))
  test('Enter before it', gives(word, 'AB ', ['Enter', 'X'], `AB\n\nX${span('CD')} EF\n`, `AB \n\nX${span('CD')} EF\n`))
  test('Enter at the end of a line', gives(`AB ${span('CD')}\n`, 'CD', ['Enter', 'X'], `AB ${span('CD')}\n\nX\n`))
  test('Enter at the start of a line', gives(`${span('CD')} EF\n`, 'C', ['ArrowLeft', 'Enter', '"X'], `X${span('CD')} EF\n`))
  test('Enter in two colors', gives(
    `AB <mark>${span('CD')}</mark> EF\n`, 'C', ['Enter'], `AB <mark>${span('C')}</mark>\n\n<mark>${span('D')}</mark> EF\n`
  ))
  test('Enter in a list', gives(`- AB ${span('CD')}\n`, 'C', ['Enter', 'X'], `- AB ${span('C')}\n- X${span('D')}\n`))
  test('Enter at the end of a list', gives(`- AB ${span('CD')}\n`, 'CD', ['Enter', 'X'], `- AB ${span('CD')}\n- X\n`))
  test('Enter in a quote', gives(`> AB ${span('CD')}\n`, 'C', ['Enter', 'X'], `> AB ${span('C')}\n>\n> X${span('D')}\n`))
  test('Enter in a title', gives(`# AB ${span('CD')}\n`, 'CD', ['Enter', 'X'], `# AB ${span('CD')}\n\nX\n`))
  test('Shift+Enter in it', gives(word, 'C', ['Shift+Enter', 'X'], `AB ${span('C\\\nXD')} EF\n`))

  test('undo', inBoth(word, async (editor) => {
    await editor.placeCaretAfter('C')
    await press(editor, 'Enter')
    assert.equal(await editor.lastEdit(), `AB ${span('C')}\n\n${span('D')} EF\n`)
    await editor.page.waitForTimeout(1000) // Vditor waits before it records a change
    await press(editor, 'Control+z')
    assert.equal(await editor.markdown(), word)
    assert.equal(await shown(editor), 'AB CD EF')
  }))
})

describe('keys on a selection', options, () => {
  const over = (markdown, [from, to], key, expected) =>
    inBoth(markdown, async (editor) => {
      await select(editor, from, to)
      await press(editor, key)
      assert.equal(await editor.lastEdit(), expected)
      assert.doesNotMatch(await shown(editor), /</)
    })
  const word = `AB ${span('CD')} EF\n`
  test('typing over all of it keeps the color', over(word, ['CD'], 'X', `AB ${span('X')} EF\n`))
  test('typing over the end', over(word, ['D', 'E'], 'X', `AB ${span('CX')}F\n`))
  test('typing over the start', over(word, ['B', 'C'], 'X', `AX${span('D')} EF\n`))
  test('typing over more', over(word, ['B', 'E'], 'X', 'AXF\n'))
  test('Backspace on the end', over(word, ['D', 'E'], 'Backspace', `AB ${span('C')}F\n`))
  test('Backspace on the start', over(word, ['B', 'C'], 'Backspace', `A${span('D')} EF\n`))
  test('Backspace on a part', over(`${span('ABC')}\n`, ['B'], 'Backspace', `${span('AC')}\n`))
  test('Backspace on all of it', over(word, ['CD'], 'Backspace', 'AB  EF\n'))
  test('Backspace from a color to another', over(
    `${span('AB')} C <mark>DE</mark>\n`, ['B', 'D'], 'Backspace', `${span('A')}<mark>E</mark>\n`
  ))
  test('Backspace from a line to another', over(
    `A ${span('BC')}\n\n${span('DE')} F\n`, ['C', 'D'], 'Backspace', `A ${span('B')}${span('E')} F\n`
  ))
  test('cutting the end', over(word, ['D', 'E'], 'Control+x', `AB ${span('C')}F\n`))
  test('Enter on a part', over(`${span('ABC')} D\n`, ['B'], 'Enter', `${span('A')}\n\n${span('C')} D\n`))
  test('Enter from a line to another', over(
    `A ${span('BC')}\n\n${span('DE')} F\n`, ['C', 'D'], 'Enter', `A ${span('B')}\n\n${span('E')} F\n`
  ))
  test('Enter far from the colors is left to the editor', over(
    `${span('AB')}\n\nCDE F\n`, ['D'], 'Enter', `${span('AB')}\n\nC\n\nE F\n`
  ))
  test('Enter on cells keeps the table', inBoth(
    `| AB | ${span('CD')} |\n| --- | --- |\n| EF | GH |\n`,
    async (editor) => {
      await select(editor, 'B', 'C')
      await press(editor, 'Enter')
      const [title, , row] = (await editor.markdown()).split('\n')
      assert.equal(title.split('|').length, 4)
      assert.match(row, /EF.*GH/)
    }
  ))
  test('typing just after coloring keeps the color', inBoth('AB CD EF\n', async (editor) => {
    await select(editor, 'CD')
    await pick(editor, 'color', red)
    await editor.type('XY')
    assert.equal(await editor.lastEdit(), `AB ${span('XY')} EF\n`)
  }))
})

describe('leaving a color', options, () => {
  test('removing the color at its end', inBoth(`AB ${span('CD')}\n`, async (editor) => {
    await editor.placeCaretAfter('CD')
    await pick(editor, 'color', '')
    assert.equal(await editor.markdown(), `AB ${span('CD')}\n`)
    await editor.type(' EF')
    assert.equal(await editor.lastEdit(), `AB ${span('CD')} EF\n`)
  }))
  test('only one of two colors', inBoth(`AB <mark>${span('CD')}</mark>\n`, async (editor) => {
    await editor.placeCaretAfter('CD')
    await pick(editor, 'color', '')
    await editor.type('EF')
    assert.equal(await editor.lastEdit(), `AB <mark>${span('CD')}EF</mark>\n`)
  }))
  test('typing the tags by hand', inBoth('A\n', async (editor) => {
    await editor.placeCaretAfter('A')
    await editor.type(' <mark>BC</mark> DE')
    assert.equal(await editor.lastEdit(), 'A <mark>BC</mark> DE\n')
    assert.equal(await shown(editor), 'A BC DE')
    assert.equal(await styleOf(editor, 'BC', 'backgroundColor'), 'rgb(255, 255, 0)')
  }))
})

describe('the palette shows the current color', options, () => {
  const current = async (editor, kind) => {
    await editor.page.click(`.vditor-toolbar button[data-type="text-${kind}"]`)
    const colors = await editor.page.$$eval('.vmd-palette [aria-pressed="true"]', (all) => all.map((one) => one.dataset.color))
    const other = await editor.page.$$eval('.vmd-palette [data-current] input', (all) => all.map((one) => one.value))
    await press(editor, 'Escape')
    return [...colors, ...other].join()
  }
  test('at the caret, and on a selection', inBoth(
    `AB <mark>${span('CD')}</mark> <font color="#123456">EF</font>\n`,
    async (editor) => {
      await editor.placeCaretAfter('AB')
      assert.equal(await current(editor, 'color'), '')
      for (const text of ['C', 'CD']) {
        await editor.placeCaretAfter(text)
        assert.equal(await current(editor, 'color'), red)
        assert.equal(await current(editor, 'highlight'), '#ffff00')
      }
      await select(editor, 'EF')
      assert.equal(await current(editor, 'color'), '#123456')
      await pick(editor, 'color', '#2b8a3e')
      assert.equal(await current(editor, 'color'), '#2b8a3e')
    }
  ))
})
