// Ctrl+Z: what it undoes, where the caret and the view are after it, and who undoes: the editor or VS Code.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')
const { startExtension, file } = require('./helpers/extension-host')

const inModes = (modes) => (name, markdown, check, init = {}) => {
  for (const mode of modes) {
    test(`${mode}: ${name}`, inEditor(markdown, (editor) => check(editor, mode), { ...init, options: { mode, ...init.options } }))
  }
}
const inBothModes = inModes(['ir', 'wysiwyg'])
const inAllModes = inModes(['ir', 'wysiwyg', 'sv'])

const long = Array.from({ length: 90 }, (_, i) => `Text ${i}.`).join('\n\n') + '\n'

/** The history is only written after a pause. */
const pause = (editor) => editor.page.waitForTimeout(1000)
const typeAfter = async (editor, text, typed) => {
  await editor.placeCaretAfter(text)
  await editor.type(typed)
  await pause(editor)
}
const steps = (editor) => editor.page.evaluate(() => {
  const { currentMode, undo } = window.vditor.vditor
  return [undo[currentMode].undoStack.length, undo[currentMode].redoStack.length]
})
const scrollTop = (editor, top) => editor.page.evaluate((top) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  if (top !== undefined) element.scrollTop = top
  return element.scrollTop
}, top)
const waitFrames = (editor) =>
  editor.page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
/** Whether the block that has `text` is on the screen. */
const isShown = (editor, text) => editor.page.evaluate((text) => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const block = [...element.children].find((block) => block.textContent === text)
  const { top, bottom } = block.getBoundingClientRect()
  const view = element.getBoundingClientRect()
  return top >= view.top && bottom <= view.bottom
}, text)

/** Notes what is in the text, to know later what was replaced: `inside` has the same for what is drawn. */
const noteBlocks = (editor) => editor.page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  window.noted = { blocks: [...element.children], inside: [...element.querySelectorAll('.katex, .hljs, svg, td')] }
})
/** The blocks that are not the ones that were noted any more, and whether something was drawn again elsewhere. */
const replacedBlocks = (editor) => editor.page.evaluate(() => {
  const { currentMode, [currentMode]: { element } } = window.vditor.vditor
  const { blocks, inside } = window.noted
  const isKept = (block) => blocks.includes(block)
  return {
    replaced: [...element.children].filter((block) => !isKept(block)).map((block) => block.textContent.replace(/\u200b/g, '').trim()),
    isDrawnAgain: inside.some((part) => !element.contains(part) && blocks.some((block) => element.contains(block) && block.contains(part))),
  }
})

describe('the caret after an undo', options, () => {
  inAllModes('is where the change was, not where the previous one was', long, async (editor) => {
    await typeAfter(editor, 'Text 2', 'A')
    await typeAfter(editor, 'Text 70', 'B')
    await editor.page.keyboard.press('Control+z')
    assert.equal(await editor.markdown(), long.replace('Text 2.', 'Text 2A.').replace('Text 2A0', 'Text 20'))
    await editor.type('C')
    assert.match(await editor.markdown(), /Text 70C\./)
  })

  inAllModes('is where the change was, for the first one', long, async (editor) => {
    await typeAfter(editor, 'Text 70', 'A')
    await editor.page.keyboard.press('Control+z')
    assert.equal(await editor.markdown(), long)
    await editor.type('B')
    assert.match(await editor.markdown(), /Text 70B\./)
  })

  inAllModes('is after the change once it is redone', long, async (editor) => {
    await typeAfter(editor, 'Text 2', 'A')
    await typeAfter(editor, 'Text 70', 'B')
    await editor.page.keyboard.press('Control+z')
    await editor.page.keyboard.press('Control+y')
    await editor.type('C')
    assert.match(await editor.markdown(), /Text 70BC\./)
  })

  // The columns of a table are aligned again
  const squeeze = (text) => text.replace(/ +/g, ' ').replace(/-+ \|/g, '- |')
  const blocks = '# Title one\n\n- item one\n- item two\n\n| a | b |\n| - | - |\n| cell | two |\n\nSome **bold text** and `code here`\n\nend\n'
  for (const [name, text] of [
    ['a heading', 'Title'], ['a list', 'item t'], ['a table', 'cel'], ['bold text', 'bold'], ['code', 'code'],
  ]) {
    inBothModes(`is right in ${name}`, blocks, async (editor) => {
      await typeAfter(editor, 'end', 'A')
      await typeAfter(editor, text, 'B')
      await editor.page.keyboard.press('Control+z')
      assert.equal(squeeze(await editor.markdown()), blocks.replace('end', 'endA'))
      await editor.type('C')
      assert.equal(squeeze(await editor.markdown()), blocks.replace('end', 'endA').replace(text, text + 'C'))
    })
  }

  inBothModes('is right after a new paragraph', long, async (editor) => {
    await typeAfter(editor, 'Text 2', 'A')
    await editor.placeCaretAfter('Text 70')
    await editor.page.keyboard.press('Enter')
    await editor.type('B')
    await editor.page.keyboard.press('Control+z')
    await editor.type('C')
    assert.match(await editor.markdown(), /Text 70C\./)
  })
})

