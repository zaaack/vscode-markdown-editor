// The scripts that other extensions add to the markdown preview, such as the comments of Sidemark.
const assert = require('node:assert/strict')
const { afterEach, describe, test } = require('node:test')
const { setTimeout: sleep } = require('node:timers/promises')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inBoth: inBothInRealTime, inEditor: inRealTime, options, withClock: { inEditor } } = require('./helpers/in-editor')

const note = '/project/note.md'

describe('extension', () => {
  const id = 'some.comments'
  const extensions = {
    [id]: {
      contributes: { 'markdown.previewScripts': ['./a.js', './b.js'], 'markdown.previewStyles': ['./a.css'] },
      files: { 'a.js': 'a()', 'b.js': 'b()', 'a.css': 'a {}' },
    },
  }
  const start = (settings) => {
    const host = startExtension({ extensions, config: { previewExtensions: [id] }, ...settings })
    host.html = '<div id="data" data-comments="1"></div>'
    host.commands['markdown.api.render'] = async () => host.html
    return host
  }
  // They ask until they are closed
  const opened = []
  afterEach(() => opened.splice(0).forEach((panel) => panel.dispose()))
  const all = ({ posted }) => posted.filter((m) => m.command.startsWith('preview-'))
  const asked = (host) => host.executed.filter(([name]) => name === 'markdown.api.render')
  /** Longer than the time between two questions */
  const settle = () => sleep(650)
  const ready = async (panel) => {
    opened.push(panel)
    await panel.send({ command: 'ready' })
    await sleep(50)
  }
  const files = { command: 'preview-scripts', scripts: ['a()', 'b()'], styles: ['a {}'] }
  const data = (html, text = '') => ({ command: 'preview-data', html, text })

  for (const way of ['openWith', 'explorerMenu']) {
    test(`the scripts, then what they show, again when it changes (${way})`, async () => {
      const host = start()
      const panel = await host.open[way](note)
      await ready(panel)
      assert.deepEqual(all(panel), [files, data(host.html)])
      await settle()
      assert.equal(all(panel).length, 2)
      host.html = 'other'
      await settle()
      assert.deepEqual(all(panel).slice(2), [data('other')])
      const [[, { uri, getText }]] = asked(host)
      assert.equal(uri.fsPath, note)
      assert.equal(getText(), '')
      panel.dispose()
      const { length } = asked(host)
      await settle()
      assert.equal(asked(host).length, length)
    })
  }

  test('again with the text after a change, once the extension had the time to follow it', async () => {
    const host = start()
    const panel = await host.openSide(file(note), 'a')
    await ready(panel)
    const { document } = panel
    document.getText = () => 'b'
    const { length } = asked(host)
    for (let i = 0; i < 3; i++) {
      host.onDidChangeTextDocument.fire({ document, contentChanges: [{}] })
      await sleep(50)
    }
    assert.equal(asked(host).length, length)
    host.html = 'other'
    await sleep(250)
    assert.deepEqual(all(panel).slice(1), [data('<div id="data" data-comments="1"></div>', 'a'), data('other', 'b')])
  })

  test('everything again when the webview is loaded again', async () => {
    const host = start()
    const panel = await host.open.openWith(note)
    await ready(panel)
    await ready(panel)
    assert.deepEqual(all(panel), [files, data(host.html), files, data(host.html)])
  })

  test('nothing is asked while the editor is hidden', async () => {
    const host = start()
    const panel = await host.open.openWith(note)
    await ready(panel)
    panel.visible = false
    host.html = 'other'
    await settle()
    assert.equal(all(panel).length, 2)
    panel.visible = true
    await settle()
    assert.deepEqual(all(panel).at(-1), data('other'))
  })

  test('nothing without the extension, or if the user does not want it', async () => {
    for (const settings of [{ extensions: {} }, { config: { previewExtensions: [] } }, { workspaceConfig: { previewExtensions: [] } }]) {
      const host = start(settings)
      const panel = await host.open.openWith(note)
      await ready(panel)
      assert.deepEqual(all(panel), [])
      assert.deepEqual(asked(host), [])
    }
  })

  test('Sidemark does not mark the words itself: the editor does, if the user wants it', async () => {
    const host = start()
    const [on, off] = ['true', 'false'].map((value) => `<div data-inline-highlights="${value}"></div>`)
    host.html = on
    const panel = await host.open.openWith(note)
    await ready(panel)
    assert.deepEqual(all(panel).at(-1), data('<div data-inline-highlights="false" data-vmd-words="true"></div>'))
    host.html = off
    await settle()
    assert.deepEqual(all(panel).at(-1), data(off))
  })

  test('in a diff, each side gets what is about the file, with the text of the other side', async () => {
    const host = start()
    const [older, current] = [await host.openSide(gitFile(note), 'a'), await host.openSide(file(note), 'b')]
    for (const side of [older, current]) await ready(side)
    assert.deepEqual(all(older), [files, { ...data(host.html, 'a'), current: 'b' }])
    assert.deepEqual(all(current), [files, { ...data(host.html, 'b'), older: 'a' }])
    assert.deepEqual(asked(host).map(([, { uri }]) => uri.toString()), Array(2).fill(file(note).toString()))
    current.document.getText = () => 'c'
    host.onDidChangeTextDocument.fire({ document: current.document, contentChanges: [{}] })
    await sleep(250)
    assert.deepEqual(all(older).at(-1), { ...data(host.html, 'a'), current: 'c' })
    older.dispose()
    await settle()
    assert.deepEqual(all(current).at(-1), data(host.html, 'c'), 'not in a diff anymore')
  })

  test('nothing next to an older version that is open alone', async () => {
    const host = start()
    const older = await host.openSide(gitFile(note), 'a')
    await ready(older)
    assert.deepEqual(all(older).at(-1), { ...data('', 'a'), current: undefined })
    assert.deepEqual(asked(host), [])
  })

  test('in a diff, a side without comments keeps the same room', async () => {
    const host = start()
    const [older, current] = [await host.openSide({ ...gitFile(note), scheme: 'other' }, 'a'), await host.openSide(file(note), 'b')]
    for (const side of [older, current]) await ready(side)
    const rooms = ({ posted }) => posted.filter((m) => m.command === 'other-gutter').map(({ isShown }) => isShown)
    assert.deepEqual(all(older), [])
    assert.deepEqual(all(current), [files, data(host.html, 'b')])
    assert.deepEqual([older, current].map(rooms), [[true], []])
    await ready(older)
    assert.deepEqual(rooms(older), [true, true], 'its page was loaded again')
    host.html = ''
    await settle()
    assert.deepEqual(rooms(older), [true, true, false])
    host.html = '<div></div>'
    await settle()
    current.dispose()
    assert.deepEqual(rooms(older), [true, true, false, true, false], 'the diff is closed')
  })

  test('the editor works without the markdown extension of VS Code', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const host = start()
    delete host.commands['markdown.api.render']
    const panel = await host.open.openWith(note)
    await ready(panel)
    assert.deepEqual(all(panel), [files])
    await settle()
    assert.equal(asked(host).length, 1)
    assert.deepEqual(warn.mock.calls.map((call) => call.arguments[0]), ['No preview data'])
  })
})

