// A test file whose page does not compile, run by in-editor.test.js. The browser is a fake one,
// which keeps the process running until it is closed, as a real one does.
const { test } = require('node:test')
require('./browser-slots').takeBrowserSlot = () => {}
const webview = require('./webview')

webview.launchBrowser = async () => {
  const running = setInterval(() => {}, 1000)
  return {
    close: async () => {
      clearInterval(running)
      console.log('browser closed')
    },
  }
}
webview.buildWebview = async () => {
  throw new Error('the page does not compile')
}

const { inEditor } = require('./in-editor')
test('opens the editor', inEditor('text', async () => {}))
