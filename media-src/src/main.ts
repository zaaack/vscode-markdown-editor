import './preload'
import { loadContentTheme } from './vditor-files'

import {
  fileToBase64,
  fixCut,
  fixLinkClick,
  fixPanelHover,
  handleToolbarClick,
  saveVditorOptions,
} from './utils'

import { merge } from 'lodash'
import Vditor from 'vditor'
import { format } from 'date-fns'
import 'vditor/dist/index.css'
import { t, lang } from './lang'
import { previewActions } from './vditor-texts'
import { toolbar } from './toolbar'
import { goToLine, initCurrentLine } from './current-line'
import { handleThemeMenus, initContentTheme } from './content-theme'
import { forgetOutline, initOutline } from './outline'
import { showTableWrap } from './table-wrap'
import { fixTableIr } from './fix-table-ir'
import { followMode, forgetMode, initDiffMode } from './diff-mode'
import { fixMarkdown } from './fix-markdown'
import {
  endLoad, forgetLoaded, getFileMarkdown, getShownMarkdown, isAsLoaded, keepLoadedBetweenModes, loadMarkdown,
} from './file-markdown'
import { watchBlocks } from './block-texts'
import { fixUndo } from './fix-undo'
import { handleUndoKeys, isFileUndone, setCanUndoFile } from './undo-keys'
import { prepareChanges, prepareFirstChange } from './prepare-change'
import { fixFormatSpaces } from './fix-format-spaces'
import { initAlerts } from './alerts'
import {
  afterBeginning, endBeginning, isLoading, loadRest, prepareLoading, showBeginning, stopLoading,
} from './load-text'
import { editInlineHtml } from './inline-html'
import { handleColorKeys } from './color-keys'
import { initSearch } from './search'
import { initLineNumbers } from './line-numbers'
import { runPreviewScripts, setPreviewData } from './preview-page'
import { initStickyHeadings } from './sticky-headings'
import { keepCommentKeys, selectedPlace, tellSelection } from './selected-place'
import { markSent, sendOnLeave } from './send-on-leave'
import { placeSourceCaret, setScrollTop, syncScroll, topLine } from './split-scroll'
import { followTextView, sendLine } from './text-view-sync'
import {
  initDiffMarks, openAsOther, refreshDiffMarks, setChangeBars, setDiff, showChange, setDiffSpaces, shareDiagrams, shareView,
} from './diff-marks'
import { initDiffView } from './diff-view'
import { showCaretInMarks } from './hidden-marks'
import { shareWheel } from './shared-wheel'
import { keepPlace } from './keep-place'
import { isDrawingAbove, queueDiagrams } from './diagrams'
import { catchUp, followOther, isDirect, leadsOther, scrollOther, isAligned } from './diff-spaces'
import './main.css'
import './preview-themes.css'

// Set to true only for local debugging of scroll-position persistence; verbose and
// not meant to ship enabled (this would spam the console for every scroll event).
const VMD_SCROLL_DEBUG = false
function scrollLog(...args: any[]) {
  if (!VMD_SCROLL_DEBUG) return
  console.log('[vmd-scroll]', ...args)
}

/** The element that scrolls in the current mode: the other ones are hidden, and stay at 0. */
function getScrollEl(): HTMLElement | null {
  const editor = window.vditor?.vditor
  return editor?.[editor.currentMode]?.element || null
}

// Reports the current scroll position to the extension host so it can be restored
// later. This matters because the extension host disposes and recreates the whole
// webview whenever a different file is opened (single shared panel / re-resolved
// custom editor), which would otherwise reset the reading position back to the top
// every time you switch files.
//
// Coordinates with restoreScrollPosition() below via a small shared record (rather
// than a simple boolean "restoring" flag): a scroll event whose resulting position
// exactly matches what the restore just programmatically applied is our own echo and
// is ignored; any OTHER position is genuine external input (user or otherwise) and
// must always be reported immediately, even while a restore is still in flight - and
// it also cancels that in-flight restore so the two stop fighting each other.
const vmdRestoreState: { activeCancel: (() => void) | null; lastApplied: number | null } = {
  activeCancel: null,
  lastApplied: null,
}

