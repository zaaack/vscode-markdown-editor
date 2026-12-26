import * as vscode from 'vscode'

const viewType = 'markdown-editor.customEditor'
let told: string | undefined

/**
 * Tells the sidebar of Sidemark which file the active diff shows, or that there is none: VS Code
 * does not. See https://github.com/microsoft/vscode/issues/271526
 */
export function tellSidemark(uri?: vscode.Uri) {
  const name = uri?.toString()
  if (name === told) return
  told = name
  vscode.commands.executeCommand('mrsf.setActiveDocument', ...(uri ? [uri, viewType] : []))
    // Not installed
    .then(undefined, () => {
      if (told === name) told = undefined
    })
}