/** As the one of Sidemark: an icon next to each line, in a gutter that is added to the page. */
const script = `(function () {
  const render = () => {
    observer.disconnect()
    document.querySelectorAll('.icons').forEach((element) => element.remove())
    const icons = document.createElement('div')
    icons.className = 'icons'
    const lines = [...document.querySelectorAll('[data-line]')]
    const { top } = document.body.getBoundingClientRect()
    for (const line of lines) {
      const icon = document.createElement('a')
      icon.href = 'some-app://show?line=' + line.dataset.line
      icon.dataset.at = line.dataset.line
      icon.style.top = line.getBoundingClientRect().top - top + 'px'
      icon.style.left = line.getBoundingClientRect().left - 33 + 'px'
      icons.append(icon)
    }
    document.body.append(icons)
    window.shown = document.getElementById('comments')?.dataset.comments
    observer.observe(document.body, { childList: true, subtree: true })
  }
  const observer = new MutationObserver(render)
  window.addEventListener('scroll', () => { window.scrolls = (window.scrolls || 0) + 1 })
  render()
})()`
const styles = ['.icons { position: absolute; top: 0; left: 0 } .icons a { position: absolute; width: 20px; height: 20px; pointer-events: auto; background: red }']

const post = ({ page }, message) => page.evaluate((message) => window.postMessage(message, '*'), message)
const setData = async (editor, html, about) => {
  await post(editor, { command: 'preview-data', html, text: about ?? await editor.markdown() })
  await settle(editor)
}
const run = async (editor, source = script, html = '<div id="comments" data-comments="two"></div>') => {
  await post(editor, { command: 'preview-scripts', scripts: [source], styles })
  await setData(editor, html)
}
/** Long enough for the lines to be searched after a change. */
const settle = (editor) => editor.pass(400)