/** The heights are not the same in a diff, nor in its older version: the line tells where it opens. */
function tellTopLine() {
  if (document.body.classList.contains('vmd-read-only') || isLoading() || !getScrollEl()) return
  vscode.postMessage({ command: 'top-line', line: Math.max(0, topLine(vditor.vditor.currentMode, getShownMarkdown())) })
}
let lineTimer: ReturnType<typeof setTimeout> | undefined

function trackScrollPosition() {
  if ((window as any).__vmdScrollTracked) return
  ;(window as any).__vmdScrollTracked = true
  shareWheel()

  document.addEventListener(
    'scroll',
    () => {
      const el = getScrollEl()
      if (!el) return
      if (vmdRestoreState.activeCancel) {
        if (el.scrollTop === vmdRestoreState.lastApplied) {
          // Our own restore just set this value; not a real user scroll.
          return
        }
        scrollLog('scroll during restore diverged to', el.scrollTop, '- treating as user input, cancelling restore')
        vmdRestoreState.activeCancel()
      }
      // Send synchronously on every scroll event, with no debounce/rAF buffering:
      // switching to a different file disposes this webview entirely (it is not
      // merely hidden), so any deferred reporting risks losing the very last
      // position if the switch happens before the timer/frame callback fires.
      scrollLog('reporting scroll', el.scrollTop, 'on', el.className)
      const isLeader = leadsOther(el)
      if (isLeader) scrollOther(el.scrollTop)
      vscode.postMessage({ command: 'scroll', top: el.scrollTop, isLeader: isLeader && !isDirect() })
      // Longer to know, and only for a diff that is opened later
      clearTimeout(lineTimer)
      lineTimer = setTimeout(tellTopLine, 300)
    },
    true
  )
}

function restoreScrollPosition(scrollTop: number) {
  scrollLog('restoreScrollPosition called with', scrollTop)
  if (!scrollTop) return
  const el = getScrollEl()
  if (!el) {
    scrollLog('no scroll element found, aborting restore')
    return
  }
  let userScrolled = false
  let done = false

  const apply = () => {
    if (userScrolled || done) return
    setScrollTop(el, scrollTop)
    vmdRestoreState.lastApplied = scrollTop
  }

  // Large documents keep resizing well past a few hundred milliseconds: mermaid
  // diagrams, tables, and images all finish laying out asynchronously, each shift
  // above the fold moves scrollTop (via Chrome's scroll-anchoring) away from the
  // restored position. Instead of giving up after a short fixed window, keep polling
  // scrollHeight and reapplying until it has been stable for a while, capped at a
  // generous hard timeout so this can't run forever.
  const POLL_MS = 150
  const SETTLE_AFTER_MS = 1200
  const HARD_CAP_MS = 20000
  const startedAt = Date.now()
  let lastHeight = el.scrollHeight
  let lastChangedAt = startedAt

  const cancel = () => {
    if (userScrolled) return
    userScrolled = true
    finish('cancelled - user input')
  }

  const finish = (reason: string) => {
    if (done) return
    done = true
    clearInterval(pollTimer)
    el.style.overflowAnchor = ''
    if (vmdRestoreState.activeCancel === cancel) {
      vmdRestoreState.activeCancel = null
      vmdRestoreState.lastApplied = null
    }
    scrollLog('restore finished:', reason, 'elapsed', Date.now() - startedAt, 'ms')
  }

  // Register with the coordinator BEFORE the first apply(), so trackScrollPosition
  // never observes a scroll position we just set without also seeing activeCancel.
  vmdRestoreState.activeCancel = cancel
  // The browser would keep what is on the screen at its place, and it is not the right one yet
  el.style.overflowAnchor = 'none'
  apply()

  const pollTimer = setInterval(() => {
    if (userScrolled) {
      finish('user scrolled')
      return
    }
    const now = Date.now()
    const h = el.scrollHeight
    if (h !== lastHeight) {
      lastHeight = h
      lastChangedAt = now
      apply()
      scrollLog('height changed to', h, 're-applied scrollTop', scrollTop, '-> actual', el.scrollTop)
    }
    if (now - lastChangedAt >= SETTLE_AFTER_MS && !isDrawingAbove()) {
      finish('settled')
    } else if (now - startedAt >= HARD_CAP_MS) {
      finish('hard cap reached')
    }
  }, POLL_MS)
}

