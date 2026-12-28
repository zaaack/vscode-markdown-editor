// The empty spaces that keep the two sides of a diff at the same height.
const assert = require('node:assert/strict')
const { before, after, describe, test } = require('node:test')
const { createTextEditor, file, gitFile, startExtension } = require('./helpers/extension-host')
const { launchBrowser, buildWebview, openEditor, testTime } = require('./helpers/webview')
const { inEditor, options, withLimit } = require('./helpers/in-editor')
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

const modeOf = ({ page }) => page.evaluate(() => window.vditor.vditor.currentMode)

/**
 * Opens the two sides in real pages, with the extension between them. With `isLinked`, they can
 * also talk to each other directly, as in VS Code.
 */
const inDiff = (original, modified, check, modifiedOptions = {}, textEditors = [], isLinked = false, beforeLoad = undefined) => async (t) => {
  if (!browser) return t.skip('no Chrome, Edge or Playwright browser installed')
  const host = startExtension({ textEditors })
  const context = isLinked ? await browser.newContext() : undefined
  const sides = []
  for (const [uri, text] of [[gitFile(note, 'HEAD'), original], [file(note), modified]]) {
    const readOnly = uri.scheme === 'git'
    const panel = await host.openSide(uri, text)
    const editor = await openEditor(browser, files, text, { context, readOnly, options: readOnly ? {} : modifiedOptions, beforeLoad })
    await editor.page.setViewportSize({ width: 700, height: 400 })
    sides.push({ panel, editor, page: editor.page, received: 0, sent: 0 })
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
  try {
    await withLimit(async () => {
      for (const { panel } of sides) await panel.send({ command: 'ready' })
      await settle()
      const { mode } = modifiedOptions
      if (mode) assert.deepEqual(await Promise.all(sides.map(modeOf)), [mode, mode])
      await check({ host, original: sides[0], modified: sides[1], settle, checkAligned })
    })
  } finally {
    await Promise.all(sides.map(({ editor }) => editor.close()))
    await context?.close()
  }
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

describe('after an edit', () => {
  const older = 'a\n\nb\n'
  const newer = 'a\n\nnew\n\nb\n'
  const layoutOf = (...tops) => ({ tops, end: tops.at(-1)[1] + 20 })
  const sent = (panel) => panel.posted.filter(({ command, spaces }) => command === 'diff-spaces' && spaces).map(({ spaces }) => spaces.before)
  const wait = (time) => new Promise((resolve) => setTimeout(resolve, time))
  /** Both sides have the same text at first. */
  const openDiff = async () => {
    const host = startExtension()
    const original = await host.openSide(gitFile(note, 'HEAD'), older)
    const modified = await host.openSide(file(note), older)
    const measure = (panel, lineCount, ...tops) =>
      panel.send({ command: 'diff-layout', layout: layoutOf(...tops), step: 0, lineCount })
    await measure(original, 4, [0, 0], [2, 40])
    await measure(modified, 4, [0, 0], [2, 40])
    assert.deepEqual(sent(original), [[]])
    const edit = () => {
      modified.document.getText = () => newer
      host.onDidChangeTextDocument.fire({ document: modified.document, contentChanges: [{}] })
    }
    return { original, modified, edit, measureNew: () => measure(modified, 6, [0, 0], [2, 40], [4, 80]) }
  }

  test('no space is added before the new text is measured', async () => {
    const { original, modified, edit, measureNew } = await openDiff()
    edit()
    await wait(400)
    assert.deepEqual([sent(original), sent(modified)], [[[]], [[]]])
    await measureNew()
    assert.deepEqual(sent(original), [[], [[2, 40]]])
  })

  test('no space is added before the new text is compared', async () => {
    const { original, modified, edit, measureNew } = await openDiff()
    await measureNew()
    await wait(400)
    assert.deepEqual([sent(original), sent(modified)], [[[]], [[]]])
    edit()
    await wait(400)
    assert.deepEqual(sent(original), [[], [[2, 40]]])
  })

  test('does not wait for ever', async () => {
    const { original, modified, measureNew } = await openDiff()
    await measureNew()
    await wait(1800)
    assert.equal(sent(original).length + sent(modified).length, 3)
  })
})

describe('webview', options, () => {
  const cases = {
    'paragraph added': [lines('# T', '', 'one', '', 'two', ''), lines('# T', '', 'one', '', long, '', 'two', ''), ['T', 'one', 'two']],
    'paragraph removed': [lines('one', '', long, '', '## two', ''), lines('one', '', '## two', ''), ['one', 'two']],
    'longer paragraph': [lines('one', '', 'x', '', 'two', ''), lines('one', '', `x ${long}`, '', 'two', ''), ['one', 'x', 'two']],
    'paragraph split': [lines('one', '', `x ${long} y ${long}`, '', 'two', ''), lines('one', '', `x ${long}`, '', `y ${long}`, '', 'two', ''), ['one', 'x', 'two']],
    'paragraphs joined': [lines('one', '', `x ${long}`, '', `y ${long}`, '', 'two', ''), lines('one', '', `x ${long} y ${long}`, '', 'two', ''), ['one', 'x', 'two']],
    'paragraph split after a new one and empty lines': [
      lines('one', '', 'x is the first part, and y is the second one', '', 'two', ''),
      lines('one', '', '', '', 'new', '', 'x is the first part,', '', 'and y is the second one', '', 'two', ''), ['one', 'x', 'two'],
    ],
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
    'rows of a table whose columns are aligned again': [
      lines('| a   | b |', '| --- | - |', '| one | 1 |', '| x   | 1 |', '| y   | 1 |', '| two | 1 |', '', 'end', ''),
      lines('| a   | b    |', '| --- | ---- |', '| one | long |', '| two | 1    |', '', 'end', ''),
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

  // The page would get a scrollbar: the text is then narrower, and all the heights change
  test('a space at the end that is higher than the window does not make the page higher', inBothModes(
    lines('one', ''),
    lines('one', '', filler, long, '', long, '', long, ''),
    async ({ original, checkAligned }) => {
      const { page, view, screen } = await original.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return { page: document.documentElement.scrollHeight, view: element.clientHeight, screen: innerHeight }
      })
      assert.ok((await spacesOf(original)).at(-1) > screen, 'the space is high')
      assert.ok(page <= screen && view <= screen, `${page}, ${view} / ${screen}`)
      await checkAligned(['one'])
    }
  ))

  test('nothing moves when a change on the screen is undone', inBothModes(
    lines('# T', '', filler, 'g0', '', `old ${long}`, '', 'g1 some more words here', '', 'g2', '', 'g3', '', 'end', ''),
    lines('# T', '', `new ${long}`, '', filler, 'g0', '', 'g1 some more words here', '', 'g2', '', `new ${long}`, '', 'g3', '', 'end', '', long, '', long, ''),
    async ({ original, modified, settle, checkAligned }) => {
      await modified.editor.placeCaretAfter('g1')
      await modified.editor.type('A')
      await modified.editor.pass(1000)
      await settle()
      // Most of the space above it is not on the screen
      await modified.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const block = [...element.children].find((block) => block.textContent.startsWith('g1'))
        element.scrollTop += block.getBoundingClientRect().top - element.getBoundingClientRect().top - 150
      })
      await settle()
      for (const key of ['Control+z', 'Control+y']) {
        // The highest and the lowest place of each block, on all the images
        for (const { page } of [original, modified]) {
          await page.evaluate(() => {
            const { currentMode, [currentMode]: { element } } = window.vditor.vditor
            const seen = window.seen = new Map()
            const look = () => {
              for (const block of element.children) {
                const { top } = block.getBoundingClientRect()
                const [name] = block.textContent.trim().split(/\s/)
                if (!/^([fg]\d|end)/.test(name)) continue
                const [min, max] = seen.get(name) || [top, top]
                seen.set(name, [Math.min(min, top), Math.max(max, top)])
              }
              window.looking = requestAnimationFrame(look)
            }
            look()
          })
        }
        await modified.page.keyboard.press(key)
        await settle()
        for (const [name, { page }] of Object.entries({ original, modified })) {
          const moved = await page.evaluate(() => {
            cancelAnimationFrame(window.looking)
            return [...window.seen].filter(([, [min, max]]) => max - min > 1)
          })
          assert.deepEqual(moved, [], `${key}, ${name}`)
        }
      }
      await checkAligned(['g0', 'g2', 'g3', 'end'])
    }
  ))

  test('the space is drawn where the block is missing', inBothModes(...cases['paragraph added'].slice(0, 2), async ({ original, modified }) => {
    assert.deepEqual([(await spacesOf(original)).length, await spacesOf(modified)], [1, []])
    assert.ok((await spacesOf(original))[0] > 50)
    assert.equal(await original.page.locator('.vmd-diff-place').count(), 0, 'the space is enough')
  }))

  test('both sides take the same scroll position, without moving back', inBothModes(lines(filler, 'end', ''), lines(long, '', filler, 'end', ''), async ({ original, modified, settle }) => {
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

  /** The marks of a side, and whether the color of the empty lines goes from the text above to the one below. */
  const marksIn = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const texts = [...element.children].filter((block) => block.textContent.replace(/\u200b/g, '').trim()).map((block) => block.getBoundingClientRect())
    return [...document.querySelectorAll('.vmd-diff-marks:not([hidden]) > div:not(.vmd-diff-space, .vmd-diff-place)')].map((mark) => {
      const { top, bottom } = mark.getBoundingClientRect()
      const type = mark.className.replace(/vmd-diff-/g, '')
      if (type !== 'empty') return type
      const isWhole = texts.some((above, i) => Math.abs(above.bottom - top) < 1 && Math.abs(texts[i + 1]?.top - bottom) < 1)
      return `empty${isWhole ? ', whole' : ''}`
    })
  })
  const toSplit = lines('one', '', 'x is the first part of it. And this is the second part, with more words.', '', 'two', '', 'end', '')
  const pale = 'block partial'
  // Where Enter is pressed, how many times, and what is seen in both sides
  for (const [name, at, count, inOriginal, inModified] of [
    ['once in a paragraph', 'of it.', 1, [pale], [pale, pale]],
    ['twice in a paragraph', 'of it.', 2, [pale], [pale, pale, 'empty, whole']],
    ['three times in a paragraph', 'of it.', 3, [pale], [pale, pale, 'empty, whole']],
    ['twice, nearer to the end', 'second part,', 2, [pale], [pale, pale, 'empty, whole']],
    ['twice between two paragraphs', 'more words.', 2, [], ['empty, whole']],
  ]) {
    test(`Enter pressed ${name}`, inBothModes(toSplit, toSplit, async ({ original, modified, settle, checkAligned }) => {
      await modified.editor.placeCaretAfter(at)
      for (let i = 0; i < count; i++) {
        await modified.page.keyboard.press('Enter')
        await modified.editor.pass(100)
      }
      await modified.editor.pass(1000)
      await settle()
      assert.deepEqual([await marksIn(original), await marksIn(modified)], [inOriginal, inModified])
      await checkAligned(['one', 'x', 'two', 'end'])
    }))
  }

  test('what is shown next to the text follows the spaces, and both sides stay as wide', inBothModes(
    `${long} a\n\nend\n`, `${long} a\n\nnew\n\n${long} b\n\nend\n`,
    async ({ original, modified, settle, checkAligned }) => {
      const widthOf = ({ page }) => page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return element.querySelector('p').getBoundingClientRect().width
      })
      const before = await widthOf(original)
      // An icon in front of each line, as Sidemark does
      const script = `new MutationObserver(() => {
        document.querySelectorAll('[data-line]:empty').forEach((line) => line.append(document.createElement('i')))
      }).observe(document.body, { childList: true, subtree: true })`
      modified.panel.posted.push(
        { command: 'preview-scripts', scripts: [script], styles: [] },
        { command: 'preview-data', html: '<div id="comments"></div>', text: await modified.editor.markdown() }
      )
      original.panel.posted.push({ command: 'other-gutter', isShown: true })
      await settle()
      assert.equal(await widthOf(original), await widthOf(modified))
      assert.ok(await widthOf(original) < before)
      await checkAligned(['end'])
      const [icons, blocks] = await modified.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return [document.querySelectorAll('[data-line] i'), element.querySelectorAll('p')]
          .map((all) => [...all].map((one) => Math.round(one.getBoundingClientRect().top)))
      })
      assert.equal(icons.length, 4)
      icons.forEach((top, i) => assert.ok(Math.abs(top - blocks[i]) < 30, `${icons} / ${blocks}`))
      original.panel.posted.push({ command: 'other-gutter', isShown: false })
      await settle()
      assert.equal(await widthOf(original), before)
    }))

  test('no spaces when a side shows the source, then again', inDiff(...cases['paragraph added'].slice(0, 2), async ({ original, modified, settle, checkAligned }) => {
    await modified.editor.switchTo('sv')
    await settle()
    assert.deepEqual([await spacesOf(original), await spacesOf(modified)], [[], []])
    await modified.editor.switchTo('ir')
    await settle()
    await checkAligned(['one', 'two'])
  }))

  test('both sides change of mode together, and stay aligned', inDiff(...cases['paragraph added'].slice(0, 2), async ({ original, modified, settle, checkAligned }) => {
    const modes = () => Promise.all([original, modified].map(modeOf))
    for (const mode of ['ir', 'wysiwyg', 'sv', 'ir']) {
      await modified.editor.switchTo(mode)
      await settle()
      assert.deepEqual(await modes(), [mode, mode])
      if (mode !== 'sv') await checkAligned([])
    }
  }))

  test('the other side follows when one goes to a change', inBothModes(
    lines(filler, 'gone', '', filler, 'old', '', filler), lines(filler, filler, 'new', '', filler),
    async ({ original, modified, settle }) => {
      const tops = []
      for (const side of [modified, original, modified]) {
        await side.page.locator('button[data-type="next-change"]').click()
        await settle()
        const [a, b] = await Promise.all([scrollOf(original), scrollOf(modified)])
        assert.ok(Math.abs(a - b) <= 1, `${a} / ${b}`)
        tops.push(b)
      }
      assert.ok(tops[0] > 0 && tops[1] > tops[0], tops.join())
      assert.equal(tops[2], tops[0], 'back to the first one')
      // What is only in the older version is outlined here as an empty space
      const [outline, space] = await modified.page.evaluate(() => ['current', 'space'].map((type) => {
        const { top, bottom } = document.querySelector(`.vmd-diff-${type}`).getBoundingClientRect()
        return { top, bottom }
      }))
      assert.deepEqual(outline, space)
    }
  ))

  test('opens on the change of the bar where one clicked, in both sides', inBothModes(
    lines(filler, 'gone', '', 'gone too', '', filler, 'old', '', filler), lines(filler, filler, 'new', '', filler),
    async ({ original, modified, settle }) => {
      const line = lines(filler, filler).split('\n').length
      const showChange = () => modified.page.evaluate((line) => window.postMessage({ command: 'show-change', line }, '*'), line)
      const check = async () => {
        await settle()
        const { outline, block, height } = await modified.page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const block = [...view.children].find((element) => element.textContent.trim() === 'new')
          const boxOf = (element) => element?.getBoundingClientRect().toJSON()
          return { outline: boxOf(document.querySelector('.vmd-diff-current')), block: boxOf(block), height: innerHeight }
        })
        assert.ok(block.top > 0 && block.bottom < height, `${block.top} in ${height}`)
        assert.ok(outline && Math.abs(outline.top - block.top) < 3, JSON.stringify([outline, block]))
        const [a, b] = await Promise.all([scrollOf(original), scrollOf(modified)])
        assert.ok(b > 0 && Math.abs(a - b) <= 1, `${a} / ${b}`)
      }
      // Its changes and its spaces come later, as in a diff that opens
      await modified.page.evaluate(() => window.postMessage({ command: 'diff', side: 'modified' }, '*'))
      await showChange()
      await modified.panel.send({ command: 'ready' })
      await check()
      // The user goes elsewhere: it does not come back
      await modified.page.mouse.move(300, 200)
      await modified.page.mouse.wheel(0, -5000)
      await settle()
      assert.equal(await scrollOf(modified), 0)
      await showChange()
      await check()
    }
  ))

  test('the spaces follow the size of the window', inBothModes(...cases['longer paragraph'].slice(0, 2), async ({ original, modified, settle, checkAligned }) => {
    const [before] = await spacesOf(original)
    for (const { page } of [original, modified]) await page.setViewportSize({ width: 450, height: 400 })
    await settle()
    await checkAligned(['one', 'two'])
    assert.ok((await spacesOf(original))[0] > before)
    assert.equal(await settle(), 0, 'nothing is sent at rest')
  }))

  test('the sides scroll each other directly', inBothModes(lines(filler, 'end', ''), lines(long, '', filler, 'end', ''), async ({ original, modified, settle }) => {
    const { channel } = modified.panel.posted.filter((m) => m.command === 'diff-spaces').pop()
    assert.equal(original.panel.posted.filter((m) => m.command === 'diff-spaces').pop().channel, channel)
    // The pages of the tests are not in the same browser profile: this stands for the other side
    await modified.page.evaluate((name) => {
      window.got = []
      window.other = new BroadcastChannel(name)
      window.other.onmessage = ({ data }) => window.got.push(data.top)
      window.other.postMessage({})
    }, channel)
    await settle()
    original.panel.posted.length = original.sent = 0
    await scrollTo(modified, 150)
    await settle()
    assert.equal(await modified.page.evaluate(() => window.got.at(-1)), 150)
    assert.ok(!original.panel.posted.some((m) => m.command === 'scroll-to'), 'not sent twice')
    await modified.page.evaluate(() => window.other.postMessage({ top: 90 }))
    await modified.page.evaluate(() => window.postMessage({ command: 'scroll-to', top: 20 }, '*'))
    await settle()
    assert.equal(await scrollOf(modified), 90, 'what is late is ignored')
    assert.notEqual(await modified.page.evaluate(() => window.got.at(-1)), 90, 'it is not sent back')
  }))

  test('the spaces stay while typing beside them', inBothModes(lines('one', '', 'two', '', 'end', ''), lines('one', '', long, '', 'two', '', 'end', ''), async ({ original, modified, settle, checkAligned }) => {
    const gap = () => modified.page.evaluate(() => {
      const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
      const [, , two, end] = view.children
      return end.getBoundingClientRect().top - two.getBoundingClientRect().top
    })
    // On the longer side, then with a space above what is typed
    await modified.editor.placeCaretAfter('two')
    const before = await gap()
    await modified.editor.type('abc')
    assert.equal(await gap(), before)
    const topOf = () => original.page.evaluate(() => {
      const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
      const [one, two] = view.children
      two.outerHTML = two.outerHTML
      return new Promise((resolve) => requestAnimationFrame(() => resolve(
        view.children[1].getBoundingClientRect().top - one.getBoundingClientRect().top)))
    })
    assert.ok((await topOf()) > 80, 'the block that is rendered again keeps its space')
    await settle()
    await checkAligned(['one', 'end'])
  }))

  // Vditor makes a new table or list at each key
  const rows = (from, to) => Array.from({ length: to - from }, (_, i) => from + i)
  const inBlock = {
    'cell of a table': (numbers) => lines('| aa  | b   |', '| --- | --- |', ...numbers.map((i) => `| r${i} | c${i} |`), '', 'end', ''),
    'item of a list': (numbers) => lines(...numbers.map((i) => `- r${i} c${i}`), '', 'end', ''),
  }
  for (const [name, write] of Object.entries(inBlock)) {
    for (const mode of ['ir', 'wysiwyg']) {
      // The rows 12 to 19 are only in the original: there is a space above what is typed
      test(`${mode}: nothing moves while typing in a ${name}`, inDiff(write(rows(10, 50)), write([10, 11, ...rows(20, 50)]), async ({ modified, original, settle, checkAligned }) => {
        await modified.page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const row = [...view.querySelectorAll('tr, li')].find((element) => element.textContent.includes('c30'))
          view.scrollTop += row.getBoundingClientRect().top - view.getBoundingClientRect().top - 150
        })
        await settle()
        await modified.editor.placeCaretAfter('c30')
        const look = () => modified.page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const row = [...view.querySelectorAll('tr, li')].find((element) => element.textContent.includes('c30'))
          return [row.getBoundingClientRect().top, view.scrollTop, row.contains(getSelection().focusNode)]
        })
        const before = await look()
        for (const key of 'abc') {
          await modified.editor.type(key)
          assert.deepEqual(await look(), before, `after "${key}"`)
        }
        await settle()
        assert.deepEqual(await look(), before, 'after a pause')
        assert.equal(await scrollOf(original), before[1])
        await checkAligned(['r11', 'r20', 'r40', 'end'])
        // The block becomes higher, on this side only
        await modified.editor.type(' many words'.repeat(20))
        await settle()
        assert.ok((await look())[2], 'the caret is still there')
        await checkAligned(['r11', 'r20', 'r40', 'end'])
      }, { mode }))
    }
  }

  for (const [name, write] of Object.entries(inBlock)) {
    for (const mode of ['ir', 'wysiwyg']) {
      test(`${mode}: the colors do not blink while typing in a ${name}`, inDiff(
        write(rows(10, 20)), write(rows(10, 20)).replace('c12', 'c12x').replace('c15', 'c15x'), async ({ modified, settle }) => {
          await settle()
          await modified.editor.placeCaretAfter('c15x')
          // What is on the screen at each image: is each row that changed under a color?
          await modified.page.evaluate(() => {
            const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
            window.images = []
            const look = () => {
              const marks = [...document.querySelectorAll('.vmd-diff-block')].map((mark) => mark.getBoundingClientRect())
              window.images.push(['c12x', 'c15x'].map((text) => {
                const row = [...view.querySelectorAll('tr, li')].find((element) => element.textContent.includes(text))
                const { top, bottom } = row.getBoundingClientRect()
                return marks.some((mark) => mark.top < (top + bottom) / 2 && mark.bottom > (top + bottom) / 2)
              }).join())
              // After the drawing of this image
              requestAnimationFrame(() => setTimeout(look))
            }
            look()
          })
          for (const key of 'abc') {
            await modified.editor.type(key)
            await modified.page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 80)))
          }
          await settle()
          const images = await modified.page.evaluate(() => window.images)
          assert.ok(images.length > 10)
          assert.deepEqual([...new Set(images)], ['true,true'])
        }, { mode }))
    }
  }

  test('the spaces go away with the diff', inBothModes(...cases['paragraph removed'].slice(0, 2), async ({ original, modified, settle }) => {
    assert.equal((await spacesOf(modified)).length, 1)
    original.panel.dispose()
    await settle()
    assert.deepEqual(await spacesOf(modified), [])
    assert.equal(await modified.page.evaluate(() =>
      document.getAnimations().filter(({ timeline }) => timeline === document.timeline).length), 0)
  }))
})

