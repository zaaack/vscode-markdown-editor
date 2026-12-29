/**
 * In the preview, a click on the icon of Sidemark opens a bubble with the comment, and shows it in
 * the sidebar too. Here the bubble opens when the mouse stays on the icon, to read the comment
 * without leaving the text, and a click only goes to the sidebar.
 */

const bubble = '.mrsf-tooltip'
const shownClass = 'mrsf-tooltip-visible'
/** The icon with its bubble */
const itemSelector = '.mrsf-preview-gutter-item'
/** Not when the mouse only goes over the icon */
const showDelay = 200
/** For the mouse to go from the icon to the bubble */
const hideDelay = 250

export function initSidemarkBubbles(page: HTMLElement) {
  let timer: number
  /** The item under the mouse */
  let current: Element | null | undefined

  const showOnly = (wanted?: Element | null) => {
    for (const shown of page.querySelectorAll(`.${shownClass}`)) {
      if (shown !== wanted) shown.classList.remove(shownClass)
    }
    if (!wanted?.isConnected || wanted.classList.contains(shownClass)) return
    wanted.classList.add(shownClass)
    // Sidemark places its bubbles in the window again when something is scrolled
    window.dispatchEvent(new Event('scroll'))
  }
  const goTo = (item?: Element | null) => {
    if (item === current) return
    current = item
    clearTimeout(timer)
    const wanted = item?.querySelector(bubble)
    timer = window.setTimeout(() => showOnly(wanted), wanted ? showDelay : hideDelay)
  }

  document.addEventListener('mouseover', ({ target }) => {
    const item = (target as Element).closest?.(itemSelector)
    goTo(item && page.contains(item) ? item : undefined)
  })
  document.documentElement.addEventListener('mouseleave', () => goTo(undefined))
  // After Sidemark, which opens it: it listens to the icon itself
  page.addEventListener('click', () => {
    clearTimeout(timer)
    showOnly()
  })
}
