import { kb } from './keybinds';
import type { Keybind, KeybindSettingKey } from './keybinds';
import type { AppSettings, FeatureSettings } from './types';
import type { DuplicateSettings } from './types';
import { parseRecentSessions, parseSavedSession } from './sessions';
import { normalizeTagMerges, normalizeTagTombstones, normalizeTagVocabulary } from './tags';
import { t } from './i18n';

export const DEFAULT_FEATURES: FeatureSettings = {
  ratings: true,
  favorites: true,
  tags: true,
  codecBadges: true,
  compatibilityCheck: true,
  globalMute: true,
  nextUndecided: true,
};

export const OPTIONAL_FEATURE_KEYS = ['ratings', 'favorites', 'tags'] as const;

export const SEEK_STEP_PRESETS = [2, 5, 10, 15, 30] as const;

export const WHEEL_SEEK_SENSITIVITY_MIN = 0.25;
export const WHEEL_SEEK_SENSITIVITY_MAX = 4;
export const DEFAULT_WHEEL_SEEK_SENSITIVITY = 1;

export function normalizeFeatureSettings(raw: unknown): FeatureSettings {
  const rawFeatures = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};

  return {
    ratings: typeof rawFeatures.ratings === 'boolean' ? rawFeatures.ratings : DEFAULT_FEATURES.ratings,
    favorites: typeof rawFeatures.favorites === 'boolean' ? rawFeatures.favorites : DEFAULT_FEATURES.favorites,
    tags: typeof rawFeatures.tags === 'boolean' ? rawFeatures.tags : DEFAULT_FEATURES.tags,
    codecBadges: DEFAULT_FEATURES.codecBadges,
    compatibilityCheck: DEFAULT_FEATURES.compatibilityCheck,
    globalMute: DEFAULT_FEATURES.globalMute,
    nextUndecided: DEFAULT_FEATURES.nextUndecided,
  };
}

export const DEFAULT_KEYBINDS: Record<KeybindSettingKey, Keybind> = {
  keyKeep:               kb('k'),
  keyDelete:             kb('d'),
  keySkip:               kb('s'),
  keyReset:              kb('r'),
  keyUndo:               kb('z'),
  keyPlay:               kb(' '),
  keyPrevVideo:          kb('arrowleft'),
  keyNextVideo:          kb('arrowright'),
  keyEnterPlay:          kb('enter'),
  keyExternalPlayer:     kb('enter', { ctrl: true }),
  keyNextUndecided:      kb('tab'),
  keySeekBack:           kb('arrowleft'),
  keySeekForward:        kb('arrowright'),
  keySpeedDown:          kb('['),
  keySpeedUp:            kb(']'),
  keyBookmark:           kb('b'),
  keyFavorite:           kb('v'),
  keyRatingUp:           kb('='),
  keyRatingDown:         kb('-'),
  keyShowHelp:           kb('?', { shift: true }),
  keyGlobalMute:         kb('m'),
  keyToggleTheme:        kb('l', { ctrl: true, shift: true }),
  keySearch:             kb('f', { ctrl: true }),
  keyTag:                kb('t'),
};

// SYNC NOTE: These defaults are duplicated in electron/duplicate-utils.js (DEFAULT_DUPLICATE_SETTINGS).
// The backend copy is used during duplicate detection. Keep both in sync when changing defaults.
// The rankKeeperCandidates / chooseSuggestedKeeperId functions in src/store.ts mirror the backend versions.
export const DEFAULT_DUPLICATE_SETTINGS: DuplicateSettings = {
  enabled: true,
  runAfterScan: false,
  comparisonMode: 'phash',
  sampleCount: 3,
  defaultScope: 'all',
  protectKeep: true,
  protectSkipped: false,
  keeperOrder: ['health', 'resolution', 'videoBitrate', 'duration', 'fps', 'size', 'codec', 'audio'],
  codecOrder: ['av1', 'hevc', 'vp9', 'h264', 'vp8', 'mpeg4', 'mpeg2video', 'vc1'],
  samplingWindow: 'even',
  customStartPercent: 0,
  customEndPercent: 100,
  finalSimilarityThreshold: 90,
  separateSimilarityThresholds: false,
  phashSimilarityThreshold: 90,
  visualSimilarityThreshold: 90,
  phashFirstSampleOnly: false,
  durationTolerancePercent: 20,
  requireEverySample: false,
  compareFlipped: false,
  matchBlackBars: true,
  skipBlankFrames: true,
  matchPartlyUnreadable: true,
  minComparedSamples: 'auto',
  verifyNearMatches: 'auto',
  nearMissRange: 20,
  visualOutlineCheck: 75,
  partialClips: 'off',
  partialClipMinShare: 40,
  partialClipCommonLimit: 25,
  partialClipEdgeSecs: 10,
  partialClipKeeper: true,
  maxSamplingDuration: 0,
  retryFailedFingerprintExtraction: false,
  checkpointIntervalMinutes: 5,
  ignoredDuplicatePairs: [],
  phashDefaultApplied: true,
  averageSamplesDefaultApplied: true,
  visualCorrelationDefaultApplied: true,
};