/** Texts long enough to scroll, where the file has lines that the older version does not have. */
const olderText = lines(filler, filler.replace(/f/g, 'g'), 'end', '')
const fileText = lines(filler, long, '', long, '', filler.replace(/f/g, 'g'), 'end', '')

for (const mode of ['ir', 'wysiwyg', 'sv']) {
  /** The diff beside text views: `uris` are their versions. */
  const besideText = (uris, check) => (t) => {
    const views = uris.map((uri) => createTextEditor(uri, uri.scheme === 'git' ? olderText : fileText))
    return inDiff(olderText, fileText, (sides) => {
      const scrollText = (view, line) => {
        view.visibleRanges = [{ start: { line, character: 0 } }]
        sides.host.onDidChangeTextEditorVisibleRanges.fire({ textEditor: view })
      }
      return check({ ...sides, views, scrollText })
    }, { mode }, views)(t)
  }
  const lineOfG3 = (text) => text.split('\n').indexOf('g3 text')
  /** How far under the top of the view the block "g3" is. */
  const g3 = ({ page }) => page.evaluate(() => {
    const { currentMode } = window.vditor.vditor
    const view = window.vditor.vditor[currentMode].element
    const block = [...view.querySelectorAll('p')].find((p) => p.innerText.includes('g3'))
    return block && block.getBoundingClientRect().top - view.getBoundingClientRect().top
  })

  describe(`text view beside the diff: ${mode}`, options, () => {
    for (const [name, uri, text] of [['the file', file(note), fileText], ['the older version', gitFile(note, 'HEAD'), olderText]]) {
      test(`${name}: both sides follow it`, besideText([uri], async ({ original, modified, settle, views: [view], scrollText }) => {
        scrollText(view, lineOfG3(text))
        await settle()
        const [left, right] = await Promise.all([original, modified].map(scrollOf))
        assert.ok(left > 100 && right > 100, `${left} / ${right}`)
        if (mode !== 'sv') assert.ok(Math.abs(left - right) <= 1.5, `${left} / ${right}`)
        if (mode === 'sv') {
          const lineFor = ({ panel }) => panel.posted.findLast(({ command }) => command === 'show-line').line
          assert.deepEqual([original, modified].map(lineFor), [olderText, fileText].map(lineOfG3))
        } else {
          const place = await g3(original)
          assert.ok(Math.abs(place) < 30, `g3 at ${place}`)
        }
        assert.deepEqual(view.revealed, [], 'the text view is not moved back')
      }))

      test(`${name}: it follows both sides`, besideText([uri], async ({ original, modified, settle, views: [view] }) => {
        for (const side of [modified, original]) {
          await scrollTo(side, 0)
          await settle()
          view.revealed.length = 0
          await scrollTo(side, 1e6)
          await settle()
          const last = view.revealed.at(-1)
          assert.ok(last?.line > 5, `line ${last?.line}`)
          const [left, right] = await Promise.all([original, modified].map(scrollOf))
          if (mode !== 'sv') assert.ok(Math.abs(left - right) <= 1.5, `${left} / ${right}`)
        }
      }))
    }

    test('text diff: only the file is followed and moved', besideText([gitFile(note, 'HEAD'), file(note)], async ({ original, modified, settle, views: [older, current], scrollText }) => {
      scrollText(older, 20)
      await settle()
      assert.deepEqual(await Promise.all([original, modified].map(scrollOf)), [0, 0])
      await scrollTo(original, 300)
      await settle()
      assert.ok(current.revealed.length)
      assert.deepEqual(older.revealed, [])
    }))
  })
}

