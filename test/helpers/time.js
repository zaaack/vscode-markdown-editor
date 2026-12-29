/**
 * Processor time that `run` takes, in milliseconds. On a busy computer, the time of a clock also
 * counts the wait for a free processor.
 */
const cpuTime = (run) => {
  const start = process.cpuUsage()
  run()
  const { user, system } = process.cpuUsage(start)
  return (user + system) / 1000
}

module.exports = { cpuTime }
