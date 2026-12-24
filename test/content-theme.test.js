// The content themes are readable whatever the theme of VS Code, and the choice is kept.
const assert = require('node:assert/strict')
const { describe, test } = require('node:test')
const { inEditor, options } = require('./helpers/in-editor')
const { startExtension } = require('./helpers/extension-host')

const markdown = '# Title\n\ntext **bold** [link](https://example.com) `code`\n\n> quote\n'
const vscodeColors = { dark: 'rgb(30, 30, 30)', light: 'rgb(255, 255, 255)' }
const views = [
  ['wysiwyg', '.vditor-wysiwyg .vditor-reset'],
  ['ir', '.vditor-ir .vditor-reset'],
  ['sv', '.vditor-sv.vditor-reset'],
  ['sv', '.vditor-preview .vditor-reset'],
]

const setVscodeColor = (editor, theme) =>
  editor.page.evaluate((color) => {
    document.documentElement.style.setProperty('--vscode-editor-background', color)
  }, vscodeColors[theme])

/** Clicks a content theme in the menu, once its style is loaded. */
const choose = async (editor, label) => {
  await editor.page.evaluate((label) => {
    const menu = document.querySelector('[data-type="content-theme"]').nextElementSibling
    const button = [...menu.querySelectorAll('button')].find((it) => it.textContent === label)
    button.click()
  }, label)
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

const checkReadable = async (editor, name, background) => {
  await waitForStyle(editor, name)
  for (const [mode, root] of views) {
    await editor.switchTo(mode)
    await editor.page.waitForFunction(
      (root) => [...document.querySelectorAll(root)].some((it) => it.offsetParent),
      root
    )
    const colors = await colorsOf(editor, root)
    assert.ok(contrast(colors) >= 4.5, `${root}: ${JSON.stringify(colors)}`)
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