describe('spaces received while the text changes of height', options, () => {
  const text = Array.from({ length: 8 }, (_, i) => `word${i}\n`).join('\n')
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: what is measured then is right`, inEditor(text, async ({ page, pass }) => {
      const wait = () => pass(400)
      const send = (message) => page.evaluate((message) => window.postMessage(message, '*'), message)
      const spaces = (...before) => ({ command: 'diff-spaces', spaces: { before, end: 0 }, channel: 'test-spaces' })
      await send({ command: 'diff', side: 'modified', ranges: [] })
      await wait()
      await send(spaces([4, 50], [10, 60]))
      await wait()
      // A diagram is drawn, and the spaces come before the new heights are measured
      await page.evaluate((message) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.children[3].style.height = '200px'
        window.dispatchEvent(new MessageEvent('message', { data: message }))
      }, spaces([4, 50], [10, 90]))
      await wait()
      const layout = () => page.evaluate(() => window.sent.findLast(({ command }) => command === 'diff-layout').layout.tops)
      const withSpaces = await layout()
      const tops = () => page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const origin = element.getBoundingClientRect().top - element.scrollTop
        return [...element.children].slice(0, 8).map((block) => block.getBoundingClientRect().top - origin)
      })
      const shown = await tops()
      await send(spaces())
      await wait()
      const natural = await tops()
      const round = (all) => all.map((y) => Math.round(y))
      assert.deepEqual(round(withSpaces.map(([, y]) => y)), round(natural))
      assert.deepEqual(round(shown), round(natural.map((y, i) => y + (i >= 5 ? 140 : i >= 2 ? 50 : 0))))
    }, { options: { mode } }))
  }
})

describe('folded sections', options, () => {
  const section = (title, ...content) => lines('<details>', `<summary>${title}</summary>`, '', ...content, '', '</details>', '')
  const older = lines(section('same', 'text'), section('gone', 'text'), 'middle', '',
    '<details><summary>before</summary>', 'words', '</details>', '', section('outer', 'deep text', '', section('inner', 'text').trimEnd()), 'end', '')
  const newer = lines('added', '', section('same', 'text', '', 'more text', '', long), 'middle', '',
    '<details><summary>after</summary>', 'words', '</details>', '', section('outer', 'deep text', '', section('inner', 'text').trimEnd()), section('new', 'text'), 'end', '')
  const titles = '[data-html-part="head"]'
  /** The titles of the open sections. */
  const openOf = ({ page }) => page.evaluate(() => {
    const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
    return [...view.querySelectorAll('[data-html-part="head"][data-html-open]')].map((head) => head.querySelector('[data-html-part="title"]').textContent.trim())
  })
  const click = ({ page }, title) =>
    page.locator(`${titles}:visible`, { hasText: title }).first().click({ position: { x: 4, y: 10 } })

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: both sides fold and unfold together`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      const check = async (side, title, left, right) => {
        await click(side, title)
        await settle()
        assert.deepEqual([await openOf(original), await openOf(modified)], [left, right], `click on ${title}`)
        await checkAligned(['middle', 'end'])
      }
      await check(modified, 'same', ['same'], ['same'])
      await check(original, 'same', [], [])
      await check(original, 'gone', ['gone'], [])
      await check(original, 'gone', [], [])
      await check(modified, 'new', [], ['new'])
      await check(modified, 'new', [], [])
      // Its title is not the same in the two versions
      await check(original, 'before', ['before'], ['after'])
      await check(modified, 'after', [], [])
      await check(modified, 'outer', ['outer'], ['outer'])
      await check(original, 'inner', ['outer', 'inner'], ['outer', 'inner'])
      assert.deepEqual([await original.editor.markdown(), await modified.editor.markdown()], [older, newer])
    }, { mode }))
  }

  test('a section that opens for the caret opens in the other side', inBothModes(older, newer, async ({ original, modified, settle }) => {
    await modified.editor.placeCaretAfter('deep')
    await settle()
    assert.deepEqual([await openOf(original), await openOf(modified)], [['outer'], ['outer']])
  }))
})

