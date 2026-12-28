// Collapsible sections (`<details>`), checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inBoth, inEditor, keepsAll, options } = require('./helpers/in-editor')
const { startExtension } = require('./helpers/extension-host')
const { shown: shownText, styleOf, press } = require('./helpers/html')

const section = (title, content, open = '') =>
  `<details${open}>\n<summary>${title}</summary>\n\n${content}\n\n</details>\n`
const closed = section('Title', 'text **bold**')
const opened = section('Title', 'text **bold**', ' open')

/** Lines that the editor shows. The space between them does not matter. */
const shown = async (editor) => (await shownText(editor)).replace(/\n+/g, '\n')

/** Clicks on the triangle of the section called `title`. */
const toggle = async (editor, title) => {
  const head = editor.page.locator('[data-html-part="head"]:visible', { hasText: title })
  const { height } = await head.first().boundingBox()
  await head.first().click({ position: { x: 5, y: Math.min(height / 2, 12) } })
}

describe('sections are saved as they were written', options, () => {
  test('closed', keepsAll(`end\n\n${closed}\nafter\n`))
  test('open', keepsAll(`end\n\n${opened}\nafter\n`))
  test('typing in the content', keepsAll(section('Title', 'text end')))
  test('typing in the title', keepsAll(section('Title end', 'text')))
  test('typing in a title with tags', keepsAll(section('<h2>Title <code>a</code> end</h2>', 'text')))
  test('on one line', keepsAll('end\n\n<details><summary>Title</summary>text</details>\n\nafter\n'))
  test('typing in a content without empty lines', keepsAll('<details>\n<summary>Title</summary>\ntext <b>end</b>\n</details>\n\nafter\n'))
  test('html content', keepsAll('end\n\n<details>\n<summary>Title</summary>\n<ul>\n  <li>a</li>\n</ul>\n</details>\n\nafter\n'))
  test('one in another', keepsAll(`end\n\n${section('A', section('B', 'text').trimEnd())}\nafter\n`))
  test('ends that follow each other', keepsAll('end\n\n<details>\n<summary>A</summary>\n\n<details>\n<summary>B</summary>\n\ntext\n\n</details>\n</details>\n\nafter\n'))
  test('sections that follow each other', keepsAll('end\n\n<details>\n<summary>A</summary>\n\na\n\n</details>\n<details>\n<summary>B</summary>\n\nb\n\n</details>\n\nafter\n'))
  test('attributes and capital letters', keepsAll('end\n\n<DETAILS class="a" open>\n<SUMMARY id="b">Title</SUMMARY>\n\ntext\n\n</DETAILS>\n'))
  test('all kinds of content', keepsAll(`end\n\n${section('Title', '# a\n\n- b\n\n> c\n\n```js\nd\n```\n\n| e |\n| - |\n| f |')}\nafter\n`))
  test('in a list', keepsAll('- end\n\n  <details>\n  <summary>Title</summary>\n\n  text\n\n  </details>\n- b\n'))
  test('without an end', keepsAll('end\n\n<details>\n<summary>Title</summary>\n\ntext\n'))
  test('without a title', keepsAll('end\n\n<details>\n\ntext\n\n</details>\n'))
  test('without a start', keepsAll('end\n\ntext\n\n</details>\n'))
  test('in code', keepsAll('end\n\n```html\n<details>\n<summary>Title</summary>\n</details>\n```\n'))
})

