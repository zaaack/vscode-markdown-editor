// A comment of Sidemark that is resolved is shown as resolved, even if its words are gone
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { hideLostStatus, markLost } = require('../out/older-comments')
const { inEditor, options } = require('./helpers/in-editor')

const text = '# Title\n\none two three\n\nother words\n\nlast one\n'
const place = { line: 3, end_line: 3, start_column: 4, end_column: 7 }

test('only the resolved comments lose the status of a lost one', () => {
  const [resolved, open, kept] = hideLostStatus(markLost([
    { id: 'a', ...place, selected_text: 'gone', resolved: true },
    { id: 'b', ...place, selected_text: 'gone' },
    { id: 'c', ...place, selected_text: 'two', resolved: true, x_reanchor_status: 'anchored' },
  ], text))
  assert.deepEqual([resolved.x_reanchor_status, resolved.vmd_lost], [undefined, true])
  assert.deepEqual([open.x_reanchor_status, open.vmd_lost], ['orphaned', undefined])
  assert.deepEqual([kept.x_reanchor_status, kept.vmd_lost], ['anchored', undefined])
})

describe('resolved comments whose words are gone', options, () => {
  /** As the script of Sidemark chooses its icon: a lost comment first */
  const iconScript = `
    const draw = () => {
      const comments = JSON.parse(document.getElementById('mrsf-comment-data')?.dataset.comments || '[]')
      window.icons = comments.map((c) => c.x_reanchor_status === 'orphaned' ? 'orphaned' : c.resolved ? 'resolved' : 'open')
      document.body.dataset.icons = window.icons.join()
    }
    window.addEventListener('vscode.markdown.updateContent', draw)`

  /** The icon that Sidemark shows for each comment, and the outline of its words, if it is seen. */
  const look = async ({ page }, comments, more) => {
    const json = JSON.stringify(comments).replace(/"/g, '&quot;')
    const html = `<div id="mrsf-comment-data" data-vmd-words="true" data-comments="${json}"></div>`
    await page.evaluate(([html, script, message]) => {
      delete document.querySelector('.vmd-preview-page')?.dataset.icons
      window.postMessage({ command: 'preview-scripts', scripts: [script], styles: [] }, '*')
      window.postMessage({ command: 'preview-data', html, ...message }, '*')
    }, [html, iconScript, { text, ...more }])
    const icons = await page.waitForFunction(() => document.querySelector('.vmd-preview-page')?.dataset.icons)
    return page.evaluate((icons) => ({
      icons: icons.split(','),
      outlines: [...document.querySelectorAll('.vmd-comment-words > div')].map((mark) =>
        `${mark.className.match(/vmd-comment-(open|resolved|orphaned)/)[1]}${mark.getClientRects().length ? '' : ', hidden'}`),
    }), await icons.jsonValue())
  }

  const gone = { id: 'a', ...place, selected_text: 'gone' }
  /** Sidemark tells it itself, and nothing else does: it has no words to look for */
  const told = { id: 'a', ...place, x_reanchor_status: 'orphaned' }
  for (const mode of ['ir', 'wysiwyg', 'sv']) {
    for (const [name, comment] of Object.entries({ 'its words were rewritten': gone, 'Sidemark tells it': told })) {
      test(`${mode}, ${name}: green, and nothing is outlined at their place`, inEditor(text, async (editor) => {
        assert.deepEqual(await look(editor, [{ ...comment, resolved: true }]), { icons: ['resolved'], outlines: ['resolved, hidden'] })
        assert.deepEqual(await look(editor, [comment]), { icons: ['orphaned'], outlines: ['orphaned, hidden'] }, 'still open')
        assert.equal(await editor.markdown(), text)
      }, { options: { mode } }))
    }

    test(`${mode}: green too in the older version, which still has the words`, inEditor(text, async (editor) => {
      const more = { current: text.replace('one two three', 'all was written again') }
      const comment = { id: 'a', ...place, selected_text: 'two' }
      assert.deepEqual(await look(editor, [{ ...comment, resolved: true }], more), { icons: ['resolved'], outlines: ['resolved'] })
      assert.deepEqual(await look(editor, [comment], more), { icons: ['open'], outlines: ['open'] }, 'still open')
    }, { options: { mode } }))

    test(`${mode}: in a diff, the status of Sidemark if the older version has the words`, inEditor(text, async (editor) => {
      const older = text.replace('two', 'gone')
      const orphaned = { ...gone, x_reanchor_status: 'orphaned' }
      assert.deepEqual(await look(editor, [gone], { older }), { icons: ['open'], outlines: ['open, hidden'] })
      assert.deepEqual(await look(editor, [orphaned], { older }), { icons: ['orphaned'], outlines: ['orphaned, hidden'] })
      assert.deepEqual(await look(editor, [{ ...gone, resolved: true }], { older }), { icons: ['resolved'], outlines: ['resolved, hidden'] })
      assert.deepEqual(await look(editor, [gone], { older: text }), { icons: ['orphaned'], outlines: ['orphaned, hidden'] }, 'in neither')
      assert.deepEqual(await look(editor, [gone]), { icons: ['orphaned'], outlines: ['orphaned, hidden'] }, 'without a diff')
      // The older version itself
      const two = { id: 'a', ...place, selected_text: 'two', x_reanchor_status: 'orphaned' }
      assert.deepEqual(await look(editor, [two], { current: older }), { icons: ['orphaned'], outlines: ['orphaned'] })
    }, { options: { mode } }))
  }
})
