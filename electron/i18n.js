// @ts-check

/**
 * Strings the main process shows itself: the application menu, native dialogs, notifications
 * sent to the renderer, and the exported HTML report. The renderer has its own dictionaries
 * (src/i18n); this module mirrors its rules so both sides behave the same way.
 *
 * English is the source of truth: every key exists in the English dictionary, and any key
 * missing from another locale falls back to English. Message text may contain `{name}`
 * placeholders filled from the params argument. A missing key renders as the key itself and
 * a missing param leaves its placeholder in place, so gaps are visible instead of silent.
 *
 * @typedef {'en' | 'ja'} Locale
 * @typedef {'auto' | Locale} LanguageSetting
 * @typedef {Record<string, string | number>} MessageParams
 */

/** @type {Record<string, string>} */
const en = {
  // Shared
  'common.cancel': 'Cancel',

  // Application menu (app-menu.js). Items with an Electron `role` and no explicit label are
  // translated by the OS, so they are not listed here.
  'menu.about': 'About VideoCull',
  'menu.settings': 'Settings...',
  'menu.fileManager': 'File Manager',
  'menu.file': 'File',
  'menu.file.openFolder': 'Open Folder...',
  'menu.file.addFolderToSession': 'Add Folder to Session...',
  'menu.file.removeFromSession': 'Remove from Session',
  'menu.file.openRecent': 'Open Recent',
  'menu.file.noRecentFolders': 'No recent folders',
  'menu.file.rescan': 'Rescan',
  'menu.file.revealFolderIn': 'Reveal Folder in {app}',
  'menu.file.closeSession': 'Close Session',
  'menu.file.exportReport': 'Export Report...',
  'menu.file.clearCacheAndReload': 'Clear Cache and Reload...',
  'menu.file.exit': 'Exit',
  'menu.actions': 'Actions',
  'menu.actions.undo': 'Undo',
  'menu.actions.undoWithLabel': 'Undo {label}',
  'menu.actions.redo': 'Redo',
  'menu.actions.redoWithLabel': 'Redo {label}',
  'menu.actions.findDuplicates': 'Find Duplicates',
  'menu.actions.markShortVideos': 'Mark Short Videos for Deletion...',
  'menu.actions.pauseProcessing': 'Pause Processing',
  'menu.actions.whenProcessingFinishes': 'When Processing Finishes',
  'menu.actions.finishDoNothing': 'Do Nothing',
  'menu.actions.finishSleep': 'Sleep',
  'menu.actions.finishShutDown': 'Shut Down',
  'menu.actions.deleteMarked': 'Delete Marked Videos...',
  'menu.actions.deleteMarkedCount': 'Delete Marked Videos ({count})...',
  'menu.view': 'View',
  'menu.view.commandPalette': 'Command Palette...',
  'menu.view.goToFolder': 'Go to Folder...',
  'menu.view.sortBy': 'Sort By',
  'menu.sort.name': 'Name',
  'menu.sort.size': 'Size',
  'menu.sort.duration': 'Duration',
  'menu.sort.date': 'Date',
  'menu.sort.rating': 'Rating',
  'menu.sort.resolution': 'Resolution',
  'menu.sort.fps': 'FPS',
  'menu.sort.status': 'Status',
  'menu.sort.codec': 'Codec',
  'menu.sort.bitrate': 'Bitrate',
  'menu.sort.type': 'Type',
  'menu.sort.folder': 'Folder',
  'menu.view.sortAscending': 'Ascending',
  'menu.view.sortDescending': 'Descending',
  'menu.view.groupByFolder': 'Group by Folder',
  'menu.view.clearAllFilters': 'Clear All Filters',
  'menu.view.largerCards': 'Larger Cards',
  'menu.view.smallerCards': 'Smaller Cards',
  'menu.view.privacyScreen': 'Privacy Screen',
  'menu.view.muteInAppPlayback': 'Mute In-App Playback',
  'menu.view.toggleTheme': 'Toggle Dark / Light Theme',
  'menu.view.fullScreen': 'Full Screen',
  'menu.video': 'Video',
  'menu.video.playExternally': 'Play Externally',
  'menu.video.revealIn': 'Reveal in {app}',
  'menu.video.copyPath': 'Copy Path',
  'menu.video.copyPathsCount': 'Copy Paths ({count})',
  'menu.video.regenerateThumbnails': 'Regenerate Thumbnails and Metadata',
  'menu.video.regenerateThumbnailsCount': 'Regenerate Thumbnails and Metadata ({count})',
  'menu.help': 'Help',
  'menu.help.documentation': 'Documentation',
  'menu.help.onlineHelp': 'Online Help',
  'menu.help.keyboardShortcuts': 'Keyboard Shortcuts',
  'menu.help.whatsNew': "What's New",
  'menu.help.releaseNotes': 'Release Notes',
  'menu.help.reportProblem': 'Report a Problem...',
  'menu.help.openLogFolder': 'Open Log Folder',
  'menu.help.checkForUpdates': 'Check for Updates...',
  'menu.help.support': 'Support VideoCull',
  'menu.help.githubSponsors': 'GitHub Sponsors',
  'menu.help.paypal': 'PayPal',

  // Startup failure (the error detail itself comes from the thrown error, untranslated)
  'dialog.startupFailed.title': 'VideoCull could not start',

  // Settings recovery, shown before the window exists
  'dialog.settingsUnreadable.title': 'Settings could not be read',
  'dialog.settingsUnreadable.message': 'VideoCull could not read its settings file.',
  'dialog.settingsUnreadable.detailWithBackup': 'Your review decisions are stored in the folder caches and are not affected.\n\nYou can restore the settings from the last successful save, or start with default settings. The unreadable file, and the last good settings if you do not use them, are kept in:\n{path}',
  'dialog.settingsUnreadable.detailNoBackup': 'Your review decisions are stored in the folder caches and are not affected.\n\nNo earlier copy is available, so VideoCull can only start with default settings. The unreadable file is kept in:\n{path}',
  'dialog.settingsUnreadable.restore': 'Restore last good settings',
  'dialog.settingsUnreadable.startWithDefaults': 'Start with defaults',
  'dialog.settingsUnreadable.quit': 'Quit',

  // Notifications shown in the renderer window
  'notification.cacheRebuilt.title': 'Cache rebuilt: {folder}',
  'notification.cacheRebuilt.detail': 'Damaged DB was quarantined; cached decisions there may be missing.',
  'notification.thumbnailsNotSaved.title': 'Some thumbnails were not saved',
  'notification.thumbnailsNotSaved.detail': 'Generated thumbnails remain visible, but some may need to be regenerated after restarting.',

  // Report export
  'dialog.export.saveTitle': 'Export VideoCull Report',
  'dialog.export.filterHtml': 'HTML',
  'dialog.export.scopeTitle': 'Export Report',
  'dialog.export.scopeMessage': 'What do you want to export?',
  'dialog.export.scopeDetail': 'Choose whether to export all loaded videos or only the current filtered selection.',
  'dialog.export.allVideos': 'All videos',
  'dialog.export.filteredSelection': 'Filtered selection',

  // Cache location settings
  'dialog.distributedMode.title': 'Distributed mode is not recommended',
  'dialog.distributedMode.message': 'Are you sure you want to use Distributed cache mode?',
  'dialog.distributedMode.detail': 'Cache is stored in a hidden .videocull folder inside each video folder. Switching back to Centralised or Per-drive later may be impossible without losing cache data if the tracking index is missing or a drive is disconnected.',
  'dialog.distributedMode.confirm': 'I understand, use Distributed',
  'dialog.cacheStorage.title': 'Cache storage changed',
  'dialog.cacheStorage.message': 'How should VideoCull handle existing cache data?',
  'dialog.cacheStorage.detailOne': '{count} known folder cache can be moved to the new location. Choose Start fresh to discard cache and regenerate thumbnails/metadata next scan.',
  'dialog.cacheStorage.detailMany': '{count} known folder caches can be moved to the new location. Choose Start fresh to discard cache and regenerate thumbnails/metadata next scan.',
  'dialog.cacheStorage.migrate': 'Migrate existing cache',
  'dialog.cacheStorage.startFresh': 'Start fresh',

  // Thumbnail settings
  'dialog.thumbnailRebuild.title': 'Thumbnail count changed',
  'dialog.thumbnailRebuild.message': 'Increasing thumbnails per video will rebuild affected thumbnails on the next scan.',
  'dialog.thumbnailRebuild.detailOne': 'Changed from {from} to {to} frames. {count} loaded video already have thumbnails. Video files are not modified.',
  'dialog.thumbnailRebuild.detailMany': 'Changed from {from} to {to} frames. {count} loaded videos already have thumbnails. Video files are not modified.',
  'dialog.thumbnailRebuild.save': 'Save preference',

  // Previous installation removal
  'dialog.legacyInstall.title': 'Remove previous VideoCull installation',
  'dialog.legacyInstall.message': 'Uninstall {name}?',
  'dialog.legacyInstall.detail': 'Your shared VideoCull profile and cache folders will remain. VideoCull does not delete them automatically.',
  'dialog.legacyInstall.openUninstaller': 'Open uninstaller',

  // Error strings returned to the renderer, which displays them as they are
  'error.noLoadedVideosToCompare': 'No loaded videos to compare.',
  'error.noFolderSelected': 'No folder selected.',
  'error.pickFolderOnDrive': 'Pick a folder on {drive}.',
  'error.cannotWriteTo': 'Cannot write to {path}: {error}',

  // Exported HTML report
  'report.title': 'VideoCull Report',
  'report.rootFolder': 'Root',
  'report.folderCount': '{count} folders',
  'report.exported': 'Exported {date}',
  'report.totalVideos': 'Total videos',
  'report.totalSize': 'Total size',
  'report.keptSize': 'Kept size',
  'report.deleteSize': 'Delete size',
  'report.skippedSize': 'Skipped size',
  'report.pendingSize': 'Pending size',
  'report.keep': 'Keep',
  'report.delete': 'Delete',
  'report.skipped': 'Skipped',
  'report.pending': 'Pending',
  'report.filename': 'Filename',
  'report.size': 'Size',
  'report.duration': 'Duration',
  'report.date': 'Date',
  'report.status': 'Status',
  'report.noVideos': 'No videos',
  // Row status values; the stylesheet upper-cases them in English.
  'report.status.keep': 'keep',
  'report.status.delete': 'delete',
  'report.status.skipped': 'skipped',
  'report.status.pending': 'pending',
};