const hiddenText =
  '.vditor-ir__marker--heading, .vditor-ir__node:not(.vditor-ir__node--expand) ' +
  '.vditor-ir__marker:not([data-html-shown] > *, [data-html-tag="raw"] > *)'

// Chromium puts the caret at the START of a line when you click in the empty space to
// the right of a line that begins with an inline node (e.g. `**bold**`): Vditor's
// collapsed markers are zero-size inline-blocks, and hit-testing resolves to the first
// one instead of the end of the line. Re-place the caret at the end of the clicked line.
function fixClickPastLineEnd(e: MouseEvent) {
  const root = document.querySelector<HTMLElement>('.vditor-ir .vditor-reset')
  const target = e.target as HTMLElement | null
  if (!root || !target || e.button !== 0 || e.shiftKey || !root.contains(target)) return
  if (!/^(LI|P|H[1-6]|BLOCKQUOTE)$/.test(target.tagName)) return
  const sel = window.getSelection()
  if (!sel || !sel.isCollapsed) return

  const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
  let best: { node: Text; rect: DOMRect } | null = null
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = node as Text
    // Skip text belonging to nested blocks (e.g. a sub-list inside this <li>)
    if (!text.data || text.parentElement?.closest('li, p, h1, h2, h3, h4, h5, h6, blockquote') !== target) continue
    // Never at the end of the line: the `#` of a heading, and what is hidden, such as the source of a formula
    if (text.parentElement.closest(hiddenText)) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    for (const r of Array.from(range.getClientRects())) {
      if (r.height === 0 || e.clientY < r.top || e.clientY > r.bottom) continue
      if (!best || r.right > best.rect.right) best = { node: text, rect: r }
    }
  }
  if (!best || e.clientX <= best.rect.right) return

  let offset = best.node.length
  const probe = document.createRange()
  for (; offset > 0; offset--) {
    probe.setStart(best.node, offset)
    probe.collapse(true)
    const r = probe.getClientRects()[0]
    if (r && r.top >= best.rect.top - 1 && r.bottom <= best.rect.bottom + 1) break
  }
  const caret = document.createRange()
  caret.setStart(best.node, offset)
  caret.collapse(true)
  sel.removeAllRanges()
  sel.addRange(caret)
}

// Last markdown this webview pushed to the extension; used to recognise echoes of our
// own edits so they never reset the editor (setValue throws the caret to line 1).
let lastSentContent: string | null = null
// What is to be loaded, until it is in the editor.
let waiting: { content: string } | undefined

// Caret position as a character offset into the text of an element, or null if the
// caret isn't inside the editor.
function saveCaretOffset(root: HTMLElement): number | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) return null
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(sel.anchorNode as Node, sel.anchorOffset)
  return range.toString().length
}

function restoreCaretOffset(root: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let remaining = offset
  let node: Node | null
  let last: Node | null = null
  while ((node = walker.nextNode())) {
    last = node
    const len = node.textContent?.length || 0
    if (remaining <= len) {
      const range = document.createRange()
      range.setStart(node, remaining)
      range.collapse(true)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      return
    }
    remaining -= len
  }
  if (last) {
    const range = document.createRange()
    range.setStart(last, last.textContent?.length || 0)
    range.collapse(true)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
  }
}

