// Links and images whose target has a space, with the converter of Vditor.
// https://github.com/zaaack/vscode-markdown-editor/issues/146
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')

const media = path.join(__dirname, '..', 'media-src')
const source = fs.readFileSync(path.join(media, 'src', 'link-targets.ts'), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } })
const targets = {}
new Function('exports', outputText)(targets)
require(path.join(media, 'node_modules', 'vditor', 'dist', 'js', 'lute', 'lute.min.js'))

const createLute = () => {
  const lute = globalThis.Lute.New()
  targets.fixLinkTargets(lute)
  return lute
}

for (const [name, mode] of [['ir', 'IR'], ['wysiwyg', '']]) {
  const toDom = `Md2Vditor${mode}DOM`
  const toMarkdown = `Vditor${mode}DOM2Md`
  const refresh = `SpinVditor${mode}DOM`
  /** As Vditor does when it shows a mode */
  const showMode = (lute) => lute[`SetVditor${mode || 'WYSIWYG'}`](true)

  test(`${name}: the text is written as it was`, () => {
    const lute = createLute()
    showMode(lute)
    for (const markdown of [
      '[x](<my dir/a b.txt>)', '![x](<my dir/a b.png> "title")', '[x](<a(b c.txt>)', '[x](<a & b.txt>)', '[x](my%20dir/a.txt)', '[x](a.txt "a title")',
    ]) {
      const html = lute[toDom](markdown)
      assert.equal(lute[toMarkdown](html).trim(), markdown)
      assert.equal(lute[toMarkdown](lute[refresh](html)).trim(), markdown, 'after a refresh')
    }
  })

  test(`${name}: a target copied with the marks of a code loses them`, () => {
    const lute = createLute()
    showMode(lute)
    for (const [copied, written] of [['`my dir/a.txt`', 'my%20dir/a.txt'], ['`a.txt`', 'a.txt']]) {
      const html = lute[toDom]('[x](other.txt)').replaceAll('other.txt', copied)
      assert.equal(lute[toMarkdown](html).trim(), `[x](${written})`)
    }
  })

  test(`${name}: a target typed with spaces is encoded`, () => {
    for (const isShown of [true, false]) {
      const lute = createLute()
      // Before that, Lute encodes the targets itself
      if (isShown) showMode(lute)
      const html = lute[toDom]('[x](other.txt)').replaceAll('other.txt', 'new dir/100% (1).txt')
      assert.equal(lute[toMarkdown](html).trim(), '[x](new%20dir/100%25%20(1).txt)')
      assert.equal(lute[toMarkdown](lute[refresh](html)).trim(), '[x](new%20dir/100%25%20(1).txt)', 'after a refresh')
    }
  })
}