const KEEPER_RULES = new Set(DEFAULT_DUPLICATE_SETTINGS.keeperOrder);

/** Names of the suggested-keeper rules, shared by the settings screen and the duplicate view.
 *  Getters so the labels follow the current language. */
export const KEEPER_RULE_LABELS: Record<string, { title: string; description: string }> = {
  health: { get title() { return t('logic.keeperHealthTitle'); }, get description() { return t('logic.keeperHealthDescription'); } },
  audio: { get title() { return t('logic.keeperAudioTitle'); }, get description() { return t('logic.keeperAudioDescription'); } },
  resolution: { get title() { return t('logic.keeperResolutionTitle'); }, get description() { return t('logic.keeperResolutionDescription'); } },
  videoBitrate: { get title() { return t('logic.keeperVideoBitrateTitle'); }, get description() { return t('logic.keeperVideoBitrateDescription'); } },
  duration: { get title() { return t('logic.keeperDurationTitle'); }, get description() { return t('logic.keeperDurationDescription'); } },
  fps: { get title() { return t('logic.keeperFpsTitle'); }, get description() { return t('logic.keeperFpsDescription'); } },
  size: { get title() { return t('logic.keeperSizeTitle'); }, get description() { return t('logic.keeperSizeDescription'); } },
  codec: { get title() { return t('logic.keeperCodecTitle'); }, get description() { return t('logic.keeperCodecDescription'); } },
};
const CODEC_FAMILIES = new Set(DEFAULT_DUPLICATE_SETTINGS.codecOrder);

function normalizeKeeperOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return DEFAULT_DUPLICATE_SETTINGS.keeperOrder;
  const normalized = value.filter((rule): rule is string => typeof rule === 'string' && KEEPER_RULES.has(rule));
  for (const rule of DEFAULT_DUPLICATE_SETTINGS.keeperOrder) {
    if (normalized.includes(rule)) continue;
    // Missing rules join where the default has them: health first, the others (audio last) at the end.
    if (rule === 'health') normalized.unshift(rule);
    else normalized.push(rule);
  }
  return normalized.length > 0 ? normalized : DEFAULT_DUPLICATE_SETTINGS.keeperOrder;
}

function normalizeCodecOrder(value: unknown): string[] {
  if (!Array.isArray(value)) return DEFAULT_DUPLICATE_SETTINGS.codecOrder;
  const normalized = Array.from(new Set(value.filter((family): family is string => typeof family === 'string' && CODEC_FAMILIES.has(family))));
  for (const family of DEFAULT_DUPLICATE_SETTINGS.codecOrder) {
    if (!normalized.includes(family)) normalized.push(family);
  }
  return normalized;
}

// Keys that existed in the old single-char string format
const LEGACY_STRING_KEYS = ['keyKeep', 'keyDelete', 'keySkip', 'keyUndo', 'keyPlay'] as const;

/**
 * Migrate a raw config object from disk into valid AppSettings.
 * Handles:
 *  - Old string-based keybinds ("k" → { key: "k", ctrl: false, ... })
 *  - Missing new keybind fields (filled with defaults)
 *  - Already-migrated Keybind objects (passed through unchanged)
 */
