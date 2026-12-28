// Keeps why a test of the editor failed, with the state of its pages. A failure that is rare may not come
// back, and the test explorer of VS Code does not show the error of a test whose name is made in a loop.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const file = path.join(os.tmpdir(), 'markdown-editor-tests-failures.log')
/** The file starts again above this size, in bytes. */
const longest = 2e6
/** How long a page has to tell its state, in ms: it may be blocked. */
const answerTime = 3000

/** What happened in each page since it was opened */
const histories = new WeakMap()

/** To call before the page loads anything. */
function watchPage(page) {
  const start = Date.now()
  const history = { problems: [], pending: new Set(), note: (text) => history.problems.push(`${Date.now() - start} ms: ${text.slice(0, 1000)}`) }
  histories.set(page, history)
  const { note } = history
  page.on('request', (request) => history.pending.add(request))
  page.on('requestfinished', (request) => history.pending.delete(request))
  page.on('requestfailed', (request) => {
    history.pending.delete(request)
    note(`${request.failure()?.errorText} ${request.url().slice(0, 200)}`)
  })
  page.on('pageerror', (error) => note(error.stack || String(error)))
  page.on('crash', () => note('the page crashed'))
}

/** Adds `text` to what is written if the test of this page fails. */
const noteProblem = (page, text) => histories.get(page)?.note(text)

/** Runs in the page. */
const readState = () => {
  const { currentMode, [currentMode]: view } = window.vditor?.vditor ?? {}
  return {
    document: document.readyState,
    body: document.body?.cloneNode().outerHTML,
    mode: currentMode,
    scrollTop: view?.element.scrollTop,
    start: view && (view.element.value ?? view.element.innerText).slice(0, 300),
    'last messages': window.sent?.slice(-10).map((message) => JSON.stringify(message).slice(0, 300)),
  }
}

async function describePage(page) {
  const { problems = [], pending = [] } = histories.get(page) ?? {}
  let timer
  const state = page.isClosed() ? 'closed' : await Promise.race([
    page.evaluate(readState).catch(String),
    new Promise((resolve) => (timer = setTimeout(resolve, answerTime, 'the page does not answer'))),
  ])
  clearTimeout(timer)
  return { state, problems: problems.slice(-20), 'requests without an answer': [...pending].map((request) => request.url().slice(0, 200)) }
}

/** Runs the test `t`. If it fails, writes why in the file, with the state of the `pages` that it opened. */
async function keepFailure(t, pages, run) {
  const start = Date.now()
  try {
    return await run()
  } catch (error) {
    try {
      const states = await Promise.all(pages.map(describePage))
      const isLong = fs.statSync(file, { throwIfNoEntry: false })?.size > longest
      const text = [
        `===== ${new Date().toLocaleString()}, after ${Date.now() - start} ms`,
        `${path.basename(t.filePath ?? process.argv[1] ?? '')} > ${t.fullName ?? t.name}`,
        error?.stack || String(error),
        ...states.map((state, i) => `page ${i + 1}: ${JSON.stringify(state, null, 2)}`),
      ].join('\n') + '\n\n'
      fs.writeFileSync(file, text, { flag: isLong ? 'w' : 'a' })
      t.diagnostic(`The state of the page is in ${file}`)
    } catch (problem) {
      // The error of the test is the one that matters
      t.diagnostic(`The failure could not be written: ${problem}`)
    }
    throw error
  }
}

module.exports = { keepFailure, noteProblem, watchPage }
