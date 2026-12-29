// Editor features that depend on Vditor, jQuery and user-event, checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { modes, options, withClock: { inBoth, inEditor, keepsAll } } = require('./helpers/in-editor')

// The names are written out in full: VS Code's Testing view reads them from the source.

describe('GitHub alerts are saved as they were written', options, () => {
  const keeps = (type) =>
    inEditor(`start\n\n> [!${type}]\n> text\n`, async (editor) => {
      await editor.placeCaretAfter('start')
      await editor.type('X')
      assert.equal(await editor.lastEdit(), `startX\n\n> [!${type}]\n> text\n`)
    })
  test('note', keeps('NOTE'))
  test('tip', keeps('TIP'))
  test('important', keeps('IMPORTANT'))
  test('warning', keeps('WARNING'))
  test('caution', keeps('CAUTION'))
})

describe('marks that are hidden around a text', options, () => {
  const text = '# title\n\n' + Array.from({ length: 5 }, () =>
    '**bold** and *italic* and `code` and [link](https://example.com "title") and ~~gone~~ and $a^2$ and <kbd>key</kbd>\n\n' +
    '- item **bold**\n\n| a **b** |\n| - |\n| `c` |\n\n```js\ncode\n```\n').join('\n')
  test('take no room, and open without animation', inEditor(text, async (editor) => {
    const { page } = editor
    const heights = () => page.evaluate(() =>
      [...window.vditor.vditor.ir.element.children].map((block) => block.getBoundingClientRect().height))
    // The blocks of code change of height when they are colored, one after the other
    await page.waitForFunction(() => document.querySelectorAll('.vditor-ir code.hljs').length === 5)
    const before = await heights()
    // As in Vditor
    const style = await page.addStyleTag({
      content: '.vditor-ir .vditor-ir__marker.vditor-ir__marker { overflow: hidden !important; font-size: inherit !important; line-height: inherit !important; }',
    })
    for (const [i, height] of (await heights()).entries()) {
      // The place of a block changes how its height is rounded
      assert.ok(Math.abs(height - before[i]) <= 1, `block ${i}: ${before[i]} instead of ${height}`)
    }
    await style.evaluate((element) => element.remove())
    assert.equal(await page.evaluate(() =>
      document.getAnimations().filter(({ timeline }) => timeline === document.timeline).length), 0)

    const widthOf = () => page.locator('.vditor-ir [data-type="strong"] .vditor-ir__marker').first()
      .evaluate((mark) => mark.getBoundingClientRect().width)
    assert.equal(await widthOf(), 0)
    await editor.placeCaretAfter('bo')
    await page.keyboard.press('ArrowRight')
    await page.waitForSelector('.vditor-ir__node--expand[data-type="strong"]')
    const width = await widthOf()
    assert.ok(width > 5, `${width} px`)
    await editor.pass(200)
    assert.equal(await widthOf(), width)
  }))
})

describe('button for the cells of the tables', options, () => {
  test('stays as it is when the editor is created again', inBoth('| a |\n| - |\n| b |\n', async ({ page }, mode) => {
    const button = page.locator('button[data-type="table-wrap"]')
    const stateOf = async () => [
      await page.locator('td:visible').evaluate((cell) => getComputedStyle(cell).whiteSpace),
      await button.evaluate((element) => element.classList.contains('vditor-icon--current')),
    ]
    assert.deepEqual(await stateOf(), ['normal', false])
    await button.click()
    assert.deepEqual(await stateOf(), ['nowrap', true])
    await page.evaluate((mode) => {
      const message = { command: 'update', type: 'init', theme: 'dark', options: { mode }, content: '| a |\n| - |\n| c |\n' }
      window.postMessage(message, '*')
    }, mode)
    await page.locator('td:visible', { hasText: 'c' }).waitFor()
    assert.deepEqual(await stateOf(), ['nowrap', true])
    await button.click()
    assert.deepEqual(await stateOf(), ['normal', false])
    assert.ok(!(await page.evaluate(() => window.sent.map((m) => m.command))).includes('table-wrap'), 'not in a diff')
  }))
})

