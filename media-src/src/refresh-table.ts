/**
 * On every key press in a table, Vditor converts the whole table again, which blocks the typing
 * in a long one. Only converts the rows that are not as the last conversion wrote them.
 * See https://github.com/Vanessa219/vditor/issues/1963
 */
import { removeInlineHtml } from './inline-html'

interface Table {
  element: HTMLTableElement
  head: string
  rows: string[]
}

/** Reads `html` if it is a table and nothing else, with a head and a body. */
function readTable(html: string, clean?: (content: DocumentFragment) => void): Table | undefined {
  if (!html.startsWith('<table')) return
  const template = document.createElement('template')
  template.innerHTML = html
  const { content } = template
  const element = content.firstChild as HTMLTableElement
  const [head, body, ...others] = element.children
  if (content.childNodes.length > 1 || others.length) return
  if (head?.tagName !== 'THEAD' || body?.tagName !== 'TBODY') return
  clean?.(content)
  return { element, head: head.outerHTML, rows: [...body.children].map((row) => row.outerHTML) }
}

/**
 * The table without what is only added to show it: the source of a preview is next to it, and
 * Vditor removes the styles from the whole table before it converts it.
 */
const readContent = (html: string) =>
  readTable(removeInlineHtml(html), (content) => {
    content
      .querySelectorAll('.vditor-ir__preview, .vditor-wysiwyg__preview')
      .forEach((preview) => preview.replaceWith())
    content.querySelectorAll('[style]').forEach((element) => element.removeAttribute('style'))
  })

/** Footnotes are numbered from one row to the next: these rows are all converted, or all kept. */
const hasFootnote = (row: string) => /\[\^|data-type="footnotes-ref"/.test(row)
const footnoteRows = (rows: Iterable<string>) => [...rows].filter(hasFootnote).join('')

/** How many rows are converted at once beforehand */
const preparedRows = 6

/**
 * Gives `convert`, faster for tables. The result also depends on `getContext`: when it changes,
 * all is converted. `prepare` converts the rows a few at a time, for the first change not to wait
 * for all of them.
 */
export function refreshRows(convert: (html: string) => string, getContext: (html: string) => string) {
  /** What the last conversion wrote: each row, by its content */
  let known: { context: string; head: string; footnotes: string; rows: Map<string, string> } | undefined

  const write = ({ element, head }: Table, rows: string[]) => {
    const table = element.cloneNode() as HTMLTableElement
    table.innerHTML = `${head}<tbody>${rows.join('')}</tbody>`
    return table.outerHTML
  }

  const convertRows = (html: string, table: Table, context: string): string | undefined => {
    if (known?.context !== context || known.head !== table.head) return
    const hasSameFootnotes = footnoteRows(table.rows) === known.footnotes
    const kept = table.rows.map((row) =>
      hasSameFootnotes || !hasFootnote(row) ? known.rows.get(row) : undefined
    )
    const count = kept.filter((row) => row === undefined).length
    if (!count || count === kept.length) return
    const source = readTable(html)
    const result = convert(write(source, source.rows.filter((_, i) => kept[i] === undefined)))
    const written = readTable(result)
    const contents = readContent(result)
    // What is typed may end the table, or add a row
    if (written?.rows.length !== count || contents.head !== table.head) return
    const rows = new Map<string, string>()
    const newRows: string[] = []
    let next = 0
    const all = kept.map((row, i) => {
      if (row !== undefined) {
        rows.set(table.rows[i], row)
        newRows.push(table.rows[i])
        return row
      }
      rows.set(contents.rows[next], written.rows[next])
      newRows.push(contents.rows[next])
      return written.rows[next++]
    })
    known = { ...known, rows, footnotes: footnoteRows(newRows) }
    return write(written, all)
  }

  function* prepare(html: string): Generator<void> {
    const table = readContent(html)
    if (!table) return
    const context = getContext(html)
    const isNew = known?.context !== context || known.head !== table.head
    const rows = new Map(isNew ? [] : known.rows)
    // The footnotes are numbered with those of the other rows
    const left = table.rows.map((_, i) => i).filter((i) => !rows.has(table.rows[i]) && !hasFootnote(table.rows[i]))
    const source = readTable(html)
    while (left.length) {
      const part = left.splice(0, preparedRows)
      const result = convert(write(source, part.map((i) => source.rows[i])))
      const written = readTable(result)
      if (written?.rows.length !== part.length || readContent(result).head !== table.head) return
      part.forEach((i, at) => rows.set(table.rows[i], written.rows[at]))
      const prepared = { context, head: table.head, footnotes: '', rows }
      known = prepared
      yield
      // Something was typed in the meantime
      if (known !== prepared) return
    }
  }

  const refresh = (html: string): string => {
    const table = readContent(html)
    if (!table) return convert(html)
    const context = getContext(html)
    const partial = convertRows(html, table, context)
    if (partial !== undefined) return partial
    const result = convert(html)
    const written = readTable(result)
    const contents = readContent(result)
    known = written && contents && {
      context,
      head: contents.head,
      footnotes: footnoteRows(contents.rows),
      rows: new Map(contents.rows.map((row, i) => [row, written.rows[i]])),
    }
    return result
  }
  return { refresh, prepare }
}
