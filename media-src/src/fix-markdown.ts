/**
 * Corrects the markdown that Vditor's converter (Lute) writes.
 */

/**
 * In a table, a `|` splits the cell even inside inline code, so it must be written `\|`.
 * Lute removes the backslash when it reads the code. In ir mode it does not put it back,
 * which breaks the row and drops the cells that no longer fit in the table. In wysiwyg
 * mode it does, unless the code has its own backslash there: `\\|` loses one each time.
 */
function escapePipesInTableCode(html: string): string {
  return html.replace(/<(t[dh])[\s>].*?<\/\1>/gs, (cell) => {
    if (!cell.includes('|') || !cell.includes('<code')) return cell
    const template = document.createElement('template')
    template.innerHTML = cell
    // The other <code> elements hold formulas and html tags, which keep their backslashes
    const inlineCode = 'code:not([data-type]):not(.vditor-ir__marker)'
    template.content.querySelectorAll(inlineCode).forEach((code) => {
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
      while (walker.nextNode()) {
        const text = walker.currentNode as Text
        text.data = text.data.replace(/\|/g, '\\|')
      }
    })
    return template.innerHTML
  })
}

/** To call each time Vditor is created: every instance has its own converter. */
export function fixMarkdown() {
  const lute = vditor.vditor.lute as any
  // Everything that turns the editor's content back into markdown, including the
  // refresh of the current block on every key press
  const converters = [
    'VditorIRDOM2Md',
    'VditorIRDOM2HTML',
    'SpinVditorIRDOM',
    'VditorDOM2Md',
    'VditorDOM2HTML',
    'SpinVditorDOM',
  ]
  for (const name of converters) {
    const convert = lute[name].bind(lute)
    lute[name] = (html: string) => convert(escapePipesInTableCode(html))
  }
}
