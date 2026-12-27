// Runs the real webview code (media-src) in a headless browser, without VS Code.
// First, as it may wait for the tests of other files
require('./browser-slots').takeBrowserSlot()

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')
const { chromium } = require('playwright-core')

const mediaSrc = path.join(__dirname, '..', '..', 'media-src')
const vditorDist = path.join(mediaSrc, 'node_modules', 'vditor', 'dist')
const editor = '.vditor-ir .vditor-reset'
const origin = 'http://webview.test'

/** The most that a test can take, in milliseconds: far more than any of them on a busy computer. */
const testTime = 120000

const page = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/main.css">
<script>
  window.sent = []
  window.acquireVsCodeApi = () => ({ postMessage: (message) => window.sent.push(message) })
</script></head>
<body><div id="app"></div><script src="/main.js"></script></body></html>`

/** Starts an installed browser, or returns undefined when there is none. */
async function launchBrowser() {
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright')
  const downloaded = (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
    .filter((name) => name.startsWith('chromium_headless_shell-'))
    .map((name) =>
      path.join(cache, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
    )
    .filter((file) => fs.existsSync(file))
  const candidates = [
    ...downloaded.map((executablePath) => ({ executablePath })),
    { channel: 'chrome' },
    { channel: 'msedge' },
  ]
  for (const options of candidates) {
    try {
      return await chromium.launch(options)
    } catch {
      // Not installed: try the next one
    }
  }
}

async function buildWebview() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [path.join(mediaSrc, 'src', 'main.ts')],
    bundle: true,
    write: false,
    outdir: 'dist',
    logLevel: 'error',
  })
  return new Map(outputFiles.map((file) => ['/' + path.basename(file.path), file.text]))
}

/**
 * Opens `markdown` in the editor. Nothing is read from the network. `init` is added to the
 * message that opens the file, such as its `scrollTop` or the saved `options`. `locale` is the
 * language of VS Code. Only the editors of the same `context` can be linked to each other.
 * `beforeLoad` runs in the page before anything else. With `clock`, the time of the page is simulated,
 * for `pass` to be immediate.
 */
async function openEditor(browser, files, markdown, { locale = 'en-US', context, beforeLoad, clock = false, ...init } = {}) {
  // Without a `context`, the page has its own: the clock is the one of all the pages of a context
  const own = context ? undefined : await browser.newContext({ locale })
  if (clock) {
    if (!own) throw new Error('A page with a simulated clock cannot share its context')
    await own.addInitScript(() => (window.realFrame = window.requestAnimationFrame))
    await own.clock.install()
  }
  const tab = await (own ?? context).newPage()
  // Less than the test, for its error to tell what was waited for
  tab.setDefaultTimeout(testTime / 2)
  await tab.route('**/*', (route) => {
    const { href, pathname } = new URL(route.request().url())
    if (href === origin + '/') {
      return route.fulfill({ contentType: 'text/html', body: page })
    }
    if (href.startsWith(origin)) {
      const body = files.get(pathname)
      const contentType = pathname.endsWith('.css') ? 'text/css' : 'text/javascript'
      return body ? route.fulfill({ contentType, body }) : route.fulfill({ status: 404 })
    }
    // Vditor loads its own files from a CDN
    const [, asset] = pathname.split('/dist/')
    const file = asset && path.join(vditorDist, asset)
    return file && fs.existsSync(file) ? route.fulfill({ path: file }) : route.abort()
  })
  if (beforeLoad) await tab.addInitScript(beforeLoad)
  await tab.goto(origin)
  // Playwright does not promise the order of the scripts
  if (clock && !(await tab.evaluate(() => String(window.realFrame).includes('[native code]')))) {
    throw new Error('The simulated clock was installed first')
  }
  await tab.evaluate(([content, init]) => {
    const message = { command: 'update', type: 'init', theme: 'light', options: {}, content, ...init }
    window.postMessage(message, '*')
  }, [markdown, init])
  await tab.waitForSelector('body[data-vmd-ready]')
  await tab.focus(editor)
  return {
    /** Puts the caret right after the first occurrence of `text`. */
    placeCaretAfter: (text) =>
      tab.evaluate(
        ([selector, text]) => {
          const { currentMode, sv } = window.vditor.vditor
          if (currentMode === 'sv') {
            const at = sv.element.value.indexOf(text) + text.length
            sv.element.focus()
            sv.element.setSelectionRange(at, at)
            return
          }
          const walker = document.createTreeWalker(
            [...document.querySelectorAll(selector)].find((el) => el.offsetParent),
            NodeFilter.SHOW_TEXT
          )
          // Vditor splits a text at the caret when it records a step to undo
          let last
          let before = ''
          while (walker.nextNode()) {
            const node = walker.currentNode
            if (node.previousSibling !== last) before = ''
            const index = (before + node.data).indexOf(text)
            if (index >= 0) {
              getSelection().collapse(node, index + text.length - before.length)
              // The editor shows the tags around the caret: a key pressed before they are drawn
              // can write at another place. Nobody types that fast after a click.
              return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            }
            before += node.data
            last = node
          }
          throw new Error(`Text not found: ${text}`)
        },
        ['.vditor-reset[contenteditable]', text]
      ),
    type: (text) => tab.keyboard.type(text),
    /** Switches to the "ir", "wysiwyg" or "sv" mode. */
    switchTo: (mode) => tab.locator(`button[data-mode="${mode}"]`).dispatchEvent('click'),
    markdown: () => tab.evaluate(() => window.vditor.getValue()),
    /** Last content sent to VS Code to be written in the file. */
    lastEdit: async () => {
      await tab.waitForFunction(() =>
        window.sent.some((m) => m.command === 'edit' && m.content === window.vditor.getValue())
      )
      return tab.evaluate(() => window.sent.filter((m) => m.command === 'edit').pop().content)
    },
    /** Names of the messages sent to VS Code so far. */
    commands: () => tab.evaluate(() => window.sent.map((m) => m.command)),
    /**
     * Lets `ms` pass. With the `clock`, at once. Without it, in small steps that the page counts
     * itself: they take longer when the page is late.
     */
    pass: async (ms) => {
      if (!clock) {
        return tab.evaluate(async (steps) => {
          for (let i = 0; i < steps; i++) await new Promise((resolve) => setTimeout(resolve, 20))
        }, Math.ceil(ms / 20))
      }
      // Real images in between: the browser only tells the new sizes when it draws
      const draw = () => tab.evaluate(() =>
        new Promise((resolve) => window.realFrame(() => window.realFrame(() => resolve()))))
      await draw()
      for (let i = 0; i < 2; i++) {
        await tab.clock.runFor(Math.ceil(ms / 2))
        await draw()
      }
    },
    /** The Playwright page, for clicks and anything else. */
    page: tab,
    close: () => (own ?? tab).close(),
  }
}

module.exports = { launchBrowser, buildWebview, openEditor, testTime }
