const Langs = {
  en_US: {
    save: 'Save',
    copyMarkdown: 'Copy Markdown',
    copyHtml: 'Copy HTML',
    resetConfig: 'Reset config',
    resetConfirm: "Are you sure to reset the markdown-editor's config?",
    textColor: 'Text color',
    textHighlight: 'Highlight',
    otherColor: 'Other color…',
    removeColor: 'Remove the color',
    removeHighlight: 'Remove the highlight',
    lineNumbers: 'Line numbers',
    previousChange: 'Previous change',
    nextChange: 'Next change',
    openChange: 'Show this change in the diff view',
    outlineSide: 'Move the outline to the other side',
    closeOutline: 'Close the outline',
    info: 'Info',
    help: 'Help',
  },
  ja_JP: {
    save: '保存する',
    textColor: '文字色',
    textHighlight: 'ハイライト',
    otherColor: 'その他の色…',
    removeColor: '文字色を解除',
    removeHighlight: 'ハイライトを解除',
    lineNumbers: '行番号',
    previousChange: '前の変更',
    nextChange: '次の変更',
    openChange: 'この変更を差分ビューで表示',
    outlineSide: 'アウトラインを反対側に移動',
    closeOutline: 'アウトラインを閉じる',
    info: '情報',
    help: 'ヘルプ',
  },
  ko_KR: {
    save: '저장',
    textColor: '글자 색',
    textHighlight: '강조 표시',
    otherColor: '다른 색…',
    removeColor: '글자 색 제거',
    removeHighlight: '강조 표시 제거',
    lineNumbers: '줄 번호',
    previousChange: '이전 변경',
    nextChange: '다음 변경',
    openChange: '이 변경을 비교 보기에서 표시',
    outlineSide: '개요를 반대쪽으로 이동',
    closeOutline: '개요 닫기',
    info: '정보',
    help: '도움말',
  },
  zh_CN: {
    save: '保存',
    copyMarkdown: '复制 Markdown',
    copyHtml: '复制 HTML',
    resetConfig: '重置配置',
    resetConfirm: '确定要重置 markdown-editor 的配置么?',
    textColor: '文字颜色',
    textHighlight: '高亮',
    otherColor: '其他颜色…',
    removeColor: '清除文字颜色',
    removeHighlight: '清除高亮',
    lineNumbers: '行号',
    previousChange: '上一处更改',
    nextChange: '下一处更改',
    openChange: '在差异视图中显示此更改',
    outlineSide: '将大纲移到另一侧',
    closeOutline: '关闭大纲',
  },
}

export const lang = (() => {
  let l: any = navigator.language.replace('-', '_')
  if (!Langs[l]) {
    l = 'en_US'
  }
  return l
})()

export function t(msg: string) {
  return (Langs[lang] && Langs[lang][msg]) || Langs.en_US[msg]
}
