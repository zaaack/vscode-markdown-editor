/**
 * Corrects the markdown that Vditor's converter (Lute) writes. The links lead to the bugs
 * reported to Lute and Vditor: once one is fixed there, its correction can go.
 */
import { keepEmptyLines } from '../../src/empty-lines'
import { readContents, readHtml } from './block-texts'
import { type Conversion, convertChanged, type Converted, convertNext, cutBlocks } from './convert-changed'
import { removeInlineHtml, renderInlineHtml, withoutState } from './inline-html'
import { refreshRows } from './refresh-table'
import { setConversionTime } from './pace'

/** The other <code> elements hold formulas and html tags, which keep their backslashes. */
const inlineCode = 'code:not([data-type]):not(.vditor-ir__marker)'

/**
 * In a table, a `|` splits the cell even inside inline code, so it must be written `\|`.
 * Lute removes the backslash when it reads the code. In ir mode it does not put it back,
 * which breaks the row and drops the cells that no longer fit in the table. In wysiwyg
 * mode it does, unless the code has its own backslash there: `\\|` loses one each time.
 * See https://github.com/88250/lute/issues/240
 */
function escapePipesInTableCode(html: string): string {
  return html.replace(/<(t[dh])[\s>].*?<\/\1>/gs, (cell) => {
    if (!cell.includes('|') || !cell.includes('<code')) return cell
    const template = document.createElement('template')
    template.innerHTML = cell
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
 * See https://github.com/88250/lute/issues/241
 */
function markHardBreaks(html: string): string {
  return html
    .replace(newBreaks, (found) => (found === '<br />' ? '<br data-hard-break="">' : found))
    // The browser only shows the caret on an empty last line if a <br> ends it
    .replace(/(<br data-hard-break=""><wbr>)\s*(?=<\/(p|li)>)/g, '$1<br>')
    .replace(/(<br \/><wbr>)(?=<\/t[dh]>)/g, '$1<br>')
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
  // Only one: the browser updates all those that exist each time a text is split
  const range = document.createRange()
  for (const text of texts) {
    const block = text.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6')
    if (!block || !text.data.includes('\n')) continue
    if (text.parentElement.closest(notText)) continue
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
      // After the title of a GitHub alert, there is a real line break
      if (isLast || /^\s*\[!\w+\]\s*$/i.test(before)) continue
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

const decodedTwice =
  /(<div [^>]*data-type="(?:html|code|math)-block"[^>]*>(?:<span[^>]*>(?:[^<]|<wbr>)*<\/span>)*<pre[^>]*><code[^>]*>|<code [^>]*data-type="html-inline"[^>]*>)([^]*?)(?=<\/code>)/g
/** Code marked by its indentation, in ir mode: see protectCode(). */
const indentedBlock = /^<div (?=[^>]*data-type="code-block")(?=[^>]*vditor-ir)[^>]*><pre/

const escapeEntities = (source: string) => source.replace(/&amp;/g, '&amp;amp;')

/**
 * Lute decodes the source of html, code and formula blocks once too often when it reads the
 * editor: `&lt;` was saved as `<`, and `&nbsp;` as a space. The same goes for html tags in
 * the text in wysiwyg mode. In ir mode, the <code> of these has no type.
 * See https://github.com/88250/lute/issues/245
 */
const escapeSources = (html: string) =>
  html.replace(decodedTwice, (found, start: string, source: string) =>
    indentedBlock.test(start) ? found : start + escapeEntities(source)
  )

const htmlPreviews =
  /<div [^>]*data-type="html-block"[^>]*><pre[^>]*><code[^>]*>((?:[^<]|<wbr>)*)<\/code><\/pre><pre [^>]*__preview"[^>]*>/g
const endOfPreview = '</pre></div>'

/**
 * After the source of an html block, Lute writes the same html, for the preview. A tag that
 * is closed in another block, such as `<small>`, would then apply to all that follows it in
 * the editor, and be saved in the file with it. Closes the tags within each preview.
 * See https://github.com/Vanessa219/vditor/issues/1959
 */
function closePreviews(html: string): string {
  if (!html.includes('data-type="html-block"')) return html
  // In this document nothing is loaded nor run
  const preview = document.implementation.createHTMLDocument('').createElement('pre')
  let result = ''
  let done = 0
  for (const block of html.matchAll(htmlPreviews)) {
    const start = block.index + block[0].length
    if (block.index < done) continue
    const source = readText(block[1].replace(/<wbr>/g, ''))
    // The source may have the end of a preview in it
    const known = [(window as any).Lute.Sanitize(source), source].find((text) =>
      html.startsWith(text + endOfPreview, start)
    )
    const end = known === undefined ? html.indexOf(endOfPreview, start) : start + known.length
    if (end < 0) break
    preview.innerHTML = html.slice(start, end)
    result += html.slice(done, start) + preview.innerHTML
    done = end
  }
  return result + html.slice(done)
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

const linkDefinitions = "[data-type='link-ref-defs-block']"
const footnotes = "[data-type='footnotes-block']"

/** Whether the document has empty lines between its link definitions, and its footnotes. */
let looseDefinitions = false
let looseFootnotes = true

function findSpacing(markdown: string) {
  const text = withoutCodeBlocks(markdown.replace(/\r\n/g, '\n'))
  looseDefinitions =
    /^[ >]*\[(?!\^)[^\]\n]+\]: .*\n[ >]*\n[ >]*\[(?!\^)[^\]\n]+\]: /m.test(text)
  looseFootnotes = !/^[ >]*\[\^[^\]\n]+\]: .*\n[ >]*\[\^[^\]\n]+\]: /m.test(text)
}

/**
 * On every key press, Vditor moves all the link definitions and the footnotes to the end of
 * the document, and duplicates those of a quote or a list. Hides them from it: they stay in
 * place, and withDefinitions() gives them to the converter.
 * See https://github.com/Vanessa219/vditor/issues/1958
 */
function keepDefinitionsInPlace(element: HTMLElement) {
  const nothing = document.createDocumentFragment().querySelectorAll('*')
  element.querySelectorAll = ((selector: string) =>
    selector === linkDefinitions || selector === footnotes
      ? nothing
      : Element.prototype.querySelectorAll.call(element, selector)) as any
}

/** The definitions and footnotes of the document that are not in `html`, a part of it. */
function definitionsOutside(html: string): string[] {
  const { currentMode } = vditor.vditor
  if (currentMode === 'sv') return []
  const { element } = vditor.vditor[currentMode]
  return Array.from(
    Element.prototype.querySelectorAll.call(element, `${linkDefinitions}, ${footnotes}`),
    (block: Element) => block.outerHTML
  ).filter((block) => !html.includes(block))
}

/**
 * Converts a part of the document along with the definitions that are elsewhere in it, as
 * a link or a footnote is only recognized if it is defined.
 */
function withDefinitions(html: string, convert: (html: string) => string): string {
  const elsewhere = definitionsOutside(html)
  if (!elsewhere.length) return convert(html)
  const separator = '<p data-block="0">\ue001</p>'
  const converted = convert(html + separator + elsewhere.join('').replace(/<wbr>/g, ''))
  const end = converted.indexOf(separator)
  // Not found if `html` has an unfinished block, such as code, that takes all that follows
  return end < 0 ? convert(html) : converted.slice(0, end)
}

/** Lute writes no empty line after the link definitions. */
function separateDefinitions(html: string): string {
  return html.replace(definitionBlocks, (_block, open, content, offset: number) => {
    const next = html.slice(offset + _block.length)
    const isBeforeDefinition = /^<div [^>]*data-type="link-ref-defs-block"/.test(next)
    const isLast = !next || next.startsWith('</') || next.startsWith('<div id=')
    const isSeparate = !isLast && (looseDefinitions || !isBeforeDefinition)
    return `${open}${content.trimEnd()}\n${isSeparate ? '\n' : ''}</div>`
  })
}

/**
 * In footnotes, Lute fills empty lines with spaces, always separates the notes, and indents
 * the lines too much in wysiwyg mode, which nests the lists.
 */
function cleanFootnotes(markdown: string, extraIndent: string): string {
  if (!markdown.includes('[^')) return markdown
  const start = /^((?:[ >]|[-*+] |\d+[.)] )*)\[\^[^\]]+\]: ?/
  const lines: string[] = []
  let fence = ''
  let margin = -1 // Width of what comes before the current footnote, -1 out of footnotes
  for (const line of markdown.split('\n')) {
    const found = !fence && line.match(start)
    if (found) {
      const isNext = margin === found[1].length && !lines[lines.length - 1].replace(/[ >]/g, '')
      if (isNext && !looseFootnotes) lines.pop()
      margin = found[1].length
      lines.push(line)
      continue
    }
    if (margin >= 0) {
      const before = line.slice(0, margin)
      const text = line.slice(margin)
      if (!text.trim()) {
        lines.push(before.trimEnd())
        continue
      }
      if (text.startsWith('    ')) {
        const indent = '    ' + extraIndent
        lines.push(before + (text.startsWith(indent) ? '    ' + text.slice(indent.length) : text))
        continue
      }
      margin = -1
    }
    const mark = line.match(/^[ >]*(```+|~~~+)/)?.[1]
    if (mark && !fence) fence = mark
    else if (mark?.startsWith(fence)) fence = ''
    lines.push(line)
  }
  return lines.join('\n')
}

/**
 * Lute reads `[text][^1]` as a link to the definition `^1`, and drops the text, which may
 * be another footnote. Separates them during the conversion.
 * See https://github.com/88250/lute/issues/242
 */
function convertFootnotes(text: string, convert: (text: string) => string): string {
  if (!text.includes('[^') && !text.includes('data-type="footnotes-ref"')) return convert(text)
  const separator = '\ue002'
  // In the editor there may be tags between the two, and footnotes are <sup> elements
  const between =
    /(\]|<\/sup>)((?:\u200b|<wbr>|<\/?(?:span|strong|em|s|mark)(?:\s[^>]*)?>)*)(?=\[\^|<sup [^>]*data-type="footnotes-ref")/g
  return convert(text.replace(between, `$1$2${separator}`)).replace(/\ue002|%EE%80%82/gi, '')
}

/** How the document writes what Lute only writes in one way. */
const style = {
  lineBreakTag: '<br>',
  checked: '[x]',
  nestedQuote: '> >',
  /** Whether an empty line follows the code blocks of quotes and lists. */
  spaceAfterCode: true,
  /** Urls written `<url>`, which Lute writes `[url](url)`. */
  autolinks: new Set<string>(),
}

function findStyle(markdown: string) {
  const text = withoutCodeBlocks(markdown)
  const count = (pattern: RegExp) => text.match(pattern)?.length || 0
  const tags = ['<br>', '<br/>', '<br />'].map((tag) => ({ tag, times: text.split(tag).length }))
  style.lineBreakTag = tags.reduce((a, b) => (b.times > a.times ? b : a)).tag
  style.checked = count(/^[ >]*(?:[-*+]|\d+[.)]) \[X\] /gm) > count(/^[ >]*(?:[-*+]|\d+[.)]) \[x\] /gm) ? '[X]' : '[x]'
  style.nestedQuote = count(/^ *>>/gm) > count(/^ *> >/gm) ? '>>' : '> >'
  style.spaceAfterCode = hasSpaceAfterCode(markdown)
  style.autolinks.clear()
  addAutolinks(text)
}

function hasSpaceAfterCode(markdown: string): boolean {
  const lines = markdown.split(/\r?\n/)
  let fence = ''
  let balance = 0
  lines.forEach((line, index) => {
    const [, margin, marks, info] = line.match(/^((?:[ >]|[-*+] |\d+[.)] )*)(`{3,}|~{3,})(.*)$/) || []
    if (!marks) return
    if (!fence) {
      fence = marks
    } else if (marks.startsWith(fence) && !info.trim()) {
      fence = ''
      const next = lines[index + 1]
      if (margin && next) balance += /^[ >]*$/.test(next) ? 1 : -1
    }
  })
  return balance >= 0
}

