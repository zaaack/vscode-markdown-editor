// The editor is only turned into markdown, which is slow in a long file, once the text has changed.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

/** Vditor writes the table in another way, and would also write other empty lines: see empty-lines.test.js. */
const text = [
  '# title', '', '', '* one **bold**', '* two `code`', '', '', '', 'middle $a^2$ and \\*stars\\*', '',
  '|a|b|', '|-|-|', '|c|d|', '', '<details>', '<summary>section</summary>', '', 'inside', '', '</details>', '',
  '```js', 'let a = 1', '```', '', '> [!NOTE]', '> quote', '', 'last', '',
].join('\n')

/** Counts how many times Lute, the converter of Vditor, gives the markdown of the editor. */
const countConversions = () => {
  window.conversions = 0
  let current
  Object.defineProperty(window, 'Lute', {
    configurable: true,
    get: () => current,
    set: (lute) => {
      const create = lute.New
      lute.New = (...args) => {
        const converter = create(...args)
        for (const name of ['VditorIRDOM2Md', 'VditorDOM2Md']) {
          const convert = converter[name]
          converter[name] = (html) => {
            window.conversions++
            return convert.call(converter, html)
          }
        }
        return converter
      }
      current = lute
    },
  })
}

const inBothModes = (name, check, markdown = text) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, inEditor(markdown, check, { options: { mode }, beforeLoad: countConversions }))
  }
}

