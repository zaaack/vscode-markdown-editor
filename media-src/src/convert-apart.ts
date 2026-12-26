/**
 * Converts the parts of a long text in a worker: it takes about as long as in the page, but the
 * text can be scrolled in the meantime, and both sides of a diff are converted at the same time.
 */

import { version } from 'vditor/package.json'

/** How long to wait for a part, in ms: what is left is then converted in the page */
const longestWait = 2000

interface Work {
  id: number
  /** The method of Lute */
  name: string
  parts: string[]
  options: any
}

/** The code of the worker, after the one of Lute: it can use nothing from this file. */
function runWorker() {
  const scope = self as any
  let work: Work | undefined
  let lute: any
  /** The same as setLute() in Vditor, then fixMarkdown() */
  const setOptions = ({ emojis, emojiSite, inlineDigit, markdown }: any) => {
    lute = scope.Lute.New()
    lute.PutEmojis(emojis)
    lute.SetEmojiSite(emojiSite)
    lute.SetHeadingAnchor(false)
    lute.SetInlineMathAllowDigitAfterOpenMarker(inlineDigit)
    lute.SetAutoSpace(markdown.autoSpace)
    lute.SetCallout(markdown.callout)
    lute.SetInlineMath(markdown.inlineMath)
    lute.SetToC(markdown.toc)
    lute.SetFootnotes(markdown.footnotes)
    lute.SetFixTermTypo(markdown.fixTermTypo)
    lute.SetVditorCodeBlockPreview(markdown.codeBlockPreview)
    lute.SetVditorMathBlockPreview(markdown.mathBlockPreview)
    lute.SetSanitize(markdown.sanitize)
    lute.SetChineseParagraphBeginningSpace(markdown.paragraphBeginningSpace)
    lute.SetRenderListStyle(markdown.listStyle)
    lute.SetLinkBase(markdown.linkBase)
    lute.SetLinkPrefix(markdown.linkPrefix)
    lute.SetMark(markdown.mark)
    lute.SetGFMAutoLink(markdown.gfmAutoLink)
    lute.SetSup(markdown.sup)
    lute.SetSub(markdown.sub)
    lute.SetSoftBreak2HardBreak(false)
  }
  // Lets the next message in between two parts: the text may be loaded again, in another mode
  const turn = new MessageChannel()
  turn.port1.onmessage = () => {
    const text = work?.parts.shift()
    if (text === undefined) return
    const start = performance.now()
    const html = lute[work.name](text)
    scope.postMessage({ id: work.id, text, html, time: performance.now() - start })
    turn.port2.postMessage(0)
  }
  scope.onmessage = ({ data }: MessageEvent<Work>) => {
    const isIdle = !work?.parts.length
    work = data
    setOptions(data.options)
    if (isIdle) turn.port2.postMessage(0)
  }
}

let worker: Promise<Worker | undefined> | undefined

/** To call as soon as a long text is to be loaded: it takes a while to start. */
export function startWorker() {
  worker ||= fetch(`https://unpkg.com/vditor@${version}/dist/js/lute/lute.min.js`)
    .then((answer) => {
      if (!answer.ok) throw new Error(answer.statusText)
      return answer.text()
    })
    .then((lute) => {
      const url = URL.createObjectURL(new Blob([lute, `\n;(${runWorker})()`], { type: 'text/javascript' }))
      return new Worker(url)
    })
    .catch(() => undefined)
}

/** To call once the text is loaded: it holds a second converter in memory. */
export function stopWorker() {
  worker?.then((started) => started?.terminate())
  worker = undefined
}

/** What converts the parts of a text */
export interface Conversion {
  /** What Lute gives for `text`, or nothing if one must wait for it */
  take: (text: string) => string | undefined
  /** Calls `run` once there is something new */
  wait: (run: () => void) => void
}

let lastId = 0

/**
 * Has the worker convert `parts` with the method `name` of Lute. `convert` does it in the page, if
 * there is no worker or if it does not answer. `addTime` gets the time that each part took.
 */
export function convertApart(parts: string[], name: string, convert: (text: string) => string, addTime: (time: number) => void): Conversion {
  const id = ++lastId
  const ready = new Map<string, string>()
  let hasFailed = false
  let onNew: (() => void) | undefined
  const tell = () => {
    const run = onNew
    onNew = undefined
    run?.()
  }
  const fail = () => {
    hasFailed = true
    tell()
  }
  startWorker()
  worker.then((started) => {
    if (id !== lastId) return
    if (!started) return fail()
    started.onerror = fail
    started.onmessage = ({ data }) => {
      if (data.id !== id) return
      ready.set(data.text, data.html)
      addTime(data.time)
      tell()
    }
    const { hint, preview } = (window.vditor.vditor as any).options
    const options = { emojis: hint.emoji, emojiSite: hint.emojiPath, inlineDigit: preview.math.inlineDigit, markdown: preview.markdown }
    // Without what cannot be sent to a worker, such as a function
    started.postMessage({ id, name, parts, options: JSON.parse(JSON.stringify(options)) })
  })
  let waited: { text: string; since: number } | undefined
  return {
    take(text) {
      if (ready.has(text)) return ready.get(text)
      if (waited?.text !== text) waited = { text, since: performance.now() }
      hasFailed ||= performance.now() - waited.since > longestWait
      if (hasFailed) return convert(text)
    },
    wait(run) {
      onNew = run
      setTimeout(() => onNew === run && tell(), 500)
    },
  }
}
