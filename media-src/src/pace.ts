/**
 * Lets the display wait for a longer pause in a big file: turning it into markdown, which the
 * line numbers and the diff need, blocks the typing for a while.
 */

const longestPause = 600

/**
 * How long the last conversion of the whole text took. When only what changed is converted, the rest
 * of the display still depends on how long the text is.
 */
let conversionTime = 0

export function setConversionTime(time: number) {
  conversionTime = time
}

let lastUse = -Infinity

/** The user typed or scrolled, here or in the other side of a diff. */
export function markUse() {
  lastUse = performance.now()
}

export const timeSinceUse = () => performance.now() - lastUse

/** How long to wait after a key: at least `shortest`. */
export const pauseAfterKey = (shortest: number) => Math.max(shortest, Math.min(longestPause, conversionTime * 5))