describe('side of the outline', options, () => {
  const markdown = '# One\n\ntext\n\n## Two\n\nend\n'
  /** Which side the outline is on, and whether what is drawn over the text is where the text is */
  const readState = () => {
    const { currentMode, [currentMode]: { element }, outline } = window.vditor.vditor
    const leftOf = (it) => it.getBoundingClientRect().left
    if (!outline.element.offsetWidth) return 'hidden'
    if (leftOf(document.querySelector('.vmd-line-numbers-gutter')) !== leftOf(element)) return 'line numbers not moved'
    return leftOf(outline.element) < leftOf(element) ? 'left' : 'right'
  }
  /** What is drawn over the text follows it a little later. */
  const checkState = ({ page }, expected) =>
    page.waitForFunction(`(${readState})() === ${JSON.stringify(expected)}`)
      .catch(async () => assert.equal(await page.evaluate(readState), expected))
  const savedSides = ({ page }) => page.evaluate(() =>
    window.sent.filter(({ command }) => command === 'save-options').map(({ options }) => options.outlinePosition))
  const open = ({ page }) => page.evaluate(() => document.querySelector('button[data-type="outline"]').click())

  test('changes with its button, and is saved', inBoth(markdown, async (editor) => {
    const { page } = editor
    await checkState(editor, 'hidden')
    await open(editor)
    await checkState(editor, 'left')
    await editor.placeCaretAfter('text')
    await editor.pass(600)
    const before = (await savedSides(editor)).length
    await page.click('.vmd-outline-side')
    await checkState(editor, 'right')
    assert.deepEqual((await savedSides(editor)).slice(before), ['right'])
    // The caret stayed in the text
    await editor.type('Z')
    assert.equal(await editor.lastEdit(), markdown.replace('text', 'textZ'))
    await page.click('.vmd-outline-side')
    await checkState(editor, 'left')
    assert.deepEqual((await savedSides(editor)).slice(before), ['right', 'left'])
  }))

  test('closes with its other button, which stays on the screen', inBoth(
    Array.from({ length: 60 }, (_, i) => `# Title ${i}\n`).join('\n') + '\ntext\n',
    async (editor, mode) => {
      const { page } = editor
      await open(editor)
      await editor.placeCaretAfter('text')
      const isLit = () => page.evaluate(() => document.querySelector('button[data-type="outline"]').classList.contains('vditor-menu--current'))
      assert.equal(await isLit(), true)
      for (const name of ['side', 'close']) {
        // What is really there, for a mouse
        assert.equal(await page.evaluate((name) => {
          const { element } = window.vditor.vditor.outline
          element.scrollTop = element.scrollHeight
          const { left, top, width, height } = document.querySelector(`.vmd-outline-${name}`).getBoundingClientRect()
          return element.scrollTop > 100 && !!document.elementFromPoint(left + width / 2, top + height / 2).closest(`.vmd-outline-${name}`)
        }, name), true, name)
      }
      await page.click('.vmd-outline-close')
      await checkState(editor, 'hidden')
      assert.equal(await isLit(), false)
      await editor.type('Z')
      assert.match(await editor.lastEdit(), /^textZ$/m)
      // Still closed in the other mode, and one click opens it again
      await editor.switchTo(mode === 'ir' ? 'wysiwyg' : 'ir')
      await checkState(editor, 'hidden')
      await open(editor)
      await checkState(editor, 'left')
    }
  ))

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: on the side that was saved, also after other options change`, inEditor(markdown, async (editor) => {
      await checkState(editor, 'right')
      await editor.switchTo(mode === 'ir' ? 'wysiwyg' : 'ir')
      await editor.page.waitForFunction(() => window.sent.some(({ command }) => command === 'save-options'))
      assert.deepEqual(new Set(await savedSides(editor)), new Set(['right']))
      await checkState(editor, 'right')
      // Reset config: back to the left
      await editor.page.evaluate((mode) => {
        const options = { mode, outline: { enable: true } }
        window.postMessage({ command: 'update', type: 'init', theme: 'dark', options, content: '# Other\n' }, '*')
      }, mode)
      await editor.page.waitForFunction(() => document.querySelector('.vditor--dark') && document.body.dataset.vmdReady)
      await checkState(editor, 'left')
    }, { options: { mode, outline: { enable: true }, outlinePosition: 'right' } }))
  }
})

describe('pipes in the code of a table stay escaped', options, () => {
  const keeps = (cell) =>
    inEditor(`| a | b |\n| - | - |\n| ${cell} | end |\n`, async (editor) => {
      const row = (markdown) => markdown.trimEnd().split('\n').slice(2)
      assert.deepEqual(row(await editor.markdown()), [`| ${cell} | end |`])
      // Typing refreshes the whole table, twice to check that nothing adds up
      await editor.placeCaretAfter('end')
      await editor.type('XY')
      assert.deepEqual(row(await editor.lastEdit()), [`| ${cell} | endXY |`])
      // Nothing may be lost either when going from one mode to the other
      let end = 'endXY'
      for (const mode of modes) {
        await editor.switchTo(mode)
        assert.deepEqual(row(await editor.markdown()), [`| ${cell} | ${end} |`], mode)
        if (mode === 'sv') continue
        await editor.placeCaretAfter(end)
        await editor.type('Z')
        end += 'Z'
        assert.deepEqual(row(await editor.lastEdit()), [`| ${cell} | ${end} |`], mode)
      }
    })
  test('one pipe', keeps('`x \\| y`'))
  test('several pipes', keeps('`x \\|\\| y \\| z`'))
  test('after a backslash', keeps('`x \\\\| y`'))
  test('after several backslashes', keeps('`x\\\\\\\\\\| y`'))
  test('double backticks', keeps('``x \\| ` y``'))
  test('in bold and in a link', keeps('**`x \\| y`** [`z \\| t`](u)'))
  test('outside code', keeps('x \\| y $z \\| t$'))
  test(
    'typed inside the code',
    inEditor('| a |\n| - |\n| `x` |\n', async (editor) => {
      await editor.placeCaretAfter('x')
      await editor.type(' | y')
      assert.equal(await editor.lastEdit(), '| a        |\n| -------- |\n| `x \\| y` |\n')
    })
  )
  test(
    'code outside a table has no backslash',
    inEditor('`x | y` end\n', async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.type('X')
      assert.equal(await editor.lastEdit(), '`x | y` endX\n')
    })
  )
})

