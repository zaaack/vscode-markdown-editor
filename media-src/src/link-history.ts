/**
 * Goes back to where the links to a heading of the same text were clicked, and forward again. VS Code
 * only remembers the files, not the places in an editor like this one. Nor does it get the buttons of the
 * mouse that go back and forward, when the mouse is over a webview.
 */

interface Place {
  scroller: HTMLElement
  top: number
}
const before: Place[] = []
const after: Place[] = []

function scrollerOf(element: HTMLElement): HTMLElement | undefined {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return undefined
}

/** To call before the text is scrolled to `target` by a link of the same text. */
export function rememberPlace(target: HTMLElement) {
  const scroller = scrollerOf(target)
  if (!scroller) return
  before.push({ scroller, top: scroller.scrollTop })
  after.length = 0
}

/** The user goes to another file: this is what comes after this place. */
export function leaveText() {
  after.length = 0
}

/** The user comes from a link of another file: this is what comes before. */
export function enterText() {
  before.length = after.length = 0
}

/** Returns false if there is no place to go to in this text. */
function go(isBack: boolean): boolean {
  const [from, to] = isBack ? [before, after] : [after, before]
  let place = from.pop()
  // The mode was changed since
  while (place && !place.scroller.offsetParent) place = from.pop()
  if (!place) return false
  to.push({ scroller: place.scroller, top: place.scroller.scrollTop })
  place.scroller.scrollTop = place.top
  return true
}

/** The keys of "Go Back" and "Go Forward" in VS Code: true for back, undefined for other keys */
function directionOf({ code, altKey, ctrlKey, shiftKey, metaKey }: KeyboardEvent): boolean | undefined {
  if (metaKey) return undefined
  if (/^Win/.test(navigator.platform)) {
    const isArrow = code === 'ArrowLeft' || code === 'ArrowRight'
    return isArrow && altKey && !ctrlKey && !shiftKey ? code === 'ArrowLeft' : undefined
  }
  if (code !== 'Minus' || !ctrlKey) return undefined
  if (shiftKey) return altKey ? undefined : false
  return altKey === !/^Mac/.test(navigator.platform) ? true : undefined
}

export function initLinkHistory() {
  document.addEventListener('keydown', (event) => {
    const isBack = directionOf(event)
    // Else VS Code gets the key, and goes to the other file
    if (isBack === undefined || !go(isBack)) return
    event.preventDefault()
    event.stopPropagation()
  }, true)
  for (const name of ['mousedown', 'mouseup'] as const) {
    document.addEventListener(name, (event) => {
      if (event.button !== 3 && event.button !== 4) return
      // The page itself has nowhere to go
      event.preventDefault()
      event.stopPropagation()
      const isBack = event.button === 3
      if (name === 'mousedown' && !go(isBack)) vscode.postMessage({ command: 'navigate', isBack })
    }, true)
  }
}
