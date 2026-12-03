import type { SettingsTab } from './components/SettingsModal';

export type WhatsNewIcon = 'partial-clips' | 'play' | 'drag-select' | 'image' | 'delete-safety';
export type WhatsNewSetting = 'selectionGesture' | 'singleThumbnailBelowSecs' | 'partialClipKeeper';

export interface WhatsNewHighlight {
  icon: WhatsNewIcon;
  title: string;
  /** Text in backticks is drawn as a key cap; `Mod` becomes Ctrl, or Cmd on macOS. */
  text: string;
  /** Only where there is more to set than the window itself offers. */
  action?: { label: string; settingsTab: SettingsTab };
  /** A new setting the card lets people choose right away. */
  setting?: WhatsNewSetting;
  /** Spans both columns. */
  wide?: boolean;
}

export interface WhatsNewRelease {
  version: string;
  highlights: WhatsNewHighlight[];
}

export const MAX_HIGHLIGHTS_PER_RELEASE = 5;

// Newest first. Written by hand each release: short, user-focused copy that scans in seconds.
// A release without highlights shows nothing. The rules are checked in tests/src/whatsNew.test.ts.
export const RELEASES: WhatsNewRelease[] = [
  {
    version: '2.7.0',
    highlights: [
      {
        icon: 'partial-clips',
        title: 'Partial clips on a timeline',
        text: 'See what each clip covers side by side and filter by match type.',
        action: { label: 'Duplicate settings', settingsTab: 'duplicates' },
        setting: 'partialClipKeeper',
        wide: true,
      },
      {
        icon: 'drag-select',
        title: 'Drag to select',
        text: 'Sweep across cards to select or unselect them. `Esc` undoes the drag.',
        setting: 'selectionGesture',
      },
      {
        icon: 'image',
        title: 'One thumbnail for short clips',
        text: 'Videos shorter than this get just one. Applies to new thumbnails.',
        setting: 'singleThumbnailBelowSecs',
      },
      {
        icon: 'play',
        title: 'Play from any thumbnail',
        text: '`Mod` + click a grid frame, or click one in Review. Hover the seek bar to preview.',
      },
      {
        icon: 'delete-safety',
        title: 'Clearer delete errors',
        text: 'See why a file couldn\'t be deleted, and retry files that were in use.',
      },
    ],
  },
];

function parts(version: string): number[] {
  return version.split('.').map((n) => Number.parseInt(n, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/** Releases with highlights newer than `lastSeen` and not newer than `current`, newest first. */
export function releasesToShow(lastSeen: string, current: string, releases: WhatsNewRelease[] = RELEASES): WhatsNewRelease[] {
  return releases.filter((r) => r.highlights.length > 0 && compareVersions(r.version, lastSeen) > 0 && compareVersions(r.version, current) <= 0);
}

/** The newest release, for reopening from Help when nothing is new. */
export function latestRelease(current: string, releases: WhatsNewRelease[] = RELEASES): WhatsNewRelease[] {
  return releases.filter((r) => r.highlights.length > 0 && compareVersions(r.version, current) <= 0).slice(0, 1);
}
