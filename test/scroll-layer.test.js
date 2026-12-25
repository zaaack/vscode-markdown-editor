// The line numbers and the colors of a diff are moved by the browser, with the text.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

/** Each paragraph is on 4 lines of the file, and there are 100 screens of them. */
const text = Array.from({ length: 1500 }, (_, i) => `p${i} one\\\ntwo\\\nthree\n\n`).join('')
/** One paragraph out of two has changed. */
const ranges = Array.from({ length: 750 }, (_, i) => ({ start: i * 8, end: i * 8 + 3 }))

/**
 * What is wrong on the screen: the first number that is not beside its paragraph, or the first
 * color that is not on it. Empty if all of it is there.
 */
const findWrong = () => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const view = element.getBoundingClientRect()
  const read = (selector) => [...document.querySelectorAll(selector)].map((part) => [part, part.getBoundingClientRect()])
  const numbers = read('.vmd-line-numbers-gutter > div')
  const colors = read('.vmd-diff-marks > div')
  let count = 0
  for (const block of element.querySelectorAll('p')) {
    const { top, bottom } = block.getBoundingClientRect()
    if (bottom < view.top || top > view.bottom) continue
    const index = parseInt(block.textContent.slice(1), 10)
    const beside = numbers.filter(([, rect]) => rect.top >= top && rect.bottom <= bottom)
    if (beside[0]?.[0].textContent !== String(index * 4 + 1)) return `number of ${index}`
    if (index % 2 === 0 && !colors.some(([, rect]) => Math.abs(rect.top - top) < 8 && Math.abs(rect.bottom - bottom) < 8)) {
      return `color of ${index}`
    }
    count++
  }
  return count > 3 ? '' : 'nothing'
}

/** Runs `check` once the numbers and the colors are drawn. */
const inBothModes = (name, check) => {
  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: ${name}`, inEditor(text, async ({ page }) => {
      await page.evaluate(({ ranges, source }) => {
        window.findWrong = eval(source)
        window.postMessage({ command: 'diff', side: 'modified', ranges }, '*')
      }, { ranges, source: `(${findWrong})` })
      await page.waitForFunction(() => window.findWrong() === '', undefined, { timeout: 5000 })
      await check(page)
    }, { options: { mode } }))
  }
}

describe('what is drawn over the text', options, () => {
  inBothModes('moves with it, without being drawn again', async (page) => {
    const { wrong, changes } = await page.evaluate(async () => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const observer = new MutationObserver(() => {})
      for (const layer of document.querySelectorAll('.vmd-line-numbers-gutter, .vmd-diff-marks')) {
        observer.observe(layer, { childList: true, subtree: true, attributes: true })
      }
      const wrong = []
      for (const top of [40, 130, 400, 90, 0]) {
        element.scrollTop = top
        // The next image, before what waits for it
        await new Promise((resolve) => requestAnimationFrame(resolve))
        wrong.push(window.findWrong())
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      return { wrong, changes: observer.takeRecords().length }
    })
    assert.deepEqual(wrong, ['', '', '', '', ''])
    assert.equal(changes, 0)
  })

  inBothModes('is there anywhere in a long text', async (page) => {
    for (const part of [0.5, 0.52, 1, 0.1, 0]) {
      await page.evaluate((part) => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.scrollTop = part * (element.scrollHeight - element.clientHeight)
      }, part)
      await page.waitForFunction(() => window.findWrong() === '', undefined, { timeout: 3000 })
        .catch(async () => assert.equal(await page.evaluate(() => window.findWrong()), '', `at ${part}`))
    }
  })

  inBothModes('follows a block that becomes taller', async (page) => {
    await page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      element.scrollTop = 2000
      element.querySelector('p').style.paddingBottom = '37px'
    })
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => window.findWrong()), '')
  })
})

describe('change of mode', options, () => {
  /** The sections are folded, and the code is colored, after the mode has changed. */
  const text = Array.from({ length: 700 }, (_, i) =>
    `p${i} one\\\ntwo\n\n${i % 10 ? '' : `<details>\n<summary>s</summary>\n\n${'inside\n\n'.repeat(8)}</details>\n\n\`\`\`js\na\n\`\`\`\n\n`}`).join('')
  for (const mode of ['ir', 'wysiwyg']) {
    test(`from ${mode}: the place on the screen is kept, without going through the start`, inEditor(text, async ({ page }) => {
      const places = await page.evaluate(async () => {
        const first = () => {
          const { currentMode, [currentMode]: { element } } = window.vditor.vditor
          const { top } = element.getBoundingClientRect()
          const block = [...element.querySelectorAll('p')]
            .find((block) => block.getBoundingClientRect().bottom > top + 1 && block.textContent.startsWith('p'))
          return parseInt(block.textContent.slice(1), 10)
        }
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.scrollTop = 30000
        await new Promise((resolve) => setTimeout(resolve, 100))
        const places = [first()]
        document.querySelector(`button[data-mode="${currentMode === 'ir' ? 'wysiwyg' : 'ir'}"]`).click()
        for (let i = 0; i < 60; i++) {
          // Right before an image is shown
          await new Promise((resolve) => requestAnimationFrame(resolve))
          places.push(first())
        }
        return places
      })
      assert.ok(places[0] > 100, places[0])
      for (const place of places) assert.ok(Math.abs(place - places[0]) <= 1, places.join())
    }, { options: { mode } }))
  }
})
