/**
 * Keeps the links and images whose target has a space valid. In its editing modes, Lute reads
 * `[a](<my file.md>)`, but writes `[a](my file.md)`, which is not a link any more.
 * See https://github.com/zaaack/vscode-markdown-editor/issues/146
 */

/** Characters of the private use area, that Lute leaves as they are. The first ones are around a target. */
const [start, end, space, open, close] = ['\ue0f0', '\ue0f1', '\ue0f2', '\ue0f3', '\ue0f4']

/** The targets that the text writes between `<` and `>`, and that need it */
const bracketed = new Set<string>()

/** To call with each text that is loaded, before it is converted. */
export function readTargets(markdown: string) {
  for (const [, target] of markdown.matchAll(/\](?:\(|:)[ \t]*<([^<>\n]*)>/g)) {
    if (/[\s()]/.test(target)) bracketed.add(target)
  }
}

/** The target in the source of a link, then in the attribute of a link or an image. `<wbr>` is the caret. */
const inSource = /(<span class="[^"]*vditor-ir__marker--link[^"]*">)((?:[^<]|<wbr>)*)/g
const inAttribute = /(<a [^>]*?\bhref="|<img [^>]*?\bsrc=")([^"]*)/g
/** The definitions of the references, one on each line */
const definitions = /<div [^>]*data-type="link-ref-defs-block"[^>]*>[^]*?<\/div>/g
const inDefinition = /((?:^|>)\[[^\]\n]+\]:[ \t]+)((?:[^<\n]|<wbr>)+)/gm

function protectTarget(_: string, before: string, content: string): string {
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
  const isBracketed = bracketed.has(target.replace('<wbr>', '').replace(/&amp;/g, '&'))
  if (!isBracketed && !/\s/.test(target)) return before + blank + target + after
  let kept = target.replace(/\s/g, space)
  if (isBracketed) kept = kept.replace(/\(/g, open).replace(/\)/g, close)
  return before + blank + start + kept + end + after
}

/** Only what the text writes between `<` and `>`: after a space, there may be a title. */
function protectDefinition(found: string, before: string, content: string): string {
  const target = [...bracketed].map((target) => target.replace(/&/g, '&amp;'))
    .find((target) => content.startsWith(target) && /^(\s|<wbr>|$)/.test(content.slice(target.length)))
  if (!target) return found
  return before + start + target.replace(/\s/g, space) + end + content.slice(target.length)
}

const protect = (html: string) => html
  .replace(inSource, protectTarget)
  .replace(inAttribute, protectTarget)
  .replace(definitions, (block) => block.replace(inDefinition, protectDefinition))

/** Outside its editing modes, Lute encodes the targets: also the characters above. */
const decodeMarks = (text: string) => text.replace(/%EE%83%B[0-4]/g, decodeURIComponent)

const restore = (text: string) => text
  .replace(/[\ue0f0\ue0f1]/g, '').replace(/\ue0f2/g, ' ').replace(/\ue0f3/g, '(').replace(/\ue0f4/g, ')')

const write = (markdown: string) => markdown.replace(/\ue0f0([^\ue0f1]*)\ue0f1/g, (_, content) => {
  const target = restore(content).trimEnd()
  if (bracketed.has(target)) return `<${target}>`
  return target.replace(/%(?![\da-f]{2})/gi, '%25').replace(/\s/g, '%20')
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
  wrap(['SpinVditorIRDOM', 'SpinVditorDOM', 'VditorIRDOM2HTML', 'VditorDOM2HTML'], (html, convert) => restore(decodeMarks(convert(protect(html)))))
  wrap(['VditorIRDOM2Md', 'VditorDOM2Md'], (html, convert) => write(decodeMarks(convert(protect(html)))))
}