/** The icons that are on the screen, with the line where the text next to them is. */
const icons = async (editor) => {
  await settle(editor)
  return editor.page.evaluate(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    const view = element.getBoundingClientRect()
    return [...document.querySelectorAll('.icons a')].flatMap((icon) => {
      const { top, height, left, right } = icon.getBoundingClientRect()
      const y = top + height / 2
      if (y < view.top || y > view.bottom) return []
      const block = currentMode !== 'sv' && [...element.querySelectorAll('h2, p, li, tr')].reverse().find((block) => {
        const { top, bottom } = block.getBoundingClientRect()
        return top <= y && y <= bottom
      })
      return [{ line: Number(icon.dataset.at), text: block?.textContent, y, left, right }]
    })
  })
}

const text = Array.from({ length: 80 }, (_, i) => `## Title${i}\n\nparagraph${i}${' word'.repeat(i)}\n\n- item${i}\n  - inside${i}\n\n| cell${i} |\n| ${'-'.repeat(`cell${i}`.length)} |\n| row${i}  |\n`).join('\n')
const areInPlace = async (editor, markdown, mode) => {
  const lines = markdown.split('\n')
  const shown = await icons(editor)
  assert.ok(shown.length > 5, `${shown.length} icons`)
  if (mode === 'sv') {
    // One for each line, one under the other
    shown.forEach(({ line }, i) => assert.equal(line, shown[0].line + i))
    return
  }
  for (const { line, text } of shown) {
    const [word] = lines[line].match(/\w+/)
    assert.ok(text?.includes(word), `line ${line}: "${word}" is not in "${text}"`)
  }
}

const inAll = (markdown, check, init) => async (t) => {
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    await t.test(mode, inEditor(markdown, async (editor) => {
      await editor.switchTo(mode)
      await check(editor, mode)
    }, init))
  }
}
const scrollTo = ({ page }, top) => page.evaluate((top) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  element.scrollTop = top
}, top)

