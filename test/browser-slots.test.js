// Test files wait for each other before they start a browser.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { describe, test } = require('node:test')

const helper = path.join(__dirname, 'helpers', 'browser-slots.js')
const { createRoomCheck } = require(helper)
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time))

/**
 * Runs `check` with a function that starts a process that takes a slot. Its argument is TEST_BROWSERS.
 * The computer has room for another browser unless there is a file `busy` in the folder of the slots:
 * the real check would make these tests depend on what else is running.
 */
const withSlots = (check) => async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-slots-'))
  const children = []
  t.after(() => {
    for (const child of children) child.kill('SIGKILL')
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const start = (setting) => {
    const code = `require(${JSON.stringify(helper)}).takeBrowserSlot({
        folder: ${JSON.stringify(folder)},
        hasRoom: () => !require('node:fs').existsSync(${JSON.stringify(path.join(folder, 'busy'))}),
      })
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

test('without room, only one browser runs, and the next one starts when it ends', options,
  withSlots(async (start, folder) => {
    fs.writeFileSync(path.join(folder, 'busy'), '')
    const first = start('3')
    await first.ready
    const second = start('3')
    await wait(1000)
    assert.equal(second.isReady, false)
    first.stdin.write('end')
    await second.ready
  }))

test('another browser starts once there is room', options, withSlots(async (start, folder) => {
  const busy = path.join(folder, 'busy')
  fs.writeFileSync(busy, '')
  const first = start('2')
  await first.ready
  const second = start('2')
  await wait(1000)
  assert.equal(second.isReady, false)
  fs.rmSync(busy)
  await second.ready
}))

test('a long wait for some room is told once', { timeout: 40000 }, withSlots(async (start, folder) => {
  fs.writeFileSync(path.join(folder, 'busy'), '')
  await start('2').ready
  const second = start('2')
  let errors = ''
  await new Promise((resolve) => second.stderr.on('data', (data) => resolve(errors += data)))
  await wait(1000)
  assert.equal(errors.match(/The tests wait before they start another browser/g).length, 1)
}))

describe('room for another browser', () => {
  /** Whether there is room with `free` GB and this part of the processor in use, next to slots of these ages in ms. */
  const hasRoom = (t, { free = 8, used = 0, ages = [], platform = 'linux' }) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-room-'))
    t.after(() => fs.rmSync(folder, { recursive: true }))
    const files = [1, 2, 3].map((i) => path.join(folder, `${i}.lock`))
    ages.forEach((_, i) => fs.writeFileSync(files[i], String(process.pid)))
    const { statSync } = fs
    t.mock.method(fs, 'statSync', (file, ...rest) => {
      const stat = statSync(file, ...rest)
      if (stat && files.includes(file)) stat.birthtimeMs = Date.now() - ages[files.indexOf(file)]
      return stat
    })
    let time = 0
    const check = createRoomCheck({
      freemem: () => free * 1024 ** 3,
      platform: () => platform,
      cpus: () => {
        time += 1000
        return [{ times: { user: time * used, idle: time * (1 - used) } }]
      },
    })
    assert.equal(check(files), false, 'the processor is not measured yet')
    return check(files)
  }

  for (const [name, state, expected] of [
    ['a computer that does nothing', {}, true],
    ['little memory', { free: 1.4 }, false],
    ['just enough memory', { free: 1.6 }, true],
    ['the memory that a new browser will use', { free: 2.9, ages: [1000] }, false],
    ['enough for a new browser and another one', { free: 3.1, ages: [1000] }, true],
    ['a browser that already uses its memory', { free: 1.6, ages: [20000] }, true],
    ['a busy processor', { used: 0.85 }, false],
    ['a processor with some work', { used: 0.75 }, true],
    ['macOS, where the free memory means little', { free: 0.1, platform: 'darwin' }, true],
  ]) {
    test(name, (t) => assert.equal(hasRoom(t, state), expected))
  }
})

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