describe('sections are folded', options, () => {
  test(
    'as in the file',
    inBoth(`end\n\n${section('A', 'one')}\n${section('B', 'two', ' open')}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\nA\nB\ntwo\nafter')
    })
  )
  test(
    'with the triangle, without changing the file',
    inBoth(`end\n\n${closed}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('end')
      await toggle(editor, 'Title')
      assert.equal(await shown(editor), 'end\nTitle\ntext bold\nafter')
      await toggle(editor, 'Title')
      assert.equal(await shown(editor), 'end\nTitle\nafter')
      assert.equal(await editor.markdown(), `end\n\n${closed}\nafter\n`)
      assert.ok(!(await editor.commands()).includes('edit'))
    })
  )
  test(
    'without empty lines',
    inBoth('end\n\n<details><summary>Title</summary>text</details>\n\nafter\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\nTitle\nafter')
      await toggle(editor, 'Title')
      assert.equal(await shown(editor), 'end\nTitle\ntext\nafter')
    })
  )
  test(
    'one in another',
    inBoth(`end\n\n${section('A', section('B', 'text').trimEnd())}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\nA\nafter')
      await toggle(editor, 'A')
      assert.equal(await shown(editor), 'end\nA\nB\nafter')
      await toggle(editor, 'B')
      assert.equal(await shown(editor), 'end\nA\nB\ntext\nafter')
      await toggle(editor, 'A')
      assert.equal(await shown(editor), 'end\nA\nafter')
    })
  )
  test(
    'html content is rendered, and edited as html',
    inBoth('end\n\n<details open>\n<summary>Title</summary>\n<ul><li>item</li></ul>\n</details>\n\nafter\n', async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\nTitle\nitem\nafter')
      await editor.page.locator('details li:visible').click()
      assert.match(await shown(editor), /Title.*\n<ul><li>item<\/li><\/ul>/)
      await editor.placeCaretAfter('<li>item')
      await editor.type('X')
      assert.match(await editor.lastEdit(), /<ul><li>itemX<\/li><\/ul>/)
    })
  )
  test(
    'typing in the title keeps them as they are',
    inBoth(`${closed}\nend\n`, async (editor) => {
      await editor.placeCaretAfter('Title')
      await editor.type('X')
      assert.equal(await editor.lastEdit(), closed.replace('Title', 'TitleX') + '\nend\n')
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'TitleX\nend')
      await toggle(editor, 'TitleX')
      await editor.placeCaretAfter('TitleX')
      await editor.type('Y')
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'TitleXY\ntext bold\nend')
    })
  )
  test(
    'the caret goes over a folded content',
    inBoth(`before\n\n${closed}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('before')
      await shown(editor)
      await press(editor, 'ArrowDown', 'ArrowDown')
      assert.equal(await shown(editor), 'before\nTitle\nafter')
      await editor.type('X')
      assert.equal((await editor.lastEdit()).replace('X', ''), `before\n\n${closed}\nafter\n`)
      assert.match(await editor.lastEdit(), /\n[after]*X[after]*\n$/)
      await press(editor, 'ArrowUp')
      assert.match(await shown(editor), /<summary>Title<\/summary>\n\w*X/)
    })
  )
  test(
    'a caret placed in it opens it',
    inBoth(`before\n\n${closed}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('text')
      assert.equal(await shown(editor), 'before\nTitle\ntext bold\nafter')
    })
  )
  test(
    'the outline opens it',
    inBoth(`before\n\n${section('Title', '## Part')}`, async (editor) => {
      await editor.placeCaretAfter('before')
      await editor.page.evaluate(() => {
        const heading = [...document.querySelectorAll('.vditor-reset h2')].find((e) => e.closest('.vditor-reset').offsetParent)
        const item = document.createElement('span')
        item.dataset.targetId = heading.id
        document.body.append(item)
        item.click()
        item.remove()
      })
      assert.match(await shown(editor), /Title\n.*Part/)
    })
  )
  test(
    'line numbers stay right',
    inEditor(`before\n\n${closed}\nafter\n`, async (editor) => {
      const host = startExtension({ activeFile: '/project/note.md' })
      const { html } = (await host.open.shortcut('/project/note.md')).webview
      const [, script] = html.match(/<script>([^]*?ln-gutter[^]*?)<\/script>/)
      await editor.page.addScriptTag({ content: script })
      const numbers = async () => {
        await editor.page.waitForTimeout(700) // They are updated twice per second
        return editor.page.$$eval('#ln-gutter .ln', (lines) => lines.map((line) => line.textContent))
      }
      await editor.placeCaretAfter('before')
      assert.deepEqual(await numbers(), ['1', '3', '10'])
      await toggle(editor, 'Title')
      assert.deepEqual(await numbers(), ['1', '3', '6', '10'])
    })
  )
  test(
    'a link to one of its titles opens it',
    inBoth(`before\n\n${section('Title', '## Part')}`, async (editor) => {
      await editor.placeCaretAfter('before')
      await editor.page.evaluate(() => {
        const link = document.createElement('a')
        link.href = '#part'
        document.body.append(link)
        link.click()
        link.remove()
      })
      assert.match(await shown(editor), /Title\n.*Part/)
    })
  )
  test(
    'a search in it opens it',
    inBoth(`before\n\n${closed}\nafter\n`, async (editor) => {
      await press(editor, 'Control+f')
      await editor.type('text')
      await editor.page.waitForTimeout(100)
      assert.equal(await shown(editor), 'before\nTitle\ntext bold\nafter')
    })
  )
})

describe('sections are edited', options, () => {
  test(
    'the tags are shown when the caret is in the title',
    inBoth(`end\n\n${opened}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('Tit')
      assert.equal(
        await shown(editor),
        'end\n<details open> <summary>Title</summary>\ntext bold\n</details>\nafter'
      )
      await editor.placeCaretAfter('text')
      assert.equal(await shown(editor), 'end\nTitle\ntext bold\nafter')
    })
  )
  test(
    'a title shows its own tags',
    inBoth(`end\n\n${section('a <b>text</b> <progress value="1" max="2"></progress>', 'b')}`, async (editor) => {
      await editor.placeCaretAfter('end')
      assert.equal(await shown(editor), 'end\na text')
      assert.match(await styleOf(editor, 'text', 'fontWeight'), /700/)
      assert.equal(await editor.page.locator('progress:visible').count(), 1)
    })
  )
  const typed = (name, markdown, text, keys, expected) =>
    test(name, inBoth(markdown, async (editor) => {
      await editor.placeCaretAfter(text)
      await shown(editor)
      await press(editor, ...keys)
      await editor.type('Z')
      assert.equal(await editor.lastEdit(), expected)
    }))
  typed('Enter in the title starts a paragraph', opened, 'Title', ['Enter'],
    '<details open>\n<summary>Title</summary>\n\nZ\n\ntext **bold**\n\n</details>\n')
  typed('Enter in the title of a folded section opens it', closed, 'Title', ['Enter'],
    '<details>\n<summary>Title</summary>\n\nZ\n\ntext **bold**\n\n</details>\n')
  typed('Enter in the title of an empty section', '<details><summary>Title</summary></details>\n', 'Title', ['Enter'],
    '<details><summary>Title</summary>\n\nZ\n\n</details>\n')
  typed('Enter after the end leaves the section', 'a\n\n' + opened, '</details>', ['Enter'],
    `a\n\n${opened}\nZ\n`)
  typed('text typed after the end leaves the section', 'a\n\n' + opened, '</details>', [],
    `a\n\n${opened}\nZ\n`)
  typed('Backspace at the start of the content goes to the title', section('Title', 'text', ' open'), 'Title',
    ['Enter', 'Backspace'], '<details open>\n<summary>TitleZ</summary>\n\ntext\n\n</details>\n')
  typed('Backspace after a folded section goes to its title', `${closed}\nafter\n`, 'af',
    ['ArrowLeft', 'ArrowLeft', 'Backspace'], `${closed.replace('Title', 'TitleZ')}\nafter\n`)
  typed('Backspace after the end removes the section', `a\n\n${opened}\nafter\n`, '</details>', ['Backspace'],
    'a\n\nTitle\n\ntext **bold**Z\n\nafter\n')
  typed('Backspace after the start removes the section', `a\n\n${opened}\nafter\n`, '<summary>', ['Backspace'],
    'a\n\nZTitle\n\ntext **bold**\n\nafter\n')
  typed('Delete before the end removes the section', `a\n\n${section('Title', 'text', ' open')}\nafter\n`, 'text', ['Delete', 'Delete'],
    'a\n\nTitle\n\ntextZ\n\nafter\n')
  typed('removing a section without empty lines', 'a\n\n<details open><summary>Title</summary>text</details>\n', '<summary>', ['Backspace'],
    'a\n\nZTitle\n\ntext\n')
  typed('removing the inner section only', section('A', section('B', 'text', ' open').trimEnd(), ' open'), 'B', ['ArrowLeft', 'Backspace'],
    section('A', 'ZB\n\ntext', ' open'))
  typed('Delete at the end of the title does not remove it', section('Title', 'text', ' open'), 'Title', ['Delete'],
    '<details open>\n<summary>Title</summary>\n\nZtext\n\n</details>\n')
  test(
    'typing a section',
    inBoth('a\n', async (editor) => {
      await editor.placeCaretAfter('a')
      await press(editor, 'Enter')
      await editor.type('<details><summary>Title</summary>text</details>')
      const markdown = 'a\n\n<details><summary>Title</summary>text</details>\n'
      assert.equal(await editor.lastEdit(), markdown)
      await editor.type('after')
      assert.equal(await editor.lastEdit(), markdown + '\nafter\n')
      assert.equal(await shown(editor), 'a\nTitle\ntext\nafter')
    })
  )
  test(
    'cutting a whole section',
    inBoth(`before\n\n${closed}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('bef')
      await press(editor, 'Control+a', 'Control+x')
      assert.equal((await editor.lastEdit()).trim(), '')
    })
  )
  test(
    'deleting from the title to the content keeps the rest',
    inBoth(section('Title', 'text\n\nmore', ' open') + '\nafter\n', async (editor) => {
      await editor.page.evaluate(() => {
        const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find((e) => e.offsetParent)
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        const find = (text) => {
          while (walker.nextNode()) if (walker.currentNode.data === text) return walker.currentNode
        }
        getSelection().setBaseAndExtent(find('Title'), 3, find('text'), 2)
      })
      await press(editor, 'Backspace')
      assert.equal(await editor.lastEdit(), 'Titxt\n\nmore\n\nafter\n')
    })
  )
  test(
    'undo gives the section back',
    inBoth(`a\n\n${opened}\nafter\n`, async (editor) => {
      await editor.placeCaretAfter('<summary>')
      await shown(editor)
      await press(editor, 'Backspace')
      assert.equal(await editor.lastEdit(), 'a\n\nTitle\n\ntext **bold**\n\nafter\n')
      await editor.page.waitForTimeout(1000) // Vditor waits before it records a change
      await press(editor, 'Control+z')
      assert.equal(await editor.markdown(), `a\n\n${opened}\nafter\n`)
      await editor.placeCaretAfter('after')
      assert.equal(await shown(editor), 'a\nTitle\ntext bold\nafter')
    })
  )
  test(
    'folding is not a change to undo',
    inBoth(`end\n\n${closed}`, async (editor) => {
      await editor.placeCaretAfter('end')
      await editor.type('X')
      await editor.page.waitForTimeout(1000)
      await toggle(editor, 'Title')
      await press(editor, 'Control+z')
      assert.equal(await editor.markdown(), `end\n\n${closed}`)
    })
  )
})
