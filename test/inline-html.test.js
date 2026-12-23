// Html tags written inside the text (issue #106), checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, keepsAll, options } = require('./helpers/in-editor')

const both = ['wysiwyg', 'ir']

/** Runs `check` in a new editor for each mode. */
const inBoth = (markdown, check) => async (t) => {
  for (const mode of both) {
    await t.test(mode, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await check(editor, mode)
    }))
  }
}

/** Text that the current editor shows, without the tags that are hidden. */
const shown = (editor) =>
  editor.page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find(
      (element) => element.offsetParent
    )
    // The hidden tags have no size, but innerText has them
    const hidden = [...root.querySelectorAll('code')].filter(
      (code) => !code.getBoundingClientRect().width
    )
    hidden.forEach((code) => code.style.setProperty('display', 'none', 'important'))
    const text = root.innerText.replace(/\u200b/g, '').trimEnd()
    hidden.forEach((code) => code.removeAttribute('style'))
    return text
  })

/** Style of the text `text` in the current editor. */
const styleOf = (editor, text, property) =>
  editor.page.evaluate(
    ([text, property]) => {
      const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find(
        (element) => element.offsetParent
      )
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        if (walker.currentNode.data !== text) continue
        return getComputedStyle(walker.currentNode.parentElement)[property]
      }
      throw new Error(`Text not found: ${text}`)
    },
    [text, property]
  )

const press = async (editor, ...keys) => {
  for (const key of keys) await editor.page.keyboard.press(key)
}

describe('html in the text is saved as it was written', options, () => {
  test('sup', keepsAll('1<sup>st</sup> end\n'))
  test('span with a style', keepsAll('<span style="color:red">text</span> end\n'))
  test('typing in it', keepsAll('a <kbd>end</kbd> b\n'))
  test('typing at its end', keepsAll('a <u>b end</u>\n'))
  test('capital letters', keepsAll('a <SUP>b</SUP><BR>end\n'))
  test('one in another', keepsAll('<u>a <b>b</b> <i>c</i></u> end\n'))
  test('same tag in itself', keepsAll('<span>a <span style="color:red">b</span> c</span> end\n'))
  test('with markdown in it', keepsAll('<mark>a **b** `c` [d](e)</mark> end\n'))
  test('in bold', keepsAll('**a <u>b</u>** end\n'))
  test('in a title', keepsAll('# a<sub>b</sub> end\n'))
  test('in a list', keepsAll('- a<sub>b</sub> end\n- <u>c</u>\n'))
  test('in a quote', keepsAll('> a<sub>b</sub> end\n'))
  test('in a table', keepsAll('| a<sub>b</sub><br><kbd>c</kbd> |\n| ----------------------------- |\n| d                             |\n\nend\n'))
  test('in a footnote', keepsAll('a[^1] <u>b</u> end\n\n[^1]: note <u>c</u>\n'))
  test('with a link definition', keepsAll('[a][r] <u>b [c][r]</u> end\n\n[r]: u "Title"\n'))
  test('br', keepsAll('a<br>end\n'))
  test('br/ and br /', keepsAll('a<br/>b<br />end\n'))
  test('br at the end of a line', keepsAll('a<br>\nend\n'))
  test('br with a hard line break in a pair', keepsAll('<u>a\\\nb<br>c</u> end\n'))
  test('img', keepsAll('a <img src="u.png" width="20" onerror="x()"> end\n'))
  test('link', keepsAll('a <a href="u" target="_blank">b</a> end\n'))
  test('link on an image', keepsAll('a <a href="u"><img src="v.png"></a> end\n'))
  test('empty anchor', keepsAll('<a id="x"></a>a end\n'))
  test('pair that is not closed', keepsAll('a <sup>b end\n'))
  test('pair that is not opened', keepsAll('a b</sup> end\n'))
  test('crossed pairs', keepsAll('<u>a <b>b</u> c</b> end\n'))
  test('across bold', keepsAll('**a <u>b** c</u> end\n'))
  test('other tags', keepsAll('a <abbr title="b">c</abbr> <!-- d --> end\n'))
  test('code and escaped tags', keepsAll('`<u>a</u>` \\<u>b end\n'))
})

