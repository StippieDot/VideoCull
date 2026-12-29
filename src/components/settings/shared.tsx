import React from 'react';
import { ALL_SHORTCUTS } from '../../keybinds';
import { OPTIONAL_FEATURE_KEYS } from '../../keybind-defaults';
import { PRODUCT } from '../../product';
import type { MessageKey } from '../../i18n';

export type SettingsTab = 'general' | 'view' | 'library' | 'duplicates' | 'processing' | 'shortcuts' | 'updates' | 'about';

// Labels are message keys, translated where they are rendered, so this
// module stays free of the current locale.
export const SETTINGS_TABS: ReadonlyArray<{ id: Exclude<SettingsTab, 'updates' | 'about'>; labelKey: MessageKey }> = [
  { id: 'general', labelKey: 'settings.tab.general' },
  { id: 'view', labelKey: 'settings.tab.view' },
  { id: 'library', labelKey: 'settings.tab.library' },
  { id: 'duplicates', labelKey: 'settings.tab.duplicates' },
  { id: 'processing', labelKey: 'settings.tab.processing' },
  { id: 'shortcuts', labelKey: 'settings.tab.shortcuts' },
];

export const ABOUT_LINKS = {
  repo: PRODUCT.repository.url,
  releases: `${PRODUCT.repository.url}/releases`,
  support: `${PRODUCT.website}/support/`,
  sponsors: `https://github.com/sponsors/${PRODUCT.publisher}`,
  paypal: 'https://paypal.me/stippiedot',
} as const;

// Must match the source-code URL main allows in open-external-url (legal-files.js).
export const sourceCodeUrl = (version: string) => `${PRODUCT.repository.url}/tree/v${version}`;

export const FEATURE_TOGGLES = [
  { key: 'ratings', labelKey: 'settings.feature.ratingsLabel', descriptionKey: 'settings.feature.ratingsDescription' },
  { key: 'favorites', labelKey: 'settings.feature.favoritesLabel', descriptionKey: 'settings.feature.favoritesDescription' },
  { key: 'tags', labelKey: 'settings.feature.tagsLabel', descriptionKey: 'settings.feature.tagsDescription' },
] as const satisfies ReadonlyArray<{
  key: typeof OPTIONAL_FEATURE_KEYS[number];
  labelKey: MessageKey;
  descriptionKey: MessageKey;
}>;

// Codec names are proper nouns and stay as they are in every language;
// only the descriptions are translated.
export const CODEC_FAMILY_INFO: Record<string, { title: string; descriptionKey: MessageKey }> = {
  av1: { title: 'AV1', descriptionKey: 'settings.codec.av1Description' },
  hevc: { title: 'H.265 / HEVC', descriptionKey: 'settings.codec.hevcDescription' },
  vp9: { title: 'VP9', descriptionKey: 'settings.codec.vp9Description' },
  h264: { title: 'H.264 / AVC', descriptionKey: 'settings.codec.h264Description' },
  vp8: { title: 'VP8', descriptionKey: 'settings.codec.vp8Description' },
  mpeg4: { title: 'MPEG-4 (Xvid, DivX)', descriptionKey: 'settings.codec.mpeg4Description' },
  mpeg2video: { title: 'MPEG-2', descriptionKey: 'settings.codec.mpeg2Description' },
  vc1: { title: 'WMV / VC-1', descriptionKey: 'settings.codec.vc1Description' },
};

/** One titled group of the Duplicates tab, with a line saying what it covers and when changes apply. */
export function DuplicateSection({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="duplicates-section">
      <div className="duplicates-section-heading">
        <h3 className="settings-subsection-title">{title}</h3>
        {note && <span className="help-text">{note}</span>}
      </div>
      {children}
    </section>
  );
}

export interface SettingsSearchItem {
  tab: SettingsTab;
  tabLabelKey: MessageKey;
  sectionKey?: MessageKey;
  /** Section name from outside the settings UI (shortcut sections), shown as-is. */
  sectionText?: string;
  labelKey?: MessageKey;
  /** Label from outside the settings UI (shortcut descriptions), shown as-is. */
  labelText?: string;
  keywords: string;
}

