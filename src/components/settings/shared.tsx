import React from 'react';
import { ALL_SHORTCUTS } from '../../keybinds';
import { OPTIONAL_FEATURE_KEYS } from '../../keybind-defaults';
import { PRODUCT } from '../../product';

export type SettingsTab = 'general' | 'view' | 'library' | 'duplicates' | 'processing' | 'shortcuts' | 'updates' | 'about';

export const SETTINGS_TABS: ReadonlyArray<{ id: Exclude<SettingsTab, 'updates' | 'about'>; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'view', label: 'Grid & review' },
  { id: 'library', label: 'Library & cache' },
  { id: 'duplicates', label: 'Duplicates' },
  { id: 'processing', label: 'Processing' },
  { id: 'shortcuts', label: 'Keyboard shortcuts' },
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
  { key: 'ratings', label: '5-star rating', description: 'Rating controls on video cards and in Review.' },
  { key: 'favorites', label: 'Favorites', description: 'A heart toggle on each video and a favorites filter.' },
  { key: 'tags', label: 'Tags', description: 'Your own labels on videos. Create and manage them under Tags in the sidebar.' },
] as const satisfies ReadonlyArray<{
  key: typeof OPTIONAL_FEATURE_KEYS[number];
  label: string;
  description: string;
}>;

export const CODEC_FAMILY_INFO: Record<string, { title: string; description: string }> = {
  av1: { title: 'AV1', description: 'Newest and most efficient' },
  hevc: { title: 'H.265 / HEVC', description: 'Efficient, widely used for 4K' },
  vp9: { title: 'VP9', description: 'Efficient, common for web video' },
  h264: { title: 'H.264 / AVC', description: 'Most compatible' },
  vp8: { title: 'VP8', description: 'Older web video' },
  mpeg4: { title: 'MPEG-4 (Xvid, DivX)', description: 'Common in older AVI files' },
  mpeg2video: { title: 'MPEG-2', description: 'DVDs and broadcast recordings' },
  vc1: { title: 'WMV / VC-1', description: 'Windows Media video' },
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
  tabLabel: string;
  section: string;
  label: string;
  keywords: string;
}

const STATIC_SEARCH_ITEMS: SettingsSearchItem[] = [
  { tab: 'general', tabLabel: 'General', section: 'Appearance', label: 'Theme', keywords: 'dark light color' },
  { tab: 'general', tabLabel: 'General', section: 'Appearance', label: 'Tint the title bar with the desktop background', keywords: 'mica windows transparency' },
  { tab: 'general', tabLabel: 'General', section: 'Startup', label: 'Reopen the last session at startup', keywords: 'restore folders launch' },
  { tab: 'general', tabLabel: 'General', section: 'Export', label: 'Export report', keywords: 'html summary report' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Grid defaults', label: 'Default card scale', keywords: 'zoom thumbnail size' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Grid defaults', label: 'Default sorting', keywords: 'name size date duration rating resolution fps' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Grid defaults', label: 'Selecting several videos', keywords: 'shift drag range select' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Grid defaults', label: 'Group videos by folder', keywords: 'hierarchy folders' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Always open videos in external player', keywords: 'default system vlc play externally' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Keep playback controls visible in Review', keywords: 'osd bar timeline player' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Skip length', keywords: 'seek rewind forward jump seconds' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Scrub video with mouse wheel', keywords: 'scroll wheel seek' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Wheel scrubbing sensitivity', keywords: 'scroll speed' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Review mode', label: 'Reverse wheel scrubbing direction', keywords: 'scroll invert natural trackpad mouse' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Optional features', label: '5-star rating', keywords: 'stars score' },
  { tab: 'view', tabLabel: 'Grid & review', section: 'Optional features', label: 'Favorites', keywords: 'heart bookmark' },
  { tab: 'library', tabLabel: 'Library & cache', section: 'Scanning', label: 'Follow symbolic links and junctions', keywords: 'symlink link experimental' },
  { tab: 'library', tabLabel: 'Library & cache', section: 'Cache', label: 'Cache storage', keywords: 'centralised per-drive distributed sqlite folder location' },
  { tab: 'library', tabLabel: 'Library & cache', section: 'Cache', label: 'Auto-clean stale cache after scans', keywords: 'prune missing deleted cleanup' },
  { tab: 'library', tabLabel: 'Library & cache', section: 'After deleting', label: 'Remove empty source folders after delete', keywords: 'cleanup directories' },
  { tab: 'library', tabLabel: 'Library & cache', section: 'After deleting', label: 'Rescan in the background after delete', keywords: 'refresh f5 moved files automatic' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'General', label: 'Enable duplicate detection', keywords: 'duplicates copies' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Searching', label: 'Run after each scan', keywords: 'automatic' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Searching', label: 'Videos to search', keywords: 'scope filtered all' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Matching', label: 'Comparison method', keywords: 'phash visual similarity' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Matching', label: 'Similarity threshold', keywords: 'percent threshold match' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Matching', label: 'Outline check', keywords: 'visual edges false positive' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Matching', label: 'Samples per video', keywords: 'average weakest first' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Copies that differ', label: 'Ignore black bars', keywords: 'letterbox pillarbox' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Copies that differ', label: 'Compare flipped videos', keywords: 'mirrored horizontal' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Copies that differ', label: 'Double-check near misses', keywords: 'near miss verification' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Partial clips', label: 'Find partial clips', keywords: 'audio sound excerpt compilation' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Keeping and deleting', label: 'Suggested keeper priority', keywords: 'health resolution codec bitrate duration fps size audio' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Keeping and deleting', label: 'Ignored matches', keywords: 'clear not a match' },
  { tab: 'duplicates', tabLabel: 'Duplicates', section: 'Advanced', label: 'Sampling window, length difference, blank frames, checkpoints', keywords: 'tolerance duration blank retries' },
  { tab: 'processing', tabLabel: 'Processing', section: 'Thumbnails', label: 'Thumbnails per video', keywords: 'frames strip count' },
  { tab: 'processing', tabLabel: 'Processing', section: 'Thumbnails', label: 'Skip intro blackframes', keywords: 'delay fade in' },
  { tab: 'processing', tabLabel: 'Processing', section: 'Thumbnails', label: 'Single thumbnail for short videos', keywords: 'duration' },
  { tab: 'processing', tabLabel: 'Processing', section: 'FFmpeg', label: 'Parallel FFmpeg processes', keywords: 'concurrency workers cpu threads' },
  { tab: 'processing', tabLabel: 'Processing', section: 'FFmpeg', label: 'Enable Hardware Acceleration', keywords: 'gpu decode' },
  { tab: 'processing', tabLabel: 'Processing', section: 'Power', label: 'Keep the PC awake while processing', keywords: 'sleep power' },
  { tab: 'updates', tabLabel: 'Updates', section: 'Updates', label: 'Check for updates and automatic updates', keywords: 'version install startup' },
  { tab: 'about', tabLabel: 'About', section: 'About', label: 'Version, license, notices, support', keywords: 'agpl github source' },
];

export const SETTINGS_SEARCH_ITEMS: SettingsSearchItem[] = [
  ...STATIC_SEARCH_ITEMS,
  ...ALL_SHORTCUTS.map((s) => ({
    tab: 'shortcuts' as const,
    tabLabel: 'Keyboard shortcuts',
    section: s.section,
    label: s.description,
    keywords: `${s.group} ${s.section} shortcut keybind`,
  })),
];
