// A page that does not compile must not block the tests: the browser left open would keep its
// slot, see helpers/browser-slots.js, and the tests of the whole computer would wait for it.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { test } = require('node:test')

test('the tests stop with the error when the page does not compile', () => {
  // Set by the runner of this file: the other one would write its results in another format
  const { NODE_TEST_CONTEXT, ...env } = process.env
  const file = path.join(__dirname, 'helpers', 'failed-build.js')
  const { status, stdout } = spawnSync(process.execPath, [file], {
    env,
    encoding: 'utf8',
    timeout: 20000,
  })
  assert.equal(status, 1, `should end by itself with a failure:\n${stdout}`)
  assert.match(stdout, /the page does not compile/)
  assert.match(stdout, /browser closed/)
})
