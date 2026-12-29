/** The names and the links of the files that the user adds to the text. */

/** Keeps the letters of all languages. A space, or a character such as `#`, would break the link. */
export function nameOfAdded(name: string): string {
  return name.replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, '_')
}

/** The target of a link to `path`, whose folder may have a space or a parenthesis. Vditor cuts `<my folder/a.png>`. */
export function targetOf(path: string): string {
  return path.replace(/[%\s()]/g, (character) =>
    // `encodeURIComponent` keeps the parentheses
    character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character))
}
