import {
  ArrowLeft,
  Copy,
  ExternalLink,
  Filter,
  FolderOpen,
  FolderTree,
  LayoutGrid,
  Play,
  History,
  ListOrdered,
  RefreshCw,
  ScanSearch,
  Settings,
  Shuffle,
} from 'lucide-react';
import type { DuplicateGroup, FolderFilter, Video, VideoStatus } from '../types';
import { trimSeparators, type AppMenuItem } from './AppMenu';
import { sameSessionFolders, sessionKey, sessionLabel, shownFolders } from '../sessions';
import { formatDuration, formatResolutionLabel, formatSize, fileManagerName, folderInsideTest, foldPathCase, getFolderLabel, getFolderPath, isFolderInside, modKeyName, normalizeFolder } from '../utils';
import { formatNumber, t, type MessageKey } from '../i18n';

export type LocationMenuItem = AppMenuItem;

export interface LocationMenu {
  kind: 'folder' | 'video' | 'duplicates' | 'list';
  /** Shown as a header with the detail line; a plain list of places has none. */
  title?: string;
  detail?: string;
  items: LocationMenuItem[];
}

export interface PathSegment {
  label: string;
  path: string;
}

/** "P:\Downloads\New" → P:, Downloads, New, each with the full path up to that part. */
export function splitPath(fullPath: string): PathSegment[] {
  const sep = fullPath.includes('\\') ? '\\' : '/';
  const uncMatch = /^(\\\\[^\\]+\\[^\\]+)(.*)$/.exec(fullPath);
  const root = uncMatch ? uncMatch[1] : '';
  const rest = uncMatch ? uncMatch[2] : fullPath;
  const parts = rest.split(/[\\/]/).filter(Boolean);
  const segments: PathSegment[] = root ? [{ label: root, path: root }] : [];
  let current = root || (rest.startsWith(sep) ? sep : '');
  for (const part of parts) {
    current = current === '' || current.endsWith(sep) ? `${current}${part}` : `${current}${sep}${part}`;
    // A drive root needs its separator to stay a folder ("P:\", not "P:").
    segments.push({ label: part, path: /^[A-Za-z]:$/.test(current) ? `${current}${sep}` : current });
  }
  return segments;
}

function lastPart(fullPath: string): string {
  const segments = splitPath(fullPath);
  return segments[segments.length - 1]?.label ?? fullPath;
}

/** Hides `hidden` parts after the first, never the last; null marks where they were. */
export function collapseSegments<T>(segments: T[], hidden: number): Array<T | null> {
  const count = Math.min(hidden, segments.length - 2);
  if (count <= 0) return segments;
  return [segments[0], null, ...segments.slice(1 + count)];
}

const SEPARATOR = (key: string): LocationMenuItem => ({ type: 'separator', key });

function isInsideFolder(video: Video, folder: string): boolean {
  return isFolderInside(getFolderPath(video), folder);
}

function countToReview(videos: Video[]): number {
  return videos.filter((video) => video.status === 'pending').length;
}

/** "212 videos · 40 to review · 3.2 GB" for everything in the folder and its subfolders. */
export function describeFolder(videos: Video[], folder: string): string {
  const inside = videos.filter((video) => isInsideFolder(video, folder));
  if (inside.length === 0) return t('location.noVideosInSession');
  const bytes = inside.reduce((sum, video) => sum + video.sizeBytes, 0);
  return t(inside.length === 1 ? 'location.folderSummaryOne' : 'location.folderSummaryOther', {
    count: formatNumber(inside.length),
    toReview: formatNumber(countToReview(inside)),
    size: formatSize(bytes),
  });
}

export interface FolderEntry {
  path: string;
  label: string;
  count: number;
  toReview: number;
}

function folderDetail(entry: FolderEntry): string {
  return entry.toReview > 0
    ? t('location.toReview', { count: formatNumber(entry.toReview) })
    : t(entry.count === 1 ? 'folder.videoCountOne' : 'folder.videoCountOther', { count: formatNumber(entry.count) });
}

