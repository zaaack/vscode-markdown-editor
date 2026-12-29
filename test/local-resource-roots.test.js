// The webview may only load local files from the folders the editor needs (#132).
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { startExtension, isInside } = require('./helpers/extension-host')

const defaultDocument = '/project/docs/note.md'
const entryPoints = ['explorerMenu', 'shortcut', 'openWith']

// Never needed by the editor, whatever the settings are.
const alwaysBlocked = [
  '/etc/passwd',
  '/home/user/.ssh/id_rsa',
  '/extension/package.json',
]

const cases = [
  {
    name: 'a file opened without a workspace',
    allowed: ['/project/docs/a.png', '/project/docs/assets/a.png'],
    blocked: ['/project/images/a.png', '/project/docs-private/a.png'],
  },
  {
    name: 'a file inside a workspace',
    workspaceFolders: ['/project', '/shared'],
    allowed: ['/project/docs/a.png', '/project/images/a.png', '/shared/a.png'],
    blocked: ['/other/a.png'],
  },
  {
    name: 'a file outside the workspace',
    workspaceFolders: ['/elsewhere'],
    allowed: ['/project/docs/a.png', '/elsewhere/a.png'],
    blocked: ['/project/images/a.png'],
  },
  {
    name: 'a custom image save folder',
    config: { imageSaveFolder: '../images' },
    allowed: ['/project/images/a.png'],
    blocked: ['/project/other/a.png'],
  },
  {
    name: 'an image save folder set by the project, inside the workspace',
    workspaceFolders: ['/project'],
    workspaceConfig: { imageSaveFolder: '../images' },
    allowed: ['/project/images/a.png'],
    blocked: ['/other/a.png'],
  },
  ...['/', '../../..', '/home/user', '${projectRoot}/..'].map((imageSaveFolder) => ({
    name: `an image save folder set by the project, outside the workspace: ${imageSaveFolder}`,
    workspaceFolders: ['/project'],
    workspaceConfig: { imageSaveFolder },
    allowed: ['/project/docs/a.png', '/project/images/a.png'],
    blocked: ['/other/a.png', '/home/user/a.png'],
  })),
  {
    name: 'a user image save folder overridden by the project',
    workspaceFolders: ['/project'],
    config: { imageSaveFolder: '/photos' },
    workspaceConfig: { imageSaveFolder: '/home/user' },
    allowed: ['/project/docs/a.png', '/photos/a.png'],
    blocked: ['/home/user/a.png'],
  },
  {
    name: 'an image save folder that resolves to the disk root',
    config: { imageSaveFolder: '${projectRoot}/' },
    allowed: ['/project/docs/a.png'],
    blocked: ['/other/a.png'],
  },
  {
    name: 'additional folders, ignoring relative paths',
    config: { additionalResourceFolders: [path.resolve('/photos'), 'relative'] },
    allowed: ['/photos/a.png'],
    blocked: [path.resolve('relative', 'a.png')],
  },
  {
    name: 'an image save folder named after the file',
    config: { imageSaveFolder: '/home/user/Pictures/${fileBasenameNoExtension}' },
    allowed: ['/home/user/Pictures/note/a.png'],
    blocked: ['/home/user/a.png', '/home/user/Pictures/other/a.png'],
  },
  // Without their extension, these files are named `.` and `..`
  ...['..md', '...md'].map((fileName) => ({
    name: `an image save folder named after the file ${fileName}`,
    document: `/project/docs/${fileName}`,
    config: { imageSaveFolder: '/home/user/Pictures/${fileBasenameNoExtension}' },
    allowed: [`/home/user/Pictures/${fileName}/a.png`],
    blocked: ['/home/user/a.png', '/home/user/Pictures/other/a.png'],
  })),
]

for (const { name, allowed, blocked, document = defaultDocument, ...options } of cases) {
  for (const entryPoint of entryPoints) {
    test(`${name} (${entryPoint})`, async () => {
      const host = startExtension({ ...options, activeFile: document })
      const panel = await host.open[entryPoint](document)
      const roots = panel.webview.options.localResourceRoots.map((uri) => uri.fsPath)
      const canLoad = (file) =>
        roots.some((root) => isInside(root, path.resolve(file)))

      for (const file of ['/extension/media/dist/main.js', ...allowed]) {
        assert.ok(canLoad(file), `${file} should load, roots: ${roots}`)
      }
      for (const file of [...alwaysBlocked, ...blocked]) {
        assert.ok(!canLoad(file), `${file} should be blocked, roots: ${roots}`)
      }
    })
  }
}
