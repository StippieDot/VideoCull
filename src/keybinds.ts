import { altKeyName, fileManagerName, isModKeyDown, modKeyName } from './utils';
import { t, type MessageKey } from './i18n';

// ── Keybind data type ──────────────────────────────────────────────
export interface Keybind {
  readonly key: string;    // KeyboardEvent.key, lowercased (e.g. 'k', 'arrowleft', ' ')
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}

// ── Shortcut group / context ───────────────────────────────────────
export type ShortcutGroup = 'Review mode' | 'Global';

// 'playing' / 'not-playing' disambiguates context-dependent keys
// (e.g. ArrowLeft = prev video when not playing, seek -5s when playing)
export type ShortcutContext = 'playing' | 'not-playing';

export type ShortcutSection = 'Navigation' | 'Decisions' | 'Playback' | 'While playing' | 'Folders & search' | 'Videos' | 'App';

export interface ShortcutDef {
  readonly id: KeybindSettingKey;
  readonly description: string;
  readonly group: ShortcutGroup;
  readonly section: ShortcutSection; // how Settings clusters it; group decides which keys may conflict
  readonly context?: ShortcutContext; // undefined = fires regardless of play state
}

export type KeybindSettingKey =
  | 'keyKeep' | 'keyDelete' | 'keySkip' | 'keyReset' | 'keyUndo' | 'keyPlay'
  | 'keyPrevVideo' | 'keyNextVideo' | 'keyEnterPlay' | 'keyExternalPlayer'
  | 'keyNextUndecided'
  | 'keySeekBack' | 'keySeekForward' | 'keySpeedDown' | 'keySpeedUp'
  | 'keyBookmark' | 'keyFavorite' | 'keyRatingUp' | 'keyRatingDown' | 'keyShowHelp'
  | 'keyGlobalMute' | 'keyToggleTheme' | 'keySearch' | 'keyTag';

export const ALL_SHORTCUTS: ShortcutDef[] = [
  { id: 'keyPrevVideo',          get description() { return t('shortcuts.prevVideo'); },            group: 'Review mode', section: 'Navigation', context: 'not-playing' },
  { id: 'keyNextVideo',          get description() { return t('shortcuts.nextVideo'); },                group: 'Review mode', section: 'Navigation', context: 'not-playing' },
  { id: 'keyNextUndecided',      get description() { return t('shortcuts.nextUndecided'); },            group: 'Review mode', section: 'Navigation' },
  { id: 'keyKeep',               get description() { return t('shortcuts.markKeep'); },              group: 'Review mode', section: 'Decisions' },
  { id: 'keyDelete',             get description() { return t('shortcuts.markDelete'); },            group: 'Review mode', section: 'Decisions' },
  { id: 'keySkip',               get description() { return t('shortcuts.skip'); },        group: 'Review mode', section: 'Decisions' },
  { id: 'keyReset',              get description() { return t('shortcuts.resetPending'); },          group: 'Review mode', section: 'Decisions' },
  { id: 'keyUndo',               get description() { return t('shortcuts.undoLast'); },          group: 'Review mode', section: 'Decisions' },
  { id: 'keyFavorite',           get description() { return t('shortcuts.toggleFavorite'); },           group: 'Review mode', section: 'Decisions' },
  { id: 'keyRatingUp',           get description() { return t('shortcuts.ratingUp'); },  group: 'Review mode', section: 'Decisions' },
  { id: 'keyRatingDown',         get description() { return t('shortcuts.ratingDown'); },  group: 'Review mode', section: 'Decisions' },
  { id: 'keyTag',                get description() { return t('shortcuts.tag'); },      group: 'Review mode', section: 'Decisions' },
  { id: 'keyPlay',               get description() { return t('shortcuts.playPause'); },              group: 'Review mode', section: 'Playback' },
  { id: 'keyEnterPlay',          get description() { return t('shortcuts.playBack'); }, group: 'Review mode', section: 'Playback' },
  { id: 'keyExternalPlayer',     get description() { return t('shortcuts.externalPlayer'); },   group: 'Review mode', section: 'Playback' },
  { id: 'keySeekBack',           get description() { return t('shortcuts.rewind'); },            group: 'Review mode', section: 'While playing', context: 'playing' },
  { id: 'keySeekForward',        get description() { return t('shortcuts.forward'); },           group: 'Review mode', section: 'While playing', context: 'playing' },
  { id: 'keySpeedDown',          get description() { return t('shortcuts.speedDown'); },            group: 'Review mode', section: 'While playing', context: 'playing' },
  { id: 'keySpeedUp',            get description() { return t('shortcuts.speedUp'); },            group: 'Review mode', section: 'While playing', context: 'playing' },
  { id: 'keyBookmark',           get description() { return t('shortcuts.bookmark'); }, group: 'Review mode', section: 'While playing', context: 'playing' },
  { id: 'keyShowHelp',           get description() { return t('shortcuts.showHelp'); },   group: 'Global', section: 'App' },
  { id: 'keyGlobalMute',         get description() { return t('shortcuts.globalMute'); },        group: 'Global', section: 'App' },
  { id: 'keyToggleTheme',        get description() { return t('shortcuts.toggleTheme'); },        group: 'Global', section: 'App' },
  { id: 'keySearch',             get description() { return t('shortcuts.search'); },      group: 'Global', section: 'Folders & search' },
];

