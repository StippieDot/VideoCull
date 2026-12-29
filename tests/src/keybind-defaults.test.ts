import {
  DEFAULT_DUPLICATE_SETTINGS,
  DEFAULT_FEATURES,
  DEFAULT_KEYBINDS,
  migrateSettings,
} from '../../src/keybind-defaults';

describe('migrateSettings', () => {
  test('keeps legacy string shortcuts usable by converting them to keybind objects', () => {
    const migrated = migrateSettings({
      keyKeep: 'K',
      keyDelete: '',
    });

    expect(migrated.keyKeep).toEqual({ key: 'k', ctrl: false, shift: false, alt: false });
    expect(migrated.keyDelete).toEqual({ key: 'k', ctrl: false, shift: false, alt: false });
  });

  test('restores the default help shortcut when legacy modifiers would make it unreachable', () => {
    const migrated = migrateSettings({
      keyShowHelp: { key: '?', ctrl: false, shift: false, alt: false },
    });

    expect(migrated.keyShowHelp).toEqual(DEFAULT_KEYBINDS.keyShowHelp);
  });

  test('adds a configurable default search shortcut for existing settings', () => {
    const migrated = migrateSettings({});

    expect(DEFAULT_KEYBINDS.keySearch).toEqual({ key: 'f', ctrl: true, shift: false, alt: false });
    expect(migrated.keySearch).toEqual(DEFAULT_KEYBINDS.keySearch);
  });

  test('adds a configurable theme shortcut for existing settings', () => {
    const migrated = migrateSettings({});

    expect(DEFAULT_KEYBINDS.keyToggleTheme).toEqual({ key: 'l', ctrl: true, shift: true, alt: false });
    expect(migrated.keyToggleTheme).toEqual(DEFAULT_KEYBINDS.keyToggleTheme);
  });

  test('preserves supported themes and falls back to dark for invalid values', () => {
    expect(migrateSettings({ theme: 'light' }).theme).toBe('light');
    expect(migrateSettings({ theme: 'dark' }).theme).toBe('dark');
    expect(migrateSettings({ theme: 'system' }).theme).toBe('dark');
    expect(migrateSettings({}).theme).toBe('dark');
  });

  test('falls back to safe defaults for malformed feature and cache settings', () => {
    const migrated = migrateSettings({
      autoPruneMissingSubfolderCache: 'yes',
      removeEmptyFoldersAfterDelete: 'yes',
      features: {
        ratings: false,
        codecBadges: false,
        compatibilityCheck: false,
        globalMute: false,
        nextUndecided: false,
      },
      cacheLocation: 'unknown',
      centralCachePath: 123,
      perDriveCachePaths: [],
      recentSessions: 'broken',
      lastSession: { folders: [] },
      reopenLastSession: 'yes',
      followLinks: 'yes',
      autoUpdates: null,
      globalMute: 'no',
      hardwareAccel: undefined,
      keepReviewControlsVisible: 'yes',
    });

    expect(migrated.features).toEqual({
      ...DEFAULT_FEATURES,
      ratings: false,
    });
    expect(migrated.cacheLocation).toBe('centralised');
    expect(migrated.centralCachePath).toBeNull();
    expect(migrated.perDriveCachePaths).toEqual({});
    expect(migrated.autoPruneMissingSubfolderCache).toBe(false);
    expect(migrated.removeEmptyFoldersAfterDelete).toBe(false);
    expect(migrated.recentSessions).toEqual([]);
    expect(migrated.lastSession).toBeNull();
    expect(migrated.reopenLastSession).toBe(false);
    expect(migrated.followLinks).toBe(false);
    expect(migrated.autoUpdates).toBe(true);
    expect(migrated.globalMute).toBe(false);
    expect(migrated.hardwareAccel).toBe(false);
    expect(migrated.keepReviewControlsVisible).toBe(false);
  });

  test('turns each recent folder of older settings into a one-folder session and keeps the old keys', () => {
    const migrated = migrateSettings({
      recentDirectories: ['D:\\Trips', 'E:\\Clips', 7],
      recentDirectoryTimestamps: { 'D:\\Trips': 200, 'E:\\Clips': 'later' },
    }) as Record<string, unknown>;

    expect(migrated.recentSessions).toEqual([
      { folders: ['D:\\Trips'], includeSubfolders: true, openedAt: 200 },
      { folders: ['E:\\Clips'], includeSubfolders: true, openedAt: 0 },
    ]);
    expect(migrated.lastSession).toBeNull();
    // Older versions still read these.
    expect(migrated.recentDirectories).toEqual(['D:\\Trips', 'E:\\Clips', 7]);
  });

  test('keeps saved sessions once they exist, even when old recent folders are still in the file', () => {
    const migrated = migrateSettings({
      recentDirectories: ['D:\\Old'],
      recentSessions: [{ folders: ['D:\\A', 'E:\\B'], includeSubfolders: false, openedAt: 5 }, { folders: [] }],
      lastSession: { folders: ['D:\\A', 'E:\\B'], includeSubfolders: false },
      reopenLastSession: false,
    });

    expect(migrated.recentSessions).toEqual([{ folders: ['D:\\A', 'E:\\B'], includeSubfolders: false, openedAt: 5 }]);
    expect(migrated.lastSession).toEqual({ folders: ['D:\\A', 'E:\\B'], includeSubfolders: false });
    expect(migrated.reopenLastSession).toBe(false);
  });

  test('preserves an explicit persistent review-controls preference', () => {
    expect(migrateSettings({ keepReviewControlsVisible: true }).keepReviewControlsVisible).toBe(true);
    expect(migrateSettings({ keepReviewControlsVisible: false }).keepReviewControlsVisible).toBe(false);
  });

  test('preserves wheelSeek boolean and clamps/rounds wheelSeekSensitivity', () => {
    expect(migrateSettings({ wheelSeek: true }).wheelSeek).toBe(true);
    expect(migrateSettings({ wheelSeek: false }).wheelSeek).toBe(false);
    for (const invalid of ['yes', 0, null, undefined]) {
      expect(migrateSettings({ wheelSeek: invalid }).wheelSeek).toBe(true);
    }
    expect(migrateSettings({}).wheelSeek).toBe(true);

    expect(migrateSettings({ wheelSeekSensitivity: 2 }).wheelSeekSensitivity).toBe(2);
    expect(migrateSettings({ wheelSeekSensitivity: 1.3 }).wheelSeekSensitivity).toBe(1.25);
    expect(migrateSettings({ wheelSeekSensitivity: 0.1 }).wheelSeekSensitivity).toBe(0.25);
    expect(migrateSettings({ wheelSeekSensitivity: 10 }).wheelSeekSensitivity).toBe(4);
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined]) {
      expect(migrateSettings({ wheelSeekSensitivity: invalid }).wheelSeekSensitivity).toBe(1);
    }
    expect(migrateSettings({}).wheelSeekSensitivity).toBe(1);
    expect(migrateSettings({}).wheelSeekReversed).toBe(false);
    expect(migrateSettings({ wheelSeekReversed: 'yes' }).wheelSeekReversed).toBe(false);
    expect(migrateSettings({ wheelSeekReversed: true }).wheelSeekReversed).toBe(true);
  });

  test('preserves loopPlayback boolean and falls back to false for anything else', () => {
    expect(migrateSettings({ loopPlayback: true }).loopPlayback).toBe(true);
    expect(migrateSettings({ loopPlayback: false }).loopPlayback).toBe(false);
    for (const invalid of ['yes', 1, null, undefined]) {
      expect(migrateSettings({ loopPlayback: invalid }).loopPlayback).toBe(false);
    }
    expect(migrateSettings({}).loopPlayback).toBe(false);
  });

  test('keeps a preset skip length and falls back to 5 seconds for anything else', () => {
    for (const secs of [2, 5, 10, 15, 30]) {
      expect(migrateSettings({ seekStepSecs: secs }).seekStepSecs).toBe(secs);
    }
    for (const invalid of [0, 7, -5, '10', null, undefined, Number.NaN]) {
      expect(migrateSettings({ seekStepSecs: invalid }).seekStepSecs).toBe(5);
    }
    expect(migrateSettings({}).seekStepSecs).toBe(5);
  });

  test('preserves explicit empty-folder cleanup preference', () => {
    expect(migrateSettings({ removeEmptyFoldersAfterDelete: true }).removeEmptyFoldersAfterDelete).toBe(true);
    expect(migrateSettings({ removeEmptyFoldersAfterDelete: false }).removeEmptyFoldersAfterDelete).toBe(false);
    expect(migrateSettings({ rescanAfterDelete: true }).rescanAfterDelete).toBe(true);
    expect(migrateSettings({ rescanAfterDelete: 'yes' }).rescanAfterDelete).toBe(false);
    expect(migrateSettings({}).alwaysPlayExternally).toBe(false);
    expect(migrateSettings({ alwaysPlayExternally: 'yes' }).alwaysPlayExternally).toBe(false);
    expect(migrateSettings({ alwaysPlayExternally: true }).alwaysPlayExternally).toBe(true);
  });

  test('switches existing visual duplicate settings to pHash once', () => {
    const migrated = migrateSettings({ duplicates: { comparisonMode: 'visual', finalSimilarityThreshold: 92 } });

    expect(migrated.duplicates?.comparisonMode).toBe('phash');
    expect(migrated.duplicates?.finalSimilarityThreshold).toBe(92);
    expect(migrated.duplicates?.phashDefaultApplied).toBe(true);
  });

  test('keeps visual comparison chosen after the pHash default was applied', () => {
    const migrated = migrateSettings({ duplicates: { comparisonMode: 'visual', phashDefaultApplied: true } });

    expect(migrated.duplicates?.comparisonMode).toBe('visual');
  });

  test('new installs share one Similarity value of 90 for both methods', () => {
    expect(DEFAULT_DUPLICATE_SETTINGS).toMatchObject({ separateSimilarityThresholds: false, finalSimilarityThreshold: 90, phashSimilarityThreshold: 90, visualSimilarityThreshold: 90 });
    expect(migrateSettings({}).duplicates).toMatchObject({ separateSimilarityThresholds: false, finalSimilarityThreshold: 90 });
  });

  test('gives existing installs a separate Visual value of 90 once, keeping the pHash value', () => {
    const shared = migrateSettings({ duplicates: { finalSimilarityThreshold: 92, visualSimilarityThreshold: 97 } }).duplicates;
    expect(shared).toMatchObject({ separateSimilarityThresholds: true, phashSimilarityThreshold: 92, visualSimilarityThreshold: 90, visualCorrelationDefaultApplied: true });
    const separate = migrateSettings({ duplicates: { separateSimilarityThresholds: true, phashSimilarityThreshold: 88, visualSimilarityThreshold: 97 } }).duplicates;
    expect(separate).toMatchObject({ phashSimilarityThreshold: 88, visualSimilarityThreshold: 90 });
    const chosenLater = migrateSettings({ duplicates: { separateSimilarityThresholds: false, visualSimilarityThreshold: 93, visualCorrelationDefaultApplied: true } }).duplicates;
    expect(chosenLater).toMatchObject({ separateSimilarityThresholds: false, visualSimilarityThreshold: 93 });
  });

  test('switches existing installs to average sample scoring once', () => {
    expect(migrateSettings({ duplicates: { requireEverySample: true } }).duplicates?.requireEverySample).toBe(false);
    expect(migrateSettings({ duplicates: { requireEverySample: true, averageSamplesDefaultApplied: true } }).duplicates?.requireEverySample).toBe(true);
  });

  test('normalizes invalid duplicate-detection settings back to supported values', () => {
    const migrated = migrateSettings({
      duplicates: {
        comparisonMode: 'broken',
        sampleCount: 6,
        visualCorrelationDefaultApplied: true,
        keeperOrder: ['fps', 'invalid-rule'],
        ignoredDuplicatePairs: ['ABCDEFABCDEFABCD|0011223344556677', 'bad', 'abcdefabcdefabcd|0011223344556677'],
      },
    });

    expect(migrated.duplicates).toMatchObject({
      ...DEFAULT_DUPLICATE_SETTINGS,
      comparisonMode: DEFAULT_DUPLICATE_SETTINGS.comparisonMode,
      sampleCount: DEFAULT_DUPLICATE_SETTINGS.sampleCount,
      keeperOrder: ['health', 'fps', 'resolution', 'videoBitrate', 'duration', 'size', 'codec', 'audio'],
      ignoredDuplicatePairs: ['abcdefabcdefabcd|0011223344556677'],
    });
  });

  test('drops legacy duplicate and app-mode fields that no longer belong in settings', () => {
    const migrated = migrateSettings({
      duplicates: {
        phashCandidateThreshold: 80,
        rawGrayThreshold: 90,
        profile: 'legacy',
        durationToleranceMinSecs: 2,
        durationToleranceMaxSecs: 10,
        ignoreBlackPixels: true,
        ignoreWhitePixels: true,
      },
      appMode: 'legacy',
      hasSeenAppModeIntro: true,
      keyToggleAppMode: { key: 'm', ctrl: false, shift: false, alt: false },
      keyPreviewSeekBack: { key: 'arrowleft', ctrl: false, shift: false, alt: false },
      keyPreviewSeekForward: { key: 'arrowright', ctrl: false, shift: false, alt: false },
    });

    expect('phashCandidateThreshold' in (migrated.duplicates ?? {})).toBe(false);
    expect('rawGrayThreshold' in (migrated.duplicates ?? {})).toBe(false);
    expect('profile' in (migrated.duplicates ?? {})).toBe(false);
    expect('durationToleranceMinSecs' in (migrated.duplicates ?? {})).toBe(false);
    expect('durationToleranceMaxSecs' in (migrated.duplicates ?? {})).toBe(false);
    expect('ignoreBlackPixels' in (migrated.duplicates ?? {})).toBe(false);
    expect('ignoreWhitePixels' in (migrated.duplicates ?? {})).toBe(false);
    expect('appMode' in migrated).toBe(false);
    expect('hasSeenAppModeIntro' in migrated).toBe(false);
    expect('keyToggleAppMode' in migrated).toBe(false);
    expect('keyPreviewSeekBack' in migrated).toBe(false);
    expect('keyPreviewSeekForward' in migrated).toBe(false);
  });

  test('drops non-string or empty lastSeenVersion values', () => {
    expect('lastSeenVersion' in migrateSettings({ lastSeenVersion: 123 })).toBe(false);
    expect('lastSeenVersion' in migrateSettings({ lastSeenVersion: '' })).toBe(false);
    expect(migrateSettings({ lastSeenVersion: '2.6.0' }).lastSeenVersion).toBe('2.6.0');
  });
});

describe('duplicate keeper defaults match the backend copy', () => {
  test('rules, codec order and ranking agree', async () => {
    const backend = (await import('../../electron/duplicate-utils.js')).default;
    expect(backend.DEFAULT_DUPLICATE_SETTINGS.keeperOrder).toEqual(DEFAULT_DUPLICATE_SETTINGS.keeperOrder);
    expect(backend.DEFAULT_DUPLICATE_SETTINGS.codecOrder).toEqual(DEFAULT_DUPLICATE_SETTINGS.codecOrder);
    expect(backend.normalizeDuplicateSettings({ keeperOrder: ['codec'], codecOrder: ['vp9'] }))
      .toMatchObject(migrateSettings({ duplicates: { keeperOrder: ['codec'], codecOrder: ['vp9'], visualCorrelationDefaultApplied: true } }).duplicates ?? {});
  });
});
