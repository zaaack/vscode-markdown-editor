// Runs the real webview code (media-src) in a headless browser, without VS Code.
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const esbuild = require('esbuild')
const { chromium } = require('playwright-core')
const { noteProblem, watchPage } = require('./failures')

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

const contentTypes = {
  '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gif': 'image/gif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
}
/** What the server gives: the files of the page, then those of Vditor once they are read. */
const served = new Map()

/** The file of Vditor at `pathname`, if there is one: never another file of the computer. */
function readVditor(pathname) {
  const [, asset] = pathname.split('/dist/')
  const file = path.join(vditorDist, asset ?? '')
  if (!asset || !file.startsWith(vditorDist + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return
  const body = fs.readFileSync(file)
  served.set(pathname, body)
  return body
}

/** The file at `address`, a path that may have a query, with its headers. Undefined if there is none. */
function findFile(address) {
  let pathname
  try {
    pathname = decodeURIComponent(address.split('?')[0])
  } catch {
    return
  }
  const isPage = pathname === '/'
  const body = isPage ? page : served.get(pathname) ?? readVditor(pathname)
  return body && {
    body,
    headers: {
      'content-type': isPage ? 'text/html' : contentTypes[path.extname(pathname)] ?? 'application/octet-stream',
      'cache-control': isPage ? 'no-store' : 'max-age=3600',
    },
  }
}

/** Starts the server of the pages, only for this computer. Returns its port. */
async function startServer() {
  const server = http.createServer((request, response) => {
    const file = findFile(request.url)
    if (!file) return response.writeHead(404).end()
    response.writeHead(200, file.headers).end(file.body)
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  // It does not keep the process running
  server.unref()
  return server.address().port
}

/**
 * Starts an installed browser, or returns undefined when there is none. It only reaches the server
 * of the pages, and nothing else on the network.
 */
async function launchBrowser() {
  const port = await startServer()
  const args = [`--host-resolver-rules=MAP ${new URL(origin).host} 127.0.0.1:${port}, MAP * ~NOTFOUND`, '--no-proxy-server']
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
      return await chromium.launch({ ...options, args })
    } catch {
      // Not installed: try the next one
    }
  }
}

/**
 * Gives to `tab` the files that it could not get from the server. When the network of the computer
 * changes, even for a moment, Chrome drops the requests that wait for a connection, also those to
 * this computer: the page would stay empty. To call before the page loads anything.
 */
async function answerLostRequests(tab) {
  const session = await tab.context().newCDPSession(tab)
  session.on('Fetch.requestPaused', async ({ requestId, request, responseErrorReason: reason }) => {
    try {
      const file = reason && request.url.startsWith(origin + '/') && findFile(request.url.slice(origin.length))
      // Answered by the server, or not one of its files: the page gets what the browser has
      if (!file) return await session.send('Fetch.continueRequest', { requestId })
      noteProblem(tab, `the browser lost a request (${reason}), answered without the network: ${request.url}`)
      await session.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: Object.entries(file.headers).map(([name, value]) => ({ name, value })),
        body: Buffer.from(file.body).toString('base64'),
      })
    } catch (error) {
      // Usual when the page is closed, or does not want the file any more
      noteProblem(tab, `${error.message} ${request.url}`)
    }
  })
  await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] })
}

/** Compiles the page, and gives it to the server. */
async function buildWebview() {
  const { outputFiles } = await esbuild.build({
    entryPoints: [path.join(mediaSrc, 'src', 'main.ts')],
    bundle: true,
    write: false,
    outdir: 'dist',
    logLevel: 'error',
  })
  for (const file of outputFiles) {
    // Vditor loads its own files from a CDN: they come from the server instead
    served.set('/' + path.basename(file.path), file.text.replaceAll('https://unpkg.com/', origin + '/'))
  }
}

/**
 * Opens `markdown` in the editor. Nothing is read from the network. `init` is added to the
 * message that opens the file, such as its `scrollTop` or the saved `options`. `locale` is the
 * language of VS Code. Only the editors of the same `context` can be linked to each other.
 * `beforeLoad` runs in the page before anything else. With `clock`, the time of the page is simulated,
 * for `pass` to be immediate. `onPage` gets the page as soon as it exists.
 */
async function openEditor(browser, markdown, { locale = 'en-US', context, beforeLoad, clock = false, onPage, ...init } = {}) {
  // Without a `context`, the page has its own: the clock is the one of all the pages of a context
  const own = context ? undefined : await browser.newContext({ locale })
  if (clock) {
    if (!own) throw new Error('A page with a simulated clock cannot share its context')
    await own.addInitScript(() => (window.realFrame = window.requestAnimationFrame))
    await own.clock.install()
  }
  const tab = await (own ?? context).newPage()
  watchPage(tab)
  onPage?.(tab)
  // Less than the test, for its error to tell what was waited for
  tab.setDefaultTimeout(testTime / 2)
  await answerLostRequests(tab)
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
      // The last one, and not any of them: the text may be the same as earlier in the test
      await tab.waitForFunction(() =>
        window.sent.findLast((m) => m.command === 'edit')?.content === window.vditor.getValue()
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
