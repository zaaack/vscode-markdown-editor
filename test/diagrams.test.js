// When the Mermaid diagrams are drawn: see media-src/src/diagrams.ts
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

const diagram = (name) => `\`\`\`mermaid\ngraph TD\n${name}1-->${name}2\n${name}2-->${name}3\n\`\`\`\n`
const filler = (name) => Array.from({ length: 40 }, (_, i) => `${name} ${i}\n`).join('\n')
const long = [
  'start\n', diagram('First'), filler('one'), diagram('Second'), filler('two'), diagram('Third'), filler('three'),
].join('\n')

const inBothModes = (name, markdown, check, init) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, inEditor(markdown, check, { ...init, options: { mode } }))
  }
}

/** To run in the page: which diagrams are drawn, in the order of the file */
const drawn = () => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return [...element.querySelectorAll(`.vditor-${currentMode}__preview .language-mermaid`)]
    .map((diagram) => !!diagram.querySelector('svg'))
}
const waitForDrawn = (page, expected) =>
  page.waitForFunction(`JSON.stringify((${drawn})()) === '${JSON.stringify(expected)}'`)

/** As if the user never stopped scrolling, which leaves no time for what is not on the screen */
const keepUsing = () => {
  window.using = setInterval(() => document.dispatchEvent(new WheelEvent('wheel')), 50)
}
const stopUsing = (page) => page.evaluate(() => clearInterval(window.using))

/** Puts the paragraph `text` at the top of the screen. */
const scrollTo = (page, text) => page.evaluate((text) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const block = [...element.children].find((block) => block.textContent.trim() === text)
  element.scrollTop += block.getBoundingClientRect().top - element.getBoundingClientRect().top
}, text)

const waitForOtherHeight = (page, height) => page.waitForFunction((height) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  return element.scrollHeight !== height
}, height)

/** Notes where the paragraph `text` is each time the screen is drawn. */
const watchPlace = (page, text) => page.evaluate((text) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const block = [...element.children].find((block) => block.textContent.trim() === text)
  window.places = new Set()
  const look = () => {
    window.places.add(Math.round(block.getBoundingClientRect().top))
    requestAnimationFrame(look)
  }
  look()
}, text)

