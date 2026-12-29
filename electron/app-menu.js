// @ts-check

const { createTranslator, dictionaries } = require('./i18n');

/**
 * What the renderer reports about the session, so menu items are only enabled when they do
 * something. Comes from the renderer, so it is normalised before use.
 * @typedef {{
 *   hasSession: boolean,
 *   videoCount: number,
 *   markedCount: number,
 *   canDeleteMarked: boolean,
 *   canUndo: boolean,
 *   canRedo: boolean,
 *   undoLabel: string,
 *   redoLabel: string,
 *   canExport: boolean,
 *   canFindDuplicates: boolean,
 *   canPauseProcessing: boolean,
 *   activeVideoCount: number,
 *   canRegenerateThumbnails: boolean,
 *   sortBy: string,
 *   sortOrder: 'asc' | 'desc',
 *   sortOptions: string[],
 *   groupByFolder: boolean,
 *   filtersActive: boolean,
 *   muteAvailable: boolean,
 *   muted: boolean,
 *   isPrivate: boolean,
 *   recentSessions: Array<{ folders: string[], label: string }>,
 *   folders: string[],
 * }} RendererMenuState
 */

/**
 * @typedef {RendererMenuState & {
 *   isDev: boolean,
 *   updatesEnabled: boolean,
 *   processing: boolean,
 *   paused: boolean,
 *   finishAction: 'none' | 'sleep' | 'shutdown',
 *   platform?: string,
 *   locale?: string,
 * }} MenuState
 */

/**
 * @typedef {{
 *   send: (action: string) => void,
 *   setFinishAction: (action: 'none' | 'sleep' | 'shutdown') => void,
 *   setPaused: (paused: boolean) => void,
 *   openReleaseNotes: () => void,
 *   reportProblem: () => void,
 *   openLogFolder: () => void,
 *   openHelpWebsite: () => void,
 *   openSponsors: () => void,
 *   openPayPal: () => void,
 * }} MenuActions
 */

/** @type {RendererMenuState} */
const EMPTY_RENDERER_MENU_STATE = {
  hasSession: false,
  videoCount: 0,
  markedCount: 0,
  canDeleteMarked: false,
  canUndo: false,
  canRedo: false,
  undoLabel: '',
  redoLabel: '',
  canExport: false,
  canFindDuplicates: false,
  canPauseProcessing: false,
  activeVideoCount: 0,
  canRegenerateThumbnails: false,
  sortBy: 'name',
  sortOrder: 'asc',
  sortOptions: ['name'],
  groupByFolder: false,
  filtersActive: false,
  muteAvailable: false,
  muted: false,
  isPrivate: false,
  recentSessions: [],
  folders: [],
};

/** Sort fields the renderer may offer, with their menu labels. */
const SORT_LABELS = {
  name: 'Name',
  size: 'Size',
  duration: 'Duration',
  date: 'Date',
  rating: 'Rating',
  resolution: 'Resolution',
  fps: 'FPS',
  status: 'Status',
  codec: 'Codec',
  bitrate: 'Bitrate',
  type: 'Type',
  folder: 'Folder',
};
/** @param {unknown} value @returns {value is keyof typeof SORT_LABELS} */
const isSortField = (value) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(SORT_LABELS, value);

/** Sort labels per locale; `SORT_LABELS` stays the English map existing callers read. */
const SORT_LABELS_BY_LOCALE = {
  en: SORT_LABELS,
  ja: Object.fromEntries(Object.keys(SORT_LABELS).map((field) => [field, dictionaries.ja[`menu.sort.${field}`] ?? SORT_LABELS[/** @type {keyof typeof SORT_LABELS} */ (field)]])),
};

const MAX_RECENT_SESSIONS = 8;
const MAX_HISTORY_LABEL_LENGTH = 60;

/** The edit Undo or Redo names, such as "Keep · beach.mp4"; a long filename is cut short. */
function historyLabel(/** @type {unknown} */ value) {
  if (typeof value !== 'string') return '';
  const label = value.trim();
  return label.length > MAX_HISTORY_LABEL_LENGTH ? `${label.slice(0, MAX_HISTORY_LABEL_LENGTH - 1)}…` : label;
}

