// Editor features that depend on Vditor, jQuery and user-event, checked in a real browser.
const assert = require('node:assert/strict')
const { describe, test, before, after } = require('node:test')
const { launchBrowser, buildWebview, openEditor } = require('./helpers/webview')

let browser
let files
before(async () => {
  ;[browser, files] = await Promise.all([launchBrowser(), buildWebview()])
})
after(() => browser?.close())

const options = { concurrency: true, timeout: 60000 }

/** Opens `markdown` in its own page and runs `check` on it. */
const inEditor = (markdown, check) => async (t) => {
  if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
  const editor = await openEditor(browser, files, markdown)
  try {
    await check(editor)
  } finally {
    await editor.close()
  }
}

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