/** Whether any video lies in a folder below `parent`. */
export function hasSubfolders(videos: Video[], parent: string): boolean {
  const base = normalizeFolder(parent);
  const inside = folderInsideTest(parent);
  return videos.some((video) => {
    const folder = getFolderPath(video);
    return inside(folder) && normalizeFolder(folder) !== base;
  });
}

/** Subfolders of `parent` that hold videos, also further down, with what is in them. */
export function listSubfolders(videos: Video[], parent: string): FolderEntry[] {
  // Normalization collapses UNC separators; slicing needs the original path length.
  const prefixLength = parent.replace(/[\\/]+$/, '').length + 1;
  const children = new Map<string, { path: string; label: string; videos: Video[] }>();
  for (const video of videos) {
    const folder = getFolderPath(video);
    if (folder.length < prefixLength || !isFolderInside(folder, parent)) continue;
    const label = folder.slice(prefixLength).split(/[\\/]/)[0];
    const key = foldPathCase(label);
    const entry = children.get(key);
    if (entry) entry.videos.push(video);
    else children.set(key, { path: folder.slice(0, prefixLength + label.length), label, videos: [video] });
  }
  return [...children.values()]
    .map(({ path, label, videos: inside }) => ({ path, label, count: inside.length, toReview: countToReview(inside) }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Where the title bar path filters the grid. */
export interface PathScope {
  filterPath: string | null;
  directories: string[];
}

/** The folder the grid shows: the path filter, or the loaded folder when there is just one. */
function shownFolder(scope: PathScope): string | null {
  return scope.filterPath ?? (scope.directories.length === 1 ? scope.directories[0] : null);
}

/** Filtering to a folder that holds every loaded folder is the same as no filter. */
function filterFor(folder: string, scope: PathScope): string | null {
  return scope.directories.every((root) => isFolderInside(root, folder)) ? null : folder;
}

function sameFolder(a: string | null, b: string): boolean {
  return a !== null && normalizeFolder(a) === normalizeFolder(b);
}

/**
 * The list behind a `›` in the path: all of the folder before it, then each folder one level
 * down. Choosing one filters the grid to it and everything below it; the folder shown is ticked.
 */
export function buildSubfolderMenu(videos: Video[], parent: string, scope: PathScope, actions: LocationActions): LocationMenu {
  const shown = shownFolder(scope);
  const all = videos.filter((video) => isInsideFolder(video, parent));
  const allEntry = { path: parent, label: parent, count: all.length, toReview: countToReview(all) };
  const items: LocationMenuItem[] = [
    {
      type: 'item',
      key: 'all',
      label: t('location.allOfFolder', { name: lastPart(parent) }),
      detail: folderDetail(allEntry),
      muted: allEntry.toReview === 0,
      checked: sameFolder(shown, parent),
      onSelect: () => actions.filterToPath(filterFor(parent, scope)),
    },
    SEPARATOR('sep-all'),
    ...listSubfolders(videos, parent).map((entry): LocationMenuItem => ({
      type: 'item',
      key: entry.path,
      label: entry.label,
      detail: folderDetail(entry),
      muted: entry.toReview === 0,
      checked: shown !== null && isFolderInside(shown, entry.path),
      onSelect: () => actions.filterToPath(filterFor(entry.path, scope)),
    })),
  ];
  return { kind: 'list', items: trimSeparators(items) };
}

/** With several loaded folders: show them all, or one of them. */
const RECENT_IN_ROOTS_MENU = 5;

/** Every loaded folder to filter to, then recent sessions to open instead. */
export function buildRootsMenu(
  videos: Video[],
  scope: PathScope,
  recent: string[][],
  actions: LocationActions,
  unreachable: ReadonlySet<string> = new Set(),
): LocationMenu {
  const others = recent.filter((folders) => !sameSessionFolders(folders, scope.directories)).slice(0, RECENT_IN_ROOTS_MENU);
  const entry = (path: string, inside: Video[]) => ({ path, label: path, count: inside.length, toReview: countToReview(inside) });
  const all = entry('', videos);
  return {
    kind: 'list',
    items: [
      {
        type: 'item',
        key: 'all',
        label: t('location.allLoadedFolders'),
        detail: folderDetail(all),
        muted: all.toReview === 0,
        checked: scope.filterPath === null,
        onSelect: () => actions.filterToPath(null),
      },
      SEPARATOR('sep-all'),
      ...scope.directories.map((root): LocationMenuItem => {
        const rootEntry = entry(root, videos.filter((video) => isInsideFolder(video, root)));
        return {
          type: 'item',
          key: root,
          label: root,
          detail: folderDetail(rootEntry),
          muted: rootEntry.toReview === 0,
          checked: scope.filterPath !== null && isFolderInside(scope.filterPath, root),
          onSelect: () => actions.filterToPath(root),
        };
      }),
      ...(others.length > 0 ? [
        SEPARATOR('sep-recent'),
        { type: 'heading' as const, key: 'recent', label: t('location.openRecent') },
        ...others.map((folders): LocationMenuItem => ({
          type: 'item',
          key: `recent:${sessionKey(folders)}`,
          label: sessionLabel(shownFolders(folders, unreachable)),
          title: folders.join('\n'),
          icon: History,
          radio: false,
          onSelect: () => actions.openRecent(folders),
        })),
      ] : []),
    ],
  };
}

/** The grid's folders in grid order, for Go to Folder. */
export function listGridFolders(filteredVideos: Video[], directories: string[]): FolderEntry[] {
  const folders = new Map<string, { path: string; label: string; videos: Video[] }>();
  for (const video of filteredVideos) {
    const folderPath = getFolderPath(video);
    const entry = folders.get(folderPath);
    if (entry) entry.videos.push(video);
    else folders.set(folderPath, { path: folderPath, label: getFolderLabel(video, directories), videos: [video] });
  }
  return [...folders.values()].map(({ path, label, videos }) => ({ path, label, count: videos.length, toReview: countToReview(videos) }));
}

export interface LocationActions {
  reviewFolder: (folder: string) => void;
  reviewOnlyFolder: (folder: string) => void;
  /** Shows only this folder and everything below it in the grid; null shows every loaded folder. */
  filterToPath: (folder: string | null) => void;
  /** Whether the folder filter also shows the folders below it. */
  setIncludeSubfolders: (includeSubfolders: boolean) => void;
  regenerateThumbnails: (videos: Video[]) => void;
  reveal: (path: string) => void;
  copyPath: (path: string) => void;
  playExternally: (path: string) => void;
  openFolderSearch: () => void;
  showFolderInGrid: (folder: string) => void;
  findDuplicates: () => void;
  switchDuplicateMethod: () => void;
  openDuplicateSettings: () => void;
  backToGrid: () => void;
  /** Opens a recent session in place of the loaded folders. */
  openRecent: (folders: string[]) => void;
  /** Focuses the group number beside the duplicates part, to type a group to go to. */
  goToGroup: () => void;
  showDuplicateGroups: () => void;
}

export interface FolderMenuContext {
  mode: 'grid' | 'review';
  folder: string;
  videos: Video[];
  filteredVideos: Video[];
  directories: string[];
  /** Review can narrow to a folder unless it was opened on a fixed set of videos (duplicates). */
  canNarrowReview: boolean;
  filter?: FolderFilter | null;
}

export function buildFolderMenu(context: FolderMenuContext, actions: LocationActions): LocationMenu {
  const { folder, mode } = context;
  const folderVideos = context.videos.filter((video) => isInsideFolder(video, folder));
  const hasOwnVideos = context.videos.some((video) => normalizeFolder(getFolderPath(video)) === normalizeFolder(folder));
  const items: LocationMenuItem[] = [];

  if (mode === 'grid' && hasOwnVideos) {
    items.push({ type: 'item', key: 'review', label: t('location.reviewThisFolder'), icon: Play, onSelect: () => actions.reviewFolder(folder) });
  }
  if (mode === 'review' && hasOwnVideos) {
    if (context.canNarrowReview) {
      items.push({ type: 'item', key: 'review-only', label: t('location.reviewOnlyThisFolder'), icon: Filter, onSelect: () => actions.reviewOnlyFolder(folder) });
    }
    items.push({ type: 'item', key: 'show-in-grid', label: t('location.showFolderInGrid'), icon: LayoutGrid, onSelect: () => actions.showFolderInGrid(folder) });
  }
  const { filter } = context;
  if (mode === 'grid' && filter && normalizeFolder(filter.path) === normalizeFolder(folder)) {
    items.push({
      type: 'item',
      key: 'subfolders',
      label: t('location.includeSubfolders'),
      checked: filter.includeSubfolders,
      onSelect: () => actions.setIncludeSubfolders(!filter.includeSubfolders),
    });
  }
  if (mode === 'grid' && folderVideos.length > 0) {
    items.push({ type: 'item', key: 'thumbs', label: t('location.regenerateThumbnails'), icon: RefreshCw, onSelect: () => actions.regenerateThumbnails(folderVideos) });
  }
  items.push(
    SEPARATOR('sep-path'),
    { type: 'item', key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), icon: FolderOpen, onSelect: () => actions.reveal(folder) },
    { type: 'item', key: 'copy', label: t('location.copyPath'), icon: Copy, onSelect: () => actions.copyPath(folder) },
  );

  const firstFolder = context.filteredVideos[0] && getFolderPath(context.filteredVideos[0]);
  if (mode === 'grid' && context.filteredVideos.some((video) => getFolderPath(video) !== firstFolder)) {
    items.push(SEPARATOR('sep-go'), {
      type: 'item', key: 'go-to', label: t('location.goToFolder'), icon: FolderTree, detail: `${modKeyName()}+G`, onSelect: actions.openFolderSearch,
    });
  }

  return {
    kind: 'folder',
    title: lastPart(folder),
    detail: describeFolder(context.videos, folder),
    items: trimSeparators(items),
  };
}

/**
 * Behind the "…" before the loaded folder: where that folder is on disk. Its actions act on the loaded
 * folder itself, because the main process refuses paths outside the loaded folders (open-in-explorer).
 */
export function buildParentsMenu(folder: string, actions: LocationActions): LocationMenu {
  return {
    kind: 'folder',
    title: folder,
    items: [
      { type: 'item', key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), icon: FolderOpen, onSelect: () => actions.reveal(folder) },
      { type: 'item', key: 'copy', label: t('location.copyPath'), icon: Copy, onSelect: () => actions.copyPath(folder) },
    ],
  };
}

const STATUS_LABEL_KEYS: Record<VideoStatus, MessageKey> = {
  pending: 'location.statusToReview',
  keep: 'sidebar.statusKeep',
  delete: 'sidebar.statusDelete',
  skipped: 'sidebar.statusSkipped',
};

export function buildVideoMenu(video: Video, canNarrowReview: boolean, actions: LocationActions): LocationMenu {
  const folder = getFolderPath(video);
  const facts = [
    formatSize(video.sizeBytes),
    video.durationSecs ? formatDuration(video.durationSecs) : '',
    formatResolutionLabel(video.width, video.height),
    t(STATUS_LABEL_KEYS[video.status]),
  ].filter(Boolean);
  const items: LocationMenuItem[] = [
    { type: 'item', key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), icon: FolderOpen, onSelect: () => actions.reveal(video.path) },
    { type: 'item', key: 'external', label: t('location.playExternally'), icon: ExternalLink, onSelect: () => actions.playExternally(video.path) },
    { type: 'item', key: 'copy', label: t('location.copyPath'), icon: Copy, onSelect: () => actions.copyPath(video.path) },
    SEPARATOR('sep-folder'),
  ];
  if (canNarrowReview) {
    items.push({ type: 'item', key: 'review-only', label: t('location.reviewOnlyThisFolder'), icon: Filter, onSelect: () => actions.reviewOnlyFolder(folder) });
  }
  items.push({ type: 'item', key: 'show-in-grid', label: t('location.showFolderInGrid'), icon: LayoutGrid, onSelect: () => actions.showFolderInGrid(folder) });
  return { kind: 'video', title: lastPart(video.path), detail: facts.join(' · '), items };
}