describe('html in the text is rendered', options, () => {
  const renders = (html, property, expected) =>
    inBoth(`end\n\na ${html} b\n`, async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\n\na text b')
      assert.match(await styleOf(editor, 'text', property), expected)
    })
  test('sup', renders('<sup>text</sup>', 'verticalAlign', /super/))
  test('sub', renders('<sub>text</sub>', 'verticalAlign', /sub/))
  test('kbd', renders('<kbd>text</kbd>', 'borderTopWidth', /1px/))
  test('u', renders('<u>text</u>', 'textDecorationLine', /underline/))
  test('ins', renders('<ins>text</ins>', 'textDecorationLine', /underline/))
  test('del', renders('<del>text</del>', 'textDecorationLine', /line-through/))
  test('mark', renders('<mark>text</mark>', 'backgroundColor', /255, 255, 0/))
  test('small', renders('<small>text</small>', 'fontSize', /^1[23]/))
  test('b', renders('<b>text</b>', 'fontWeight', /700/))
  test('i', renders('<i>text</i>', 'fontStyle', /italic/))
  test('a', renders('<a href="u">text</a>', 'textDecorationLine', /underline/))
  test('color', renders('<span style="color:red">text</span>', 'color', /255, 0, 0/))
  test('background', renders('<span style="background:red">text</span>', 'backgroundColor', /255, 0, 0/))
  test('size', renders('<span style="font-size: 30px">text</span>', 'fontSize', /30px/))
  test('styles that could cover the editor are ignored', renders(
    '<span style="position:fixed;inset:0;color:red">text</span>', 'position', /static/
  ))
  test(
    'br breaks the line',
    inBoth('end\n\na<br>b\n\nc<br>\nd\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\n\na\nb\n\nc\nd')
    })
  )
  test(
    'img shows the image, without its scripts',
    inBoth('end\n\na <img src="u.png" width="20" onerror="x()"> b\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\n\na  b')
      const images = await editor.page.$$eval('img[data-html-result]', (images) =>
        images.filter((image) => image.offsetParent).map((image) => image.outerHTML)
      )
      assert.deepEqual(images, ['<img data-html-result="" src="u.png" width="20">'])
    })
  )
  test(
    'a tag without the other one is shown as text',
    inBoth('end\n\na <sup>b\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\n\na <sup>b')
    })
  )
})

