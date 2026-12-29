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

  test(`${name}: the label of a reference is not a target`, () => {
    const lute = createLute()
    showMode(lute)
    for (const markdown of ['[x][my ref]\n\n[my ref]: a.txt', '![x][my ref]\n\n[my ref]: a.png']) {
      const html = lute[toDom](markdown)
      assert.equal(lute[toMarkdown](html).trim(), markdown)
      assert.equal(lute[toMarkdown](lute[refresh](html)).trim(), markdown, 'after a refresh')
    }
  })

  test(`${name}: a non-breaking space of a target is kept`, () => {
    const lute = createLute()
    showMode(lute)
    for (const markdown of ['[x](a\u00a0b.txt)', '[x](<a\u00a0b c.txt>)']) {
      const html = lute[toDom](markdown)
      // The browser gives it as an entity
      for (const given of [html, html.replaceAll('\u00a0', '&nbsp;')]) assert.equal(lute[toMarkdown](given).trim(), markdown)
    }
  })

  test(`${name}: a tab of a target is encoded, and leads to the same file`, () => {
    const lute = createLute()
    showMode(lute)
    for (const [target, written] of [['<a\tb.txt>', '<a%09b.txt>'], ['<a\tb (c d.txt>', '<a%09b (c d.txt>']]) {
      for (const [before, after] of [['[x](', ')'], ['![x](', ')'], ['[x][r]\n\n[r]: ', '']]) {
        const html = lute[toDom](before + target + after)
        assert.equal(lute[toMarkdown](html).trim(), before + written + after)
        assert.equal(lute[toMarkdown](lute[refresh](html)).trim(), before + written + after, 'after a refresh')
      }
    }
    const typed = lute[toDom]('[x](other.txt)').replaceAll('other.txt', 'c\td.txt')
    assert.equal(lute[toMarkdown](typed).trim(), '[x](c%09d.txt)')
  })

  test(`${name}: the characters for private use are kept`, () => {
    const lute = createLute()
    showMode(lute)
    const markdown = 'a \ue0f0\ue0f1\ue0f2\ue0f3\ue0f4 b\n\n```\n\ue0f0\ue0f2 %EE%83%B2\n```'
    const html = lute[toDom](markdown)
    assert.equal(lute[toMarkdown](html).trim(), markdown)
    assert.equal(lute[toMarkdown](lute[refresh](html)).trim(), markdown, 'after a refresh')
  })

  test(`${name}: nothing gets past the sanitizer of Lute`, () => {
    // With a space, the target is protected. The rest are ways to write a character that would be removed.
    const parts = ['\ue0f0', '&#xE0F0;', '%EE%83%B0', '\ue0f2', '\t', '&#9;', '']
    const texts = parts.flatMap((part) => [
      `<img src="x" on${part}error="alert(1)">`,
      `[x](java${part}script:alert(1))`,
      `[x](<java${part}script:alert(1) //a b>)`,
      `<a href="java${part}script:alert(1) //a b">x</a>`,
      `[x][r]\n\n[r]: <java${part}script:alert(1) //a b>`,
    ])
    for (const isShown of [true, false]) {
      const [lute, bare] = [createLute(), globalThis.Lute.New()]
      // As Vditor does by default
      ;[lute, bare].forEach((lute) => lute.SetSanitize(true))
      if (isShown) [lute, bare].forEach(showMode)
      for (const markdown of texts) {
        for (const convert of [refresh, `Vditor${mode}DOM2HTML`]) {
          // Browsers ignore the tabs and the ends of lines of an address
          const isLive = (html) => /<[^>]*\sonerror=/i.test(html)
            || /(?:href|src)="\s*javascript:/i.test(html.replace(/[\t\r\n]|&#(?:9|x9|10|xa);/gi, ''))
          const [fixed, plain] = [lute, bare].map((lute) => isLive(lute[convert](lute[toDom](markdown))))
          assert.ok(!fixed || plain, `${convert}: ${markdown}`)
        }
      }
    }
  })
}
