// The two sides of a diff open on the same text, where the file was the last time.
const assert = require('node:assert/strict')
const { after, before, describe, test } = require('node:test')
const { createTextEditor, file, gitFile, startExtension } = require('./helpers/extension-host')
const { buildWebview, launchBrowser, openEditor } = require('./helpers/webview')
const { options, withLimit } = require('./helpers/in-editor')

const note = '/project/note.md'
const range = (from, to) => Array.from({ length: to - from }, (_, i) => `text${from + i} here\n`).join('\n')
const older = range(0, 100)
/** 10 paragraphs more at the start: 20 lines */
const newer = `${range(200, 210)}\n${older}`
const lineOf = (text, word) => text.split('\n').findIndex((line) => line.startsWith(`${word} `))
const [inOlder, inNewer] = [older, newer].map((text) => lineOf(text, 'text60'))

const opened = (panel) => panel.posted.find(({ command, type }) => command === 'update' && type === 'init')
const shownLines = (panel) => panel.posted.filter(({ command }) => command === 'show-line').map(({ line }) => line)

/** The file was read, up to `text60`, then closed. */
const readBefore = async (host) => {
  const panel = await host.openSide(file(note), newer)
  await panel.send({ command: 'ready' })
  await panel.send({ command: 'scroll', top: 3000 })
  await panel.send({ command: 'top-line', line: inNewer })
  panel.dispose()
}
const openOlder = (host) => host.openSide(gitFile(note, 'HEAD'), older)
const openNewer = (host) => host.openSide(file(note), newer)
const ready = (panel) => panel.send({ command: 'ready' })

describe('lines given by the extension', () => {
  test('both sides are there before they are ready', async () => {
    const host = startExtension()
    await readBefore(host)
    const [original, modified] = [await openOlder(host), await openNewer(host)]
    await ready(original)
    await ready(modified)
    assert.deepEqual([opened(original).line, opened(modified).line], [inOlder, inNewer])
  })

  test('the file is ready before its older version is there', async () => {
    const host = startExtension()
    await readBefore(host)
    const modified = await openNewer(host)
    await ready(modified)
    assert.deepEqual([opened(modified).line, opened(modified).scrollTop], [undefined, 3000])
    const original = await openOlder(host)
    await ready(original)
    assert.equal(opened(original).line, inOlder)
    // The heights may have changed since: the line is right
    assert.deepEqual(shownLines(modified), [inNewer])
  })

  test('the older version is ready before the file is there', async () => {
    const host = startExtension()
    await readBefore(host)
    const original = await openOlder(host)
    await ready(original)
    assert.equal(opened(original).line, undefined)
    const modified = await openNewer(host)
    await ready(modified)
    assert.deepEqual([shownLines(original), opened(modified).line], [[inOlder], inNewer])
  })

  test('the text view of the file goes first', async () => {
    const line = lineOf(newer, 'text30')
    const textEditors = []
    const host = startExtension({ textEditors })
    await readBefore(host)
    textEditors.push(createTextEditor(file(note), newer, line))
    const [original, modified] = [await openOlder(host), await openNewer(host)]
    await ready(original)
    await ready(modified)
    assert.deepEqual([opened(original).line, opened(modified).line], [lineOf(older, 'text30'), line])
  })

  test('a file that was never read opens at the start, in both sides', async () => {
    const host = startExtension()
    const other = '/project/never-read.md'
    const [original, modified] = [await host.openSide(gitFile(other, 'HEAD'), older), await host.openSide(file(other), newer)]
    await ready(original)
    await ready(modified)
    for (const panel of [original, modified]) assert.deepEqual([opened(panel).line, opened(panel).scrollTop], [undefined, 0])
  })
})

let browser
let files
before(async () => {
  ;[browser, files] = await Promise.all([launchBrowser(), buildWebview()])
})
after(() => browser?.close())

describe('in the editors', options, () => {
  /** Where `text60` is, from the top of the view. */
  const place = (page) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const block = [...element.querySelectorAll('p')].find((p) => p.textContent.startsWith('text60 '))
    return block.getBoundingClientRect().top - element.getBoundingClientRect().top
  })
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the line is told once the user has scrolled, and both sides open there`, async (t) => {
      if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
      const host = startExtension()
      const editors = []
      const open = async (text, options) => {
        const editor = await openEditor(browser, files, text, { ...options, options: { mode } })
        editors.push(editor)
        return editor
      }
      try {
        await withLimit(async () => {
          const read = await open(newer)
          await read.page.setViewportSize({ width: 700, height: 400 })
          await read.page.evaluate(() => {
            const { currentMode, [currentMode]: { element } } = window.vditor.vditor
            element.scrollTop += [...element.querySelectorAll('p')].find((p) => p.textContent.startsWith('text60 ')).getBoundingClientRect().top - element.getBoundingClientRect().top
          })
          await read.page.waitForFunction(() => window.sent.some(({ command }) => command === 'top-line'))
          const told = await read.page.evaluate(() => window.sent.findLast(({ command }) => command === 'top-line'))
          await read.close()
          editors.length = 0
          assert.ok(Math.abs(told.line - inNewer) <= 1, `${told.line} / ${inNewer}`)

          const closed = await openNewer(host)
          await closed.send(told)
          closed.dispose()
          const panels = [await openOlder(host), await openNewer(host)]
          for (const panel of panels) await ready(panel)
          const sides = await Promise.all(panels.map((_, i) => open('x\n', { readOnly: !i })))
          const places = await Promise.all(sides.map(async ({ page }, i) => {
            await page.setViewportSize({ width: 700, height: 400 })
            await page.evaluate((message) => {
              document.body.removeAttribute('data-vmd-ready')
              window.postMessage(message, '*')
            }, { ...opened(panels[i]), options: { mode } })
            // The first thing that one sees
            await page.waitForSelector('body[data-vmd-ready]')
            return place(page)
          }))
          assert.ok(Math.abs(places[0]) < 40 && Math.abs(places[0] - places[1]) < 3, places.join(' / '))
        })
      } finally {
        await Promise.all(editors.map((editor) => editor.close()))
      }
    })
  }
})