// Applies a document change that originated outside this webview. Skips no-op updates
// (our own edits echoed back) and keeps the caret/scroll where the user was typing
// instead of letting setValue reset them to the top of the document.
function applyExternalContent(content: string, isUndo = false) {
  if (waiting) {
    waiting.content = content
    return
  }
  if (content === lastSentContent || content === getFileMarkdown()) {
    return
  }
  const scrollEl = getScrollEl()
  const caret = scrollEl ? saveCaretOffset(scrollEl) : null
  const scrollTop = scrollEl ? scrollEl.scrollTop : 0
  // What VS Code has undone is not a change to undo here: the next Ctrl+Z would bring it back
  loadMarkdown(content, isUndo && isFileUndone())
  lastSentContent = content
  if (caret !== null) restoreCaretOffset(scrollEl, caret)
  if (scrollEl) setScrollTop(scrollEl, scrollTop)
}

function initVditor(msg) {
  console.log('msg', msg)
  // Hide the editor again for the duration of this (re)build - see main.css and the
  // matching reveal at the end of after() below. Needed on every call, not just the
  // first: a re-init can also happen without a full page reload (e.g. a VS Code theme
  // change reuses the same webview), which would otherwise skip re-hiding and show
  // the intermediate rebuild state.
  document.body.removeAttribute('data-vmd-ready')
  lastSentContent = null
  waiting = msg
  setCanUndoFile(!!msg.canUndoFile)
  stopLoading()
  let inputTimer
  let defaultOptions: any = {}
  defaultOptions = merge(defaultOptions, msg.options, {
    preview: {
      // Otherwise Vditor rewrites `> [!NOTE]` as `> [!NOTE] ✏️ Note` in the file: see alerts.ts
      markdown: { callout: false },
      math: {
        inlineDigit: true,
      }
    }
  })
  // After the merge, which would keep the end of a longer list saved earlier
  defaultOptions.preview.actions = previewActions
  const { showLineNumbers = true, stickyHeadings = 5 } = defaultOptions
  // After the merge, to take precedence over the theme in the stored options
  initContentTheme(defaultOptions, msg.theme)
  loadContentTheme(defaultOptions.preview.theme.current)
  prepareLoading(msg.content, !msg.scrollTop && !msg.line)
  forgetMode()
  forgetOutline()
  if (window.vditor) {
    vditor.destroy()
    window.vditor = null
  }
  queueDiagrams(() => !!vmdRestoreState.activeCancel, shareDiagrams)
  const tellBeginning = () => vscode.postMessage({ command: 'beginning' })
  /** What one needs to read the text */
  const initReading = () => {
    // Once, even if vditor is created again. Its styles have the browser compute all the others again
    if (!(window as any).__vmdSearch) {
      ;(window as any).__vmdSearch = initSearch()
    }
    initLineNumbers(showLineNumbers, getShownMarkdown)
    initStickyHeadings(stickyHeadings)
    for (const mode of ['ir', 'wysiwyg'] as const) keepPlace((vditor.vditor as any)[mode].element)
    initDiffMarks(getShownMarkdown, (line) => vscode.postMessage({ command: 'open-changes', line }))
    initCurrentLine()
    showTableWrap()
    trackScrollPosition()
  }
  /** Once the whole text is there */
  const initEditing = () => {
    handleThemeMenus((themes) => shareView({ themes }))
    initDiffView(shareView)
    initOutline(defaultOptions.outlinePosition, saveVditorOptions)
    handleToolbarClick()
    fixTableIr()
    fixPanelHover()
    showCaretInMarks()
    initDiffMode(!!msg.readOnly, (mode) => vscode.postMessage({ command: 'mode', mode }))
    if (!(window as any).__vmdClickFix) {
      ;(window as any).__vmdClickFix = true
      document.addEventListener('mouseup', fixClickPastLineEnd)
    }
  }
  const load = () => {
    const created = window.vditor
    syncScroll(getShownMarkdown)
    keepLoadedBetweenModes()
    const { content } = waiting
    waiting = undefined
    loadMarkdown(content, true)
    initReading()
    initEditing()
    if (msg.readOnly) vditor.disabled()
    else vditor.focus()
    if (msg.isInDiff && !msg.readOnly) prepareFirstChange()
    // A text view of the file is on the screen: start on the same line
    const isFollowing = msg.line !== undefined
    if (isFollowing) followTextView(msg.line, getShownMarkdown)
    else restoreScrollPosition(msg.scrollTop)
    placeSourceCaret(isFollowing ? getScrollEl().scrollTop : msg.scrollTop)
    // Reveal the editor (see main.css) only once Vditor's own DOM/CSS has fully
    // settled and the saved scroll position has already been applied, so the very
    // first thing the user ever sees is the final state - never an intermediate,
    // oddly-scaled toolbar or a visible jump from the top to the restored position.
    requestAnimationFrame(() => {
      if (window.vditor === created) document.body.setAttribute('data-vmd-ready', '1')
    })
  }
  /** Same, for a long text whose beginning is already in the editor */
  const loadByPieces = () => {
    syncScroll(getShownMarkdown)
    keepLoadedBetweenModes()
    initReading()
    if (msg.readOnly) vditor.disabled()
    const { vditor: editor } = window
    const { content } = waiting
    const loadAll = () => {
      if (window.vditor !== editor) return
      loadRest(content, catchUp, (time) => {
        endLoad(content, time)
        initEditing()
        refreshDiffMarks()
        // Without moving the text that one is reading
        if (!msg.readOnly) getScrollEl().focus({ preventScroll: true })
        if (msg.isInDiff && !msg.readOnly) prepareFirstChange()
        // The file may have changed in the meantime
        const { content: last } = waiting
        waiting = undefined
        applyExternalContent(last)
        document.body.setAttribute('data-vmd-ready', '1')
      })
    }
    afterBeginning(loadAll, msg.isInDiff && tellBeginning)
  }
  window.vditor = new Vditor('app', {
    width: '100%',
    height: '100%',
    minHeight: '100%',
    lang,
    // The document is loaded in after(), once the converter is fixed
    value: '',
    mode: 'ir',
    cache: { enable: false },
    toolbar: toolbar.filter(({ name }) => showLineNumbers || name !== 'line-numbers'),
    toolbarConfig: { pin: true },
    ...defaultOptions,
    after() {
      // The older version of a diff
      document.body.classList.toggle('vmd-read-only', !!msg.readOnly)
      for (const { element } of [vditor.vditor.ir, vditor.vditor.wysiwyg]) watchBlocks(element)
      fixMarkdown()
      prepareChanges()
      fixUndo()
      fixFormatSpaces()
      handleColorKeys()
      editInlineHtml()
      initAlerts()
      // Elsewhere than at the start, the place is only known once the whole text is there
      const isAtStart = !msg.scrollTop && !msg.line
      if (isAtStart && showBeginning(waiting.content)) loadByPieces()
      else {
        load()
        if (msg.isInDiff) tellBeginning()
      }
    },
    input() {
      forgetLoaded()
      inputTimer && clearTimeout(inputTimer)
      inputTimer = setTimeout(() => {
        markSent()
        lastSentContent = vditor.getValue()
        vscode.postMessage({ command: 'edit', content: lastSentContent })
      }, 100)
    },
    upload: {
      url: '/fuzzy', // 没有 url 参数粘贴图片无法上传 see: https://github.com/Vanessa219/vditor/blob/d7628a0a7cfe5d28b055469bf06fb0ba5cfaa1b2/src/ts/util/fixBrowserBehavior.ts#L1409
      async handler(files) {
        // console.log('files', files)
        let fileInfos = await Promise.all(
          files.map(async (f) => {
            const d = new Date()
            return {
              base64: await fileToBase64(f),
              name: `${format(new Date(), 'yyyyMMdd_HHmmss')}_${f.name}`.replace(
                /[^\w-_.]+/,
                '_'
              ),
            }
          })
        )
        vscode.postMessage({
          command: 'upload',
          files: fileInfos,
        })
      },
    },
  })
}

