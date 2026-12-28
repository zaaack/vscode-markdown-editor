// Limits how many test files use a browser at the same time on this computer, even when they
// are started from several terminals, folders or tools: together, they can use all its memory.
// The TEST_BROWSERS environment variable sets the limit, see test/README.md. Below it, another browser
// only starts when the computer has room for it.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const refreshTime = 5000
/** A slot that is not refreshed was left by a process that was killed. */
const abandonedTime = 60000

/** What the tests of a file can use with their browser, in bytes */
const browserMemory = 1.5 * 1024 ** 3
/** How long a browser takes to use its memory, in ms */
const startTime = 15000
/** The part of the processor that is used, above which no other browser starts */
const busiest = 0.8
/** How long to wait for some room before telling it, in ms */
const silentTime = 10000

const isUsed = (file) => {
  try {
    if (Date.now() - fs.statSync(file).mtimeMs > abandonedTime) return false
    // Empty while it is being created
    const pid = Number(fs.readFileSync(file, 'utf8'))
    if (pid) process.kill(pid, 0)
    return true
  } catch (error) {
    // Another user's process cannot be signaled, but it runs
    return error.code === 'EPERM'
  }
}

const tryToTake = (file) => {
  if (fs.existsSync(file) && !isUsed(file)) fs.rmSync(file, { force: true })
  try {
    fs.writeFileSync(file, String(process.pid), { flag: 'wx' })
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}

/** How many browsers this computer can run at the same time: 1 unless TEST_BROWSERS is set. */
const browserCount = () => {
  const value = process.env.TEST_BROWSERS || '1'
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`TEST_BROWSERS must be a whole number, 1 or more, not "${value}"`)
  }
  return Number(value)
}

/** Whether a browser was just started with this slot: the memory that it needs still looks free. */
const isStarting = (file) => {
  const { birthtimeMs } = fs.statSync(file, { throwIfNoEntry: false }) ?? {}
  return Date.now() - birthtimeMs < startTime && isUsed(file)
}

/**
 * Returns a function that tells whether the computer has enough free memory and processor for another
 * browser. The processor is measured between two calls: the answer is no the first time.
 */
function createRoomCheck({ freemem, cpus, platform } = os) {
  const readTimes = () => {
    const all = cpus().flatMap(({ times }) => Object.entries(times))
    const sum = (entries) => entries.reduce((total, [, time]) => total + time, 0)
    return { idle: sum(all.filter(([name]) => name === 'idle')), total: sum(all) }
  }
  let last
  return (files) => {
    const now = readTimes()
    const total = now.total - last?.total
    const used = 1 - (now.idle - last?.idle) / total
    // The clocks of the processor may not have moved yet
    if (total !== 0) last = now
    if (!(used < busiest)) return false
    // On macOS, the free memory does not count what the system can take back
    return platform() === 'darwin' || freemem() >= browserMemory * (1 + files.filter(isStarting).length)
  }
}

/**
 * Waits for one of the `count` slots, and keeps it until this process ends. The first one is always
 * given, for the tests to go on even on a busy computer. The others also wait until `hasRoom`, called
 * with the files of the slots, says yes. It blocks on purpose: the wait does not count in the time
 * limit of the tests.
 */
function takeBrowserSlot({ count = browserCount(), folder = os.tmpdir(), hasRoom = createRoomCheck() } = {}) {
  const files = Array.from({ length: count }, (_, i) =>
    path.join(folder, `markdown-editor-tests-${i + 1}.lock`)
  )
  /** Since when a slot is free without room for a browser. Infinity once it was told. */
  let since
  for (;;) {
    const isRoomy = count > 1 && hasRoom(files)
    const file = files.find((file, i) => (!i || isRoomy) && tryToTake(file))
    if (file) {
      setInterval(() => fs.utimesSync(file, new Date(), new Date()), refreshTime).unref()
      process.on('exit', () => fs.rmSync(file, { force: true }))
      return
    }
    if (isRoomy || files.slice(1).every(isUsed)) {
      if (since !== Infinity) since = undefined
    } else if (Date.now() - (since ??= Date.now()) > silentTime) {
      console.error('The tests wait before they start another browser: the computer is busy, or short of memory')
      since = Infinity
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
  }
}

module.exports = { createRoomCheck, takeBrowserSlot }
