// In a diff: paragraphs that were split or joined, and empty lines that were added or deleted.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')
const { cpuTime } = require('./helpers/time')
const { emptyLinesOf } = require('../out/empty-changes')
const { diffLines, linesOf, rangesOf } = require('../out/line-diff')
const { diffWords } = require('../out/word-diff')

const lines = (...all) => all.join('\n')
/** What the extension sends to each side. */
const rangesFor = (original, modified, side) => {
  const changes = diffLines(original, modified)
  const [a, b] = [linesOf(original), linesOf(modified)]
  return rangesOf(changes, side).map((range, i) => {
    const words = diffWords(a, b, changes[i])?.[side]
    return { ...range, ...(words && { words }), emptyLines: emptyLinesOf(a, b, changes[i], side) }
  })
}
const flip = (change) => {
  const [a, b, c, d] = change
  return [c, d, a, b]
}

const whole = 'The first part of the text is here, and the second part comes after it.'
const [A, B] = ['The first part of the text is here,', 'and the second part comes after it.']

describe('paragraphs that were split', () => {
  // Original, modified, [originalStart, originalEnd, modifiedStart, modifiedEnd], and the words that changed
  const cases = {
    'in two': [whole, lines(A, '', B), [[0, 1, 0, 3]], []],
    'with a new word': [whole, lines(A, '', `eeee ${B}`), [[0, 1, 0, 3]], ['eeee']],
    'in three': [`${whole} And this is the end of it.`, lines(A, '', B, '', 'And this is the end of it.'), [[0, 1, 0, 5]], []],
    'with a new one between': [whole, lines(A, '', 'Brand new', '', B), [[0, 1, 0, 5]], ['Brand', 'new']],
    'after a new one': [
      lines('start', '', whole, '', 'end'), lines('start', '', 'Brand new', '', A, '', `eeee ${B}`, '', 'end'),
      [[2, 2, 2, 4], [2, 3, 4, 7]], ['eeee'],
    ],
    'before a new one': [
      lines('start', '', whole, '', 'end'), lines('start', '', A, '', `eeee ${B}`, '', 'Brand new', '', 'end'),
      [[2, 3, 2, 5], [3, 3, 5, 7]], ['eeee'],
    ],
    'two that follow each other': [
      lines(whole, '', 'one two three four five six'), lines(A, '', B, '', 'one two three', '', 'four five six'),
      [[0, 1, 0, 3], [2, 3, 4, 7]], [],
    ],
    'between two of its lines': [lines(A, B), lines(A, '', B), [[1, 1, 1, 2]], []],
    'an item': [`- ${whole}`, lines(`- ${A}`, '', `  ${B}`), [[0, 1, 0, 3]], []],
  }
  for (const [name, [original, modified, expected, words]] of Object.entries(cases)) {
    test(name, () => {
      for (const [a, b, changes, side] of [[original, modified, expected, 'modified'], [modified, original, expected.map(flip), 'original']]) {
        const found = diffLines(a, b)
        assert.deepEqual(found.map((c) => [c.originalStart, c.originalEnd, c.modifiedStart, c.modifiedEnd]), changes)
        const other = side === 'original' ? 'modified' : 'original'
        const all = found.map((change) => diffWords(linesOf(a), linesOf(b), change)).filter(Boolean)
        const changed = (side) => all.flatMap((of) => of[side]).filter(({ isChanged }) => isChanged).map(({ text }) => text)
        assert.deepEqual([changed(side), changed(other)], [words, []])
      }
    })
  }

  test('not split: a real paragraph beside it, even with a few common words', () => {
    for (const added of ['Brand new', 'The other text is new and comes here', 'after it']) {
      const [first, second] = diffLines(lines('start', '', whole, '', 'end'), lines('start', '', whole.replace('first', '1st'), '', added, '', 'end'))
      assert.deepEqual([first.modifiedStart, first.modifiedEnd, second.modifiedStart, second.modifiedEnd], [2, 3, 3, 5], added)
    }
  })

  test('many paragraphs that look the same do not block', () => {
    const text = (word) => Array.from({ length: 45 }, (_, i) => `the text of this ${word} ${i} is the same as the others of this text\n`).join('\n')
    const time = cpuTime(() => diffLines(text('a'), text('b')))
    assert.ok(time < 1500, `${time} ms`)
  })
})

