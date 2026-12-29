# Markdown Editor — A full-featured WYSIWYG editor for markdown

[![badge_title](https://vsmarketplacebadges.dev/version-short/zaaack.markdown-editor.png)](https://marketplace.visualstudio.com/items?itemName=zaaack.markdown-editor) [![](https://vsmarketplacebadges.dev/installs-short/zaaack.markdown-editor.png)](https://marketplace.visualstudio.com/items?itemName=zaaack.markdown-editor) [![](https://vsmarketplacebadges.dev/rating-short/zaaack.markdown-editor.png)](https://marketplace.visualstudio.com/items?itemName=zaaack.markdown-editor)

## Demo

![demo](./demo.gif)

## Features

**Editing**
- What You See Is What You Get (WYSIWYG)
- Three editing modes: instant rendering (**recommended**), WYSIWYG and split view
- Text color and highlight buttons
- Uploaded, pasted or dropped images are saved to the `assets` folder
- Shortcut keys, and a find bar (`ctrl+f` / `cmd+f`)
- Copy as markdown or HTML

**Rendering**
- Markdown extensions
- KaTeX, Mermaid, Graphviz, ECharts, abc.js (notation) and more
- Inline HTML (`<kbd>`, `<sub>`, `<mark>`...), collapsible sections (`<details>`) and progress bars, in the instant rendering and WYSIWYG modes
- The alerts of GitHub (`> [!NOTE]`, `> [!TIP]`...), without changing them in the file: put the cursor on the title to edit the type
- Multiple themes, with the preview themes of [Markdown Preview Enhanced](https://github.com/shd101wyy/markdown-preview-enhanced). By default, the content theme follows VS Code, and the code theme follows the content theme

**Working with VS Code**
- Changes are synced between the text editor and the markdown editor
- Scrolls together with the text and diff views of the same file, and with the markdown previews, see [below](#7-scroll-with-a-markdown-preview)
- Diff view: shows the changes in the rendered text, side by side, see [below](#6-diff-view)
- Line numbers in all modes
- The block where the caret is has a light background and a bar on its left, as the current line of the text editor
- Bars on the left show what changed since the last commit, as in the text editor: green for added, blue for modified, a red triangle where something was deleted. A block with one changed line has a bar along its whole height. Click on a bar to open the diff view on this change. Marks of the same colors on the scrollbar show where the changes are in the whole file. Both follow the `scm.diffDecorations` setting of VS Code
- Extensions of the markdown preview can show something next to the text, such as the review comments of [Sidemark](https://marketplace.visualstudio.com/items?itemName=wictor.mrsf-vscode), see [below](#8-extensions-of-the-markdown-preview)
- Outline of the headings (menu `…` of the toolbar), on the left or on the right: the buttons in its title move it to the other side and close it
- Sticky scroll: the headings of the current section stay at the top, in the instant rendering and WYSIWYG modes
- Opens `.md`, `.markdown` and `.mdc` files
- Long files: their beginning is shown at once, to read it. The text can be edited once the whole file is loaded, when the moving bar under the toolbar goes away

For more usage please see [vditor](https://github.com/Vanessa219/vditor).

## Install

[https://marketplace.visualstudio.com/items?itemName=zaaack.markdown-editor](https://marketplace.visualstudio.com/items?itemName=zaaack.markdown-editor)

## Supported syntax

[demo article](https://ld246.com/guide/markdown)

## Usage

### 1. Command mode in markdown file

- open a markdown file
- type `cmd-shift-p` to enter command mode
- type `markdown-editor: Open with markdown editor`

### 2. Key bindings

- open a markdown file
- type `ctrl+shift+alt+m` for win or `cmd+shift+alt+m` for mac

### 3. Explorer Context menu

- right click on markdown file
- then click `Open with markdown editor`

### 4. Editor title context menu

- right click on a opened markdown file's tab title
- then click `Open with markdown editor`

### 5. Open With... and Set Default Editor

- right click on a markdown file in Explorer
- click `Open With...`
- select `Markdown Editor` to open temporary
- or click `Configure default editor...` and select `Markdown Editor` to set it as default

### 6. Diff view

- open the diff of a markdown file, from the Source Control view for example
- click `Reopen Editor With...` in the menu of the tab, or type it in the command palette
- select `Markdown Editor`, the one that is not marked `Built-in` (VS Code has an editor of the same name, and its preview is `Markdown Preview`)

This is only for the current tab. To open all the diffs of markdown files this way, click `Configure default editor (diff only) for '*.md'...` in the same list and select `Markdown Editor`, or add this to your settings:

```json
"workbench.diffEditorAssociations": {
  "*.md": "markdown-editor.customEditor"
}
```

The files themselves still open in their usual editor.

Both versions are shown side by side, in the same mode. They scroll together, also with a text view of the file beside them, and collapsible sections fold and unfold in both. Click a block of html, code or a formula to see its source: it opens in both too. When the right side is the file itself, it can be edited, and the colors follow what you type. The older version is read-only.

| What you see | What it means |
| --- | --- |
| Pale background with colored words | Only these words changed |
| Full background | The block was added, removed, or nearly all rewritten |
| Pale background only | Words or lines of this block are only in the other side, or a paragraph was split in two, or two were joined |
| Color between two blocks, or a thin line | Empty lines were added or removed there |
| Yellow dashes in the left margin | A part of the change is not visible in the text: url of a link, color, bold... |
| The same, next to the title of a folded section | Something changed inside: unfold it to see what |
| Yellow dashes across the page | Something changed here that is not shown, such as a comment |
| Hatched area | The other side has something here |

The arrows of the toolbar, or `alt+F5` and `shift+alt+F5`, go to the next and previous changes. They stop at the title of a folded section, without unfolding it. Marks on the scrollbar of the right side show where all the changes are: red for what was removed, green for what was added, and both side by side for what was changed. The change where the arrows of this side went is outlined.

The buttons that change how the text is shown (mode, line numbers, wrapping of the table cells, content theme, code theme, preview beside the source) change both sides, and so does `Reset config`. The preview that replaces the editor, and so the colors, is not available in a diff.

The outline is on the outer side: on the left of the older version, on the right of the newer one. It only opens in the version where you ask for it. The gray band between the two versions does not move by itself to make room for it: drag it to give both texts the same width, and double-click it to put it back in the middle.

**The split view (SV mode) comes with no guarantee in a diff.** It can be used, but whole lines are colored, there are no hatched areas, and some of the features above are missing or may not work well. Prefer the instant rendering or WYSIWYG mode.

### 7. Scroll with a markdown preview

- open the file with Markdown Editor, or its diff
- open the preview beside it
- click the button with a rectangle cut by a horizontal line, at the top right of the editor, or type `Toggle scroll sync with the markdown previews` in the command palette

> [!NOTE]
> This is a temporary solution, until VS Code lets the previews follow an editor like this one: see [microsoft/vscode#354842](https://github.com/microsoft/vscode/issues/354842). For now, they only follow the text views.

A small text view opens under the editor, and passes the scrolling on, in both directions. It switches files with the editor, and closes with it. Click the button again to close it.

The previews follow any other text view of the file too, so there is no need for it if one is already visible.

Known limits. This needs VS Code 1.67 or later.

- The two sides are only roughly aligned: VS Code only passes whole lines on, and tables, images and diagrams do not have the same height on both sides.
- It is less stable when you scroll the preview than when you scroll the editor. Some previews tell the line at their top, others the one in their middle, and the editor has to guess which. If it is half a page away, stop for a moment, then scroll the preview a little with the wheel.
- The small text view does not wrap its lines. Another text view of the same file may stop wrapping them too.

### 8. Extensions of the markdown preview

VS Code lets extensions add scripts and styles to its markdown preview. Some of them can run in this editor too, to show something next to the lines. They have to be in the `markdown-editor.previewExtensions` setting, which only has Sidemark by default. To allow another one, add its identifier to your user settings, then open the file again:

```json
"markdown-editor.previewExtensions": ["wictor.mrsf-vscode", "publisher.extension"]
```

The scripts run in a page of their own, which has the place of the lines but not the text: they cannot change what you write. So this only suits the extensions that find what they show from the path of the file, and place it by line number. Those that change how the text looks, or draw diagrams from it, have no effect here.

#### Review comments with Sidemark

[Sidemark](https://marketplace.visualstudio.com/items?itemName=wictor.mrsf-vscode) keeps review comments in a file beside the markdown file. Once it is installed, there is nothing to set.

- **Read:** put the mouse on an icon to read the comment, or click on it to find it in the sidebar of Sidemark. A click on a comment in the sidebar goes to its line, and puts the caret there.
- **Add:** click on the `+` next to a line. To comment on some words, select them, then right click > *Add Comment on Selection*, or press `ctrl+alt+m` then `ctrl+i` (`cmd+alt+m` then `cmd+i` on Mac).

The commented words are outlined in the color of the icon:

| Color | What it means |
| --- | --- |
| Blue | Open comment, or several comments on the same line |
| Green | Resolved comment. If its words are no longer in the file, only the icon is left |
| Orange | Open comment that Sidemark has lost, or whose words are no longer in the file, nor in the older version of a diff: only the icon is left |

In a diff view, comments are shown and added next to the current version. The older version shows them too, if their words were there. This is where to find what a comment was about when its text was rewritten: its words are then only outlined in the older version.

Known limits:

- The sidebar and the comments on a selection need a version of Sidemark that is not released yet: see [MRSF#35](https://github.com/wictorwilen/MRSF/pull/35) and [MRSF#41](https://github.com/wictorwilen/MRSF/pull/41).
- Sidemark still says that a comment is in place when its words were rewritten: see [MRSF#43](https://github.com/wictorwilen/MRSF/issues/43). Until this is fixed, the editor compares the words itself, and the sidebar does not show these comments as lost.

## Settings

All the names start with `markdown-editor.`

| Setting | Default | Description |
| --- | --- | --- |
| `imageSaveFolder` | `assets` | Where to save images, relative to the markdown file. `${projectRoot}/assets` starts from the project root |
| `additionalResourceFolders` | `[]` | Extra folders to load local images from (absolute paths) |
| `useVscodeThemeColor` | `true` | Use the background color of the VS Code theme, when the content theme is "Auto (VS Code)" |
| `showLineNumbers` | `true` | Show the line numbers of the file |
| `previewExtensions` | `["wictor.mrsf-vscode"]` | Extensions of the markdown preview that also run in the editor, see [above](#8-extensions-of-the-markdown-preview). Only in the user settings |
| `syncScroll` | `true` | Scroll together with the text and diff views |
| `previewSyncHeight` | `80` | Height in pixels, with its tab, of the small text view that the markdown previews follow. It is best with a single line of text |
| `stickyScroll` | `auto` | `on`, `off`, or `auto` to follow `editor.stickyScroll.enabled` |
| `defaultOpenOutline` | `false` | Open the outline by default |
| `customCss` | | Your own CSS rules, see below |

### A local image does not show?

The editor only loads local images from the folder of the markdown file, the opened workspace folders, and the `imageSaveFolder` of your user settings. For any other folder, add its absolute path to `markdown-editor.additionalResourceFolders` in your user settings, then reopen the editor.

### Custom CSS (custom layout and vditor personalization)

Edit your settings.json and add

```
"markdown-editor.customCss": "my custom css rules"

// Eg: "markdown-editor.customCss": ".vditor-ir pre.vditor-reset {line-height: 32px;padding-right: calc(100% - 800px) !important; margin-left: 100px;    font-family: system-ui !important;}"
```

## Development

```sh
pnpm install
pnpm run build
pnpm test
```

The editor tests need Chrome, Edge or a Playwright browser, and are skipped without one. Press `F5` in VS Code to try the extension.

## Acknowledgement

- [vscode](https://github.com/microsoft/vscode)
- [vditor](https://github.com/Vanessa219/vditor)


## License

MIT

## Support

If you like this extension make sure to star the repo. I am always looking for new ideas and feedback. In addition, it is possible to [donate via paypal](https://www.paypal.me/zaaack).
