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

module.exports = { shown, styleOf, press }
