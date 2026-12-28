/** What a line of markdown is made of, as far as a diff needs it. */

// In some languages nothing separates the words: each character is on its own
const alone = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]'
const wordPattern = new RegExp(`${alone}|(?:(?!${alone})[\\p{L}\\p{M}\\p{N}_])+|[^\\s\\u200b]`, 'gu')

/** The words of `text`, and each other character but the spaces, with their places. */
export const splitWords = (text: string): { text: string; start: number }[] =>
  Array.from(text.matchAll(wordPattern), ({ 0: word, index }) => ({ text: word, start: index! }))

const quotePrefix = /^\s*(?:>\s?)*\s*/
const itemStart = /^(?:[-*+]|\d+[.)])\s/
/** What starts another block, or ends one */
const blockStart = /^(?:#{1,6}\s|\||`{3}|~{3}|<|\$\$|\[[^\]]+\]:|(?:=+|-+|[*_]{3,})\s*$)/

/** Also an empty line of a quote. */
export const isBlank = (line = '') => !line.replace(quotePrefix, '').trim()
export const isItem = (line = '') => itemStart.test(line.replace(quotePrefix, ''))
/** Whether `line` may be the rest of the paragraph of the line above. */
export function isPlain(line = '') {
  const text = line.replace(quotePrefix, '')
  return !!text.trim() && !itemStart.test(text) && !blockStart.test(text)
}
/** Whether the lines before and after `at` are in the same paragraph, or in the same item. */
export const isInParagraph = (lines: string[], at: number) =>
  at > 0 && at < lines.length && isPlain(lines[at]) && (isPlain(lines[at - 1]) || isItem(lines[at - 1]))
