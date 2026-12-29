import * as vscode from 'vscode'
import * as NodePath from 'path'

export interface AddedFile {
  name: string
  base64: string
}

/** The files are written one after the other: two of them must not find the same free name. */
let lastSave: Promise<unknown> = Promise.resolve()

/**
 * Saves the files that the user adds to a text, and returns their paths. A file that is there already
 * is never replaced: the new one gets a number.
 */
export function saveAddedFiles(folder: string, files: AddedFile[]): Promise<string[]> {
  const save = lastSave.then(async () => {
    const paths: string[] = []
    for (const { name, base64 } of files) {
      const path = await findFreePath(folder, name)
      await vscode.workspace.fs.writeFile(vscode.Uri.file(path), Buffer.from(base64, 'base64'))
      paths.push(path)
    }
    return paths
  })
  // A file that cannot be saved does not stop the next ones
  lastSave = save.catch(() => undefined)
  return save
}

async function findFreePath(folder: string, name: string): Promise<string> {
  const { name: base, ext } = NodePath.parse(name)
  let path = NodePath.join(folder, name)
  for (let i = 2; await exists(path); i++) path = NodePath.join(folder, `${base}_${i}${ext}`)
  return path
}

async function exists(path: string): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(path))
    return true
  } catch (error) {
    return false
  }
}
