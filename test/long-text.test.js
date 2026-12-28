// In a long text, only what changes is turned into markdown: see convert-changed.ts and
// prepare-change.ts in media-src/src
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const range = (count, write) => Array.from({ length: count }, (_, i) => write(i)).join('\n')
/** Something of everything, with what depends on the blocks around. The empty lines are those of Lute, see empty-lines.test.js. */
const section = (i) => `
## Section ${i}

Text ${i} with **bold**, \`code\`, [a link](http://a.b/${i}) and <b>html</b>,
on two lines.

- item ${i}

- [ ] task ${i}

  > quote ${i} in an item
  >
  > > nested ${i}

- last ${i}

1. first ${i}
2. second ${i}
   - under ${i}

| Name ${i} | Value |
| --- | ---: |
| cell ${i} | $x_${i}$ |

> quote ${i}
>
> again

\`\`\`js
const code${i} = 1

more()
\`\`\`

<details>
<summary>Title ${i}</summary>

hidden ${i}

</details>

***

End ${i}.
`
const sections = (count) => `start\n${Array.from({ length: count }, (_, i) => section(i)).join('')}`
const longText = sections(60)
const methods = { ir: 'VditorIRDOM2Md', wysiwyg: 'VditorDOM2Md' }

/** Runs in the page first: notes how much is converted, and how long each part is. */
const watchLute = () => {
  let lute
  window.converted = []
  window.refreshed = []
  Object.defineProperty(window, 'Lute', {
    get: () => lute,
    set(value) {
      lute = value
      const create = value.New
      value.New = () => {
        const created = create()
        const watched = {
          VditorIRDOM2Md: window.converted, VditorDOM2Md: window.converted,
          SpinVditorIRDOM: window.refreshed, SpinVditorDOM: window.refreshed,
        }
        for (const [name, lengths] of Object.entries(watched)) {
          const convert = created[name]
          created[name] = (html) => {
            lengths.push(html.length)
            return convert.call(created, html)
          }
        }
        return created
      }
    },
  })
}

/** What is saved, and what it is when all is converted at once */
const convertBoth = ({ page }, mode) => page.evaluate(([mode, name]) => {
  const { [mode]: { element }, lute } = window.vditor.vditor
  const html = element.innerHTML
  const isAlone = html.replace(/^<(\w+)/, '<$1 data-x="1"')
  return { saved: lute[name](html), expected: lute[name](isAlone) }
}, [mode, methods[mode]])

const countConverted = ({ page }) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const lengths = window.converted.splice(0)
  return { share: lengths.reduce((sum, length) => sum + length, 0) / element.innerHTML.length, longest: Math.max(0, ...lengths) }
})

/** Waits until there is nothing more to convert beforehand. */
const waitForPrepared = ({ page }, name) => page.waitForFunction((name) => {
  const { length } = window[name]
  const isDone = length > 1 && length === window.before
  window.before = length
  return isDone
}, name, { polling: 1500 })

const inBothModes = (name, markdown, check) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, inEditor(markdown, (editor) => check(editor, mode), { options: { mode }, beforeLoad: watchLute }))
  }
}

