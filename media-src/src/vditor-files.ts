/**
 * Vditor asks for its files one after the other, once it has the text, and blocks the page until
 * it has the last one, its icons. Asks for them at once instead.
 */

import { version } from 'vditor/package.json'
import { lang } from './lang'

const cdn = `https://unpkg.com/vditor@${version}/dist`

for (const file of [`js/i18n/${lang}.js`, 'js/lute/lute.min.js']) {
  const link = document.createElement('link')
  link.rel = 'preload'
  link.as = 'script'
  link.href = `${cdn}/${file}`
  document.head.append(link)
}

const icons = document.createElement('script')
// Vditor does not add them if there is a script with this id
icons.id = 'vditorIconScript'
icons.src = `${cdn}/js/icons/ant.js`
document.head.append(icons)

/** To call before Vditor is created: otherwise, the text moves once it is on the screen. */
export function loadContentTheme(theme: string) {
  // Vditor uses the one with this id, or replaces it
  if (document.getElementById('vditorContentTheme')) return
  const link = document.createElement('link')
  link.id = 'vditorContentTheme'
  link.rel = 'stylesheet'
  link.href = `${cdn}/css/content-theme/${theme}.css`
  document.head.append(link)
}