describe('blocks opened and sections folded', options, () => {
  const section = lines('<details>', '<summary>title</summary>', '', 'inside', '')
  const rest = lines('</details>', '', '```js', 'code = 1', '```', '', 'end', '', filler)
  // What is inside does not have the same height
  const [older, newer] = [lines(section, rest), lines('added', '', section, long, '', rest)]
  /** Keeps where the text "end" is at each frame. */
  const watch = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const end = [...element.querySelectorAll('p')].find((p) => p.textContent.includes('end'))
    window.seen = []
    const look = () => {
      const top = Math.round(end.getBoundingClientRect().top + element.scrollTop)
      if (window.seen.at(-1) !== top) window.seen.push(top)
      requestAnimationFrame(look)
    }
    look()
  })
  const seen = ({ page }) => page.evaluate(() => window.seen.splice(0))
  const click = ({ page }, target) => page.evaluate((target) => {
    const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
    const element = target === 'title'
      ? view.querySelector('[data-html-part="head"]')
      : view.querySelector('[data-type="code-block"] > pre:last-of-type')
    element.scrollIntoView({ block: 'nearest' })
    const { left, top, height } = element.getBoundingClientRect()
    return { x: left + 4, y: top + height / 2 }
  }, target).then(({ x, y }) => page.mouse.click(x, y))

  for (const isLinked of [true, false]) {
    for (const mode of ['ir', 'wysiwyg']) {
      const how = isLinked ? 'linked' : 'through the extension'
      test(`${mode}, ${how}: the other side never goes further than its place`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
        for (const target of ['title', 'code', 'title']) {
          await Promise.all([original, modified].map(watch))
          await click(modified, target)
          await settle()
          await checkAligned(['end'])
          const [first, ...tops] = await seen(original)
          const last = tops.at(-1)
          assert.ok(tops.length, `nothing moved: ${target}`)
          const [low, high] = [Math.min(first, last), Math.max(first, last)]
          assert.ok(tops.every((top) => top >= low - 2 && top <= high + 2), `${target}: from ${first}, ${tops}`)
          assert.equal(modified.panel.posted.concat(original.panel.posted).some(({ command }) => /fold|open-block/.test(command)), !isLinked)
        }
      }, { mode }, [], isLinked))
    }
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the new places are told without the pause of the typing`, inDiff(older, newer, async ({ modified, settle }) => {
      // The first click adds the buttons of the tables to the page
      await modified.page.mouse.click(300, 200)
      await settle()
      // Timers of the page: they are late too when the computer is busy
      await modified.page.evaluate(() => {
        window.addEventListener('mousedown', () => {
          const from = window.sent.length
          setTimeout(() => {
            window.early = window.sent.slice(from).filter(({ command }) => command === 'diff-layout').length
          }, 140)
        }, { capture: true, once: true })
      })
      await click(modified, 'title')
      await modified.page.waitForFunction(() => window.early !== undefined)
      assert.ok(await modified.page.evaluate(() => window.early))
    }, { mode }))
  }
})

describe('blocks whose source is shown', options, () => {
  const html = (address) => lines('<div align="center">', '  <b>html</b> block', `  <a href="https://example.${address}">link</a>`, '</div>', '')
  const code = (language, text) => lines('```' + language, `${text} = 1`, 'other = 2', '```', '')
  const formula = (text) => lines('$$', text, '$$', '')
  const older = lines('start', '', html('com'), code('js', 'first'), '- item', '', '  ```', '  inside = 1', '  ```', '',
    'middle', '', formula('a^2'), formula('b^2'), 'end', '')
  const newer = lines('start', '', 'added', '', html('org/new'), code('ts', 'first'), '- item', '', '  ```', '  inside = 1', '  ```', '',
    'middle', '', code('js', 'only'), formula('c^2'), formula('d^2'), 'end', '')
  /** The first word of each source that is shown. */
  const openOf = ({ page }) => page.evaluate(() => {
    const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
    return [...view.querySelectorAll('div > pre:not(.vditor-ir__preview, .vditor-wysiwyg__preview)')]
      .filter((source) => source.getBoundingClientRect().height > 5)
      .map((source) => source.textContent.replace(/\u200b/g, '').trim().split(/\s/)[0])
  })
  /** Clicks on the preview of the block whose source starts with `word`, or on a paragraph. */
  const click = async ({ page }, word) => {
    const { x, y } = await page.evaluate((word) => {
      const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
      const find = (selector) => [...view.querySelectorAll(selector)].find((element) =>
        element.textContent.replace(/\u200b/g, '').trim().split(/\s/)[0] === word)
      const target = find('div > pre:not(.vditor-ir__preview, .vditor-wysiwyg__preview)')?.parentElement.querySelector(':scope > pre:last-of-type') || find('p')
      target.scrollIntoView({ block: 'center' })
      const { left, top, height } = target.getBoundingClientRect()
      return { x: left + 12, y: top + height / 2 }
    }, word)
    await page.mouse.click(x, y)
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: opens and closes in both sides`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      const check = async (side, word, left, right) => {
        await click(side, word)
        await settle()
        assert.deepEqual([await openOf(original), await openOf(modified)], [left, right], `click on ${word}`)
        await checkAligned(['start', 'middle', 'end'])
      }
      await check(modified, '<div', ['<div'], ['<div'])
      await check(modified, 'start', [], [])
      await check(original, '<div', ['<div'], ['<div'])
      // From one block to another, also when the line that starts it has changed
      await check(original, 'first', ['first'], ['first'])
      await check(modified, 'inside', ['inside'], ['inside'])
      await check(original, 'middle', [], [])
      await check(modified, 'd^2', ['b^2'], ['d^2'])
      await check(original, 'a^2', ['a^2'], ['c^2'])
      await check(modified, 'only', [], ['only'])
      await check(modified, 'middle', [], [])
      assert.deepEqual([await original.editor.markdown(), await modified.editor.markdown()], [older, newer])
    }, { mode }))

    test(`${mode}: stays open in the other side while typing`, inDiff(older, newer, async ({ original, modified, settle }) => {
      await click(modified, 'first')
      await settle()
      await modified.editor.placeCaretAfter('first')
      await modified.editor.type('Z')
      await settle()
      assert.deepEqual([await openOf(original), await openOf(modified)], [['first'], ['firstZ']])
      assert.match(await modified.editor.markdown(), /^firstZ = 1$/m)
      await modified.editor.type('Y')
      await settle()
      assert.deepEqual([await openOf(original), await openOf(modified)], [['first'], ['firstZY']])
    }, { mode }))

    test(`${mode}: opens in the other side just after lines are added above`, inDiff(older, newer, async ({ original, modified, settle }) => {
      await modified.editor.placeCaretAfter('start')
      await modified.page.keyboard.press('Enter')
      await modified.editor.type('new')
      await click(modified, 'inside')
      // The other side only knows where the block is once the text is sent
      await modified.editor.lastEdit()
      await settle()
      assert.deepEqual([await openOf(original), await openOf(modified)], [['inside'], ['inside']])
    }, { mode }))

    const section = lines('<details open><summary>title</summary>', '<table><tr><td>cell</td></tr></table>', '</details>', '', 'end', '')
    test(`${mode}: the content of a section`, inDiff(section, 'added\n\n' + section, async ({ original, modified, settle, checkAligned }) => {
      const isOpen = ({ page }) => page.evaluate(() => {
        const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
        return view.querySelector('[data-html-part="body"]').getBoundingClientRect().height > 5
      })
      for (const [side, target, expected] of [[modified, 'td', true], [modified, 'p:last-of-type', false], [original, 'td', true], [original, 'p:last-of-type', false]]) {
        await side.page.locator(`${target}:visible`).last().click()
        await settle()
        assert.deepEqual([await isOpen(original), await isOpen(modified)], [expected, expected], `click on ${target}`)
        await checkAligned(['end'])
      }
    }, { mode }))

    test(`${mode}: stays open when the window loses the focus`, inDiff(older, newer, async ({ original, modified, settle }) => {
      await click(modified, 'first')
      await settle()
      await modified.page.evaluate(() => {
        document.hasFocus = () => false
        document.activeElement.dispatchEvent(new FocusEvent('blur'))
      })
      await settle()
      assert.deepEqual([await openOf(original), await openOf(modified)], [['first'], ['first']])
    }, { mode }))

    test(`${mode}: what the other side opens is not a change to undo`, inDiff(older, newer, async ({ original, modified, settle }) => {
      await modified.editor.placeCaretAfter('middle')
      await modified.editor.type('Z')
      await settle()
      await modified.editor.pass(1000)
      await click(original, 'first')
      await settle()
      assert.deepEqual(await openOf(modified), ['first'])
      await modified.page.keyboard.press('Control+z')
      await modified.editor.pass(300)
      assert.equal(await modified.editor.markdown(), newer)
    }, { mode }))
  }
})