/** Space freed by deleting every video in each group except the one it suggests keeping. */
export function reclaimableBytes(groups: DuplicateGroup[], videosById: Map<string, Video>): number {
  let total = 0;
  for (const group of groups) {
    const members = group.videoIds.map((id) => videosById.get(id)).filter((video): video is Video => Boolean(video));
    const keeperId = group.manualSuggestedKeeperId ?? group.suggestedKeeperId;
    const keeper = members.find((video) => video.id === keeperId)
      ?? members.reduce<Video | null>((largest, video) => (!largest || video.sizeBytes > largest.sizeBytes ? video : largest), null);
    for (const video of members) {
      if (video !== keeper) total += video.sizeBytes;
    }
  }
  return total;
}

/** The partial clips list steps through entries and has no comparison method to switch. */
export function buildPartialClipsMenu(entryCount: number, groupCount: number, actions: LocationActions): LocationMenu {
  return {
    kind: 'duplicates',
    title: t('sidebar.partialClips'),
    detail: t(entryCount === 1 ? 'location.entryCountOne' : 'location.entryCountOther', { count: entryCount }),
    items: [
      { type: 'item', key: 'go-to', label: t('location.goToEntry'), icon: ListOrdered, onSelect: actions.goToGroup },
      SEPARATOR('sep-go-to'),
      { type: 'item', key: 'groups', label: t('location.showDuplicateGroups', { count: groupCount }), icon: LayoutGrid, onSelect: actions.showDuplicateGroups },
      { type: 'item', key: 'settings', label: t('sidebar.duplicateSettings'), icon: Settings, onSelect: actions.openDuplicateSettings },
      SEPARATOR('sep-back'),
      { type: 'item', key: 'back', label: t('sidebar.backToGrid'), icon: ArrowLeft, onSelect: actions.backToGrid },
    ],
  };
}

