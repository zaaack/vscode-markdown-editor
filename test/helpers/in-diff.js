// Opens the two sides of a diff in real pages, with the extension between them. The browser is shared
// by the tests of a file.
const assert = require('node:assert/strict')
const { file, gitFile, startExtension } = require('./extension-host')
const { hasBrowser, newContext, noBrowser, openPage, withLimit, withPages } = require('./in-editor')
const { testTime } = require('./webview')

const note = '/project/note.md'
const lines = (...all) => all.join('\n')
const modeOf = ({ page }) => page.evaluate(() => window.vditor.vditor.currentMode)

/**
 * Opens the two sides in real pages, with the extension between them. With `isLinked`, they can
 * also talk to each other directly, as in VS Code.
 */
const inDiff = (original, modified, check, modifiedOptions = {}, textEditors = [], isLinked = false, beforeLoad = undefined) => async (t) => {
  if (!(await hasBrowser())) return t.skip(noBrowser)
  const host = startExtension({ textEditors })
  const context = isLinked ? await newContext() : undefined
  const sides = []
  const openSides = async (onPage) => {
    for (const [uri, text] of [[gitFile(note, 'HEAD'), original], [file(note), modified]]) {
      const readOnly = uri.scheme === 'git'
      const panel = await host.openSide(uri, text)
      const editor = await openPage(text, { context, readOnly, options: readOnly ? {} : modifiedOptions, beforeLoad, onPage })
      await editor.page.setViewportSize({ width: 700, height: 400 })
      sides.push({ panel, editor, page: editor.page, received: 0, sent: 0 })
    }
  }
  /** Carries the messages until there are none for a while. Returns how many there were. */
  const settle = async () => {
    let count = 0
    let quiet = 0
    const start = Date.now()
    let last = start
    while (quiet < 700) {
      const now = Date.now()
      assert.ok(now - start < testTime / 2, 'the messages never stop')
      // A page that is late to answer has not been quiet all this time
      quiet += Math.min(now - last, 50)
      last = now
      for (const side of sides) {
        const out = await side.page.evaluate((from) => window.sent.slice(from), side.received)
        side.received += out.length
        for (const message of out) {
          if (message.command === 'edit') {
            side.panel.document.getText = () => message.content
            host.onDidChangeTextDocument.fire({ document: side.panel.document, contentChanges: [{}] })
          } else await side.panel.send(message)
        }
        const all = side.panel.posted
        const messages = all.slice(side.sent).filter(({ command }) => command !== 'update')
        side.sent = all.length
        for (const message of messages) await side.page.evaluate((m) => window.postMessage(m, '*'), message)
        if (out.length + messages.length) quiet = 0
        count += out.length + messages.length
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    return count
  }
  /** Place in the document of the text of each block, by its first words. */
  const places = ({ page }) => page.evaluate(() => {
    const { currentMode } = window.vditor.vditor
    const view = window.vditor.vditor[currentMode].element
    const origin = view.getBoundingClientRect().top - view.scrollTop
    const result = { height: view.scrollHeight }
    for (const element of view.querySelectorAll('h1, h2, p, li, td:first-child')) {
      const range = document.createRange()
      range.selectNodeContents(element)
      // Without the "#" of the headings, nor the items inside
      const [word] = element.innerText.replace(/[#\u200b]/g, '').trim().split(/\s/)
      result[word] = range.getBoundingClientRect().top - origin
    }
    return result
  })
  const checkAligned = async (words) => {
    const [left, right] = await Promise.all(sides.map(places))
    for (const word of [...words, 'height']) {
      assert.ok(Math.abs(left[word] - right[word]) <= 1.5, `${word}: ${left[word]} / ${right[word]}`)
    }
  }
  await withPages(t, (onPage) => withLimit(async () => {
    await openSides(onPage)
    for (const { panel } of sides) await panel.send({ command: 'ready' })
    await settle()
    const { mode } = modifiedOptions
    if (mode) assert.deepEqual(await Promise.all(sides.map(modeOf)), [mode, mode])
    await check({ host, original: sides[0], modified: sides[1], settle, checkAligned })
  }))
}

/** Runs `check` in a new diff for each mode. */
const inBothModes = (original, modified, check) => async (t) => {
  for (const mode of ['wysiwyg', 'ir']) await t.test(mode, inDiff(original, modified, check, { mode }))
}

const long = 'many words '.repeat(60).trim()
const filler = Array.from({ length: 12 }, (_, i) => `f${i} text\n`).join('\n')
const spacesOf = ({ page }) => page.evaluate(() => {
  return [...document.querySelectorAll('.vmd-diff-marks:not([hidden]) .vmd-diff-space')].map((space) => Math.round(space.getBoundingClientRect().height))
})
const scrollTo = ({ page }, top) => page.evaluate((top) => {
  const { currentMode } = window.vditor.vditor
  window.vditor.vditor[currentMode].element.scrollTop = top
}, top)
const scrollOf = ({ page }) => page.evaluate(() => {
  const { currentMode } = window.vditor.vditor
  return window.vditor.vditor[currentMode].element.scrollTop
})

module.exports = {
  filler,
  inBothModes,
  inDiff,
  lines,
  long,
  modeOf,
  note,
  scrollOf,
  scrollTo,
  spacesOf,
}
