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

  test('opening a block or folding a section does not convert the text again', inBoth(`<details>\n<summary>title</summary>\n\ninside\n\n</details>\n\n\`\`\`js\ncode\n\`\`\`\n\na $x$ formula\n\n${big}`, async (editor) => {
    // Counted, as the time depends on the computer: the blocks are only read, and their state written
    // with JSON.stringify, when something has to be converted
    const convert = () => editor.page.evaluate(() => {
      const { stringify } = JSON
      let count = 0
      JSON.stringify = (...args) => {
        count++
        return stringify(...args)
      }
      try {
        return [window.vditor.getValue(), count]
      } finally {
        JSON.stringify = stringify
      }
    })
    // In ir mode, the first click adds the buttons of the tables to the page
    await editor.page.locator('p:visible').last().click()
    await editor.page.waitForTimeout(100)
    await editor.page.evaluate(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.querySelectorAll('p')[5].append('new'))
    const [text, count] = await convert()
    assert.ok(text.includes('new'))
    assert.ok(count > 0, 'a change is converted')
    for (const target of ['[data-html-part="head"]', '[data-type="code-block"] > pre:last-of-type', 'p .katex']) {
      await editor.page.locator(target).locator('visible=true').first().click()
      await editor.page.waitForTimeout(100)
      assert.deepEqual(await convert(), [text, 0], target)
    }
  }))

  // What is only the state of the page when it is in a tag, and text everywhere else
  const words = ['class="vditor-ir__node--expand"', ' vditor-ir__node--expand', ' data-html-open=""', ' data-vmd-alert="tip"', ' style="display: block"']
  test('words that look like the state of the page are saved', inBoth('some text\n\n`code`\n', async (editor) => {
    for (const place of ['some', 'code']) {
      for (const word of words) {
        const change = (text) => editor.page.evaluate(([place, text]) => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          const find = (selector) => [...view.querySelectorAll(selector)].find((element) => element.textContent.includes(place))
          const target = find(place === 'code' ? 'code' : 'p')
          target.textContent = `${place}${text}`
          return window.vditor.getValue()
        }, [place, text])
        const text = await change(word)
        assert.ok(text.replace(/\\/g, '').includes(place + word), `${word}: ${text}`)
        const without = await change('')
        assert.ok(!without.includes(word.trim()), `${word}: ${without}`)
      }
    }
  }))

  test('a text that is shown the same way is converted again', inBoth('> one\n>\n> > two\n', async (editor) => {
    const load = (content) => editor.page.evaluate((content) => window.postMessage({ command: 'update', content }, '*'), content)
    for (const text of ['> one\n>\n>> two\n', '> one\n>\n> > two\n']) {
      await load(text)
      await editor.page.waitForTimeout(100)
      assert.equal(await editor.markdown(), text)
    }
  }))

  test('the line numbers wait for a pause in a big file, then are right', inBoth(`first\n\n${big}`, async (editor) => {
    await editor.placeCaretAfter('first')
    await editor.page.keyboard.press('Enter')
    await editor.type('new')
    await editor.page.waitForFunction(() => {
      const numbers = [...document.querySelectorAll('.vmd-line-numbers-gutter > div')].map((element) => element.textContent)
      return numbers.slice(0, 4).join() === '1,3,5,7'
    }, null, { timeout: 5000 })
  }))
})
