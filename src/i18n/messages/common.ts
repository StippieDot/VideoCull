// Shared UI words used across areas.
export const en = {
  'common.undo': 'Undo',
  'common.redo': 'Redo',
  'common.merge': 'Merge',
  'common.restore': 'Restore',
  'common.unexpectedError': 'Unexpected error.',
  'common.folderUnavailable': 'Folder unavailable',
  'common.foldersUnavailable': 'Folders unavailable',
} as const;

export const ja: Partial<Record<keyof typeof en, string>> = {
  'common.undo': '元に戻す',
  'common.redo': 'やり直す',
  'common.merge': '統合',
  'common.restore': '復元',
  'common.unexpectedError': '予期しないエラーが発生しました。',
  'common.folderUnavailable': 'フォルダを利用できません',
  'common.foldersUnavailable': 'フォルダを利用できません',
};