describe('cells of the tables that wrap or not', options, () => {
  const table = lines('| a | b |', '| --- | --- |', `| one | ${long} |`, '| two | x |', '')
  const [older, newer] = [lines(table, 'end', '', filler), lines('added', '', table, 'end', '', filler)]
  const click = ({ page }) => page.locator('button[data-type="table-wrap"]').click()
  /** Whether the cells wrap, and whether the button is lit. */
  const stateOf = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const isLit = document.querySelector('[data-type="table-wrap"]').classList.contains('vditor-icon--current')
    const { height } = element.querySelector('tr:nth-child(1) td').getBoundingClientRect()
    return [height > 60, isLit]
  })

  for (const isLinked of [true, false]) {
    for (const mode of ['ir', 'wysiwyg']) {
      const how = isLinked ? 'linked' : 'through the extension'
      test(`${mode}, ${how}: the button is for both sides`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
        for (const [side, expected] of [[modified, [false, true]], [original, [true, false]], [original, [false, true]], [modified, [true, false]]]) {
          await click(side)
          await settle()
          assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
          await checkAligned(['one', 'two', 'end'])
        }
        assert.ok(!(await modified.editor.commands()).includes('edit'))
      }, { mode }, [], isLinked))
    }
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the button used while the source is shown`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      await click(modified)
      await settle()
      await modified.editor.switchTo(mode)
      await settle()
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [[false, true], [false, true]])
      await checkAligned(['one', 'two', 'end'])
    }, { mode: 'sv' }))
  }
})

describe('buttons that change how the text is shown', options, () => {
  const text = lines('# Title', '', '```js', 'code = 1', '```', '', filler, 'end', '')
  const [older, newer] = [text, lines(long, '', text)]
  /** The buttons of the menus are only shown on hover. */
  const press = ({ page }, name, label) => page.evaluate(([name, label]) => {
    const button = document.querySelector(`button[data-type="${name}"]`)
    const target = label ? [...button.nextElementSibling.querySelectorAll('button')].find((item) => item.textContent === label) : button
    target.click()
  }, [name, label])
  const stateOf = ({ page }) => page.evaluate(() => ({
    numbers: !!document.querySelector('.vmd-line-numbers-gutter'),
    theme: document.body.getAttribute('data-content-theme'),
    code: document.body.getAttribute('data-code-theme'),
    codeStyle: document.getElementById('vditorHljsStyle').getAttribute('href').split('/').pop(),
    isDark: document.querySelector('.vditor').classList.contains('vditor--dark'),
  }))
  const start = { numbers: true, theme: null, code: 'auto', codeStyle: 'github.min.css', isDark: false }
  const actions = {
    'line numbers': [['line-numbers'], { numbers: false }],
    'content theme': [['content-theme', 'GitHub Dark'], { theme: 'github-dark', codeStyle: 'github-dark.min.css', isDark: true }],
    'code theme': [['code-theme', 'monokai'], { code: 'monokai', codeStyle: 'monokai.min.css' }],
  }
  for (const [name, [button, changes]] of Object.entries(actions)) {
    test(`${name}: from the file`, inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [start, start])
      // Once the modes that changed at the start are saved
      await original.editor.pass(600)
      const from = (await original.editor.commands()).length
      await press(modified, ...button)
      await settle()
      const expected = { ...start, ...changes }
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
      await checkAligned(['Title', 'end'])
      assert.ok(!(await original.editor.commands()).slice(from).includes('save-options'), 'only saved by the other side')
    }))

    test(`${name}: from the older version`, inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
      await press(original, ...button)
      await settle()
      const expected = { ...start, ...changes }
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
      await checkAligned(['Title', 'end'])
      assert.equal(await modeOf(original), await modeOf(modified))
    }))
  }

  test('sv: preview beside the source', inDiff(older, newer, async ({ original, modified, settle }) => {
    const previews = () => Promise.all([original, modified].map(({ page }) => page.evaluate(() => {
      const { preview, sv } = window.vditor.vditor
      const isLit = document.querySelector('button[data-type="both"]').classList.contains('vditor-menu--current')
      return [preview, sv].map(({ element }) => !!element.getClientRects().length).concat(isLit)
    })))
    assert.deepEqual(await previews(), [[true, true, true], [true, true, true]])
    for (const [side, isShown] of [[modified, false], [original, true], [original, false], [modified, true]]) {
      await press(side, 'both')
      await settle()
      assert.deepEqual(await previews(), [[isShown, true, isShown], [isShown, true, isShown]])
    }
  }, { mode: 'sv' }))

  test('back to the themes of VS Code', inBothModes(older, newer, async ({ original, modified, settle }) => {
    for (const [name, label] of [['content-theme', 'GitHub Dark'], ['code-theme', 'monokai'], ['content-theme', 'Auto (VS Code)'], ['code-theme', 'Auto']]) {
      await press(modified, name, label)
      await settle()
    }
    assert.deepEqual([await stateOf(original), await stateOf(modified)], [start, start])
  }))

  test('the other side asks for its options again when they are reset', inBothModes(older, newer, async ({ host, original, modified }) => {
    const sides = { original, modified }
    for (const name of ['original', 'modified']) {
      const other = sides[name === 'original' ? 'modified' : 'original']
      const from = (await other.editor.commands()).length
      other.panel.posted.length = 0
      await sides[name].panel.send({ command: 'reset-config' })
      assert.deepEqual(other.panel.posted, [{ command: 'restart' }])
      await other.page.evaluate((message) => window.postMessage(message, '*'), other.panel.posted[0])
      await other.page.waitForFunction((from) => window.sent.slice(from).some((m) => m.command === 'ready'), from)
    }
  }))

  test('the preview is not available', inBothModes(older, newer, async ({ original, modified }) => {
    for (const { page } of [original, modified]) {
      const shown = await page.evaluate(() => {
        const button = document.querySelector('button[data-type="preview"]')
        // As the shortcut does
        button.dispatchEvent(new CustomEvent('click'))
        const { preview, currentMode, [currentMode]: { element } } = window.vditor.vditor
        return [getComputedStyle(button).display, preview.element.style.display === 'block', !!element.getClientRects().length]
      })
      assert.deepEqual(shown, ['none', false, true])
    }
  }))
})

describe('outline', options, () => {
  const older = lines('# Title', '', filler, 'end', '')
  const newer = lines('# Title', '', long, '', filler, 'end', '')
  const press = ({ page }) => page.evaluate(() => document.querySelector('button[data-type="outline"]').click())
  const close = ({ page }) => page.click('.vmd-outline-close')
  /** The side of the outline, the buttons that it has, and the width of the text. */
  const stateOf = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element }, outline } = window.vditor.vditor
    const [text, list] = [element, outline.element].map((it) => it.getBoundingClientRect())
    const buttons = ['side', 'close'].filter((name) => document.querySelector(`.vmd-outline-${name}`).getClientRects().length)
    const isLit = document.querySelector('button[data-type="outline"]').classList.contains('vditor-menu--current')
    return { side: list.width ? (list.left < text.left ? 'left' : 'right') : undefined, buttons, isLit, width: Math.round(text.width) }
  })
  // The page is 700 pixels wide, with a border of 1 pixel
  const hidden = { side: undefined, buttons: [], isLit: false, width: 698 }
  const shownOn = (side) => ({ side, buttons: ['close'], isLit: true, width: 698 - 251 })

  test('on the outer side, only where it is opened', inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
    const check = async (left, right, name) => {
      await settle()
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [left, right], name)
      await checkAligned(['Title', 'end'])
    }
    await check(hidden, hidden, 'at first')
    await press(modified)
    await check(hidden, shownOn('right'), 'on the right')
    await press(original)
    await check(shownOn('left'), shownOn('right'), 'in both')
    await close(modified)
    await check(shownOn('left'), hidden, 'on the left')
    await close(original)
    await check(hidden, hidden, 'closed')
    await press(modified)
    await check(hidden, shownOn('right'), 'opened again')
  }))

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: on the side that was chosen once the diff is closed`, inDiff(older, newer, async ({ modified }) => {
      assert.deepEqual(await stateOf(modified), shownOn('right'))
      await modified.page.evaluate(() => window.postMessage({ command: 'diff', side: 'modified' }, '*'))
      await modified.page.waitForFunction(() => !document.body.classList.contains('vmd-in-diff'))
      assert.deepEqual(await stateOf(modified), { ...shownOn('left'), buttons: ['side', 'close'] })
    }, { mode, outline: { enable: true } }))
  }
})

