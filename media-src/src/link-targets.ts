/**
 * Keeps the links and images whose target has a space valid. In its editing modes, Lute reads
 * `[a](<my file.md>)`, but writes `[a](my file.md)`, which is not a link any more.
 * See https://github.com/zaaack/vscode-markdown-editor/issues/146
 */

/**
 * Marks that Lute leaves as they are. The first two are around a target. They are random: a text that
 * has one of them could hide a script from the sanitizer of Lute, which runs before they are removed.
 */
const key = [...crypto.getRandomValues(new Uint32Array(4))].map((part) => part.toString(36)).join('')
const [start, end, space, open, close] = ['a', 'b', 'c', 'd', 'e'].map((name) => `vmd${key}${name}z`)

/** The targets that the text writes between `<` and `>`, and that need it */
const bracketed = new Set<string>()

/** Browsers ignore the tabs of an address: kept as it is, one could hide `javascript:` from the sanitizer. */
const encodeTabs = (target: string) => target.replace(/\t/g, '%09')

/** To call with each text that is loaded, before it is converted. */
export function readTargets(markdown: string) {
  for (const [, target] of markdown.matchAll(/\](?:\(|:)[ \t]*<([^<>\n]*)>/g)) {
    if (/[\s()]/.test(target)) bracketed.add(target).add(encodeTabs(target))
  }
}

/**
 * The target in the source of a link, then in the attribute of a link or an image. `<wbr>` is the caret.
 * After a `]`, it is the label of a reference: `[text][my label]`.
 */
const inSource = /(?<!\]<\/span>(?:<wbr>)?)(<span class="[^"]*vditor-ir__marker--link[^"]*">)((?:[^<]|<wbr>)*)/g
const inAttribute = /(<a [^>]*?\bhref="|<img [^>]*?\bsrc=")([^"]*)/g
/** The definitions of the references, one on each line */
const definitions = /<div [^>]*data-type="link-ref-defs-block"[^>]*>[^]*?<\/div>/g
const inDefinition = /((?:^|>)\[[^\]\n]+\]:[ \t]+)((?:[^<\n]|<wbr>)+)/gm

/** The spaces that end a target, without the tabs. The others, such as the non-breaking one, are characters of the name. */
const spaces = /[ \r\n\f]/g

/** `isMarked` is only for Markdown: in HTML, the sanitizer must see how the target begins. */
const protectTarget = (isMarked: boolean) => (_: string, before: string, content: string): string => {
  // A title may be typed after the target
  let [, blank, written, after = ''] = content.match(/^(\s*)([^]*?)(\s+(?:["']|&quot;)[^]*)?$/)!
  // Copied from a text that shows it as code
  let target = written.replace(/^`([^`]+)`(?=\s*(?:<wbr>)?$)/, '$1')
  // A space that was just typed is the beginning of the next word
  if (/(?:\s|&nbsp;)<wbr>$/.test(target)) target = target.replace(/&nbsp;(?=<wbr>$)/, ' ')
  else {
    const { length } = target.trimEnd()
    after = target.slice(length) + after
    target = target.slice(0, length)
  }
  const isBracketed = bracketed.has(target.replace('<wbr>', '').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&'))
  if (!isBracketed && !/[ \t\r\n\f]/.test(target)) return before + blank + target + after
  let kept = encodeTabs(target).replace(spaces, space)
  if (isBracketed) kept = kept.replace(/\(/g, open).replace(/\)/g, close)
  return before + blank + (isMarked ? start + kept + end : kept) + after
}

/** Only what the text writes between `<` and `>`: after a space, there may be a title. */
const protectDefinition = (isMarked: boolean) => (found: string, before: string, content: string): string => {
  const target = [...bracketed].map((target) => target.replace(/&/g, '&amp;'))
    .find((target) => content.startsWith(target) && /^(\s|<wbr>|$)/.test(content.slice(target.length)))
  if (!target) return found
  const kept = encodeTabs(target).replace(spaces, space)
  return before + (isMarked ? start + kept + end : kept) + content.slice(target.length)
}

const protect = (html: string, isMarked: boolean) => html
  .replace(inSource, protectTarget(isMarked))
  .replace(inAttribute, protectTarget(isMarked))
  .replace(definitions, (block) => block.replace(inDefinition, protectDefinition(isMarked)))

const restore = (text: string) => text.split(space).join(' ').split(open).join('(').split(close).join(')')

const write = (markdown: string) => markdown.replace(new RegExp(`${start}([^]*?)${end}`, 'g'), (_, content) => {
  const target = restore(content).trimEnd()
  if (bracketed.has(target)) return `<${target}>`
  return target.replace(/%(?![\da-f]{2})/gi, '%25').replace(/ /g, '%20')
})

/** To call each time Vditor is created: every instance has its own converter. */
export function fixLinkTargets(lute: any) {
  const wrap = (names: string[], fix: (text: string, convert: (text: string) => string) => string) =>
    names.forEach((name) => {
      const convert = lute[name].bind(lute)
      lute[name] = (text: string) => fix(text, convert)
    })
  wrap(['Md2VditorIRDOM', 'Md2VditorDOM'], (markdown, convert) => {
    readTargets(markdown)
    return convert(markdown)
  })
  wrap(['SpinVditorIRDOM', 'SpinVditorDOM', 'VditorIRDOM2HTML', 'VditorDOM2HTML'], (html, convert) => restore(convert(protect(html, false))))
  wrap(['VditorIRDOM2Md', 'VditorDOM2Md'], (html, convert) => write(convert(protect(html, true))))
}
