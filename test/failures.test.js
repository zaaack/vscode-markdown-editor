// What is kept when a test of the editor fails: see helpers/failures.js.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { after, test } = require('node:test')

// Its own folder: the file of the real failures stays as it is
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-editor-failures-'))
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = folder
const { keepFailure, watchPage } = require('./helpers/failures')
after(() => fs.rmSync(folder, { recursive: true }))

const file = path.join(folder, 'markdown-editor-tests-failures.log')
const createPage = (evaluate) => Object.assign(new EventEmitter(), { isClosed: () => false, evaluate })
const request = (url) => ({ url: () => url, failure: () => ({ errorText: 'refused' }) })
const createTest = (name) => {
  const told = []
  return { fullName: name, told, diagnostic: (text) => told.push(text) }
}

test('nothing is written when the test passes', async () => {
  assert.equal(await keepFailure(createTest('good'), [], async () => 'result'), 'result')
  assert.equal(fs.existsSync(file), false)
})

test('the name, the error and the pages are written, and the test still fails', async () => {
  const page = createPage(async () => ({ document: 'loading' }))
  watchPage(page)
  const [lost, late] = [request('http://a/lost.js'), request('http://a/late.js')]
  for (const each of [lost, late]) page.emit('request', each)
  page.emit('requestfailed', lost)
  page.emit('pageerror', new Error('broken script'))
  const t = createTest('group > in a loop')
  const error = new Error('too long')
  await assert.rejects(keepFailure(t, [page], async () => { throw error }), error)
  const text = fs.readFileSync(file, 'utf8')
  for (const part of ['group > in a loop', 'too long', '"loading"', 'refused http://a/lost.js', 'broken script']) {
    assert.ok(text.includes(part), `${part} in ${text}`)
  }
  assert.match(text, /without an answer": \[\s*"http:\/\/a\/late\.js"\s*\]/)
  assert.ok(t.told[0].includes(file))
})

test('a page that is blocked does not hide the error', async () => {
  const error = new Error('blocked')
  await assert.rejects(keepFailure(createTest('blocked page'), [createPage(() => new Promise(() => {}))], async () => { throw error }), error)
  assert.match(fs.readFileSync(file, 'utf8'), /blocked page[^]*the page does not answer/)
})