describe('diagrams', options, () => {
  inBothModes('the script is only run once for all', long, async ({ page }) => {
    await waitForDrawn(page, [true, true, true])
    // In a page of its own: here it would have the browser place the whole text for each one
    const scripts = await page.evaluate(() => [
      document.querySelectorAll('script[src*="mermaid"]').length,
      ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument.scripts.length),
    ])
    assert.deepEqual(scripts, [0, 1])
    // Nothing is left of what was measured
    assert.equal(await page.evaluate(() => document.querySelector('iframe').contentDocument.body.childElementCount), 0)
  })

  inBothModes('those that are not on the screen are shown together', long, async ({ page }) => {
    await waitForDrawn(page, [true, true, true])
    assert.deepEqual(await page.evaluate(() => [...window.states]), ['false,false,false', 'true,false,false', 'true,true,true'])
  }, {
    beforeLoad: () => {
      window.states = new Set()
      const look = () => {
        const { currentMode, [currentMode]: view } = window.vditor?.vditor || {}
        const state = view && [...view.element.querySelectorAll(`.vditor-${currentMode}__preview .language-mermaid`)]
          .map((diagram) => !!diagram.querySelector('svg')).join()
        if (state) window.states.add(state)
        requestAnimationFrame(look)
      }
      look()
    },
  })

  inBothModes('those on the screen are drawn first', long, async ({ page, pass }) => {
    await waitForDrawn(page, [true, false, false])
    await pass(700)
    assert.deepEqual(await page.evaluate(drawn), [true, false, false])
    await scrollTo(page, 'two 38')
    await page.waitForFunction(`(${drawn})()[2]`)
    await stopUsing(page)
    await waitForDrawn(page, [true, true, true])
  }, { beforeLoad: keepUsing })

  inBothModes('what is on the screen stays there when one is drawn above', long, async ({ page, pass }) => {
    await waitForDrawn(page, [true, false, false])
    await scrollTo(page, 'two 20')
    const height = () => page.evaluate(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.scrollHeight)
    const before = await height()
    await watchPlace(page, 'two 20')
    await stopUsing(page)
    await waitForDrawn(page, [true, true, true])
    await waitForOtherHeight(page, before)
    await pass(100)
    const places = await page.evaluate(() => [...window.places])
    assert.ok(Math.max(...places) - Math.min(...places) <= 1, String(places))
  }, { beforeLoad: keepUsing })

  inBothModes('what is on the screen stays there when one is closed above', long, async ({ page, pass }) => {
    await waitForDrawn(page, [true, true, true])
    await page.locator('.vditor-reset:visible .language-mermaid svg').first().click()
    const height = () => page.evaluate(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.scrollHeight)
    const opened = await height()
    await scrollTo(page, 'two 20')
    await pass(300)
    await watchPlace(page, 'two 20')
    await page.getByText('two 22', { exact: true }).click()
    // The diagram is closed
    await waitForOtherHeight(page, opened)
    await pass(500)
    const places = await page.evaluate(() => [...window.places])
    assert.ok(Math.max(...places) - Math.min(...places) <= 1, String(places))
  })

  inBothModes('the scroll position is restored once those above are drawn', long, async ({ page }) => {
    const text = 'two 10'
    await waitForDrawn(page, [true, true, true])
    await scrollTo(page, text)
    const scrollTop = await page.evaluate(() => window.vditor.vditor[window.vditor.vditor.currentMode].element.scrollTop)
    // Opened again there, as when one comes back to the file
    await page.evaluate(([content, mode, scrollTop]) => {
      window.previous = window.vditor
      window.postMessage({ command: 'update', type: 'init', theme: 'light', options: { mode }, content, scrollTop }, '*')
    }, [long, await page.evaluate(() => window.vditor.vditor.currentMode), scrollTop])
    await page.waitForFunction(() => window.vditor !== window.previous && document.body.hasAttribute('data-vmd-ready'))
    await waitForDrawn(page, [true, true, true])
    await page.waitForFunction(({ text, scrollTop }) => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const block = [...element.children].find((block) => block.textContent.trim() === text)
      const place = block.getBoundingClientRect().top - element.getBoundingClientRect().top
      return element.scrollTop === scrollTop && Math.abs(place) <= 1
    }, { text, scrollTop })
  })

  inBothModes('two with the same text, and one with an error', [
    'start\n', diagram('Same'), '```mermaid\ngraph TD\nA--\n```\n', diagram('Same'), diagram('Last'), 'end\n',
  ].join('\n'), async ({ page }) => {
    await waitForDrawn(page, [true, true, true, true])
    const texts = await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return [...element.querySelectorAll(`.vditor-${currentMode}__preview .language-mermaid`)].map((diagram) => diagram.innerText)
    })
    assert.match(texts[0], /Same1/)
    assert.match(texts[1], /Parse error/)
    assert.match(texts[2], /Same1/)
    assert.match(texts[3], /Last1/)
  })

  inBothModes('one is drawn again when its source changes', 'start\n\n' + diagram('Before') + '\nend\n', async (editor) => {
    const { page } = editor
    await waitForDrawn(page, [true])
    await page.locator('.vditor-reset[contenteditable] .language-mermaid svg').first().click()
    await editor.placeCaretAfter('Before3')
    await editor.type('Z')
    await page.waitForFunction(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.querySelector(`.vditor-${currentMode}__preview .language-mermaid svg`)?.textContent.includes('Before3Z')
    })
    assert.match(await editor.lastEdit(), /Before2-->Before3Z\n/)
  })

  inBothModes('the history has their sources, and they are there at once after an undo', long, async (editor) => {
    const { page } = editor
    await waitForDrawn(page, [true, true, true])
    await editor.placeCaretAfter('start')
    await editor.type('Z')
    await editor.lastEdit()
    const watch = () => page.evaluate(`(() => {
      window.states = new Set()
      const look = () => {
        window.states.add((${drawn})().join())
        window.frame = requestAnimationFrame(look)
      }
      cancelAnimationFrame(window.frame)
      look()
    })()`)
    const hasDrawing = () => page.evaluate(() => {
      const { currentMode, undo } = window.vditor.vditor
      return undo[currentMode].lastText.includes('<svg')
    })
    assert.equal(await hasDrawing(), false)
    for (const [key, text] of [['Control+z', 'start'], ['Control+y', 'startZ']]) {
      await page.keyboard.press(key)
      await watch()
      await editor.pass(500)
      assert.deepEqual(await page.evaluate(() => [...window.states]), ['true,true,true'], key)
      assert.equal(await page.locator('.vditor-reset:visible > p').first().innerText(), text)
      const ids = await page.evaluate(() =>
        [...document.querySelectorAll('.vditor-reset .language-mermaid > svg')].map(({ id }) => id))
      assert.equal(new Set(ids).size, ids.length, 'each one has its own id')
    }
    await editor.type('Y')
    assert.match(await editor.lastEdit(), /^startZY\n/)
    assert.equal(await hasDrawing(), false)
  })

  inBothModes('one that is drawn is not a step to undo', long, async (editor) => {
    const { page } = editor
    const start = () => page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      return element.querySelector('p').textContent.trim()
    })
    await waitForDrawn(page, [true, false, false])
    await editor.placeCaretAfter('start')
    await editor.type('Z')
    await editor.lastEdit()
    await stopUsing(page)
    await waitForDrawn(page, [true, true, true])
    assert.equal(await start(), 'startZ')
    await page.keyboard.press('Control+z')
    assert.equal(await start(), 'start')
    // The history has the page as it was before they were drawn
    await waitForDrawn(page, [true, true, true])
    await page.keyboard.press('Control+y')
    assert.equal(await start(), 'startZ')
    await waitForDrawn(page, [true, true, true])
  }, { beforeLoad: keepUsing })
})
