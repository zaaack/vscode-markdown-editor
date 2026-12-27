// Runs each test in its own editor. The browser is shared by the tests of a file.
const assert = require('node:assert/strict')
const { availableParallelism } = require('node:os')
const { before, after } = require('node:test')
const { launchBrowser, buildWebview, openEditor, testTime } = require('./webview')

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

const modes = ['wysiwyg', 'ir', 'sv', 'wysiwyg', 'ir']

/** The functions that run a test in its own editor, opened with `common`. */
const makeHelpers = (common) => {
  /** Opens `markdown` in its own page and runs `check` on it. */
  const inEditor = (markdown, check, init) => async (t) => {
    if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
    let editor
    try {
      await withLimit(async () => {
        editor = await openEditor(browser, files, markdown, { ...common, ...init })
        await check(editor)
      })
    } finally {
      await editor?.close()
    }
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
  modes,
  options,
  withLimit,
}
