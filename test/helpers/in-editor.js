// Runs each test in its own editor. The browser is shared by the tests of a file.
const assert = require('node:assert/strict')
const { availableParallelism } = require('node:os')
const { after } = require('node:test')
const browserSlots = require('./browser-slots')
const { keepFailure } = require('./failures')
const { launchBrowser, buildWebview, openEditor, testTime } = require('./webview')

let browser
let started
const start = async () => {
  // Outside the time limit of the tests, as it may wait for the tests of other files
  browserSlots.takeBrowserSlot()
  const [launched, built] = await Promise.allSettled([launchBrowser(), buildWebview()])
  // Set first, for the browser to be closed even when the page does not compile
  browser = launched.value
  for (const { reason } of [launched, built]) if (reason) throw reason
}
/**
 * Starts the browser if it is not, and tells whether there is one. Only a test calls it: when no test
 * of a file has the name that is asked, Node does not run `after`, and the browser would never be closed.
 */
const hasBrowser = async () => {
  await (started ??= start())
  return !!browser
}
after(() => browser?.close())

/** Once `hasBrowser` was called: opens an editor, see `openEditor`. */
const openPage = (markdown, init) => openEditor(browser, markdown, init)
/** For the pages that can be linked to each other. The test closes it. */
const newContext = () => browser.newContext()
const noBrowser = 'no Chrome, Edge or Playwright browser installed'

/**
 * Each test has its own page: too many at once would use all the memory. With few processor cores,
 * they would also slow each other down. There is no timeout here: it would be the one of a whole
 * `describe`, and cancel all its tests when it is slow. Each test has its own, see `withLimit`.
 */
const cores = availableParallelism()
const options = { concurrency: cores <= 4 ? cores * 2 : 12 }

/** Runs a test, which fails when it takes more than `testTime`. */
const withLimit = async (run) => {
  let timer
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The test did not end in ${testTime / 1000} s`)), testTime)
  })
  try {
    return await Promise.race([run(), tooLong])
  } finally {
    clearTimeout(timer)
  }
}

/** Runs a test that gives `onPage` to `openPage`: closes the pages at the end, and keeps their state if it fails. */
const withPages = async (t, run) => {
  const pages = []
  try {
    await keepFailure(t, pages, () => run((page) => pages.push(page)))
  } finally {
    await Promise.all(pages.map((page) => page.context().close()))
  }
}

const modes = ['wysiwyg', 'ir', 'sv', 'wysiwyg', 'ir']

/** The functions that run a test in its own editor, opened with `common`. */
const makeHelpers = (common) => {
  /** Opens `markdown` in its own page and runs `check` on it. */
  const inEditor = (markdown, check, init) => async (t) => {
    if (!(await hasBrowser())) return t.skip(noBrowser)
    await withPages(t, (onPage) => withLimit(async () => check(await openPage(markdown, { ...common, ...init, onPage }))))
  }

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

  return { inBoth, inEditor, keepsAll }
}

module.exports = {
  ...makeHelpers({}),
  /** The same with a simulated clock: `pass` is immediate, whatever the load of the computer. */
  withClock: makeHelpers({ clock: true }),
  hasBrowser,
  modes,
  newContext,
  noBrowser,
  openPage,
  options,
  withLimit,
  withPages,
}
