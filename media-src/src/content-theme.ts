/** Choice of the user: a content theme of Vditor, or undefined to follow VS Code. */
let chosen: string | undefined
/** From the settings: whether the background of VS Code replaces the one of the theme. */
let useVscodeColor = false

const names = ['ant-design', 'dark', 'light', 'wechat']

/** Theme of the interface of Vditor that goes with a content theme. */
const interfaceTheme = (name: string) => (name === 'dark' ? 'dark' : 'classic')

/** Only when following VS Code: its background can be dark while the chosen theme is light. */
function updateBackground() {
  const useIt = useVscodeColor && !chosen
  document.body.setAttribute('data-use-vscode-theme-color', useIt ? '1' : '0')
}

/** Value to save with the options. Without it, the theme follows VS Code. */
export const savedContentTheme = () => chosen

/** Sets the theme in the `options` of Vditor. `vscodeTheme` is the kind of theme of VS Code. */
export function initContentTheme(options: any, vscodeTheme?: 'dark' | 'light') {
  // Not `preview.theme.current`: it was saved even when the user had not chosen it
  chosen = names.includes(options.contentTheme) ? options.contentTheme : undefined
  useVscodeColor = !!options.useVscodeThemeColor
  updateBackground()
  const name = chosen || vscodeTheme
  if (!name) return
  options.theme = interfaceTheme(name)
  options.preview = { ...options.preview, theme: { current: name } }
}

/** Adds "Auto" to the menu of the content themes, and applies the choices made there. */
export function handleContentThemeMenu(vscodeTheme: 'dark' | 'light' = 'light') {
  const menu = document.querySelector('[data-type="content-theme"]').nextElementSibling
  const auto = document.createElement('button')
  auto.textContent = 'Auto (VS Code)'
  // Vditor loads the style of this theme when the button is clicked
  auto.setAttribute('data-type', vscodeTheme)
  menu.querySelector('button').before(auto)
  menu.addEventListener('click', (e) => {
    const button = e.target as HTMLElement
    if (button.tagName !== 'BUTTON') return
    const name = button.getAttribute('data-type')
    chosen = button === auto ? undefined : name
    vditor.setTheme(interfaceTheme(name))
    updateBackground()
  })
}
