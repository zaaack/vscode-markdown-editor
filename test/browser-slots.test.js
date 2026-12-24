// Test files wait for each other before they start a browser.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')

const helper = path.join(__dirname, 'helpers', 'browser-slots.js')
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time))

/** Runs `check` with a function that starts a process that takes a slot. Its argument is TEST_BROWSERS. */
const withSlots = (check) => async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-slots-'))
  const children = []
  t.after(() => {
    for (const child of children) child.kill('SIGKILL')
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const start = (setting) => {
    const code = `require(${JSON.stringify(helper)}).takeBrowserSlot(${JSON.stringify({ folder })})
      console.log('ready')
      process.stdin.on('data', () => process.exit()).resume()`
    const child = spawn(process.execPath, ['-e', code], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, TEST_BROWSERS: setting },
    })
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
    const [first, second] = [start('2'), start('2')]
    await Promise.all([first.ready, second.ready])
    const third = start('2')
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
    await start('2').ready
  }))

for (const setting of [undefined, '']) {
  test(`one browser at a time when TEST_BROWSERS is ${setting === '' ? 'empty' : 'not set'}`, options,
    withSlots(async (start) => {
      const first = start(setting)
      await first.ready
      const second = start(setting)
      await wait(1000)
      assert.equal(second.isReady, false)
      first.stdin.write('end')
      await second.ready
    }))
}

test('TEST_BROWSERS sets how many browsers run at the same time', options,
  withSlots(async (start) => {
    const allowed = [start('3'), start('3'), start('3')]
    await Promise.all(allowed.map((child) => child.ready))
    const fourth = start('3')
    await wait(1000)
    assert.equal(fourth.isReady, false)
    allowed[1].stdin.write('end')
    await fourth.ready
  }))

for (const setting of ['0', '-1', '1.5', 'many']) {
  test(`TEST_BROWSERS=${setting} is refused with a clear error`, options,
    withSlots(async (start) => {
      const child = start(setting)
      let errors = ''
      child.stderr.on('data', (data) => (errors += data))
      const code = await new Promise((resolve) => child.on('close', resolve))
      assert.equal(code, 1)
      assert.match(errors, /TEST_BROWSERS must be a whole number, 1 or more/)
    }))
}
