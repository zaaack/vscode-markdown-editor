// The bars on the left of the text: what changed since the last commit.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { setTimeout: sleep } = require('node:timers/promises')
const { createGit, file, gitFile, startExtension } = require('./helpers/extension-host')
const { inBoth, inEditor, options } = require('./helpers/in-editor')
const { diffLines } = require('../out/line-diff')

const note = '/project/note.md'
const lines = (...all) => all.join('\n')
/** As the extension does. */
const changesOf = (committed, text) =>
  diffLines(committed, text).map(({ originalStart, originalEnd, modifiedStart: start, modifiedEnd: end }) =>
    ({ start, end, kind: start === end ? 'deleted' : originalStart === originalEnd ? 'added' : 'modified' }))

describe('extension', () => {
  const commits = { first: { [note]: 'a\nb\nc' }, second: { [note]: 'a\nB\nc' }, other: {} }
  const added = { start: 3, end: 4, kind: 'added' }
  const all = ({ posted }) => posted.filter((m) => m.command === 'file-changes').map((m) => m.changes)
  /** Longer than the pause before the text is compared */
  const settle = () => sleep(120)
  const open = async (git, text = 'a\nB\nc\nd', settings = {}) => {
    const host = startExtension({ git, ...settings })
    const panel = await host.openSide(file(note), text)
    await panel.send({ command: 'ready' })
    await settle()
    return { host, panel }
  }

  test('the lines added, modified and deleted since the last commit', async () => {
    const git = createGit({ first: { [note]: 'a\nb\nc\nd' } }, 'first')
    const { panel } = await open(git, 'a\nB\nc\n\nnew')
    assert.deepEqual(all(panel), [[{ start: 1, end: 2, kind: 'modified' }, { start: 3, end: 5, kind: 'modified' }]])
    const { panel: other } = await open(git, 'new\na\nc\nd')
    assert.deepEqual(all(other), [[{ start: 0, end: 1, kind: 'added' }, { start: 2, end: 2, kind: 'deleted' }]])
  })

  test('with the command of the explorer too', async () => {
    const host = startExtension({ git: createGit(commits, 'first') })
    const panel = await host.open.explorerMenu(note)
    await panel.send({ command: 'ready' })
    await settle()
    assert.equal(all(panel).length, 1)
  })

  test('again when the text changes, and when the webview is loaded again', async () => {
    const { host, panel } = await open(createGit(commits, 'second'))
    assert.deepEqual(all(panel), [[added]])
    panel.document.getText = () => 'a\nB\nc'
    for (let i = 0; i < 3; i++) host.onDidChangeTextDocument.fire({ document: panel.document, contentChanges: [] })
    await settle()
    assert.deepEqual(all(panel), [[added], []])
    await panel.send({ command: 'ready' })
    assert.deepEqual(all(panel), [[added], [], []])
  })

  test('after a commit, but the file is not read again for the other changes of git', async () => {
    const git = createGit(commits, 'first')
    const { panel } = await open(git)
    git.touch()
    git.commit('second')
    git.touch()
    await settle()
    assert.deepEqual(git.reads, ['first', 'second'])
    assert.deepEqual(all(panel), [[{ start: 1, end: 2, kind: 'modified' }, added], [added]])
    // On a branch without this file
    git.commit('other')
    await settle()
    assert.deepEqual(all(panel).at(-1), undefined)
    assert.equal(all(panel).length, 3)
  })

  test('git that is slow: the last commit wins', async () => {
    const git = createGit(commits, 'first')
    const { show } = git.repository
    git.repository.show = async (ref, fsPath) => {
      if (ref === 'first') await sleep(60)
      return show(ref, fsPath)
    }
    const host = startExtension({ git })
    const panel = await host.openSide(file(note), 'a\nB\nc\nd')
    await panel.send({ command: 'ready' })
    await sleep(10)
    git.commit('second')
    await settle()
    assert.deepEqual(all(panel), [[added]])
  })

  test('a repository that is opened later, or git that is enabled later', async () => {
    const late = createGit(commits, 'second')
    late.repository = null
    const { panel } = await open(late)
    assert.deepEqual(all(panel), [])
    late.open()
    await settle()
    assert.deepEqual(all(panel), [[added]])

    const disabled = createGit(commits, 'second', { enabled: false })
    const { panel: other } = await open(disabled)
    assert.deepEqual(all(other), [])
    disabled.enable()
    await settle()
    assert.deepEqual(all(other), [[added]])
  })

  test('nothing without git, for a file never committed, or for an older version', async () => {
    assert.deepEqual(all((await open()).panel), [])
    assert.deepEqual(all((await open(createGit(commits, 'other'))).panel), [])
    const older = await startExtension({ git: createGit(commits, 'first') }).openSide(gitFile(note, 'HEAD'), 'z')
    await older.send({ command: 'ready' })
    await settle()
    assert.deepEqual(all(older), [])
  })

  test('the setting of the text editor', async () => {
    for (const [value, count] of [['all', 1], ['gutter', 1], ['overview', 1], ['minimap', 0], ['none', 0]]) {
      const { panel } = await open(createGit(commits, 'first'), 'z', { vscodeConfig: { 'scm.diffDecorations': value } })
      assert.equal(all(panel).length, count, value)
      assert.deepEqual(panel.posted.filter((m) => m.command === 'file-changes').map((m) => m.shown), count ? [value] : [])
    }
    const vscodeConfig = {}
    const { host, panel } = await open(createGit(commits, 'second'), undefined, { vscodeConfig })
    vscodeConfig['scm.diffDecorations'] = 'none'
    host.onDidChangeConfiguration.fire({ affectsConfiguration: (name) => name === 'scm.diffDecorations' })
    await settle()
    assert.deepEqual(all(panel), [[added], undefined])
  })

  describe('click on a bar', () => {
    const shown = ({ posted }) => posted.filter((m) => m.command === 'show-change').map((m) => m.line)
    /** What VS Code does: opens the two sides, unless the diff is already in a tab. */
    const openSides = (host, sides) => async (command, original, modified) => {
      if (sides.length) return
      for (const [uri, text] of [[original, 'a\nB\nc'], [modified, 'a\nB\nc\nd']]) {
        sides.push(await host.openSide(uri, text))
      }
      for (const side of sides) await side.send({ command: 'ready' })
    }

    test('opens the diff since the last commit', async () => {
      const { host, panel } = await open(createGit(commits, 'second'))
      await panel.send({ command: 'open-changes', line: 3 })
      const [[command, original, modified, title, { selection }], ...others] = host.executed
      assert.deepEqual(others, [])
      assert.equal(command, 'vscode.diff')
      assert.deepEqual([original, modified].map(String), [`git:${note}?HEAD`, `file://${note}`])
      assert.match(title, /^note\.md /)
      assert.deepEqual(selection.start, { line: 3, character: 0 })
    })

    test('with the command of the explorer too, and without a line', async () => {
      const host = startExtension({ git: createGit(commits, 'first') })
      const panel = await host.open.explorerMenu(note)
      await panel.send({ command: 'ready' })
      await settle()
      await panel.send({ command: 'open-changes' })
      assert.equal(host.executed.length, 1)
      assert.equal(host.executed[0][4].selection.start.line, 0)
    })

    test('the diff shows the change, only once, and not the editor where one clicked', async () => {
      const { host, panel } = await open(createGit(commits, 'second'))
      const sides = []
      host.onCommand = openSides(host, sides)
      await panel.send({ command: 'open-changes', line: 3 })
      assert.deepEqual([panel, ...sides].map(shown), [[], [], [3]])
      // Loaded again
      await sides[1].send({ command: 'ready' })
      assert.deepEqual(shown(sides[1]), [3])
    })

    test('the diff that is already open shows the change', async () => {
      const { host, panel } = await open(createGit(commits, 'second'))
      const sides = []
      host.onCommand = openSides(host, sides)
      for (const line of [3, 1]) await panel.send({ command: 'open-changes', line })
      assert.deepEqual([panel, ...sides].map(shown), [[], [], [3, 1]])
    })

    test('nothing without git', async () => {
      const { host, panel } = await open()
      await panel.send({ command: 'open-changes', line: 3 })
      assert.deepEqual(host.executed, [])
    })
  })

  test('nothing is sent once the editor is closed', async () => {
    const git = createGit(commits, 'second')
    const { panel } = await open(git)
    panel.dispose()
    git.commit('first')
    await settle()
    assert.deepEqual(all(panel), [[added]])
  })
})