describe('hard line breaks are kept', options, () => {
  test('backslash', keepsAll('a\\\nend\n'))
  test('two spaces', keepsAll('a  \nend\n'))
  test('before the caret line', keepsAll('end\\\na\\\nb\n'))
  test('several in a row, with a backslash', keepsAll('a\\\n\\\nend\n'))
  test('in a list', keepsAll('- a\\\n  end\n- b\n'))
  test('in a quote', keepsAll('> a\\\n> end\n'))
  test('in bold and before bold', keepsAll('**a\\\nb**\\\n**c** end\n'))
  test('before an image', keepsAll('end\\\n![i](u)\n'))
  test('two spaces, with code that ends in backslashes', keepsAll('a  \nend\n\n```sh\nx \\\n  y \\\n  z\n```\n'))
  test('simple line breaks stay simple', keepsAll('a\nend\n'))
  test('a final backslash stays alone', keepsAll('end\n\na\\\n'))
  test('br tags do not change', keepsAll('a<br>end\n'))
  test(
    'in a title on two lines',
    inEditor('a\\\nb\n===\n\nend\n', async (editor) => {
      for (const mode of modes) {
        await editor.switchTo(mode)
        // Vditor changes the length of the underline
        assert.match(await editor.markdown(), /^a\\\nb\n=+\n\nend\n$/, mode)
      }
    })
  )
  test(
    'nothing is left when the last line is deleted',
    inEditor('a\\\nb\n', async (editor) => {
      await editor.placeCaretAfter('b')
      await editor.page.keyboard.press('Backspace')
      assert.equal((await editor.lastEdit()).trimEnd(), 'a')
    })
  )
  test(
    'after an undo',
    inEditor('a\\\nend\n', async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.type('X')
      assert.equal(await editor.lastEdit(), 'a\\\nendX\n')
      await editor.pass(1000) // Vditor waits before it records a change
      await editor.page.keyboard.press('Control+z')
      assert.equal(await editor.markdown(), 'a\\\nend\n')
    })
  )
  test(
    'when the file changes outside the editor',
    inEditor('a\\\nb\n', async (editor) => {
      const content = 'c  \nd\n'
      await editor.page.evaluate((content) => {
        window.postMessage({ command: 'update', content }, '*')
      }, content)
      await editor.page.waitForFunction(() => window.vditor.getValue().startsWith('c'))
      assert.equal(await editor.markdown(), content)
    })
  )
  test(
    'when pasted',
    inEditor('end\n', async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.page.evaluate(() => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', 'a\\\nb')
        const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
        document.querySelector('.vditor-ir .vditor-reset').dispatchEvent(event)
      })
      assert.equal(await editor.lastEdit(), 'enda\\\nb\n')
    })
  )
})

describe('a simple line break is shown as a space', options, () => {
  /** Lines shown by the first block of the editor. */
  const lines = (editor) =>
    editor.page.evaluate(() => {
      const isShown = (element) => element.offsetParent
      const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find(isShown)
      const range = document.createRange()
      const walker = document.createTreeWalker(root.firstElementChild, NodeFilter.SHOW_TEXT)
      const tops = []
      // The title of an alert is shown in place of its first line
      const alert = root.firstElementChild.matches('[data-vmd-alert]:not([data-vmd-alert-edited])')
      if (alert) tops.push(root.querySelector('p').getBoundingClientRect().top)
      while (walker.nextNode()) {
        const { data, parentElement } = walker.currentNode
        if (!data.trim() || parentElement.closest('.vditor-ir__marker, [data-html-tag]')) continue
        range.selectNodeContents(walker.currentNode)
        for (const { top, height } of range.getClientRects()) {
          if (!height) continue
          if (tops.every((other) => Math.abs(other - top) > 10)) tops.push(top)
        }
      }
      return tops.length
    })
  const shows = (markdown, expected) =>
    inEditor(markdown, async (editor) => {
      for (const mode of ['ir', 'wysiwyg', 'ir']) {
        await editor.switchTo(mode)
        assert.equal(await lines(editor), expected, mode)
        await editor.placeCaretAfter('end')
        await editor.type('Z')
        assert.equal(await lines(editor), expected, `${mode}, after typing`)
      }
    })
  test('simple', shows('a\nb end\n', 1))
  test('backslash', shows('a\\\nb end\n', 2))
  test('two spaces', shows('a  \nb end\n', 2))
  test('in a list', shows('- a\n  b end\n', 1))
  test('in a quote', shows('> a\n> b end\n', 1))
  test('in bold', shows('**a\nb** end\n', 1))
  test('after a br tag', shows('a<br>\nb end\n', 2))
  test('after the title of an alert', shows('> [!NOTE]\n> b end\n', 2))
  test(
    'in the preview',
    inEditor('a\nb\\\nc\n', async (editor) => {
      const html = await editor.page.evaluate(() => window.vditor.getHTML())
      assert.equal(html, '<p>a\nb<br />\nc</p>\n')
    })
  )
  test(
    'text typed around it',
    inEditor('ab\ncd\n', async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.switchTo(mode)
        await editor.placeCaretAfter('ab')
        await editor.type('X')
        await editor.page.keyboard.press('ArrowRight')
        await editor.type('Y')
        await editor.page.keyboard.press('Backspace')
        await editor.placeCaretAfter('cd')
        for (let i = 0; i < 2; i++) await editor.page.keyboard.press('ArrowLeft')
        await editor.type('V')
        await editor.page.keyboard.press('Backspace')
      }
      assert.equal(await editor.lastEdit(), 'abXX\ncd\n')
    })
  )
})

describe('Backspace after a simple line break joins the lines', options, () => {
  const joins = (mode) =>
    inEditor('ab\ncd\n', async (editor) => {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('cd')
      for (let i = 0; i < 2; i++) await editor.page.keyboard.press('ArrowLeft')
      await editor.page.keyboard.press('Backspace')
      assert.equal(await editor.lastEdit(), 'abcd\n')
    })
  test('ir', joins('ir'))
  test('wysiwyg', joins('wysiwyg'))
})

