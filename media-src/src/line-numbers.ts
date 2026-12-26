/** Shows the line numbers of the file on the left, in all modes. See line-places.ts. */

import { addLineDrawer, followLines, LineDrawer, LinePlace, removeLineDrawer } from './line-places'
import { ScrollLayer } from './scroll-layer'

const numberHeight = 11

class LineNumbers implements LineDrawer {
  readonly layer = new ScrollLayer('vmd-line-numbers-gutter', 'vmd-line-numbers-clip')

  draw(places: LinePlace[]) {
    const numbers: HTMLElement[] = []
    let last = -Infinity
    for (const { line, y } of places) {
      // Several blocks may start on the same line of the screen
      if (y - last < numberHeight) continue
      last = y
      const number = document.createElement('div')
      number.textContent = String(line + 1)
      number.style.top = y - numberHeight / 2 + 'px'
      numbers.push(number)
    }
    this.layer.content.replaceChildren(...numbers)
  }
}

let isShown = true
let numbers: LineNumbers | undefined

function update(isEnabled: boolean) {
  const isWanted = isEnabled && isShown
  if (numbers && !isWanted) {
    removeLineDrawer(numbers)
    numbers.layer.remove()
    numbers = undefined
  } else if (!numbers && isWanted) {
    numbers = new LineNumbers()
    addLineDrawer(numbers)
  }
  document.body.classList.toggle('vmd-line-numbers', isWanted)
  window.vditor.vditor.toolbar.element
    .querySelector('[data-type="line-numbers"]')
    ?.classList.toggle('vditor-menu--current', isShown)
}

/** For a new editor: the choice made with the button is kept. */
export function initLineNumbers(isEnabled: boolean, getFileMarkdown: () => string) {
  update(isEnabled)
  followLines(getFileMarkdown)
}

export function setLineNumbers(isWanted: boolean) {
  isShown = isWanted
  update(true)
}

/** Returns whether they are shown now. */
export function toggleLineNumbers(): boolean {
  setLineNumbers(!isShown)
  return isShown
}
