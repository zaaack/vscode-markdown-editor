// The empty spaces that keep the two sides of a diff at the same height. The other files
// `diff-spaces-*.test.js` have the rest: a single file would be much longer than all the others.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { filler, inBothModes, inDiff, lines, long, modeOf, note, scrollOf, scrollTo, spacesOf } = require('./helpers/in-diff')
const { inEditor, options } = require('./helpers/in-editor')
const { alignSides } = require('../out/diff-align')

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