// Search entries reuse the message keys of the settings they point at, so
// results are shown (and matched) in the current language. Keywords stay
// English so English search terms keep working in every language.
const STATIC_SEARCH_ITEMS: SettingsSearchItem[] = [
  { tab: 'general', tabLabelKey: 'settings.tab.general', sectionKey: 'settings.general.appearance', labelKey: 'settings.general.theme', keywords: 'dark light color' },
  { tab: 'general', tabLabelKey: 'settings.tab.general', sectionKey: 'settings.general.appearance', labelKey: 'settings.language', keywords: 'language locale english japanese' },
  { tab: 'general', tabLabelKey: 'settings.tab.general', sectionKey: 'settings.general.appearance', labelKey: 'settings.general.micaTitleBar', keywords: 'mica windows transparency' },
  { tab: 'general', tabLabelKey: 'settings.tab.general', sectionKey: 'settings.general.startup', labelKey: 'settings.general.reopenLastSession', keywords: 'restore folders launch' },
  { tab: 'general', tabLabelKey: 'settings.tab.general', sectionKey: 'settings.general.exportSection', labelKey: 'settings.general.exportReport', keywords: 'html summary report' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.gridDefaults', labelKey: 'settings.view.defaultCardScale', keywords: 'zoom thumbnail size' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.gridDefaults', labelKey: 'settings.view.defaultSorting', keywords: 'name size date duration rating resolution fps' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.gridDefaults', labelKey: 'settings.view.selectingSeveral', keywords: 'shift drag range select' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.gridDefaults', labelKey: 'settings.view.groupByFolder', keywords: 'hierarchy folders' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.alwaysPlayExternally', keywords: 'default system vlc play externally' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.keepControlsVisible', keywords: 'osd bar timeline player' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.skipLength', keywords: 'seek rewind forward jump seconds' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.wheelScrub', keywords: 'scroll wheel seek' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.wheelSensitivity', keywords: 'scroll speed' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.reviewMode', labelKey: 'settings.view.wheelReverse', keywords: 'scroll invert natural trackpad mouse' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.optionalFeatures', labelKey: 'settings.feature.ratingsLabel', keywords: 'stars score' },
  { tab: 'view', tabLabelKey: 'settings.tab.view', sectionKey: 'settings.view.optionalFeatures', labelKey: 'settings.feature.favoritesLabel', keywords: 'heart bookmark' },
  { tab: 'library', tabLabelKey: 'settings.tab.library', sectionKey: 'settings.library.scanning', labelKey: 'settings.library.followLinksWindows', keywords: 'symlink link experimental' },
  { tab: 'library', tabLabelKey: 'settings.tab.library', sectionKey: 'settings.library.cache', labelKey: 'settings.library.cacheStorage', keywords: 'centralised per-drive distributed sqlite folder location' },
  { tab: 'library', tabLabelKey: 'settings.tab.library', sectionKey: 'settings.library.cache', labelKey: 'settings.library.autoCleanCache', keywords: 'prune missing deleted cleanup' },
  { tab: 'library', tabLabelKey: 'settings.tab.library', sectionKey: 'settings.library.afterDeleting', labelKey: 'settings.library.removeEmptyFolders', keywords: 'cleanup directories' },
  { tab: 'library', tabLabelKey: 'settings.tab.library', sectionKey: 'settings.library.afterDeleting', labelKey: 'settings.library.rescanAfterDelete', keywords: 'refresh f5 moved files automatic' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.tab.general', labelKey: 'settings.duplicates.enable', keywords: 'duplicates copies' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.searching', labelKey: 'settings.duplicates.runAfterScan', keywords: 'automatic' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.searching', labelKey: 'settings.duplicates.videosToSearch', keywords: 'scope filtered all' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.matching', labelKey: 'settings.duplicates.comparisonMethod', keywords: 'phash visual similarity' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.matching', labelKey: 'settings.search.similarityThreshold', keywords: 'percent threshold match' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.matching', labelKey: 'settings.duplicates.outlineCheck', keywords: 'visual edges false positive' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.matching', labelKey: 'settings.duplicates.samplesPerVideo', keywords: 'average weakest first' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.copiesThatDiffer', labelKey: 'settings.duplicates.ignoreBlackBars', keywords: 'letterbox pillarbox' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.copiesThatDiffer', labelKey: 'settings.duplicates.compareFlipped', keywords: 'mirrored horizontal' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.copiesThatDiffer', labelKey: 'settings.duplicates.doubleCheckNearMisses', keywords: 'near miss verification' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.partialClips', labelKey: 'settings.duplicates.findPartialClips', keywords: 'audio sound excerpt compilation' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.keepingAndDeleting', labelKey: 'settings.duplicates.keeperPriority', keywords: 'health resolution codec bitrate duration fps size audio' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.keepingAndDeleting', labelKey: 'settings.duplicates.ignoredMatches', keywords: 'clear not a match' },
  { tab: 'duplicates', tabLabelKey: 'settings.tab.duplicates', sectionKey: 'settings.duplicates.advanced', labelKey: 'settings.search.advancedComposite', keywords: 'tolerance duration blank retries' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.thumbnails', labelKey: 'settings.processing.thumbsPerVideo', keywords: 'frames strip count' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.thumbnails', labelKey: 'settings.search.skipIntroBlackframes', keywords: 'delay fade in' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.thumbnails', labelKey: 'settings.processing.singleThumbnail', keywords: 'duration' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.ffmpeg', labelKey: 'settings.processing.parallelProcesses', keywords: 'concurrency workers cpu threads' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.ffmpeg', labelKey: 'settings.search.hardwareAccel', keywords: 'gpu decode' },
  { tab: 'processing', tabLabelKey: 'settings.tab.processing', sectionKey: 'settings.processing.power', labelKey: 'settings.processing.keepAwake', keywords: 'sleep power' },
  { tab: 'updates', tabLabelKey: 'settings.tab.updates', sectionKey: 'settings.tab.updates', labelKey: 'settings.search.updatesComposite', keywords: 'version install startup' },
  { tab: 'about', tabLabelKey: 'settings.tab.about', sectionKey: 'settings.tab.about', labelKey: 'settings.search.aboutComposite', keywords: 'agpl github source' },
];

export const SETTINGS_SEARCH_ITEMS: SettingsSearchItem[] = [
  ...STATIC_SEARCH_ITEMS,
  ...ALL_SHORTCUTS.map((s) => ({
    tab: 'shortcuts' as const,
    tabLabelKey: 'settings.tab.shortcuts' as const,
    sectionText: s.section,
    labelText: s.description,
    keywords: `${s.group} ${s.section} shortcut keybind`,
  })),
];
