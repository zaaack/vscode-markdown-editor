// The two sides of a diff at the same height: next to a text view, while scrolling, and in long texts.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { createTextEditor, file, gitFile } = require('./helpers/extension-host')
const { filler, inBothModes, inDiff, lines, long, note, scrollOf, scrollTo } = require('./helpers/in-diff')
const { options } = require('./helpers/in-editor')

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