/** @param {unknown} value @returns {string[]} */
function folderList(value) {
  return Array.isArray(value) ? value.filter((folder) => typeof folder === 'string' && folder.length > 0) : [];
}

/**
 * @param {unknown} input
 * @returns {RendererMenuState}
 */
function normalizeRendererMenuState(input) {
  const raw = input && typeof input === 'object' ? /** @type {Record<string, unknown>} */ (input) : {};
  const count = (/** @type {unknown} */ value) => (Number.isFinite(value) && Number(value) > 0 ? Math.floor(Number(value)) : 0);
  return {
    hasSession: raw.hasSession === true,
    videoCount: count(raw.videoCount),
    markedCount: count(raw.markedCount),
    canDeleteMarked: raw.canDeleteMarked === true,
    canUndo: raw.canUndo === true,
    canRedo: raw.canRedo === true,
    undoLabel: historyLabel(raw.undoLabel),
    redoLabel: historyLabel(raw.redoLabel),
    canExport: raw.canExport === true,
    canFindDuplicates: raw.canFindDuplicates === true,
    canPauseProcessing: raw.canPauseProcessing === true,
    activeVideoCount: count(raw.activeVideoCount),
    canRegenerateThumbnails: raw.canRegenerateThumbnails === true,
    sortBy: isSortField(raw.sortBy) ? raw.sortBy : 'name',
    sortOrder: raw.sortOrder === 'desc' ? 'desc' : 'asc',
    sortOptions: Array.isArray(raw.sortOptions) ? raw.sortOptions.filter(isSortField) : ['name'],
    groupByFolder: raw.groupByFolder === true,
    filtersActive: raw.filtersActive === true,
    muteAvailable: raw.muteAvailable === true,
    muted: raw.muted === true,
    isPrivate: raw.isPrivate === true,
    recentSessions: (Array.isArray(raw.recentSessions) ? raw.recentSessions : [])
      .map((/** @type {any} */ entry) => {
        const folders = folderList(entry?.folders);
        const label = typeof entry?.label === 'string' && entry.label.length > 0 ? entry.label : folders[0] ?? '';
        return { folders, label };
      })
      .filter((session) => session.folders.length > 0).slice(0, MAX_RECENT_SESSIONS),
    folders: folderList(raw.folders),
  };
}

/**
 * Electron menu template for the app menu. Items that cannot do anything in the current state are
 * disabled instead of silently doing nothing. Shortcuts the renderer already handles itself, or
 * that the user can rebind, are not registered here.
 *
 * Labels follow `localeOrTranslator` (a resolved locale such as `'ja'`, or a translator from
 * i18n.js); omitted, the menu is English as before. Item ids always keep their English form:
 * the title bar, sidebar and command palette run items by id, so an id must not change with
 * the language.
 *
 * @param {MenuState} state
 * @param {MenuActions} actions
 * @param {string | ((key: string, params?: Record<string, string | number>) => string)} [localeOrTranslator]
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function buildMenuTemplate(state, actions, localeOrTranslator) {
  const t = typeof localeOrTranslator === 'function'
    ? localeOrTranslator
    : createTranslator(localeOrTranslator ?? state.locale);
  const template = buildTemplate(state, actions, t);
  if (/** @type {{ locale?: string }} */ (t).locale === 'en') return template;
  // The same menu in English, only to copy its ids onto the localised items.
  assignEnglishIds(template, buildTemplate(state, actions, createTranslator('en')));
  return template;
}

/**
 * @param {Electron.MenuItemConstructorOptions[]} items
 * @param {Electron.MenuItemConstructorOptions[]} englishItems the same menu built in English
 */
function assignEnglishIds(items, englishItems) {
  items.forEach((item, index) => {
    const english = englishItems[index];
    if (!english) return;
    if (english.id) item.id = english.id;
    if (Array.isArray(item.submenu) && Array.isArray(english.submenu)) assignEnglishIds(item.submenu, english.submenu);
  });
}

