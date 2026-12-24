// The content themes are readable whatever the theme of VS Code, and the choice is kept.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')
const { startExtension } = require('./helpers/extension-host')

const markdown = '# Title\n\ntext **bold** [link](https://example.com) `code`\n\n> quote\n\n```js\nconst x = 1\n```\n'
const vscodeColors = { dark: 'rgb(30, 30, 30)', light: 'rgb(255, 255, 255)' }
const views = [
  ['wysiwyg', '.vditor-wysiwyg .vditor-reset'],
  ['ir', '.vditor-ir .vditor-reset'],
  ['sv', '.vditor-sv.vditor-reset'],
  ['sv', '.vditor-preview .vditor-reset'],
]

const setVscodeColor = (editor, theme) =>
  editor.page.evaluate(([background, text]) => {
    document.documentElement.style.setProperty('--vscode-editor-background', background)
    document.documentElement.style.setProperty('--vscode-editor-foreground', text)
  }, [vscodeColors[theme], theme === 'dark' ? 'rgb(212, 212, 212)' : 'rgb(0, 0, 0)'])

/** Clicks a theme in the menu `name`. */
const choose = async (editor, label, name = 'content-theme') => {
  await editor.page.evaluate(([label, name]) => {
    const menu = document.querySelector(`[data-type="${name}"]`).nextElementSibling
    const button = [...menu.querySelectorAll('button')].find((it) => it.textContent === label)
    button.click()
  }, [label, name])
}

/** Name of the code theme on the page. */
const codeTheme = async (editor) => {
  // Loaded with the first code block
  const link = await editor.page.waitForSelector('#vditorHljsStyle', { state: 'attached' })
  return (await link.getAttribute('href')).match(/styles\/(.*)\.min\.css/)[1]
}

const waitForStyle = (editor, name) =>
  editor.page.waitForFunction(
    (name) => {
      const link = document.getElementById('vditorContentTheme')
      return link?.getAttribute('href').endsWith(`/${name}.css`) && link.sheet
    },
    name
  )

/** Text color, and the first background color found behind it. */
const colorsOf = (editor, root) =>
  editor.page.evaluate((root) => {
    let element = [...document.querySelectorAll(root)].find((it) => it.offsetParent)
    const color = getComputedStyle(element).color
    let background
    do {
      background = getComputedStyle(element).backgroundColor
      element = element.parentElement
    } while (background === 'rgba(0, 0, 0, 0)' && element)
    return { color, background }
  }, root)