describe('the view after an undo', options, () => {
  inBothModes('does not move when the change is on the screen', long, async (editor) => {
    await typeAfter(editor, 'Text 2', 'A')
    await scrollTop(editor, 1500)
    await typeAfter(editor, 'Text 50', 'B')
    const top = await scrollTop(editor)
    await editor.page.keyboard.press('Control+z')
    await waitFrames(editor)
    assert.equal(await scrollTop(editor), top)
  })

  inBothModes('goes to the change when it is not on the screen', long, async (editor) => {
    await typeAfter(editor, 'Text 70', 'A')
    for (const key of ['Control+z', 'Control+y']) {
      await scrollTop(editor, 0)
      await editor.page.keyboard.press(key)
      await waitFrames(editor)
      assert.ok(await isShown(editor, key === 'Control+z' ? 'Text 70.' : 'Text 70A.'), key)
    }
  })

  inBothModes('does not move when one of the blocks that change is on the screen', long, async (editor) => {
    await scrollTop(editor, 1500)
    await editor.placeCaretAfter('Text 45')
    for (let i = 0; i < 40; i++) await editor.page.keyboard.press('Shift+ArrowDown')
    await editor.page.keyboard.press('Backspace')
    await pause(editor)
    assert.doesNotMatch(await editor.markdown(), /Text 46/)
    const top = await scrollTop(editor)
    await editor.page.keyboard.press('Control+z')
    await waitFrames(editor)
    assert.equal(await editor.markdown(), long)
    assert.equal(await scrollTop(editor), top)
  })

  test('sv: does not move when the change is on the screen', inEditor(long, async (editor) => {
    await typeAfter(editor, 'Text 50', 'A')
    const top = await scrollTop(editor)
    await editor.page.keyboard.press('Control+z')
    await waitFrames(editor)
    assert.equal(await scrollTop(editor), top)
  }, { options: { mode: 'sv' } }))

  test('sv: goes to the change when it is not on the screen', inEditor(long, async (editor) => {
    await typeAfter(editor, 'Text 70', 'A')
    await scrollTop(editor, 0)
    await editor.page.keyboard.press('Control+z')
    await waitFrames(editor)
    assert.ok(await scrollTop(editor) > 500)
  }, { options: { mode: 'sv' } }))
})

