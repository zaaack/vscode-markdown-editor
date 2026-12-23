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

/** How the document writes its hard line breaks: a backslash or two spaces. */
let hardBreak: '\\' | '  ' | undefined

const withoutCodeBlocks = (markdown: string) =>
  markdown.replace(/^[ >]*(```+|~~~+)[^]*?^[ >]*\1/gm, '')

function findHardBreak(markdown: string) {
  // Lines of code often end with a backslash
  const text = withoutCodeBlocks(markdown)
  const backslashes = text.match(/[^\\\s]\\\r?\n(?=.*\S)/g)?.length || 0
  const spaces = text.match(/\S {2,}\r?\n(?=.*\S)/g)?.length || 0
  if (!backslashes && !spaces) return undefined
  return spaces > backslashes ? '  ' : '\\'
}

// Line breaks are not possible in a table cell nor in a `#` title
const oneLine = '<(t[dh])[\\s>].*?</\\1>|<(h[1-6]) [^>]*data-marker="#+".*?</\\2>'
const newBreaks = new RegExp(`${oneLine}|<br />`, 'gs')
const markedBreaks = new RegExp(`${oneLine}|<br data-hard-break[^>]*>`, 'gs')

/**
 * Lute shows a hard line break as `<br />`, but reads any `<br>` back as a simple line
 * break. Marks its own, to tell them from those that the browser adds while typing.
 */
function markHardBreaks(html: string): string {
  return html
    .replace(newBreaks, (found) => (found === '<br />' ? '<br data-hard-break="">' : found))
    // The browser only shows the caret on an empty last line if a <br> ends it
    .replace(/(<br data-hard-break=""><wbr>)\s*(?=<\/(p|li)>)/g, '$1<br>')
}

function writeHardBreaks(html: string): string {
  return html.replace(markedBreaks, (found, _cell, _title, offset: number) => {
    if (!found.startsWith('<br')) return found
    // At the end of a block there is no line to break, a backslash would be shown as text
    const after = html.slice(offset + found.length)
    const end = after.search(/<\/?(p|li|ul|ol|div|blockquote|h[1-6]|table|pre)[\s>]/)
    const rest = end < 0 ? after : after.slice(0, end)
    if (!/<(wbr|img)/.test(rest) && !rest.replace(/<[^>]*>|\u200b/g, '').trim()) return found
    // Two spaces alone on a line would make it empty and split the paragraph
    const alone = /(^|<(br|p|li|h[1-6])(\s[^>]*)?>)$/.test(html.slice(0, offset))
    return (alone ? '\\' : hardBreak || '\\') + '\n'
  })
}

const notText =
  'pre, code, .vditor-ir__marker, [data-render], [data-type="link-ref-defs-block"]'

/**
 * The editor keeps the line feeds of the file, and shows them as line breaks. Marks those
 * that markdown renders as a space, see [data-soft-break] in main.css.
 */
function markSoftBreaks(html: string): string {
  if (!html.includes('\n')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  for (const text of texts) {
    const block = text.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6')
    if (!block || !text.data.includes('\n')) continue
    if (text.parentElement.closest(notText)) continue
    const range = document.createRange()
    let rest = text
    for (let at = rest.data.indexOf('\n'); at >= 0; at = rest.data.indexOf('\n')) {
      const lineFeed = rest.splitText(at)
      rest = lineFeed.splitText(1)
      range.selectNodeContents(block)
      range.setEndBefore(lineFeed)
      const before = range.toString()
      range.selectNodeContents(block)
      range.setStartAfter(lineFeed)
      const isLast = !range.toString().trim() && !range.cloneContents().querySelector('img')
      // After a <br> tag or the title of a GitHub alert, there is a real line break
      if (isLast || /(<br\s*\/?>|^\s*\[!\w+\])\s*$/i.test(before)) continue
      const mark = document.createElement('span')
      mark.dataset.softBreak = ''
      lineFeed.replaceWith(mark)
      mark.append(lineFeed)
    }
  }
  template.content.normalize()
  return template.innerHTML
}

/** The browser may turn a marked line feed into a space when text is typed next to it. */
function restoreSoftBreaks(html: string): string {
  return html.replace(
    /(<span data-soft-break[^>]*>(?:[^<\n]|<wbr>)*?)(?:&nbsp;|[ \u00a0])((?:[^<\n]|<wbr>)*<\/span>)/g,
    '$1\n$2'
  )
}

const definitionBlocks = /(<div [^>]*data-type="link-ref-defs-block"[^>]*>)(.*?)<\/div>/gs
/** Stands for the caret (`<wbr>`) in the text of a definition. */
const caret = '\ue000'

/** Finds the link definitions of a text: `[label]: url "title"`. */
function findDefinitions(text: string) {
  const label = /\[((?:\\.|[^[\]\\])+)\]/
  const url = /<[^<>\n]*>|[^\s<]\S*/
  const title = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)/
  const definition = new RegExp(
    // It may be in a list or a quote, and its title may be on the next line
    `^[ \\t>*+\\d.)-]*${label.source}:\\s*(${url.source})(?:(?:[ \\t]+|[ \\t]*\\n[ \\t>]*)(${title.source}${caret}?))?[ \\t]*$`,
    'gm'
  )
  return [...text.matchAll(definition)].map(([, label, url, title]) => ({
    label: label.split(caret).join(''),
    url: url.split(caret).join('').replace(/^<(.*)>$/, '$1'),
    text: `[${label}]: ${url}${title ? ' ' + title : ''}`,
  }))
}

/**
 * Lute drops the title of link definitions, and the `<>` around their url. Takes them
 * back from `source`, the text that was converted to `html`.
 */
function restoreDefinitions(html: string, source: () => string): string {
  if (!html.includes('data-type="link-ref-defs-block"')) return html
  const definitions = findDefinitions(source())
  return html.replace(definitionBlocks, (_block, open: string, content: string) => {
    const lines = readText(content).split('\n').map((line) => {
      const [, label, url] = line.split(caret).join('').match(/^\[(.+?)\]: ?(.*)$/) || []
      const sameLabel = definitions.filter((definition) => definition.label === label)
      const found = sameLabel.find((definition) => definition.url === url) || sameLabel[0]
      if (!found) return line
      definitions.splice(definitions.indexOf(found), 1)
      return found.text
    })
    return `${open}${writeText(lines.join('\n'))}</div>`
  })
}

function readText(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html.replace(/<wbr>/g, caret)
  return template.content.textContent
}

function writeText(text: string): string {
  const element = document.createElement('div')
  element.textContent = text
  return element.innerHTML.replace(caret, '<wbr>')
}

/** In `![text][label]`, Lute adds the title of the definition, which ends up in the text. */
function removeTitleOfImageReferences(html: string): string {
  return html.replace(
    /(<span class="vditor-ir__marker vditor-ir__marker--link">\[[^<]*\]<\/span>)<span class="vditor-ir__marker vditor-ir__marker--title">[^<]*<\/span>/g,
    '$1'
  )
}

/** Shift+Enter: Vditor adds a line feed, which markdown does not render as a line break. */
function insertHardBreak(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !event.shiftKey || event.isComposing) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  if (!element?.closest('p, li') || element.closest('code, td, th')) return

  event.preventDefault()
  event.stopPropagation()
  range.deleteContents()
  const br = document.createElement('br')
  br.dataset.hardBreak = ''
  range.insertNode(br)
  range.setStartAfter(br)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  // Lets Vditor refresh the block, record the undo step and save
  const init = { bubbles: true, inputType: 'insertLineBreak' }
  element.closest('.vditor-reset').dispatchEvent(new InputEvent('input', init))
}

/** Loads `markdown` in place of the current document. */
export function setMarkdown(markdown: string, clearUndo = false) {
  hardBreak = findHardBreak(markdown)
  vditor.setValue(markdown, clearUndo)
}

/**
 * To call each time Vditor is created, before loading the document: every instance has
 * its own converter.
 */
export function fixMarkdown() {
  const lute = vditor.vditor.lute as any
  const wrap = (names: string[], fix: (text: string, convert: (text: string) => string) => string) =>
    names.forEach((name) => {
      const convert = lute[name].bind(lute)
      lute[name] = (text: string) => fix(text, convert)
    })
  // For the preview: by default a simple line break is rendered as a hard one
  lute.SetSoftBreak2HardBreak(false)
  for (const mode of [vditor.vditor.ir, vditor.vditor.wysiwyg]) {
    mode.element.parentElement.addEventListener('keydown', insertHardBreak, true)
  }

  const fixInput = (html: string) =>
    writeHardBreaks(restoreSoftBreaks(escapePipesInTableCode(html)))

  const fixOutput = (html: string, source: () => string) =>
    markSoftBreaks(
      markHardBreaks(restoreDefinitions(removeTitleOfImageReferences(html), source))
    )

  wrap(['Md2VditorIRDOM', 'Md2VditorDOM'], (markdown, convert) => {
    // The first hard break may be pasted, or typed in sv mode
    hardBreak = hardBreak || findHardBreak(markdown)
    return fixOutput(convert(markdown), () =>
      withoutCodeBlocks(markdown.replace(/\r\n/g, '\n'))
    )
  })
  // Refresh of the current block on every key press
  const wrapRefresh = (name: string, toMarkdown: string) =>
    wrap([name], (html, convert) =>
      fixOutput(convert(fixInput(html)), () => {
        // Existing definitions, with the caret, then those just typed as a paragraph
        const existing = [...html.matchAll(definitionBlocks)].map((block) => readText(block[2]))
        const others = lute[toMarkdown](html.replace(definitionBlocks, ''))
        return [...existing, withoutCodeBlocks(others)].join('\n')
      })
    )
  wrapRefresh('SpinVditorIRDOM', 'VditorIRDOM2Md')
  wrapRefresh('SpinVditorDOM', 'VditorDOM2Md')
  wrap(
    ['VditorIRDOM2Md', 'VditorIRDOM2HTML', 'VditorDOM2Md', 'VditorDOM2HTML'],
    (html, convert) => convert(fixInput(html))
  )
}