describe('Shift+Enter adds a hard line break', options, () => {
  const gives = (markdown, after, expected) =>
    inEditor(markdown, async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.page.evaluate((markdown) => window.vditor.setValue(markdown), markdown)
        await editor.switchTo(mode)
        await editor.placeCaretAfter(after)
        await editor.page.keyboard.press('Shift+Enter')
        await editor.type('Z')
        assert.equal(await editor.lastEdit(), expected, mode)
      }
    })
  test('inside a line', gives('abcd\n', 'ab', 'ab\\\nZcd\n'))
  test('at the end of a paragraph', gives('abcd\n\nx\n', 'abcd', 'abcd\\\nZ\n\nx\n'))
  test('in a list', gives('- abcd\n- x\n', 'abcd', '- abcd\\\n  Z\n- x\n'))
  test('in a quote', gives('> abcd\n', 'abcd', '> abcd\\\n> Z\n'))
  test('in a document that uses two spaces', gives('a  \nb\n\ncd\n', 'cd', 'a  \nb\n\ncd  \nZ\n'))
  const cells = '| abcd |\n| ---- |\n| x |\n'
  test('at the end of a table cell', gives(cells, 'abcd', '| abcd<br>Z |\n| --------- |\n| x         |\n'))
  test('inside a table cell', gives(cells, 'ab', '| ab<br>Zcd |\n| --------- |\n| x         |\n'))
  test('in the last cell of a table', gives('| a |\n| - |\n| xy |\n', 'xy', '| a       |\n| ------- |\n| xy<br>Z |\n'))
  test('at the end of a heading, it starts a paragraph', gives('# abcd\n\nx\n', 'abcd', '# abcd\n\nZ\n\nx\n'))
  test('at the end of a small heading', gives('###### abcd\n\nx\n', 'abcd', '###### abcd\n\nZ\n\nx\n'))
  test('inside a heading, the rest goes to a paragraph', gives('# abcd\n\nx\n', 'ab', '# ab\n\nZcd\n\nx\n'))
  test(
    'nothing is added to the file before typing',
    inEditor('', async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        for (const markdown of ['abcd\n\nx\n', '- abcd\n- x\n', '- abcd\n  - x\n', '> abcd\n']) {
          await editor.page.evaluate((markdown) => window.vditor.setValue(markdown), markdown)
          await editor.switchTo(mode)
          await editor.placeCaretAfter('abcd')
          await editor.page.keyboard.press('Shift+Enter')
          assert.equal(await editor.markdown(), markdown, mode)
        }
      }
    })
  )
  test('in code it stays a simple one', gives('```\nabcd\n```\n', 'ab', '```\nab\nZcd\n```\n'))
  test(
    'the caret goes to the new line',
    inEditor('abcd\n', async (editor) => {
      const caretTop = () =>
        editor.page.evaluate(() => {
          const range = getSelection().getRangeAt(0).cloneRange()
          const mark = document.createElement('span')
          mark.textContent = '|'
          range.insertNode(mark)
          const { top } = mark.getBoundingClientRect()
          mark.remove()
          return top
        })
      await editor.placeCaretAfter('abcd')
      const before = await caretTop()
      await editor.placeCaretAfter('abcd')
      await editor.page.keyboard.press('Shift+Enter')
      assert.ok((await caretTop()) > before + 10)
    })
  )
})

describe('undo', options, () => {
  /** Runs `check` in every mode, without waiting for Vditor to record the document. */
  const inEveryMode = (check) =>
    inEditor('abcd\n\nx\n', async (editor) => {
      for (const mode of modes) {
        await editor.page.evaluate(() => window.vditor.setValue('abcd\n\nx\n', true))
        await editor.switchTo(mode)
        await editor.placeCaretAfter('abcd')
        await check(editor, mode)
      }
    })
  const undo = (editor) => editor.page.keyboard.press('Control+z')
  const redo = (editor) => editor.page.keyboard.press('Control+y')
  test(
    'just after opening the document and typing',
    inEveryMode(async (editor, mode) => {
      await editor.type('Z')
      assert.equal(await editor.markdown(), 'abcdZ\n\nx\n', mode)
      await undo(editor)
      assert.equal(await editor.markdown(), 'abcd\n\nx\n', mode)
      await redo(editor)
      assert.equal(await editor.markdown(), 'abcdZ\n\nx\n', mode)
    })
  )
  test(
    'only the last change',
    inEveryMode(async (editor, mode) => {
      await editor.type('Y')
      await editor.pass(1000)
      await editor.type('Z')
      await undo(editor)
      assert.equal(await editor.markdown(), 'abcdY\n\nx\n', mode)
      await undo(editor)
      assert.equal(await editor.markdown(), 'abcd\n\nx\n', mode)
    })
  )
  test(
    'keeps what was typed in the other mode',
    inEditor('abcd\n\nx\n', async (editor) => {
      await editor.placeCaretAfter('abcd')
      await editor.type('Y')
      await editor.pass(1000)
      await editor.switchTo('wysiwyg')
      await editor.placeCaretAfter('abcdY')
      await editor.type('Z')
      await editor.switchTo('ir')
      await editor.placeCaretAfter('abcdYZ')
      await editor.type('!')
      await undo(editor)
      assert.equal(await editor.markdown(), 'abcdYZ\n\nx\n')
    })
  )
  test(
    'moving the caret is not a change',
    inEveryMode(async (editor, mode) => {
      await editor.type('Z')
      await editor.pass(1000)
      await editor.page.keyboard.press('ArrowLeft')
      await editor.page.keyboard.press('ArrowLeft')
      await undo(editor)
      assert.equal(await editor.markdown(), 'abcd\n\nx\n', mode)
    })
  )
  test(
    'Shift+Enter',
    inEditor('abcd\n\nx\n', async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.page.evaluate(() => window.vditor.setValue('abcd\n\nx\n', true))
        await editor.switchTo(mode)
        await editor.placeCaretAfter('abcd')
        await editor.page.keyboard.press('Shift+Enter')
        await editor.type('Z')
        await undo(editor)
        assert.equal(await editor.markdown(), 'abcd\n\nx\n', mode)
      }
    })
  )
})

