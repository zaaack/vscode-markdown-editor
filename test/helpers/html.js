// What the editor shows of the html tags.

/** Text that the current editor shows, without the tags that are hidden. */
const shown = (editor) =>
  editor.page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
    const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find(
      (element) => element.offsetParent
    )
    // The hidden tags have no size, but innerText has them
    const tags = 'code, .vditor-ir__marker, [data-html-source], [data-html-content]'
    const hidden = [...root.querySelectorAll(tags)].filter((tag) => !tag.getBoundingClientRect().width)
    hidden.forEach((tag) => tag.style.setProperty('display', 'none', 'important'))
    const text = root.innerText.replace(/\u200b/g, '').trimEnd()
    hidden.forEach((tag) => tag.removeAttribute('style'))
    return text
  })

/** Style of the text `text` in the current editor. */
const styleOf = (editor, text, property) =>
  editor.page.evaluate(
    ([text, property]) => {
      const root = [...document.querySelectorAll('.vditor-reset[contenteditable]')].find(
        (element) => element.offsetParent
      )
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        if (walker.currentNode.data !== text) continue
        return getComputedStyle(walker.currentNode.parentElement)[property]
      }
      throw new Error(`Text not found: ${text}`)
    },
    [text, property]
  )

const press = async (editor, ...keys) => {
  for (const key of keys) await editor.page.keyboard.press(key)
}

/** Selects from the start of the text `from` to the end of the text `to`. */
const select = (editor, from, to = from) =>
  editor.page.evaluate(([from, to]) => {
    const { currentMode, [currentMode]: { element } } = window.vditor.vditor
    element.focus()
    if (currentMode === 'sv') {
      const start = element.value.indexOf(from)
      element.setSelectionRange(start, element.value.indexOf(to, start) + to.length)
      return
    }
    const find = (text) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const at = walker.currentNode.data.indexOf(text)
        if (at >= 0 && !walker.currentNode.parentElement.closest('[data-type="html-inline"]')) {
          return [walker.currentNode, at]
        }
      }
      throw new Error(`Text not found: ${text}`)
    }
    const [start, at] = find(from)
    const [end, endAt] = find(to)
    getSelection().setBaseAndExtent(start, at, end, endAt + to.length)
  }, [from, to])

/** Clicks for real, which would lose the selection if the buttons took the focus. */
const pick = async (editor, kind, color) => {
  await editor.page.click(`.vditor-toolbar button[data-type="text-${kind}"]`)
  await editor.page.click(`.vmd-palette button[data-color="${color}"]`)
}

module.exports = { shown, styleOf, press, select, pick }
