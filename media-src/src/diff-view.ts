/**
 * In a diff, the buttons that change how the text is shown change both sides, and the preview,
 * which would replace the text and its colors in one side only, is not available.
 */

import { followThemes, Themes } from './content-theme'
import { setLineNumbers } from './line-numbers'
import { setTableWrap } from './table-wrap'

/** What the user changed. */
export interface View {
  isWrapping?: boolean
  hasLineNumbers?: boolean
  themes?: Themes
  /** Whether the preview is beside the source, in the sv mode */
  previewMode?: 'both' | 'editor'
}

/** Shows the text as the other side does. */
export function followView({ isWrapping, hasLineNumbers, themes, previewMode }: View) {
  if (isWrapping !== undefined) setTableWrap(isWrapping)
  if (hasLineNumbers !== undefined) setLineNumbers(hasLineNumbers)
  if (themes) followThemes(themes)
  // In the other modes, it would show the source over the text
  if (previewMode && window.vditor.vditor.currentMode === 'sv') window.vditor.setPreviewMode(previewMode)
}

/** To call each time Vditor is created, for its own buttons. `share` is given what the user changed. */
export function initDiffView(share: (view: View) => void) {
  const { toolbar, options } = window.vditor.vditor
  // Called after Vditor has done its part
  toolbar.elements.both.firstElementChild.addEventListener('click', () => {
    if (window.vditor.vditor.currentMode === 'sv') share({ previewMode: options.preview.mode })
  })
  // The button of the preview is hidden in main.css, but it has a shortcut, which clicks on it
  toolbar.element.addEventListener('click', (event) => {
    const isPreview = (event.target as Element).closest('[data-type="preview"]')
    if (isPreview && document.body.classList.contains('vmd-in-diff')) event.stopPropagation()
  }, true)
}