/**
 * @param {MenuState} state
 * @param {MenuActions} actions
 * @param {(key: string, params?: Record<string, string | number>) => string} t
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function buildTemplate(state, actions, t) {
  // Disabled submenus still display their labels, so private paths must be omitted entirely.
  if (state.isPrivate) state = { ...state, folders: [], recentSessions: [] };

  const isMac = state.platform === 'darwin';
  /** @type {Electron.MenuItemConstructorOptions[]} */
  const template = [
    ...(isMac ? [macAppMenu(actions, t)] : []),
    fileMenu(state, actions, t),
    // macOS routes Cmd+C/V/X/A in text fields through the Edit menu; without it they do nothing.
    ...(isMac ? [{ role: /** @type {const} */ ('editMenu') }] : []),
    actionsMenu(state, actions, t),
    viewMenu(state, actions, t),
    videoMenu(state, actions, t),
    helpMenu(state, actions, t),
  ];

  const withIds = addCommandIds(template, []);
  return state.isPrivate ? withIds.map((item) => disableForPrivacy(item, t)) : withIds;
}

/** @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function macAppMenu(actions, t) {
  const { send } = actions;
  return {
    label: 'VideoCull',
    submenu: [
      { label: t('menu.about'), click: () => send('open-about') },
      { type: 'separator' },
      { label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: () => send('open-settings') },
      { type: 'separator' },
      { role: 'services' },
      { type: 'separator' },
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      { type: 'separator' },
      { role: 'quit' },
    ],
  };
}

/** The app that shows files: named so the menu reads like the rest of the system. */
function fileManagerName(/** @type {string | undefined} */ platform, /** @type {(key: string) => string} */ t) {
  if (platform === 'darwin') return 'Finder';
  return platform === 'linux' ? t('menu.fileManager') : 'Explorer';
}

/** @param {MenuState} state @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function fileMenu(state, actions, t) {
  const { send } = actions;
  const isMac = state.platform === 'darwin';
  return {
    label: t('menu.file'),
    submenu: [
      { label: t('menu.file.openFolder'), accelerator: 'CmdOrCtrl+O', click: () => send('open-directory') },
      { label: t('menu.file.addFolderToSession'), enabled: state.hasSession, click: () => send('add-folder') },
      removeFromSessionItem(state, send, t),
      openRecentItem(state, send, t),
      { type: 'separator' },
      { label: t('menu.file.rescan'), accelerator: 'F5', enabled: state.hasSession, click: () => send('rescan-directory') },
      revealFolderItem(state, send, t('menu.file.revealFolderIn', { app: fileManagerName(state.platform, t) })),
      { label: t('menu.file.closeSession'), enabled: state.hasSession, click: () => send('close-session') },
      { type: 'separator' },
      { label: t('menu.file.exportReport'), accelerator: 'CmdOrCtrl+Shift+E', enabled: state.canExport, click: () => send('export-report') },
      { type: 'separator' },
      // macOS keeps Settings and Quit in the app menu.
      ...(isMac ? [] : [{ label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: () => send('open-settings') }, { type: /** @type {const} */ ('separator') }]),
      {
        // No shortcut: it discards every review decision, and Ctrl+Shift+R is "hard refresh" muscle memory.
        label: t('menu.file.clearCacheAndReload'),
        enabled: state.hasSession,
        click: () => send('clear-cache'),
      },
      ...(isMac ? [] : [{ type: /** @type {const} */ ('separator') }, { role: /** @type {const} */ ('quit'), label: t('menu.file.exit') }]),
    ],
  };
}