describe('formulas inside a text', options, () => {
  const table = (...rows) => lines('| a | b |', '| - | - |', ...rows, '')
  const older = lines('start', '',
    table('| $a_1$ | some words and $a_2$ |', '| old | $b_1$ $b_2$ |', '| $c_1$ | gone $c_2$ |'),
    'text $d_1$ and **bold $d_2$** $d_1$', '', '## title $e_1$', '', '- item $f_1$', '', 'end', '')
  const newer = lines('start', '', 'added $g_1$', '',
    table('| $a_1$ | some words and $a_2$ |', '| new | $b_1$ $b_2$ |', '| $c_1$ | |'),
    'text $d_1$ and **bold $d_2$** $d_1$', '', '## title $e_1$', '', '- item $f_1$', '', 'end', '')
  /** The formulas whose source is shown, with their place among all of them. */
  const openOf = ({ page }) => page.evaluate(() => {
    const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
    return [...view.querySelectorAll('code[data-type="math-inline"]')]
      .filter((source) => source.getBoundingClientRect().width > 5)
      .map((source) => source.textContent.replace(/\u200b/g, ''))
  })
  const placeOf = ({ page }, word, nth = 0) => page.evaluate(([word, nth]) => {
    const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
    const text = (element) => element.textContent.replace(/\u200b/g, '')
    const formula = [...view.querySelectorAll('code[data-type="math-inline"]')].filter((source) => text(source) === word)[nth]
    const target = formula ? formula.nextElementSibling : [...view.querySelectorAll('p')].find((p) => text(p) === word)
    target.scrollIntoView({ block: 'center' })
    const { left, top, width, height } = target.getBoundingClientRect()
    return { x: left + Math.min(width / 2, 20), y: top + height / 2 }
  }, [word, nth])
  const click = async (side, word, nth) => {
    const { x, y } = await placeOf(side, word, nth)
    await side.page.mouse.click(x, y)
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: open and close in both sides`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      const check = async (side, word, left, right = left, nth = 0) => {
        await click(side, word, nth)
        await settle()
        assert.deepEqual([await openOf(original), await openOf(modified)], [left, right], `click on ${word}`)
        await checkAligned(['start', 'end'])
      }
      const texts = () => Promise.all([original, modified].map(({ editor }) => editor.markdown()))
      const before = await texts()
      await check(modified, 'a_2', ['a_2'])
      // From one to another, in the same cell or not, and in a row that has changed
      await check(modified, 'a_1', ['a_1'])
      await check(original, 'b_2', ['b_2'])
      await check(original, 'b_1', ['b_1'])
      await check(modified, 'b_2', ['b_2'])
      await check(modified, 'start', [])
      // The other one of this row is only in a side
      await check(modified, 'c_1', ['c_1'])
      await check(original, 'c_2', ['c_2'], [])
      await check(modified, 'g_1', [], ['g_1'])
      await check(original, 'd_1', ['d_1'])
      await check(original, 'end', [])
      await check(modified, 'd_2', ['d_2'])
      await check(modified, 'e_1', ['e_1'])
      await check(original, 'f_1', ['f_1'])
      await check(original, 'd_1', ['d_1'], ['d_1'], 1)
      assert.ok(await modified.page.evaluate(() => {
        const all = [...window.vditor.vditor[window.vditor.vditor.currentMode].element.querySelectorAll('code[data-type="math-inline"]')]
          .filter((source) => source.textContent.includes('d_1'))
        return all[1].getBoundingClientRect().width > 5
      }), 'the second one')
      await check(modified, 'end', [])
      assert.deepEqual(await texts(), before)
    }, { mode }))

    test(`${mode}: stay open in the other side while typing`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      for (const word of ['a_2', 'd_1']) {
        await click(modified, word)
        await settle()
        await modified.editor.placeCaretAfter(word)
        await modified.editor.type('+x')
        // Vditor waits before it sends the text
        await modified.page.waitForFunction((word) => window.sent.some(({ command, content }) => command === 'edit' && content.includes(`${word}+x`)), word)
        await settle()
        assert.deepEqual([await openOf(original), await openOf(modified)], [[word], [`${word}+x`]])
        await checkAligned(['start', 'end'])
      }
      const typed = newer.replace('$a_2$', '$a_2+x$').replace('$d_1$', '$d_1+x$')
      assert.equal((await modified.editor.markdown()).replace(/ +/g, ' ').replace(/-+/g, '-'), typed.replace(/-+/g, '-'))
    }, { mode }))

    test(`${mode}: are not opened by what is deleted beside them`, inDiff(older, newer, async ({ original, modified, settle }) => {
      const sent = () => modified.page.evaluate(() => window.sent.filter(({ command }) => command === 'open-block').length)
      await modified.editor.placeCaretAfter('text')
      await settle()
      const before = await sent()
      await modified.page.keyboard.press('Backspace')
      await settle()
      assert.deepEqual([await openOf(original), await openOf(modified)], [[], []])
      assert.equal(await sent(), before)
      assert.match(await modified.editor.markdown(), /^tex \$d_1\$ and \*\*bold \$d_2\$\*\* \$d_1\$$/m)
    }, { mode }))
  }
})

describe('sources that Vditor leaves open', options, () => {
  const text = lines('start', '', '```js', 'code = 1', '```', '', 'with $a^2$ and $b^2$, then &copy; too', '', 'end', '')
  const openOf = ({ page }) => page.evaluate(() =>
    [...window.vditor.vditor.wysiwyg.element.querySelectorAll('.vditor-wysiwyg__block > :first-child')]
      .filter((source) => source.getBoundingClientRect().width > 5)
      .map((source) => source.textContent.replace(/\u200b/g, '').trim()))
  const click = async ({ page }, word) => {
    const { x, y } = await page.evaluate((word) => {
      const { element } = window.vditor.vditor.wysiwyg
      const source = [...element.querySelectorAll('.vditor-wysiwyg__block > :first-child')].find((source) => source.textContent.includes(word))
      const target = source ? source.nextElementSibling : [...element.querySelectorAll('p')].find((p) => p.textContent === word)
      const { left, top, width, height } = target.getBoundingClientRect()
      return { x: left + Math.min(width / 2, 20), y: top + height / 2 }
    }, word)
    await page.mouse.click(x, y)
  }
  test('wysiwyg: only the last one stays open, in both sides', inDiff(text, 'added\n\n' + text, async ({ original, modified, settle, checkAligned }) => {
    for (const word of ['code = 1', 'a^2', 'b^2', '&copy;', 'a^2', 'code = 1', 'end']) {
      await click(modified, word)
      await settle()
      const expected = word === 'end' ? [] : [word]
      assert.deepEqual([await openOf(original), await openOf(modified)], [expected, expected], `click on ${word}`)
      await checkAligned(['start', 'end'])
    }
    assert.equal(await modified.editor.markdown(), 'added\n\n' + text)
  }, { mode: 'wysiwyg' }))
})

describe('footnotes', options, () => {
  const older = lines('text[^1] and[^long]', '', '[^1]: Short note.', '', '[^long]: Other note.', '', 'end', '')
  const versions = {
    'paragraph added before a note that changed': older.replace('[^1]:', 'added\n\n[^1]:').replace('Short note.', 'Short note, but fixed.'),
    'note added before the others': older.replace('text', 'text[^0]').replace('[^1]:', '[^0]: Added first.\n\n[^1]:'),
  }
  for (const mode of ['ir', 'wysiwyg']) {
    for (const [name, newer] of Object.entries(versions)) {
      test(`${mode}: ${name}`, inDiff(older, newer, async ({ original, modified, checkAligned }) => {
        await checkAligned(['Short', 'Other', 'end'])
        assert.equal(await modified.editor.markdown(), newer)
        // The line above the notes stays with the first one
        const gap = ({ page }) => page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const block = view.querySelector('[data-type="footnotes-block"]')
          return Math.round(block.querySelector('p').getBoundingClientRect().top - block.getBoundingClientRect().top)
        })
        assert.equal(await gap(original), await gap(modified))
      }, { mode }))
    }
  }
})

describe('diagrams', options, () => {
  const words = Array.from({ length: 12 }, (_, i) => `word${i}`)
  const older = words.map((word) => lines(word, '', '```mermaid', 'graph TD', `${word}-->next`, '```', '')).join('\n')
  // One more only in the file, and one that is taller there
  const newer = older
    .replace('word4\n', 'added\n\n```mermaid\ngraph TD\nadded-->next\n```\n\nword4\n')
    .replace('word7-->next', 'word7-->next\nnext-->last')
  for (const isLinked of [true, false]) {
    for (const mode of ['ir', 'wysiwyg']) {
      const how = isLinked ? 'linked' : 'through the extension'
      test(`${mode}: the two sides are at the same height once all are drawn, ${how}`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
        const countDrawn = ({ page }, count) => page.waitForFunction((count) => {
          const { currentMode, [currentMode]: { element } } = window.vditor.vditor
          return element.querySelectorAll(`.vditor-${currentMode}__preview .language-mermaid svg`).length === count
        }, count)
        await Promise.all([countDrawn(original, 12), countDrawn(modified, 13)])
        await settle()
        await checkAligned(words)
        assert.equal(await modified.editor.markdown(), newer)
      }, { mode }, [], isLinked))
    }
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: one that both sides have is only drawn in one of them`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      const pages = [original.page, modified.page]
      await Promise.all(pages.map((page) => page.evaluate(() => clearInterval(window.using))))
      await Promise.all(pages.map((page, i) => page.waitForFunction((count) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return element.querySelectorAll(`.vditor-${currentMode}__preview .language-mermaid svg`).length === count
      }, 12 + i)))
      await settle()
      await checkAligned(words)
      const [left, right] = await Promise.all(pages.map((page) => page.evaluate(() => window.drawn)))
      assert.ok(left.length && right.length, `${left.length} and ${right.length}`)
      // Where they meet, both may start the same one before they know what the other does
      const twice = left.filter((key) => right.includes(key))
      assert.ok(twice.length <= 2, `${twice.length} drawn twice`)
    }, { mode }, [], true, () => {
      window.drawn = []
      const { postMessage } = BroadcastChannel.prototype
      BroadcastChannel.prototype.postMessage = function (data) {
        if (data.message?.command === 'drawn') window.drawn.push(data.message.key)
        postMessage.call(this, data)
      }
      // As if one was scrolling, until both sides are linked
      window.using = setInterval(() => document.dispatchEvent(new WheelEvent('wheel')), 50)
    }))
  }
})

