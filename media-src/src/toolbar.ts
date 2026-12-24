import { t } from "./lang"
import { confirm } from "./utils"
import { colorButton } from "./text-color"
import { goToChange } from "./diff-marks"
import { toggleLineNumbers } from "./line-numbers"
import { helpItems } from "./vditor-texts"

const searchIcon = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>'
const tableWrapIcon = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="M4 19h6v-2H4v2zM20 5H4v2h16V5zm-3 6H4v2h13.25c1.1 0 2 .9 2 2s-.9 2-2 2H15v-2l-3 3 3 3v-2h2c2.21 0 4-1.79 4-4s-1.79-4-4-4z"/></svg>'
const lineNumbersIcon = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="M2 17h2v.5H3v1h1v.5H2v1h3v-4H2v1zm1-9h1V4H2v1h1v3zm-1 3h1.8L2 13.1v.9h3v-1H3.2L5 10.9V10H2v1zm5-6v2h14V5H7zm0 14h14v-2H7v2zm0-6h14v-2H7v2z"/></svg>'
const changeIcon = (path: string) =>
	`<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" width="18" height="18"><path fill="currentColor" d="${path}"/></svg>`
// Tracks whether tables are forced back to vditor's original nowrap/horizontal-scroll
// behavior; defaults to off (i.e. cells wrap, matching VS Code's markdown preview).
let tableWrapDisabled = false

export const toolbar = [
	{
		hotkey: '⌘s',
		name: 'save',
		tipPosition: 's',
		tip: t('save'),
		className: 'save',
		icon:
			'<svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path d="M810.667 938.667H213.333a128 128 0 01-128-128V213.333a128 128 0 01128-128h469.334a42.667 42.667 0 0130.293 12.374L926.293 311.04a42.667 42.667 0 0112.374 30.293v469.334a128 128 0 01-128 128zm-597.334-768a42.667 42.667 0 00-42.666 42.666v597.334a42.667 42.667 0 0042.666 42.666h597.334a42.667 42.667 0 0042.666-42.666v-451.84l-188.16-188.16z"/><path d="M725.333 938.667A42.667 42.667 0 01682.667 896V597.333H341.333V896A42.667 42.667 0 01256 896V554.667A42.667 42.667 0 01298.667 512h426.666A42.667 42.667 0 01768 554.667V896a42.667 42.667 0 01-42.667 42.667zM640 384H298.667A42.667 42.667 0 01256 341.333V128a42.667 42.667 0 0185.333 0v170.667H640A42.667 42.667 0 01640 384z"/></svg>',
		click() {
			vscode.postMessage({
				command: 'save',
				content: vditor.getValue(),
			})
		},
	},

	'emoji',
	'headings',
	'bold',
	'italic',
	'strike',
	colorButton('color'),
	colorButton('highlight'),
	'link',
	'|',
	'list',
	'ordered-list',
	'check',
	'outdent',
	'indent',
	'|',
	'quote',
	'line',
	'code',
	'inline-code',
	'insert-before',
	'insert-after',
	'|',
	'upload',
	'table',
	{
		name: 'table-wrap',
		tipPosition: 's',
		tip: 'Toggle table cell wrapping (on: fits the editor width like the preview; off: original nowrap/horizontal-scroll)',
		icon: tableWrapIcon,
		click(event: MouseEvent & { currentTarget: HTMLElement }) {
			tableWrapDisabled = !tableWrapDisabled
			document.body.classList.toggle('vmd-table-nowrap', tableWrapDisabled)
			event.currentTarget.classList.toggle('vditor-icon--current', tableWrapDisabled)
		},
	},
	'|',
	'undo',
	'redo',
	'|',
	{
		name: 'find',
		tipPosition: 's',
		tip: 'Find (Ctrl+F)',
		icon: searchIcon,
		click() {
			;(window as any).__vmdSearch?.open()
		},
	},
	// Only shown in a diff
	{
		name: 'previous-change',
		tipPosition: 's',
		tip: t('previousChange') + ' (Shift+Alt+F5)',
		icon: changeIcon('M11 20V7.8l-5.6 5.6L4 12l8-8 8 8-1.4 1.4L13 7.8V20z'),
		click: () => goToChange(-1),
	},
	{
		name: 'next-change',
		tipPosition: 's',
		tip: t('nextChange') + ' (Alt+F5)',
		icon: changeIcon('M13 4v12.2l5.6-5.6L20 12l-8 8-8-8 1.4-1.4 5.6 5.6V4z'),
		click: () => goToChange(1),
	},
	{
		name: 'line-numbers',
		tipPosition: 's',
		tip: t('lineNumbers'),
		icon: lineNumbersIcon,
		click: toggleLineNumbers,
	},
	'|',
	{ name: 'edit-mode', tipPosition: 'e', },
	{
		name: 'more',
		tipPosition: 'e',
		toolbar: [
			'both',
			'code-theme',
			'content-theme',
			'outline',
			'preview',
			{
				name: 'copy-markdown',
				icon: t('copyMarkdown'),
				async click() {
					try {
						await navigator.clipboard.writeText(vditor.getValue())
						vscode.postMessage({
							command: 'info',
							content: 'Copy Markdown successfully!',
						})
					} catch (error) {
						vscode.postMessage({
							command: 'error',
							content: `Copy Markdown failed! ${error.message}`,
						})
					}
				},
			},
			{
				name: 'copy-html',
				icon: t('copyHtml'),
				async click() {
					try {
						await navigator.clipboard.writeText(vditor.getHTML())
						vscode.postMessage({
							command: 'info',
							content: 'Copy HTML successfully!',
						})
					} catch (error) {
						vscode.postMessage({
							command: 'error',
							content: `Copy HTML failed! ${error.message}`,
						})
					}
				},
			},
			{
				name: 'reset-config',
				icon: t('resetConfig'),
				async click() {
					confirm(t('resetConfirm'), async () => {
						try {
							await vscode.postMessage({
								command: 'reset-config',
							})
							await vscode.postMessage({
								command: 'ready',
							})
							vscode.postMessage({
								command: 'info',
								content: 'Reset config successfully!',
							})
						} catch (error) {
							vscode.postMessage({
								command: 'error',
								content: 'Reset config failed!',
							})
						}
					})
				},
			},
			'devtools',
			...helpItems,
		],
	},
].map((it: any) => {
	if (typeof it === 'string') {
		it = { name: it }
	}
	it.tipPosition = it.tipPosition || 's'
	return it
})
