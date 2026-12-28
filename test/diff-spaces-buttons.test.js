// The two sides of a diff at the same height: buttons that change how the text is shown.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { filler, inBothModes, inDiff, lines, long, modeOf } = require('./helpers/in-diff')
const { options } = require('./helpers/in-editor')

describe('cells of the tables that wrap or not', options, () => {
  const table = lines('| a | b |', '| --- | --- |', `| one | ${long} |`, '| two | x |', '')
  const [older, newer] = [lines(table, 'end', '', filler), lines('added', '', table, 'end', '', filler)]
  const click = ({ page }) => page.locator('button[data-type="table-wrap"]').click()
  /** Whether the cells wrap, and whether the button is lit. */
  const stateOf = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const isLit = document.querySelector('[data-type="table-wrap"]').classList.contains('vditor-icon--current')
    const { height } = element.querySelector('tr:nth-child(1) td').getBoundingClientRect()
    return [height > 60, isLit]
  })

  for (const isLinked of [true, false]) {
    for (const mode of ['ir', 'wysiwyg']) {
      const how = isLinked ? 'linked' : 'through the extension'
      test(`${mode}, ${how}: the button is for both sides`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
        for (const [side, expected] of [[modified, [false, true]], [original, [true, false]], [original, [false, true]], [modified, [true, false]]]) {
          await click(side)
          await settle()
          assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
          await checkAligned(['one', 'two', 'end'])
        }
        assert.ok(!(await modified.editor.commands()).includes('edit'))
      }, { mode }, [], isLinked))
    }
  }

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: the button used while the source is shown`, inDiff(older, newer, async ({ original, modified, settle, checkAligned }) => {
      await click(modified)
      await settle()
      await modified.editor.switchTo(mode)
      await settle()
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [[false, true], [false, true]])
      await checkAligned(['one', 'two', 'end'])
    }, { mode: 'sv' }))
  }
})

describe('buttons that change how the text is shown', options, () => {
  const text = lines('# Title', '', '```js', 'code = 1', '```', '', filler, 'end', '')
  const [older, newer] = [text, lines(long, '', text)]
  /** The buttons of the menus are only shown on hover. */
  const press = ({ page }, name, label) => page.evaluate(([name, label]) => {
    const button = document.querySelector(`button[data-type="${name}"]`)
    const target = label ? [...button.nextElementSibling.querySelectorAll('button')].find((item) => item.textContent === label) : button
    target.click()
  }, [name, label])
  const stateOf = ({ page }) => page.evaluate(() => ({
    numbers: !!document.querySelector('.vmd-line-numbers-gutter'),
    theme: document.body.getAttribute('data-content-theme'),
    code: document.body.getAttribute('data-code-theme'),
    codeStyle: document.getElementById('vditorHljsStyle').getAttribute('href').split('/').pop(),
    isDark: document.querySelector('.vditor').classList.contains('vditor--dark'),
  }))
  const start = { numbers: true, theme: null, code: 'auto', codeStyle: 'github.min.css', isDark: false }
  const actions = {
    'line numbers': [['line-numbers'], { numbers: false }],
    'content theme': [['content-theme', 'GitHub Dark'], { theme: 'github-dark', codeStyle: 'github-dark.min.css', isDark: true }],
    'code theme': [['code-theme', 'monokai'], { code: 'monokai', codeStyle: 'monokai.min.css' }],
  }
  for (const [name, [button, changes]] of Object.entries(actions)) {
    test(`${name}: from the file`, inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [start, start])
      // Once the modes that changed at the start are saved
      await original.editor.pass(600)
      const from = (await original.editor.commands()).length
      await press(modified, ...button)
      await settle()
      const expected = { ...start, ...changes }
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
      await checkAligned(['Title', 'end'])
      assert.ok(!(await original.editor.commands()).slice(from).includes('save-options'), 'only saved by the other side')
    }))

    test(`${name}: from the older version`, inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
      await press(original, ...button)
      await settle()
      const expected = { ...start, ...changes }
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [expected, expected])
      await checkAligned(['Title', 'end'])
      assert.equal(await modeOf(original), await modeOf(modified))
    }))
  }

  test('sv: preview beside the source', inDiff(older, newer, async ({ original, modified, settle }) => {
    const previews = () => Promise.all([original, modified].map(({ page }) => page.evaluate(() => {
      const { preview, sv } = window.vditor.vditor
      const isLit = document.querySelector('button[data-type="both"]').classList.contains('vditor-menu--current')
      return [preview, sv].map(({ element }) => !!element.getClientRects().length).concat(isLit)
    })))
    assert.deepEqual(await previews(), [[true, true, true], [true, true, true]])
    for (const [side, isShown] of [[modified, false], [original, true], [original, false], [modified, true]]) {
      await press(side, 'both')
      await settle()
      assert.deepEqual(await previews(), [[isShown, true, isShown], [isShown, true, isShown]])
    }
  }, { mode: 'sv' }))

  test('back to the themes of VS Code', inBothModes(older, newer, async ({ original, modified, settle }) => {
    for (const [name, label] of [['content-theme', 'GitHub Dark'], ['code-theme', 'monokai'], ['content-theme', 'Auto (VS Code)'], ['code-theme', 'Auto']]) {
      await press(modified, name, label)
      await settle()
    }
    assert.deepEqual([await stateOf(original), await stateOf(modified)], [start, start])
  }))

  test('the other side asks for its options again when they are reset', inBothModes(older, newer, async ({ host, original, modified }) => {
    const sides = { original, modified }
    for (const name of ['original', 'modified']) {
      const other = sides[name === 'original' ? 'modified' : 'original']
      const from = (await other.editor.commands()).length
      other.panel.posted.length = 0
      await sides[name].panel.send({ command: 'reset-config' })
      assert.deepEqual(other.panel.posted, [{ command: 'restart' }])
      await other.page.evaluate((message) => window.postMessage(message, '*'), other.panel.posted[0])
      await other.page.waitForFunction((from) => window.sent.slice(from).some((m) => m.command === 'ready'), from)
    }
  }))

  test('the preview is not available', inBothModes(older, newer, async ({ original, modified }) => {
    for (const { page } of [original, modified]) {
      const shown = await page.evaluate(() => {
        const button = document.querySelector('button[data-type="preview"]')
        // As the shortcut does
        button.dispatchEvent(new CustomEvent('click'))
        const { preview, currentMode, [currentMode]: { element } } = window.vditor.vditor
        return [getComputedStyle(button).display, preview.element.style.display === 'block', !!element.getClientRects().length]
      })
      assert.deepEqual(shown, ['none', false, true])
    }
  }))
})

describe('outline', options, () => {
  const older = lines('# Title', '', filler, 'end', '')
  const newer = lines('# Title', '', long, '', filler, 'end', '')
  const press = ({ page }) => page.evaluate(() => document.querySelector('button[data-type="outline"]').click())
  const close = ({ page }) => page.click('.vmd-outline-close')
  /** The side of the outline, the buttons that it has, and the width of the text. */
  const stateOf = ({ page }) => page.evaluate(() => {
    const { currentMode, [currentMode]: { element }, outline } = window.vditor.vditor
    const [text, list] = [element, outline.element].map((it) => it.getBoundingClientRect())
    const buttons = ['side', 'close'].filter((name) => document.querySelector(`.vmd-outline-${name}`).getClientRects().length)
    const isLit = document.querySelector('button[data-type="outline"]').classList.contains('vditor-menu--current')
    return { side: list.width ? (list.left < text.left ? 'left' : 'right') : undefined, buttons, isLit, width: Math.round(text.width) }
  })
  // The page is 700 pixels wide, with a border of 1 pixel
  const hidden = { side: undefined, buttons: [], isLit: false, width: 698 }
  const shownOn = (side) => ({ side, buttons: ['close'], isLit: true, width: 698 - 251 })

  test('on the outer side, only where it is opened', inBothModes(older, newer, async ({ original, modified, settle, checkAligned }) => {
    const check = async (left, right, name) => {
      await settle()
      assert.deepEqual([await stateOf(original), await stateOf(modified)], [left, right], name)
      await checkAligned(['Title', 'end'])
    }
    await check(hidden, hidden, 'at first')
    await press(modified)
    await check(hidden, shownOn('right'), 'on the right')
    await press(original)
    await check(shownOn('left'), shownOn('right'), 'in both')
    await close(modified)
    await check(shownOn('left'), hidden, 'on the left')
    await close(original)
    await check(hidden, hidden, 'closed')
    await press(modified)
    await check(hidden, shownOn('right'), 'opened again')
  }))

  for (const mode of ['ir', 'wysiwyg']) {
    test(`${mode}: on the side that was chosen once the diff is closed`, inDiff(older, newer, async ({ modified }) => {
      assert.deepEqual(await stateOf(modified), shownOn('right'))
      await modified.page.evaluate(() => window.postMessage({ command: 'diff', side: 'modified' }, '*'))
      await modified.page.waitForFunction(() => !document.body.classList.contains('vmd-in-diff'))
      assert.deepEqual(await stateOf(modified), { ...shownOn('left'), buttons: ['side', 'close'] })
    }, { mode, outline: { enable: true } }))
  }
})