describe('webview', options, () => {
  test('the lines of a file that ends them as Windows does, code blocks too', inAll(
    ['# Title', '', 'one', '', '```js', 'a', 'b', '```', '', 'two', '', '```sh', 'c', '```', '', 'end', ''].join('\r\n'),
    async (editor, mode) => {
      await settle(editor)
      const numbers = await editor.page.evaluate(() => [...document.querySelectorAll('.vmd-line-numbers-gutter > div')].map((e) => Number(e.textContent)))
      if (mode === 'sv') assert.deepEqual(numbers.slice(0, 16), Array.from({ length: 16 }, (_, i) => i + 1))
      else assert.deepEqual(numbers, [1, 3, 5, 10, 12, 16])
    }))

  test('what a script shows is next to its line, and follows the text', inAll(text, async (editor, mode) => {
    await run(editor)
    await areInPlace(editor, text, mode)
    const [{ y }] = await icons(editor)
    await scrollTo(editor, 60)
    const moved = (await icons(editor)).length
    assert.ok(moved > 5)
    assert.ok(await editor.page.evaluate((y) => [...document.querySelectorAll('.icons a')]
      .some((icon) => Math.abs(icon.getBoundingClientRect().top + 10 - (y - 60)) < 2), y))
    for (const top of [2500, 6000, 0]) {
      await scrollTo(editor, top)
      await areInPlace(editor, text, mode)
    }
    assert.ok(await editor.page.evaluate(() => window.scrolls > 0))
    assert.equal(await editor.markdown(), text)
  }))

  test('it follows what is typed, and the mode', inEditor(text, async (editor) => {
    await run(editor)
    await editor.placeCaretAfter('paragraph0')
    await editor.page.keyboard.press('Enter')
    await editor.type('new')
    const typed = await editor.lastEdit()
    assert.notEqual(typed, text)
    await setData(editor, '<div id="comments"></div>')
    await areInPlace(editor, typed, 'ir')
    for (const mode of ['wysiwyg', 'sv', 'ir']) {
      await editor.switchTo(mode)
      await areInPlace(editor, typed, mode)
    }
    assert.equal(await editor.markdown(), typed)
  }))

  test('until the data of the new text comes, it stays next to the text that it had', inEditor(text, async (editor) => {
    await run(editor)
    await editor.placeCaretAfter('paragraph0')
    for (const key of ['Enter', 'n', 'e', 'w']) await editor.page.keyboard.press(key)
    const typed = await editor.lastEdit()
    // The lines are still those of the first text
    await areInPlace(editor, text, 'ir')
    const lines = (await icons(editor)).map(({ line }) => line)
    assert.deepEqual(lines, [...new Set(lines)])
    await setData(editor, '<div id="comments" data-comments="three"></div>', typed)
    await areInPlace(editor, typed, 'ir')
    // An older text, as after a change in another editor
    await setData(editor, '<div id="comments"></div>', `before\r\n\r\n${typed.replace(/\n/g, '\r\n')}`)
    await areInPlace(editor, `before\n\n${typed}`, 'ir')
  }))

  test('it moves in the same image as the text', inRealTime(text, async (editor) => {
    // As Sidemark, which waits for the next image
    await run(editor, script.replace('new MutationObserver(render)', 'new MutationObserver(() => requestAnimationFrame(render))'))
    await editor.page.evaluate(() => {
      window.gaps = new Set()
      const block = [...window.vditor.vditor.ir.element.querySelectorAll('p')].find((p) => p.textContent.startsWith('paragraph1'))
      const target = [...document.querySelectorAll('.icons a')].map((icon) => [icon.dataset.at, Math.abs(icon.getBoundingClientRect().top - block.getBoundingClientRect().top)])
        .sort((a, b) => a[1] - b[1])[0][0]
      const channel = new MessageChannel()
      // Once everything is drawn for this image
      channel.port1.onmessage = () => {
        const icon = document.querySelector(`.icons a[data-at="${target}"]`)
        window.gaps.add(Math.round(icon.getBoundingClientRect().top - block.getBoundingClientRect().top))
        requestAnimationFrame(() => channel.port2.postMessage(0))
      }
      channel.port2.postMessage(0)
    })
    await editor.placeCaretAfter('paragraph0')
    for (let i = 0; i < 3; i++) await editor.page.keyboard.press('Enter', { delay: 60 })
    await settle(editor)
    const gaps = await editor.page.evaluate(() => [...window.gaps])
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, gaps.join())
  }))

  test('there is room for it between the line numbers and the marks of the blocks, such as H2', inAll(text, async (editor) => {
    await run(editor)
    const check = async () => {
      const shown = await icons(editor)
      const [numbers, text] = await editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const numbers = document.querySelector('.vmd-line-numbers-clip')
        return [numbers ? numbers.getBoundingClientRect().right : 0,
          element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft)]
      })
      for (const { left, right } of shown) assert.ok(left >= numbers + 8 && right <= text - 30, `${numbers} ${left} ${right} ${text}`)
    }
    await check()
    await editor.page.locator('button[data-type="line-numbers"]').dispatchEvent('click')
    await check()
    assert.equal(await editor.page.locator('.vmd-line-numbers-gutter').count(), 0)
    await editor.page.locator('button[data-type="line-numbers"]').dispatchEvent('click')
    await check()
    assert.ok(await editor.page.locator('.vmd-line-numbers-gutter > div').count() > 5)
  }))

  test('a script cannot reach the text', inAll(text, async (editor) => {
    await run(editor, `
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      window.seen = document.body.textContent + document.querySelectorAll('p, li, textarea, .vditor').length
      while (walker.nextNode()) walker.currentNode.data = 'broken'
      document.querySelectorAll('*').forEach((element) => element.append('broken'))
      document.body.append('broken')`)
    assert.equal(await editor.page.evaluate(() => window.seen), '0')
    assert.equal(await editor.markdown(), text)
    assert.ok(!(await editor.commands()).includes('edit'))
  }))

  test('one can click on it, and the text next to it still takes the clicks', inAll(text, async (editor, mode) => {
    await run(editor)
    const [, { line, y, left, right }] = await icons(editor)
    await editor.page.mouse.click(left + 10, y)
    const sent = await editor.page.evaluate(() => window.sent.filter((m) => m.command === 'open-link'))
    assert.deepEqual(sent, [{ command: 'open-link', href: `some-app://show?line=${line}` }])
    await editor.page.mouse.click(right + 40, y)
    await editor.type('Z')
    assert.match(await editor.lastEdit(), /Z/, mode)
  }))

  test('only the data of the plugins is used, and it can change', inEditor(text, async (editor) => {
    const shown = () => editor.page.evaluate(() => window.shown)
    await run(editor)
    assert.equal(await shown(), 'two')
    await setData(editor, '<div id="comments" data-comments="&lt;b&gt;" onclick="x"><img src="x" onerror="window.isBroken = true"></div><img src="x" onerror="window.isBroken = true">')
    assert.equal(await shown(), '<b>')
    assert.equal(await editor.page.evaluate(() => window.isBroken), undefined)
    assert.equal(await editor.page.locator('.vmd-preview-page img, .vmd-preview-page [onclick]').count(), 0)
  }))

  test('nothing is shown and no room is taken without data', inEditor(text, async (editor) => {
    const padding = () => editor.page.evaluate(() => getComputedStyle(window.vditor.vditor.ir.element).paddingLeft)
    const before = await padding()
    await run(editor, script, '')
    assert.equal(await padding(), before)
    assert.deepEqual(await icons(editor), [])
    await setData(editor, '<div id="comments"></div>')
    assert.notEqual(await padding(), before)
    assert.ok((await icons(editor)).length > 5)
    await setData(editor, '')
    assert.equal(await padding(), before)
    assert.equal(await editor.page.locator('.icons:visible a:visible').count(), 0)
  }))

  test('it is still there after a change of theme', inEditor(text, async (editor) => {
    await run(editor)
    await post(editor, { command: 'update', type: 'init', theme: 'dark', options: {}, content: text })
    await editor.page.waitForSelector('body[data-vmd-ready]')
    await areInPlace(editor, text, 'ir')
  }))

  /** As Sidemark: a click on an icon opens its bubble, or closes it. */
  const bubbles = `
    const gutter = document.createElement('div')
    gutter.innerHTML = [100, 200].map((top) => '<div class="mrsf-preview-gutter-item" style="top: ' + top + 'px"><a class="mrsf-badge" href="some-app://show"></a><div class="mrsf-tooltip"><p>comment</p></div></div>').join('')
    document.body.append(gutter)
    for (const badge of document.querySelectorAll('.mrsf-badge')) {
      badge.addEventListener('click', () => badge.nextSibling.classList.toggle('mrsf-tooltip-visible'))
    }
    window.addEventListener('scroll', () => { window.placed = document.querySelectorAll('.mrsf-tooltip-visible').length })`
  const bubbleStyles = [`.mrsf-preview-gutter-item { position: absolute; left: 40px; pointer-events: auto }
    .mrsf-badge { display: block; width: 20px; height: 20px }
    .mrsf-tooltip { display: none; position: absolute; left: 28px; top: 24px; width: 200px; height: 60px }
    .mrsf-tooltip-visible { display: block }`]
  test('the bubble of a comment opens under the mouse, and a click only opens the link', inEditor(text, async (editor) => {
    const { page } = editor
    await post(editor, { command: 'preview-scripts', scripts: [bubbles], styles: bubbleStyles })
    await setData(editor, '<div id="comments"></div>')
    const shown = async () => {
      await editor.pass(500)
      return page.evaluate(() => [...document.querySelectorAll('.mrsf-tooltip')].map((bubble) => bubble.matches('.mrsf-tooltip-visible')))
    }
    const links = async () => (await editor.commands()).filter((name) => name === 'open-link').length
    const badges = page.locator('.mrsf-badge')
    assert.deepEqual(await shown(), [false, false])
    await badges.nth(0).hover()
    assert.deepEqual(await shown(), [true, false])
    assert.equal(await page.evaluate(() => window.placed), 1)
    await page.locator('.mrsf-tooltip p').nth(0).hover()
    assert.deepEqual(await shown(), [true, false])
    await badges.nth(1).hover()
    assert.deepEqual(await shown(), [false, true])
    assert.equal(await links(), 0)
    await badges.nth(1).click()
    assert.deepEqual(await shown(), [false, false])
    assert.equal(await links(), 1)
    await badges.nth(0).hover()
    assert.deepEqual(await shown(), [true, false])
    await page.mouse.move(600, 400)
    assert.deepEqual(await shown(), [false, false])
    // At once: it is not open yet
    await badges.nth(0).click()
    assert.deepEqual(await shown(), [false, false])
  }))

  describe('the words of the comments of Sidemark', options, () => {
    const comment = (markdown, words, more = {}) => {
      const before = markdown.slice(0, markdown.indexOf(words)).split('\n')
      const inside = words.split('\n')
      const start_column = before.at(-1).length
      return {
        line: before.length, end_line: before.length + inside.length - 1, start_column,
        end_column: (inside.length > 1 ? 0 : start_column) + inside.at(-1).length, ...more,
      }
    }
    const dataFor = (comments, attributes = '') => {
      const json = JSON.stringify(comments).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      return `<div id="mrsf-comment-data" data-vmd-words="true" ${attributes} data-comments="${json}"></div>`
    }
    /** As Sidemark, which highlights the whole block of each comment. */
    const highlight = `
      const observer = new MutationObserver(() => {
        const lines = [...document.querySelectorAll('[data-line]')]
        for (const element of lines) element.classList.remove('mrsf-line-highlight')
        const data = document.getElementById('mrsf-comment-data')
        for (const { line } of JSON.parse(data?.dataset.comments || '[]')) {
          lines.filter((element) => element.dataset.line < line).pop()?.classList.add('mrsf-line-highlight')
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })`
    const start = async (editor, html) => {
      await post(editor, { command: 'preview-scripts', scripts: [highlight], styles: ['.mrsf-line-highlight { background: rgb(1, 2, 3) }'] })
      await setData(editor, html)
    }
    /** The text under each highlight, then the lines whose whole block is highlighted. */
    const look = ({ page }) => page.evaluate(() => {
      const { currentMode, [currentMode]: { element: view } } = window.vditor.vditor
      const isSource = currentMode === 'sv'
      // The text of a textarea has no place: it is the same as in the copy where the lines are measured
      const root = isSource ? document.querySelector('.vmd-line-numbers-copy > div') : view
      const [own, shown] = [root, view].map((element) => element.getBoundingClientRect())
      const [x, y] = isSource ? [shown.left - own.left, shown.top - view.scrollTop - own.top] : [0, 0]
      const marks = [...document.querySelectorAll('.vmd-comment-words > div')].map((mark) => {
        return { rect: mark.getBoundingClientRect(), text: '' }
      })
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      while (walker.nextNode()) {
        const node = walker.currentNode
        // The source of a code whose preview is shown: its letters still have a place
        const { width, height } = node.parentElement.closest('pre')?.getBoundingClientRect() || { width: 1, height: 1 }
        if (!isSource && (width < 1 || height < 1)) continue
        for (let i = 0; i < node.length; i++) {
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          const { left, right, top, bottom, width } = range.getBoundingClientRect()
          const [atX, atY] = [(left + right) / 2 + x, (top + bottom) / 2 + y]
          for (const { rect } of width ? marks.filter(({ rect }) => rect.left < atX && atX < rect.right && rect.top < atY && atY < rect.bottom) : []) {
            marks.find((mark) => mark.rect === rect).text += node.data[i]
          }
        }
      }
      const blocks = [...document.querySelectorAll('.vmd-preview-page [data-line]')]
        .filter((block) => getComputedStyle(block).backgroundColor === 'rgb(1, 2, 3)')
      return { words: marks.map(({ text }) => text.trim()), blocks: blocks.map((block) => Number(block.dataset.line)) }
    })
    const text = '# Title of it\n\none two **three** four five\n\n- item one\n- item two\n\n| cell a | cell b |\n| ------ | ------ |\n| cell c | cell d |\n\nlast one\n'

    const cases = {
      'one word': ['two', ['two']],
      'a part of a word': ['hre', ['hre']],
      'several words, bold ones too': ['two **three** four', ['two three four'], ['two **three** four']],
      // Its marks are shown in the ir mode, as the caret is there
      heading: ['# Title of it\n', ['Title of it'], ['# Title of it']],
      item: ['item two', ['item two']],
      cell: ['cell d', ['cell d']],
      'several blocks': ['five\n\n- item', ['five', 'item'], ['five', '- item']],
    }
    for (const [name, [words, shown, inSource = shown]] of Object.entries(cases)) {
      test(name, inAll(text, async (editor, mode) => {
        await start(editor, dataFor([comment(text, words)]))
        assert.deepEqual(await look(editor), { words: mode === 'sv' || (mode === 'ir' && name === 'heading') ? inSource : shown, blocks: [] })
        assert.equal(await editor.markdown(), text)
        assert.ok(!(await editor.commands()).includes('edit'))
      }))
    }

    test('the color of the icon, without the replies and the resolved ones if they are hidden', inAll(text, async (editor) => {
      const comments = [
        comment(text, 'one two', { resolved: true }),
        comment(text, 'item one', { x_reanchor_status: 'orphaned' }),
        comment(text, 'item two', { reply_to: 'x' }),
        // The same icon for both
        comment(text, 'cell c', { resolved: true }),
        comment(text, 'cell d', { resolved: true }),
        comment(text, 'last'),
      ]
      const colors = () => editor.page.evaluate(() => [...document.querySelectorAll('.vmd-comment-words > div')]
        .map((mark) => getComputedStyle(mark).borderTopColor))
      const [blue, green, orange] = ['rgb(55, 148, 255)', 'rgb(79, 168, 46)', 'rgb(217, 130, 43)']
      await start(editor, dataFor(comments))
      assert.deepEqual((await look(editor)).words, ['one two', '', 'cell c', 'cell d', 'last'], 'not the lost ones')
      assert.deepEqual(await colors(), [green, orange, blue, blue, blue])
      await setData(editor, dataFor(comments, 'data-show-resolved="false"'))
      assert.deepEqual((await look(editor)).words, ['', 'last'])
      assert.deepEqual(await colors(), [orange, blue])
    }))

    test('the whole block without words, or if the user does not want them', inAll(text, async (editor) => {
      await start(editor, dataFor([{ line: 3 }, comment(text, 'last')]))
      assert.deepEqual(await look(editor), { words: ['last'], blocks: [2] })
      await setData(editor, dataFor([comment(text, 'last')]).replace('data-vmd-words="true"', ''))
      assert.deepEqual(await look(editor), { words: [], blocks: [11] })
      await setData(editor, '')
      assert.deepEqual((await look(editor)).words, [])
    }))

    const withBlanks = {
      'front matter': ['---\ntitle: "One"\n\nauthor: "Two"\ndate: 3\n---\n\nend\n', 'title: "One"\n\nauthor: "Two"'],
      code: ['```js\none()\n\ntwo()\nthree()\n```\n\nend\n', 'one()\n\ntwo()'],
      html: ['<div>\n<!-- one\n\ntwo\nthree -->\n</div>\n\nend\n', 'one\n\ntwo'],
    }
    for (const [name, [text, words]] of Object.entries(withBlanks)) {
      test(`on both sides of an empty line: ${name}`, inAll(text, async (editor, mode) => {
        await start(editor, dataFor([comment(text, words)]))
        const shown = await look(editor)
        // A comment of html is not shown
        if (name === 'html' && mode !== 'sv') assert.deepEqual(shown.words, [])
        else assert.deepEqual(shown, { words: words.split('\n').filter(Boolean), blocks: [] })
        assert.equal(await editor.markdown(), text)
      }))
    }

    test('a comment that only has its text', inAll(text, async (editor) => {
      await start(editor, dataFor([{ line: 3, selected_text: 'four five' }, { line: 12, selected_text: 'gone' }]))
      assert.deepEqual(await look(editor), { words: ['four five'], blocks: [11] })
    }))

    test('in the older version, where the words were before they were lost, and nothing to add', inAll(text, async (editor) => {
      await start(editor, '')
      const current = text.replace('one two **three** four five', 'all of it was written again').replace('# Title', 'New\n\n# Title')
      const lost = { id: 'a', line: 3, start_column: 4, end_column: 7, selected_text: 'two', x_reanchor_status: 'orphaned' }
      const kept = { id: 'b', line: 7, end_line: 7, start_column: 2, end_column: 10, selected_text: 'item one' }
      const recent = { id: 'c', line: 1, end_line: 1, start_column: 0, end_column: 3, selected_text: 'New' }
      const show = async (more) => {
        await post(editor, { command: 'preview-data', html: dataFor([lost, kept, recent]), text, ...more })
        await settle(editor)
      }
      await show({ current })
      assert.deepEqual((await look(editor)).words, ['two', 'item one'])
      assert.deepEqual(await editor.page.evaluate(() => [...document.querySelectorAll('.vmd-comment-words > div')].map((e) => e.className)),
        ['vmd-comment-orphaned vmd-comment-lost', 'vmd-comment-open'])
      const isAddShown = () => editor.page.evaluate(() => {
        const page = document.querySelector('.vmd-preview-page')
        const button = Object.assign(document.createElement('a'), { className: 'mrsf-add-button', textContent: '+' })
        page.append(button)
        const { display } = getComputedStyle(button)
        button.remove()
        return display !== 'none'
      })
      assert.equal(await isAddShown(), false)
      await show({})
      assert.equal(await isAddShown(), true)
    }))

    test('words that were lost are only outlined in the older version of a diff', inAll(text, async (editor) => {
      const lost = comment(text, 'one', { x_reanchor_status: 'orphaned', selected_text: 'one' })
      // On the same line: the color of the icon is then the one of several comments
      const html = dataFor([lost, { ...lost, ...comment(text, 'four'), selected_text: 'four' }, comment(text, 'last', { selected_text: 'last' })])
      const shown = async () => {
        await settle(editor)
        return editor.page.evaluate(() => [...document.querySelectorAll('.vmd-comment-words > div')].filter((e) => e.getClientRects().length).length)
      }
      await start(editor, html)
      assert.equal(await shown(), 1)
      assert.deepEqual((await look(editor)).blocks, [], 'nor the whole block')
      await post(editor, { command: 'preview-data', html, text, current: text })
      assert.equal(await shown(), 3)
      await setData(editor, html)
      assert.equal(await shown(), 1)
    }))

    test('a comment whose words were rewritten gets the look of a lost one, even if Sidemark keeps it on its line', inAll(text, async (editor) => {
      const html = dataFor([comment(text, 'two', { selected_text: 'gone', x_reanchor_status: 'anchored' }), comment(text, 'last', { selected_text: 'last' })])
      await start(editor, html)
      const state = () => editor.page.evaluate(() => [
        [...document.querySelectorAll('.vmd-comment-words > div')].map((e) => e.className),
        JSON.parse(document.getElementById('mrsf-comment-data').dataset.comments).map((c) => c.x_reanchor_status),
      ])
      assert.deepEqual(await state(), [['vmd-comment-orphaned vmd-comment-lost', 'vmd-comment-open'], ['orphaned', undefined]])
    }))

    test('they follow what is typed at once, without the new data', inAll(text, async (editor, mode) => {
      if (mode === 'sv') return
      await start(editor, dataFor([comment(text, 'four'), comment(text, 'last one')]))
      const shown = async () => {
        await editor.pass(60)
        return (await look(editor)).words
      }
      await editor.placeCaretAfter('one ')
      for (const key of 'abc') {
        await editor.page.keyboard.press(key)
        assert.deepEqual(await shown(), ['four', 'last one'])
      }
      await editor.placeCaretAfter('fo')
      await editor.page.keyboard.press('x')
      assert.deepEqual(await shown(), ['foxur', 'last one'])
      await editor.placeCaretAfter('five')
      for (let i = 0; i < 3; i++) await editor.page.keyboard.press('Enter')
      assert.deepEqual(await shown(), ['foxur', 'last one'])
      await settle(editor)
      assert.deepEqual(await shown(), ['foxur', 'last one'])
    }))

    test('they do not blink, whatever the pause between two keys', inBothInRealTime(text, async (editor) => {
      await start(editor, dataFor([comment(text, 'four')]))
      await editor.placeCaretAfter('fo')
      await editor.page.evaluate(() => {
        window.counts = new Set()
        const count = (selector) => document.querySelectorAll(selector).length
        const channel = new MessageChannel()
        // Once everything is drawn for this image
        channel.port1.onmessage = () => {
          window.counts.add(`${count('.vmd-comment-words > div')} ${count('.vmd-line-numbers-gutter > div')}`)
          requestAnimationFrame(() => channel.port2.postMessage(0))
        }
        channel.port2.postMessage(0)
      })
      const { length } = await editor.page.locator('.vmd-line-numbers-gutter > div').all()
      // The lines are searched about 150 ms after a key, then drawn
      await editor.page.evaluate(async () => {
        for (let wait = 146; wait < 172; wait++) {
          document.execCommand('insertText', false, 'x')
          const start = performance.now()
          await new Promise((done) => setTimeout(done, wait - 10))
          while (performance.now() - start < wait) await new Promise((done) => setTimeout(done))
          document.execCommand('insertText', false, 'y')
          await new Promise((done) => setTimeout(done, 60))
        }
      })
      assert.deepEqual(await editor.page.evaluate(() => [...window.counts]), [`1 ${length}`])
    }))

    const long = Array.from({ length: 300 }, (_, i) => `text${i} word${i}\n`).join('\n')
    test('in a long text that is scrolled', inAll(long, async (editor) => {
      await start(editor, dataFor([comment(long, 'word2\n'), comment(long, 'word250')]))
      assert.deepEqual((await look(editor)).words, ['word2'])
      await editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        element.scrollTop = element.scrollHeight
      })
      await settle(editor)
      assert.deepEqual((await look(editor)).words, ['word250'])
    }))
  })

  test('a script that fails does not stop the others', inEditor(text, async (editor) => {
    await post(editor, { command: 'preview-scripts', scripts: ['throw new Error()', 'this is not code', script], styles })
    await setData(editor, '<div id="comments"></div>')
    await areInPlace(editor, text, 'ir')
  }))
})
