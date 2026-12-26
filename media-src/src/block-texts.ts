/**
 * What is read from the blocks of the editor, such as their html, is kept until something changes
 * in them: in a long file, it takes too long to read all of them after each change.
 */

import { tablePanelId } from './fix-table-ir'
import { withoutState } from './inline-html'

type Reader = (block: Node) => string

const observers = new WeakMap<ParentNode, MutationObserver>()
const caches: WeakMap<Node, string>[] = []

function forgetChanged(element: ParentNode, records: MutationRecord[]) {
  const seen = new Set<Node>()
  const forget = (block: Node) => caches.forEach((cache) => cache.delete(block))
  for (const { target, addedNodes } of records) {
    // One that was out of the editor may have changed there
    if (target === element) addedNodes.forEach(forget)
    else if (!seen.has(target)) {
      seen.add(target)
      let block: Node | null = target
      while (block && block.parentNode !== element) block = block.parentNode
      if (block) forget(block)
    }
  }
}

/** Gives what `read` returns for each block of an editor. */
export function keepRead(read: Reader): (element: ParentNode) => string[] {
  const cache = new WeakMap<Node, string>()
  caches.push(cache)
  return (element) => {
    const observer = observers.get(element)
    if (!observer) return Array.from(element.childNodes, read)
    forgetChanged(element, observer.takeRecords())
    return Array.from(element.childNodes, (block) => {
      let text = cache.get(block)
      if (text === undefined) cache.set(block, (text = read(block)))
      return text
    })
  }
}

export function htmlOf(block: Node): string {
  if (block instanceof Element) return block.outerHTML
  const holder = document.createElement('div')
  holder.append(block.cloneNode())
  return holder.innerHTML
}
export const readHtml = keepRead(htmlOf)

/** What Vditor changes in a tag without changing the text: the ids for its outline, what it hides */
const notContent = /(?<=^<h[1-6]\b[^>]*) id="[^"]*"| style="(?:display: ?[a-z-]+;?)?"/g

/** The tags of a long file are nearly always the same ones */
const tags = new Map<string, string>()

function tagOf(element: Element): string {
  let tag = '<' + element.nodeName.toLowerCase()
  for (const { name, value } of element.attributes) tag += ` ${name}="${value}"`
  tag += '>'
  let content = tags.get(tag)
  if (content === undefined) {
    content = withoutState(tag).replace(notContent, '')
    if (tags.size > 5000) tags.clear()
    tags.set(tag, content)
  }
  return content
}

/**
 * All that the markdown of a block depends on. Lute does not read what is rendered under the source
 * of a block, such as a diagram, which is drawn later.
 */
export function contentOf(block: Node): string {
  const parts: string[] = []
  const read = (node: Node) => {
    if (node instanceof CharacterData) parts.push(node.data)
    else if (node instanceof Element && node.id !== tablePanelId && !/^[12]$/.test(node.getAttribute('data-render'))) {
      parts.push('\0', tagOf(node))
      node.childNodes.forEach(read)
      parts.push('\0')
    }
  }
  read(block)
  return parts.join('')
}
export const readContents = keepRead(contentOf)

/** To call each time Vditor is created. It reads `innerHTML` several times after each change. */
export function watchBlocks(element: HTMLElement) {
  const observer = new MutationObserver((records) => forgetChanged(element, records))
  observer.observe(element, { childList: true, subtree: true, characterData: true, attributes: true })
  observers.set(element, observer)
  const { set } = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')
  Object.defineProperty(element, 'innerHTML', { configurable: true, get: () => readHtml(element).join(''), set })
}
