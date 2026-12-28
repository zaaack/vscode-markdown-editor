/**
 * Vditor has texts written in Chinese in its code, shown whatever the language is: the tips of
 * two buttons of the preview, and the content of "Info" and "Help". Outside Chinese, those
 * buttons are left out and the two windows are replaced by English ones.
 * See https://github.com/Vanessa219/vditor/issues/1960
 */
import { lang, t } from './lang'

const isChinese = lang === 'zh_CN'

/** The last two copy the text for WeChat and Zhihu, which are Chinese platforms. */
export const previewActions = ['desktop', 'tablet', 'mobile', ...(isChinese ? ['mp-wechat', 'zhihu'] : [])]

const link = (url: string, text: string) => `<li><a href="${url}" target="_blank">${text}</a></li>`

const list = (title: string, items: string[]) =>
  `<div style="flex: 1;margin: 14px 0"><div>${title}</div><ul style="list-style: none">${items.join('')}</ul></div>`

const show = (content: string) =>
  vditor.vditor.tip.show(
    `<div style="font-size: 14px;line-height: 22px;min-width: 300px;max-width: 520px;display: flex">${content}</div>`,
    0
  )

const about = () =>
  show(
    list('This editor is built on Vditor, a Markdown editor for the browser.', [
      link('https://github.com/Vanessa219/vditor', 'Vditor on GitHub'),
      '<li>License: MIT</li>',
      `<li>Version: Vditor v${vditor.version} / Lute v${(window as any).Lute.Version}</li>`,
    ])
  )

const help = () =>
  show(
    list('Markdown guide', [
      link('https://www.markdownguide.org/cheat-sheet/', 'Cheat sheet'),
      link('https://www.markdownguide.org/basic-syntax/', 'Basic syntax'),
      link('https://www.markdownguide.org/extended-syntax/', 'Extended syntax'),
    ]) +
      list('Support', [
        link('https://github.com/zaaack/vscode-markdown-editor/issues', 'Issues of this extension'),
        link('https://github.com/Vanessa219/vditor/issues', 'Issues of Vditor'),
      ])
  )

/** For the "more" menu. Vditor's own items are "info" and "help": the names must differ. */
export const helpItems = isChinese
  ? ['info', 'help']
  : [
      { name: 'about-editor', icon: t('info'), click: about },
      { name: 'markdown-help', icon: t('help'), click: help },
    ]
