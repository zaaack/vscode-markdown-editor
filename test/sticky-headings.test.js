// The headings that stay at the top of the editor, in the instant rendering and WYSIWYG modes.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { startExtension } = require('./helpers/extension-host')
const { inEditor: inRealTime, options, withClock: { inEditor } } = require('./helpers/in-editor')

const text = Array.from({ length: 12 }, (_, i) => `text ${i}\n`).join('\n')
const markdown = [
  '# Title', text, '## Part **A**', text, '### Sub `A1`', text, '### Sub A2', text,
  '## Part B', text, '# Last', text, text, '[to A2](#sub-a2)', '',
].join('\n\n')
const lineOf = (line) => markdown.split('\n').indexOf(line)
const A1 = ['Title', 'Part A', 'Sub A1']
const A2 = ['Title', 'Part A', 'Sub A2']

const settle = (editor) => editor.pass(250)
/** Runs `action` with the editor of the current mode and its heading `name`, in the page. */
const withHeading = async (editor, name, action) => {
  const result = await editor.page.evaluate(([name, action]) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const heading = [...element.children].find((h) => /^H/.test(h.tagName) && h.textContent.includes(name))
    return new Function('element', 'heading', `return ${action}`)(element, heading)
  }, [name, action])
  await settle(editor)
  return result
}
const shownIn = ({ page }) =>
  page.$$eval('.vmd-sticky-headings:not([hidden]) > div', (rows) => rows.map((row) => row.textContent))
/** From the bottom of the headings that stay to the top of the heading `name`. */
const distanceOf = (editor, name) => withHeading(editor, name, `(() => {
  const list = document.querySelector('.vmd-sticky-headings:not([hidden])')
  const top = list ? list.getBoundingClientRect().bottom : element.getBoundingClientRect().top
  return heading.getBoundingClientRect().top - top
})()`)
const isUnderHeadings = async (editor, name, shown, message = name) => {
  const distance = await distanceOf(editor, name)
  assert.ok(Math.abs(distance) < 3, `${message}: ${distance}px under the headings`)
  assert.deepEqual(await shownIn(editor), shown, message)
}
/** Scrolls past the heading `name`. */
const goInto = (editor, name) =>
  withHeading(editor, name, 'void (element.scrollTop = heading.offsetTop + 60)')
const post = async (editor, message) => {
  await editor.page.evaluate((message) => window.postMessage(message, '*'), message)
  await settle(editor)
}
/** Whether the caret can be seen under the headings. */
const isCaretVisible = ({ page }) => page.evaluate(() => {
  const list = document.querySelector('.vmd-sticky-headings:not([hidden])')
  const caret = getSelection().getRangeAt(0).getBoundingClientRect()
  return !list || caret.top >= list.getBoundingClientRect().bottom - 3
})

const inBoth = (check, init = {}, open = inEditor) => async (t) => {
  for (const mode of ['ir', 'wysiwyg']) {
    await t.test(mode, open(markdown, async (editor) => {
      await editor.page.setViewportSize({ width: 1000, height: 500 })
      await settle(editor)
      await check(editor)
    }, { ...init, options: { mode, ...init.options } }))
  }
}

