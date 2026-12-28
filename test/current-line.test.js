// The background of the line or of the block where the caret is, and the lines asked by an extension
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const lines = [
  '# Title', '', 'First words', '', '- one', '- two', '  - inside', '',
  '| a | b |', '| - | - |', '| c | d |', '', '```js', 'code()', '```', '',
  ...Array.from({ length: 60 }, (_, i) => [`Paragraph ${i}`, '']).flat(),
  'two lines', 'in a paragraph', '', 'Last words', '',
]
const text = lines.join('\n')
const lineOf = (words) => lines.findIndex((line) => line.includes(words))

/** The text at the height of the mark, and whether it covers this text and nothing more. Undefined without a mark. */
const markedIn = (page) => page.evaluate(() => {
  const mark = document.querySelector('.vmd-current-line > div')
  if (!mark || !mark.getClientRects().length) return undefined
  const { top, bottom, width } = mark.getBoundingClientRect()
  const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
  if (width !== view.clientWidth) return `width ${width}`
  if (currentMode === 'sv') {
    // The line in the copy that measures the source
    const y = (top + bottom) / 2 - view.getBoundingClientRect().top + view.scrollTop
    const copy = document.querySelector('.vmd-line-numbers-copy > div')
    return [...copy.children].find((line) => line.offsetTop <= y && line.offsetTop + line.offsetHeight > y)?.textContent.replace('\u200b', '')
  }
  const texts = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
  const seen = []
  while (texts.nextNode()) {
    const range = document.createRange()
    range.selectNodeContents(texts.currentNode)
    const box = range.getBoundingClientRect()
    const middle = (box.top + box.bottom) / 2
    if (!box.height || middle <= top || middle >= bottom) continue
    // What is typed may be in its own node
    const isNext = texts.currentNode.previousSibling instanceof Text
    seen.push((isNext ? '' : ' ') + texts.currentNode.data)
  }
  return seen.join('').replace(/[\s\u200b]+/g, ' ').trim()
})

/** Waits until the mark is on `expected`: it is drawn with the next image. */
const checkMark = async (page, expected, name) => {
  let marked
  for (let i = 0; i < 100; i++) {
    marked = await markedIn(page)
    if (marked === expected) return
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
  }
  assert.equal(marked, expected, name)
}

/** What the extension sends for a click on a comment. */
const goTo = (page, line) => page.evaluate((line) => window.postMessage({ command: 'go-to-line', line }, '*'), line)

const isSeen = (page) => page.evaluate(() => {
  const { top, bottom } = document.querySelector('.vmd-current-line > div').getBoundingClientRect()
  return top >= 0 && bottom <= innerHeight
})

const paragraphs = Array.from({ length: 60 }, (_, i) => [`Paragraph ${i}`, '']).flat()

