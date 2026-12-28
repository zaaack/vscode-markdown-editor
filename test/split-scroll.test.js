// The two sides of the split view show the same text, and the place is kept between modes.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { options, withClock: { inEditor } } = require('./helpers/in-editor')

const repeat = (count, text) => Array.from({ length: count }, (_, i) => text(i)).join('\n')
/** Blocks that do not have the same height on both sides. No line is wrapped. */
const blocks = [
  '```js\n' + repeat(25, (i) => `const v${i} = ${i}`) + '\n```',
  '<!--\n' + repeat(20, () => 'hidden comment') + '\n-->',
  repeat(20, (i) => `line ${i} of a paragraph`),
  '| a  | b |\n| -- | - |\n' + repeat(15, (i) => `| ${i + 10} | x |`),
  '<details><summary>Fold</summary>\n\n' + repeat(10, () => 'folded text\n') + '\n</details>',
  '- a\n- b\n  - c\n- d',
  '> quote with **bold**, `<br>` and [a link](https://example.com)\n\n$$\nx^2\n$$\n\n---',
]
const markdown = repeat(21, (i) => `## Section ${i + 1}\n\n${blocks[i % blocks.length]}\n`)

const lineHeight = 22
const padding = 10

/** Opens the split view and waits for the preview. */
const inSplit = (content, check) =>
  inEditor(content, async (editor) => {
    await editor.page.setViewportSize({ width: 1400, height: 900 })
    await editor.switchTo('sv')
    await previewShows(editor, 'h2')
    await check(editor)
  })
const previewShows = async (editor, selector) => {
  await editor.page.waitForFunction(
    (selector) => window.vditor.vditor.preview.previewElement.querySelector(selector),
    selector
  )
  await settle(editor)
}
/** Long enough for the scroll events and what they start. */
const settle = (editor) => editor.pass(250)

const scrollTo = async (editor, side, top) => {
  await editor.page.evaluate(
    ([side, top]) => {
      const { element } = window.vditor.vditor[side]
      element.scrollTop = top < 0 ? element.scrollHeight : top
    },
    [side, top]
  )
  await settle(editor)
}
const positions = ({ page }) =>
  page.evaluate(() => {
    const read = ({ element }) => ({
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    })
    const { sv, preview } = window.vditor.vditor
    return { source: read(sv), preview: read(preview) }
  })
/** Where the heading `name` is on each side, from the top of the view. */
const placesOf = async ({ page }, name) => {
  const { line, scrolled, ...places } = await page.evaluate((name) => {
    const { sv, preview } = window.vditor.vditor
    const heading = [...preview.previewElement.querySelectorAll('h2')].find((h) => h.textContent === name)
    return {
      line: sv.element.value.split('\n').indexOf(`## ${name}`),
      scrolled: sv.element.scrollTop,
      height: sv.element.clientHeight,
      preview: heading.getBoundingClientRect().top - preview.element.getBoundingClientRect().top,
    }
  }, name)
  return { ...places, source: padding + line * lineHeight - scrolled }
}
const lineOf = (name) => markdown.split('\n').indexOf(`## ${name}`)
/** Less than a line apart: a pixel of the preview may stand for several hidden lines. */
const sameLine = ({ source, preview }, message) =>
  assert.ok(Math.abs(source - preview) < lineHeight, `${message}: ${source} in the source, ${preview} in the preview`)

describe('split view', options, () => {
  test('the test document is not reformatted, its lines are known', inSplit(markdown, async (editor) => {
    assert.equal(await editor.markdown(), markdown)
  }))

  test('the preview follows the source', inSplit(markdown, async (editor) => {
    for (let i = 5; i <= 18; i++) {
      const name = `Section ${i}`
      const { height } = await placesOf(editor, name)
      await scrollTo(editor, 'sv', padding + lineOf(name) * lineHeight - height / 3)
      sameLine(await placesOf(editor, name), name)
    }
  }))

  test('the source follows the preview', inSplit(markdown, async (editor) => {
    for (let i = 5; i <= 18; i++) {
      const name = `Section ${i}`
      const { height, preview } = await placesOf(editor, name)
      const { top } = (await positions(editor)).preview
      await scrollTo(editor, 'preview', top + preview - height / 3)
      sameLine(await placesOf(editor, name), name)
    }
  }))

  test('both sides reach the top and the bottom together', inSplit(markdown, async (editor) => {
    for (const side of ['sv', 'preview']) {
      await scrollTo(editor, side, -1)
      const { source, preview } = await positions(editor)
      assert.ok(source.max - source.top < 2, `source at the bottom, from ${side}`)
      assert.ok(preview.max - preview.top < 2, `preview at the bottom, from ${side}`)
      await scrollTo(editor, side, 0)
      const top = await positions(editor)
      assert.deepEqual([top.source.top, top.preview.top], [0, 0], `top, from ${side}`)
    }
  }))

  test('the side that is scrolled is not moved back', inSplit(markdown, async (editor) => {
    for (const [side, name] of [['sv', 'source'], ['preview', 'preview']]) {
      for (const top of [300, 1234, 2500, 777]) {
        await scrollTo(editor, side, top)
        assert.equal((await positions(editor))[name].top, top)
      }
    }
  }))

  test('the preview is aligned again after typing', inSplit(markdown, async (editor) => {
    await editor.placeCaretAfter('## Section 10')
    const { height } = await placesOf(editor, 'Section 12')
    await scrollTo(editor, 'sv', padding + lineOf('Section 12') * lineHeight - height / 2)
    await editor.type('\n\n## Added\n\n- x\ny\nz')
    await previewShows(editor, '#Added, h2:nth-of-type(22)')
    const { source } = await positions(editor)
    const added = await placesOf(editor, 'Section 11')
    await scrollTo(editor, 'sv', source.top + added.source - height / 3)
    sameLine(await placesOf(editor, 'Section 11'), 'Section 11')
  }))

  test('the preview is aligned again when its content changes of height', inSplit(markdown, async (editor) => {
    const { height } = await placesOf(editor, 'Section 9')
    await scrollTo(editor, 'sv', padding + lineOf('Section 9') * lineHeight - height / 3)
    const before = (await positions(editor)).source.top
    // Like an image that finishes loading
    await editor.page.evaluate(() => {
      window.vditor.vditor.preview.previewElement.querySelector('pre').style.height = '1500px'
    })
    await settle(editor)
    sameLine(await placesOf(editor, 'Section 9'), 'Section 9')
    assert.equal((await positions(editor)).source.top, before)
  }))
})