describe('wheel', options, () => {
  const text = Array.from({ length: 80 }, (_, i) => `w${i} text\n`).join('\n') + '\n```\ncode\n```\n'
  const older = text.replace('w3 ', `${long}\n\nw3 `)
  /** Turns the wheel over an element, and tells whether the page moves the text itself. */
  const turn = ({ page }, { selector, ...init }) => page.evaluate(([selector, init]) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const event = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true, ...init })
    ;(selector ? element.querySelector(selector) : element).dispatchEvent(event)
    return event.defaultPrevented
  }, [selector, init])
  const reaches = ({ page }, top) => page.waitForFunction((top) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    return element.scrollTop === top
  }, top)

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: both sides are moved together, without the extension`, inDiff(older, text, async ({ original, modified }) => {
      const watch = ({ page }) => page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        window.tops = new Set()
        const look = () => {
          window.tops.add(element.scrollTop)
          requestAnimationFrame(look)
        }
        look()
      })
      let top = 0
      for (const [side, other] of [[modified, original], [original, modified]]) {
        await watch(other)
        await side.page.mouse.move(300, 200)
        // Nobody carries the messages of the extension meanwhile
        for (let i = 0; i < 3; i++) await side.page.mouse.wheel(0, 100)
        top += 300
        await Promise.all([reaches(side, top), reaches(other, top)])
        const steps = await other.page.evaluate(() => [...window.tops])
        assert.ok(steps.length > 3, `it is moved bit by bit: ${steps}`)
        assert.deepEqual(steps, [...steps].sort((a, b) => a - b), 'and never back')
      }
      await modified.page.mouse.wheel(0, -5000)
      await Promise.all([reaches(original, 0), reaches(modified, 0)])
    }, { mode }, [], true))

    test(`${mode}: the browser keeps what is not for both texts`, inDiff(older, text, async ({ modified }) => {
      assert.equal(await turn(modified, {}), true)
      assert.equal(await turn(modified, { ctrlKey: true }), false, 'zoom')
      assert.equal(await turn(modified, { shiftKey: true }), false, 'to the side')
      assert.equal(await turn(modified, { deltaX: 200 }), false, 'to the side')
      const selector = `.vditor-${mode}__preview`
      assert.equal(await turn(modified, { selector }), true)
      // A block that is scrolled by itself, until its end
      await modified.page.evaluate((selector) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const block = element.querySelector(selector)
        block.style.cssText = 'display: block; height: 20px; overflow-y: auto'
        block.append(Object.assign(document.createElement('div'), { style: 'height: 200px' }))
      }, selector)
      assert.equal(await turn(modified, { selector }), false)
      assert.equal(await turn(modified, { selector, deltaY: -100 }), true, 'already at its start')
    }, { mode }, [], true))
  }

  test('not linked: the browser moves the text', inDiff(older, text, async ({ modified }) => {
    assert.equal(await turn(modified, {}), false)
  }))
})

describe('many spaces', options, () => {
  test('small changes do not add up', inBothModes(filler, filler, async ({ modified: { page, editor } }) => {
    /** How far the last block goes from the first one with a space of `height` before each of the others */
    const lengthWith = async (height) => {
      await page.evaluate((height) => {
        const before = Array.from({ length: 11 }, (_, i) => [2 * i + 2, height])
        window.postMessage({ command: 'diff-spaces', spaces: { before, end: 0 } }, '*')
      }, height)
      await editor.pass(300)
      return page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const [first, last] = [element.firstElementChild, element.lastElementChild].map((block) => block.getBoundingClientRect().top)
        return last - first
      })
    }
    const without = await lengthWith(0)
    for (const height of [10, 11, 12, 11.4, 10]) {
      const added = (await lengthWith(height)) - without
      assert.ok(Math.abs(added - 11 * height) <= 1.6, `${added} for 11 times ${height}`)
    }
  }))
})

describe('long file', options, () => {
  const words = Array.from({ length: 700 }, (_, i) => `word${i}`)
  const older = words.map((word) => `${word} ${'text '.repeat(12).trim()}\n`).join('\n')
  const newer = older.replace('word3 ', 'added\n\nword3 ').replace('word600 ', `${long}\n\nword600 `)
  for (const isLinked of [true, false]) {
    for (const mode of ['ir', 'wysiwyg']) {
      const how = isLinked ? 'linked' : 'through the extension'
      test(`${mode}: both sides are scrolled together while it is loaded, ${how}`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
        await Promise.all([original, modified].map(({ page }, i) => page.evaluate(([content, mode, readOnly]) => {
          document.body.removeAttribute('data-vmd-ready')
          window.postMessage({ command: 'update', type: 'init', theme: 'light', options: { mode }, content, readOnly, isInDiff: true }, '*')
        }, [i ? newer : older, mode, !i])))
        for (const { page } of [original, modified]) await page.waitForSelector('.vmd-loading', { state: 'attached' })
        await modified.page.mouse.move(300, 200)
        await modified.page.mouse.wheel(0, 700)
        await modified.page.waitForFunction(() => {
          const { currentMode, [currentMode]: { element } } = window.vditor.vditor
          return element.scrollTop === 700
        })
        if (isLinked) {
          await original.page.waitForFunction(() => {
            const { currentMode, [currentMode]: { element } } = window.vditor.vditor
            return element.scrollTop === 700 && !!document.querySelector('.vmd-loading')
          })
        }
        const watch = ({ page }) => page.evaluate(() => {
          const { currentMode, [currentMode]: { element } } = window.vditor.vditor
          window.lowest = Infinity
          const look = () => {
            window.lowest = Math.min(window.lowest, element.scrollTop)
            requestAnimationFrame(look)
          }
          look()
        })
        if (isLinked) await watch(original)
        await watch(modified)
        await settle()
        for (const { page } of [original, modified]) await page.waitForSelector('body[data-vmd-ready]')
        await settle()
        assert.deepEqual([await scrollOf(original), await scrollOf(modified)], [700, 700])
        await checkAligned(['word2', 'word3', 'word599', 'word600', 'word699'])
        // Neither has gone back to the start
        assert.equal(await modified.page.evaluate(() => window.lowest), 700)
        if (isLinked) assert.equal(await original.page.evaluate(() => window.lowest), 700)
      }, { mode }, [], isLinked))
    }
  }
})
