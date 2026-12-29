// What is on the screen stays there while one types, even when what is above changes.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { options, withClock: { inEditor } } = require('./helpers/in-editor')

const text = Array.from({ length: 80 }, (_, i) => `text${i} here\n`).join('\n')

/** Where the block of `word` is on the screen. */
const topOf = ({ page }, word) => page.evaluate((word) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return [...element.querySelectorAll('p')].find((p) => p.textContent.includes(word)).getBoundingClientRect().top
}, word)
/** Changes the height of a block that is above the screen, as a diagram does once it is drawn. */
const resize = ({ page }, height) => page.evaluate((height) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  element.children[5].style.height = height
}, height)
const scrollTo = ({ page }, word, block) => page.evaluate(([word, block]) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  ;[...element.querySelectorAll('p')].find((p) => p.textContent.includes(word)).scrollIntoView({ block })
}, [word, block])

describe('view while one types', options, () => {
  for (const mode of ['ir', 'wysiwyg']) {
    // In the middle of the screen, then in its first block
    for (const block of ['center', 'start']) {
      test(`${mode}: what is above changes, caret at the ${block}`, inEditor(text, async (editor) => {
        await editor.switchTo(mode)
        await editor.placeCaretAfter('text50')
        await scrollTo(editor, 'text50', block)
        await editor.pass(100)
        await editor.type('a')
        const before = await topOf(editor, 'text50a')
        for (const height of ['900px', '40px', '600px']) {
          await resize(editor, height)
          await editor.pass(80)
          const now = await topOf(editor, 'text50a')
          assert.ok(Math.abs(now - before) < 2, `${height}: ${before} / ${now}`)
        }
        await editor.type('b')
        await resize(editor, '100px')
        await editor.pass(80)
        const typed = await topOf(editor, 'text50ab')
        assert.ok(Math.abs(typed - before) < 2, `typed again: ${before} / ${typed}`)
        // Then the browser does it
        await editor.pass(2300)
        await resize(editor, '700px')
        await editor.pass(80)
        const later = await topOf(editor, 'text50ab')
        assert.ok(Math.abs(later - before) < 2, `later: ${before} / ${later}`)
      }))
    }

    test(`${mode}: a block that starts above the screen changes`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('text50')
      await scrollTo(editor, 'text50', 'center')
      // Its end is on the screen
      const at = await editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const { top } = element.getBoundingClientRect()
        const at = [...element.children].findIndex((block) => block.getBoundingClientRect().top >= top + 20) - 1
        element.scrollTop += element.children[at].getBoundingClientRect().top - top + 10
        return at
      })
      await editor.pass(100)
      await editor.type('a')
      const before = await topOf(editor, 'text50a')
      await editor.page.evaluate((at) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.children[at].style.height = '500px'
      }, at)
      await resize(editor, '300px')
      await editor.pass(80)
      const now = await topOf(editor, 'text50a')
      assert.ok(Math.abs(now - before) < 2, `${before} / ${now}`)
    }))

    test(`${mode}: Enter and Backspace do not move what is above`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('text50')
      await scrollTo(editor, 'text50', 'center')
      await editor.pass(100)
      const before = await topOf(editor, 'text48')
      for (const key of ['Enter', 'Enter', 'Backspace', 'Backspace', 'Backspace']) {
        await editor.page.keyboard.press(key)
        await editor.pass(100)
        const now = await topOf(editor, 'text48')
        assert.ok(Math.abs(now - before) < 2, `${key}: ${before} / ${now}`)
      }
    }))

    test(`${mode}: the user can still scroll`, inEditor(text, async (editor) => {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('text50')
      await scrollTo(editor, 'text50', 'center')
      await editor.pass(100)
      await editor.type('a')
      const before = await topOf(editor, 'text50a')
      const scrollTop = () => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return element.scrollTop
      }
      const from = await editor.page.evaluate(scrollTop)
      await editor.page.mouse.move(300, 200)
      await editor.page.mouse.wheel(0, 100)
      // The browser scrolls in real time
      await editor.page.waitForFunction(`(${scrollTop})() >= ${from + 98}`)
      await editor.pass(400)
      const now = await topOf(editor, 'text50a')
      assert.ok(Math.abs(before - now - 100) < 3, `${before} / ${now}`)
    }))
  }
})
