// A long file is loaded piece by piece, under its beginning: see media-src/src/load-text.ts
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const start = [
  '# title', '', '- one', '- two', '', 'a [link][ref] and **bold**', '', '> [!NOTE]', '> quote', '',
  '<details>', '<summary>section</summary>', '', 'inside', '', '</details>', '',
].join('\n')
const code = '```js\nlet a = 1\n\nlet b = 2\n```\n\n'
const longText = start + Array.from({ length: 900 }, (_, i) =>
  `${i % 9 ? '' : '## '}t${i} ${'word '.repeat(12)}`.trim() + '\n\n' + (i === 20 ? code : '')).join('') +
  '[ref]: https://example.com\n\nend\n'

const loading = 'body[data-vmd-beginning]:not([data-vmd-ready])'

/**
 * Runs `check` while the beginning is shown: the rest waits for the other side of the diff.
 * `prepare` runs in the page before: one function or several.
 */
const whileLoading = (name, check, { text = longText, init, prepare = () => {} } = {}) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, inEditor('short', async (editor) => {
      const { page } = editor
      const send = (message) => page.evaluate((message) => window.postMessage(message, '*'), message)
      const open = async (content = text, more) => {
        await page.evaluate(() => (window.sent.length = 0))
        await send({ command: 'update', type: 'init', theme: 'light', options: { mode }, content, isInDiff: true, ...init, ...more })
      }
      for (const run of [prepare].flat()) await page.evaluate(run)
      await open()
      await page.waitForSelector(loading)
      const load = async () => {
        await send({ command: 'load' })
        await page.waitForSelector('body[data-vmd-ready]')
      }
      await check({ ...editor, send, open, load })
    }))
  }
}

/**
 * For `prepare`: the rest never comes before `load`. The page only waits 2 seconds for the other
 * side (`otherSideTime`), and a slow computer needs longer for some tests.
 */
const waitForOther = () => {
  const { setTimeout } = window
  window.setTimeout = (run, time, ...args) => (time === 2000 ? 0 : setTimeout(run, time, ...args))
}

/** The blocks that are on the screen */
const blocksOf = (page) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const { top: from, bottom: to } = element.getBoundingClientRect()
  return [...element.children].flatMap((block) => {
    const { top, bottom, left } = block.getBoundingClientRect()
    return bottom > from && top < to ? [[block.tagName, Math.round(top), Math.round(bottom), left]] : []
  })
})
/**
 * What the editor has. Vditor changes the ids of the headings each time it draws the outline, and
 * has the icons in the page until their file is loaded.
 */
const editorHtml = (page) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return [...element.children].map(({ outerHTML }) => outerHTML.replace(/ id="[^"]*"|<svg[^]*?<\/svg>/g, ''))
})
/** Waits for the formulas and the colors of the code. */
const settle = (page) => page.waitForFunction(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const preview = `.vditor-${currentMode}__preview`
  return !element.querySelector(`${preview}:not([data-render="1"]), ${preview} > code:not(.hljs):not([data-type])`)
})
const edits = async ({ commands }) => (await commands()).filter((name) => name === 'edit')
const editorText = (page) => page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return element.textContent
})

/** Everything that can be cut at a wrong place, several times */
const block = [
  '## same title', 'text', 'Same title\n---', '- one\n\n- two\n\n  inside\n\n      code',
  '1. a\n\n   ```\n   x\n\n   y\n   ```', '```js\na\n\n# b\n\nc\n```', '~~~\na\n\nb\n~~~', '$$\na\n\nb\n$$',
  '$$x$$', 'a $x$ b', '> quote\n\n> other', '| a | b |\n| - | - |\n| 1 | 2 |', '<!-- one\n\ntwo\n-->',
  '<details>\n<summary>s</summary>\n\ninside\n\n</details>', '<pre>\na\n\nb\n</pre>', '    a\n\n    b', 'a  \nb\nc',
].join('\n\n')
const mixedText = '---\na: 1\n\nb: 2\n---\n\n' + Array.from({ length: 120 }, (_, i) => `${block}\n\nt${i}\n\n`).join('')

