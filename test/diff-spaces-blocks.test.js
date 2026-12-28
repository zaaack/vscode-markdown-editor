// The two sides of a diff at the same height: blocks that open, and the source of the one with the caret.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { filler, inBothModes, inDiff, lines, long } = require('./helpers/in-diff')
const { options } = require('./helpers/in-editor')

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