describe('empty lines', () => {
  // Original, modified, and the empty lines that are shown in the modified text
  const cases = {
    'two more': ['a\n\nb', 'a\n\n\n\nb', [[2, 4]]],
    'one more': ['a\n\nb', 'a\n\n\nb', [[2, 3]]],
    'before a new paragraph': ['a\n\nb', 'a\n\n\n\nnew\n\nb', [[2, 4]]],
    'after a new paragraph': ['a\n\nb', 'a\n\nnew\n\n\n\nb', [[3, 6]]],
    'the usual one, with a new paragraph': ['a\n\nb', 'a\n\nnew\n\nb', []],
    'they were already there': ['a\n\n\nb', 'a\n\nnew\n\n\nb', []],
    'the only one, under a heading': ['# a\nb', '# a\n\nb', [[1, 2]]],
    'the one that splits a paragraph': ['a\nb', 'a\n\nb', []],
    'several, that split a paragraph': ['a\nb', 'a\n\n\n\nb', [[1, 4]]],
    'at the end': ['a\n', 'a\n\n\n', [[2, 3]]],
    'only the end of the last line': ['a', 'a\n', []],
  }
  for (const [name, [original, modified, expected]] of Object.entries(cases)) {
    test(name, () => {
      const shown = (a, b, side) => rangesFor(a, b, side).flatMap(({ emptyLines }) => emptyLines.map(({ start, end }) => [start, end]))
      assert.deepEqual(shown(original, modified, 'modified'), expected)
      assert.deepEqual(shown(original, modified, 'original'), [])
      assert.deepEqual(shown(modified, original, 'original'), expected, 'deleted')
    })
  }

  test('the extension sends them to the side that has them', async () => {
    const host = startExtension()
    const panels = [
      await host.openSide(gitFile('/project/note.md', 'HEAD'), 'a\n\nb'),
      await host.openSide(file('/project/note.md'), 'a\n\n\n\nb'),
    ]
    const sent = panels.map(({ posted }) => posted.filter((m) => m.command === 'diff').pop().ranges)
    assert.deepEqual(sent, [[{ start: 2, end: 2 }], [{ start: 2, end: 4, emptyLines: [{ start: 2, end: 4 }] }]])
  })
})

