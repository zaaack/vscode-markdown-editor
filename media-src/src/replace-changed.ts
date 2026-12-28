/**
 * Vditor replaces the whole text to undo a change, even of one letter: all that is drawn or placed
 * around the blocks has to be made again, and what is on the screen moves until it is done. Here,
 * only the blocks that change are replaced.
 */

import { contentOf } from './block-texts'

interface Gap {
  removed: Node[]
  html: string
  /** What follows it */
  next: Node | null
}

/** The blocks that have to be replaced for the html of `root` to be `html`, when `texts` is the one of each. */
function findGaps(nodes: Node[], texts: string[], html: string): Gap[] {
  let first = 0
  let start = 0
  while (first < nodes.length && html.startsWith(texts[first], start)) start += texts[first++].length
  let last = nodes.length
  let end = html.length
  while (last > first && end - texts[last - 1].length >= start && html.endsWith(texts[last - 1], end)) {
    end -= texts[--last].length
  }
  const middle = html.slice(start, end)
  const gaps: Gap[] = []
  let at = 0
  let removed: Node[] = []
  const close = (to: number, next: Node | null) => {
    if (removed.length || to > at) gaps.push({ removed, html: middle.slice(at, to), next })
    removed = []
  }
  for (let i = first; i < last; i++) {
    const found = middle.indexOf(texts[i], at)
    const after = found + texts[i].length
    // Another block may have the same text: the next one must follow too
    const isSame = found === at || (found > at && (i + 1 < last ? middle.startsWith(texts[i + 1], after) : after === middle.length))
    if (!isSame) {
      removed.push(nodes[i])
      continue
    }
    close(found, nodes[i])
    at = after
  }
  close(middle.length, nodes[last] || null)
  return gaps
}

/**
 * Gives `html` to `root`. `texts` is the html of each of its nodes. Returns the new nodes, or
 * undefined when this cannot be done.
 */
export function replaceChanged(root: Element, texts: string[], html: string): Node[] | undefined {
  const gaps = findGaps([...root.childNodes], texts, html).map((gap) => {
    const template = document.createElement('template')
    template.innerHTML = gap.html
    return { ...gap, added: [...template.content.childNodes] as Node[], isWhole: template.innerHTML === gap.html }
  })
  // Cut inside a block
  if (gaps.some(({ isWhole }) => !isWhole)) return undefined
  return gaps.flatMap(({ removed, added, next }) => {
    // What is open or drawn is not a change
    const isSame = (a?: Node, b?: Node) => a && b && contentOf(a) === contentOf(b)
    while (isSame(removed[0], added[0])) {
      removed.shift()
      added.shift()
    }
    while (isSame(removed.at(-1), added.at(-1))) {
      next = removed.pop()
      added.pop()
    }
    for (const node of removed) root.removeChild(node)
    for (const node of added) root.insertBefore(node, next)
    return added
  })
}
