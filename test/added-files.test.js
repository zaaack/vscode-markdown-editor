// The names and the links of the files that the user adds to the text
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')

const source = fs.readFileSync(path.join(__dirname, '..', 'media-src', 'src', 'added-files.ts'), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
const added = {}
new Function('exports', outputText)(added)

test('a name has no character that breaks a link', () => {
  // https://github.com/zaaack/vscode-markdown-editor/issues/146
  assert.equal(added.nameOfAdded('my own file.pdf'), 'my_own_file.pdf')
  assert.equal(added.nameOfAdded('a (1) #2 100%.pdf'), 'a_1_2_100_.pdf')
  assert.equal(added.nameOfAdded('a-b_c.d.png'), 'a-b_c.d.png')
})

test('a name keeps the letters of all languages', () => {
  assert.equal(added.nameOfAdded('été à la fin.pdf'), 'été_à_la_fin.pdf')
  assert.equal(added.nameOfAdded('e\u0301te\u0301.pdf'), 'e\u0301te\u0301.pdf')
  assert.equal(added.nameOfAdded('报告 1.pdf'), '报告_1.pdf')
})

test('a link to a folder with a space works', () => {
  assert.equal(added.targetOf('my images/a.png'), 'my%20images/a.png')
  assert.equal(added.targetOf('images (1)/a.png'), 'images%20%281%29/a.png')
  assert.equal(added.targetOf('my\u00a0images/a.png'), 'my%C2%A0images/a.png')
  assert.equal(added.targetOf('100%/a.png'), '100%25/a.png')
  assert.equal(added.targetOf('images/été.png'), 'images/été.png')
})