/** @type {Partial<Record<string, string>>} */
const ja = {
  'common.cancel': 'キャンセル',

  'menu.about': 'VideoCullについて',
  'menu.settings': '設定…',
  'menu.fileManager': 'ファイルマネージャー',
  'menu.file': 'ファイル',
  'menu.file.openFolder': 'フォルダを開く…',
  'menu.file.addFolderToSession': 'セッションにフォルダを追加…',
  'menu.file.removeFromSession': 'セッションから外す',
  'menu.file.openRecent': '最近使った項目を開く',
  'menu.file.noRecentFolders': '最近使ったフォルダはありません',
  'menu.file.rescan': '再スキャン',
  'menu.file.revealFolderIn': '{app}でフォルダを表示',
  'menu.file.closeSession': 'セッションを閉じる',
  'menu.file.exportReport': 'レポートをエクスポート…',
  'menu.file.clearCacheAndReload': 'キャッシュを消去して再読み込み…',
  'menu.file.exit': '終了',
  'menu.actions': 'アクション',
  'menu.actions.undo': '元に戻す',
  'menu.actions.undoWithLabel': '{label}を元に戻す',
  'menu.actions.redo': 'やり直す',
  'menu.actions.redoWithLabel': '{label}をやり直す',
  'menu.actions.findDuplicates': '重複を探す',
  'menu.actions.markShortVideos': '短い動画を削除対象にマーク…',
  'menu.actions.pauseProcessing': '処理を一時停止',
  'menu.actions.whenProcessingFinishes': '処理完了時の動作',
  'menu.actions.finishDoNothing': '何もしない',
  'menu.actions.finishSleep': 'スリープ',
  'menu.actions.finishShutDown': 'システム終了',
  'menu.actions.deleteMarked': 'マークした動画を削除…',
  'menu.actions.deleteMarkedCount': 'マークした動画を削除（{count}件）…',
  'menu.view': '表示',
  'menu.view.commandPalette': 'コマンドパレット…',
  'menu.view.goToFolder': 'フォルダへ移動…',
  'menu.view.sortBy': '並び替え',
  'menu.sort.name': '名前',
  'menu.sort.size': 'サイズ',
  'menu.sort.duration': '長さ',
  'menu.sort.date': '日付',
  'menu.sort.rating': '評価',
  'menu.sort.resolution': '解像度',
  'menu.sort.fps': 'FPS',
  'menu.sort.status': 'ステータス',
  'menu.sort.codec': 'コーデック',
  'menu.sort.bitrate': 'ビットレート',
  'menu.sort.type': '種類',
  'menu.sort.folder': 'フォルダ',
  'menu.view.sortAscending': '昇順',
  'menu.view.sortDescending': '降順',
  'menu.view.groupByFolder': 'フォルダでグループ化',
  'menu.view.clearAllFilters': 'すべてのフィルタをクリア',
  'menu.view.largerCards': 'カードを大きく',
  'menu.view.smallerCards': 'カードを小さく',
  'menu.view.privacyScreen': 'プライバシー画面',
  'menu.view.muteInAppPlayback': 'アプリ内再生をミュート',
  'menu.view.toggleTheme': 'ダーク/ライトテーマを切り替え',
  'menu.view.fullScreen': 'フルスクリーン',
  'menu.video': '動画',
  'menu.video.playExternally': '外部プレーヤーで再生',
  'menu.video.revealIn': '{app}で表示',
  'menu.video.copyPath': 'パスをコピー',
  'menu.video.copyPathsCount': 'パスをコピー（{count}件）',
  'menu.video.regenerateThumbnails': 'サムネイルとメタデータを再生成',
  'menu.video.regenerateThumbnailsCount': 'サムネイルとメタデータを再生成（{count}件）',
  'menu.help': 'ヘルプ',
  'menu.help.documentation': 'ドキュメント',
  'menu.help.onlineHelp': 'オンラインヘルプ',
  'menu.help.keyboardShortcuts': 'キーボードショートカット',
  'menu.help.whatsNew': '新着情報',
  'menu.help.releaseNotes': 'リリースノート',
  'menu.help.reportProblem': '問題を報告…',
  'menu.help.openLogFolder': 'ログフォルダを開く',
  'menu.help.checkForUpdates': 'アップデートを確認…',
  'menu.help.support': 'VideoCullを支援',
  'menu.help.githubSponsors': 'GitHub Sponsors',
  'menu.help.paypal': 'PayPal',

  'dialog.startupFailed.title': 'VideoCullを起動できませんでした',

  'dialog.settingsUnreadable.title': '設定を読み取れませんでした',
  'dialog.settingsUnreadable.message': 'VideoCullは設定ファイルを読み取れませんでした。',
  'dialog.settingsUnreadable.detailWithBackup': 'レビューの判定は各フォルダのキャッシュに保存されているため、影響はありません。\n\n最後に正常に保存された設定を復元するか、既定の設定で開始できます。読み取れなかったファイルと、使用しない場合の最後の正常な設定は、次の場所に保管されています:\n{path}',
  'dialog.settingsUnreadable.detailNoBackup': 'レビューの判定は各フォルダのキャッシュに保存されているため、影響はありません。\n\n以前のコピーがないため、既定の設定で開始するしかありません。読み取れなかったファイルは、次の場所に保管されています:\n{path}',
  'dialog.settingsUnreadable.restore': '最後の正常な設定を復元',
  'dialog.settingsUnreadable.startWithDefaults': '既定の設定で開始',
  'dialog.settingsUnreadable.quit': '終了',

  'notification.cacheRebuilt.title': 'キャッシュを再構築しました: {folder}',
  'notification.cacheRebuilt.detail': '破損したデータベースを隔離しました。そのフォルダのキャッシュ済みの判定が一部失われている可能性があります。',
  'notification.thumbnailsNotSaved.title': '一部のサムネイルを保存できませんでした',
  'notification.thumbnailsNotSaved.detail': '生成されたサムネイルは表示されたままですが、再起動後に再生成が必要になる場合があります。',

  'dialog.export.saveTitle': 'VideoCullレポートをエクスポート',
  'dialog.export.filterHtml': 'HTML',
  'dialog.export.scopeTitle': 'レポートをエクスポート',
  'dialog.export.scopeMessage': '何をエクスポートしますか？',
  'dialog.export.scopeDetail': '読み込み済みのすべての動画をエクスポートするか、現在のフィルタで絞り込んだ選択範囲だけをエクスポートするか選んでください。',
  'dialog.export.allVideos': 'すべての動画',
  'dialog.export.filteredSelection': 'フィルタで絞り込んだ選択範囲',

  'dialog.distributedMode.title': '分散モードは推奨されません',
  'dialog.distributedMode.message': '分散キャッシュモードを使用してもよろしいですか？',
  'dialog.distributedMode.detail': 'キャッシュは各動画フォルダ内の隠しフォルダ「.videocull」に保存されます。後で「集中管理」または「ドライブごと」に戻す際、追跡インデックスがない、またはドライブが接続されていないと、キャッシュデータを失わずに戻すことができない場合があります。',
  'dialog.distributedMode.confirm': '理解しました。分散モードを使用します',
  'dialog.cacheStorage.title': 'キャッシュの保存場所が変更されました',
  'dialog.cacheStorage.message': '既存のキャッシュデータをどう扱いますか？',
  'dialog.cacheStorage.detailOne': '既知のフォルダキャッシュ{count}件を新しい場所に移動できます。「最初からやり直す」を選ぶとキャッシュは破棄され、次回スキャン時にサムネイルとメタデータが再生成されます。',
  'dialog.cacheStorage.detailMany': '既知のフォルダキャッシュ{count}件を新しい場所に移動できます。「最初からやり直す」を選ぶとキャッシュは破棄され、次回スキャン時にサムネイルとメタデータが再生成されます。',
  'dialog.cacheStorage.migrate': '既存のキャッシュを移動',
  'dialog.cacheStorage.startFresh': '最初からやり直す',

  'dialog.thumbnailRebuild.title': 'サムネイル数が変更されました',
  'dialog.thumbnailRebuild.message': '動画あたりのサムネイル数を増やすと、次回スキャン時に対象のサムネイルが再構築されます。',
  'dialog.thumbnailRebuild.detailOne': '{from}フレームから{to}フレームに変更されます。読み込み済みの動画{count}件には既にサムネイルがあります。動画ファイルは変更されません。',
  'dialog.thumbnailRebuild.detailMany': '{from}フレームから{to}フレームに変更されます。読み込み済みの動画{count}件には既にサムネイルがあります。動画ファイルは変更されません。',
  'dialog.thumbnailRebuild.save': '設定を保存',

  'dialog.legacyInstall.title': '以前のVideoCullを削除',
  'dialog.legacyInstall.message': '{name}をアンインストールしますか？',
  'dialog.legacyInstall.detail': '共有のVideoCullプロファイルとキャッシュフォルダは残ります。VideoCullが自動で削除することはありません。',
  'dialog.legacyInstall.openUninstaller': 'アンインストーラーを開く',

  'error.noLoadedVideosToCompare': '比較できる読み込み済みの動画がありません。',
  'error.noFolderSelected': 'フォルダが選択されていません。',
  'error.pickFolderOnDrive': '{drive}上のフォルダを選択してください。',
  'error.cannotWriteTo': '{path}に書き込めません: {error}',

  'report.title': 'VideoCullレポート',
  'report.rootFolder': 'ルート',
  'report.folderCount': '{count}個のフォルダ',
  'report.exported': 'エクスポート日時: {date}',
  'report.totalVideos': '動画の総数',
  'report.totalSize': '合計サイズ',
  'report.keptSize': '保持する動画のサイズ',
  'report.deleteSize': '削除する動画のサイズ',
  'report.skippedSize': 'スキップした動画のサイズ',
  'report.pendingSize': '未判定の動画のサイズ',
  'report.keep': '保持',
  'report.delete': '削除',
  'report.skipped': 'スキップ済み',
  'report.pending': '未判定',
  'report.filename': 'ファイル名',
  'report.size': 'サイズ',
  'report.duration': '長さ',
  'report.date': '日付',
  'report.status': 'ステータス',
  'report.noVideos': '動画がありません',
  'report.status.keep': '保持',
  'report.status.delete': '削除',
  'report.status.skipped': 'スキップ済み',
  'report.status.pending': '未判定',
};