const conversions = (page) => page.evaluate(() => window.conversions)
/** The number shown beside each block, by its first word */
const numbers = (page) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const shown = [...document.querySelectorAll('.vmd-line-numbers-gutter > div')].map((number) => {
    const { top, height } = number.getBoundingClientRect()
    return { number: +number.textContent, y: top + height / 2 }
  })
  return Object.fromEntries([...element.querySelectorAll('h1, p, li')].flatMap((block) => {
    const { top, bottom } = block.getBoundingClientRect()
    const found = shown.find(({ y }) => y >= top && y <= bottom)
    return found ? [[block.textContent.replace(/[#\s\u200b]+/g, ' ').trim().split(' ')[0], found.number]] : []
  }))
})
const waitForNumber = async (page, word, number) => {
  for (let i = 0; i < 100; i++) {
    if ((await numbers(page))[word] === number) return
    await page.waitForTimeout(30)
  }
  assert.equal((await numbers(page))[word], number)
}

describe('text of the file', options, () => {
  inBothModes('nothing is converted until the first edit', async (editor) => {
    const { page } = editor
    await waitForNumber(page, 'last', 29)
    // Vditor does it after 0.8 s
    await page.waitForTimeout(1200)
    for (const selector of ['strong', '[data-type="math-inline"]', '[data-type="code-block"] pre:last-child', 'summary', 'td']) {
      const place = page.locator(`.vditor-reset[contenteditable] ${selector}`).locator('visible=true').first()
      if (await place.count()) await place.click({ force: true })
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(100)
    }
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.waitForTimeout(700)
    assert.equal(await conversions(page), 0)
    assert.deepEqual((await editor.commands()).filter((name) => name === 'edit'), [])

    await editor.placeCaretAfter('las')
    await editor.type('Z')
    assert.match(await editor.lastEdit(), /\nlasZt\n$/)
    assert.ok(await conversions(page) > 0)
  })

  inBothModes('the numbers follow a change that is not typed', async (editor) => {
    const { page } = editor
    await waitForNumber(page, 'middle', 9)
    await editor.placeCaretAfter('one')
    await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.querySelector('li').before(Object.assign(document.createElement('li'), { innerHTML: '<p>new</p>' }))
      window.vditor.insertValue(' more')
    })
    await waitForNumber(page, 'middle', 10)
    assert.match(await editor.lastEdit(), /\n\* new\n\* one more \*\*bold/)
  })

  inBothModes('the numbers follow what is typed', async (editor) => {
    const { page } = editor
    await waitForNumber(page, 'middle', 9)
    await editor.placeCaretAfter('one')
    await page.keyboard.press('Enter')
    await editor.type('Z')
    await waitForNumber(page, 'middle', 10)
  })

  inBothModes('a change of mode is not an edit', async ({ page, commands, switchTo }) => {
    await waitForNumber(page, 'middle', 9)
    for (const mode of ['wysiwyg', 'ir', 'sv', 'ir', 'wysiwyg']) {
      if (await page.evaluate(() => window.vditor.vditor.currentMode) === mode) continue
      await switchTo(mode)
      if (mode !== 'sv') await waitForNumber(page, 'middle', 9)
    }
    // The text is already known
    await page.waitForTimeout(1200)
    assert.equal(await conversions(page), 0)
    assert.equal((await commands()).includes('edit'), false)
  })

  inBothModes('what was just typed is in the other mode, and sent', async (editor) => {
    const { page } = editor
    let word = 'last'
    for (const mode of ['ir', 'wysiwyg', 'sv', 'ir', 'wysiwyg', 'ir']) {
      if (await page.evaluate(() => window.vditor.vditor.currentMode) === mode) continue
      await editor.placeCaretAfter(word)
      await page.evaluate((mode) => {
        document.execCommand('insertText', false, 'Z')
        document.querySelector(`button[data-mode="${mode}"]`).click()
      }, mode)
      word += 'Z'
      assert.match(await editor.markdown(), new RegExp(`\\n${word}\\n$`), mode)
      assert.match(await editor.lastEdit(), new RegExp(`\\n${word}\\n$`), mode)
    }
  })

  inBothModes('a click on a mode that Vditor does not get', async (editor) => {
    const { page } = editor
    await page.evaluate(() => {
      const { currentMode, toolbar } = window.vditor.vditor
      const button = toolbar.element.querySelector(`button[data-mode="${currentMode === 'ir' ? 'wysiwyg' : 'ir'}"]`)
      button.parentElement.addEventListener('click', (event) => event.stopPropagation(), { capture: true, once: true })
      button.click()
    })
    await editor.placeCaretAfter('last')
    await editor.type('Z')
    assert.match(await editor.lastEdit(), /\nlastZ\n$/)
  })

  inBothModes('what is typed right after a click on a mode is sent', async (editor) => {
    const { page } = editor
    for (const [from, to] of [['last', 'last1'], ['last1', 'last12']]) {
      await editor.placeCaretAfter(from)
      const mode = await page.evaluate(() => window.vditor.vditor.currentMode)
      // Before anything that waits for the end of the click
      await page.evaluate((mode) => {
        document.querySelector(`button[data-mode="${mode}"]`).click()
        document.execCommand('insertText', false, window.vditor.getValue().includes('last1') ? '2' : '1')
      }, mode)
      assert.match(await editor.lastEdit(), new RegExp(`\\n${to}\\n$`))
    }
  })

  inBothModes('also when one leaves the editor at once', async (editor) => {
    await editor.placeCaretAfter('last')
    const edits = await editor.page.evaluate(async () => {
      document.querySelector(`button[data-mode="${window.vditor.vditor.currentMode}"]`).click()
      // Both events of a key: the command only has the second one
      getSelection().focusNode.parentElement.dispatchEvent(new InputEvent('beforeinput', { bubbles: true }))
      document.execCommand('insertText', false, '1')
      await new Promise((resolve) => setTimeout(resolve, 50))
      window.dispatchEvent(new Event('blur'))
      return window.sent.filter(({ command }) => command === 'edit')
    })
    assert.equal(edits.length, 1)
    assert.match(edits[0].content, /\nlast1\n$/)
  })

  inBothModes('the same text received again changes nothing', async (editor) => {
    const { page } = editor
    const isSame = (content) => page.evaluate(async (content) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const { firstElementChild } = element
      window.postMessage({ command: 'update', content }, '*')
      await new Promise((resolve) => setTimeout(resolve, 100))
      return element.firstElementChild === firstElementChild
    }, content)
    assert.equal(await isSame(text), true)
    assert.equal(await conversions(page), 0)
    assert.equal(await isSame(text.replace('last', 'new')), false)
    await waitForNumber(page, 'new', 29)
    assert.equal(await conversions(page), 0)
  })
})