describe('webview', options, () => {
  const send = async ({ page }, original, modified, side) => {
    await page.evaluate(([side, ranges]) => window.postMessage({ command: 'diff', side, ranges }, '*'),
      [side, rangesFor(original, modified, side)])
    await page.waitForTimeout(400)
  }
  /** Each mark, in order: the first word of its block, or for empty lines the blocks around and the height. */
  const look = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const blocks = [...element.querySelectorAll('h1, p, li')].filter((block) => !block.querySelector('p')).map((block) => {
      const { top, bottom } = block.getBoundingClientRect()
      return { top, bottom, name: block.innerText.replace(/[#\u200b]/g, '').trim().split(/\s/)[0] }
    })
    return [...document.querySelectorAll('.vmd-diff-marks:not([hidden]) > div')].map((mark) => {
      const { top, bottom } = mark.getBoundingClientRect()
      const type = mark.className.replace(/vmd-diff-/g, '')
      if (type === 'word' || type === 'place') return type
      if (type !== 'empty') return `${type} ${blocks.find((block) => Math.abs(block.top - top) < 1)?.name}`
      const above = blocks.findLast((block) => block.bottom <= top + 1)
      const below = blocks.find((block) => block.top > top - 1)
      const isWhole = below && Math.abs(below.top - bottom) < 1
      return `empty ${above?.name}-${below?.name} ${isWhole ? 'whole' : Math.round(bottom - top)}`
    })
  })

  // Original, modified, what is seen in the modified text, then in the original one
  const cases = {
    'paragraph split': [whole, lines(A, '', B), ['block partial The', 'block partial and'], ['block partial The']],
    'paragraph split, with a new word': [
      whole, lines(A, '', `eeee ${B}`), ['block partial The', 'block partial eeee', 'word'], ['block partial The'],
    ],
    'paragraph split between two lines': [lines(A, B), lines(A, '', B), ['block partial The', 'block partial and'], ['block partial The']],
    'paragraph split around a new one': [
      whole, lines(A, '', 'Brand new', '', B), ['block partial The', 'block Brand', 'block partial and'], ['block partial The'],
    ],
    'paragraph split after a new one': [
      whole, lines('Brand new', '', A, '', `eeee ${B}`),
      ['block Brand', 'block partial The', 'block partial eeee', 'word'], ['place', 'block partial The'],
    ],
    'new paragraphs in one of several lines, near its start and its end': [
      lines(A, `${B} And`, 'the third line has other words.'), lines(A, '', 'Brand new', '', `${B} And`, 'the third line has', '', 'Other new', '', 'other words.'),
      ['block partial The', 'block Brand', 'block partial and', 'block Other', 'block partial other'], ['block partial The'],
    ],
    'two lines of a paragraph that changed': [
      lines(A, B, 'the third line has old words.'), lines(A.replace('first', 'new'), B, 'the third line has new words.'),
      ['block partial The', 'word', 'word'], ['block partial The', 'word', 'word'],
    ],
    'empty lines only': [lines('one', '', 'two'), lines('one', '', '', '', 'two'), ['empty one-two whole'], ['place']],
    'empty lines and a new paragraph': [
      lines('one', '', 'two'), lines('one', '', '', '', 'Brand new', '', 'two'), ['block Brand', 'empty one-Brand whole'], ['place'],
    ],
    'a new paragraph, with the usual empty line': [lines('one', '', 'two'), lines('one', '', 'Brand new', '', 'two'), ['block Brand'], ['place']],
    'empty lines that the text does not show': [
      lines('- one', '  - two', '- three'), lines('- one', '', '', '  - two', '- three'), undefined, ['place'],
    ],
    'empty line in some code': [lines('```', 'one', 'two', '```'), lines('```', 'one', '', '', 'two', '```'), ['block undefined'], ['block undefined', 'place']],
  }
  for (const mode of ['ir', 'wysiwyg']) {
    for (const [name, [original, modified, inModified, inOriginal]] of Object.entries(cases)) {
      const [a, b] = [original, modified].map((text) => lines('# start', '', text, '', 'end', ''))
      for (const [side, text, expected] of [['modified', b, inModified], ['original', a, inOriginal]]) {
        test(`${mode}: ${name}: ${side}`, inEditor(text, async (editor) => {
          await editor.switchTo(mode)
          await send(editor, a, b, side)
          const marks = await look(editor)
          if (expected) assert.deepEqual(marks, expected)
          else assert.match(marks.join(), /^empty one-two (whole|4)$/)
          assert.equal(await editor.markdown(), text)
          // The same text, deleted instead of added
          await send(editor, b, a, side === 'modified' ? 'original' : 'modified')
          assert.deepEqual(await look(editor), marks)
        }))
      }
    }

    test(`${mode}: empty lines at the end, and the buttons go to them`, inEditor('one\n\ntwo\n\n\n', async (editor) => {
      await editor.switchTo(mode)
      await send(editor, 'one\n\ntwo\n', 'one\n\ntwo\n\n\n', 'modified')
      assert.deepEqual(await look(editor), ['empty two-undefined 4'])
      await editor.page.locator('button[data-type="next-change"]').click()
      await editor.page.waitForTimeout(150)
      assert.equal(await editor.page.locator('.vmd-diff-current').count(), 1)
    }))
  }

  test('sv: the lines are marked', inEditor(lines(A, '', `eeee ${B}`, '', '', '', 'end', ''), async (editor) => {
    const text = await editor.markdown()
    await editor.switchTo('sv')
    const height = async (original) => {
      await send(editor, original, text, 'modified')
      // All at once: the marks may be drawn again in between
      const heights = await editor.page.evaluate(() =>
        [...document.querySelectorAll('.vmd-diff-marks > .vmd-diff-block')].map((mark) => mark.getBoundingClientRect().height))
      assert.equal(heights.length, 1)
      return heights[0]
    }
    const [split, empty] = [await height(lines(whole, '', '', '', 'end', '')), await height(lines(A, '', `eeee ${B}`, '', 'end', ''))]
    assert.ok(empty > 20 && Math.abs(split / empty - 1.5) < 0.1, `3 lines: ${split}, 2 lines: ${empty}`)
    assert.equal(await editor.markdown(), text)
  }))

  // Until the extension has compared the new text, what is on the screen must already be right
  for (const mode of ['ir', 'wysiwyg']) {
    const older = lines('one', '', whole, '', 'two', '', 'old text here', '', 'end', '')
    const newer = older.replace('old text here', 'new text here')
    const marked = 'block partial new'
    /** Opens `newer` in a diff with `older`: nothing answers to what is typed. */
    const whileWaiting = (check) => inEditor(newer, async (editor) => {
      await editor.switchTo(mode)
      const send = (text) => editor.page.evaluate(([ranges, lineCount]) =>
        window.postMessage({ command: 'diff', side: 'modified', ranges, lineCount }, '*'), [rangesFor(older, text, 'modified'), text.split('\n').length])
      await send(newer)
      await editor.page.waitForTimeout(400)
      assert.deepEqual(await look(editor), [marked, 'word'])
      await check(editor, send)
    })

    test(`${mode}: Enter in a paragraph: both parts are marked before the text is compared`, whileWaiting(async (editor, send) => {
      await editor.placeCaretAfter(A)
      await editor.page.keyboard.press('Enter')
      const expected = ['block partial The', 'block partial and', marked, 'word']
      const sorted = async () => (await look(editor)).sort()
      await editor.page.waitForTimeout(60)
      assert.deepEqual(await sorted(), [...expected].sort(), 'at once')
      await editor.page.waitForTimeout(1000)
      assert.deepEqual(await sorted(), [...expected].sort(), 'after the pause')
      // Longer than what is typed is kept
      await editor.page.waitForTimeout(3200)
      assert.deepEqual(await sorted(), [...expected].sort(), 'much later')
      await send(await editor.markdown())
      await editor.page.waitForTimeout(400)
      assert.deepEqual(await look(editor), expected, 'once compared')
    }))

    test(`${mode}: a word then Enter: only the word is dark`, whileWaiting(async (editor) => {
      await editor.placeCaretAfter(A)
      await editor.type(' eeee')
      await editor.page.keyboard.press('Enter')
      await editor.page.waitForTimeout(1000)
      assert.deepEqual((await look(editor)).sort(), ['block partial The', 'block partial and', marked, 'word', 'word'].sort())
    }))

    test(`${mode}: lines added above: the marks stay on their blocks`, whileWaiting(async (editor, send) => {
      await editor.placeCaretAfter('one')
      for (let i = 0; i < 3; i++) await editor.page.keyboard.press('Enter')
      await editor.type('more')
      await editor.page.waitForTimeout(1000)
      const names = (await look(editor)).filter((mark) => /^block/.test(mark))
      assert.ok(names.includes(marked), names.join())
      // And on the paragraphs that were just added, empty or not
      for (const name of names) assert.match(name, /^block partial new$|^block (partial )?(more)?$/)
      // The answer to what was typed before: its lines are not those of the text either
      await send(newer)
      await editor.page.waitForTimeout(400)
      assert.deepEqual((await look(editor)).filter((mark) => /^block/.test(mark)), names)
    }))

    const paragraph = ['The old line is the first one,', 'the second line follows it here,', 'and the third old line ends the text.']
    for (const [name, count, expected] of [['one', 1, ['new']], ['two', 2, ['new', 'new']]]) {
      const text = (changed) => lines('start', '', ...paragraph.map((line, i) => (i % 2 ? line : line.replace('old', i / 2 < changed ? 'new' : 'old'))), '', 'end', '')
      test(`${mode}: a word typed in a paragraph where ${name} of its lines changed: the others stay pale`, inEditor(text(count), async (editor) => {
        await editor.switchTo(mode)
        const { page } = editor
        const send = (now) => page.evaluate(([ranges, lineCount]) =>
          window.postMessage({ command: 'diff', side: 'modified', ranges, lineCount }, '*'), [rangesFor(text(0), now, 'modified'), now.split('\n').length])
        /** The words under each dark mark. */
        const dark = async () => {
          await page.waitForTimeout(400)
          return page.evaluate(() => {
            const { currentMode, [currentMode]: { element } } = window.vditor.vditor
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
            const words = []
            while (walker.nextNode()) {
              for (const { 0: text, index } of walker.currentNode.data.matchAll(/[\p{L}\p{N}]+/gu)) {
                const range = document.createRange()
                range.setStart(walker.currentNode, index)
                range.setEnd(walker.currentNode, index + text.length)
                const { left, right, top, bottom } = range.getBoundingClientRect()
                words.push({ text, x: (left + right) / 2, y: (top + bottom) / 2 })
              }
            }
            return [...document.querySelectorAll('.vmd-diff-marks:not([hidden]) > .vmd-diff-word')].map((mark) => {
              const { left, right, top, bottom } = mark.getBoundingClientRect()
              return words.filter(({ x, y }) => x > left && x < right && y > top && y < bottom).map(({ text }) => text).join(' ')
            }).sort()
          })
        }
        await send(text(count))
        assert.deepEqual(await dark(), expected)
        await editor.placeCaretAfter('second')
        await editor.type(' typed')
        assert.deepEqual(await dark(), [...expected, 'typed'].sort(), 'before the text is compared')
        assert.deepEqual((await look(editor)).filter((mark) => /^block/.test(mark)), ['block partial The'])
        await send(await editor.markdown())
        assert.deepEqual(await dark(), [...expected, 'typed'].sort(), 'once compared')
      }))
    }

    test(`${mode}: Enter at the end of a paragraph does not mark it`, whileWaiting(async (editor) => {
      await editor.placeCaretAfter('two')
      await editor.page.keyboard.press('Enter')
      await editor.page.waitForTimeout(1000)
      const marks = await look(editor)
      assert.ok(marks.includes(marked) && !marks.some((mark) => / two$/.test(mark)), marks.join())
    }))
  }

  test('the marks follow what is typed and the mode', inEditor(lines('one', '', '', '', 'two', '', 'end', ''), async (editor) => {
    const original = lines('one', '', 'two', '', 'end', '')
    for (const mode of ['ir', 'wysiwyg', 'sv', 'ir']) {
      await editor.switchTo(mode)
      if (mode !== 'sv') {
        await editor.placeCaretAfter('end')
        await editor.type('Z')
        await editor.lastEdit()
      }
      const text = await editor.markdown()
      assert.match(text, /^one\n\n\n\ntwo\n\nendZ+\n$/, mode)
      await send(editor, original, text, 'modified')
      if (mode === 'sv') assert.equal(await editor.page.locator('.vmd-diff-marks > .vmd-diff-block').count(), 2)
      else assert.ok((await look(editor)).includes('empty one-two whole'), mode)
    }
  }))
})