/** @type {Record<Locale, Partial<Record<string, string>>>} */
const dictionaries = { en, ja };

/**
 * @param {unknown} value
 * @returns {LanguageSetting} the stored setting, or `auto` for anything unrecognised
 */
function normalizeLanguageSetting(value) {
  return value === 'en' || value === 'ja' ? value : 'auto';
}

/**
 * @param {unknown} setting the stored `language` setting (`auto` follows the system)
 * @param {unknown} [systemLocale] such as Electron's `app.getLocale()`
 * @returns {Locale}
 */
function resolveLocale(setting, systemLocale) {
  const normalized = normalizeLanguageSetting(setting);
  if (normalized !== 'auto') return normalized;
  return typeof systemLocale === 'string' && systemLocale.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

/** @param {string} template @param {MessageParams} [params] */
function interpolate(template, params) {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

/**
 * @param {unknown} locale a resolved locale; anything but `ja` renders English
 * @param {string} key
 * @param {MessageParams} [params]
 * @returns {string}
 */
function translate(locale, key, params) {
  const dictionary = locale === 'ja' ? ja : en;
  return interpolate(dictionary[key] ?? en[key] ?? key, params);
}

/**
 * A translator bound to one locale, for callers that translate many strings at once.
 * The bound locale is on `t.locale` so callers can tell an English menu from a localised one.
 *
 * @param {unknown} locale a resolved locale; anything but `ja` renders English
 * @returns {((key: string, params?: MessageParams) => string) & { locale: Locale }}
 */
function createTranslator(locale) {
  const resolved = locale === 'ja' ? 'ja' : 'en';
  return Object.assign(
    (/** @type {string} */ key, /** @type {MessageParams | undefined} */ params) => translate(resolved, key, params),
    { locale: /** @type {Locale} */ (resolved) },
  );
}

module.exports = {
  dictionaries,
  en,
  ja,
  normalizeLanguageSetting,
  resolveLocale,
  translate,
  t: translate,
  createTranslator,
};