/** @param {MenuState} state @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function actionsMenu(state, actions, t) {
  const { send } = actions;
  return {
    label: t('menu.actions'),
    submenu: [
      {
        label: state.undoLabel ? t('menu.actions.undoWithLabel', { label: escapeMenuLabel(state.undoLabel) }) : t('menu.actions.undo'),
        accelerator: 'CmdOrCtrl+Z',
        enabled: state.canUndo,
        click: () => send('undo'),
      },
      {
        label: state.redoLabel ? t('menu.actions.redoWithLabel', { label: escapeMenuLabel(state.redoLabel) }) : t('menu.actions.redo'),
        accelerator: 'CmdOrCtrl+Shift+Z',
        enabled: state.canRedo,
        click: () => send('redo'),
      },
      // Ctrl+Y is how Windows apps redo; a menu item takes one accelerator, so this hidden twin adds it.
      { label: t('menu.actions.redo'), accelerator: 'CmdOrCtrl+Y', visible: false, enabled: state.canRedo, click: () => send('redo') },
      { type: 'separator' },
      { label: t('menu.actions.findDuplicates'), enabled: state.canFindDuplicates, click: () => send('find-duplicates') },
      { label: t('menu.actions.markShortVideos'), enabled: state.hasSession, click: () => send('mark-short-videos') },
      {
        label: t('menu.actions.pauseProcessing'),
        type: 'checkbox',
        checked: state.paused,
        enabled: state.canPauseProcessing,
        click: (item) => actions.setPaused(item.checked),
      },
      {
        label: t('menu.actions.whenProcessingFinishes'),
        enabled: state.processing,
        submenu: /** @type {const} */ ([['none', 'menu.actions.finishDoNothing'], ['sleep', 'menu.actions.finishSleep'], ['shutdown', 'menu.actions.finishShutDown']]).map(([action, labelKey]) => ({
          label: t(labelKey),
          type: /** @type {const} */ ('radio'),
          checked: state.finishAction === action,
          click: () => actions.setFinishAction(action),
        })),
      },
      { type: 'separator' },
      {
        label: state.markedCount > 0 ? t('menu.actions.deleteMarkedCount', { count: state.markedCount }) : t('menu.actions.deleteMarked'),
        accelerator: 'CmdOrCtrl+Backspace',
        enabled: state.markedCount > 0 && state.canDeleteMarked,
        click: () => send('delete-all'),
      },
    ],
  };
}

/** @param {MenuState} state @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function viewMenu(state, actions, t) {
  const { send } = actions;
  return {
    label: t('menu.view'),
    submenu: [
      { label: t('menu.view.commandPalette'), accelerator: 'CmdOrCtrl+K', click: () => send('open-command-palette') },
      { label: t('menu.view.goToFolder'), accelerator: 'CmdOrCtrl+G', enabled: state.hasSession, click: () => send('go-to-folder') },
      { type: 'separator' },
      {
        label: t('menu.view.sortBy'),
        enabled: state.hasSession,
        submenu: [
          ...state.sortOptions.map((field) => ({
            label: t(`menu.sort.${field}`),
            type: /** @type {const} */ ('radio'),
            checked: state.sortBy === field,
            click: () => send(`sort:${field}`),
          })),
          { type: 'separator' },
          { label: t('menu.view.sortAscending'), type: 'radio', checked: state.sortOrder === 'asc', click: () => send('sort-order:asc') },
          { label: t('menu.view.sortDescending'), type: 'radio', checked: state.sortOrder === 'desc', click: () => send('sort-order:desc') },
        ],
      },
      {
        label: t('menu.view.groupByFolder'),
        type: 'checkbox',
        checked: state.groupByFolder,
        enabled: state.hasSession,
        click: () => send('toggle-group-by-folder'),
      },
      { label: t('menu.view.clearAllFilters'), enabled: state.filtersActive, click: () => send('clear-filters') },
      { type: 'separator' },
      { label: t('menu.view.largerCards'), accelerator: 'CmdOrCtrl+Plus', enabled: state.hasSession, click: () => send('zoom-in') },
      { label: t('menu.view.largerCards'), accelerator: 'CmdOrCtrl+=', visible: false, enabled: state.hasSession, click: () => send('zoom-in') },
      { label: t('menu.view.smallerCards'), accelerator: 'CmdOrCtrl+-', enabled: state.hasSession, click: () => send('zoom-out') },
      { type: 'separator' },
      {
        label: t('menu.view.privacyScreen'),
        type: 'checkbox',
        checked: state.isPrivate,
        // Shift+Esc is handled by the renderer, which also works while the privacy screen is up.
        accelerator: 'Shift+Escape',
        registerAccelerator: false,
        click: () => send('toggle-privacy'),
      },
      ...(state.muteAvailable ? [{
        label: t('menu.view.muteInAppPlayback'),
        type: /** @type {const} */ ('checkbox'),
        checked: state.muted,
        click: () => send('toggle-mute'),
      }] : []),
      { label: t('menu.view.toggleTheme'), click: () => send('toggle-theme') },
      { role: 'togglefullscreen', label: t('menu.view.fullScreen') },
      // Reloading drops the open session and review position, so it is a development tool only.
      ...(state.isDev ? /** @type {Electron.MenuItemConstructorOptions[]} */ ([
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ]) : []),
    ],
  };
}

