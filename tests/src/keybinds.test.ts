import {
  ALL_SHORTCUTS,
  FIXED_SHORTCUTS,
  describeShortcut,
  findConflict,
  formatKeybind,
  kb,
  keybindFromEvent,
  keybindsEqual,
  matchesKeybind,
  type Keybind,
  type KeybindSettingKey,
} from '../../src/keybinds';
import { DEFAULT_KEYBINDS } from '../../src/keybind-defaults';

function makeEvent(overrides: Partial<KeyboardEvent> & { key: string }): KeyboardEvent {
  return {
    key: overrides.key,
    ctrlKey: overrides.ctrlKey ?? false,
    metaKey: overrides.metaKey ?? false,
    shiftKey: overrides.shiftKey ?? false,
    altKey: overrides.altKey ?? false,
  } as KeyboardEvent;
}

function makeAllBinds(): Record<KeybindSettingKey, Keybind> {
  return Object.fromEntries(
    ALL_SHORTCUTS.map((shortcut) => [shortcut.id, kb(shortcut.id)])
  ) as Record<KeybindSettingKey, Keybind>;
}

describe('kb', () => {
  test('creates normalized keybind objects from mixed-case input', () => {
    expect(kb('K', { ctrl: true, alt: true })).toEqual({
      key: 'k',
      ctrl: true,
      shift: false,
      alt: true,
    });
  });
});