describe('webview', options, () => {
  /** The bars, with the text of the blocks that they go along. */
  const bars = ({ page }) => page.evaluate(() => {
    const view = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find((e) => e.offsetParent)
    const blocks = [...view.querySelectorAll('h1, p, li, tr, pre')].filter((e) => e.getClientRects().length && !e.querySelector('p'))
    const shown = [...document.querySelectorAll('.vmd-diff-bar')].filter((e) => e.getClientRects().length)
    return shown.map((bar) => {
      const { top, bottom } = bar.getBoundingClientRect()
      const kind = bar.className.replace(/vmd-diff-(bar)?\s*/g, '')
      if (kind === 'deleted') {
        const middle = (top + bottom) / 2
        const before = blocks.filter((e) => e.getBoundingClientRect().bottom <= middle + 3).pop()
        return `deleted after ${before?.textContent.trim().split('\n')[0] ?? 'nothing'}`
      }
      const along = blocks.filter((e) => {
        const rect = e.getBoundingClientRect()
        const middle = rect.top + Math.min(rect.height / 2, 12)
        return middle > top && middle < bottom
      })
      return `${kind}: ${along.map((e) => e.textContent.replace(/[\s\u200b]+/g, ' ').trim()).join(', ')}`
    })
  })
  const sendChanges = (editor, changes) =>
    editor.page.evaluate((changes) => {
      window.postMessage({ command: 'file-changes', changes }, '*')
      // Until they are drawn
      return new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => setTimeout(resolve))))
    }, changes)
  const waitFor = async (editor, expected) => {
    let found
    for (let i = 0; i < 40; i++) {
      found = await bars(editor)
      try {
        return assert.deepEqual(found, expected)
      } catch {
        await editor.page.waitForTimeout(50)
      }
    }
    assert.deepEqual(found, expected)
  }

  const text = lines(
    'One', '', 'Two', '', 'Three', '', '- item a', '- item b', '', '| a | b |', '| - | - |', '| c | d |', '| e | f |', '',
    'Last', ''
  )
  const cases = {
    'paragraph modified': [text.replace('Two', '2'), ['modified: Two']],
    'paragraph added': [text.replace('Two\n\n', ''), ['added: Two']],
    'paragraphs added together: a single bar': [text.replace('Two\n\nThree\n\n', ''), ['added: Two, Three']],
    'paragraph deleted': [text.replace('Three', 'Gone\n\nThree'), ['deleted after Two']],
    'deleted at the start': ['Gone\n\n' + text, ['deleted after nothing']],
    'item added, row modified': [
      text.replace('- item b\n', '').replace('| c |', '| x |'), ['added: item b', 'modified: cd'],
    ],
    'row deleted': [text.replace('| e |', '| x | y |\n| e |'), ['deleted after cd']],
    'columns of a table only aligned again': [text.replace('| a | b |\n| - | - |', '| a   | b   |\n| --- | --- |'), []],
    'nothing changed': [text, []],
  }
  for (const [name, [committed, expected]] of Object.entries(cases)) {
    test(name, inBoth(text, async (editor) => {
      await sendChanges(editor, changesOf(committed, text))
      await waitFor(editor, expected)
    }))
  }

  const code = lines('Before', '', '```js', 'one()', 'two()', '```', '', 'After', '')
  for (const [name, committed] of Object.entries({
    'line added to a block of code: the block is modified': code.replace('two()\n', ''),
    'line deleted from a block of code: the same': code.replace('two()', 'gone()\ntwo()'),
  })) {
    test(name, inBoth(code, async (editor) => {
      await sendChanges(editor, changesOf(committed, code))
      await editor.page.waitForSelector('.vmd-diff-modified')
      assert.equal((await bars(editor)).length, 1)
      const [bar, before, after] = await editor.page.evaluate(() => {
        const view = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find((e) => e.offsetParent)
        const paragraphs = [...view.querySelectorAll(':scope > p')]
        return [document.querySelector('.vmd-diff-bar'), ...paragraphs].map((e) => {
          const { top, bottom } = e.getBoundingClientRect()
          return { top, bottom }
        })
      })
      assert.ok(bar.top >= before.bottom && bar.bottom <= after.top && bar.bottom - bar.top > 20, JSON.stringify([bar, before, after]))
    }))
  }

  test('in the source, along the lines', inEditor(text, async (editor) => {
    await editor.switchTo('sv')
    await sendChanges(editor, changesOf(text.replace('Two\n\n', '').replace('Last', 'last'), text))
    await editor.page.waitForFunction(() => document.querySelectorAll('.vmd-diff-bar').length === 2)
    const heights = await editor.page.evaluate(() => {
      const source = window.vditor.vditor.sv.element
      const { lineHeight, paddingTop } = getComputedStyle(source)
      const top = source.getBoundingClientRect().top + parseFloat(paddingTop) - source.scrollTop
      const shown = [...document.querySelectorAll('.vmd-diff-bar')].filter((e) => e.getClientRects().length)
    return shown.map((bar) => {
        const rect = bar.getBoundingClientRect()
        return [bar.classList[1], (rect.top - top) / parseFloat(lineHeight), rect.height / parseFloat(lineHeight)].map(
          (value) => typeof value === 'number' ? Math.round(value) : value)
      })
    })
    assert.deepEqual(heights, [['vmd-diff-added', 2, 2], ['vmd-diff-modified', 14, 1]])
  }))

  test('between the line numbers and the text, or on the left without them', inBoth(text, async (editor) => {
    await sendChanges(editor, changesOf(text.replace('Two', '2'), text))
    await waitFor(editor, ['modified: Two'])
    const place = () => editor.page.evaluate(() => {
      const view = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find((e) => e.offsetParent)
      const numbers = document.querySelector('.vmd-line-numbers-gutter > div')
      const bar = document.querySelector('.vmd-diff-bar').getBoundingClientRect()
      return {
        isAfterNumbers: !numbers || bar.left >= numbers.getBoundingClientRect().right,
        isBeforeText: bar.right < view.querySelector('p').getBoundingClientRect().left,
        hasNumbers: !!numbers,
      }
    })
    assert.deepEqual(await place(), { isAfterNumbers: true, isBeforeText: true, hasNumbers: true })
    await editor.page.locator('[data-type="line-numbers"]').dispatchEvent('click')
    assert.deepEqual(await place(), { isAfterNumbers: true, isBeforeText: true, hasNumbers: false })
  }))

  test('a click tells which change to open, and leaves the caret where it is', inBoth(text, async (editor) => {
    const { page } = editor
    await editor.placeCaretAfter('Last')
    await sendChanges(editor, changesOf(text.replace('Two', '2').replace('- item b\n', 'gone\n\n- item b\n').replace('| e |', '| x | y |\n| e |'), text))
    await page.waitForFunction(() => document.querySelectorAll('.vmd-diff-bar').length > 2)
    const count = await page.locator('.vmd-diff-bar').count()
    const expected = await page.evaluate(() => [...document.querySelectorAll('.vmd-diff-bar')].map((bar) => Number(bar.dataset.line)))
    assert.equal(expected[0], 2)
    assert.equal(expected.at(-1), 12, 'where the row was deleted')
    for (let i = 0; i < count; i++) {
      const { x, y, width, height } = await page.evaluate(
        (i) => document.querySelectorAll('.vmd-diff-bar')[i].getBoundingClientRect().toJSON(), i)
      // Beside it: it is thin
      await page.mouse.click(x + width + 2, y + height / 2)
    }
    const opened = await page.evaluate(() => window.sent.filter((m) => m.command === 'open-changes').map((m) => m.line))
    assert.deepEqual(opened, expected)
    assert.match(await page.evaluate(() => getSelection().focusNode.textContent), /Last/)
  }))

  test('the wheel over a bar scrolls the text', inBoth(text + '\nmore\n'.repeat(60), async (editor) => {
    const { page } = editor
    await sendChanges(editor, changesOf(text.replace('Two', '2'), text))
    await page.waitForSelector('.vmd-diff-bar')
    const { x, y } = await page.evaluate(() => document.querySelector('.vmd-diff-bar').getBoundingClientRect().toJSON())
    await page.mouse.move(x + 1, y + 5)
    await page.mouse.wheel(0, 200)
    await page.waitForFunction(() => {
      const view = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find((e) => e.offsetParent)
      return view.scrollTop > 100
    })
  }))

  test('a bar as soon as one types, and it follows the text', inBoth(text, async (editor) => {
    await sendChanges(editor, [])
    await editor.placeCaretAfter('Three')
    await editor.type('!')
    await waitFor(editor, ['modified: Three!'])
    // What the extension answers
    await sendChanges(editor, changesOf(text, text.replace('Three', 'Three!')))
    await waitFor(editor, ['modified: Three!'])
    await editor.placeCaretAfter('One')
    await editor.page.keyboard.press('Enter')
    await editor.type('new')
    await sendChanges(editor, changesOf(text, text.replace('Three', 'Three!').replace('One', 'One\n\nnew')))
    await waitFor(editor, ['added: new', 'modified: Three!'])
  }))

  test('no bar where one types when the file is not in git', inBoth(text, async (editor) => {
    await editor.placeCaretAfter('Three')
    await editor.type('!')
    await editor.page.waitForTimeout(400)
    assert.deepEqual(await bars(editor), [])
  }))

  test('kept when the mode changes, and removed when they are not known any more', inEditor(text, async (editor) => {
    await sendChanges(editor, changesOf(text.replace('Two', '2'), text))
    for (const mode of ['wysiwyg', 'ir', 'sv', 'ir']) {
      await editor.switchTo(mode)
      if (mode === 'sv') await editor.page.waitForSelector('.vmd-diff-bar')
      else await waitFor(editor, ['modified: Two'])
    }
    await sendChanges(editor)
    await waitFor(editor, [])
  }))

  test('in a diff, its colors replace the bars, and its buttons go away with it', inBoth(text, async (editor) => {
    const { page } = editor
    await sendChanges(editor, changesOf(text.replace('Two', '2'), text))
    await waitFor(editor, ['modified: Two'])
    const isShown = () => page.evaluate(() => !!document.querySelector('[data-type="next-change"]').getClientRects().length)
    assert.equal(await isShown(), false)
    assert.ok(!(await editor.commands()).includes('diff-layout'))
    const setDiff = (ranges) =>
      page.evaluate((ranges) => window.postMessage({ command: 'diff', side: 'modified', ranges }, '*'), ranges)
    await setDiff([{ start: 4, end: 5 }])
    await page.waitForSelector('.vmd-diff-block')
    assert.deepEqual([await bars(editor), await isShown()], [[], true])
    await setDiff()
    await waitFor(editor, ['modified: Two'])
    assert.equal(await isShown(), false)
  }))
})