describe('link definitions are kept', options, () => {
  test('title', keepsAll('[a][r] end\n\n[r]: http://e.com "Title"\n'))
  test('no title', keepsAll('[a][r] end\n\n[r]: http://e.com\n'))
  test('title in single quotes', keepsAll("[a][r] end\n\n[r]: http://e.com 'A \"title\"'\n"))
  test('title in parentheses', keepsAll('[a][r] end\n\n[r]: http://e.com (Title)\n'))
  test('special characters', keepsAll('[a][r] end\n\n[r]: http://e.com?a=1&b=2 "A \\"b\\" & <i>é</i> $1"\n'))
  test('url with a space', keepsAll('[a][r] end\n\n[r]: <http://e.com/a b> "Title"\n'))
  test('several', keepsAll('[a][r] [b][s] end\n\n[r]: u "One"\n[s]: v\n[unused]: w "Three"\n'))
  test('same label twice', keepsAll('[a][r] end\n\n[r]: u "One"\n[r]: v "Two"\n'))
  test('in a quote', keepsAll('> [a][r] end\n>\n> [r]: u "Title"\n'))
  test('image', keepsAll('![i][r] end\n\n[r]: u "Title"\n'))
  test('image without a reference', keepsAll('![i](u "Title") end\n'))
  test('example in a code block', keepsAll('[a][r] end\n\n```\n[r]: u "Code"\n```\n\n[r]: u "Title"\n'))
  test(
    'title on the next line',
    inEditor('[a][r]\n\n[r]: u\n  "Title"\n', async (editor) => {
      assert.equal(await editor.markdown(), '[a][r]\n\n[r]: u "Title"\n')
    })
  )
  const typed = (before, after, text, expected) =>
    inEditor(before, async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.page.evaluate((before) => window.vditor.setValue(before), before)
        await editor.switchTo(mode)
        await editor.placeCaretAfter(after)
        await editor.type(text)
        assert.equal(await editor.lastEdit(), expected, mode)
      }
    })
  test('typing in the title', typed('[a][r]\n\n[r]: u "Ti"\n', '"Ti', 'tle', '[a][r]\n\n[r]: u "Title"\n'))
  test('typing in the url', typed('[a][r]\n\n[r]: ab "T"\n', ': ab', 'cd', '[a][r]\n\n[r]: abcd "T"\n'))
  test('adding a title', typed('[a][r]\n\n[r]: u\n', ']: u', ' "Title"', '[a][r]\n\n[r]: u "Title"\n'))
})