const luminance = (color) => {
  const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map((value) => {
    const part = value / 255
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = ({ color, background }) => {
  const [low, high] = [luminance(color), luminance(background)].sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

const checkReadable = async (editor, name, background, least = 4.5) => {
  await waitForStyle(editor, name)
  for (const [mode, root] of views) {
    await editor.switchTo(mode)
    await editor.page.waitForFunction(
      (root) => [...document.querySelectorAll(root)].some((it) => it.offsetParent),
      root
    )
    const colors = await colorsOf(editor, root)
    assert.ok(contrast(colors) >= least, `${root}: ${JSON.stringify(colors)}`)
    if (background) assert.equal(colors.background, background, root)
  }
}

const init = (theme, saved = {}) => ({
  theme,
  options: { useVscodeThemeColor: true, preview: { mode: 'both' }, ...saved },
})

const savedOptions = async (editor) => {
  await editor.page.waitForFunction(() => window.sent.some((it) => it.command === 'save-options'))
  return editor.page.evaluate(
    () => window.sent.filter((it) => it.command === 'save-options').pop().options
  )
}

describe('a chosen content theme is readable', options, () => {
  const isReadable = (label, name, vscodeTheme) =>
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, vscodeTheme)
      await choose(editor, label)
      await checkReadable(editor, name)
    }, init(vscodeTheme))
  test('Light in a dark VS Code', isReadable('Light', 'light', 'dark'))
  test('Ant Design in a dark VS Code', isReadable('Ant Design', 'ant-design', 'dark'))
  test('WeChat in a dark VS Code', isReadable('WeChat', 'wechat', 'dark'))
  test('Dark in a light VS Code', isReadable('Dark', 'dark', 'light'))
})

describe('the preview themes', options, () => {
  /** Checks the colors of a theme in a VS Code of the other kind, and its code theme. */
  const isApplied = (label, base, background, code) =>
    inEditor(markdown, async (editor) => {
      const vscodeTheme = base === 'dark' ? 'light' : 'dark'
      await setVscodeColor(editor, vscodeTheme)
      await choose(editor, label)
      // The text of Solarized has a low contrast on purpose
      await checkReadable(editor, base, background, label.startsWith('Solarized') ? 4 : 4.5)
      assert.equal(await codeTheme(editor), code)
    }, init(base === 'dark' ? 'light' : 'dark'))
  test('Atom Dark', isApplied('Atom Dark', 'dark', 'rgb(29, 31, 33)', 'atom-one-dark'))
  test('Atom Light', isApplied('Atom Light', 'light', 'rgb(255, 255, 255)', 'atom-one-light'))
  test('Atom Material', isApplied('Atom Material', 'dark', 'rgb(38, 50, 56)', 'base16/material'))
  test('GitHub Dark', isApplied('GitHub Dark', 'dark', 'rgb(36, 41, 46)', 'github-dark'))
  test('GitHub Light', isApplied('GitHub Light', 'light', 'rgb(255, 255, 255)', 'github'))
  test('Gothic', isApplied('Gothic', 'light', 'rgb(252, 252, 252)', 'github'))
  test('Medium', isApplied('Medium', 'light', 'rgb(255, 255, 255)', 'github'))
  test('Monokai', isApplied('Monokai', 'dark', 'rgb(40, 40, 40)', 'monokai'))
  test('Newsprint', isApplied('Newsprint', 'light', 'rgb(243, 242, 238)', 'github'))
  test('Night', isApplied('Night', 'dark', 'rgb(54, 59, 64)', 'base16/tomorrow-night'))
  test('One Dark', isApplied('One Dark', 'dark', 'rgb(39, 43, 51)', 'atom-one-dark'))
  test('One Light', isApplied('One Light', 'light', 'rgb(249, 249, 249)', 'atom-one-light'))
  test('Solarized Dark', isApplied('Solarized Dark', 'dark', 'rgb(0, 43, 54)', 'base16/solarized-dark'))
  test('Solarized Light', isApplied('Solarized Light', 'light', 'rgb(253, 246, 227)', 'base16/solarized-light'))
  test('Vue', isApplied('Vue', 'light', 'rgb(255, 255, 255)', 'github'))

  const followsVscode = (theme, code) =>
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, theme)
      await choose(editor, 'VS Code')
      await checkReadable(editor, theme, vscodeColors[theme])
      assert.equal(await codeTheme(editor), code)
    }, init(theme))
  test('VS Code, dark', followsVscode('dark', 'vs2015'))
  test('VS Code, light', followsVscode('light', 'vs'))

  test(
    'one is saved, and leaves nothing behind when another theme is chosen',
    inEditor(markdown, async (editor) => {
      await choose(editor, 'Vue')
      assert.equal((await savedOptions(editor)).contentTheme, 'vue')
      await choose(editor, 'Light')
      await checkReadable(editor, 'light', 'rgb(250, 251, 252)')
      const name = await editor.page.evaluate(() => document.body.dataset.contentTheme)
      assert.equal(name, undefined)
    }, init('dark'))
  )
  test(
    'a saved one is used when the file opens',
    inEditor(markdown, async (editor) => {
      await checkReadable(editor, 'dark', 'rgb(40, 40, 40)')
      assert.equal(await codeTheme(editor), 'monokai')
    }, init('light', { contentTheme: 'monokai' }))
  )
  test(
    'colored text and links keep their color in bold',
    inEditor(
      '<span style="color: rgb(255, 0, 0)">**red**</span> [**link**](https://example.com)\n',
      async (editor) => {
        for (const [mode, root] of views.filter(([, root]) => !root.startsWith('.vditor-sv'))) {
          await editor.switchTo(mode)
          await editor.page.waitForFunction(
            (root) => [...document.querySelectorAll(`${root} strong`)].some((it) => it.offsetParent),
            root
          )
          const colors = await editor.page.evaluate((root) => {
            const element = [...document.querySelectorAll(root)].find((it) => it.offsetParent)
            // In the instant rendering mode, the color of a link is on an element in the bold one
            return [...element.querySelectorAll('strong')].map(
              (it) => getComputedStyle(it.querySelector('.vditor-ir__link') || it).color
            )
          }, root)
          assert.deepEqual(colors, ['rgb(255, 0, 0)', 'rgb(66, 185, 131)'], root)
        }
      },
      init('dark', { contentTheme: 'vue' })
    )
  )
  test(
    'the text stays the same after a change of theme and of mode',
    inEditor(markdown, async (editor) => {
      let end = 'text'
      for (const [label, mode] of [['Vue', 'wysiwyg'], ['Gothic', 'ir'], ['Night', 'sv'], ['Auto (VS Code)', 'ir']]) {
        await choose(editor, label)
        await editor.switchTo(mode)
        assert.equal(await editor.markdown(), markdown.replace('text', end), label)
        if (mode === 'sv') continue
        await editor.placeCaretAfter(end)
        await editor.type('Z')
        end += 'Z'
        assert.equal(await editor.lastEdit(), markdown.replace('text', end), label)
      }
    }, init('dark'))
  )
})

