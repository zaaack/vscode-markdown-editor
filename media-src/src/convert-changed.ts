/**
 * Turning a long file into markdown takes more than a second, at each pause while one types. Only
 * does it for the blocks that changed since the last time, with the ones around. The first time, all
 * of them can be converted beforehand, a little at a time.
 */

/** The blocks of the editor */
export interface Blocks {
  htmls: string[]
  /** What the markdown of each one depends on */
  contents: string[]
}

/** The same, with the markdown of all of them */
export interface Converted extends Blocks {
  markdown: string
}

/** A shorter text is converted at once */
const longHtml = 200000
/** What is converted each time takes about 30 ms */
const partLength = 50000

/** How these are written does not depend on what is before or after them. */
const isEdge = (content: string) =>
  /^\0<(?:p|h[1-6])[ >]/.test(content) && /[\p{L}\p{N}]/u.test(content.replace(/\0(?:<[^>]*>)?/g, ''))
/** These are all written together. */
const isShared = (html: string) => /data-type="(?:footnotes|link-ref-defs)|\[\^/.test(html)

const withoutEmptyLines = (markdown: string) => markdown.replace(/^\n+|\n+$/g, '')

/**
 * The markdown of `after`, or nothing if all of it must be converted: too much has changed, or the
 * blocks that changed cannot be found in the markdown of `before`.
 */
export function convertChanged(before: Converted, after: Blocks, convert: (html: string) => string): string | undefined {
  const [old, now] = [before.contents, after.contents]
  const shortest = Math.min(old.length, now.length)
  let start = 0
  while (start < shortest && old[start] === now[start]) start++
  let end = 0
  while (end < shortest - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++
  if (start === old.length && start === now.length) return before.markdown
  do {
    start--
  } while (start >= 0 && !isEdge(now[start]))
  do {
    end--
  } while (end >= 0 && !isEdge(now[now.length - 1 - end]))
  const cut = (htmls: string[]) => htmls.slice(Math.max(0, start), htmls.length - Math.max(0, end)).join('')
  const oldHtml = cut(before.htmls)
  const html = cut(after.htmls)
  const total = after.htmls.reduce((sum, { length }) => sum + length, 0)
  if (oldHtml.length + html.length > total / 2 || isShared(oldHtml + html)) return
  const oldText = withoutEmptyLines(convert(oldHtml))
  const text = withoutEmptyLines(convert(html))
  const { markdown } = before
  const at = markdown.indexOf(oldText)
  const next = at + oldText.length
  if (!oldText || !text || at < 0 || markdown.indexOf(oldText, at + 1) >= 0) return
  // Whole lines
  if ((at && markdown[at - 1] !== '\n') || (next < markdown.length && markdown[next] !== '\n')) return
  return markdown.slice(0, at) + text + markdown.slice(next)
}

/** What is left to convert of a long text, and what is done */
export interface Conversion {
  blocks: Blocks
  parts: string[]
  texts: string[]
}

/** Cuts a long text in parts that can be converted apart, or gives nothing. */
export function cutBlocks(blocks: Blocks): Conversion | undefined {
  const { htmls, contents } = blocks
  if (htmls.reduce((sum, { length }) => sum + length, 0) < longHtml || htmls.some(isShared)) return
  const parts = ['']
  htmls.forEach((html, i) => {
    const last = parts.length - 1
    if (i && parts[last].length + html.length > partLength && isEdge(contents[i]) && isEdge(contents[i - 1])) parts.push(html)
    else parts[last] += html
  })
  return { blocks, parts, texts: [] }
}

/** Converts the next part. Gives the result once there is none left. */
export function convertNext({ blocks, parts, texts }: Conversion, convert: (html: string) => string): Converted | undefined {
  if (parts.length) texts.push(withoutEmptyLines(convert(parts.shift())))
  if (!parts.length) return { ...blocks, markdown: texts.join('\n\n') + '\n' }
}