describe('link definitions and footnotes stay in place', options, () => {
  test('link definition', keepsAll('[a][r] end\n\n[r]: u "Title"\n\nafter\n'))
  test('first in the file', keepsAll('[r]: u\n\n[a][r] end\n'))
  test('before a title', keepsAll('[a][r] end\n\n[r]: u\n\n## after\n'))
  test('several, together', keepsAll('[a][r] end\n\n[r]: u\n[s]: v\n\nafter\n'))
  test('several, separated', keepsAll('[a][r] end\n\n[r]: u\n\n[s]: v\n\nafter\n'))
  test('several, in different places', keepsAll('[a][r]\n\n[r]: u\n\n[b][s] end\n\n[s]: v\n\nafter\n'))
  test('in a list', keepsAll('- [a][r] end\n\n  [r]: u\n- b\n'))
  test('used in a list and in a table', keepsAll('| [b][r] |\n| ------ |\n| [c][r] |\n\n- [a][r] end\n\n[r]: u\n\nafter\n'))
  test('footnote', keepsAll('a[^1] end\n\n[^1]: note\n\nafter\n'))
  test('footnotes, together', keepsAll('a[^1] b[^long] end\n\n[^1]: one\n[^long]: two\n\nafter\n'))
  test('footnotes, separated', keepsAll('a[^1] b[^long] end\n\n[^1]: one\n\n[^long]: two\n\nafter\n'))
  test('footnote on several lines', keepsAll('a[^1] end\n\n[^1]: one\n\n    two\n\n    ```\n    code\n\n      more\n    ```\n\nafter\n'))
  test('footnote in a quote', keepsAll('> a[^1] end\n>\n> [^1]: one\n>\n>     two\n>\n> three\n\nafter\n'))
  test('footnotes and link definitions', keepsAll('a[^1] [a][r] end\n\n[^1]: note [b][r]\n\n[r]: u\n\n---\n\nafter\n'))
  test('typing in a footnote', keepsAll('a[^1] [a][r]\n\n[^1]: note [b][r] end\n\nafter\n\n[r]: u\n'))
  test('code that looks like a footnote', keepsAll('end\n\n```\n[^1]: a\n       b\n[r]: u\nb\n```\n'))
  test(
    'list in a footnote',
    inEditor('a[^1]\n\n[^1]: - b\n    - c\n\nafter\n', async (editor) => {
      for (const mode of modes) {
        await editor.switchTo(mode)
        // Vditor puts the list on its own line
        assert.match(await editor.markdown(), /^a\[\^1\]\n\n\[\^1\]: (\n {4})?- b\n {4}- c\n\nafter\n$/, mode)
      }
    })
  )
  test(
    'link typed in the text',
    inEditor('end\n\n[r]: u\n\nafter\n', async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.page.evaluate(() => window.vditor.setValue('end\n\n[r]: u\n\nafter\n'))
        await editor.switchTo(mode)
        await editor.placeCaretAfter('end')
        await editor.type(' [a][r] b')
        assert.equal(await editor.lastEdit(), 'end [a][r] b\n\n[r]: u\n\nafter\n', mode)
        const links = `.vditor-${mode} [data-type="link-ref"]`
        assert.equal(await editor.page.locator(links).count(), 1, mode)
      }
    })
  )
  test(
    'code block being typed above',
    inEditor('end\n\n[r]: u\n\nafter\n', async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.page.keyboard.press('Enter')
      await editor.type('```')
      assert.match(await editor.lastEdit(), /^end\n\n```[^]*\n\n\[r\]: u\n\nafter\n$/)
    })
  )
})

describe('text in brackets before a footnote is kept', options, () => {
  const notes = '\n\n[^1]: one\n\n[^2]: two\n\n[^3]: three\n'
  test('two footnotes', keepsAll('a[^1][^2] end' + notes))
  test('three footnotes', keepsAll('a[^1][^2][^3] end' + notes))
  test('typing right after', keepsAll('a end[^1][^2]' + notes))
  test('text', keepsAll('a [text][^1] end' + notes))
  test('unknown footnote', keepsAll('a[^9][^1] end' + notes))
  test('link', keepsAll('a[b](u)[^1][^2] end' + notes))
  test('reference link', keepsAll('a[b][r][^1][^2] end' + notes + '\n[r]: u\n'))
  test('in bold', keepsAll('**a[^1][^2]** end' + notes))
  test('in a list', keepsAll('- a[^1][^2] end\n- b' + notes))
  test('in code', keepsAll('`[^1][^2]` end\n\n```\n[^1][^2]\n```' + notes))
  test('in another footnote', keepsAll('a[^3] end\n\n[^1]: one\n\n[^2]: two\n\n[^3]: b[^1][^2]\n'))
  test(
    'in a table',
    inEditor('| a[^1][^2] | end |\n| - | - |\n| b | c |' + notes, async (editor) => {
      for (const mode of ['ir', ...modes]) {
        await editor.switchTo(mode)
        assert.match(await editor.markdown(), /^\| a\[\^1\]\[\^2\] \| end/, mode)
      }
    })
  )
  test(
    'typed',
    inEditor('end' + notes, async (editor) => {
      for (const mode of ['ir', 'wysiwyg']) {
        await editor.page.evaluate((text) => window.vditor.setValue(text), 'end' + notes)
        await editor.switchTo(mode)
        await editor.placeCaretAfter('end')
        await editor.type('[^1][^2] b')
        assert.equal(await editor.lastEdit(), 'end[^1][^2] b' + notes, mode)
        const shown = `.vditor-${mode} [data-type="footnotes-ref"]`
        assert.equal(await editor.page.locator(shown).count(), 2, mode)
      }
    })
  )
  test(
    'in the preview',
    inEditor('a[^1][^2]' + notes, async (editor) => {
      const count = () =>
        editor.page.evaluate(() => {
          const { vditor } = window
          const inEditor = vditor.getHTML()
          const fromText = vditor.vditor.lute.Md2HTML(vditor.getValue())
          return [inEditor, fromText].map((html) => html.split('id="footnotes-ref-').length - 1)
        })
      assert.deepEqual(await count(), [2, 2])
      await editor.switchTo('wysiwyg')
      assert.deepEqual(await count(), [2, 2])
    })
  )
})

describe('the way of writing is kept', options, () => {
  test('link between angle brackets', keepsAll('a <https://e.com/a_b*c?d=1&e=2> end\n'))
  test('email between angle brackets', keepsAll('a <me@e.com> end\n'))
  test('link with its url as text', keepsAll('a [https://e.com](https://e.com) end\n'))
  test('link between angle brackets in a table', keepsAll('| <https://e.com> |\n| --------------- |\n| b               |\n\nend\n'))
  test(
    'link typed between angle brackets',
    inEditor('end\n', async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.type(' <https://e.com> b')
      assert.equal(await editor.lastEdit(), 'end <https://e.com> b\n')
    })
  )
  const table = (br) => {
    const line = '-'.repeat(2 + 2 * br.length)
    return `| a${br}b${' '.repeat(br.length)} |\n| ${line} |\n| c${br}${br}d |\n\nend\n`
  }
  test('br in a table', keepsAll(table('<br>')))
  test('br/ in a table', keepsAll(table('<br/>')))
  test('br / in a table', keepsAll(table('<br />')))
  test(
    'br in the code of a table',
    inEditor('| `<br />` a<br>b |\n| --------------- |\n| c               |\n\nend\n', async (editor) => {
      for (const mode of modes) {
        await editor.switchTo(mode)
        assert.match(await editor.markdown(), /^\| `<br \/>` a<br>b +\|\n/, mode)
      }
    })
  )
  test('checked box', keepsAll('- [x] a\n- [ ] end\n  - [x] b\n'))
  test('checked box with a capital', keepsAll('- [X] a\n- [ ] end\n'))
  test('checked box in a numbered list', keepsAll('1. [x] a\n2. [ ] end\n'))
  test('checked box in code', keepsAll('- [x] end\n\n```\n- [X]  a\n```\n'))
  test('quote in a quote', keepsAll('> a\n>\n> > b end\n> > c\n>\n> d\n\ne\n'))
  test('quote in a quote, without space', keepsAll('> a\n>\n>> b end\n>> c\n>\n> d\n'))
  test('three quotes', keepsAll('> > > a end\n> > >\n> > > b\n\nc\n'))
  test('quote in a list in a quote', keepsAll('> - a end\n>   > b\n\nc\n'))
  test('code in a quote in a quote', keepsAll('> > ```\n> > > b\n> >\n> > c\n> > ```\n> >\n> > end\n'))
  test('code that looks like quotes', keepsAll('> > end\n\n```\n>> a\n>>\n> b\n```\n'))
  test('empty line before a table', keepsAll('end\n\n| a |\n| - |\n| b |\n\nc\n'))
  test('empty line before a table in a list', keepsAll('- end\n\n  | a |\n  | - |\n  | b |\n'))
  test('empty line before a table in a quote', keepsAll('> end\n>\n> | a |\n> | - |\n> | b |\n'))
  test('table after code in a list', keepsAll('1. end\n\n   ```\n   x\n   ```\n\n   | a |\n   | - |\n   | b |\n\n2. c\n'))
  test('tables that follow each other', keepsAll('| a |\n| - |\n| b |\n\n| c |\n| - |\n| d |\n\nend\n'))
  test('empty line after code in a list', keepsAll('- end\n\n  ```\n  a\n  ```\n\n- b\n'))
  test('empty line after code in a quote', keepsAll('> ```\n> a\n> ```\n>\n> end\n'))
  test('no empty line after code in a list', keepsAll('- end\n  ```\n  a\n  ```\n- b\n'))
  test('no empty line after code in a quote', keepsAll('> ```\n> a\n> ```\n> end\n'))
  test('lines of spaces in code', keepsAll('end\n\n```\na\n    \n  \n\t\n\nb  \n        \n```\n'))
  test(
    'typing in code with lines of spaces',
    inEditor('```\nab\n    \nc\n```\n', async (editor) => {
      await editor.placeCaretAfter('ab')
      await editor.type('XY')
      assert.equal(await editor.lastEdit(), '```\nabXY\n    \nc\n```\n')
    })
  )
})

describe('html blocks do not spread to what follows (#110)', options, () => {
  const small = (last) =>
    `<small id="footnotes">\n\n1. Their names: Adam, Enoch<\n2. Narrated ${last}\n3. Read more <a href="https://e.com/a#b">(Why?)</a>\n\nEdited on 23/12/2024\n</small>\n`
  test('small around several blocks', keepsAll(small('by end')))
  test('small, typing after it', keepsAll(small('by') + '\nend\n'))
  test('b, i and a', keepsAll('<b>\n\na\n\n<i>\n\n- b\n\n<a href="u">\n\nend\n\n</a>\n'))
  test('div', keepsAll('<div align="center">\n\n# a\n\nend\n\n</div>\n\nb\n'))
  test('table', keepsAll('<table>\n<tr>\n\n<td>a</td>\n\n</tr>\n</table>\n\nend\n\n- b\n'))
  test('table that is not closed', keepsAll('<table>\n<tr><td>\n\nend\n\n- b\n'))
  test('b in p', keepsAll('<p align="center">\n  <b>a\n</p>\n\nend\n\n- b\n'))
  test('pre at the end of a div', keepsAll('<div>\n<pre>a</pre></div>\n\nend\n\n<div><pre>b</pre></div>\n'))
  test('comment that is not closed', keepsAll('end\n\n<!-- a\n\nb\n'))
  test('script and events', keepsAll('<div onclick="a()"><script>b("<b>")</script>c & <img src="e" onerror="f()"></div>\n\nend\n'))
  test('in a list', keepsAll('- end\n\n  <small>\n\n  a\n\n  </small>\n- b\n\nc\n'))
  test('in a quote', keepsAll('> <small>\n>\n> end\n>\n> </small>\n\nc\n'))
  test(
    'typing the tag',
    inBoth('a\n\nb\n\n- c\n', async (editor) => {
      await editor.placeCaretAfter('a')
      await editor.page.keyboard.press('Enter')
      await editor.type('<small>')
      const markdown = 'a\n\n<small>\n\nb\n\n- c\n'
      assert.equal(await editor.lastEdit(), markdown)
      await editor.placeCaretAfter('c')
      await editor.type('Z')
      assert.equal(await editor.lastEdit(), markdown.replace('c', 'cZ'))
    })
  )
})

describe('escaped characters are kept', options, () => {
  test('tags and ampersands', keepsAll('<div>a &lt;b&gt; &amp; &quot;c&quot; & d</div>\n\nend\n'))
  test('escaped twice', keepsAll('<div>a &amp;lt; &amp;amp;amp; b</div>\n\nend\n'))
  test('spaces, symbols and numbers', keepsAll('<div>a&nbsp;b &copy; &#169; &#x3C;</div>\n\nend\n'))
  test('attributes of a block', keepsAll('<div title="a &lt; b"><a href="u?a=1&amp;b=2">c</a></div>\n\nend\n'))
  test('attributes in the text', keepsAll('a <span title="b &lt; c &amp;amp; d">e</span> end\n'))
  test('url in the text', keepsAll('a <a href="u?a=1&amp;b=2">b</a> end\n'))
  test('comment in the text', keepsAll('a <!-- &lt; --> end\n'))
  test('in a table', keepsAll('| <span title="&lt;">a</span> |\n| --------------------------- |\n| b                           |\n\nend\n'))
  test('in a list and in a quote', keepsAll('- end\n\n  <div>a &amp; b</div>\n\n> <div>c &lt; d</div>\n'))
  test('title and content of a section', keepsAll('end\n\n<details>\n<summary>Q &amp; A &lt;x&gt;</summary>\n\na &lt; b\n\n</details>\n'))
  test('section without empty lines', keepsAll('end\n\n<details>\n<summary>Q &amp; A</summary>\na &lt; b\n</details>\n'))
  test('text, code and formulas in the text', keepsAll('# a &lt; b\n\na &lt; &amp; &nbsp; &copy; `&lt;` $b &lt; c$ end\n'))
  test('code block', keepsAll('end\n\n```html\na &lt; &amp;amp; &nbsp; & < b\n```\n'))
  for (const [name, block] of [
    ['a code block', '```\na &lt; end &amp;\n```'],
    ['a formula block', '$$\na &lt; end &amp;\n$$'],
    ['an html block', '<div>\na &lt; end &amp;\n</div>'],
  ]) {
    test(`typing in ${name}`, inBoth(`${block}\n\nb\n`, async (editor, mode) => {
      // The source is hidden until the block is clicked
      await editor.page.locator(`.vditor-${mode}__preview`).first().click()
      await editor.placeCaretAfter('end')
      await editor.type(' &gt; Z')
      assert.equal(await editor.lastEdit(), `${block.replace('end', 'end &gt; Z')}\n\nb\n`)
    }))
  }
  test('code block in a list', keepsAll('- end\n\n  ```\n  &lt; &amp;\n  ```\n'))
  test('formula block', keepsAll('end\n\n$$\na &lt; b &amp; c\n$$\n'))
  test('front matter', keepsAll('---\na: "&lt; &amp;"\n---\nend\n'))
  test(
    'typing in the block',
    inBoth('b\n\n<div>a &lt; c</div>\n', async (editor) => {
      await editor.page.locator('div[data-type="html-block"] > pre:last-child:visible').click()
      await editor.placeCaretAfter('<div>a')
      await editor.type('XY')
      assert.equal(await editor.lastEdit(), 'b\n\n<div>aXY &lt; c</div>\n')
    })
  )
})

describe('code marked by its indentation stays code', options, () => {
  /** In wysiwyg mode, Vditor writes it between ```. */
  const keepsInIr = (markdown) =>
    inEditor(markdown, async (editor) => {
      assert.equal(await editor.markdown(), markdown)
      await editor.placeCaretAfter('end')
      await editor.type('XY')
      assert.equal(await editor.lastEdit(), markdown.replace('end', 'endXY'))
      await editor.switchTo('sv')
      await editor.switchTo('ir')
      assert.equal(await editor.markdown(), markdown.replace('end', 'endXY'))
    })
  test('in the text', keepsInIr('end\n\n    a\n      b\n\n    c\n\nd\n'))
  test('typing in it', keepsInIr('a\n\n    b end\n      c\n\nd\n'))
  test('with escaped characters', keepsInIr('end\n\n    &lt; &amp;amp; & <\n\nb\n'))
  test('with backticks', keepsInIr('end\n\n    ```\n    a\n    ```\n\nb\n'))
  test('in a list', keepsInIr('- end\n\n      a\n        b\n\n- c\n'))
  test('in a quote', keepsInIr('> end\n>\n>     a\n>\n>     b\n>\n> c\n'))
  test(
    'in wysiwyg mode',
    inEditor('end\n\n    a\n\nb\n', async (editor) => {
      await editor.switchTo('wysiwyg')
      assert.equal(await editor.markdown(), 'end\n\n```\na\n```\n\nb\n')
    })
  )
})

test(
  'no empty space appears when typing after a click',
  options,
  inEditor('Some [text][r]\n\n[r]: u\n', async (editor) => {
    const definition = editor.page.locator('.vditor-ir [data-type="link-ref-defs-block"]')
    const top = async () => (await definition.boundingBox()).y
    const before = await top()
    await editor.page.click('.vditor-ir .vditor-reset p')
    await editor.type('X')
    await editor.lastEdit()
    assert.equal(await top(), before)
  })
)

describe('the space under the link definitions', options, () => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(mode, inEditor('Some [text][r]\n\n[r]: u\n\nafter\n', async ({ page }) => {
      const space = await page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const block = element.querySelector('[data-type="link-ref-defs-block"]')
        const next = block.nextElementSibling
        return next && next.getBoundingClientRect().top - block.getBoundingClientRect().bottom
      })
      assert.equal(space, 16)
    }, { options: { mode } }))
  }
})