describe('place kept between the modes', options, () => {
  /** Line of the heading that is the closest to the top of the view. */
  const headingAtTop = ({ page }) =>
    page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      if (currentMode === 'sv') {
        const line = Math.round((element.scrollTop - 10) / 22)
        return element.value.split('\n')[line]
      }
      const top = element.getBoundingClientRect().top
      const distance = (h) => Math.abs(h.getBoundingClientRect().top - top)
      const [closest] = [...element.querySelectorAll('h2')].sort((a, b) => distance(a) - distance(b))
      return distance(closest) < 25 ? closest.textContent.trim() : `nothing closer than ${distance(closest)}`
    })

  test('from ir to sv, wysiwyg and back, with typing', inEditor(markdown, async (editor) => {
    await editor.page.setViewportSize({ width: 1400, height: 900 })
    // The code blocks change of height once they are highlighted
    await settle(editor)
    await editor.page.evaluate(() => {
      const { element } = window.vditor.vditor.ir
      const heading = [...element.querySelectorAll('h2')].find((h) => h.textContent.includes('Section 10'))
      element.scrollTop += heading.getBoundingClientRect().top - element.getBoundingClientRect().top
    })
    for (const mode of ['sv', 'wysiwyg', 'sv', 'ir', 'wysiwyg', 'ir']) {
      await editor.switchTo(mode)
      await settle(editor)
      assert.match(await headingAtTop(editor), /^(## )?Section 10$/, mode)
      if (mode !== 'sv') continue
      await previewShows(editor, 'h2')
      const { preview, height } = await placesOf(editor, 'Section 10')
      assert.ok(preview >= 0 && preview < height, `the preview shows the heading, at ${preview}`)
      await editor.type('Z')
      assert.ok((await editor.markdown()).includes('Z## Section 10'), 'the caret is at the top of the view')
      await editor.page.keyboard.press('Backspace')
      assert.equal(await editor.markdown(), markdown)
    }
  }))

  test('the top stays the top', inEditor(markdown, async (editor) => {
    for (const mode of ['sv', 'wysiwyg', 'ir']) {
      await editor.switchTo(mode)
      await settle(editor)
      const top = await editor.page.evaluate((mode) => window.vditor.vditor[mode].element.scrollTop, mode)
      assert.equal(top, 0, mode)
    }
  }))
})

describe('reading position of the file', options, () => {
  const scrollTopOf = ({ page }, mode) =>
    page.evaluate((mode) => window.vditor.vditor[mode].element.scrollTop, mode)
  const lastSaved = ({ page }) =>
    page.evaluate(() => window.sent.filter((m) => m.command === 'scroll').pop()?.top)

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: is saved`, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await settle(editor)
      await scrollTo(editor, mode, 1234)
      assert.equal(await lastSaved(editor), 1234)
    }))

    test(`${mode}: is found again`, inEditor(markdown, async (editor) => {
      await settle(editor)
      assert.equal(await scrollTopOf(editor, mode), 1234)
      // Nothing is sent when nothing changed
      assert.equal((await lastSaved(editor)) ?? 1234, 1234)
    }, { scrollTop: 1234, options: { mode } }))

    test(`${mode}: a new file starts at the top`, inEditor(markdown, async (editor) => {
      await settle(editor)
      assert.equal(await scrollTopOf(editor, mode), 0)
    }, { options: { mode } }))
  }

  test('sv: is saved when the preview is scrolled', inSplit(markdown, async (editor) => {
    await scrollTo(editor, 'preview', 1500)
    const top = await scrollTopOf(editor, 'sv')
    assert.ok(top > 0)
    assert.equal(await lastSaved(editor), top)
  }))

  test('sv: the first key typed does not move the view', inEditor(markdown, async (editor) => {
    await previewShows(editor, 'h2')
    await editor.type('Z')
    await settle(editor)
    assert.ok(Math.abs((await scrollTopOf(editor, 'sv')) - 1234) < lineHeight)
  }, { scrollTop: 1234, options: { mode: 'sv' } }))
})