describe('the code theme', options, () => {
  test(
    'goes with the content theme by default',
    inEditor(markdown, async (editor) => {
      assert.equal(await codeTheme(editor), 'github-dark')
      await choose(editor, 'Light')
      assert.equal(await codeTheme(editor), 'github')
      assert.equal((await savedOptions(editor)).codeTheme, 'auto')
    }, init('dark'))
  )
  test(
    'stays the same once chosen, until "Auto"',
    inEditor(markdown, async (editor) => {
      await choose(editor, 'nord', 'code-theme')
      assert.equal(await codeTheme(editor), 'nord')
      assert.equal((await savedOptions(editor)).codeTheme, 'nord')
      await choose(editor, 'Monokai')
      assert.equal(await codeTheme(editor), 'nord')
      await choose(editor, 'Auto', 'code-theme')
      assert.equal(await codeTheme(editor), 'monokai')
    }, init('dark'))
  )
  const opensWith = (saved, code) =>
    inEditor(markdown, async (editor) => {
      assert.equal(await codeTheme(editor), code)
    }, init('dark', saved))
  const before = (style) => ({ preview: { mode: 'both', hljs: { style } } })
  test('a saved one is used', opensWith({ codeTheme: 'nord' }, 'nord'))
  test('one chosen before "Auto" existed is kept', opensWith(before('nord'), 'nord'))
  test('the default one from before is not a choice', opensWith(before('github'), 'github-dark'))
  test('"Auto" is kept', opensWith({ codeTheme: 'auto', ...before('nord') }, 'github-dark'))
})

describe('the content theme follows VS Code by default', options, () => {
  const follows = (theme) =>
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, theme)
      await checkReadable(editor, theme, vscodeColors[theme])
    }, init(theme))
  test('dark', follows('dark'))
  test('light', follows('light'))
  test(
    'also with options saved before the choice was kept',
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, 'dark')
      await checkReadable(editor, 'dark', vscodeColors.dark)
    }, init('dark', { theme: 'classic', preview: { mode: 'both', theme: { current: 'light' } } }))
  )
  test(
    'again after "Auto"',
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, 'dark')
      await choose(editor, 'Light')
      await waitForStyle(editor, 'light')
      await choose(editor, 'Auto (VS Code)')
      await checkReadable(editor, 'dark', vscodeColors.dark)
      await editor.page.waitForTimeout(700)
      assert.equal((await savedOptions(editor)).contentTheme, undefined)
    }, init('dark'))
  )
})

describe('the chosen content theme is kept', options, () => {
  test(
    'it is saved',
    inEditor(markdown, async (editor) => {
      await choose(editor, 'WeChat')
      assert.equal((await savedOptions(editor)).contentTheme, 'wechat')
    }, init('dark'))
  )
  test(
    'it is used when the file opens',
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, 'dark')
      await checkReadable(editor, 'wechat')
    }, init('dark', { contentTheme: 'wechat' }))
  )
  test(
    'an unknown one is ignored',
    inEditor(markdown, async (editor) => {
      await setVscodeColor(editor, 'dark')
      await checkReadable(editor, 'dark', vscodeColors.dark)
    }, init('dark', { contentTheme: 'removed' }))
  )
})

describe('the webview gets the kind of theme of VS Code', () => {
  const themes = { 1: 'light', 2: 'dark', 3: 'dark', 4: 'light' }
  const lastTheme = (panel) => panel.posted.filter((it) => it.type === 'init').pop()?.theme
  for (const entryPoint of ['explorerMenu', 'openWith']) {
    test(`${entryPoint}: when it opens, high contrast included`, async () => {
      for (const [kind, theme] of Object.entries(themes)) {
        const host = startExtension({ workspaceFolders: ['/project'], themeKind: Number(kind) })
        const panel = await host.open[entryPoint]('/project/note.md')
        await panel.send({ command: 'ready' })
        assert.equal(lastTheme(panel), theme, `kind ${kind}`)
      }
    })
    test(`${entryPoint}: when the theme changes`, async () => {
      const host = startExtension({ workspaceFolders: ['/project'] })
      const panel = await host.open[entryPoint]('/project/note.md')
      for (const [kind, theme] of Object.entries(themes)) {
        host.onDidChangeActiveColorTheme.fire({ kind: Number(kind) })
        assert.equal(lastTheme(panel), theme, `kind ${kind}`)
      }
    })
  }
})
