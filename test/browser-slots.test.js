// Test files wait for each other before they start a browser.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const helper = path.join(__dirname, 'helpers', 'browser-slots.js')
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time))

/** Runs `check` with a function that starts a process that takes one of two slots. */
const withSlots = (check) => async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-slots-'))
  const children = []
  t.after(() => {
    for (const child of children) child.kill('SIGKILL')
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const start = () => {
    const code = `require(${JSON.stringify(helper)}).takeBrowserSlot(${JSON.stringify({ count: 2, folder })})
      console.log('ready')
      process.stdin.on('data', () => process.exit()).resume()`
    const child = spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'inherit'] })
    children.push(child)
    child.isReady = false
    child.ready = new Promise((resolve) =>
      child.stdout.once('data', () => {
        child.isReady = true
        resolve()
      })
    )
    return child
  }
  await check(start, folder)
}
const options = { timeout: 20000 }

for (const [name, stop] of [
  ['ends', (child) => child.stdin.write('end')],
  ['is killed', (child) => child.kill('SIGKILL')],
]) {
  test(`a third process waits until another one ${name}`, options, withSlots(async (start) => {
    const [first, second] = [start(), start()]
    await Promise.all([first.ready, second.ready])
    const third = start()
    await wait(1000)
    assert.equal(third.isReady, false)
    stop(first)
    await third.ready
  }))
}

test('a slot left before a restart is free, even if its process number is used again', options,
  withSlots(async (start, folder) => {
    const old = new Date(Date.now() - 10 * 60 * 1000)
    for (const i of [1, 2]) {
      const file = path.join(folder, `markdown-editor-tests-${i}.lock`)
      fs.writeFileSync(file, String(process.pid))
      fs.utimesSync(file, old, old)
    }
    await start().ready
  }))