describe('table buttons', options, () => {
  const gives = (button, expected) =>
    inEditor('| a | b |\n| - | - |\n| 1 | 2 |\n', async (editor) => {
      await editor.page.click('.vditor-ir tbody td')
      // The buttons are folded into "..." until the mouse is over them
      await editor.page.hover('.vditor-panel-ir:visible')
      await editor.page.click(`.vditor-icon[data-type="${button}"]:visible`)
      assert.equal(await editor.markdown(), expected)
    })
  test('align left', gives('left', '| a | b |\n| :- | - |\n| 1 | 2 |\n'))
  test('align center', gives('center', '| a | b |\n| :-: | - |\n| 1 | 2 |\n'))
  test('align right', gives('right', '| a | b |\n| -: | - |\n| 1 | 2 |\n'))
  test('insert row above', gives('insertRowA', '| a | b |\n| - | - |\n|   |   |\n| 1 | 2 |\n'))
  test('insert row below', gives('insertRowB', '| a | b |\n| - | - |\n| 1 | 2 |\n|   |   |\n'))
  test('delete row', gives('deleteRow', '| a | b |\n| - | - |\n'))
  test('insert column left', gives('insertColumnL', '|  | a | b |\n| - | - | - |\n|  | 1 | 2 |\n'))
  test('insert column right', gives('insertColumnR', '| a |  | b |\n| - | - | - |\n| 1 |  | 2 |\n'))
  test('delete column', gives('deleteColumn', '| b |\n| - |\n| 2 |\n'))
})

describe('reset config asks for confirmation', options, () => {
  const resets = (answer, expected) =>
    inEditor('text\n', async (editor) => {
      // The button is in a menu that only opens on hover
      await editor.page.locator('[data-type="reset-config"]').dispatchEvent('click')
      await editor.page.click(`.jconfirm-buttons button:text-is("${answer}")`)
      await editor.page.waitForSelector('.jconfirm', { state: 'detached' })
      assert.equal((await editor.commands()).includes('reset-config'), expected)
    })
  test('confirm', resets('Confirm', true))
  test('cancel', resets('Cancel', false))
})