describe('the tags are shown around the caret', options, () => {
  test(
    'both tags of a pair, wherever the caret touches it',
    inBoth('end 1<sup>st</sup> x\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end 1st x')
      await press(editor, 'ArrowRight')
      assert.equal(await shown(editor), 'end 1st x')
      await press(editor, 'ArrowRight')
      // Through `<sup>`, `st` and `</sup>`
      for (let i = 0; i < 14; i++) {
        assert.equal(await shown(editor), 'end 1<sup>st</sup> x', `after ${i} steps`)
        await press(editor, 'ArrowRight')
      }
      await press(editor, 'ArrowRight')
      assert.equal(await shown(editor), 'end 1st x')
    })
  )
  test(
    'only the pairs around the caret',
    inBoth('<u>a <b>bc</b> <i>d</i></u>\n', async (editor) => {
      await editor.placeCaretAfter('b')
      assert.equal(await shown(editor), '<u>a <b>bc</b> d</u>')
    })
  )
  test(
    'br, before and after',
    inBoth('ab<br>cd\n', async (editor) => {
      await editor.placeCaretAfter('a')
      assert.equal(await shown(editor), 'ab\ncd')
      await editor.placeCaretAfter('ab')
      assert.equal(await shown(editor), 'ab<br>\ncd')
      await editor.placeCaretAfter('c')
      assert.equal(await shown(editor), 'ab\ncd')
      await press(editor, 'ArrowLeft')
      assert.equal(await shown(editor), 'ab<br>\ncd')
    })
  )
  test(
    'changing the name of the tags',
    inBoth('a<sup>b</sup> c\n', async (editor) => {
      await editor.placeCaretAfter('b')
      await editor.placeCaretAfter('<sup')
      await press(editor, 'Backspace')
      await editor.type('b')
      assert.equal(await editor.lastEdit(), 'a<sub>b</sup> c\n')
      assert.equal(await shown(editor), 'a<sub>b</sup> c')
      await editor.placeCaretAfter('</sup')
      await press(editor, 'Backspace')
      await editor.type('b')
      assert.equal(await editor.lastEdit(), 'a<sub>b</sub> c\n')
      assert.equal(await styleOf(editor, 'b', 'verticalAlign'), 'sub')
    })
  )
  test(
    'changing a style',
    inBoth('a <span style="color:red">b</span> c\n', async (editor) => {
      await editor.placeCaretAfter('b')
      await editor.placeCaretAfter('color:red')
      await press(editor, 'Backspace', 'Backspace', 'Backspace')
      await editor.type('blue')
      assert.equal(await editor.lastEdit(), 'a <span style="color:blue">b</span> c\n')
      assert.equal(await styleOf(editor, 'b', 'color'), 'rgb(0, 0, 255)')
    })
  )
  test(
    'typing the tags',
    inBoth('a\n', async (editor) => {
      await editor.placeCaretAfter('a')
      await editor.type('1<sup>st</sup> b<br>c')
      assert.equal(await editor.lastEdit(), 'a1<sup>st</sup> b<br>c\n')
      assert.equal(await styleOf(editor, 'st', 'verticalAlign'), 'super')
      assert.equal(await shown(editor), 'a1st b\nc')
    })
  )
  test(
    'pasting html in the text',
    inBoth('ab\n', async (editor) => {
      await editor.placeCaretAfter('a')
      await editor.page.evaluate(() => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', '1<sup>st</sup>')
        const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
        getSelection().anchorNode.parentElement.dispatchEvent(event)
      })
      assert.equal(await editor.lastEdit(), 'a1<sup>st</sup>b\n')
      assert.equal(await styleOf(editor, 'st', 'verticalAlign'), 'super')
    })
  )
  test(
    'typing after the closing tag is out of the pair',
    inBoth('a<sup>b</sup>c d\n', async (editor) => {
      await editor.placeCaretAfter('c')
      await press(editor, 'ArrowLeft')
      await editor.type('XY')
      assert.equal(await editor.lastEdit(), 'a<sup>b</sup>XYc d\n')
    })
  )
  test(
    'Enter in a pair loses nothing',
    inBoth('a <u>bc</u> d\n', async (editor) => {
      await editor.placeCaretAfter('b')
      await press(editor, 'Enter')
      assert.equal(await editor.lastEdit(), 'a <u>b\n\nc</u> d\n')
      assert.equal(await shown(editor), 'a <u>b\n\nc</u> d')
    })
  )
  test(
    'a click after the end of a line puts the caret at its end',
    inBoth('<u>ab</u> cd\n\nef <u>gh</u>\n', async (editor) => {
      for (const [text, typed] of [['cd', 'X'], ['gh', 'Y']]) {
        const block = editor.page.locator('.vditor-reset[contenteditable] p:visible', { hasText: text })
        const { width, height } = await block.boundingBox()
        await block.click({ position: { x: width - 20, y: height / 2 } })
        await shown(editor)
        await editor.type(typed)
      }
      assert.match(await editor.lastEdit(), /^<u>ab<\/u> cdX\n\nef <u>gh(Y<\/u>|<\/u>Y)\n$/)
    })
  )
  test(
    'a click on an image',
    inBoth('[l](v) a <img src="u.png" width="20" height="20"> b\n', async (editor) => {
      await editor.page.locator('img[data-html-result]:visible').click()
      assert.match(await shown(editor), /a <img src="u.png" width="20" height="20"> b/)
    })
  )
  test(
    'a click on a link opens it once, and not while it is edited',
    inBoth('a <a href="u">link</a> b\n', async (editor) => {
      const opened = async () =>
        (await editor.commands()).filter((command) => command === 'open-link').length
      await editor.placeCaretAfter('a')
      await shown(editor)
      await editor.page.locator('[data-html-href]:visible').click()
      assert.equal(await opened(), 1)
      assert.equal(await shown(editor), 'a <a href="u">link</a> b')
      await editor.page.waitForTimeout(600) // Two quick clicks only open a link once
      await editor.page.locator('[data-html-href]:visible').click()
      assert.equal(await opened(), 1)
    })
  )
})

