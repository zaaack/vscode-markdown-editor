// The server that gives the editor to the browser: see helpers/webview.js.
const assert = require('node:assert/strict')
const http = require('node:http')
const { describe, test } = require('node:test')

/** The requests that the server drops without an answer, and how many it dropped */
let isLost = () => false
let lost = 0
const { createServer } = http
http.createServer = (answer) => createServer((request, response) => {
  if (!isLost(request.url)) return answer(request, response)
  lost++
  request.socket.destroy()
})
const { inEditor, options } = require('./helpers/in-editor')

/** Runs in the page: the status of each address, or `lost`. */
const statuses = (addresses) =>
  Promise.all(addresses.map((address) => fetch(address).then(({ status }) => status, () => 'lost')))

const lute = '/vditor@4.0.1/dist/js/lute/lute.min.js'

// One after the other: they share the server
describe('server of the pages', { ...options, concurrency: 1 }, () => {
  test('gives the files of the editor, and nothing else', inEditor('a\n', async ({ page }) => {
    const missing = ['/dist/../../package.json', '/x/dist/%2e%2e/package.json', '/x/dist/..%2f..%2fpackage.json', '/x/dist/js', '/%zz', '/none.js']
    assert.deepEqual(await page.evaluate(statuses, [lute, ...missing]), [200, ...missing.map(() => 404)])
    // The rest of the network, and the other programs of this computer
    assert.deepEqual(await page.evaluate(statuses, ['https://example.com/x.png', 'http://127.0.0.1/']), ['lost', 'lost'])
  }))

  for (const [what, isDropped, fewest] of [
    ['the page', (url) => url === '/', 1],
    ['all the files of the page', (url) => url !== '/', 10],
  ]) {
    test(`the editor works even if the browser loses ${what}`, async (t) => {
      isLost = isDropped
      lost = 0
      try {
        await inEditor('# Title\n\n$$\nx^2\n$$\n\n```mermaid\ngraph TD\nA-->B\n```\n\nend\n', async ({ page }) => {
          await page.waitForFunction(() => document.querySelector('.language-mermaid svg') && document.querySelector('.katex'))
          assert.ok(lost >= fewest, `${lost} requests lost`)
          // Only the files of the server are given
          assert.deepEqual(await page.evaluate(statuses, ['https://example.com/x.png']), ['lost'])
        })(t)
      } finally {
        isLost = () => false
      }
    })
  }
})
