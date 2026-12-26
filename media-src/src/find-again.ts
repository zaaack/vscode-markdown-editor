/**
 * Finds the elements of the editor again when Vditor renders their block again: at each key, it
 * makes a new one of the whole paragraph, table or list.
 */

export interface Tracked {
  element: HTMLElement
  /** The blocks beside the one that holds the element */
  before: Element | null
  after: Element | null
  /** Indexes that lead from this block to the element */
  path: number[]
}

/** Gives the index of an element. The children of a long table are only listed once. */
function createIndexes() {
  const lists = new Map<Element, Map<Element, number>>()
  return (element: Element) => {
    const parent = element.parentElement
    if (!lists.has(parent)) lists.set(parent, new Map([...parent.children].map((child, i) => [child, i])))
    return lists.get(parent).get(element)
  }
}

function locate(tracked: Tracked, root: HTMLElement, indexOf: (element: Element) => number) {
  const path: number[] = []
  let block: Element = tracked.element
  while (block.parentElement !== root) {
    path.unshift(indexOf(block))
    block = block.parentElement
  }
  Object.assign(tracked, { path, before: block.previousElementSibling, after: block.nextElementSibling })
}

export function track(elements: HTMLElement[], root: HTMLElement): Tracked[] {
  const indexOf = createIndexes()
  return elements.map((element) => {
    const tracked: Tracked = { element, before: null, after: null, path: [] }
    locate(tracked, root, indexOf)
    return tracked
  })
}

function findAgain({ before, after, path }: Tracked, root: HTMLElement): HTMLElement | undefined {
  let element = before?.isConnected
    ? before.nextElementSibling
    : after?.isConnected ? after.previousElementSibling : !before && root.firstElementChild
  for (const index of path) element = element && element.children[index]
  return (element as HTMLElement) || undefined
}

/** To call when the content of `root` has changed. Returns those whose element is a new one. */
export function follow<T extends Tracked>(all: T[], root: HTMLElement): T[] {
  const changed = all.filter((tracked) => {
    if (root.contains(tracked.element)) return false
    const element = findAgain(tracked, root)
    if (element?.tagName !== tracked.element.tagName) return false
    tracked.element = element
    return true
  })
  // Blocks may have been added before them
  const indexOf = createIndexes()
  for (const tracked of all) if (root.contains(tracked.element)) locate(tracked, root, indexOf)
  return changed
}