window.addEventListener('message', (e) => {
  const msg = e.data
  // console.log('msg from vscode', msg)
  switch (msg.command) {
    case 'update': {
      if (msg.type === 'init') {
        try {
          initVditor(msg)
        } catch (error) {
          // reset options when error
          console.error(error)
          initVditor({ content: msg.content })
          saveVditorOptions()
        }
        console.log('initVditor')
      } else {
        applyExternalContent(msg.content, msg.isUndo)
      }
      break
    }
    case 'diff': {
      setDiff(msg.side, msg.ranges, msg.lineCount, msg.removed)
      break
    }
    case 'file-changes': {
      setChangeBars(msg.changes, msg.shown)
      break
    }
    case 'preview-scripts': {
      runPreviewScripts(msg)
      break
    }
    case 'preview-data': {
      setPreviewData(msg.html, msg.text, msg.current)
      break
    }
    // The user clicked on a bar in the editor of the file
    case 'show-change': {
      showChange(msg.line)
      break
    }
    // What is next to the text in the other side of a diff takes the same room here
    case 'other-gutter': {
      document.body.classList.toggle('vmd-other-gutter', msg.isShown)
      break
    }
    case 'set-mode': {
      followMode(msg.mode)
      break
    }
    case 'fold':
    case 'open-block':
    case 'show-diagrams':
    case 'view': {
      openAsOther(msg)
      break
    }
    // The options were reset in the other side of a diff
    case 'restart': {
      vscode.postMessage({ command: 'ready' })
      break
    }
    case 'diff-spaces': {
      setDiffSpaces(msg.spaces, msg.channel)
      break
    }
    // Both sides of a diff show the beginning of their text
    case 'load': {
      endBeginning()
      break
    }
    case 'get-top': {
      vscode.postMessage({ command: 'scroll', top: getScrollEl().scrollTop, isLeader: true, isRealigned: true })
      break
    }
    case 'scroll-to': {
      if (msg.isRealigned || !isDirect()) followOther(msg.top, msg.isRealigned)
      break
    }
    case 'show-line': {
      followTextView(msg.line, getShownMarkdown, (element) => {
        if (!isAligned(element)) return
        scrollOther(element.scrollTop)
        vscode.postMessage({ command: 'scroll', top: element.scrollTop, isLeader: !isDirect() })
      }, msg.above, msg.below)
      break
    }
    // After 'show-line', when an extension asks for this line. The scroll sync does not send it
    case 'go-to-line': {
      goToLine(msg.line)
      break
    }
    case 'get-line': {
      sendLine(getShownMarkdown, msg.above, msg.isForced)
      break
    }
    // To add a comment on it
    case 'get-selection': {
      sendTyped()
      const content = getFileMarkdown()
      const found = isCommentable() ? selectedPlace(content) : 'older'
      vscode.postMessage({
        command: 'add-comment', content, ...(typeof found === 'string' ? { problem: found } : { place: found }),
      })
      break
    }
    case 'focus': {
      vditor.focus()
      break
    }
    case 'uploaded': {
      msg.files.forEach((f) => {
        if (f.endsWith('.wav')) {
          vditor.insertValue(
            `\n\n<audio controls="controls" src="${f}"></audio>\n\n`
          )
        } else {
          const i = new Image()
          i.src = f
          i.onload = () => {
            vditor.insertValue(`\n\n![](${f})\n\n`)
          }
          i.onerror = () => {
            vditor.insertValue(`\n\n[${f.split('/').slice(-1)[0]}](${f})\n\n`)
          }
        }
      })
      break
    }
    default:
      break
  }
})

fixLinkClick()
fixCut()
handleUndoKeys()
/** The comments are those of the file, not of its older versions */
const isCommentable = () => !document.body.classList.contains('vmd-read-only')
// For the side of a diff where the text is selected
window.addEventListener('focus', () => vscode.postMessage({ command: 'used' }))
tellSelection(isCommentable)
keepCommentKeys()
/** Without waiting for Vditor to tell it */
function sendTyped() {
  // A key that changed nothing
  if (waiting || !window.vditor || isAsLoaded()) return
  const content = vditor.getValue()
  if (content === lastSentContent) return
  forgetLoaded()
  lastSentContent = content
  vscode.postMessage({ command: 'edit', content, isLeaving: true })
}
sendOnLeave(sendTyped)

vscode.postMessage({ command: 'ready' })