describe('long file', options, () => {
  whileLoading('its beginning is on the screen, and stays there', async ({ page, load }) => {
    const before = await blocksOf(page)
    assert.ok(before.length > 5)
    assert.equal(await page.locator('.vmd-loading').count(), 1)
    const { count, last, links } = await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const children = window.shown = [...element.children]
      return {
        count: children.length,
        last: children.filter(({ tagName }) => /^(P|H2)$/.test(tagName)).pop().textContent,
        links: element.querySelectorAll('[data-type="link-ref"]').length,
      }
    })
    assert.ok(count > 50 && count < 200, count)
    assert.match(last.trim(), /^(## )?t\d+ (word ?){12}$/)
    // Its address is at the end of the file
    assert.equal(links, 1)
    await load()
    assert.equal(await page.locator('.vmd-loading').count(), 0)
    assert.deepEqual(await blocksOf(page), before)
    assert.equal(await page.evaluate(() => window.shown[10].isConnected), true)
  })

  for (const [name, text] of [
    ['has the same blocks as when it is loaded at once', mixedText],
    ['the links and footnotes may be defined further', longText.replace('t30 ', 't30[^1] ') + '\n[^1]: note\n'],
  ]) {
    whileLoading(name, async ({ page, send, load }) => {
      await load()
      await settle(page)
      const loaded = await editorHtml(page)
      const markdown = await page.evaluate(() => window.vditor.getValue())
      // Another text first, for this one to be loaded again
      await send({ command: 'update', content: 'other\n' })
      await send({ command: 'update', content: text })
      await page.waitForFunction((count) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        return element.children.length === count
      }, loaded.length)
      await settle(page)
      const same = await editorHtml(page)
      const at = same.findIndex((html, i) => html !== loaded[i])
      if (at >= 0) assert.equal(same[at], loaded[at])
      assert.equal(await page.evaluate(() => {
        const ids = [...document.querySelectorAll('.vditor-reset :is(h1, h2)[id]')].map(({ id }) => id)
        return ids.length - new Set(ids).size
      }), 0)
      assert.equal(await page.evaluate(() => window.vditor.getValue()), markdown)
    }, { text })
  }

  /** Counts what is converted in the page, the workers, and how many times it waits for them. */
  const count = () => {
    window.converted = 0
    window.conversions = 0
    window.waits = 0
    const { setTimeout } = window
    window.setTimeout = (run, time, ...args) => {
      // The one of `wait` in convert-apart.ts
      if (time === 500) window.waits++
      return setTimeout(run, time, ...args)
    }
    window.workers = { started: 0, ended: 0 }
    const { Worker, Lute: { New } } = window
    window.Lute.New = () => {
      const lute = New()
      for (const name of ['Md2VditorIRDOM', 'Md2VditorDOM']) {
        const convert = lute[name]
        lute[name] = (text) => {
          window.converted += text.length
          window.conversions++
          return convert.call(lute, text)
        }
      }
      return lute
    }
    window.Worker = class extends Worker {
      constructor(url) {
        super(url)
        window.workers.started++
      }
      terminate() {
        window.workers.ended++
        super.terminate()
      }
    }
  }
  whileLoading('the rest is converted in a worker, which then ends', async ({ page, load }) => {
    await load()
    assert.deepEqual(await page.evaluate(() => window.workers), { started: 1, ended: 1 })
    const converted = await page.evaluate(() => window.converted)
    assert.ok(converted > 1000 && converted < 26000, `${converted} of ${mixedText.length} characters`)
    assert.match(await editorText(page), /t119/)
  }, { text: mixedText, prepare: count })

  for (const [name, prepare] of [
    ['cannot start', () => {
      window.Worker = class { constructor() { throw new Error('refused') } }
    }],
    ['does not get its file', () => {
      window.fetch = async () => new Response('not found', { status: 404 })
    }],
    ['fails', () => {
      const { Worker } = window
      window.Worker = class extends Worker {
        constructor() { super(URL.createObjectURL(new Blob(['onmessage = () => { throw new Error("broken") }']))) }
      }
    }],
    ['never answers', () => {
      const { Worker } = window
      window.Worker = class extends Worker {
        constructor() { super(URL.createObjectURL(new Blob(['']))) }
      }
    }],
  ]) {
    whileLoading(`the page converts the text if the worker ${name}`, async ({ page, load }) => {
      await load()
      const { conversions, waits } = await page.evaluate(() => ({ conversions: window.conversions, waits: window.waits }))
      assert.ok(conversions > 4, `${conversions} parts`)
      // Only for the first part: 4 times at most, as it gives up after 2 seconds
      assert.ok(waits <= 5, `it waits for each part: ${waits} times for ${conversions} parts`)
      assert.equal((await editorText(page)).match(/t\d+/g).length, 120)
    }, { text: mixedText, prepare: [count, prepare] })
  }

  whileLoading('the mode changes while it is converted', async ({ page, pass, open, load }) => {
    const mode = await page.evaluate(() => window.vditor.vditor.currentMode)
    const other = mode === 'ir' ? 'wysiwyg' : 'ir'
    await load()
    // Once more, to change it when the worker has given some parts
    await open(mixedText)
    await page.waitForSelector(loading)
    await pass(400)
    await open(mixedText, { options: { mode: other } })
    await page.waitForFunction((mode) => window.vditor?.vditor?.currentMode === mode, other)
    await page.waitForSelector(loading)
    await load()
    const [blocks, wrong] = await page.evaluate(([mode, other]) => {
      const { [other]: { element } } = window.vditor.vditor
      return [element.children.length, element.querySelectorAll(`[class*="vditor-${mode}__"]`).length]
    }, [mode, other])
    assert.ok(blocks > 1000, blocks)
    assert.equal(wrong, 0)
  }, { text: mixedText })

  whileLoading('nothing can be changed, nor is sent', async (editor) => {
    const { page, load } = editor
    await settle(page)
    // On a slow machine, the rest may already come before the end of the test
    const start = async () => (await editorHtml(page)).slice(0, 50)
    const before = await start()
    await page.keyboard.type('typed')
    await page.getByText('bold', { exact: true }).first().click()
    await page.keyboard.type('typed')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+s')
    await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.focus()
    })
    await page.keyboard.type('typed')
    await page.keyboard.press('Tab')
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    assert.deepEqual(await start(), before)
    await load()
    await editor.pass(1200)
    assert.deepEqual(await edits(editor), [])
    assert.doesNotMatch(await editorText(page), /typed/)
    assert.match(await editorText(page), /t899/)

    await editor.placeCaretAfter('t899')
    await editor.type('Z')
    assert.match(await editor.lastEdit(), /^# title\n[^]*\nt899Z word/)
  }, { prepare: waitForOther })

  whileLoading('can be scrolled, and stays at the place that was reached', async ({ page, pass, load }) => {
    // There is a block of code above
    await page.waitForSelector('code.hljs', { state: 'attached' })
    await page.mouse.move(400, 300)
    await page.mouse.wheel(0, 900)
    await page.waitForFunction(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.scrollTop === 900
    })
    await pass(100)
    const before = await blocksOf(page)
    await load()
    assert.deepEqual(await blocksOf(page), before)
    await pass(500)
    assert.deepEqual(await blocksOf(page), before)
  })

  whileLoading('the page answers between the pieces', async ({ page, load }) => {
    await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      window.heights = new Set()
      const look = () => {
        window.heights.add(element.scrollHeight)
        if (!document.body.hasAttribute('data-vmd-ready')) requestAnimationFrame(look)
      }
      look()
    })
    await load()
    assert.ok(await page.evaluate(() => window.heights.size) > 4)
  }, { text: mixedText })

  whileLoading('a change of the file is taken', async (editor) => {
    const { page, send, load } = editor
    await send({ command: 'update', content: longText.replace('t899', 'new') })
    await editor.pass(50)
    assert.doesNotMatch(await editorText(page), /t899|new word/)
    await load()
    assert.match(await editorText(page), /new word/)
    assert.doesNotMatch(await editorText(page), /t899/)
    assert.deepEqual(await edits(editor), [])
  })

  whileLoading('the editor is created again in the meantime', async ({ page, pass, open, load }) => {
    await open(longText.replace('# title', '# other'), { theme: 'dark' })
    await page.waitForFunction(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor?.vditor || {}
      return element?.textContent.includes('other')
    })
    assert.equal(await page.locator('.vmd-loading').count(), 1)
    await load()
    assert.match(await editorText(page), /other/)
    // The first one was to be loaded too
    await pass(2200)
    assert.match(await editorText(page), /other/)
    assert.equal(await page.locator('.vmd-loading').count(), 0)
  })

  whileLoading('does not wait forever for the other side', async ({ page, commands }) => {
    assert.deepEqual((await commands()).filter((name) => name === 'beginning'), ['beginning'])
    await page.waitForSelector('body[data-vmd-ready]')
    assert.match(await editorText(page), /t899/)
  })

  whileLoading('out of a diff, the rest follows', async ({ page, commands }) => {
    await page.waitForSelector('body[data-vmd-ready]')
    assert.match(await editorText(page), /t899/)
    assert.equal((await commands()).includes('beginning'), false)
  }, { init: { isInDiff: false } })

  whileLoading('cannot be edited in the older version either', async ({ page, load }) => {
    await load()
    assert.equal(await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.getAttribute('contenteditable')
    }), 'false')
  }, { init: { readOnly: true } })

  for (const [name, content, init] of [
    ['a short file', 'text\n', {}],
    ['a file opened further', longText, { scrollTop: 3000 }],
    ['a file beside its text', longText, { line: 300 }],
    ['the source', longText, { options: { mode: 'sv' } }],
  ]) {
    test(`not for ${name}`, inEditor(content, async (editor) => {
      assert.equal(await editor.page.evaluate(() => window.wasShown), undefined)
      // The other side does not wait
      assert.equal((await editor.commands()).includes('beginning'), true)
    }, {
      isInDiff: true,
      ...init,
      beforeLoad: () => new MutationObserver(() => {
        if (document.querySelector('.vmd-loading')) window.wasShown = true
      }).observe(document, { childList: true, subtree: true }),
    }))
  }
})