function addAutolinks(text: string) {
  for (const [, url] of text.matchAll(/<([a-z][a-z\d+.-]+:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/gi)) {
    style.autolinks.add(url)
  }
}

// Characters that hold a place during the conversion, and never reach the file
const emptyLine = '\ue003'
const endOfBlankLine = '\ue004'
const checkedBox = '\ue005'
const uncheckedBox = '\ue006'
const indentedCode = '\ue007'

const codeBlocks =
  /(<div [^>]*data-type="code-block"[^>]*>)((?:<span[^>]*>[^<]*<\/span>)*)(<pre[^>]*><code[^>]*>)((?:[^<]|<wbr>)*)(<\/code><\/pre>(?:<pre [^>]*vditor-ir__preview[^>]*>[^]*?<\/pre>)?)/g

/** Keeps what Lute loses in code blocks, both when it saves and when it refreshes a block. */
function protectCode(html: string, isIr: boolean): string {
  return html.replace(codeBlocks, (_block, open, markers, start, code: string, end) => {
    // It shortens the lines made of spaces
    const text = code.replace(/^(?=.)[ \t]*(<wbr>)?[ \t]*$/gm, `$&${endOfBlankLine}`)
    if (!isIr || markers) return open + markers + start + text + end
    // In ir mode, it writes code marked by its indentation as plain text
    // See https://github.com/88250/lute/issues/243
    const longest = Math.max(2, ...(code.match(/`+/g) || []).map((mark) => mark.length))
    const fence = '`'.repeat(longest + 1)
    const info = `<span class="vditor-ir__marker vditor-ir__marker--info" data-type="code-block-info">${indentedCode}</span>`
    return `${open}<span data-type="code-block-open-marker">${fence}</span>${info}${start}${escapeEntities(text)}${end}<span data-type="code-block-close-marker">${fence}</span>`
  })
}

/** Undoes protectCode() in the content of the editor. */
function unprotectCode(html: string): string {
  return html
    .replace(
      /<span data-type="code-block-open-marker">(`+)<\/span><span [^>]*data-type="code-block-info">[^<]*\ue007[^<]*<\/span>([^]*?)<span data-type="code-block-close-marker">\1<\/span>/g,
      '$2'
    )
    .replace(/ class="language-\ue007"/g, '')
    .replace(/[\ue004\ue007]/g, '')
}

/**
 * When Lute refreshes a table in ir mode, it writes a line break that is in bold, a link... as the
 * end of a line, which cuts the table there. Writes the tag instead.
 * See https://github.com/Vanessa219/vditor/issues/1969
 */
function keepBreaksInCells(html: string): string {
  return html.replace(/<(t[dh])[\s>].*?<\/\1>/gs, (cell) => {
    if (!cell.includes('<br')) return cell
    const template = document.createElement('template')
    template.innerHTML = cell
    template.content.querySelectorAll('td * br, th * br').forEach((br) => br.replaceWith(style.lineBreakTag))
    return template.innerHTML
  })
}

/** Prepares the content of the editor so that Lute saves it as it was written. */
function keepStyle(html: string): string {
  return (
    html
      .replace(/<(t[dh])[\s>].*?<\/\1>/gs, (cell) =>
        // The last <br> of a cell only lets the browser show an empty line
        cell
          .replace(/<br>(?=<\/t[dh]>$)/, '')
          .replace(/<br>/g, style.lineBreakTag.replace('<', '&lt;').replace('>', '&gt;'))
      )
      .replace(/<input [^>]*type="checkbox"[^>]*>/g, (box) =>
        / checked/.test(box) ? checkedBox : uncheckedBox
      )
      // In ir mode, Lute adds an empty line before the tables, and none in a list
      .replace(
        /([^>]|<\/[a-z1-6]+>|<hr[^>]*>|<wbr>)(?=<table data-block="0")/g,
        `$1<p data-block="0">${emptyLine}</p>`
      )
      // It writes none after a table at the end of an item
      .replace(
        /<\/table>(?=(?:<\/li><\/[uo]l>)*<\/li><li[^>]*><p)/g,
        `$&<p data-block="0">${emptyLine}</p>`
      )
      // It writes none after the code blocks of quotes and lists
      .replace(
        /<div [^>]*data-type="code-block"[^>]*>(?:(?!<\/pre>(?:<span [^>]*>`*<\/span>)?<\/div>)[^])*<\/pre>(?:<span [^>]*>`*<\/span>)?<\/div>(?=<(?!p data-block="0">\ue003)[a-z]|(?:<\/li><\/[uo]l>)*<\/li><li)/g,
        (block) =>
          style.spaceAfterCode ? `${block}<p data-block="0">${emptyLine}</p>` : block
      )
      .replace(
        /<span data-type="a"[^>]*><span [^>]*>\[<\/span><span class="vditor-ir__link">([^<]*)<\/span><span [^>]*>\]<\/span><span [^>]*>\(<\/span><span [^>]*>([^<]*)<\/span><span [^>]*>\)<\/span><\/span>/g,
        writeAutolink
      )
      .replace(/<a href="([^"]*)">([^<]*)<\/a>/g, (link, url, text) =>
        writeAutolink(link, text, url)
      )
  )
}

function writeAutolink(link: string, text: string, url: string): string {
  const isSame = url === text || url === `mailto:${text}`
  return isSame && style.autolinks.has(readText(text)) ? `&lt;${text}&gt;` : link
}

/** Finishes the work of keepStyle() and protectCode() in the markdown. */
function writeStyle(markdown: string): string {
  return (
    markdown
      .replace(
        /((?:^[ >]*\n)*)^([ >]*)\ue003 *\n((?:[ >]*\n)*)/gm,
        (_lines, before: string, margin: string, after: string) =>
          (before || after).match(/^.*\n/)?.[0] || `${margin.trimEnd()}\n`
      )
      .replace(/\ue005/g, style.checked)
      .replace(/\ue006/g, '[ ]')
      .replace(
        /^([^`\n]*)(`{3,})\u200b?\ue007\n((?:.*\n)*?)[^`\n]*\2$/gm,
        (_block, before: string, _fence, code: string) =>
          code
            .replace(/\n$/, '')
            .split('\n')
            .map((line, index) => {
              const margin = index ? line.slice(0, before.length) : before
              const text = line.slice(before.length)
              return text ? `${margin}    ${text}` : margin.trimEnd()
            })
            .join('\n')
      )
      .replace(/[\ue003\ue004\ue007]/g, '')
  )
}