describe('what an undo replaces', options, () => {
  const text = 'start\n\nsame\n\nsame\n\nA formula $x^2$ here.\n\n```js\nconst a = 1\n```\n\n| a    |\n| ---- |\n| cell |\n\nsame\n\nend\n'
  const waitForDrawings = (editor) => editor.page.waitForFunction(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    return element.querySelector('.katex') && element.querySelector('.hljs')
  })

  inBothModes('only the block that changed', text, async (editor) => {
    await waitForDrawings(editor)
    await typeAfter(editor, 'sta', 'A')
    await noteBlocks(editor)
    await editor.page.keyboard.press('Control+z')
    await waitFrames(editor)
    assert.deepEqual(await replacedBlocks(editor), { replaced: ['start'], isDrawnAgain: false })
    await noteBlocks(editor)
    await editor.page.keyboard.press('Control+y')
    await waitFrames(editor)
    assert.deepEqual(await replacedBlocks(editor), { replaced: ['staArt'], isDrawnAgain: false })
    assert.equal(await editor.markdown(), text.replace('start', 'staArt'))
  })

  inBothModes('the right one of several that are the same', text, async (editor) => {
    await editor.page.evaluate(() => {
      const { currentMode, [currentMode]: { element } } = window.vditor.vditor
      const block = [...element.children].filter((block) => block.textContent.trim() === 'same')[1]
      const range = document.createRange()
      range.selectNodeContents(block)
      range.collapse(false)
      element.focus()
      getSelection().removeAllRanges()
      getSelection().addRange(range)
    })
    await editor.type('B')
    await pause(editor)
    const changed = await editor.markdown()
    assert.ok(changed.startsWith('start\n\nsame\n\nsameB\n\n'))
    await editor.page.keyboard.press('Control+z')
    assert.equal(await editor.markdown(), text)
    await editor.page.keyboard.press('Control+y')
    assert.equal(await editor.markdown(), changed)
  })

  inBothModes('each step gives back the same text, in both directions', text, async (editor) => {
    const { keyboard } = editor.page
    const states = [await editor.markdown()]
    for (const change of [
      () => typeAfter(editor, 'sta', 'A'),
      async () => {
        await editor.placeCaretAfter('end')
        await keyboard.press('Enter')
        await editor.type('same')
      },
      async () => {
        await editor.placeCaretAfter('cell')
        await keyboard.press('Enter')
        await editor.type('B')
      },
      async () => {
        await editor.placeCaretAfter('staA')
        await keyboard.press('Shift+ArrowDown')
        await keyboard.press('Shift+ArrowDown')
        await keyboard.press('Backspace')
      },
      () => typeAfter(editor, 'here', 'C'),
    ]) {
      await change()
      await pause(editor)
      states.push(await editor.markdown())
    }
    assert.equal(new Set(states).size, states.length, 'each change is one')
    for (let i = states.length - 2; i >= 0; i--) {
      await keyboard.press('Control+z')
      assert.equal(await editor.markdown(), states[i], `undo ${i}`)
    }
    for (let i = 1; i < states.length; i++) {
      await keyboard.press('Control+Shift+z')
      assert.equal(await editor.markdown(), states[i], `redo ${i}`)
    }
  })
})

describe('the history', options, () => {
  const drawn = 'start\n\nA formula $x^2$ here.\n\n```js\nconst a = 1\n```\n\n| a    |\n| ---- |\n| cell |\n'
  const waitForDrawings = (editor) => editor.page.waitForFunction(() => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    return element.querySelector('.katex') && element.querySelector('.hljs-keyword')
  })

  inBothModes('has nothing before a change', drawn, async (editor) => {
    await waitForDrawings(editor)
    await pause(editor)
    await editor.page.locator('.vditor-reset[contenteditable] td:visible').click()
    await editor.page.locator('.vditor-reset[contenteditable] p:visible').first().click()
    await editor.page.keyboard.press('Control+z')
    assert.deepEqual(await steps(editor), [1, 0])
  })

  inBothModes('gives back the formulas and the colors of the code', drawn, async (editor) => {
    await waitForDrawings(editor)
    await typeAfter(editor, 'start', 'A')
    await editor.page.keyboard.press('Control+z')
    assert.equal(await editor.markdown(), drawn)
    await waitForDrawings(editor)
  })

  test('ir: keeps the buttons of the tables', inEditor(drawn, async (editor) => {
    await editor.page.click('.vditor-ir tbody td')
    await editor.type('A')
    await pause(editor)
    await editor.page.keyboard.press('Control+z')
    await editor.page.click('.vditor-ir tbody td')
    await editor.page.hover('.vditor-panel-ir:visible')
    await editor.page.click('.vditor-icon[data-type="deleteRow"]:visible')
    assert.equal(await editor.markdown(), drawn.replace(/\| a[^]*/, '| a |\n| - |\n'))
  }, { options: { mode: 'ir' } }))
})

