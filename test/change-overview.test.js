// The marks on the scrollbar: where the changes are in the whole text.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inEditor: inRealTime, options, withClock: { inEditor } } = require('./helpers/in-editor')

const count = 80
/** One paragraph every two lines: `p10` is on the line 20 */
const paragraphs = Array.from({ length: count }, (_, i) => `p${i} text`)
const text = paragraphs.join('\n\n') + '\n'
const at = (i) => ({ start: 2 * i, end: 2 * i + 1 })
const gone = (i) => ({ start: 2 * i, end: 2 * i })

test('the extension tells the right side where the older version has some text', async () => {
  const host = startExtension()
  const sides = [
    await host.openSide(gitFile('/project/note.md', 'HEAD'), 'same\n\nold\n\nsame too\n\ngone\n\nend'),
    await host.openSide(file('/project/note.md'), 'same\n\nnew\n\nsame too\n\nend\n\nadded'),
  ]
  const [original, modified] = sides.map(({ posted }) => posted.filter((m) => m.command === 'diff').pop())
  assert.deepEqual(modified.removed, [true, true, false])
  assert.equal(modified.ranges.length, 3)
  assert.equal(original.removed, undefined)
})

describe('marks on the scrollbar', options, () => {
  const send = async ({ page, pass }, message) => {
    await page.evaluate((message) => window.postMessage(message, '*'), message)
    await pass(400)
  }
  const sendDiff = (editor, side, ranges, removed) => send(editor, { command: 'diff', side, ranges, removed })
  const sendChanges = (editor, changes, shown) => send(editor, { command: 'file-changes', changes, shown })
  const inModes = (name, check, markdown = text, modes = ['ir', 'wysiwyg', 'sv'], run = inEditor) => {
    for (const mode of modes) {
      test(`${name}: ${mode}`, run(markdown, async (editor) => {
        await editor.switchTo(mode)
        await check(editor, mode)
      }))
    }
  }
  /** Each mark from the top: its kind, and the paragraph that is at the same place in the whole text. */
  const look = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
    const track = view.getBoundingClientRect()
    const origin = track.top - view.scrollTop
    const scale = view.clientHeight / view.scrollHeight
    let blocks
    if (currentMode === 'sv') {
      const { lineHeight, paddingTop } = getComputedStyle(view)
      const height = parseFloat(lineHeight)
      blocks = view.value.split('\n').flatMap((line, i) =>
        line ? [{ name: line.split(' ')[0], top: parseFloat(paddingTop) + i * height, height }] : [])
    } else {
      blocks = [...view.querySelectorAll(':scope > p, [data-type="html-block"]')].filter((e) => e.getClientRects().length).map((e) => {
        const { top, height } = e.getBoundingClientRect()
        const name = /<summary>(\w+)/.exec(e.textContent)?.[1] || e.textContent.replace(/\u200b/g, '').trim().split(' ')[0]
        return { name, top: top - origin, height }
      })
    }
    return [...document.querySelectorAll('.vmd-overview:not([hidden]) > div:not(.vmd-overview-thumb)')].map((mark) => {
      const rect = mark.getBoundingClientRect()
      const y = rect.top - track.top
      const distance = (block) => Math.abs((block.top + block.height / 2) * scale - (y + rect.height / 2))
      const near = blocks.reduce((a, b) => distance(b) < distance(a) ? b : a)
      const isInside = rect.top >= track.top - 0.5 && rect.bottom <= track.top + view.clientHeight + 0.5 &&
        rect.left >= track.right - 20 && rect.right <= track.right + 0.5
      return {
        kind: mark.className.replace(/vmd-overview-/g, ''), y, name: near.name, height: rect.height, isInside,
        left: rect.left, right: rect.right,
      }
    }).sort((a, b) => a.y - b.y || a.left - b.left)
  })
  const check = async (editor, expected) => {
    const found = await look(editor)
    assert.deepEqual(found.map(({ kind, name }) => `${kind} ${name}`), expected, JSON.stringify(found))
    for (const mark of found) {
      assert.ok(mark.isInside, `on the scrollbar: ${JSON.stringify(mark)}`)
      assert.ok(mark.height >= 8, `can be seen: ${JSON.stringify(mark)}`)
    }
    return found
  }

  inModes('since the last commit', async (editor) => {
    await sendChanges(editor, [{ ...at(10), kind: 'added' }, { ...at(40), kind: 'modified' }, { ...gone(60), kind: 'deleted' }])
    const found = await look(editor)
    assert.deepEqual(found.map(({ kind }) => kind), ['added', 'modified', 'deleted'])
    assert.deepEqual(found.map(({ name }) => name).slice(0, 2), ['p10', 'p40'])
    // Between p59 and p60
    assert.match(found[2].name, /^p(59|60)$/)
    assert.ok(found.every(({ isInside, height }) => isInside && height >= 8), JSON.stringify(found))
    await sendChanges(editor, [])
    await check(editor, [])
  })

  inModes('the right side of a diff: green, and red where something is missing', async (editor) => {
    await sendDiff(editor, 'modified', [at(10), gone(40)])
    const found = await look(editor)
    assert.deepEqual(found.map(({ kind }) => kind), ['added', 'deleted'])
    assert.equal(found[0].name, 'p10')
    assert.match(found[1].name, /^p(39|40)$/)
    await sendDiff(editor, 'modified')
    await check(editor, [])
  })

  inModes('what was changed is in red and in green, side by side', async (editor) => {
    await sendDiff(editor, 'modified', [at(10), at(30)], [true, false])
    const found = await check(editor, ['deleted p10', 'added p10', 'added p30'])
    const [red, green, added] = found
    assert.ok(red.left < red.right && red.right <= green.left + 0.5, JSON.stringify(found))
    assert.deepEqual([red.y, red.height], [green.y, green.height])
    assert.equal(green.left, added.left)
  })

  inModes('nothing in the left side of a diff: the other one shows all', async (editor) => {
    await sendDiff(editor, 'original', [at(10), gone(40), at(70)])
    await check(editor, [])
    // The file alone again
    await sendDiff(editor, 'original')
    await sendChanges(editor, [{ ...at(10), kind: 'added' }])
    await check(editor, ['added p10'])
  })

  inModes('the last line of the text', async (editor) => {
    await sendDiff(editor, 'modified', [at(count - 1)])
    const [mark] = await look(editor)
    assert.ok(mark.isInside && mark.height >= 8, JSON.stringify(mark))
  })

  inModes('scrolling does not move them, nor make them again', async (editor) => {
    const { page } = editor
    await sendDiff(editor, 'modified', [at(10), at(70)])
    const before = await check(editor, ['added p10', 'added p70'])
    // They are made again after the diff is received, and in sv when the preview is loaded, one second later
    await page.evaluate(() => new Promise((resolve) => {
      const settled = () => {
        observer.disconnect()
        window.firstMark = document.querySelector('.vmd-overview > div')
        resolve()
      }
      let timer = setTimeout(settled, 1500)
      const observer = new MutationObserver(() => {
        clearTimeout(timer)
        timer = setTimeout(settled, 1500)
      })
      observer.observe(document.querySelector('.vmd-overview'), { childList: true })
    }))
    for (const part of [0.3, 0.6, 1, 0]) {
      await page.evaluate((part) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.scrollTop = part * element.scrollHeight
      }, part)
      await editor.pass(100)
      const found = await check(editor, ['added p10', 'added p70'])
      assert.deepEqual(found.map(({ y }) => Math.round(y)), before.map(({ y }) => Math.round(y)))
    }
    assert.ok(await page.evaluate(() => window.firstMark.isConnected), 'the same marks')
  })

  inModes('the change where the buttons went, until one scrolls elsewhere', async (editor) => {
    const { page } = editor
    await sendDiff(editor, 'modified', [at(20), at(50)])
    const next = async () => {
      await page.keyboard.press('Alt+F5')
      await editor.pass(150)
    }
    const checkFrame = async (name) => {
      const found = await look(editor)
      const marks = found.filter(({ kind }) => kind !== 'current')
      assert.deepEqual(marks.map(({ kind, name }) => `${kind} ${name}`), ['added p20', 'added p50'])
      const [frame, ...others] = found.filter(({ kind }) => kind === 'current')
      assert.deepEqual(others, [])
      const mark = marks.find((other) => other.name === name)
      assert.ok(frame.y < mark.y && frame.y + frame.height > mark.y + mark.height && frame.left < mark.left, JSON.stringify(found))
    }
    await next()
    await checkFrame('p20')
    await next()
    await checkFrame('p50')
    await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.scrollTop = 0
    })
    await editor.pass(150)
    await check(editor, ['added p20', 'added p50'])
  })

  inModes('they follow the text when something above changes of height', async (editor) => {
    await sendDiff(editor, 'modified', [at(40)])
    const [before] = await check(editor, ['added p40'])
    await editor.page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.querySelector('p').style.height = '900px'
    })
    await editor.pass(500)
    const [after] = await check(editor, ['added p40'])
    assert.ok(after.y > before.y + 10, `${before.y} -> ${after.y}`)
  }, text, ['ir', 'wysiwyg'])

  inModes('at once where one types', async (editor) => {
    const typeAfter = async (words) => {
      await editor.placeCaretAfter(words)
      await editor.type('!')
      await editor.pass(100)
    }
    await sendChanges(editor, [])
    await typeAfter('p30 text')
    await check(editor, ['modified p30'])
    await sendDiff(editor, 'modified', [])
    await typeAfter('p50 text')
    await check(editor, ['added p50'])
  }, text, ['ir', 'wysiwyg'])

  const folded = [
    ...paragraphs.slice(0, 40), '<details>\n<summary>title</summary>\n\ninside\n\nother\n\n</details>', ...paragraphs.slice(40),
  ].join('\n\n') + '\n'
  inModes('a change in a folded section: at its title', async (editor) => {
    const line = folded.split('\n').indexOf('inside')
    await sendDiff(editor, 'modified', [{ start: line, end: line + 1 }])
    await check(editor, ['added title'])
  }, folded, ['ir', 'wysiwyg'])

  inModes('the setting of the text editor: only on the left, or only on the scrollbar', async (editor) => {
    const counts = () => editor.page.evaluate(() =>
      ['.vmd-diff-bar', '.vmd-overview:not([hidden]) > div:not(.vmd-overview-thumb)'].map((selector) => document.querySelectorAll(selector).length))
    const changes = [{ ...at(1), kind: 'modified' }]
    for (const [shown, expected] of [['all', [1, 1]], ['gutter', [1, 0]], ['overview', [0, 1]], [undefined, [1, 1]]]) {
      await sendChanges(editor, changes, shown)
      assert.deepEqual(await counts(), expected, shown)
    }
    await sendChanges(editor)
    assert.deepEqual((await counts())[1], 0)
  })

  inModes('changes that are close make a single mark', async (editor) => {
    await sendDiff(editor, 'modified', [at(10), at(11), at(12), at(40)])
    const found = await look(editor)
    assert.equal(found.length, 2, JSON.stringify(found))
    assert.ok(found[0].height > found[1].height, JSON.stringify(found))
  })

  // With the real clock. When the marks are drawn again, what one drags is at the top until the browser
  // makes the next image. With the real clock, the marks are drawn while an image is made: it is never
  // shown there. With the simulated one, they can be drawn between two images, and the test would
  // sometimes find it at the top although nobody can see it.
  inModes('what one drags in the scrollbar is seen over the marks, and follows the text', async (editor) => {
    const { page } = editor
    const thumb = () => page.evaluate(() => {
      const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
      const track = view.getBoundingClientRect()
      const all = [...document.querySelectorAll('.vmd-overview:not([hidden]) > div')]
      const last = all.at(-1)
      const rect = last?.getBoundingClientRect()
      return {
        isLast: !!last?.classList.contains('vmd-overview-thumb'),
        distance: rect && Math.abs((rect.top - track.top) / view.clientHeight - view.scrollTop / view.scrollHeight),
        alpha: last && Number(/, ([\d.]+)\)$/.exec(getComputedStyle(last).backgroundColor)?.[1] ?? 1),
        isNativeHidden: document.body.classList.contains('vmd-has-overview'),
      }
    })
    await sendDiff(editor, 'modified', [at(0), at(40)])
    for (const part of [0, 0.5, 1]) {
      await page.evaluate((part) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.scrollTop = part * element.scrollHeight
      }, part)
      await editor.pass(100)
      const { isLast, distance, alpha, isNativeHidden } = await thumb()
      assert.ok(isLast && isNativeHidden && distance < 0.01 && alpha < 0.8, JSON.stringify([part, isLast, distance, alpha]))
    }
    // Without marks, the scrollbar is the usual one
    await sendDiff(editor, 'original', [at(0)])
    assert.equal((await thumb()).isNativeHidden, false)
  }, text, undefined, inRealTime)

  inModes('the colors can be told apart, also from the scrollbar', async (editor) => {
    await sendChanges(editor, [{ ...at(10), kind: 'added' }, { ...at(40), kind: 'modified' }, { ...gone(60), kind: 'deleted' }])
    for (const isDark of [false, true]) {
      const colors = await editor.page.evaluate((isDark) => {
        document.querySelector('.vditor').classList.toggle('vditor--dark', isDark)
        return [...document.querySelectorAll('.vmd-overview > div:not(.vmd-overview-thumb)')].map((e) =>
          getComputedStyle(e).backgroundColor.match(/\d+/g).map(Number))
      }, isDark)
      colors.push([128, 128, 128])
      assert.equal(colors.length, 4)
      colors.forEach((a, i) => colors.slice(i + 1).forEach((b) =>
        assert.ok(Math.hypot(...a.map((value, k) => value - b[k])) > 80, `${a} and ${b}`)))
    }
  }, text, ['ir'])

  inModes('the mouse goes through them, and the text is left as it is', async (editor) => {
    await sendDiff(editor, 'modified', [at(10)])
    const isOver = await editor.page.evaluate(() => {
      const { left, top, width, height } = document.querySelector('.vmd-overview > div').getBoundingClientRect()
      return !!document.elementFromPoint(left + width / 2, top + height / 2).closest('.vmd-overview')
    })
    assert.equal(isOver, false)
    assert.equal(await editor.markdown(), text)
  })
})