const mayNestQuotes = (html: string) => /<blockquote[^]*<blockquote/.test(html)

/** Lute writes `>>` for a quote in a quote, and ends it with empty lines. */
function cleanNestedQuotes(markdown: string): string {
  const depthOf = (text: string) => text.split('>').length - 1
  const space = (margin: string) =>
    style.nestedQuote === '>>' ? margin : margin.replace(/>(?=>)/g, '> ')
  let fence = ''
  let fenceDepth = 0
  const lines = markdown.split('\n').map((line) => {
    if (fence) {
      // What follows the marks of the quote is code
      const margin = line.match(new RegExp(`^(?:[^>]*>){${fenceDepth}}`))?.[0] || ''
      const code = line.slice(margin.length)
      if (code.trim().startsWith(fence) && !code.trim().replace(/[`~]/g, '')) fence = ''
      const isStuck = margin && code.startsWith('>')
      return { text: space(margin) + (isStuck ? ' ' : '') + code, depth: 0, isEmpty: false }
    }
    const margin = line.match(/^(?:[ >]|[-*+] |\d+[.)] )*/)[0]
    const text = line.slice(margin.length)
    fence = text.match(/^(```+|~~~+)/)?.[1] || ''
    fenceDepth = depthOf(margin)
    return { text: space(margin) + text, depth: fenceDepth, isEmpty: !text && fenceDepth > 0 }
  })
  for (let i = lines.length - 1; i > 0; i--) {
    const { depth, isEmpty } = lines[i]
    // `depth` is 0 in code: an empty line that follows it can only end the quote
    const endsQuote = depth > (lines[i + 1]?.depth || 0) && !startsCode(lines[i + 1]?.text)
    if (isEmpty && endsQuote && lines[i - 1].text.includes('>')) lines.splice(i, 1)
  }
  return lines.map((line) => line.text).join('\n')
}

const startsCode = (text = '') => /^(?:[ >]|[-*+] |\d+[.)] )*(```|~~~)/.test(text)

/** Cuts inline code in two at the caret: a tag in it would be shown as text. */
function splitCode(code: Element, range: Range) {
  const element = code.closest('.vditor-ir__node') || code
  const next = element.cloneNode(true) as Element
  const nextCode = element === code ? next : next.querySelector(inlineCode)
  const before = document.createRange()
  before.selectNodeContents(code)
  before.setEnd(range.startContainer, range.startOffset)
  const { textContent } = code
  const { length } = before.toString()
  code.textContent = textContent.slice(0, length)
  nextCode.textContent = textContent.slice(length)
  element.after(next)
  range.setStartAfter(element)
  range.collapse(true)
  if (!code.textContent.replace(/\u200b/g, '')) element.remove()
  if (!nextCode.textContent.replace(/\u200b/g, '')) next.remove()
}

/**
 * Shift+Enter: Vditor adds a line feed, which markdown does not render as a line break. Also Enter in
 * the cells, where Vditor cuts the table in two, or loses the end of the code.
 * See https://github.com/Vanessa219/vditor/issues/1969
 */
function insertHardBreak(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const selection = window.getSelection()
  if (!selection?.rangeCount) return
  const range = selection.getRangeAt(0)
  const container = range.commonAncestorContainer
  const element = container instanceof Element ? container : container.parentElement
  const cell = element?.closest('td, th')
  const code = element?.closest(inlineCode)
  if (!element || (!code && element.closest('code')) || (code && !cell)) return
  // The elements with `data-newline` are those that Vditor ends before the line break
  if (!event.shiftKey && !(cell && (code || element.closest('[data-newline]')))) return
  const heading = element.closest('h1, h2, h3, h4, h5, h6')
  // In ir mode, Vditor already ends the heading
  if (heading ? element.closest('.vditor-ir') : !element.closest('p, li, td, th')) return

  event.preventDefault()
  event.stopPropagation()
  range.deleteContents()
  if (heading) {
    // A heading is always on one line: what follows goes to a new paragraph
    range.setEndAfter(heading.lastChild || heading)
    const paragraph = document.createElement('p')
    paragraph.dataset.block = '0'
    paragraph.append(...Array.from(range.extractContents().childNodes))
    if (!paragraph.textContent.trim()) paragraph.innerHTML = '<br>'
    heading.after(paragraph)
    range.setStart(paragraph, 0)
  } else {
    const br = document.createElement('br')
    if (!cell) br.dataset.hardBreak = ''
    if (code) splitCode(code, range)
    range.insertNode(br)
    range.setStartAfter(br)
    if (cell) {
      const rest = document.createRange()
      rest.selectNodeContents(cell)
      rest.setStartAfter(br)
      // The browser only shows the caret on an empty last line if a <br> ends it
      if (!rest.toString().trim() && !rest.cloneContents().querySelector('br, img')) {
        cell.append(document.createElement('br'))
      }
    }
  }
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  // Lets Vditor refresh the block, record the undo step and save
  const init = { bubbles: true, inputType: 'insertLineBreak' }
  element.closest('.vditor-reset').dispatchEvent(new InputEvent('input', init))
}

/** Reads how `markdown` is written, to write it back in the same way. To call before converting it. */
export function readStyle(markdown: string) {
  hardBreak = findHardBreak(markdown)
  findSpacing(markdown)
  findStyle(markdown)
}

export const converterOf = (mode: string) => mode === 'ir' ? 'Md2VditorIRDOM' : 'Md2VditorDOM'
const saverOf = (mode: string) => mode === 'ir' ? 'VditorIRDOM2Md' : 'VditorDOM2Md'

/**
 * The blocks that the editor shows for `markdown`, without what is drawn in them. `html`: what Lute
 * gives for it, when it was already converted.
 */
export function toNodes(markdown: string, html?: string): Node[] {
  const { currentMode, lute } = vditor.vditor
  const template = document.createElement('template')
  convertedApart = html
  template.innerHTML = lute[converterOf(currentMode)](markdown)
  return [...template.content.childNodes]
}

/** What Lute gives for the text that is being converted, when it is known */
let convertedApart: string | undefined
/** What Lute gives, before anything is fixed */
export let convertOnly: (name: string, markdown: string) => string

/**
 * Has Vditor draw what is in these blocks: colors of the code, formulas, diagrams... It does it in
 * the editor, and has the browser place the whole text again for each block of code. Here, they
 * are not in the page yet.
 */
export function renderNodes(nodes: Node[]): Node[] {
  const editor = vditor.vditor as any
  const { currentMode, lute, outline } = editor
  const view = editor[currentMode]
  const { element } = view
  const name = converterOf(currentMode)
  const convert = lute[name]
  const aside = document.createElement('div')
  // What Vditor does with the result of the converter
  Object.defineProperty(aside, 'innerHTML', { set: () => aside.append(...nodes) })
  view.element = aside
  lute[name] = () => ''
  outline.render = () => {}
  try {
    vditor.setValue('-')
  } finally {
    view.element = element
    lute[name] = convert
    delete outline.render
  }
  return [...aside.childNodes]
}

/** Loads `markdown` in place of the current document. */
export function setMarkdown(markdown: string, clearUndo = false) {
  const { currentMode, [currentMode]: { element } } = vditor.vditor
  readStyle(markdown)
  if (currentMode === 'sv' || !markdown) {
    vditor.setValue(markdown, clearUndo)
    return
  }
  element.replaceChildren(...renderNodes(toNodes(markdown)))
  endLoading(clearUndo)
}

/** To call once the whole text is in the editor. */
export function endLoading(clearUndo: boolean) {
  const editor = vditor.vditor as any
  editor.outline.render(editor)
  // Nothing to undo in the older version of a diff
  if (clearUndo && editor[editor.currentMode].element.getAttribute('contenteditable') !== 'false') vditor.clearStack()
}

/** What the editor contains, when it is already known */
let given: string | undefined
/** Until it is called again without a text, Vditor gets `markdown` when it asks for the whole text. */
export function giveMarkdown(markdown?: string) {
  given = markdown
}

/**
 * To call when the editor contains `markdown`, before anything changes there: Lute does not keep its
 * empty lines, see empty-lines.ts. `html` is the content of the editor.
 */
export let setOrigin: (markdown: string, html: string) => void

/**
 * Does a part of what the first change would have to wait for, and returns whether there is more to
 * do. `table` is the one where the caret is.
 */
export let prepareChange: (table?: Element) => boolean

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
  /** The last conversion of the whole text. It also depends on what is known of the source. */
  let last: { name: string; html: string; markdown: string; text?: string } | undefined
  const convertPart: Record<string, (html: string) => string> = {}
  /** The last blocks that were converted, and what is known of the source, as it was then */
  let converted: (Converted & { name: string; source: string }) | undefined
  /** The first conversion, when it is done beforehand */
  let preparing: (Conversion & { name: string; source: string; quotes: boolean }) | undefined
  /** The text that the changes are made in */
  let origin: { name: string; markdown: string; html: string; fix?: (markdown: string) => string } | undefined
  setOrigin = (markdown, html) => {
    last = undefined
    const { currentMode } = vditor.vditor
    origin = currentMode === 'sv' ? undefined : { name: saverOf(currentMode), markdown, html }
  }
  /** While a part of the text is converted: mayNestQuotes() of all of it */
  let hasQuotes: boolean | undefined
  // For the preview: by default a simple line break is rendered as a hard one
  lute.SetSoftBreak2HardBreak(false)
  for (const mode of [vditor.vditor.ir, vditor.vditor.wysiwyg]) {
    mode.element.parentElement.addEventListener('keydown', insertHardBreak, true)
    keepDefinitionsInPlace(mode.element)
  }

  const fixInput = (html: string) =>
    writeHardBreaks(
      restoreSoftBreaks(
        escapePipesInTableCode(separateDefinitions(escapeSources(removeInlineHtml(html))))
      )
    )

  const fixOutput = (html: string, source: () => string) =>
    renderInlineHtml(
      markSoftBreaks(
        markHardBreaks(
          restoreDefinitions(removeTitleOfImageReferences(closePreviews(html)), source)
        )
      )
    )

  const converters: Record<string, (text: string) => string> = {}
  convertOnly = (name, markdown) => converters[name](markdown)
  for (const name of ['Md2VditorIRDOM', 'Md2VditorDOM']) converters[name] = lute[name].bind(lute)
  wrap(['Md2VditorIRDOM', 'Md2VditorDOM'], (markdown, convert) => {
    const html = convertedApart
    // Only once, even if something fails: never in place of what is typed later
    convertedApart = undefined
    if (html !== undefined) convert = () => html
    last = undefined
    // The first hard break may be pasted, or typed in sv mode
    hardBreak = hardBreak || findHardBreak(markdown)
    addAutolinks(withoutCodeBlocks(markdown))
    return fixOutput(convertFootnotes(markdown, convert), () =>
      withoutCodeBlocks(markdown.replace(/\r\n/g, '\n'))
    )
  })
  const prepareRows: Record<string, (html: string) => Generator<void>> = {}
  // Refresh of the current block on every key press
  const wrapRefresh = (name: string, toMarkdown: string) => {
    wrap([name], (html, convert) => {
      last = undefined
      // Links typed as `<url>`
      if (html.includes('&lt;')) addAutolinks(readText(html))
      return fixOutput(withDefinitions(html, (html) =>
        unprotectCode(
          convertFootnotes(protectCode(keepBreaksInCells(fixInput(html)), name.includes('IR')), convert)
        )
      ), () => {
        // Existing definitions, with the caret, then those just typed as a paragraph
        const existing = [...html.matchAll(definitionBlocks)].map((block) => readText(block[2]))
        const others = convertPart[toMarkdown](html.replace(definitionBlocks, ''))
        return [...existing, withoutCodeBlocks(others)].join('\n')
      })
    })
    const { refresh, prepare } = refreshRows(lute[name], (html) => definitionsOutside(html).join(''))
    lute[name] = refresh
    prepareRows[name] = prepare
  }
  wrapRefresh('SpinVditorIRDOM', 'VditorIRDOM2Md')
  wrapRefresh('SpinVditorDOM', 'VditorDOM2Md')
  wrap(['VditorIRDOM2HTML', 'VditorDOM2HTML'], (html, convert) =>
    convertFootnotes(fixInput(html), convert)
  )
  wrap(['Md2HTML'], convertFootnotes)
  /** The blocks of a mode, and all that their markdown depends on */
  const readEditor = (name: string) => {
    const { element } = name === 'VditorIRDOM2Md' ? vditor.vditor.ir : vditor.vditor.wysiwyg
    const all = { htmls: readHtml(element), contents: readContents(element) }
    const html = all.htmls.join('')
    // Without the buttons for the tables, which come and go
    const hasContent = (_: string, i: number) => all.contents[i] !== ''
    const blocks = { htmls: all.htmls.filter(hasContent), contents: all.contents.filter(hasContent) }
    const quotes = mayNestQuotes(html)
    const source = JSON.stringify([quotes, hardBreak, looseDefinitions, looseFootnotes, style, [...style.autolinks]])
    return { name, blocks, html, quotes, source }
  }
  /** Converts only a part of the text, with `convert`. Gives nothing if Lute fails. */
  const convertSome = <T>(quotes: boolean, convert: () => T): T | undefined => {
    hasQuotes = quotes
    try {
      return convert()
    } catch {
      // It does on some blocks: all the text is then converted, as without this
    } finally {
      hasQuotes = undefined
    }
  }
  /** Compares the text with `written`, what Lute gives for it. Uses the blocks that are already converted. */
  const readOrigin = (from?: Converted, written?: string) => {
    const { name, html, markdown } = origin
    const convert = convertPart[name]
    if (from && written === undefined) {
      const template = document.createElement('template')
      template.innerHTML = html
      const blocks = { htmls: readHtml(template.content), contents: readContents(template.content) }
      written = convertSome(mayNestQuotes(html), () => convertChanged(from, blocks, convert))
    }
    written ??= convertSome(undefined, () => convert(html))
    origin.fix = (written !== undefined && keepEmptyLines(markdown, written)) || ((text) => text)
  }
  const wrapSave = (name: string, isIr: boolean) => {
    wrap([name], (html, convert) => {
      // Line breaks that end a block, when nothing is typed yet after Shift+Enter
      const content = html.replace(
        /(?:<br data-hard-break="">\s*)+(?:<br>\s*)?(?=<\/(?:p|li)>|<[uo]l[\s>])/g,
        ''
      )
      let markdown = convert(keepStyle(protectCode(fixInput(content), isIr)))
      if (hasQuotes ?? mayNestQuotes(html)) markdown = cleanNestedQuotes(markdown)
      return writeStyle(cleanFootnotes(markdown, isIr ? '' : '   '))
    })
    convertPart[name] = lute[name]
    // Vditor, the line numbers, the diff... ask for the same text one after the other
    wrap([name], (html, convert) => {
      if (given !== undefined) return given
      if (last?.name === name) {
        if (last.html === html) return last.markdown
        // Opening a block or folding a section is not a change of the text
        last.text ??= withoutState(last.html)
        if (last.text === withoutState(html)) {
          last.html = html
          return last.markdown
        }
      }
      const editor = readEditor(name)
      const { blocks, source, quotes } = editor
      const isWhole = editor.html === html
      const isKnown = (from?: { name: string; source: string }) => isWhole && from?.name === name && from.source === source
      if (isKnown(preparing)) while (preparing) prepareSave()
      const isOrigin = origin?.name === name && origin.html === html
      // At the first change, all is only converted once, before or after it
      if (isWhole && origin?.name === name && !origin.fix && isKnown(converted)) readOrigin(converted)
      let markdown = isKnown(converted) ? convertSome(quotes, () => convertChanged(converted, blocks, convert)) : undefined
      if (markdown === undefined) {
        const start = performance.now()
        markdown = convert(html)
        setConversionTime(performance.now() - start)
      }
      if (isWhole) {
        converted = { ...blocks, markdown, name, source }
        preparing = undefined
      }
      if (origin?.name === name && (isWhole || isOrigin)) {
        if (!origin.fix) readOrigin(isKnown(converted) ? converted : undefined, isOrigin ? markdown : undefined)
        markdown = origin.fix(markdown)
      }
      last = { name, html, markdown }
      return markdown
    })
  }
  wrapSave('VditorIRDOM2Md', true)
  wrapSave('VditorDOM2Md', false)

  /** `converted` was just done beforehand */
  let isPrepared = false
  const prepareSave = () => {
    const { name, source, quotes } = preparing
    const result = convertSome(quotes, () => ({ all: convertNext(preparing, convertPart[name]) }))
    if (result && !result.all) return
    if (result) converted = { ...result.all, name, source }
    preparing = undefined
    isPrepared = !!result
  }
  let prepared: { table: Element; steps: Generator<void> } | undefined
  let checked: Element | undefined
  prepareChange = (table) => {
    const { currentMode, [currentMode]: { element } } = vditor.vditor
    if (currentMode === 'sv') return false
    const isIr = currentMode === 'ir'
    if (table && prepared?.table !== table) {
      prepared = { table, steps: prepareRows[isIr ? 'SpinVditorIRDOM' : 'SpinVditorDOM'](table.outerHTML) }
    }
    const kept = last
    const isTableReady = !prepared || convertSome(undefined, () => prepared.steps.next())?.done !== false
    last = kept
    if (!isTableReady) return true
    if (preparing) {
      prepareSave()
      return !!preparing || isPrepared
    }
    if (isPrepared) {
      isPrepared = false
      if (origin?.name === converted.name && !origin.fix) readOrigin(converted)
    } else {
      const name = saverOf(currentMode)
      if (checked === element) return false
      // Once: what is typed later is converted as it is typed
      checked = element
      const { blocks, source, quotes } = readEditor(name)
      // Vditor may only have asked for the beginning of a long text, before the rest was there
      if (converted?.name === name && converted.htmls.length > blocks.htmls.length / 2) return false
      const parts = cutBlocks(blocks)
      if (parts) preparing = { ...parts, name, source, quotes }
    }
    return !!preparing
  }
}
