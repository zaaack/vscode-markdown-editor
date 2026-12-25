// The alerts of GitHub (`> [!NOTE]`) have a title, and the file keeps them as they are.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inBoth, inEditor, keepsAll, options } = require('./helpers/in-editor')

const lines = (...all) => all.join('\n')

/** For each quote: its title and whether its first line is shown as in the file. */
const alertsOf = ({ page }, selector) => page.evaluate((selector) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const view = selector ? document.querySelector(selector) : element
  return [...view.querySelectorAll('blockquote')].map((quote) => {
    const paragraph = quote.querySelector('p')
    const { content } = getComputedStyle(paragraph, '::before')
    const text = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT).nextNode()
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(3, text.length))
    const isShown = range.getBoundingClientRect().width > 0
    return `${content === 'none' ? 'no title' : content.replace(/[^a-z]/gi, '')}, ${isShown ? 'shown' : 'hidden'}`
  })
}, selector)
const heightOf = ({ page }) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return element.querySelector('blockquote').getBoundingClientRect().height
})

const all = lines(
  '> [!NOTE]', '> one', '', '> [!tip]', '>', '> two', '', '> [!Important]', '>', '> - three', '',
  '- item', '', '  > [!WARNING]', '  > four', '', '> [!CAUTION]', '> **five**', '> six', '', 'end', ''
)
const titles = ['Note', 'Tip', 'Important', 'Warning', 'Caution']

describe('alerts', options, () => {
  test('have a title in place of their first line', inBoth(all, async (editor) => {
    assert.deepEqual(await alertsOf(editor), titles.map((title) => `${title}, hidden`))
    assert.equal(await editor.markdown(), all)
  }))

  test('stay as they are in the file, also after typing and changing mode', keepsAll('> [!NOTE]\n> one end\n\n> [!TIP]\n>\n> two\n'))

  test('are not made of other quotes', inBoth(
    lines('> [!NOTE] Title', '> text', '', '> [!OTHER]', '> text', '', '> [!NOTE]', '', '> a', '> [!NOTE]', '', '> \\[!NOTE]', '> text', ''),
    async (editor) => {
      const titles = (await alertsOf(editor)).map((alert) => alert.split(',')[0])
      assert.deepEqual(titles, Array(5).fill('no title'))
    }))

  test('show their first line while the caret is in it, without moving the text', inBoth('> [!TIP]\n> one\n\nend\n', async (editor) => {
    const height = await heightOf(editor)
    // Vditor puts the caret there when the file is opened: the title stays until the user does something
    assert.deepEqual(await alertsOf(editor), ['Tip, hidden'])
    await editor.placeCaretAfter('[!T')
    await editor.page.keyboard.press('Shift')
    await editor.page.waitForTimeout(100)
    assert.deepEqual(await alertsOf(editor), ['no title, shown'])
    assert.ok(Math.abs(await heightOf(editor) - height) < 1)
    await editor.placeCaretAfter('end')
    await editor.page.waitForTimeout(100)
    assert.deepEqual(await alertsOf(editor), ['Tip, hidden'])
    assert.ok(Math.abs(await heightOf(editor) - height) < 1)
  }))

  test('a click on the title, or the left arrow, goes to the first line', inBoth('end\n\n> [!TIP]\n> one\n', async (editor) => {
    const { page } = editor
    const { x, y } = await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const { left, top } = element.querySelector('blockquote > p').getBoundingClientRect()
      return { x: left + 20, y: top + 12 }
    })
    await page.mouse.click(x, y)
    await page.waitForTimeout(150)
    assert.deepEqual(await alertsOf(editor), ['no title, shown'])
    await editor.placeCaretAfter('o')
    await page.waitForTimeout(100)
    assert.deepEqual(await alertsOf(editor), ['Tip, hidden'])
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(100)
    assert.deepEqual(await alertsOf(editor), ['no title, shown'])
  }))

  test('the title follows the type', inBoth('> [!TI]\n> one\n\nend\n', async (editor) => {
    assert.deepEqual(await alertsOf(editor), ['no title, shown'])
    await editor.placeCaretAfter('[!TI')
    await editor.type('P')
    assert.match(await editor.lastEdit(), /^> \[!TIP\]\n> one\n/)
    await editor.placeCaretAfter('end')
    await editor.page.waitForTimeout(100)
    assert.deepEqual(await alertsOf(editor), ['Tip, hidden'])
  }))

  test('showing the first line is not a change to undo', inBoth('> [!TIP]\n> one\n\nend\n', async (editor) => {
    await editor.placeCaretAfter('end')
    await editor.type('Z')
    await editor.lastEdit()
    await editor.placeCaretAfter('[!T')
    await editor.page.waitForTimeout(1200)
    await editor.page.keyboard.press('Control+z')
    await editor.page.waitForTimeout(300)
    assert.equal(await editor.markdown(), '> [!TIP]\n> one\n\nend\n')
  }))

  test('are in the preview', inEditor(all, async (editor) => {
    await editor.page.evaluate(() => document.querySelector('button[data-type="preview"]').click())
    await editor.page.waitForTimeout(1500)
    assert.deepEqual(await alertsOf(editor, '.vditor-preview'), titles.map((title) => `${title}, hidden`))
  }))

  test('the line number is beside the title', inBoth('> [!TIP]\n> one\n', async (editor) => {
    await editor.page.waitForTimeout(400)
    const [number, title] = await editor.page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const { top, height } = document.querySelector('.vmd-line-numbers-gutter:not([hidden]) > div').getBoundingClientRect()
      return [top + height / 2, element.querySelector('blockquote > p').getBoundingClientRect().top]
    })
    assert.ok(number > title && number < title + 30, `${number} / ${title}`)
  }))
})
