// Limits how many test files use a browser at the same time on this computer, even when they
// are started from several terminals, folders or tools: together, they can use all its memory.
// The TEST_BROWSERS environment variable sets the limit, see test/README.md.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const refreshTime = 5000
/** A slot that is not refreshed was left by a process that was killed. */
const abandonedTime = 60000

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

/**
 * Waits for one of the `count` slots, and keeps it until this process ends. It blocks on
 * purpose: called before the tests are declared, the wait does not count in their timeout.
 */
function takeBrowserSlot({ count = browserCount(), folder = os.tmpdir() } = {}) {
  const files = Array.from({ length: count }, (_, i) =>
    path.join(folder, `markdown-editor-tests-${i + 1}.lock`)
  )
  for (;;) {
    const file = files.find(tryToTake)
    if (file) {
      setInterval(() => fs.utimesSync(file, new Date(), new Date()), refreshTime).unref()
      process.on('exit', () => fs.rmSync(file, { force: true }))
      return
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
  }
}

module.exports = { takeBrowserSlot }