describe('current line', options, () => {
  for (const mode of ['ir', 'wysiwyg']) {
    const init = { options: { mode } }

    test(`${mode}: the mark follows the caret`, inEditor(text, async (editor) => {
      const { page } = editor
      for (const [after, expected] of [['First', 'First words'], ['one', 'one'], ['two', 'two'], ['inside', 'inside'], ['c', 'c d']]) {
        await editor.placeCaretAfter(after)
        await checkMark(page, expected, after)
      }
    }, init))

    test(`${mode}: it stays on what one types, and on a new paragraph`, inEditor(text, async (editor) => {
      const { page } = editor
      await editor.placeCaretAfter('First words')
      await editor.type(' typed')
      await checkMark(page, 'First words typed')
      await page.keyboard.press('Enter')
      await checkMark(page, '')
      await editor.type('new')
      await checkMark(page, 'new')
    }, init))

    test(`${mode}: there is none while some text is selected`, inEditor(text, async (editor) => {
      const { page } = editor
      await editor.placeCaretAfter('First')
      await checkMark(page, 'First words')
      await page.keyboard.press('Shift+ArrowLeft')
      await checkMark(page, undefined)
      await page.keyboard.press('ArrowLeft')
      await checkMark(page, 'First words')
    }, init))

    for (const readOnly of [false, true]) {
      test(`${mode}${readOnly ? ', read-only' : ''}: a line asked by an extension is marked`, inEditor(text, async ({ page, markdown }) => {
        const asked = [
          ['Paragraph 40', 'Paragraph 40'], ['two', 'two'], ['inside', 'inside'], ['| c', 'c d'],
          ['in a paragraph', 'two lines in a paragraph'], ['Last words', 'Last words'], ['# Title', '# Title'],
        ]
        for (const [words, expected] of asked) {
          await goTo(page, lineOf(words))
          const shown = mode === 'wysiwyg' ? expected.replace('# ', '') : expected
          // The mark of a heading is only shown when the caret is in it
          if (words === '# Title') {
            await page.waitForFunction(() => {
              const { top, bottom } = document.querySelector('.vmd-current-line > div').getBoundingClientRect()
              const { currentMode, [currentMode]: { element } } = window.vditor.vditor
              const title = element.querySelector('h1').getBoundingClientRect()
              return Math.abs(top - title.top) < 1 && Math.abs(bottom - title.bottom) < 1
            })
          } else await checkMark(page, shown, words)
          assert.ok(await isSeen(page), words)
        }
        assert.equal(await markdown(), text)
      }, { ...init, readOnly }))
    }

    test(`${mode}: one types in the line that was asked`, inEditor(text, async (editor) => {
      await goTo(editor.page, lineOf('Paragraph 40'))
      await checkMark(editor.page, 'Paragraph 40')
      await editor.type('Z')
      assert.equal(await editor.lastEdit(), text.replace('Paragraph 40', 'ZParagraph 40'))
      await checkMark(editor.page, 'ZParagraph 40')
    }, init))

    test(`${mode}: the scroll sync does not move the mark`, inEditor(text, async (editor) => {
      const { page } = editor
      await editor.placeCaretAfter('First')
      await checkMark(page, 'First words')
      await page.evaluate((line) => window.postMessage({ command: 'show-line', line }, '*'), lineOf('Paragraph 40'))
      await page.waitForFunction((mode) => window.vditor.vditor[mode].element.scrollTop > 300, mode)
      await page.evaluate(() => window.postMessage({ command: 'show-line', line: 0 }, '*'))
      await page.waitForFunction((mode) => window.vditor.vditor[mode].element.scrollTop < 5, mode)
      await checkMark(page, 'First words')
    }, init))
  }

  test('sv: the mark follows the caret, and goes to the line that is asked', inEditor(text, async (editor) => {
    const { page } = editor
    const setCaret = (at) => page.evaluate((at) => {
      const { element } = window.vditor.vditor.sv
      element.focus()
      element.setSelectionRange(at, at)
    }, at)
    await setCaret(text.indexOf('First'))
    await checkMark(page, 'First words')
    await page.keyboard.press('ArrowDown')
    await checkMark(page, '')
    await goTo(page, lineOf('Paragraph 40'))
    await checkMark(page, 'Paragraph 40')
    assert.ok(await isSeen(page))
    await page.keyboard.press('Shift+End')
    await checkMark(page, undefined)
  }, { options: { mode: 'sv' } }))

  /** Where the marked block is in the view, under the headings that stay at the top. */
  const placeOf = (page) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
    const mark = document.querySelector('.vmd-current-line > div').getBoundingClientRect()
    const headings = document.querySelector('.vmd-sticky-headings:not([hidden])')
    const start = Math.max(view.getBoundingClientRect().top, headings ? headings.getBoundingClientRect().bottom : 0)
    const end = view.getBoundingClientRect().top + view.clientHeight
    return { fromTop: mark.top - start, fromBottom: end - mark.bottom, scrollTop: view.scrollTop }
  })
  /** Waits until the view and the mark are drawn where they must be. */
  const checkPlace = async (page, isRight, name) => {
    let place
    for (let i = 0; i < 100; i++) {
      place = await placeOf(page)
      if (isRight(place)) return place
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    }
    assert.fail(`${name}: ${JSON.stringify(place)}`)
  }
  const isClose = (value) => Math.abs(value) < 2
  const isWhole = ({ fromTop, fromBottom }) => fromTop > -2 && fromBottom > -2

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: the text only moves as much as it must to show the line`, inEditor(text, async ({ page }) => {
      await goTo(page, lineOf('Paragraph 40'))
      await checkMark(page, 'Paragraph 40')
      const below = await checkPlace(page, ({ fromBottom }) => isClose(fromBottom), 'below the view: at its bottom')

      await goTo(page, lineOf('Paragraph 38'))
      await checkMark(page, 'Paragraph 38')
      assert.equal((await checkPlace(page, isWhole, 'seen')).scrollTop, below.scrollTop, 'already seen')

      await goTo(page, lineOf('Paragraph 10'))
      await checkMark(page, 'Paragraph 10')
      await checkPlace(page, ({ fromTop }) => isClose(fromTop), 'above the view: at its top')

      // Only its first pixels are out of the view
      await page.evaluate((mode) => (window.vditor.vditor[mode].element.scrollTop += 5), mode)
      await goTo(page, lineOf('Paragraph 10'))
      await checkPlace(page, ({ fromTop }) => isClose(fromTop), 'cut: all of it is shown')
    }, { options: { mode } }))

    // Without code: its block becomes taller a little later, and the view then really moves
    test(`${mode}: the other views follow, as when the user scrolls`, inEditor(paragraphs.join('\n'), async ({ page }) => {
      const lineOf = (words) => paragraphs.indexOf(words)
      /** The line at the top that is told to the other views, if they must follow. */
      const askLine = () => page.evaluate(() => new Promise((resolve) => {
        window.sent.length = 0
        window.addEventListener('message', () => resolve(window.sent.find(({ command }) => command === 'scroll-line')?.line), { once: true })
        window.postMessage({ command: 'get-line' }, '*')
      }))
      await goTo(page, lineOf('Paragraph 40'))
      await checkMark(page, 'Paragraph 40')
      const line = await askLine()
      assert.ok(line > lineOf('Paragraph 5') && line < lineOf('Paragraph 40'), `line ${line}`)
      await goTo(page, lineOf('Paragraph 39'))
      await checkMark(page, 'Paragraph 39')
      assert.equal(await askLine(), undefined, 'nothing moved')
    }, { options: { mode } }))
  }

  const long = (count, line) => Array.from({ length: count }, (_, i) => line(i))
  const fenced = [
    '# Title', '', ...long(30, (i) => `Before ${i}\n`).join('\n').split('\n'),
    '```mermaid', 'sequenceDiagram', '  A->>B: first', '```', '', ...long(30, (i) => `Between ${i}\n`).join('\n').split('\n'),
    '```mermaid', 'sequenceDiagram', ...long(40, (i) => `  A->>B: message ${i}`), '```', '',
    '```js', ...long(120, (i) => `call(${i})`), '```', '', ...long(120, (i) => `line ${i} of a long paragraph  `), '', 'End', '',
  ]
  const at = (words) => fenced.findIndex((line) => line.includes(words))
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: a diagram is shown from its start, whatever the line in it`, inEditor(fenced.join('\n'), async ({ page }) => {
      await page.waitForFunction((mode) => window.vditor.vditor[mode].element.querySelectorAll('.language-mermaid svg').length === 2, mode)
      await goTo(page, at('A->>B: first'))
      await checkPlace(page, (place) => isWhole(place) && isClose(place.fromBottom), 'the whole diagram')
      await goTo(page, at('message 35'))
      await checkPlace(page, ({ fromTop, fromBottom }) => isClose(fromTop) && fromBottom < -100, 'the start of one that is taller than the view')
      await goTo(page, at('call(80)'))
      await checkPlace(page, ({ fromTop }) => isClose(fromTop), 'code, which scrolls in its own box')
      await goTo(page, at('sequenceDiagram'))
      await checkPlace(page, ({ fromTop }) => isClose(fromTop), 'the first one, above')
    }, { options: { mode } }))

    test(`${mode}: in a paragraph that is taller than the view, the line itself is shown`, inEditor(fenced.join('\n'), async ({ page }) => {
      const isSeen = (words) => page.waitForFunction(([mode, words]) => {
        const view = window.vditor.vditor[mode].element
        const texts = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
        while (texts.nextNode()) {
          const at = texts.currentNode.data.indexOf(words)
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(texts.currentNode, at)
          range.setEnd(texts.currentNode, at + words.length)
          const { top, bottom } = range.getBoundingClientRect()
          const { top: start } = view.getBoundingClientRect()
          return top > start && bottom <= start + view.clientHeight + 2
        }
      }, [mode, words])
      for (const words of ['line 80 of', 'line 100 of', 'line 50 of']) {
        await goTo(page, at(words))
        await isSeen(words)
      }
    }, { options: { mode } }))
  }

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: a line that is asked is lit, then has the usual background`, inEditor(text, async (editor) => {
      const { page } = editor
      const look = () => page.evaluate(() => {
        const mark = document.querySelector('.vmd-current-line > div')
        const { backgroundColor, boxShadow, borderLeftWidth, borderLeftColor } = getComputedStyle(mark)
        return { backgroundColor, isFramed: boxShadow !== 'none', bar: `${borderLeftWidth} ${borderLeftColor}` }
      })
      /** Stops the light at `time`: a slow computer would be too late to see it. */
      const stopAt = (time) => page.evaluate((time) => {
        const [flash] = document.querySelector('.vmd-current-line > div').getAnimations()
        flash.pause()
        flash.currentTime = time
      }, time)
      const isLit = () => page.evaluate(() => document.querySelector('.vmd-current-line > div').getAnimations().length > 0)
      const usual = { backgroundColor: 'rgba(128, 128, 128, 0.12)', isFramed: false, bar: '3px rgb(0, 127, 212)' }

      await page.evaluate((mode) => window.vditor.vditor[mode].element.focus(), mode)
      assert.equal(await isLit(), false, 'not for the caret alone')
      // In the same step: the light only lasts one second
      await page.evaluate((line) => new Promise((resolve) => {
        window.addEventListener('message', () => {
          document.querySelector('.vmd-current-line > div').getAnimations()[0]?.pause()
          resolve()
        }, { once: true })
        window.postMessage({ command: 'go-to-line', line }, '*')
      }), lineOf('First'))
      await checkMark(page, 'First words')
      await stopAt(100)
      const lit = await look()
      assert.equal(lit.isFramed, true)
      assert.notEqual(lit.backgroundColor, usual.backgroundColor)
      assert.equal(lit.bar, usual.bar)

      if (mode === 'sv') await stopAt(1000)
      else {
        await page.keyboard.press('ArrowRight')
        await page.waitForFunction(() => !document.querySelector('.vmd-current-line > div').getAnimations().length)
      }
      assert.deepEqual(await look(), usual)
    }, { options: { mode } }))
  }

  test('it is over the colors of a diff, even if the editor is created again', inEditor(text, async ({ page }) => {
    const isOver = () => page.evaluate(() => {
      const [mark, colors] = ['.vmd-current-line', '.vmd-diff-marks'].map((name) => document.querySelector(name).parentElement)
      return getComputedStyle(mark).zIndex === getComputedStyle(colors).zIndex
        && Boolean(colors.compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    assert.equal(await isOver(), true)
    await page.evaluate((content) => {
      document.querySelector('.vmd-diff-marks').dataset.before = ''
      window.postMessage({ command: 'update', type: 'init', theme: 'dark', options: {}, content }, '*')
    }, text)
    await page.waitForFunction(() => document.querySelector('.vmd-diff-marks:not([data-before])'))
    await page.waitForFunction(() => document.querySelector('.vmd-current-line').parentElement
      .compareDocumentPosition(document.querySelector('.vmd-diff-marks').parentElement) & Node.DOCUMENT_POSITION_PRECEDING)
    assert.equal(await isOver(), true)
  }))

  test('it goes from a mode to the other', inEditor(text, async (editor) => {
    for (const mode of ['ir', 'sv', 'wysiwyg']) {
      await editor.switchTo(mode)
      await goTo(editor.page, lineOf('Paragraph 40'))
      await checkMark(editor.page, 'Paragraph 40', mode)
    }
  }))
})
