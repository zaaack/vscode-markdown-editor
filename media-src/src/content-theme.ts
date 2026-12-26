type Kind = 'dark' | 'light'
/** `code` is the code theme that goes with it, one of those of Vditor. */
type Theme = { kind: Kind; code: string }

/** The content themes of Vditor. */
const vditorThemes: Record<string, Theme> = {
  'ant-design': { kind: 'light', code: 'github' },
  dark: { kind: 'dark', code: 'github-dark' },
  light: { kind: 'light', code: 'github' },
  wechat: { kind: 'light', code: 'github' },
}

/** The ones added to them, see preview-themes.css. */
const previewThemes: Record<string, Theme & { label: string }> = {
  'atom-dark': { label: 'Atom Dark', kind: 'dark', code: 'atom-one-dark' },
  'atom-light': { label: 'Atom Light', kind: 'light', code: 'atom-one-light' },
  'atom-material': { label: 'Atom Material', kind: 'dark', code: 'base16/material' },
  'github-dark': { label: 'GitHub Dark', kind: 'dark', code: 'github-dark' },
  'github-light': { label: 'GitHub Light', kind: 'light', code: 'github' },
  gothic: { label: 'Gothic', kind: 'light', code: 'github' },
  medium: { label: 'Medium', kind: 'light', code: 'github' },
  monokai: { label: 'Monokai', kind: 'dark', code: 'monokai' },
  newsprint: { label: 'Newsprint', kind: 'light', code: 'github' },
  night: { label: 'Night', kind: 'dark', code: 'base16/tomorrow-night' },
  'one-dark': { label: 'One Dark', kind: 'dark', code: 'atom-one-dark' },
  'one-light': { label: 'One Light', kind: 'light', code: 'atom-one-light' },
  'solarized-dark': { label: 'Solarized Dark', kind: 'dark', code: 'base16/solarized-dark' },
  'solarized-light': { label: 'Solarized Light', kind: 'light', code: 'base16/solarized-light' },
  // Its kind and its code theme are the ones of VS Code, see getTheme
  vscode: { label: 'VS Code', kind: 'light', code: 'vs' },
  vue: { label: 'Vue', kind: 'light', code: 'github' },
}

const themes = { ...vditorThemes, ...previewThemes }

/** Choice of the user, or undefined to follow VS Code. */
let chosen: string | undefined
/** Code theme chosen by the user, or undefined for the one that goes with the content theme. */
let chosenCode: string | undefined
let vscodeKind: Kind = 'light'
/** From the settings: whether the background of VS Code replaces the one of the theme. */
let useVscodeColor = false

function getTheme(): Theme {
  if (!chosen) return vditorThemes[vscodeKind]
  if (chosen === 'vscode') return { kind: vscodeKind, code: vscodeKind === 'dark' ? 'vs2015' : 'vs' }
  return themes[chosen]
}

/** The three themes to give to Vditor. */
function getVditorThemes() {
  const { kind, code } = getTheme()
  return {
    theme: kind === 'dark' ? 'dark' : 'classic',
    // The added themes come on top of one of Vditor
    content: chosen in vditorThemes ? chosen : kind,
    code: chosenCode || code,
  } as const
}

/** Sets what the style sheets need to know. */
function updateBody() {
  // Only when following VS Code: its background can be dark while the chosen theme is light
  const useIt = chosen ? chosen === 'vscode' : useVscodeColor
  document.body.setAttribute('data-use-vscode-theme-color', useIt ? '1' : '0')
  if (chosen in previewThemes) document.body.setAttribute('data-content-theme', chosen)
  else document.body.removeAttribute('data-content-theme')
  document.body.setAttribute('data-code-theme', chosenCode || 'auto')
}

/** Values to save with the options. Without `contentTheme`, the theme follows VS Code. */
export const savedThemes = () => ({ contentTheme: chosen, codeTheme: chosenCode || 'auto' })
export type Themes = ReturnType<typeof savedThemes>

/** The code theme in saved options, from before "Auto" too: it was then always there. */
function savedCodeTheme({ codeTheme, preview }: any): string | undefined {
  if (codeTheme) return codeTheme === 'auto' ? undefined : codeTheme
  const style = preview?.hljs?.style
  return style === 'github' ? undefined : style
}

/** Reads the choices of the user in saved options. */
function readChoices(options: any) {
  // Not `preview.theme.current`: it was saved even when the user had not chosen it
  chosen = Object.keys(themes).includes(options.contentTheme) ? options.contentTheme : undefined
  chosenCode = savedCodeTheme(options)
}

/** Sets the themes in the `options` of Vditor. `kind` is the kind of theme of VS Code. */
export function initContentTheme(options: any, kind: Kind = 'light') {
  readChoices(options)
  vscodeKind = kind
  useVscodeColor = !!options.useVscodeThemeColor
  updateBody()
  const { theme, content, code } = getVditorThemes()
  options.theme = theme
  options.preview = {
    ...options.preview,
    theme: { current: content },
    hljs: { ...options.preview?.hljs, style: code },
  }
}

const getMenu = (name: string) =>
  document.querySelector(`[data-type="${name}"]`).nextElementSibling

function createButton(label: string) {
  const button = document.createElement('button')
  button.textContent = label
  return button
}

function applyThemes() {
  updateBody()
  const { theme, content, code } = getVditorThemes()
  vditor.setTheme(theme, content, code)
}

/** Takes the themes chosen in the other side of a diff. */
export function followThemes(themes: Themes) {
  readChoices(themes)
  applyThemes()
}

/** Calls `choose` with the clicked button, then applies the choice. Vditor has done its part. */
function handleMenu(menu: Element, choose: (button: HTMLElement) => void) {
  menu.addEventListener('click', (e) => {
    const button = e.target as HTMLElement
    if (button.tagName !== 'BUTTON') return
    choose(button)
    applyThemes()
  })
}

/** Adds "Auto" and the preview themes to the menus of Vditor, applies the choices made there and tells them. */
export function handleThemeMenus(onChoose: (themes: Themes) => void) {
  const contentMenu = getMenu('content-theme')
  const names = new Map<HTMLElement, string>()
  for (const [name, { label, kind }] of Object.entries(previewThemes)) {
    const button = createButton(label)
    // Vditor loads the style of this theme when the button is clicked
    button.setAttribute('data-type', name === 'vscode' ? vscodeKind : kind)
    names.set(button, name)
    contentMenu.firstElementChild.append(button)
  }
  const auto = createButton('Auto (VS Code)')
  auto.setAttribute('data-type', vscodeKind)
  contentMenu.firstElementChild.prepend(auto)
  handleMenu(contentMenu, (button) => {
    chosen = button === auto ? undefined : names.get(button) || button.getAttribute('data-type')
    onChoose(savedThemes())
  })

  const codeMenu = getMenu('code-theme')
  const autoCode = createButton('Auto')
  codeMenu.firstElementChild.prepend(autoCode)
  handleMenu(codeMenu, (button) => {
    chosenCode = button === autoCode ? undefined : button.textContent
    onChoose(savedThemes())
  })
}