/** @param {MenuState} state @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function videoMenu(state, actions, t) {
  const { send } = actions;
  return {
    label: t('menu.video'),
    submenu: [
      { label: t('menu.video.playExternally'), accelerator: 'CmdOrCtrl+P', enabled: state.activeVideoCount === 1, click: () => send('play-external') },
      { label: t('menu.video.revealIn', { app: fileManagerName(state.platform, t) }), accelerator: 'CmdOrCtrl+E', enabled: state.activeVideoCount === 1, click: () => send('reveal-video') },
      {
        label: state.activeVideoCount > 1 ? t('menu.video.copyPathsCount', { count: state.activeVideoCount }) : t('menu.video.copyPath'),
        enabled: state.activeVideoCount > 0,
        click: () => send('copy-path'),
      },
      { type: 'separator' },
      {
        label: state.activeVideoCount > 1 ? t('menu.video.regenerateThumbnailsCount', { count: state.activeVideoCount }) : t('menu.video.regenerateThumbnails'),
        enabled: state.activeVideoCount > 0 && state.canRegenerateThumbnails,
        click: () => send('regenerate-thumbnails'),
      },
    ],
  };
}

/** @param {MenuState} state @param {MenuActions} actions @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function helpMenu(state, actions, t) {
  const { send } = actions;
  return {
    label: t('menu.help'),
    submenu: [
      { label: t('menu.help.documentation'), accelerator: 'F1', click: () => send('open-documentation') },
      { label: t('menu.help.onlineHelp'), click: actions.openHelpWebsite },
      { label: t('menu.help.keyboardShortcuts'), click: () => send('show-shortcuts') },
      { type: 'separator' },
      { label: t('menu.help.whatsNew'), click: () => send('show-whats-new') },
      { label: t('menu.help.releaseNotes'), click: actions.openReleaseNotes },
      { label: t('menu.help.reportProblem'), click: actions.reportProblem },
      { label: t('menu.help.openLogFolder'), click: actions.openLogFolder },
      { type: 'separator' },
      ...(state.updatesEnabled ? [{ label: t('menu.help.checkForUpdates'), click: () => send('check-updates') }] : []),
      {
        label: t('menu.help.support'),
        submenu: [
          { label: t('menu.help.githubSponsors'), click: actions.openSponsors },
          { label: t('menu.help.paypal'), click: actions.openPayPal },
        ],
      },
      { label: t('menu.about'), click: () => send('open-about') },
    ],
  };
}

/**
 * With several loaded folders, a submenu lists them.
 * @param {MenuState} state @param {(action: string) => void} send @param {string} label
 * @returns {Electron.MenuItemConstructorOptions}
 */
function revealFolderItem(state, send, label) {
  if (state.folders.length > 1) {
    return {
      label,
      submenu: state.folders.map((folder) => ({
        id: `File > ${label} > ${folder}`,
        label: escapeMenuLabel(folder),
        click: () => send(`reveal-folder:${folder}`),
      })),
    };
  }
  return { label, enabled: state.folders.length === 1, click: () => send(`reveal-folder:${state.folders[0]}`) };
}

/**
 * With several loaded folders, a submenu lists them to unload one; a single folder is closed with
 * Close Session instead.
 * @param {MenuState} state @param {(action: string) => void} send
 * @param {(key: string, params?: Record<string, string | number>) => string} t
 * @returns {Electron.MenuItemConstructorOptions}
 */
function removeFromSessionItem(state, send, t) {
  if (state.folders.length < 2) return { label: t('menu.file.removeFromSession'), enabled: false };
  return {
    label: t('menu.file.removeFromSession'),
    submenu: state.folders.map((folder) => ({
      id: `File > Remove from Session > ${folder}`,
      label: escapeMenuLabel(folder),
      click: () => send(`remove-folder:${folder}`),
    })),
  };
}