describe('deleting html tags', options, () => {
  /** Puts the caret after `text`, moves it with `moves`, then presses `key`. */
  const gives = (markdown, text, moves, key, expected) =>
    inBoth(markdown, async (editor) => {
      await editor.placeCaretAfter(text)
      await shown(editor)
      await press(editor, ...moves)
      await shown(editor)
      await press(editor, key)
      assert.equal(await editor.lastEdit(), expected)
      await editor.type('Z')
      // The columns of a table get wider
      const unpadded = (markdown) => markdown.replace(/[ -]+\|/g, ' |')
      assert.equal(unpadded((await editor.lastEdit()).replace('Z', '')), unpadded(expected))
    })
  const pair = 'a<sup>bc</sup>d\n'
  test('Backspace after the closing tag', gives(pair, 'd', ['ArrowLeft'], 'Backspace', 'abcd\n'))
  test('Backspace after the opening tag', gives(pair, 'b', ['ArrowLeft'], 'Backspace', 'abcd\n'))
  test('Delete before the opening tag', gives(pair, 'a', [], 'Delete', 'abcd\n'))
  test('Delete before the closing tag', gives(pair, 'bc', [], 'Delete', 'abcd\n'))
  test('Backspace in the text', gives(pair, 'bc', [], 'Backspace', 'a<sup>b</sup>d\n'))
  test('Backspace on all the text', gives('a<sup>b</sup>d\n', 'b', [], 'Backspace', 'ad\n'))
  test('only the inner pair', gives('<u>a<b>b</b>c</u> d\n', 'c', ['ArrowLeft'], 'Backspace', '<u>abc</u> d\n'))
  test('Backspace after br', gives('ab<br>cd\n', 'c', ['ArrowLeft'], 'Backspace', 'abcd\n'))
  test('Delete before br', gives('ab<br>cd\n', 'ab', [], 'Delete', 'abcd\n'))
  test('br in a pair does not delete the pair', gives('<u>ab<br>cd</u> e\n', 'c', ['ArrowLeft'], 'Backspace', '<u>abcd</u> e\n'))
  test('one br after another', gives('ab<br><br>cd\n', 'c', ['ArrowLeft'], 'Backspace', 'ab<br>cd\n'))
  test('Backspace after img', gives('ab <img src="u.png"> cd\n', ' c', ['ArrowLeft', 'ArrowLeft'], 'Backspace', 'ab  cd\n'))
  test('Delete before img', gives('ab <img src="u.png"> cd\n', 'ab ', [], 'Delete', 'ab  cd\n'))
  test('a tag without the other one', gives('ab<sup>cd\n', 'c', ['ArrowLeft'], 'Backspace', 'abcd\n'))
  test('inside a br, one character goes', gives('ab<br>cd\n', 'ab', ['ArrowRight', 'ArrowRight'], 'Backspace', 'ab<r>cd\n'))
  test('an empty anchor stays when the text next to it is deleted', gives('ab<a id="x"></a>cd\n', 'ab', [], 'Backspace', 'a<a id="x"></a>cd\n'))
  test('in a table', gives('| a<sup>b</sup>  |\n| -------------- |\n| abcdefghijklmn |\n', 'b', [], 'Delete', '| ab             |\n| -------------- |\n| abcdefghijklmn |\n'))
  test('in a list', gives('- a<sup>b</sup>\n- c\n', 'b', [], 'Delete', '- ab\n- c\n'))
  test(
    'a selection with the closing tag',
    gives(pair, 'b', Array(7).fill('Shift+ArrowRight'), 'Backspace', 'abd\n')
  )
  test(
    'a selection with both tags',
    gives(pair, 'a', Array(13).fill('Shift+ArrowRight'), 'Backspace', 'ad\n')
  )
  test(
    'typing over a selection with the closing tag',
    inBoth(pair, async (editor) => {
      await editor.placeCaretAfter('b')
      await shown(editor)
      await press(editor, ...Array(7).fill('Shift+ArrowRight'))
      await editor.type('X')
      assert.equal(await editor.lastEdit(), 'abXd\n')
    })
  )
  test(
    'cutting all the text of a pair',
    inBoth(pair, async (editor) => {
      await editor.placeCaretAfter('<sup>')
      await shown(editor)
      await press(editor, 'Shift+ArrowRight', 'Shift+ArrowRight', 'Control+x')
      assert.equal(await editor.lastEdit(), 'ad\n')
    })
  )
  test(
    'undo',
    inBoth(pair, async (editor) => {
      await editor.placeCaretAfter('bc')
      await shown(editor)
      await press(editor, 'Delete')
      assert.equal(await editor.lastEdit(), 'abcd\n')
      await editor.page.waitForTimeout(1000) // Vditor waits before it records a change
      await press(editor, 'Control+z')
      assert.equal(await editor.markdown(), pair)
      assert.equal(await styleOf(editor, 'bc', 'verticalAlign'), 'super')
    })
  )
  test(
    'moving the caret is not a change to undo',
    inBoth('ab<sup>cd</sup> e\n', async (editor) => {
      await editor.placeCaretAfter('a')
      await editor.type('X')
      await editor.page.waitForTimeout(1000)
      await editor.placeCaretAfter('c')
      await shown(editor)
      await press(editor, 'Control+z')
      assert.equal(await editor.markdown(), 'ab<sup>cd</sup> e\n')
    })
  )
})
