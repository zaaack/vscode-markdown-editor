// The words that changed, inside the blocks that a diff marks.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, gitFile, startExtension } = require('./helpers/extension-host')
const { inEditor, options } = require('./helpers/in-editor')
const { cpuTime } = require('./helpers/time')
const { diffLines, linesOf, rangesOf } = require('../out/line-diff')
const { diffWords, splitWords } = require('../out/word-diff')

const lines = (...all) => all.join('\n')
/** What the extension sends to each side. */
const rangesFor = (original, modified, side) => {
  const changes = diffLines(original, modified)
  return rangesOf(changes, side).map((range, i) => {
    const words = diffWords(linesOf(original), linesOf(modified), changes[i])?.[side]
    return words ? { ...range, words } : range
  })
}
const changedIn = (original, modified, side) => {
  const [{ words }] = rangesFor(original, modified, side)
  return words?.filter(({ isChanged }) => isChanged).map(({ text, line }) => `${line}:${text}`)
}

describe('words', () => {
  test('split', () => {
    const split = (text) => splitWords(text).map(({ text }) => text)
    assert.deepEqual(split("l'été  de_2024, **ok**\u200b"), ['l', "'", 'été', 'de_2024', ',', '*', '*', 'ok', '*', '*'])
    assert.deepEqual(split('abc漢字です 😀'), ['abc', '漢', '字', 'で', 'す', '😀'])
  })
  test('only what differs', () => {
    assert.deepEqual(changedIn('a\none two three', 'a\none 2 three four', 'original'), ['1:two'])
    assert.deepEqual(changedIn('a\none two three', 'a\none 2 three four', 'modified'), ['1:2', '1:four'])
    assert.deepEqual(changedIn('one two', 'one two three', 'original'), [])
  })
  test('the whole lines when words tell nothing', () => {
    assert.equal(changedIn('a', 'a\n\nb', 'modified'), undefined, 'a side is empty')
    assert.equal(changedIn('one two', 'three four', 'modified'), undefined, 'all differs')
    assert.equal(changedIn('one two', 'one  two', 'modified'), undefined, 'only spaces')
  })
  test('a line more in a paragraph', () => {
    assert.deepEqual(changedIn('a\nb', 'a\nb\nc d', 'modified'), ['2:c', '2:d'])
    assert.deepEqual(changedIn('a\nb', 'a\nb\nc d', 'original'), [])
    assert.deepEqual(changedIn('> a\n> b\n> c', '> a\n> c', 'original'), ['1:>', '1:b'])
    assert.deepEqual(changedIn('- a\n  b\n- c', '- a\n- c', 'original'), ['1:b'])
    // Not in the same paragraph
    for (const added of ['- b', '1. b', '| b |', '# b', '```', '', '---', '<div>', '[b]: c']) {
      assert.equal(changedIn('a', `a\n${added}`, 'modified'), undefined, added)
    }
    for (const before of ['# a', '| a |', '']) assert.equal(changedIn(before, `${before}\nb`, 'modified'), undefined, before)
  })
  test('a very long text does not block', () => {
    const text = (word) => Array.from({ length: 2400 }, (_, i) => word + i).join(' ')
    const time = cpuTime(() => assert.equal(changedIn(text('a'), text('b'), 'modified'), undefined))
    assert.ok(time < 1500, `${time} ms`)
  })
  test('the extension sends them to both sides', async () => {
    const host = startExtension()
    const panels = [
      await host.openSide(gitFile('/project/note.md', 'HEAD'), 'one two'),
      await host.openSide(file('/project/note.md'), 'one 2'),
    ]
    const sent = panels.map(({ posted }) => posted.filter((m) => m.command === 'diff').pop().ranges[0].words)
    assert.deepEqual(sent.map((words) => words.filter((word) => word.isChanged)), [
      [{ text: 'two', line: 0, isChanged: true }], [{ text: '2', line: 0, isChanged: true }],
    ])
  })
})