// Few at once: each one takes a lot of the time of the machine
describe('long text', { ...options, concurrency: 4 }, () => {
  inBothModes('only what changes is converted', longText, async (editor, mode) => {
    await editor.placeCaretAfter('Text 30')
    await editor.type('a')
    await editor.lastEdit()
    await countConverted(editor)
    await editor.type('b')
    assert.match(await editor.lastEdit(), /Text 30ab with/)
    const { share } = await countConverted(editor)
    assert.ok(share < 0.1, String(share))
    const { saved, expected } = await convertBoth(editor, mode)
    assert.equal(saved, expected)
  })

  inBothModes('the first conversion is done beforehand, a little at a time', longText, async (editor, mode) => {
    const { page } = editor
    await page.waitForFunction(() => !document.querySelector('.vmd-loading'))
    await page.locator('.vditor-reset:visible h2').first().click()
    await waitForPrepared(editor, 'converted')
    const { longest } = await countConverted(editor)
    const { length } = await page.evaluate((mode) => window.vditor.vditor[mode].element.innerHTML, mode)
    assert.ok(longest < length / 3, `${longest} of ${length}`)
    await editor.placeCaretAfter('Text 30')
    await editor.type('a')
    assert.match(await editor.lastEdit(), /Text 30a with/)
    const { share } = await countConverted(editor)
    assert.ok(share < 0.1, String(share))
    const { saved, expected } = await convertBoth(editor, mode)
    assert.equal(saved, expected)
  })

  inBothModes('in a diff, the first conversion does not wait for a click', longText, async (editor, mode) => {
    const { page } = editor
    await page.evaluate(([content, mode]) => {
      document.body.removeAttribute('data-vmd-ready')
      window.converted.length = 0
      window.postMessage({ command: 'update', type: 'init', theme: 'light', options: { mode }, content, isInDiff: true }, '*')
      // The other side shows its beginning
      window.postMessage({ command: 'load' }, '*')
    }, [longText, mode])
    await page.waitForSelector('body[data-vmd-ready]')
    await waitForPrepared(editor, 'converted')
    const { longest } = await countConverted(editor)
    const { length } = await page.evaluate((mode) => window.vditor.vditor[mode].element.innerHTML, mode)
    assert.ok(longest < length / 3, `${longest} of ${length}`)
    await editor.placeCaretAfter('Text 30')
    await editor.type('a')
    assert.match(await editor.lastEdit(), /Text 30a with/)
    const { share } = await countConverted(editor)
    assert.ok(share < 0.1, String(share))
  })

  // Vditor adds them at the end of the editor, and what is there cannot be told from the start
  inBothModes('the buttons for the tables are not a part of the text', `same\n\n${longText}\nsame\n`, async (editor, mode) => {
    const { page } = editor
    await page.waitForFunction(() => !document.querySelector('.vmd-loading'))
    await page.locator('.vditor-reset:visible h2').first().click()
    await waitForPrepared(editor, 'converted')
    const { longest } = await countConverted(editor)
    const { length } = await page.evaluate((mode) => window.vditor.vditor[mode].element.innerHTML, mode)
    assert.ok(longest < length / 3, `${longest} of ${length}`)
  })

  // Vditor asks for the text a while after it is created
  inBothModes('also when Vditor has converted the beginning before the rest was there', longText, async (editor, mode) => {
    const { page } = editor
    await page.waitForFunction(() => !document.querySelector('.vmd-loading'))
    await page.evaluate(([mode, name]) => {
      const { [mode]: { element }, lute } = window.vditor.vditor
      const all = [...element.childNodes]
      element.replaceChildren(...all.slice(0, 20))
      lute[name](element.innerHTML)
      element.replaceChildren(...all)
      window.converted.length = 0
    }, [mode, methods[mode]])
    await page.locator('.vditor-reset:visible h2').first().click()
    await waitForPrepared(editor, 'converted')
    await countConverted(editor)
    await editor.placeCaretAfter('Text 30')
    await editor.type('a')
    assert.match(await editor.lastEdit(), /Text 30a with/)
    const { share } = await countConverted(editor)
    assert.ok(share < 0.1, String(share))
  })

  const rows = range(300, (i) => `| row ${i} | some **text** and <b style="color:red">\`code\`</b> $x$${i % 100 ? '' : '[^1]'} |`)
  inBothModes('the rows of a table are converted beforehand', `start\n\n| Name | Text |\n| --- | --- |\n${rows}\n\n[^1]: a note\n`, async (editor, mode) => {
    const { page } = editor
    await page.locator('.vditor-reset:visible td').first().click()
    await waitForPrepared(editor, 'refreshed')
    const { longest, length } = await page.evaluate((mode) => ({
      longest: Math.max(...window.refreshed.splice(0)),
      length: window.vditor.vditor[mode].element.innerHTML.length,
    }), mode)
    assert.ok(longest < length / 10, `${longest} of ${length}`)
    await editor.placeCaretAfter('row 150')
    await editor.type('a')
    const typed = await page.evaluate(() => Math.max(...window.refreshed))
    assert.ok(typed < length / 10, `${typed} of ${length}`)
    assert.ok((await editor.lastEdit()).includes('| row 150a |'))
  })

  const changes = {
    'text in a list': ['item 3', 'a', 'Enter', 'b', 'Tab', 'c'],
    'a list that ends': ['last 3', 'Enter', 'Enter', 'a'],
    'a list after another one': ['End 3.', 'Enter', '-', 'Space', 'a'],
    'a quote in an item': ['under 3', 'Enter', '>', 'Space', 'a'],
    'nested quotes': ['nested 3', 'a', 'Enter', 'Enter', 'b'],
    'a heading': ['Section 3', 'a', 'Enter', '#', 'Space', 'b'],
    'a heading that is joined with the text before': ['Section 3', 'Home', 'Backspace', 'Backspace'],
    'a table': ['cell 3', 'Enter', 'a', 'Tab', 'b'],
    'code after a text': ['End 3.', 'Enter', '`', '`', '`', 'Enter', 'a', 'Enter', 'Enter', 'b'],
    'what follows a hidden text': ['hidden 3', 'Enter', 'Enter', 'a'],
    'several blocks deleted': ['Text 3', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Backspace', 'a'],
    'an undo': ['Text 3', 'a', 'b', 'Control+z', 'Control+y', 'c'],
    'the first block': ['start', 'Enter', 'a', 'Home', 'Backspace'],
    'the last block': ['End 11.', 'Enter', 'a', 'Enter', 'Enter', 'b'],
  }
  for (const [name, [text, ...keys]] of Object.entries(changes)) {
    inBothModes(`the same as when all is converted: ${name}`, sections(12), async (editor, mode) => {
      await editor.placeCaretAfter(text)
      for (const key of keys) {
        await editor.page.keyboard.press(key)
        const { saved, expected } = await convertBoth(editor, mode)
        assert.equal(saved, expected, key)
      }
    })
  }
})