export function migrateSettings(raw: Record<string, unknown>): Partial<AppSettings> {
  const result: Record<string, unknown> = { ...raw };

  if (!['dark', 'light'].includes(result.theme as string)) {
    result.theme = 'dark';
  }

  if (!['auto', 'en', 'ja'].includes(result.language as string)) {
    result.language = 'auto';
  }

  // Convert legacy single-char strings to Keybind objects
  for (const field of LEGACY_STRING_KEYS) {
    const val = result[field];
    if (typeof val === 'string') {
      result[field] = kb(val || field[0]); // fallback to first char if empty
    }
  }

  // Fill in any missing keybind fields with defaults
  for (const [key, defaultBind] of Object.entries(DEFAULT_KEYBINDS)) {
    if (result[key] === undefined || result[key] === null) {
      result[key] = defaultBind;
    }
  }
  const helpBind = result.keyShowHelp as Keybind | undefined;
  if (helpBind?.key === '?' && helpBind.shift === false && helpBind.ctrl === false && helpBind.alt === false) {
    result.keyShowHelp = DEFAULT_KEYBINDS.keyShowHelp;
  }

  // recentDirectories and its timestamps stay in the file for older versions; sessions replace them.
  result.recentSessions = parseRecentSessions(raw);
  result.lastSession = parseSavedSession(result.lastSession);
  // Off until it is turned on in Settings: reopening folders unasked can surprise people.
  if (typeof result.reopenLastSession !== 'boolean') {
    result.reopenLastSession = false;
  }

  if (result.autoUpdates === undefined || result.autoUpdates === null) {
    result.autoUpdates = true;
  }

  if (typeof result.globalMute !== 'boolean') {
    result.globalMute = false;
  }

  if (typeof result.hardwareAccel !== 'boolean') {
    result.hardwareAccel = false;
  }

  result.features = normalizeFeatureSettings(result.features);
  result.tagTombstones = normalizeTagTombstones(result.tagTombstones);
  result.tagMerges = normalizeTagMerges(result.tagMerges, result.tagTombstones as string[]);
  result.tags = normalizeTagVocabulary(result.tags, result.tagTombstones as string[]);

  if (!result.duplicates || typeof result.duplicates !== 'object' || Array.isArray(result.duplicates)) {
    result.duplicates = { ...DEFAULT_DUPLICATE_SETTINGS };
  } else {
    const migratedDuplicates: Record<string, unknown> = {
      ...DEFAULT_DUPLICATE_SETTINGS,
      ...(result.duplicates as Record<string, unknown>),
    };
    // pHash became the default because it produces far fewer false positives; move
    // existing installs over once, then respect whatever the user picks afterwards.
    if ((result.duplicates as Record<string, unknown>).phashDefaultApplied !== true) {
      migratedDuplicates.comparisonMode = 'phash';
      migratedDuplicates.phashDefaultApplied = true;
    }
    // Average scoring became the default because the weakest-sample rule missed real duplicates
    // with one differing frame; move existing installs over once, like the pHash default above.
    if ((result.duplicates as Record<string, unknown>).averageSamplesDefaultApplied !== true) {
      migratedDuplicates.requireEverySample = false;
      migratedDuplicates.averageSamplesDefaultApplied = true;
    }
    // Visual similarity now scores by correlation, where 90 is the recommended value; a Visual value
    // set before measured brightness and means something else. Give existing installs their own Visual
    // value once, keeping the value pHash used.
    if ((result.duplicates as Record<string, unknown>).visualCorrelationDefaultApplied !== true) {
      if ((result.duplicates as Record<string, unknown>).separateSimilarityThresholds !== true) {
        migratedDuplicates.phashSimilarityThreshold = Number(migratedDuplicates.similarityThreshold ?? migratedDuplicates.finalSimilarityThreshold);
      }
      migratedDuplicates.separateSimilarityThresholds = true;
      migratedDuplicates.visualSimilarityThreshold = DEFAULT_DUPLICATE_SETTINGS.visualSimilarityThreshold;
      migratedDuplicates.visualCorrelationDefaultApplied = true;
    }
    if (!['phash', 'visual'].includes(String(migratedDuplicates.comparisonMode))) {
      migratedDuplicates.comparisonMode = DEFAULT_DUPLICATE_SETTINGS.comparisonMode;
    }
    if (![1, 2, 3, 4, 5, 7, 9].includes(Number(migratedDuplicates.sampleCount))) {
      migratedDuplicates.sampleCount = DEFAULT_DUPLICATE_SETTINGS.sampleCount;
    }
    migratedDuplicates.ignoredDuplicatePairs = Array.isArray(migratedDuplicates.ignoredDuplicatePairs)
      ? Array.from(new Set(
        migratedDuplicates.ignoredDuplicatePairs
          .filter((pairKey) => typeof pairKey === 'string' && /^[0-9a-f]{16}\|[0-9a-f]{16}$/i.test(pairKey))
          .map((pairKey) => pairKey.toLowerCase())
      ))
      : [];
    migratedDuplicates.keeperOrder = normalizeKeeperOrder(migratedDuplicates.keeperOrder);
    migratedDuplicates.codecOrder = normalizeCodecOrder(migratedDuplicates.codecOrder);
    delete migratedDuplicates.phashCandidateThreshold;
    delete migratedDuplicates.rawGrayThreshold;
    delete migratedDuplicates.profile;
    delete migratedDuplicates.durationToleranceMinSecs;
    delete migratedDuplicates.durationToleranceMaxSecs;
    delete migratedDuplicates.ignoreBlackPixels;
    delete migratedDuplicates.ignoreWhitePixels;
    result.duplicates = migratedDuplicates;
  }

  delete result.appMode;
  delete result.hasSeenAppModeIntro;
  delete result.keyToggleAppMode;
  delete result.keyPreviewSeekBack;
  delete result.keyPreviewSeekForward;

  if (typeof result.defaultGroupByFolder !== 'boolean') {
    result.defaultGroupByFolder = true;
  }

  if (typeof result.keepReviewControlsVisible !== 'boolean') {
    result.keepReviewControlsVisible = false;
  }

  if (!(SEEK_STEP_PRESETS as readonly unknown[]).includes(result.seekStepSecs)) {
    result.seekStepSecs = 5;
  }

  if (typeof result.wheelSeek !== 'boolean') {
    result.wheelSeek = true;
  }

  const rawWheelSensitivity = result.wheelSeekSensitivity;
  if (typeof rawWheelSensitivity !== 'number' || !Number.isFinite(rawWheelSensitivity) || rawWheelSensitivity <= 0) {
    result.wheelSeekSensitivity = DEFAULT_WHEEL_SEEK_SENSITIVITY;
  } else {
    result.wheelSeekSensitivity = Math.min(
      WHEEL_SEEK_SENSITIVITY_MAX,
      Math.max(WHEEL_SEEK_SENSITIVITY_MIN, Math.round(rawWheelSensitivity * 4) / 4),
    );
  }

  if (typeof result.wheelSeekReversed !== 'boolean') {
    result.wheelSeekReversed = false;
  }

  if (typeof result.loopPlayback !== 'boolean') {
    result.loopPlayback = false;
  }

  if (typeof result.alwaysPlayExternally !== 'boolean') {
    result.alwaysPlayExternally = false;
  }

  if (!['centralised', 'per-drive', 'distributed'].includes(result.cacheLocation as string)) {
    result.cacheLocation = 'centralised';
  }

  if (result.centralCachePath !== null && typeof result.centralCachePath !== 'string') {
    result.centralCachePath = null;
  }

  if (!result.perDriveCachePaths || typeof result.perDriveCachePaths !== 'object' || Array.isArray(result.perDriveCachePaths)) {
    result.perDriveCachePaths = {};
  }

  if (typeof result.autoPruneMissingSubfolderCache !== 'boolean') {
    result.autoPruneMissingSubfolderCache = false;
  }

  if (typeof result.removeEmptyFoldersAfterDelete !== 'boolean') {
    result.removeEmptyFoldersAfterDelete = false;
  }

  if (typeof result.rescanAfterDelete !== 'boolean') {
    result.rescanAfterDelete = false;
  }

  // Experimental: off until it is turned on in Settings.
  if (typeof result.followLinks !== 'boolean') {
    result.followLinks = false;
  }

  if (typeof result.lastSeenVersion !== 'string' || result.lastSeenVersion.length === 0) {
    delete result.lastSeenVersion;
  }

  return result as Partial<AppSettings>;
}
