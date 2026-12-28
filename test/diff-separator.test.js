// The band between the two versions of a diff: each of them draws its half, on the side of the other one
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')

/** Where the band is in the page, or undefined if there is none. */
const bandOf = (page) => page.evaluate(() => {
  const { content, position, left, right, top, height, width, backgroundColor, pointerEvents } = getComputedStyle(document.body, '::after')
  if (content === 'none') return undefined
  const isWhole = position === 'fixed' && top === '0px' && height === `${innerHeight}px` && width === '2px'
  const isSeen = backgroundColor === 'rgba(128, 128, 128, 0.45)' && pointerEvents === 'none'
  return `${isWhole && isSeen ? 'band' : 'other'} ${left === '0px' ? 'left' : ''}${right === '0px' ? 'right' : ''}`
})

const show = async (page, side) => {
  await page.evaluate((side) => window.postMessage({ command: 'diff', side, ranges: side && [] }, '*'), side)
  await page.waitForFunction((isInDiff) => document.body.classList.contains('vmd-in-diff') === isInDiff, !!side)
}

describe('band between the two versions of a diff', options, () => {
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    for (const theme of ['light', 'dark']) {
      test(`${mode}, ${theme}: it is only there in a diff, on the side of the other version`, inEditor('# Title\n\nText\n', async ({ page }) => {
        assert.equal(await bandOf(page), undefined)
        await show(page, 'original')
        assert.equal(await bandOf(page), 'band right')
        await show(page, 'modified')
        await page.waitForFunction(() => document.body.dataset.diffSide === 'modified')
        assert.equal(await bandOf(page), 'band left')
        await show(page, undefined)
        assert.equal(await bandOf(page), undefined)
      }, { theme, options: { mode } }))
    }
  }
})
