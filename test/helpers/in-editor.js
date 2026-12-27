// Runs each test in its own editor. The browser is shared by the tests of a file.
const assert = require('node:assert/strict')
const { availableParallelism } = require('node:os')
const { before, after } = require('node:test')
const { launchBrowser, buildWebview, openEditor } = require('./webview')

let browser
let files
before(async () => {
  const [launched, built] = await Promise.allSettled([launchBrowser(), buildWebview()])
  // Set first, for the browser to be closed even when the page does not compile
  browser = launched.value
  files = built.value
  for (const { reason } of [launched, built]) if (reason) throw reason
})
after(() => browser?.close())

/**
 * Each test has its own page: too many at once would use all the memory. With few processor cores,
 * they would also slow each other down until they fail. The timeout is also the one of a whole
 * `describe`, which then takes longer.
 */
const cores = availableParallelism()
const options = cores < 4 ? { concurrency: cores * 2, timeout: 600000 } : { concurrency: 12, timeout: 60000 }

/** Opens `markdown` in its own page and runs `check` on it. */
const inEditor = (markdown, check, init) => async (t) => {
  if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
  const editor = await openEditor(browser, files, markdown, init)
  try {
    await check(editor)
  } finally {
    await editor.close()
  }
}

const modes = ['wysiwyg', 'ir', 'sv', 'wysiwyg', 'ir']

/** Checks that `markdown` stays as is when typing after "end" and changing mode. */
const keepsAll = (markdown) =>
  inEditor(markdown, async (editor) => {
    assert.equal(await editor.markdown(), markdown)
    let end = 'end'
    for (const mode of ['ir', ...modes]) {
      await editor.switchTo(mode)
      assert.equal(await editor.markdown(), markdown.replace('end', end), mode)
      if (mode === 'sv') continue
      await editor.placeCaretAfter(end)
      await editor.type('Z')
      end += 'Z'
      assert.equal(await editor.lastEdit(), markdown.replace('end', end), mode)
    }
  })

/** Runs `check` in a new editor for each mode. */
const inBoth = (markdown, check) => async (t) => {
  for (const mode of ['wysiwyg', 'ir']) {
    await t.test(mode, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await check(editor, mode)
    }))
  }
}

module.exports = { inBoth, inEditor, keepsAll, modes, options }