describe('VS Code', options, () => {
  // It listens there, to undo in the file
  const listen = (editor) => editor.page.evaluate(() => {
    window.received = []
    window.addEventListener('keydown', ({ key, ctrlKey }) => ctrlKey && key.length === 1 && window.received.push(key))
  })
  const received = (editor) => editor.page.evaluate(() => window.received.splice(0))
  const inFile = { canUndoFile: true }

  inAllModes('does not undo what the editor undoes', long, async (editor) => {
    await listen(editor)
    await typeAfter(editor, 'Text 2', 'A')
    for (const key of ['Control+z', 'Control+z', 'Control+y', 'Control+Shift+Z']) await editor.page.keyboard.press(key)
    assert.deepEqual(await received(editor), [])
    await editor.page.keyboard.press('Control+k')
    assert.deepEqual(await received(editor), ['k'], 'gets the other keys')
  }, inFile)

  inAllModes('Ctrl+Shift+Z redoes', long, async (editor) => {
    await typeAfter(editor, 'Text 70', 'A')
    await editor.page.keyboard.press('Control+z')
    assert.equal(await editor.markdown(), long)
    await editor.page.keyboard.press('Control+Shift+Z')
    assert.match(await editor.markdown(), /Text 70A\./)
  }, inFile)

  inAllModes('undoes when nothing was changed in the editor', long, async (editor) => {
    await listen(editor)
    await editor.placeCaretAfter('Text 2')
    await editor.page.keyboard.press('Control+z')
    assert.deepEqual(await received(editor), ['z'])
  }, inFile)

  inBothModes('does not undo in the panel of the command', long, async (editor) => {
    await listen(editor)
    await editor.placeCaretAfter('Text 2')
    await editor.page.keyboard.press('Control+z')
    assert.deepEqual(await received(editor), [])
  })

  inBothModes('does not undo in a diff', long, async (editor) => {
    await listen(editor)
    await editor.page.evaluate(() => document.body.classList.add('vmd-in-diff'))
    await editor.placeCaretAfter('Text 2')
    await editor.page.keyboard.press('Control+z')
    assert.deepEqual(await received(editor), [])
  }, inFile)

  inBothModes('does not undo what is typed in a field', long, async (editor) => {
    await listen(editor)
    await editor.page.evaluate(() => {
      const input = document.createElement('input')
      document.body.append(input)
      input.focus()
    })
    await editor.type('abc')
    await editor.page.keyboard.press('Control+z')
    assert.deepEqual(await received(editor), [])
    assert.notEqual(await editor.page.evaluate(() => document.activeElement.value), 'abc')
    assert.equal(await editor.markdown(), long)
  }, inFile)

  inBothModes('what it undoes is not a change to undo, and the caret stays', long, async (editor) => {
    await typeAfter(editor, 'Text 2', 'A')
    await scrollTop(editor, 1500)
    await editor.placeCaretAfter('Text 50')
    const top = await scrollTop(editor)
    await editor.page.evaluate((content) => window.postMessage({ command: 'update', content, isUndo: true }, '*'), long)
    await editor.page.waitForFunction((content) => window.vditor.getValue() === content, long)
    await pause(editor)
    assert.deepEqual(await steps(editor), [1, 0])
    assert.equal(await scrollTop(editor), top)
    await editor.type('B')
    // The text before the caret has one letter less
    assert.match(await editor.markdown(), /Text 5(0B|0\.B|B0)/)
  }, inFile)

  test('tells the editor when a change comes from an undo', async () => {
    const host = startExtension()
    const uri = file('/project/notes.md')
    const panel = await host.openSide(uri, 'text')
    await panel.send({ command: 'ready' })
    assert.equal(panel.posted.find(({ type }) => type === 'init').canUndoFile, true)
    for (const [reason, isUndo] of [[undefined, false], [1, true], [2, true]]) {
      panel.document.getText = () => `text ${reason}`
      host.onDidChangeTextDocument.fire({ document: panel.document, contentChanges: [{}], reason })
      assert.equal(panel.posted.filter(({ command }) => command === 'update').pop().isUndo, isUndo)
    }
  })
})
