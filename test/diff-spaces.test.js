// The empty spaces that keep the two sides of a diff at the same height.
const assert = require('node:assert/strict')
const { before, after, describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { launchBrowser, buildWebview, openEditor } = require('./helpers/webview')
const { options } = require('./helpers/in-editor')
const { alignSides } = require('../out/diff-align')
const { diffLines } = require('../out/line-diff')

const note = '/project/note.md'
const lines = (...all) => all.join('\n')

describe('heights', () => {
  const change = (originalStart, originalEnd, modifiedStart, modifiedEnd) =>
    ({ originalStart, originalEnd, modifiedStart, modifiedEnd })

  test('nothing to add when all is at the same height', () => {
    const layout = { tops: [[0, 10], [2, 50]], end: 80 }
    assert.deepEqual(alignSides([], layout, layout), { original: { before: [], end: 0 }, modified: { before: [], end: 0 } })
  })

  test('a block that is only in one side leaves a space in the other', () => {
    const short = { tops: [[0, 0], [2, 40]], end: 60 }
    const long = { tops: [[0, 0], [2, 40], [4, 100]], end: 120 }
    const added = alignSides([change(2, 2, 2, 4)], short, long)
    assert.deepEqual(added, { original: { before: [[2, 60]], end: 0 }, modified: { before: [], end: 0 } })
    const removed = alignSides([change(2, 4, 2, 2)], long, short)
    assert.deepEqual(removed, { original: { before: [], end: 0 }, modified: { before: [[2, 60]], end: 0 } })
  })

  test('a block that is taller in one side, then in the other', () => {
    const original = { tops: [[0, 0], [2, 20], [4, 100]], end: 120 }
    const modified = { tops: [[0, 0], [2, 50], [4, 70]], end: 90 }
    assert.deepEqual(alignSides([change(0, 1, 0, 1), change(2, 3, 2, 3)], original, modified), {
      original: { before: [[2, 30]], end: 0 },
      modified: { before: [[4, 60]], end: 0 },
    })
  })

  test('what is less than a pixel is not lost', () => {
    const at = (size) => ({ tops: [0, 1, 2, 3].map((line) => [line, line * size]), end: 4 * size })
    const { original } = alignSides([], at(10), at(10.6))
    assert.deepEqual(original.before.map(([line]) => line), [2])
  })
})

let browser
let files
before(async () => {
  ;[browser, files] = await Promise.all([launchBrowser(), buildWebview()])
})
after(() => browser?.close())

/** Opens the two sides in real pages, with the extension between them. */
const inDiff = (original, modified, check, modifiedOptions = {}) => async (t) => {
  if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
  const host = startExtension()
  const sides = []
  for (const [uri, text] of [[gitFile(note, 'HEAD'), original], [file(note), modified]]) {
    const readOnly = uri.scheme === 'git'
    const panel = await host.openSide(uri, text)
    const editor = await openEditor(browser, files, text, { readOnly, options: readOnly ? {} : modifiedOptions })
    await editor.page.setViewportSize({ width: 700, height: 400 })
    sides.push({ panel, editor, page: editor.page, received: 0, sent: 0 })
  }
  /** Carries the messages until there are none for a while. Returns how many there were. */
  const settle = async () => {
    let count = 0
    let last = Date.now()
    const start = last
    while (Date.now() - last < 700) {
      assert.ok(Date.now() - start < 20000, 'the messages never stop')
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
        if (out.length + messages.length) last = Date.now()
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
  try {
    for (const { panel } of sides) await panel.send({ command: 'ready' })
    await settle()
    await check({ original: sides[0], modified: sides[1], settle, checkAligned })
  } finally {
    await Promise.all(sides.map(({ editor }) => editor.close()))
  }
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

describe('webview', options, () => {
  const cases = {
    'paragraph added': [lines('# T', '', 'one', '', 'two', ''), lines('# T', '', 'one', '', long, '', 'two', ''), ['T', 'one', 'two']],
    'paragraph removed': [lines('one', '', long, '', '## two', ''), lines('one', '', '## two', ''), ['one', 'two']],
    'longer paragraph': [lines('one', '', 'x', '', 'two', ''), lines('one', '', `x ${long}`, '', 'two', ''), ['one', 'x', 'two']],
    'added at the end': [lines('one', ''), lines('one', '', long, ''), ['one']],
    'added at the start': [lines('one', ''), lines(long, '', 'one', ''), ['one']],
    'items of a list': [
      lines('- one', '- two', '  - inside', '- three', '', 'end', ''),
      lines('- one', `- new ${long}`, '- two', '  - other', '  - inside', '- three', '', 'end', ''),
      ['one', 'two', 'inside', 'three', 'end'],
    ],
    'rows of a table': [
      lines('| a   | b |', '| --- | - |', '| one | 1 |', '| x   | 1 |', '| y   | 1 |', '| two | 1 |', '', 'end', ''),
      lines('| a   | b |', '| --- | - |', '| one | 1 |', '| two | 1 |', '| six | 1 |', '', 'end', ''),
      ['one', 'two', 'end'],
    ],
    'code': [lines('one', '', '```js', 'a', '```', '', 'end', ''), lines('one', '', '```js', 'a', 'b', 'c', '```', '', 'end', ''), ['one', 'end']],
  }
  for (const [name, [original, modified, words]] of Object.entries(cases)) {
    for (const mode of ['ir', 'wysiwyg']) {
      test(`${mode}: ${name}`, inDiff(original, modified, async (diff) => {
        await diff.checkAligned(words)
        assert.equal(await diff.modified.editor.markdown(), modified)
        assert.equal(await diff.original.editor.markdown(), original)
      }, { mode }))
    }
  }

  test('the space is drawn where the block is missing', inDiff(...cases['paragraph added'].slice(0, 2), async ({ original, modified }) => {
    assert.deepEqual([(await spacesOf(original)).length, await spacesOf(modified)], [1, []])
    assert.ok((await spacesOf(original))[0] > 50)
    assert.equal(await original.page.locator('.vmd-diff-place').count(), 0, 'the space is enough')
  }))

  test('both sides take the same scroll position, without moving back', inDiff(lines(filler, 'end', ''), lines(long, '', filler, 'end', ''), async ({ original, modified, settle }) => {
    for (const [leader, top] of [[modified, 150], [original, 300], [modified, 0], [original, 150]]) {
      await scrollTo(leader, top)
      await settle()
      assert.deepEqual([await scrollOf(original), await scrollOf(modified)], [top, top])
    }
  }))

  test('the spaces follow what is typed, and are not in the file', inDiff(lines('one', '', 'two', '', 'end', ''), lines('one', '', 'two', '', 'end', ''), async ({ original, modified, settle, checkAligned }) => {
    assert.deepEqual(await spacesOf(original), [])
    await modified.editor.placeCaretAfter('one')
    await modified.page.keyboard.press('Enter')
    await modified.editor.type('new words')
    await settle()
    await checkAligned(['one', 'two', 'end'])
    assert.equal((await spacesOf(original)).length, 1)
    assert.equal(await modified.editor.markdown(), lines('one', '', 'new words', '', 'two', '', 'end', ''))
    await modified.editor.switchTo('wysiwyg')
    await modified.editor.placeCaretAfter('two')
    await modified.editor.type('Z')
    await settle()
    await checkAligned(['one', 'end'])
    assert.equal(await modified.editor.markdown(), lines('one', '', 'new words', '', 'twoZ', '', 'end', ''))
  }))

  test('no spaces when a side shows the source, then again', inDiff(...cases['paragraph added'].slice(0, 2), async ({ original, modified, settle, checkAligned }) => {
    await modified.editor.switchTo('sv')
    await settle()
    assert.deepEqual([await spacesOf(original), await spacesOf(modified)], [[], []])
    await modified.editor.switchTo('ir')
    await settle()
    await checkAligned(['one', 'two'])
  }))

  test('the spaces follow the size of the window', inDiff(...cases['longer paragraph'].slice(0, 2), async ({ original, modified, settle, checkAligned }) => {
    const [before] = await spacesOf(original)
    for (const { page } of [original, modified]) await page.setViewportSize({ width: 450, height: 400 })
    await settle()
    await checkAligned(['one', 'two'])
    assert.ok((await spacesOf(original))[0] > before)
    assert.equal(await settle(), 0, 'nothing is sent at rest')
  }))

  test('the spaces go away with the diff', inDiff(...cases['paragraph removed'].slice(0, 2), async ({ original, modified, settle }) => {
    original.panel.dispose()
    await settle()
    assert.deepEqual(await spacesOf(modified), [])
    assert.equal(await modified.page.evaluate(() => document.adoptedStyleSheets.at(-1).cssRules.length), 0)
  }))
})
