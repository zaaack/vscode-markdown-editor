// A long table is not converted again as a whole at each key.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const conversions = { ir: 'SpinVditorIRDOM', wysiwyg: 'SpinVditorDOM' }
const table = (rows) => ['before', '', '| Name | Some *text* |', '| :-- | --: |', ...rows, '', 'end', ''].join('\n')

/** Keeps what Vditor converts, with the result and the time. */
const record = ({ page }, name) => page.evaluate((name) => {
  const { lute } = window.vditor.vditor
  const convert = lute[name]
  window.calls = []
  lute[name] = (html) => {
    const start = performance.now()
    const result = convert(html)
    window.calls.push({ html, result, time: performance.now() - start })
    return result
  }
  /** Without what is known of the last table */
  window.convertAll = (html) => {
    convert('<table data-block="0"><thead><tr><th>other</th></tr></thead><tbody><tr><td>x</td></tr></tbody></table>')
    return convert(html)
  }
}, name)

const checkSame = async ({ page }) => {
  const calls = await page.evaluate(() => {
    // As the browser writes it: a non-breaking space may be written in two ways
    const read = (html) => Object.assign(document.createElement('template'), { innerHTML: html }).innerHTML
    return window.calls.map(({ html, result }) => ({ html, result: read(result), expected: read(window.convertAll(html)) }))
  })
  assert.ok(calls.length)
  for (const { html, result, expected } of calls) assert.equal(result, expected, html)
}

const row = (cell) => `| first | ${cell} |`
const cases = {
  text: ['one', 'two', 'three'],
  styles: ['**bold** one', '*it* `code` two', '~~no~~ three'],
  links: ['[a](http://a.b "t") one', '<http://a.b> two', '![i](a.png) three'],
  'inline html': ['<b>x</b> one', 'a<br>b two', '<!-- note --> three <u>u</u>'],
  'colors and bars': [
    '<span style="color:green">x</span> one', '<progress value="1" max="2"></progress> two', '`style="a"` three',
  ],
  'escaped bars': ['a \\| b one', '`a \\| b` two', '\\*three'],
  formulas: ['$x$ one', '$y$ two', 'three'],
  'empty cells': ['one', '', 'two', '', 'three'],
}
const definitions = '\n[ref]: http://a.b "title"\n\n[^1]: a note\n[^2]: other\n'

describe('webview', options, () => {
  for (const mode of ['ir', 'wysiwyg']) {
    const inTable = (rows, check, after = '') => inEditor(table(rows) + after, async (editor) => {
      await record(editor, conversions[mode])
      await check(editor)
    }, { options: { mode } })

    for (const [name, cells] of Object.entries({
      ...cases,
      'links to definitions': ['[a][ref] one', '[ref] two', 'three'],
      footnotes: ['a[^2] one', 'two', 'three[^1] b[^2]', 'four[^1]'],
      'same row with a footnote twice': ['a[^2] one', 'a[^2] one', 'two', 'three[^1]'],
    })) {
      test(`${mode}: same result as when all is converted: ${name}`, inTable(cells.map(row), async (editor) => {
        for (const text of ['one', 'two', 'three', 'one', 'Name']) {
          await editor.placeCaretAfter(text)
          await editor.type('ab **c** `d` | <i>e</i> [ref] \\')
          await editor.page.keyboard.press('Backspace')
          await editor.page.keyboard.press('Shift+Enter')
          await editor.type('f')
        }
        await checkSame(editor)
      }, definitions))
    }

    test(`${mode}: footnotes added and removed`, inTable(['one', 'two[^1]', 'three', 'four[^2] b[^1]'].map(row), async (editor) => {
      for (const text of ['three', 'one', 'three', 'two']) {
        await editor.placeCaretAfter(text)
        await editor.type('a[^2] b')
        for (let i = 0; i < 4; i++) await editor.page.keyboard.press('Backspace')
        await editor.type('c')
      }
      await checkSame(editor)
    }, definitions))

    test(`${mode}: rows changed without a conversion are converted with the next key`, inTable(['one', 'two', 'three'].map(row), async (editor) => {
      await editor.placeCaretAfter('one')
      await editor.type('a')
      await editor.page.evaluate(() => {
        const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
        view.querySelectorAll('td')[5].append(' **new**')
      })
      await editor.type('b')
      assert.match(await editor.page.evaluate(() => window.calls.at(-1).result), /<strong[^>]*>(<[^>]*>|\*)*new/)
      await checkSame(editor)
    }))

    test(`${mode}: a definition that changes is used in the table`, inTable(['[a][ref] one', 'two'].map(row), async (editor) => {
      await editor.placeCaretAfter('two')
      await editor.type('a')
      await editor.page.evaluate(() => {
        document.querySelectorAll('[data-type="link-ref-defs-block"]').forEach((block) => block.remove())
        window.calls = []
      })
      await editor.type('b')
      await checkSame(editor)
    }, definitions))

    test(`${mode}: only the row where one types is converted`, inTable(
      Array.from({ length: 300 }, (_, i) => `| row ${i} | some **text** and <b style="color:red">\`code\`</b> $x$${i % 100 ? '' : '[^1]'} |`), async (editor) => {
        await editor.placeCaretAfter('row 150')
        await editor.type('abcdef')
        const [first, ...next] = await editor.page.evaluate(() => window.calls.map(({ time }) => time))
        const slowest = Math.max(...next)
        assert.equal(next.length, 5)
        assert.ok(slowest < first / 2, `${slowest} ms, then ${first} ms for the whole table`)
        await checkSame(editor)
        assert.ok((await editor.lastEdit()).includes('| row 150abcdef |'))
      }, definitions))
  }
})