describe('sticky headings', options, () => {
  test('are those of the first visible text, without their markdown', inBoth(async (editor) => {
    assert.deepEqual(await shownIn(editor), [])
    for (const [name, shown] of [
      ['Title', ['Title']], ['Part A', ['Title', 'Part A']], ['A1', A1], ['A2', A2],
      ['Part B', ['Title', 'Part B']], ['Last', ['Last']],
    ]) {
      // "Part **A**" in the instant rendering mode
      await goInto(editor, name === 'Part A' ? 'Part' : name)
      assert.deepEqual(await shownIn(editor), shown, name)
    }
    assert.equal(await editor.markdown(), markdown)
  }))

  test('no more than the setting', inBoth(async (editor) => {
    await goInto(editor, 'A2')
    assert.deepEqual(await shownIn(editor), ['Title', 'Part A'])
    await post(editor, { command: 'show-line', line: lineOf('### Sub A2') })
    await isUnderHeadings(editor, 'A2', ['Title', 'Part A'])
  }, { options: { stickyHeadings: 2 } }))

  test('turned off', inBoth(async (editor) => {
    await goInto(editor, 'A2')
    assert.deepEqual(await shownIn(editor), [])
    await post(editor, { command: 'show-line', line: lineOf('### Sub A2') })
    await isUnderHeadings(editor, 'A2', [])
  }, { options: { stickyHeadings: 0 } }))

  test('the text never goes back while scrolling down', inBoth(async (editor) => {
    const steps = await editor.page.evaluate(async () => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const list = document.querySelector('.vmd-sticky-headings')
      const steps = []
      for (let top = 0; top < element.scrollHeight - element.clientHeight; top += 7) {
        element.scrollTop = top
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        steps.push(top + (list.hidden ? 0 : list.offsetHeight))
      }
      return steps
    })
    steps.forEach((y, i) => assert.ok(!i || y >= steps[i - 1] - 1, `step ${i}: ${steps[i - 1]}, then ${y}`))
  }, {}, inRealTime))

  test('a click goes to the heading, and the caret stays', inBoth(async (editor) => {
    await editor.placeCaretAfter('text 3')
    await goInto(editor, 'A2')
    const caret = () => editor.page.evaluate(() => getSelection().anchorNode.textContent)
    const before = await caret()
    await editor.page.locator('.vmd-sticky-headings > div').nth(2).click()
    await settle(editor)
    await isUnderHeadings(editor, 'A2', ['Title', 'Part A'])
    await editor.page.locator('.vmd-sticky-headings > div').nth(1).click()
    await settle(editor)
    await isUnderHeadings(editor, 'Part', ['Title'])
    assert.equal(await caret(), before)
  }))

  test('the wheel scrolls over them', inBoth(async (editor) => {
    await goInto(editor, 'A2')
    const before = await distanceOf(editor, 'A2')
    await editor.page.locator('.vmd-sticky-headings > div').first().hover()
    const scrollTop = await withHeading(editor, 'A2', 'element.scrollTop')
    await editor.page.mouse.wheel(0, 60)
    await editor.page.waitForFunction((top) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.scrollTop === top
    }, scrollTop + 60)
    await settle(editor)
    assert.equal(await distanceOf(editor, 'A2'), before - 60)
  }))

  test('follow what is typed', inBoth(async (editor) => {
    await editor.placeCaretAfter('Sub A2')
    await goInto(editor, 'A2')
    await editor.page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const heading = [...element.querySelectorAll('h3')].pop()
      heading.lastChild.data = heading.lastChild.data.replace('A2', 'A2Z')
    })
    await settle(editor)
    assert.deepEqual(await shownIn(editor), ['Title', 'Part A', 'Sub A2Z'])
  }))

  test('are above the line of the text view, in both directions', inBoth(async (editor) => {
    for (const [line, name, shown] of [
      ['### Sub A2', 'A2', ['Title', 'Part A']], ['## Part B', 'Part B', ['Title']],
      ['### Sub `A1`', 'A1', ['Title', 'Part A']], ['# Last', 'Last', []],
    ]) {
      await post(editor, { command: 'show-line', line: lineOf(line) })
      await isUnderHeadings(editor, name, shown)
      await withHeading(editor, name, 'void (element.scrollTop += 3)')
      await post(editor, { command: 'get-line' })
      const sent = await editor.page.evaluate(() => window.sent.filter((m) => m.command === 'scroll-line').pop().line)
      assert.ok(Math.abs(sent - lineOf(line)) < 0.5, `${sent}, not ${lineOf(line)}`)
    }
  }))

  test('the place is kept between the modes, without headings in the split view', inBoth(async (editor) => {
    await post(editor, { command: 'show-line', line: lineOf('### Sub A2') })
    for (const mode of ['sv', 'ir', 'wysiwyg', 'sv', 'wysiwyg', 'ir']) {
      await editor.switchTo(mode)
      await settle(editor)
      if (mode === 'sv') assert.deepEqual(await shownIn(editor), [])
      else await isUnderHeadings(editor, 'A2', ['Title', 'Part A'], mode)
    }
  }))

  test('a link and the outline go under them', inBoth(async (editor) => {
    await editor.page.setViewportSize({ width: 1400, height: 500 })
    await editor.page.evaluate(() => {
      const editor = window.vditor.vditor
      editor.outline.toggle(editor, true)
    })
    await editor.page.locator('.vditor-outline [data-target-id]', { hasText: 'Sub A2' }).last().click()
    await settle(editor)
    await isUnderHeadings(editor, 'A2', ['Title', 'Part A'], 'outline')
    await withHeading(editor, 'Last', 'void (element.scrollTop = 1e6)')
    await editor.page.locator('.vditor-reset:visible').getByText('to A2').first().click({ modifiers: ['Control'] })
    // The browser scrolls there little by little, whatever the simulated clock
    await editor.page.waitForFunction(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const heading = [...element.children].find((h) => /^H/.test(h.tagName) && h.textContent.includes('A2'))
      const list = document.querySelector('.vmd-sticky-headings:not([hidden])')
      return list && Math.abs(heading.getBoundingClientRect().top - list.getBoundingClientRect().bottom) < 3
    })
    await settle(editor)
    await isUnderHeadings(editor, 'A2', ['Title', 'Part A'], 'link')
  }))

  test('do not hide the caret that goes up', inBoth(async (editor) => {
    await withHeading(editor, 'Last', `(() => {
      element.scrollTop = 1e6
      getSelection().collapse(element.lastElementChild.previousElementSibling.firstChild, 1)
    })()`)
    for (let i = 0; i < 70; i++) {
      await editor.page.keyboard.press('ArrowUp')
      await editor.pass(40)
      assert.ok(await isCaretVisible(editor), `after ${i + 1} times: ${await shownIn(editor)}`)
    }
  }))

  test('are under the menus of the toolbar', inBoth(async (editor) => {
    await goInto(editor, 'A2')
    const isOver = await editor.page.evaluate(() => {
      const list = document.querySelector('.vmd-sticky-headings').getBoundingClientRect()
      const panel = document.querySelector('.vditor-toolbar .vditor-hint')
      panel.style.display = 'block'
      const { left, top } = panel.getBoundingClientRect()
      return panel.contains(document.elementFromPoint(left + 5, Math.max(top, list.top) + 8))
    })
    assert.ok(isOver)
  }))
})

describe('setting of the sticky headings', () => {
  const sticky = { 'editor.stickyScroll.enabled': true, 'editor.stickyScroll.maxLineCount': 4 }
  const off = { ...sticky, 'editor.stickyScroll.enabled': false }
  const cases = [
    ['as VS Code by default', {}, sticky, 4],
    ['as VS Code, turned off', { stickyScroll: 'auto' }, off, 0],
    ['on', { stickyScroll: 'on' }, off, 4],
    ['off', { stickyScroll: 'off' }, sticky, 0],
  ]
  for (const [name, config, vscodeConfig, expected] of cases) {
    test(name, async () => {
      for (const entryPoint of ['explorerMenu', 'openWith']) {
        const panel = await startExtension({ config, vscodeConfig }).open[entryPoint]('/project/note.md')
        await panel.send({ command: 'ready' })
        assert.equal(panel.posted.find((m) => m.type === 'init').options.stickyHeadings, expected, entryPoint)
      }
    })
  }
})
