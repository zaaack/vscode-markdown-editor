/** The names and the links of the files that the user adds to the text. */

/** Keeps the letters of all languages. A space, or a character such as `#`, would break the link. */
export function nameOfAdded(name: string): string {
  return name.replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '_')
}

/** The names of files added together. Two names may only differ by the characters that are replaced. */
export function namesOfAdded(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const [, base, extension] = nameOfAdded(name).match(/^([^]*?)(\.[^.]*)?$/)!
    let free = base + (extension ?? '')
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${base}_${i}${extension ?? ''}`
    // Windows and macOS do not tell `A.png` from `a.png`
    taken.add(free.toLowerCase())
    return free
  })
}

/** The target of a link to `path`, whose folder may have a space or a parenthesis. Vditor cuts `<my folder/a.png>`. */
export function targetOf(path: string): string {
  return path.replace(/[%\s()]/g, (character) =>
    // `encodeURIComponent` keeps the parentheses
    character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character))
}
