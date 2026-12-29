// What is typed is written in the file as small changes, not as the whole text again.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { file, startExtension } = require('./helpers/extension-host')
const { cpuTime } = require('./helpers/time')

const note = '/project/note.md'
const lines = (...all) => all.join('\n')

describe('changes', () => {
  // Its module is only loaded with `vscode`
  startExtension()
  const { changesBetween } = require('../out/write-changes')
  const apply = (before, changes) =>
    changes.reduceRight((text, { start, end, text: added }) => text.slice(0, start) + added + text.slice(end), before)
  /** What is replaced, and by what. */
  const between = (before, after) => {
    const changes = changesBetween(before, after)
    assert.equal(apply(before, changes), after)
    return changes.map(({ start, end, text }) => [before.slice(start, end), text])
  }

  test('only what is typed', () => {
    const text = lines('# title', '', 'some text', '', '- item', '- other', '')
    assert.deepEqual(between(text, text), [])
    assert.deepEqual(between(text, text.replace('some', 'some new')), [['', 'new ']])
    assert.deepEqual(between(text, text.replace('some text', 'text')), [['some ', '']])
    assert.deepEqual(between(text, text.replace('- item', '- new\n- item')), [['', '\n- new']])
    assert.deepEqual(between(text, text.replace('some text\n\n', '')), [['\nsome text\n', '']])
  })

  test('the lines added before a paragraph are not at its start, where a comment would stay', () => {
    const text = lines('one', '', 'two', '')
    for (const added of ['\n', '\n\n\n', 'new\n\n']) {
      const [{ start, end, text: written }, ...others] = changesBetween(text, text.replace('two', added + 'two'))
      assert.deepEqual([others, end - start, written.length], [[], 0, added.length])
      assert.ok(start < text.indexOf('two'))
    }
  })

  test('a paragraph that is cut in two is only cut', () => {
    const text = lines('before', '', '# the title of this long text about something', '', 'after', '')
    for (const added of ['\n\n', '\n\n\n\n\n', '\n\nx']) {
      assert.deepEqual(between(text, text.replace('title ', `title${added}`)), [[' ', added]])
    }
  })

  test('several changes at once', () => {
    const text = lines('a one', '', 'b', '', 'c', '', 'd two', '')
    assert.deepEqual(between(text, text.replace('one', 'new').replace('two', '')), [['one', 'new'], ['two', '']])
  })

  test('at both ends of the file', () => {
    for (const [before, after, expected] of [
      ['a', 'a\nb', [['', '\nb']]], ['a\nb', 'a', [['\nb', '']]], ['a\n', 'a', [['\n', '']]], ['a', 'a\n', [['', '\n']]],
      ['', 'a\n', [['', 'a\n']]], ['a\n', '', [['a\n', '']]], ['a\nb', 'b', [['a\n', '']]], ['b', 'a\nb', [['', 'a\n']]],
      ['a', 'b', [['a', 'b']]],
    ]) assert.deepEqual(between(before, after), expected, JSON.stringify([before, after]))
  })

  test('the spaces that only align a table are written too', () => {
    const text = lines('| a | b |', '| - | - |', '| c | d |', '')
    const aligned = lines('| a  | b |', '| -- | - |', '| cc | d |', '')
    between(text, aligned)
    between(aligned, text)
  })

  test('an emoji is never cut in two', () => {
    // They only differ by their first or second half
    for (const [a, b] of [['😀', '😁'], ['😀', '🤀'], ['x😀y', 'x😁y'], ['😀😀', '😀']]) {
      for (const change of changesBetween(a, b)) assert.ok(change.text.isWellFormed(), `${a} ${b}`)
      for (const [removed] of between(a, b)) assert.ok(removed.isWellFormed(), `${a} ${b}`)
    }
  })

  test('the result is always the text of the editor', () => {
    let seed = 1
    const random = (max) => (seed = (seed * 48271) % 2147483647) % max
    const parts = ['', '', 'a', 'b', '- a', '- b', '| a | b |', '| a  | b |', '| - | - |', '~~~', 'some words here', 'some other words', '😀 a', '😁 a', '  ']
    const text = () => Array.from({ length: random(12) }, () => parts[random(parts.length)])
    for (let i = 0; i < 4000; i++) {
      const before = text()
      const after = [...before]
      for (let n = random(4) + 1; n; n--) after.splice(random(after.length + 1), random(3), ...text().slice(0, random(4)))
      const changes = changesBetween(before.join('\n'), after.join('\n'))
      assert.equal(apply(before.join('\n'), changes), after.join('\n'))
      changes.slice(1).forEach(({ start }, n) => assert.ok(start > changes[n].end, JSON.stringify([before, after])))
    }
  })

  test('a long text whose lines nearly all change', () => {
    const text = (word) => Array.from({ length: 6000 }, (_, i) => `${word} ${i}`).join('\n')
    const time = cpuTime(() => between(text('old'), text('new')))
    assert.ok(time < 5000, `${time} ms`)
  })
})

describe('extension', () => {
  const open = async (text) => {
    const host = startExtension()
    return { host, panel: await host.openSide(file(note), text) }
  }
  const send = (panel, content, command = 'edit') => {
    panel.active = true
    return panel.send({ command, content })
  }

  test('what is typed, whatever the ends of the lines of the file', async () => {
    for (const eol of ['\n', '\r\n']) {
      const { host, panel } = await open(['one', '', 'two', '', 'three', ''].join(eol))
      await send(panel, 'one\n\nnew\n\ntwo\n\nthree 3\n')
      assert.deepEqual(host.applied.map((texts) => texts.length), [2])
      assert.deepEqual(host.applied[0][1], ' 3')
      assert.deepEqual(host.edits, [['one', '', 'new', '', 'two', '', 'three 3', ''].join(eol)])
    }
  })

  test('with the command of the explorer too', async () => {
    const host = startExtension()
    const panel = await host.open.explorerMenu(note)
    await send(panel, 'a\n\nb')
    await send(panel, 'a\n\nbc')
    assert.deepEqual(host.applied, [['a\n\nb'], ['c']])
  })

  test('nothing when the text is the same', async () => {
    const { host, panel } = await open('one\r\ntwo')
    await send(panel, 'one\ntwo')
    assert.deepEqual(host.edits, [])
  })

  test('one after the other, even when they are sent together', async () => {
    const { host, panel } = await open('a')
    await Promise.all([send(panel, 'a b'), send(panel, 'a b c'), send(panel, 'a b c d', 'save')])
    assert.deepEqual(host.edits, ['a b', 'a b c', 'a b c d'])
    assert.deepEqual(host.applied, [[' b'], [' c'], [' d']])
  })

  test('again when VS Code refuses it', async () => {
    const { host, panel } = await open('a')
    host.refusedEdits = 1
    await send(panel, 'a b')
    assert.deepEqual(host.edits, ['a b'])
  })
})
