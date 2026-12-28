// Counts what the editor converts, as the time that it takes depends on the computer.

/**
 * To use as `beforeLoad`. Notes in the page the length of each text that Lute converts:
 * `window.converted` when it becomes markdown, `window.refreshed` when it is shown again after a key.
 */
const watchLute = () => {
  let lute
  window.converted = []
  window.refreshed = []
  Object.defineProperty(window, 'Lute', {
    get: () => lute,
    set(value) {
      lute = value
      const create = value.New
      value.New = () => {
        const created = create()
        const watched = {
          VditorIRDOM2Md: window.converted, VditorDOM2Md: window.converted,
          SpinVditorIRDOM: window.refreshed, SpinVditorDOM: window.refreshed,
        }
        for (const [name, lengths] of Object.entries(watched)) {
          const convert = created[name]
          created[name] = (html) => {
            lengths.push(html.length)
            return convert.call(created, html)
          }
        }
        return created
      }
    },
  })
}

module.exports = { watchLute }
