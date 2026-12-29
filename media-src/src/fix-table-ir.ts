/**
 * ir 模式下支持 table 编辑
 */
import { keyboard } from '@testing-library/user-event/dist/keyboard'
import $ from 'jquery'

import { updateHotkeyTip } from 'vditor/src/ts/util/compatibility'
import { lang } from './lang'

export const tablePanelId = 'fix-table-ir-wrapper'
let disableVscodeHotkeys = false
export function fixTableIr() {
  const eventRoot = vditor.vditor.ir.element

  function insertTablePanel() {
    let tablePanel = eventRoot.querySelector<HTMLDivElement>(`#${tablePanelId}`)
    if (!tablePanel) {
      const i18n: any = window.VditorI18n || {}
      tablePanel = document.createElement('div')
      tablePanel.id = tablePanelId
      eventRoot.appendChild(tablePanel)
      tablePanel.innerHTML = `<div
    class="vditor-panel vditor-panel--none vditor-panel-ir"
    data-top="73"
    style="left: 35px; top: 73px;display:none"
  >
   <button
      type="button"
      aria-label="${i18n.alignLeft}<${updateHotkeyTip('⇧⌘L')}>"
      data-type="left"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__ne vditor-icon--current"
    >
      <svg><use xlink:href="#vditor-icon-align-left"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.alignCenter}<${updateHotkeyTip('⇧⌘C')}>"
      data-type="center"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__ne"
    >
      <svg><use xlink:href="#vditor-icon-align-center"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.alignRight}<${updateHotkeyTip('⇧⌘R')}>"
      data-type="right"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__ne"
    >
      <svg><use xlink:href="#vditor-icon-align-right"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.insertRowAbove}<${updateHotkeyTip('⇧⌘F')}>"
      data-type="insertRowA"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__ne"
    >
      <svg><use xlink:href="#vditor-icon-insert-rowb"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.insertRowBelow}<${updateHotkeyTip('⌘=')}>"
      data-type="insertRowB"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__n"
    >
      <svg><use xlink:href="#vditor-icon-insert-row"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.insertColumnLeft}<${updateHotkeyTip('⇧⌘G')}>"
      data-type="insertColumnL"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__n"
    >
      <svg><use xlink:href="#vditor-icon-insert-columnb"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n.insertColumnRight}<${updateHotkeyTip('⇧⌘=')}>"
      data-type="insertColumnR"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__n"
    >
      <svg><use xlink:href="#vditor-icon-insert-column"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n['delete-row']}<${updateHotkeyTip('⌘-')}>"
      data-type="deleteRow"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__n"
    >
      <svg><use xlink:href="#vditor-icon-delete-row"></use></svg></button
    ><button
      type="button"
      aria-label="${i18n['delete-column']}<${updateHotkeyTip('⇧⌘-')}>"
      data-type="deleteColumn"
      class="vditor-icon vditor-tooltipped vditor-tooltipped__n"
    >
      <svg><use xlink:href="#vditor-icon-delete-column"></use></svg></button
    >
  </div>
  `
      $(tablePanel).on('click', '.vditor-icon', (e) => {
        let type = $(e.target).attr('data-type')
        const handleMap = {
          left: [
            '{ctrl}{shift}l{/shift}{/ctrl}',
            '{meta}{shift}l{/shift}{/meta}',
          ],
          center: [
            '{ctrl}{shift}c{/shift}{/ctrl}',
            '{meta}{shift}c{/shift}{/meta}',
          ],
          right: [
            '{ctrl}{shift}r{/shift}{/ctrl}',
            '{meta}{shift}r{/shift}{/meta}',
          ],
          insertRowA: [
            '{ctrl}{shift}f{/shift}{/ctrl}',
            '{meta}{shift}f{/shift}{/meta}',
          ],
          insertRowB: ['{ctrl}={/ctrl}', '{meta}={/meta}'],
          deleteRow: ['{ctrl}-{/ctrl}', '{meta}-{/meta}'],
          insertColumnL: [
            '{ctrl}{shift}g{/shift}{/ctrl}',
            '{meta}{shift}g{/shift}{/meta}',
          ],
          insertColumnR: [
            '{ctrl}{shift}+{/shift}{/ctrl}',
            '{meta}{shift}={/shift}{/meta}',
          ],
          deleteColumn: [
            '{ctrl}{shift}_{/shift}{/ctrl}',
            '{meta}{shift}-{/shift}{/meta}',
          ], // 有的是+ 有的是=; -/_ 都是为了fix不同平 bug
        }
        let k =
          handleMap[type][
            navigator.platform.toLowerCase().includes('mac') ? 1 : 0
          ]
        disableVscodeHotkeys = true
        Promise.resolve(
          keyboard(k, {
            document: {
              body: eventRoot,
            } as any,
          })
        ).finally(() => {
          disableVscodeHotkeys = false
        })
        e.stopPropagation()
      })
    }
    tablePanel = tablePanel.children[0] as HTMLDivElement
    return tablePanel
  }

  eventRoot.addEventListener('click', (e) => {
    if (vditor.getCurrentMode() !== 'ir') return
    const tablePanel = insertTablePanel()
    let clickEl = window.getSelection().anchorNode.parentElement
    if (['TD', 'TH', 'TR'].includes(clickEl.tagName)) {
      if (tablePanel.style.display !== 'block') {
        tablePanel.style.display = 'block'
      }
      const tableEl = clickEl.closest('table') || clickEl
      const tableRect = tableEl.getBoundingClientRect()
      const rootRect = eventRoot.getBoundingClientRect()
      const aboveTop = tableRect.top - rootRect.top - 25
      let topOffset = aboveTop
      if (aboveTop < 4) {
        const firstRow = tableEl.querySelector('tr')
        const firstRowBottom = firstRow
          ? firstRow.getBoundingClientRect().bottom - rootRect.top + 4
          : tableRect.bottom - rootRect.top + 4
        // Keep the panel in one consistent spot per table (below row 1 when
        // at the top edge, or pinned inside the viewport if scrolled past row 1).
        topOffset = firstRowBottom >= 4 ? firstRowBottom : 4
      }
      tablePanel.style.top = topOffset + eventRoot.scrollTop + 'px'
      // Keep tooltips inside the viewport: left buttons extend right (__ne/__se)
      // and flip downward (__s/__se) when the panel sits near the top edge.
      const flipSouth = topOffset < 35
      tablePanel.querySelectorAll('.vditor-tooltipped').forEach((btn, idx) => {
        const dir = `${flipSouth ? 's' : 'n'}${idx < 4 ? 'e' : ''}`
        btn.classList.remove(
          'vditor-tooltipped__n',
          'vditor-tooltipped__ne',
          'vditor-tooltipped__s',
          'vditor-tooltipped__se'
        )
        btn.classList.add(`vditor-tooltipped__${dir}`)
      })
    } else {
      if (tablePanel.style.display !== 'none') {
        tablePanel.style.display = 'none'
      }
    }
  })
  // don't bubble keyboardEvent to vscode when trigger vditor table hot keys, prevent hotkey conflicts with vscode
  let stopEvent = (e: KeyboardEvent) => {
    if (disableVscodeHotkeys) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  eventRoot.addEventListener('keydown', stopEvent)
  eventRoot.addEventListener('keyup', stopEvent)
}
