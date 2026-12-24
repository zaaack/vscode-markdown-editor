// Bold text stands out in the dark theme, and keeps its color.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const markdown =
  'normal **bold** [**link**](https://example.com) <span style="color: rgb(255, 0, 0)">**red**</span> ' +
  '**<span style="color: rgb(0, 128, 0)">green</span>** <b>tag</b>\n'

/** Thickness and color of the lines around the letters, and color of the letters. */
const lettersOf = (editor, root) =>
  editor.page.evaluate((root) => {
    const element = [...document.querySelectorAll(root)].find((element) => element.offsetParent)
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const found = {}
    while (walker.nextNode()) {
      const text = walker.currentNode.data.replace(/\u200b/g, '').trim()
      const style = getComputedStyle(walker.currentNode.parentElement)
      found[text] = {
        width: style.webkitTextStrokeWidth,
        stroke: style.webkitTextStrokeColor,
        color: style.color,
      }
    }
    return found
  }, root)

const bold = ['bold', 'link', 'red', 'green', 'tag']

const checkDark = (letters) => {
  assert.equal(letters.normal.width, '0px')
  for (const text of bold) {
    assert.equal(letters[text].width, '0.6px', text)
    assert.equal(letters[text].stroke, letters[text].color, text)
  }
  assert.equal(letters.red.color, 'rgb(255, 0, 0)')
  assert.equal(letters.green.color, 'rgb(0, 128, 0)')
  assert.notEqual(letters.link.color, letters.normal.color)
}

const views = [
  ['wysiwyg', '.vditor-wysiwyg .vditor-reset'],
  ['ir', '.vditor-ir .vditor-reset'],
  ['sv', '.vditor-preview .vditor-reset'],
]

const inAllViews = (theme, check) =>
  inEditor(markdown, async (editor) => {
    for (const [mode, root] of views) {
      await editor.switchTo(mode)
      await editor.page.waitForFunction(
        (root) => [...document.querySelectorAll(root)].some((element) => element.offsetParent && element.textContent.includes('green')),
        root
      )
      check(await lettersOf(editor, root))
    }
  }, { theme, options: { preview: { mode: 'both' } } })

describe('bold text', options, () => {
  test('is thicker in the dark theme, in its own color', inAllViews('dark', checkDark))
  test('does not change in the light theme', inAllViews('light', (letters) => {
    for (const text of bold) assert.equal(letters[text].width, '0px', text)
  }))
})