/** `otherMethod` names the comparison method the groups were not found with, to run again with it. */
export function buildDuplicatesMenu(groups: DuplicateGroup[], videos: Video[], otherMethod: string, actions: LocationActions): LocationMenu {
  const videoCount = new Set(groups.flatMap((group) => group.videoIds)).size;
  const reclaim = reclaimableBytes(groups, new Map(videos.map((video) => [video.id, video])));
  return {
    kind: 'duplicates',
    title: t('sidebar.duplicates'),
    detail: t('location.duplicatesDetail', {
      groups: t(groups.length === 1 ? 'location.groupCountOne' : 'location.groupCountOther', { count: formatNumber(groups.length) }),
      videos: t(videoCount === 1 ? 'folder.videoCountOne' : 'folder.videoCountOther', { count: formatNumber(videoCount) }),
      size: formatSize(reclaim),
    }),
    items: [
      { type: 'item', key: 'go-to', label: t('location.goToGroup'), icon: ListOrdered, onSelect: actions.goToGroup },
      SEPARATOR('sep-go-to'),
      { type: 'item', key: 'find', label: t('location.findDuplicatesAgain'), icon: ScanSearch, onSelect: actions.findDuplicates },
      { type: 'item', key: 'switch', label: t('location.findAgainWithMethod', { method: otherMethod }), icon: Shuffle, onSelect: actions.switchDuplicateMethod },
      { type: 'item', key: 'settings', label: t('sidebar.duplicateSettings'), icon: Settings, onSelect: actions.openDuplicateSettings },
      SEPARATOR('sep-back'),
      { type: 'item', key: 'back', label: t('sidebar.backToGrid'), icon: ArrowLeft, onSelect: actions.backToGrid },
    ],
  };
}
