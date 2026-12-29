// Where the files added to a text are saved. Runs out/added-files.js with a minimal fake `vscode` module.
const assert = require('node:assert/strict')
const { beforeEach, test } = require('node:test')
const Module = require('node:module')
const path = require('node:path')

/** The files of the disk, with their content */
let disk
/** The name of a file that cannot be written */
let refused
/** The messages that the user gets */
let errors
const later = () => new Promise((resolve) => setImmediate(resolve))
const vscode = {
  Uri: { file: (fsPath) => ({ fsPath }) },
  workspace: {
    fs: {
      stat: async ({ fsPath }) => {
        await later()
        if (!(fsPath in disk)) throw new Error('No such file')
        return { type: 1 }
      },
      writeFile: async ({ fsPath }, content) => {
        await later()
        if (path.basename(fsPath) === refused) throw new Error('Not allowed')
        disk[fsPath] = content.toString()
      },
    },
  },
}
const load = Module._load
Module._load = (request, ...args) => (request === 'vscode' ? vscode : load(request, ...args))
const { saveAddedFiles } = require('../out/added-files')
Module._load = load

const folder = path.resolve('/project/assets')
const save = (files) => saveAddedFiles(folder, files, (message) => errors.push(message))
const inFolder = (name) => path.join(folder, name)
const added = (name, content) => ({ name, base64: Buffer.from(content).toString('base64') })
const contents = (...pairs) => Object.fromEntries(pairs.map(([name, content]) => [inFolder(name), content]))

beforeEach(() => {
  disk = {}
  refused = undefined
  errors = []
})

test('a file is saved with its name', async () => {
  assert.deepEqual(await save([added('a.png', 'one'), added('b', 'two')]), [inFolder('a.png'), inFolder('b')])
  assert.deepEqual(disk, contents(['a.png', 'one'], ['b', 'two']))
})

test('a file that is there already is not replaced', async () => {
  disk = contents(['a.b.png', 'old'], ['a.b_2.png', 'old too'], ['c', 'old'])
  assert.deepEqual(await save([added('a.b.png', 'new'), added('c', 'new')]), [inFolder('a.b_3.png'), inFolder('c_2')])
  assert.deepEqual(disk, contents(['a.b.png', 'old'], ['a.b_2.png', 'old too'], ['c', 'old'], ['a.b_3.png', 'new'], ['c_2', 'new']))
})

test('files with the same name are all kept, added together or one just after the other', async () => {
  const paths = await Promise.all([
    save([added('a.png', 'one'), added('a.png', 'two')]),
    save([added('a.png', 'three')]),
  ])
  assert.deepEqual(paths, [[inFolder('a.png'), inFolder('a_2.png')], [inFolder('a_3.png')]])
  assert.deepEqual(disk, contents(['a.png', 'one'], ['a_2.png', 'two'], ['a_3.png', 'three']))
})

test('a file that cannot be saved is told, and does not stop the others', async (t) => {
  t.mock.method(console, 'error', () => {})
  refused = 'b.png'
  const saves = await Promise.all([
    save([added('a.png', 'one'), added('b.png', 'two'), added('c.png', 'three')]),
    save([added('d.png', 'four')]),
  ])
  assert.deepEqual(saves, [[inFolder('a.png'), inFolder('c.png')], [inFolder('d.png')]])
  assert.deepEqual(disk, contents(['a.png', 'one'], ['c.png', 'three'], ['d.png', 'four']))
  assert.deepEqual(errors, ['Cannot save b.png: Not allowed'])
})