describe('key matching', () => {
  test('matches keyboard events only when the full shortcut matches', () => {
    const bind = kb('ArrowLeft', { ctrl: true });

    expect(matchesKeybind(makeEvent({ key: 'arrowleft', ctrlKey: true }), bind)).toBe(true);
    expect(matchesKeybind(makeEvent({ key: 'arrowleft' }), bind)).toBe(false);
  });

  test('Cmd stands in for Ctrl on macOS only; Super and the Windows key do not', () => {
    const bind = kb('z', { ctrl: true });
    const metaZ = makeEvent({ key: 'z', metaKey: true });
    try {
      vi.stubGlobal('window', { electronAPI: { platform: 'darwin' } });
      expect(matchesKeybind(metaZ, bind)).toBe(true);
      vi.stubGlobal('window', { electronAPI: { platform: 'linux' } });
      expect(matchesKeybind(metaZ, bind)).toBe(false);
      expect(keybindFromEvent(metaZ)?.ctrl).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('treats normalized shortcuts with the same modifiers as equal', () => {
    const bind = kb('ArrowLeft', { ctrl: true });
    expect(keybindsEqual(bind, kb('arrowleft', { ctrl: true }))).toBe(true);
  });

  test('treats missing modifiers as a different shortcut', () => {
    const bind = kb('ArrowLeft', { ctrl: true });
    expect(keybindsEqual(bind, kb('arrowleft'))).toBe(false);
  });
});

describe('keybindFromEvent', () => {
  test('ignores modifier-only keys so users do not save incomplete shortcuts', () => {
    expect(keybindFromEvent(makeEvent({ key: 'Shift', shiftKey: true }))).toBeNull();
  });

  test('captures regular keys together with their active modifiers', () => {
    expect(keybindFromEvent(makeEvent({ key: 'K', ctrlKey: true, altKey: true }))).toEqual({
      key: 'k',
      ctrl: true,
      shift: false,
      alt: true,
    });
  });
});

describe('formatKeybind', () => {
  test('renders whitespace and arrow shortcuts in a user-readable form', () => {
    expect(formatKeybind(kb(' ', { ctrl: true }))).toBe('Ctrl+Space');
    expect(formatKeybind(kb('arrowleft', { shift: true }))).toBe('Shift+\u2190');
  });

  test('renders named navigation keys without losing their label', () => {
    expect(formatKeybind(kb('tab'))).toBe('Tab');
  });
});

describe('findConflict', () => {
  test('allows the same key in separate review contexts when the app treats them as non-conflicting', () => {
    const allBinds = makeAllBinds();
    allBinds.keyPrevVideo = kb('arrowleft');
    allBinds.keySeekBack = kb('arrowleft');

    expect(findConflict('keyPrevVideo', kb('arrowleft'), allBinds)).toBeNull();
  });

  test('blocks global conflicts that would make two shortcuts compete for the same key', () => {
    const allBinds = makeAllBinds();
    allBinds.keyGlobalMute = kb('m');
    allBinds.keyBookmark = kb('m');

    expect(findConflict('keyBookmark', kb('m'), allBinds)).toBe('Toggle global mute');
  });
});

describe('findConflict with fixed shortcuts', () => {
  test('rejects a binding the menu or window already uses', () => {
    const allBinds = makeAllBinds();
    expect(findConflict('keySearch', kb('k', { ctrl: true }), allBinds)).toBe('Find a command, folder or video');
    expect(findConflict('keySearch', kb('o', { ctrl: true }), allBinds)).toBe('Open folder');
    expect(findConflict('keySearch', kb('z', { ctrl: true }), allBinds)).toBe('Undo last action');
    expect(findConflict('keySearch', kb('arrowleft', { alt: true }), allBinds)).toBe('Previous / next folder filter');
  });

  test('a fixed review-only shortcut only conflicts inside review mode', () => {
    const allBinds = makeAllBinds();
    expect(findConflict('keySearch', kb('escape'), allBinds)).toBeNull();
    expect(findConflict('keyKeep', kb('escape'), allBinds)).toBe('Stop playing / Exit review');
  });

  test('no default binding collides with a fixed shortcut', () => {
    const allBinds = makeAllBinds();
    for (const shortcut of ALL_SHORTCUTS) expect(findConflict(shortcut.id, allBinds[shortcut.id], allBinds)).toBeNull();
  });
});

describe('default Review keys', () => {
  test('the favorite and rating keys collide with no other default shortcut', () => {
    expect(DEFAULT_KEYBINDS.keyFavorite).toEqual(kb('v'));
    expect(DEFAULT_KEYBINDS.keyRatingUp).toEqual(kb('='));
    expect(DEFAULT_KEYBINDS.keyRatingDown).toEqual(kb('-'));
    for (const id of ['keyFavorite', 'keyRatingUp', 'keyRatingDown'] as const) {
      expect(findConflict(id, DEFAULT_KEYBINDS[id], DEFAULT_KEYBINDS)).toBeNull();
    }
  });
});

describe('skip length in shortcut texts', () => {
  test('fills in the chosen length for every skip shortcut and leaves other texts alone', () => {
    const skipTexts = [
      ...ALL_SHORTCUTS.filter((s) => s.id === 'keySeekBack' || s.id === 'keySeekForward'),
      ...FIXED_SHORTCUTS.filter((s) => s.playerKey && s.keys.includes('J')),
    ].map((s) => s.description);
    expect(skipTexts).toHaveLength(3);
    expect(skipTexts.map((text) => describeShortcut(text, 15))).toEqual(['Rewind 15s', 'Forward 15s', 'Back / forward 15s']);
    expect(describeShortcut('Toggle global mute', 15)).toBe('Toggle global mute');
  });

  test('a conflict with a skip shortcut names the chosen length', () => {
    const binds = Object.fromEntries(ALL_SHORTCUTS.map((shortcut) => [shortcut.id, kb(shortcut.id)])) as Record<KeybindSettingKey, Keybind>;
    binds.keySeekBack = kb('q');
    binds.keyKeep = kb('q');
    expect(findConflict('keyKeep', kb('q'), binds, 10)).toBe('Rewind 10s');
  });
});

describe('fixed shortcut metadata', () => {
  test('player keys are listed but never block a Review shortcut from using them', () => {
    expect(FIXED_SHORTCUTS.some((shortcut) => shortcut.playerKey && shortcut.keys.includes('F'))).toBe(true);
    const binds = Object.fromEntries(ALL_SHORTCUTS.map((shortcut) => [shortcut.id, kb(shortcut.id)])) as Record<KeybindSettingKey, Keybind>;
    expect(findConflict('keyKeep', kb('f'), binds)).toBeNull();
  });

  test('keeps the help entries needed by the shortcut reference UI', () => {
    expect(FIXED_SHORTCUTS).toEqual(
      expect.arrayContaining([
        { keys: ['Esc'], description: 'Stop playing / Exit review', group: 'Review mode', section: 'Playback' },
        { keys: ['Ctrl+Backspace'], description: 'Delete marked videos', group: 'Global', section: 'Videos' },
        { keys: ['Scroll'], description: 'Scrub timeline over video', group: 'Review mode', section: 'While playing', playerKey: true },
        { keys: ['Alt+Scroll'], description: 'Scrub timeline 4x faster', group: 'Review mode', section: 'While playing', playerKey: true },
        { keys: ['Shift+Scroll'], description: 'Scrub timeline 0.1x (fine)', group: 'Review mode', section: 'While playing', playerKey: true },
      ])
    );
  });
});

describe('shortcut metadata', () => {
  test('lists search as a configurable global shortcut', () => {
    expect(ALL_SHORTCUTS).toEqual(
      expect.arrayContaining([
        { id: 'keySearch', description: 'Search loaded videos', group: 'Global', section: 'Folders & search' },
      ])
    );
  });

  test('lists theme switching as a configurable global shortcut', () => {
    expect(ALL_SHORTCUTS).toEqual(
      expect.arrayContaining([
        { id: 'keyToggleTheme', description: 'Toggle color theme', group: 'Global', section: 'App' },
      ])
    );
  });
});