/** @param {MenuState} state @param {(action: string) => void} send @param {(key: string, params?: Record<string, string | number>) => string} t @returns {Electron.MenuItemConstructorOptions} */
function openRecentItem(state, send, t) {
  return {
    label: t('menu.file.openRecent'),
    enabled: state.recentSessions.length > 0,
    submenu: state.recentSessions.length > 0
      ? state.recentSessions.map(({ folders, label }) => {
        // `|` cannot appear in a Windows path, so it separates the session's folders.
        const key = folders.join('|');
        return {
          // The full paths: the id made from the label drops "(2)", which would merge "Clips (2)" into "Clips".
          id: `File > Open Recent > ${key}`,
          // Made in the renderer, which knows which folders can be reached.
          label: escapeMenuLabel(label),
          click: () => send(`open-recent:${key}`),
        };
      })
      : [{ label: t('menu.file.noRecentFolders'), enabled: false }],
  };
}

const COMMAND_PALETTE_ID = 'View > Command Palette';

/**
 * Gives every labelled item an id from its menu path, so the command palette can list and run
 * them. Counts such as "(3)" and trailing dots are left out, so the id survives a menu rebuild.
 * @param {Electron.MenuItemConstructorOptions[]} items @param {string[]} parents
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function addCommandIds(items, parents) {
  return items.map((item) => {
    if (!item.label) return item;
    const path = [...parents, item.label.replace(/\s*\(\d+\)/, '').replace(/\.+$/, '').replace(/&&/g, '&')];
    return {
      ...item,
      id: item.id ?? path.join(' > '),
      ...(Array.isArray(item.submenu) ? { submenu: addCommandIds(item.submenu, path) } : {}),
    };
  });
}

/**
 * @typedef {{ id: string, path: string[], accelerator: string | null, enabled: boolean, checked: boolean | null }} AppCommand
 */

/**
 * Every runnable item of a built menu, for the command palette. Items below a disabled submenu are
 * listed as disabled, because the menu would not let the user reach them.
 * @param {Electron.MenuItem[]} items @param {string[]} [parents] @param {boolean} [ancestorsEnabled]
 * @returns {AppCommand[]}
 */
function listCommands(items, parents = [], ancestorsEnabled = true) {
  return items.flatMap((item) => {
    if (item.type === 'separator' || !item.visible || !item.label || !item.id) return [];
    const path = [...parents, item.label.replace(/&&/g, '&')];
    if (item.submenu) return listCommands(item.submenu.items, path, ancestorsEnabled && item.enabled);
    if (item.id === COMMAND_PALETTE_ID) return [];
    return [{
      id: item.id,
      path,
      accelerator: typeof item.accelerator === 'string' ? item.accelerator : null,
      enabled: ancestorsEnabled && item.enabled,
      checked: item.type === 'checkbox' || item.type === 'radio' ? item.checked : null,
    }];
  });
}

/** Only the privacy screen itself, full screen and Exit stay usable behind the privacy screen. */
function disableForPrivacy(/** @type {Electron.MenuItemConstructorOptions} */ item, /** @type {(key: string) => string} */ t) {
  /** @type {Electron.MenuItemConstructorOptions} */
  const copy = { ...item };
  if (Array.isArray(item.submenu)) {
    copy.submenu = item.submenu.map((entry) => disableForPrivacy(entry, t));
    return copy;
  }
  const stays = item.type === 'separator' || item.label === t('menu.view.privacyScreen') || item.role === 'quit' || item.role === 'togglefullscreen';
  if (!stays) copy.enabled = false;
  return copy;
}

/** "&" marks an access key in Windows menu labels, so folder names show it doubled. */
function escapeMenuLabel(/** @type {string} */ label) {
  return label.replace(/&/g, '&&');
}

module.exports = { SORT_LABELS, SORT_LABELS_BY_LOCALE, buildMenuTemplate, listCommands, normalizeRendererMenuState, EMPTY_RENDERER_MENU_STATE };
