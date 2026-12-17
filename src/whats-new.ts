import type { SettingsTab } from './components/SettingsModal';
import compareDarkImg from './assets/whats-new/compare-dark.webp';
import compareDarkVid from './assets/whats-new/compare-dark.mp4';
import compareLightImg from './assets/whats-new/compare-light.webp';
import compareLightVid from './assets/whats-new/compare-light.mp4';
import deleteStagingDarkImg from './assets/whats-new/delete-staging-dark.webp';
import deleteStagingLightImg from './assets/whats-new/delete-staging-light.webp';
import listExplorerDarkImg from './assets/whats-new/list-explorer-dark.webp';
import listExplorerLightImg from './assets/whats-new/list-explorer-light.webp';
import queueStatusDarkImg from './assets/whats-new/queue-status-dark.webp';
import queueStatusLightImg from './assets/whats-new/queue-status-light.webp';

export type WhatsNewIcon =
  | 'compare'
  | 'list-explorer'
  | 'delete-staging'
  | 'wheel-scrub'
  | 'theme'
  | 'fast-queue'
  | 'file-manager'
  | 'filter'
  | 'search'
  | 'partial-clips'
  | 'play'
  | 'drag-select'
  | 'image'
  | 'delete-safety';

export type WhatsNewSetting =
  | 'wheelSeek'
  | 'wheelSeekSensitivity'
  | 'theme'
  | 'selectionGesture'
  | 'singleThumbnailBelowSecs'
  | 'partialClipKeeper';

export interface WhatsNewMedia {
  alt: string;
  darkImage: string;
  lightImage: string;
  darkVideo?: string;
  lightVideo?: string;
  aspectRatio?: string;
}

export interface WhatsNewSubItem {
  icon: WhatsNewIcon;
  title: string;
  /** Text in backticks is drawn as a key cap; `Mod` becomes Ctrl or Cmd, `Alt` becomes Alt or Option. */
  text: string;
  setting?: WhatsNewSetting;
  settings?: WhatsNewSetting[];
  action?: { label: string; settingsTab: SettingsTab };
}

export interface WhatsNewHighlight {
  icon: WhatsNewIcon;
  title: string;
  /** Text in backticks is drawn as a key cap; `Mod` becomes Ctrl or Cmd, `Alt` becomes Alt or Option. */
  text: string;
  /** Visual preview shown above the highlight copy. */
  media?: WhatsNewMedia;
  /** Grouped updates shown on a final roundup slide without a visual. */
  items?: WhatsNewSubItem[];
  /** Only where there is more to set than the window itself offers. */
  action?: { label: string; settingsTab: SettingsTab };
  /** A new setting the card lets people choose right away. */
  setting?: WhatsNewSetting;
  /** Multiple new settings for slides that introduce related controls together. */
  settings?: WhatsNewSetting[];
  /** Optional layout hint retained for highlight metadata compatibility. */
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
    version: '2.8.0',
    highlights: [
      {
        icon: 'compare',
        title: 'Compare two videos side by side',
        text: 'Play two copies in sync, step frame by frame with `.` and `,`, solo audio with `A` or `B`, and spot the sharper resolution, bitrate and frame rate at a glance.',
        media: {
          alt: 'Side-by-side Compare view playing two copies of a video with highlighted quality specs and synchronized playback controls',
          darkImage: compareDarkImg,
          lightImage: compareLightImg,
          darkVideo: compareDarkVid,
          lightVideo: compareLightVid,
          aspectRatio: '16 / 9',
        },
      },
      {
        icon: 'list-explorer',
        title: 'List view, folder tree and workspace tabs',
        text: 'Switch to a sortable details table, browse subfolders in the docked Folder Explorer, collapse the sidebar to an icon rail, or move between Library, Duplicates and Clips.',
        media: {
          alt: 'VideoCull Library in Details list view alongside the docked Folder Explorer tree and collapsed icon rail',
          darkImage: listExplorerDarkImg,
          lightImage: listExplorerLightImg,
          aspectRatio: '16 / 9',
        },
      },
      {
        icon: 'delete-staging',
        title: 'Review deletes before they happen',
        text: 'Marked files open in a folder-grouped list where you can filter, uncheck folders or unmark individual videos before moving them to the trash.',
        media: {
          alt: 'Folder-grouped Delete marked videos dialog showing checked files, folder totals, and unmark buttons',
          darkImage: deleteStagingDarkImg,
          lightImage: deleteStagingLightImg,
          aspectRatio: '16 / 9',
        },
      },
      {
        icon: 'fast-queue',
        title: 'Instant cached startup and queued jobs',
        text: 'Cached folders open right away while changes check in the background, and duplicate, partial clip or thumbnail runs queue cleanly behind active work.',
        media: {
          alt: 'Title bar processing popover showing active duplicate work alongside a queued partial clips run',
          darkImage: queueStatusDarkImg,
          lightImage: queueStatusLightImg,
          aspectRatio: '16 / 9',
        },
      },
      {
        icon: 'fast-queue',
        title: 'Also new in 2.8.0',
        text: '',
        items: [
          {
            icon: 'wheel-scrub',
            title: 'Wheel scrubbing and looping',
            text: 'Scroll over a playing video to scrub (`Alt` for 4x, `Shift` for fine), and loop the current clip or all videos from the player bar.',
            settings: ['wheelSeek', 'wheelSeekSensitivity'],
            action: { label: 'Grid & review', settingsTab: 'view' },
          },
          {
            icon: 'theme',
            title: 'Upgraded light theme',
            text: 'Higher-contrast light surfaces, cards, workspace tabs and controls across every view.',
            setting: 'theme',
            action: { label: 'Preferences', settingsTab: 'general' },
          },
          {
            icon: 'file-manager',
            title: 'Drag videos out and Reveal',
            text: 'Drag selected videos from the Library or Review straight into your file manager, or click Reveal in Review to open the file location.',
          },
          {
            icon: 'filter',
            title: 'Resolution filter and unreviewed sort',
            text: 'Filter the Library by resolution (4K+ down to SD) in the sidebar, and sort grouped folders by unreviewed count.',
          },
          {
            icon: 'search',
            title: 'Searchable settings',
            text: 'Search settings and keyboard shortcuts across every tab from the top of Preferences.',
          },
          {
            icon: 'fast-queue',
            title: 'Faster duplicate checks',
            text: 'Near-miss duplicate fingerprinting runs about 15x faster while keeping the app responsive.',
          },
        ],
      },
    ],
  },
  {
    version: '2.7.0',
    // One roundup page, as it was shown in 2.7.0, so people catching up from older versions see it at a glance.
    highlights: [
      {
        icon: 'partial-clips',
        title: 'New in 2.7.0',
        text: '',
        items: [
          {
            icon: 'partial-clips',
            title: 'Partial clips on a timeline',
            text: 'See what each clip covers side by side and filter by match type.',
            action: { label: 'Duplicate settings', settingsTab: 'duplicates' },
            setting: 'partialClipKeeper',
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
