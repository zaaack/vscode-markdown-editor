// Vditor's own texts are in the language of the editor, not in Chinese.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const chinese = /\p{Script=Han}/u
const allActions = ['desktop', 'tablet', 'mobile', 'mp-wechat', 'zhihu']

const actions = (page) =>
  page.locator('.vditor-preview__action button').evaluateAll((all) => all.map((b) => b.dataset.type))

/** Clicks an item of the "more" menu, and returns the html of the window it opens. */
const openWindow = async (page, item) => {
  await page.locator(`button[data-type="${item}"]`).dispatchEvent('click')
  return page.locator('.vditor-tip--show').innerHTML()
}

describe('no Chinese text in English', options, () => {
  const check = (mode) =>
    inEditor('end\n', async ({ page, switchTo }) => {
      await switchTo(mode)
      await page.locator('button[data-type="preview"]').dispatchEvent('click')
      assert.deepEqual(await actions(page), ['desktop', 'tablet', 'mobile'])
      assert.doesNotMatch(await page.locator('#app').innerHTML(), chinese)
      const about = await openWindow(page, 'about-editor')
      assert.match(about, /Vditor v\d+\.\d+\.\d+ \/ Lute v\d/)
      assert.doesNotMatch(about, chinese)
      const help = await openWindow(page, 'markdown-help')
      assert.match(help, /Markdown guide/)
      assert.doesNotMatch(help, chinese)
    })
  test('ir', check('ir'))
  test('wysiwyg', check('wysiwyg'))
  test('sv', check('sv'))
})

test(
  'the buttons saved by an earlier version do not come back',
  options,
  inEditor('end\n', async ({ page }) => {
    assert.deepEqual(await actions(page), ['desktop', 'tablet', 'mobile'])
  }, { options: { preview: { actions: allActions } } })
)

test(
  'a link of the help opens in the browser',
  options,
  inEditor('end\n', async ({ page }) => {
    await openWindow(page, 'markdown-help')
    await page.getByText('Cheat sheet').click()
    const links = await page.evaluate(() => window.sent.filter((m) => m.command === 'open-link'))
    assert.deepEqual(links.map((m) => m.href), ['https://www.markdownguide.org/cheat-sheet/'])
  })
)

test(
  'in Chinese, everything of Vditor stays',
  options,
  inEditor('end\n', async ({ page }) => {
    assert.deepEqual(await actions(page), allActions)
    assert.match(await openWindow(page, 'info'), chinese)
    assert.match(await openWindow(page, 'help'), chinese)
  }, { locale: 'zh-CN', options: { preview: { actions: ['desktop', 'tablet', 'mobile'] } } })
)
