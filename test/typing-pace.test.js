// What is done after each pause, when a file is so big that turning it into markdown takes time.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { startExtension } = require('./helpers/extension-host')
const { inBoth, inEditor, modes, options } = require('./helpers/in-editor')

const note = '/project/note.md'

describe('extension', () => {
  for (const entryPoint of ['explorerMenu', 'openWith']) {
    test(`${entryPoint}: what is sent when leaving the editor is kept`, async () => {
      const host = startExtension()
      const panel = await host.open[entryPoint](note)
      panel.active = false
      await panel.send({ command: 'edit', content: 'not typed' })
      assert.deepEqual(host.edits, [])
      await panel.send({ command: 'edit', content: 'typed', isLeaving: true })
      assert.deepEqual(host.edits, ['typed'])
    })
  }
})

describe('webview', options, () => {
  const leave = ({ page }) => page.evaluate(() => {
    window.dispatchEvent(new Event('blur'))
    return window.sent.filter((m) => m.command === 'edit')
  })

  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    test(`${mode}: what was just typed is sent when leaving`, inEditor('some text\n', async (editor) => {
      await editor.placeCaretAfter('some')
      await editor.type('Z')
      assert.deepEqual((await leave(editor)).pop(), { command: 'edit', content: 'someZ text\n', isLeaving: true })
    }, { options: { mode } }))
  }

  test('nothing is sent when nothing was typed', inEditor('* some text\n\n\n\nend\n', async (editor) => {
    for (const mode of modes) {
      await editor.switchTo(mode)
      await editor.placeCaretAfter('some')
      await editor.page.keyboard.press('ArrowRight')
      assert.deepEqual(await leave(editor), [], mode)
    }
  }))

  const big = Array.from({ length: 1500 }, (_, i) => `text **${i}** with \`code\`\n`).join('\n')
  test('the same text is only converted once', inBoth(big, async ({ page }) => {
    const [first, second, isSame] = await page.evaluate(() => {
      const { vditor } = window
      vditor.vditor[vditor.vditor.currentMode].element.querySelector('p').append('new')
      const time = (run) => {
        const start = performance.now()
        const result = run()
        return [performance.now() - start, result]
      }
      const [first, a] = time(() => vditor.getValue())
      const [second, b] = time(() => vditor.getValue())
      return [first, second, a === b && a.includes('new')]
    })
    assert.ok(isSame)
    assert.ok(second < first / 2, `${first} ms, then ${second} ms`)
  }))

  test('a text that is shown the same way is converted again', inBoth('> one\n>\n> > two\n', async (editor) => {
    const load = (content) => editor.page.evaluate((content) => window.postMessage({ command: 'update', content }, '*'), content)
    for (const text of ['> one\n>\n>> two\n', '> one\n>\n> > two\n']) {
      await load(text)
      await editor.page.waitForTimeout(100)
      assert.equal(await editor.markdown(), text)
    }
  }))

  test('the line numbers wait for a pause in a big file, then are right', inEditor(`first\n\n${big}`, async (editor) => {
    await editor.placeCaretAfter('first')
    await editor.page.keyboard.press('Enter')
    await editor.type('new')
    await editor.page.waitForFunction(() => {
      const numbers = [...document.querySelectorAll('.vmd-line-numbers-gutter > div')].map((element) => element.textContent)
      return numbers.slice(0, 4).join() === '1,3,5,7'
    }, null, { timeout: 5000 })
  }))
})