describe('webview', options, () => {
  const send = async ({ page }, original, modified, side = 'modified') => {
    await page.evaluate(([side, ranges]) => window.postMessage({ command: 'diff', side, ranges }, '*'),
      [side, rangesFor(original, modified, side)])
    await page.waitForTimeout(400)
  }
  /** The text under each mark of words, whether each block is pale, and tells of a hidden change. */
  const look = ({ page }) => page.evaluate(() => {
    const { currentMode } = window.vditor.vditor
    const view = window.vditor.vditor[currentMode].element
    const chars = []
    const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      if (node.parentElement.closest('.vditor-ir__marker')?.getBoundingClientRect().width === 0) continue
      for (let i = 0; i < node.length; i++) {
        const range = document.createRange()
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const { left, right, top, bottom } = range.getBoundingClientRect()
        if (right > left) chars.push({ text: node.data[i], x: (left + right) / 2, y: (top + bottom) / 2 })
      }
    }
    const words = [...document.querySelectorAll('.vmd-diff-marks > .vmd-diff-word')].map((mark) => {
      const { left, right, top, bottom } = mark.getBoundingClientRect()
      return chars.filter(({ x, y }) => x > left && x < right && y > top && y < bottom).map(({ text }) => text).join('')
    })
    const blocks = [...document.querySelectorAll('.vmd-diff-marks > .vmd-diff-block')]
      .map((block) => {
        const { top, height } = block.getBoundingClientRect()
        const isHidden = [...document.querySelectorAll('.vmd-diff-marks > .vmd-diff-hidden')].some((mark) => {
          const rect = mark.getBoundingClientRect()
          return rect.top === top && rect.height === height && rect.width === 4
        })
        return (block.matches('.vmd-diff-partial') ? 'pale' : 'full') + (isHidden ? ', hidden change' : '')
      })
    return { words, blocks }
  })

  const pale = (...words) => ({ words, blocks: ['pale'] })
  const full = (...words) => ({ words, blocks: ['full'] })
  const hidden = (...words) => ({ words, blocks: ['pale, hidden change'] })
  // Original, modified, what is seen in the modified text (in wysiwyg mode too, unless there is another one)
  const cases = {
    'a word': ['one two three four', 'one 2 three four', pale('2')],
    'words that follow each other': ['one two three four five', 'one new words three four five', pale('new words')],
    'words removed': ['one two three four', 'one three four', pale()],
    'word in bold': ['one **two** three', 'one **2** three', pale('2')],
    'part of a word in bold': ['one a**bc** three', 'one a**de** three', pale('de')],
    'new words in bold': ['one two three four', 'one two **big news** three four', pale('big news')],
    'same words, now in bold': ['one two three four', 'one **two** three four', hidden()],
    'url of a link': ['see [the page](http://a.b/old) now', 'see [the page](http://a.b/new) now', hidden()],
    'a word and its color': [
      'one two <span style="color:red">red</span> three', 'one two <span style="color:blue">sky</span> three', hidden('sky'),
    ],
    'nearly all is new': ['one two three four five', 'one 2 3 4 5', full()],
    'nearly all is new, after the same start': ['one two three four', 'one two three 4 5 6 7 8 9 10', pale('4 5 6 7 8 9 10')],
    'nearly all is new, before the same end': ['four one two three', '4 5 6 7 8 9 10 one two three', pale('4 5 6 7 8 9 10')],
    heading: ['## The old title', '## The new title', pale('new')],
    'item with a list inside': ['- the first item\n  - inside', '- the last item\n  - inside', pale('last')],
    'cell of a table': ['| a   | b   |\n| --- | --- |\n| c d | e f |', '| a   | b     |\n| --- | ----- |\n| c d | e new |', pale('new')],
    code: ['```\nlet a = 1\nlet b = 2\n```', '```\nlet a = 1\nlet c = 2\n```', pale('c')],
    'text beside a formula': ['with $x^2$ and one', 'with $x^2$ and two', pale('two')],
    'before a line break': ['60 rows,<br> all of them full', '59 rows,<br> all of them full', pale('59')],
    'after a line break': ['60 rows,<br/>all of them full', '60 rows,<br/>none of them full', pale('none')],
    'line break and text added in a cell': [
      '| a | b         |\n| - | --------- |\n| c | d e f g h |\n| i | j         |',
      '| a | b                |\n| - | ---------------- |\n| c | d e f g h<br>new |\n| i | j                |', pale('new'),
    ],
    'only a line break added': ['one two three four five', 'one two three<br>four five', hidden()],
    'key added': ['one two three four five', 'one two three four five <kbd>new</kbd>', pale('new')],
    'line break in a heading': ['## The old<br>title', '## The new<br>title', pale('new')],
    'line break in an item': ['- the first<br>item of all', '- the last<br>item of all', pale('last')],
    'beside a comment': ['one two <!-- note --> three four', 'one 2 <!-- note --> three four', pale('2')],
    'only a comment': ['one two <!-- old --> three', 'one two <!-- new --> three', hidden(), pale('new')],
    'beside an entity': ['one two &copy; three', 'one 2 &copy; three', pale('2')],
    'beside a letter written as an entity': ['un caf&eacute; noir', 'un caf&eacute; long', pale('long')],
    'line added at the end of a paragraph': ['one two three', 'one two three\nlast line', pale('last line')],
    'line added in a paragraph': ['one two three\nsix seven eight', 'one two three\nfour five\nsix seven eight', pale('four five')],
    'line removed at the end of a paragraph': ['one two three\nlast line', 'one two three', pale()],
    'line removed at the start of a paragraph': ['first line\none two three', 'one two three', pale()],
    'line removed in an alert': ['> [!WARNING]\n> one two three four\n> last line', '> [!WARNING]\n> one two three four', pale()],
    'type of an alert': ['> [!NOTE]\n> one two three', '> [!TIP]\n> one two three', pale('')],
    'type and text of an alert': ['> [!NOTE]\n> one two three', '> [!TIP]\n> one 2 three', pale('', '2')],
    'line removed in an item': ['- one two three\n  last line\n- other', '- one two three\n- other', pale()],
    'line added in some code': ['```\none two\n```', '```\none two\nthree\n```', full()],
    'word repeated in what is hidden': ['go [here](http://here.b) or home', 'go [there](http://here.b) or home', pale('there')],
  }
  for (const mode of ['ir', 'wysiwyg']) {
    for (const [name, [original, modified, inIr, inWysiwyg = inIr]] of Object.entries(cases)) {
      const [a, b] = [original, modified].map((text) => lines('start', '', text, '', 'end', ''))
      test(`${mode}: ${name}`, inEditor(b, async (editor) => {
        await editor.switchTo(mode)
        await send(editor, a, b)
        assert.deepEqual(await look(editor), mode === 'ir' ? inIr : inWysiwyg)
        assert.equal(await editor.markdown(), b)
      }))
    }

    test(`${mode}: the older version shows what was removed`, inEditor('one two three four\n', async (editor) => {
      await editor.switchTo(mode)
      await send(editor, 'one two three four\n', 'one three 4\n', 'original')
      assert.deepEqual(await look(editor), pale('two', 'four'))
    }, { readOnly: true }))

    const comment = '<!-- HTML comment: it must stay in the file -->'
    const newComment = "<!-- HTML comment: it is new, but still not shown on the screen -->"
    test(`${mode}: the words of a comment, once it is open`, inEditor(lines(newComment, '', 'end', ''), async (editor) => {
      await editor.switchTo(mode)
      await send(editor, lines(comment, '', 'end', ''), lines(newComment, '', 'end', ''))
      assert.deepEqual(await look(editor), hidden())
      const { x, y } = await editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const { left, top, height } = element.querySelector('[data-type="html-block"]').getBoundingClientRect()
        return { x: left + 20, y: top + height / 2 }
      })
      await editor.page.mouse.click(x, y)
      await editor.page.waitForTimeout(300)
      assert.deepEqual(await look(editor), pale('is', 'new,', 'but', 'still', 'not', 'shown', 'on', 'screen'))
      assert.equal(await editor.markdown(), lines(newComment, '', 'end', ''))
    }))

    test(`${mode}: the words follow the marks that open before them`, inEditor(lines('one **bold** new', '', 'end', ''), async (editor) => {
      await editor.switchTo(mode)
      await send(editor, lines('one **bold** old', '', 'end', ''), lines('one **bold** new', '', 'end', ''))
      const isOnWord = () => editor.page.evaluate(() => {
        const { currentMode, [currentMode]: { element } } = window.vditor.vditor
        const text = [...element.querySelector('p').childNodes].pop()
        const range = document.createRange()
        range.setStart(text, text.data.indexOf('new'))
        range.setEnd(text, text.data.indexOf('new') + 3)
        const mark = document.querySelector('.vmd-diff-marks > .vmd-diff-word').getBoundingClientRect()
        return Math.abs(mark.left - range.getBoundingClientRect().left) < 2
      })
      assert.ok(await isOnWord())
      await editor.placeCaretAfter('bo')
      await editor.page.keyboard.press('ArrowRight')
      await editor.page.waitForTimeout(300)
      assert.equal(await editor.page.evaluate(() => !!document.querySelector('.vditor-ir__node--expand')), mode === 'ir')
      assert.ok(await isOnWord())
    }))

    // What is shown in place of a source that has changed, then this source once it is open
    const rendered = {
      formula: ['one two $a + n$ three', 'one two $a + m$ three', '.katex-html', ['m']],
      'formula in a table': [
        '| a         | b             |\n| --------- | ------------- |\n| one $x+1$ | two $n^2 + 1$ |',
        '| a         | b             |\n| --------- | ------------- |\n| one $x+1$ | two $m^2 + 1$ |', 'td:last-child .katex-html', ['m'],
      ],
      'formula of its own': ['$$\na + n\n$$', '$$\na + m\n$$', '.katex-html', ['m']],
      'formula that is new': ['one two three', 'one two $m$ three', '.katex-html', ['m']],
      entity: ['one two &copy; three', 'one two &reg; three', '[data-type="html-entity"] > :last-child', ['reg']],
    }
    for (const [name, [original, modified, target, words]] of Object.entries(rendered)) {
      const [a, b] = [original, modified].map((text) => lines(text, '', 'end', ''))
      test(`${mode}: what replaces a source that has changed: ${name}`, inEditor(b, async (editor) => {
        await editor.switchTo(mode)
        await editor.page.waitForTimeout(500)
        const text = await editor.markdown()
        await send(editor, a, b)
        const { marks, place } = await editor.page.evaluate((target) => {
          const rectOf = (element) => {
            const { left, top, right, bottom } = element.getBoundingClientRect()
            return [left, top, right, bottom]
          }
          const { currentMode, [currentMode]: { element } } = window.vditor.vditor
          const shown = element.querySelector(target)
          const parts = [...shown.querySelectorAll('.base')].map(rectOf)
          const place = parts.length
            ? [0, 1, 2, 3].map((side) => Math[side < 2 ? 'min' : 'max'](...parts.map((part) => part[side])))
            : rectOf(shown)
          return { marks: [...document.querySelectorAll('.vmd-diff-marks > .vmd-diff-word')].map(rectOf), place }
        }, target)
        assert.equal(marks.length, 1)
        assert.ok(marks[0].every((side, i) => Math.abs(side - place[i]) < 2), `${marks[0]} / ${place}`)
        assert.deepEqual((await look(editor)).blocks, ['pale'], 'nothing is hidden any more')
        await editor.page.mouse.click((place[0] + place[2]) / 2, (place[1] + place[3]) / 2)
        await editor.page.waitForTimeout(300)
        const open = await look(editor)
        assert.deepEqual([open.words.map((word) => word.replace(/[$&;\u200b]/g, '')).filter(Boolean), open.blocks], [words, ['pale']])
        assert.equal(await editor.markdown(), text)
      }))
    }

    const alert = lines('> [!WARNING]', '> one two three four', '> last line', '', 'end', '')
    test(`${mode}: the older version shows the line removed in an alert`, inEditor(alert, async (editor) => {
      await editor.switchTo(mode)
      await send(editor, alert, alert.replace('> last line\n', ''), 'original')
      assert.deepEqual(await look(editor), pale('last line'))
      assert.equal(await editor.page.locator('.vmd-diff-place').count(), 0)
    }, { readOnly: true }))

    test(`${mode}: a word that is scrolled out of a wide table`, inEditor(
      lines(`|${' a |'.repeat(60)}`, `|${' - |'.repeat(60)}`, `|${' text |'.repeat(59)} new |`, ''),
      async (editor) => {
        await editor.switchTo(mode)
        const text = await editor.markdown()
        await send(editor, text.replace('new', 'old'), text)
        assert.deepEqual(await look(editor), hidden())
        await editor.page.evaluate(() => {
          const view = window.vditor.vditor[window.vditor.vditor.currentMode].element
          view.querySelector('table').scrollLeft = 1e5
        })
        await editor.page.waitForTimeout(100)
        assert.deepEqual(await look(editor), pale('new'))
      }))

    for (const [name, wrap] of Object.entries({
      paragraph: (text) => text,
      cell: (text) => lines('| a | b |', '| - | - |', `| first | ${text} |`),
    })) {
      const [a, b] = ['one two three four', 'one 2 three four'].map((text) => lines(wrap(text), '', 'end', ''))
      test(`${mode}: what is typed is shown at once, without blinking: ${name}`, inEditor(b, async (editor) => {
        await editor.switchTo(mode)
        // In a block that is as before, then in one that had changes
        for (const [original, start] of [[b, []], [a, ['2']]]) {
          await send(editor, original, b)
          assert.deepEqual((await look(editor)).words, start)
          await editor.placeCaretAfter('three')
          await editor.page.evaluate(() => {
            window.counts = []
            window.isWatching = true
            const watch = () => {
              window.counts.push(document.querySelectorAll('.vmd-diff-word').length)
              if (window.isWatching) requestAnimationFrame(() => setTimeout(watch))
            }
            requestAnimationFrame(() => setTimeout(watch))
          })
          await editor.type(' new')
          await editor.page.waitForTimeout(500)
          const counts = await editor.page.evaluate(() => {
            window.isWatching = false
            return window.counts
          })
          assert.ok(counts.every((count, i) => !i || count >= counts[i - 1]), counts.join())
          assert.deepEqual(await look(editor), pale(...start, 'new'))
          for (let i = 0; i < 4; i++) await editor.page.keyboard.press('Backspace')
          await editor.page.waitForTimeout(100)
          assert.deepEqual((await look(editor)).words, start)
          // The editor aligns the columns again
          const withoutPadding = (text) => text.replace(/ +(?=\|)/g, ' ').replace(/-+/g, '-')
          assert.equal(withoutPadding(await editor.markdown()), withoutPadding(b))
        }
      }))
    }
  }
})
