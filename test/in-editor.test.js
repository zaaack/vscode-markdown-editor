// A page that does not compile must not block the tests: the browser left open would keep its
// slot, see helpers/browser-slots.js, and the tests of the whole computer would wait for it.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { test } = require('node:test')
const { inEditor } = require('./helpers/in-editor')

/**
 * A test file whose page does not compile. It is not a file of its own: the test explorer of
 * VS Code would run it as the others, and show its failure. The browser is a fake one, which keeps
 * the process running until it is closed, as a real one does.
 */
const failedBuild = `
  const { test } = require('node:test')
  require('./browser-slots').takeBrowserSlot = () => {}
  const webview = require('./webview')

  webview.launchBrowser = async () => {
    const running = setInterval(() => {}, 1000)
    return {
      close: async () => {
        clearInterval(running)
        console.log('browser closed')
      },
    }
  }
  webview.buildWebview = async () => {
    throw new Error('the page does not compile')
  }

  const { inEditor } = require('./in-editor')
  test('opens the editor', inEditor('text', async () => {}))
`

test('the tests stop with the error when the page does not compile', () => {
  // Set by the runner of this file: the other one would write its results in another format
  const { NODE_TEST_CONTEXT, ...env } = process.env
  const { status, stdout } = spawnSync(process.execPath, ['-e', failedBuild], {
    // For its require()
    cwd: path.join(__dirname, 'helpers'),
    env,
    encoding: 'utf8',
    timeout: 20000,
  })
  assert.equal(status, 1, `should end by itself with a failure:\n${stdout}`)
  assert.match(stdout, /the page does not compile/)
  assert.match(stdout, /browser closed/)
})

test('the last edit is not an unfinished one, even if the text was already the same before', inEditor('text', async ({ lastEdit, page }) => {
  const text = await page.evaluate(() => {
    const text = window.vditor.getValue()
    const send = (content) => window.sent.push({ command: 'edit', content })
    send(text)
    send('unfinished')
    setTimeout(send, 300, text)
    return text
  })
  assert.equal(await lastEdit(), text)
}))