// Fixed shortcuts that are never configurable (displayed in help only)
export interface FixedShortcut {
  readonly keys: string[];
  readonly description: string;
  readonly group: ShortcutGroup;
  readonly section: ShortcutSection;
  // The player's own key: a configured Review shortcut on it wins, so it is not a conflict.
  readonly playerKey?: boolean;
}

const MOD = modKeyName();
const ALT = altKeyName();

export const FIXED_SHORTCUTS: FixedShortcut[] = [
  { keys: ['Esc'], get description() { return t('shortcuts.fixed.stopPlaying'); }, group: 'Review mode', section: 'Playback' },
  { keys: ['Shift+1-9'], get description() { return t('shortcuts.fixed.tagByNumber'); }, group: 'Review mode', section: 'Decisions' },
  { keys: ['J', 'L'], get description() { return t('shortcuts.fixed.backForward'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['0-9'], get description() { return t('shortcuts.fixed.jumpPercent'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['Home', 'End'], get description() { return t('shortcuts.fixed.jumpStartEnd'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['↑', '↓'], get description() { return t('shortcuts.fixed.volume'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['F'], get description() { return t('shortcuts.fixed.fullscreen'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['I'], get description() { return t('shortcuts.fixed.pictureInPicture'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['Scroll'], get description() { return t('shortcuts.fixed.scrub'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: [`${ALT}+Scroll`], get description() { return t('shortcuts.fixed.scrubFast'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: ['Shift+Scroll'], get description() { return t('shortcuts.fixed.scrubFine'); }, group: 'Review mode', section: 'While playing', playerKey: true },
  { keys: [`${MOD}+,`],          get description() { return t('shortcuts.fixed.openSettings'); },         group: 'Global', section: 'App' },
  { keys: [`${MOD}+O`],          get description() { return t('shortcuts.fixed.openFolder'); },           group: 'Global', section: 'Folders & search' },
  { keys: ['F5'],              get description() { return t('shortcuts.fixed.rescan'); },                group: 'Global', section: 'Folders & search' },
  { keys: [`${MOD}+Shift+E`],    get description() { return t('shortcuts.fixed.exportReport'); },         group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+Z`],          get description() { return t('shortcuts.undoLast'); },      group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+Shift+Z`],    get description() { return t('shortcuts.fixed.redo'); },                  group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+Backspace`],  get description() { return t('shortcuts.fixed.deleteMarked'); },  group: 'Global', section: 'Videos' },
  { keys: [`${MOD}++`, `${MOD}+=`], get description() { return t('shortcuts.fixed.largerCards'); },         group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+-`],          get description() { return t('shortcuts.fixed.smallerCards'); },         group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+E`],         get description() { return t('shortcuts.fixed.revealIn', { fileManager: fileManagerName() }); }, group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+P`],          get description() { return t('shortcuts.fixed.playExternally'); },      group: 'Global', section: 'Videos' },
  { keys: [`${MOD}+K`],          get description() { return t('shortcuts.fixed.findCommand'); }, group: 'Global', section: 'Folders & search' },
  { keys: [`${MOD}+G`],          get description() { return t('shortcuts.fixed.goToFolder'); },          group: 'Global', section: 'Folders & search' },
  { keys: [`${MOD}+L`],          get description() { return t('shortcuts.fixed.focusPath'); },        group: 'Global', section: 'Folders & search' },
  { keys: ['Alt+Left', 'Alt+Right'], get description() { return t('shortcuts.fixed.prevNextFolder'); }, group: 'Global', section: 'Folders & search' },
  { keys: ['F1'],              get description() { return t('shortcuts.fixed.openDocumentation'); },    group: 'Global', section: 'App' },
  { keys: ['F11'],             get description() { return t('shortcuts.fixed.toggleFullscreen'); },     group: 'Global', section: 'App' },
  { keys: ['Shift+Esc'],       get description() { return t('shortcuts.fixed.privacyScreen'); }, group: 'Global', section: 'App' },
];


const SECTION_LABEL_KEYS: Record<ShortcutSection, MessageKey> = {
  Navigation: 'shortcuts.section.navigation',
  Decisions: 'shortcuts.section.decisions',
  Playback: 'shortcuts.section.playback',
  'While playing': 'shortcuts.section.whilePlaying',
  'Folders & search': 'shortcuts.section.foldersSearch',
  Videos: 'shortcuts.section.videos',
  App: 'shortcuts.section.app',
};

const GROUP_LABEL_KEYS: Record<ShortcutGroup, MessageKey> = {
  'Review mode': 'shortcuts.group.reviewMode',
  Global: 'shortcuts.group.global',
};

/** The section heading as shown, in the current language. */
export function shortcutSectionLabel(section: ShortcutSection): string {
  return t(SECTION_LABEL_KEYS[section]);
}

/** The group heading as shown, in the current language. */
export function shortcutGroupLabel(group: ShortcutGroup): string {
  return t(GROUP_LABEL_KEYS[group]);
}

// ── Creation helper ────────────────────────────────────────────────
export function kb(
  key: string,
  mods?: { ctrl?: boolean; shift?: boolean; alt?: boolean }
): Keybind {
  return {
    key: key.toLowerCase(),
    ctrl:  mods?.ctrl  ?? false,
    shift: mods?.shift ?? false,
    alt:   mods?.alt   ?? false,
  };
}

// ── Match a KeyboardEvent against a stored Keybind ─────────────────
// Cmd on macOS stands in for Ctrl, so stored "Ctrl" binds work on every platform.
export function matchesKeybind(event: KeyboardEvent, bind: Keybind): boolean {
  return (
    event.key.toLowerCase() === bind.key &&
    isModKeyDown(event) === bind.ctrl &&
    event.shiftKey === bind.shift &&
    event.altKey   === bind.alt
  );
}

// ── Equality check ─────────────────────────────────────────────────
export function keybindsEqual(a: Keybind, b: Keybind): boolean {
  return a.key === b.key && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
}

// ── Build a Keybind from a KeyboardEvent (for recording) ───────────
// Returns null if only a modifier key was pressed (nothing to record yet).
export function keybindFromEvent(event: KeyboardEvent): Keybind | null {
  if (['control', 'shift', 'alt', 'meta'].includes(event.key.toLowerCase())) return null;
  return {
    key:   event.key.toLowerCase(),
    ctrl:  isModKeyDown(event),
    shift: event.shiftKey,
    alt:   event.altKey,
  };
}

// ── Format a Keybind for display ───────────────────────────────────
export function formatKeybind(bind: Keybind): string {
  const parts: string[] = [];
  if (bind.ctrl)  parts.push(modKeyName());
  if (bind.shift) parts.push('Shift');
  if (bind.alt)   parts.push('Alt');
  parts.push(formatKeyName(bind.key));
  return parts.join('+');
}

function formatKeyName(key: string): string {
  const MAP: Record<string, string> = {
    ' ':           'Space',
    'arrowleft':   '←',
    'arrowright':  '→',
    'arrowup':     '↑',
    'arrowdown':   '↓',
    'enter':       'Enter',
    'backspace':   'Backspace',
    'delete':      'Del',
    'tab':         'Tab',
    'escape':      'Esc',
    '[':           '[',
    ']':           ']',
  };
  return MAP[key] ?? key.toUpperCase();
}

// ── Conflict detection ─────────────────────────────────────────────
// Two shortcuts conflict if they share a keybind and could fire at the same time.
// Shortcuts with different contexts (playing vs not-playing) in the same group do NOT conflict.
/** Fills in the skip length in a shortcut description (`{seek}` is the number of seconds). */
export function describeShortcut(description: string, seekStepSecs: number): string {
  return description.replace('{seek}', String(seekStepSecs));
}

export function findConflict(
  currentId: KeybindSettingKey,
  currentBind: Keybind,
  allBinds: Record<KeybindSettingKey, Keybind>,
  seekStepSecs = 5
): string | null {
  const currentDef = ALL_SHORTCUTS.find((s) => s.id === currentId)!;

  for (const def of ALL_SHORTCUTS) {
    if (def.id === currentId) continue;
    if (!keybindsEqual(currentBind, allBinds[def.id])) continue;

    // Different groups only conflict if one is Global (fires everywhere)
    const sameGroup = def.group === currentDef.group;
    const eitherGlobal = def.group === 'Global' || currentDef.group === 'Global';
    if (!sameGroup && !eitherGlobal) continue;

    // Within the same group: context-separated binds are fine (e.g. ArrowLeft = prev/seek)
    if (sameGroup && def.context && currentDef.context && def.context !== currentDef.context) continue;

    return describeShortcut(def.description, seekStepSecs);
  }

  // Fixed shortcuts are taken by the menu or the window before a configurable binding can fire.
  const pressed = formatKeybind(currentBind).replace('←', 'Left').replace('→', 'Right').toLowerCase();
  const fixed = FIXED_SHORTCUTS.find((shortcut) => (
    !shortcut.playerKey
    && (shortcut.group === 'Global' || shortcut.group === currentDef.group)
    && shortcut.keys.some((keys) => keys.toLowerCase() === pressed)
  ));
  return fixed ? describeShortcut(fixed.description, seekStepSecs) : null;
}
