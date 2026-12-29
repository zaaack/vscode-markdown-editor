// Where the comments of Sidemark were, in the older version of a diff.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { markLost, placeInOlder } = require('../out/older-comments')

/** A comment on `words`, as Sidemark places it in `text`. */
const on = (text, words, more = {}) => {
  const before = text.slice(0, text.indexOf(words)).split('\n')
  const inside = words.split('\n')
  const start_column = before.at(-1).length
  return {
    id: 'a', selected_text: words, line: before.length, end_line: before.length + inside.length - 1, start_column,
    end_column: (inside.length > 1 ? 0 : start_column) + inside.at(-1).length, ...more,
  }
}
/** The text that each comment is about in `older`. */
const wordsIn = (older, comments) => comments.map(({ line, end_line, start_column, end_column }) => {
  const lines = older.split('\n').slice(line - 1, end_line)
  lines[lines.length - 1] = lines.at(-1).slice(0, end_column)
  lines[0] = lines[0].slice(start_column)
  return [line, lines.join('\n')]
})
const older = 'intro\n\nThe API is slow.\n\nIt uses a queue.\nAnd a cache.\n\nThe API is old.\n'

describe('comments in the older version', () => {
  test('the words were rewritten: they are still where they were', () => {
    const comment = on(older, 'It uses a queue.\nAnd a cache.', { x_reanchor_status: 'orphaned' })
    const current = older.replace('It uses a queue.\nAnd a cache.', 'Everything is new here.')
    const placed = placeInOlder([comment], current, older)
    assert.deepEqual(wordsIn(older, placed), [[5, 'It uses a queue.\nAnd a cache.']])
    assert.equal(placed[0].x_reanchor_status, 'orphaned')
  })

  test('before Sidemark tells that they are lost too', () => {
    const placed = placeInOlder([on(older, 'queue')], older.replace('queue', 'topic'), older)
    assert.deepEqual(wordsIn(older, placed), [[5, 'queue']])
  })

  test('the closest ones when they are there several times', () => {
    const second = on(older, 'API is old').line
    for (const [line, found] of [[3, 3], [second, second]]) {
      const comment = { id: 'a', selected_text: 'API', line, start_column: 4, end_column: 7, end_line: line }
      const placed = placeInOlder([comment], older.replaceAll('API', 'service'), older)
      assert.deepEqual(wordsIn(older, placed), [[found, 'API']])
    }
  })

  test('words that are still there have moved with the lines around them', () => {
    const current = 'added\n\nadded too\n\n' + older
    const placed = placeInOlder([on(current, 'cache')], current, older)
    assert.deepEqual(wordsIn(older, placed), [[6, 'cache']])
  })

  test('not the same words elsewhere, for a comment on a paragraph that was added', () => {
    const current = older.replace('It uses', 'Another API here.\n\nIt uses')
    assert.deepEqual(placeInOlder([on(current, 'API here', { selected_text: 'API' })], current, older), [])
  })

  test('nor words that were never in this version', () => {
    assert.deepEqual(placeInOlder([on(older, 'queue', { selected_text: 'something else' })], older, older), [])
  })

  test('words that Sidemark still follows after a small change', () => {
    const current = older.replace('a queue', 'one queue')
    const comment = on(current, 'uses one queue', { selected_text: 'uses a queue', anchored_text: 'uses one queue' })
    assert.deepEqual(wordsIn(older, placeInOlder([comment], current, older)), [[5, 'uses a queue']])
  })

  test('whole lines, and the ends of lines of Windows', () => {
    const windows = older.replace(/\n/g, '\r\n')
    const comment = on(older, 'And a cache.', { selected_text: 'And a cache.\r\n', end_line: 7, end_column: 0 })
    assert.deepEqual(wordsIn(older, placeInOlder([comment], windows.replace('cache', 'disk'), windows)), [[6, 'And a cache.']])
  })

  test('Sidemark tells that a comment has its place, but its words were rewritten', () => {
    const lost = (words, by, more) => {
      const comment = on(older, words, { x_reanchor_status: 'anchored', ...more })
      const [marked] = markLost([comment], older.replace(words, by))
      return marked.x_reanchor_status === 'orphaned'
    }
    assert.equal(lost('queue', 'other thing'), true)
    assert.equal(lost('It uses a queue.\nAnd a cache.', 'Everything was written again here, with nothing left.'), true)
    assert.equal(lost('And a cache.\n', ''), true, 'removed')
    assert.equal(lost('queue', 'queues'), false)
    assert.equal(lost('queue', 'quee'), false, 'a letter is missing while it is corrected')
    assert.equal(lost('It uses a queue.', 'It uses one queue.'), false)
    assert.equal(lost('queue', 'topic', { anchored_text: 'topic' }), false, 'Sidemark follows other words now')
  })

  test('words that have only moved are not lost, nor a comment without words', () => {
    const comments = [on(older, 'cache'), { id: 'b', line: 3 }, { id: 'c', reply_to: 'a' }]
    assert.deepEqual(markLost(comments, 'added\n\n' + older), comments)
  })

  test('in the file, a comment that is found in the older version keeps the status of Sidemark', () => {
    const current = older.replace('It uses a queue.', 'All is written again.')
    const comments = [
      on(older, 'a queue', { id: 'found', x_reanchor_status: 'anchored' }),
      on(older, 'a queue', { id: 'told', x_reanchor_status: 'orphaned' }),
      { id: 'gone', line: 5, selected_text: 'never there' }, { line: 5, selected_text: 'never there' },
    ]
    const status = (all) => all.map(({ x_reanchor_status }) => x_reanchor_status)
    assert.deepEqual(status(markLost(comments, current)), Array(4).fill('orphaned'))
    assert.deepEqual(status(markLost(comments, current, placeInOlder(comments, current, older))),
      ['anchored', 'orphaned', 'orphaned', 'orphaned'])
  })

  test('the replies go with their comment', () => {
    const reply = (id, reply_to) => ({ id, reply_to, text: 'yes' })
    const comments = [on(older, 'queue'), reply('b', 'a'), on(older, 'intro', { id: 'c', selected_text: 'gone' }), reply('d', 'c')]
    assert.deepEqual(placeInOlder(comments, older, older).map(({ id }) => id), ['a', 'b'])
  })
})
