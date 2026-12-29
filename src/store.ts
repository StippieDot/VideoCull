import { rebuildDuplicateGroups } from './duplicateGroupRebuild';
import { findPartialClipSync } from './compareSync';
import { describeDuplicateRun, restoreStoredResults, toStoredResults } from './duplicateResultsPersistence';
import { create } from 'zustand';
import type {
  AppSettings, DuplicateComparisonMode, DuplicateGroup,
  Video, VideoStatus, VideoStats, SidebarAggregates, VideoStore, ThumbReadyEvent,
  ScanProgress, ThumbProgress, UndoEntry,
  StatusFilter, SortField, SortOrder, FolderSortField, ViewSortState, FolderFilter, RatingFilter, ResolutionBucket,
  ToastInput, ToastKind, RecentSession, SavedSession, PartialClipKind, QueuedAction, TagDefinition,
} from './types';
import { countTags, createTagId, findTagByName, matchesTagFilter, MAX_TAG_NAME_LENGTH, moveTagTo, nextTagColor, reconcileFolderTags, restoreFoundTags, tagStateOf, withTag } from './tags';
import { queuedActionKey } from './actionQueue';
import { DEFAULT_DUPLICATE_SETTINGS, DEFAULT_FEATURES, DEFAULT_KEYBINDS, DEFAULT_WHEEL_SEEK_SENSITIVITY, migrateSettings, normalizeFeatureSettings } from './keybind-defaults';
import { checkSessionFolders, folderKey, pruneRecentSessions, rememberSession, sameSessionFolders, sessionKey } from './sessions';
import { recordDevPerf } from './perf-dev';
import { changeAffectsCurrentView, patchFilteredVideosPreservingOrder, type InvalidationField } from './store-invalidation';
import {
  createEmptyResolutionCounts,
  detectVideoCompatibility,
  folderInsideTest,
  formatCodecLabel,
  formatFileType,
  formatRecentPath,
  getResolutionBucket,
  isFolderInside,
  normalizeFolder,
} from './utils';
import { getPreloadedColorTheme } from './theme';
import { applyLanguageSetting, t } from './i18n';
import { buildUndoEntry, editsFor, reviewFieldsOf, STATUS_LABELS, type ReviewEdit } from './undo-history';
import {
  applyKeeperOrderToGroups,
  chooseSuggestedKeeperId,
  KEEPER_RESOLUTION_MARGIN_SHARE,
  rankKeeperCandidates,
  resolutionSortValue,
} from './keeperRanking';
import {
  findRootForVideo,
  folderLabel,
  hasPendingReviewSaves,
  isPathInsideRoot,
  persistReviewState,
  plural,
  resetAllRetryQueues,
  setReviewPersistenceNotifier,
} from './reviewPersistence';

export { KEEPER_RESOLUTION_MARGIN_SHARE, chooseSuggestedKeeperId };
export const flushPendingReviewSaves = resetAllRetryQueues;

function indexVideosById(videos: Video[]): Record<string, Video> {
  const byId: Record<string, Video> = {};
  for (const video of videos) byId[video.id] = video;
  return byId;
}

// Getters so the names follow the current language.
export const DUPLICATE_METHOD_NAMES: Record<DuplicateComparisonMode, string> = {
  get phash() { return t('logic.duplicateMethodPhash'); },
  get visual() { return t('logic.duplicateMethodVisual'); },
};

/** The method other than the one the shown duplicates were found with (or the setting, before any run). */
export function otherDuplicateMethod(state: Pick<VideoStore, 'lastDuplicateMethod' | 'settings'>): DuplicateComparisonMode {
  return (state.lastDuplicateMethod ?? state.settings.duplicates.comparisonMode) === 'phash' ? 'visual' : 'phash';
}

function thumbnailIndex(filePath: string): number | null {
  const basename = filePath.split(/[\\/]/).pop() ?? filePath;
  const match = basename.match(/thumb[_-]?(\d+)/i);
  return match ? Number(match[1]) : null;
}

function orderedThumbnails(thumbnails: string[] | undefined): string[] {
  if (!Array.isArray(thumbnails)) return [];
  if (thumbnails.length < 2) return thumbnails;
  const ordered = [...thumbnails].sort((a, b) => {
    const aIndex = thumbnailIndex(a);
    const bIndex = thumbnailIndex(b);
    if (aIndex !== null && bIndex !== null && aIndex !== bIndex) {
      return aIndex - bIndex;
    }
    const aBase = a.split(/[\\/]/).pop() ?? a;
    const bBase = b.split(/[\\/]/).pop() ?? b;
    return aBase.localeCompare(bBase, undefined, { numeric: true, sensitivity: 'base' });
  });
  return ordered.every((thumbnail, index) => thumbnail === thumbnails[index]) ? thumbnails : ordered;
}

let reviewSeekRequestCounter = 0;

const folderByVideo = new WeakMap<Video, string>();

function getFolder(v: Video): string {
  const cached = folderByVideo.get(v);
  if (cached !== undefined) return cached;
  const separatorIndex = Math.max(v.path.lastIndexOf('/'), v.path.lastIndexOf('\\'));
  const folder = separatorIndex >= 0 ? v.path.slice(0, separatorIndex) : '';
  folderByVideo.set(v, folder);
  return folder;
}

// localeCompare with options builds a collator per call, which dominates sorting large sessions.
const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const FOLDER_COLLATOR = new Intl.Collator();

type FilterInputs = Pick<VideoStore, 'videos' | 'searchQuery' | 'statusFilter' | 'minSizeFilter' | 'maxSizeFilter' | 'minDurationFilter' | 'maxDurationFilter' | 'folderFilter' | 'minRatingFilter' | 'favoritesFilter' | 'tagFilter' | 'incompatibleFilter' | 'duplicateFilter' | 'resolutionFilter'>;

/** The videos every filter lets through, in session order. */
function applyFilters(state: FilterInputs): Video[] {
  let filtered = state.videos;
  const minSizeFilter = Math.max(0, Math.floor(state.minSizeFilter));
  const maxSizeFilter = state.maxSizeFilter === null
    ? null
    : Math.max(minSizeFilter, Math.floor(state.maxSizeFilter));
  const minDurationFilter = Math.max(0, Math.floor(state.minDurationFilter));
  const maxDurationFilter = state.maxDurationFilter === null
    ? null
    : Math.max(minDurationFilter, Math.floor(state.maxDurationFilter));

  const searchQuery = state.searchQuery.trim().toLowerCase();
  if (searchQuery) {
    filtered = filtered.filter((video) => (
      video.filename.toLowerCase().includes(searchQuery) ||
      video.path.toLowerCase().includes(searchQuery)
    ));
  }

  if (state.statusFilter !== 'all') {
    filtered = filtered.filter((v) => v.status === state.statusFilter);
  }

  if (minSizeFilter > 0) {
    filtered = filtered.filter((v) => v.sizeBytes >= minSizeFilter);
  }
  if (maxSizeFilter !== null) {
    filtered = filtered.filter((v) => v.sizeBytes <= maxSizeFilter);
  }

  if (minDurationFilter > 0 || maxDurationFilter !== null) {
    filtered = filtered.filter((v) => {
      if (!Number.isFinite(v.durationSecs)) return false;
      const duration = v.durationSecs ?? 0;
      if (minDurationFilter > 0 && duration < minDurationFilter) return false;
      return maxDurationFilter === null || duration <= maxDurationFilter;
    });
  }

  const { folderFilter } = state;
  if (folderFilter) {
    const exactKey = normalizeFolder(folderFilter.path);
    const matches = folderFilter.includeSubfolders
      ? folderInsideTest(folderFilter.path)
      : (folder: string) => normalizeFolder(folder) === exactKey;
    filtered = filtered.filter((v) => matches(getFolder(v)));
  }

  if (state.minRatingFilter > 0) {
    filtered = filtered.filter((v) => (v.rating ?? 0) >= state.minRatingFilter);
  }

  if (state.favoritesFilter) {
    filtered = filtered.filter((v) => Boolean(v.favorite));
  }

  if (state.tagFilter.length > 0) {
    filtered = filtered.filter((v) => matchesTagFilter(v, state.tagFilter));
  }

  if (state.incompatibleFilter) {
    filtered = filtered.filter((v) => v.compatible === false);
  }

  if (state.duplicateFilter) {
    filtered = filtered.filter((v) => Boolean(v.duplicateGroupId));
  }

  if (state.resolutionFilter.length > 0) {
    const allowed = new Set(state.resolutionFilter);
    filtered = filtered.filter((v) => {
      const bucket = getResolutionBucket(v.width, v.height);
      return bucket !== null && allowed.has(bucket);
    });
  }
  return filtered;
}

function computeFiltered(state: FilterInputs & Pick<VideoStore, 'sortBy' | 'sortOrder' | 'groupByFolder' | 'folderSortBy' | 'folderSortOrder'>): Video[] {
  const startedAt = import.meta.env.DEV ? performance.now() : 0;
  let filtered = applyFilters(state);
  if (filtered === state.videos) filtered = [...filtered];

  const getSortCmp = (a: Video, b: Video): number => {
    switch (state.sortBy) {
      case 'name':
        return NAME_COLLATOR.compare(a.filename, b.filename);
      case 'size':
        return a.sizeBytes - b.sizeBytes;
      case 'duration':
        return (a.durationSecs || 0) - (b.durationSecs || 0);
      case 'date': {
        const dateA = a.metadataDate || a.date || 0;
        const dateB = b.metadataDate || b.date || 0;
        return dateA - dateB;
      }
      case 'rating':
        return (a.rating ?? 0) - (b.rating ?? 0);
      case 'resolution': {
        const resolutionA = resolutionSortValue(a);
        const resolutionB = resolutionSortValue(b);
        if (resolutionA.tier !== resolutionB.tier) return resolutionA.tier - resolutionB.tier;
        if (resolutionA.pixels !== resolutionB.pixels) return resolutionA.pixels - resolutionB.pixels;
        if (resolutionA.longestEdge !== resolutionB.longestEdge) {
          return resolutionA.longestEdge - resolutionB.longestEdge;
        }
        return resolutionA.shortestEdge - resolutionB.shortestEdge;
      }
      case 'fps':
        return (a.fps ?? 0) - (b.fps ?? 0);
      case 'status': {
        const statusRank: Record<VideoStatus, number> = { keep: 0, pending: 1, skipped: 2, delete: 3 };
        const diff = statusRank[a.status] - statusRank[b.status];
        return diff !== 0 ? diff : NAME_COLLATOR.compare(a.filename, b.filename);
      }
      case 'codec': {
        const cmp = NAME_COLLATOR.compare(formatCodecLabel(a.videoCodec), formatCodecLabel(b.videoCodec));
        return cmp !== 0 ? cmp : NAME_COLLATOR.compare(a.filename, b.filename);
      }
      case 'bitrate': {
        const diff = (a.totalBitrate ?? a.videoBitrate ?? 0) - (b.totalBitrate ?? b.videoBitrate ?? 0);
        return diff !== 0 ? diff : NAME_COLLATOR.compare(a.filename, b.filename);
      }
      case 'type': {
        const cmp = NAME_COLLATOR.compare(formatFileType(a), formatFileType(b));
        return cmp !== 0 ? cmp : NAME_COLLATOR.compare(a.filename, b.filename);
      }
      case 'folder': {
        const cmp = FOLDER_COLLATOR.compare(getFolder(a), getFolder(b));
        return cmp !== 0 ? cmp : NAME_COLLATOR.compare(a.filename, b.filename);
      }
    }
  };

  if (state.groupByFolder) {
    let folderMetricMap: Map<string, number> | null = null;
    if (state.folderSortBy === 'size' || state.folderSortBy === 'unreviewed') {
      folderMetricMap = new Map();
      for (const v of state.videos) {
        if (state.folderSortBy === 'unreviewed' && v.status !== 'pending') continue;
        const folder = getFolder(v);
        const delta = state.folderSortBy === 'size' ? v.sizeBytes : 1;
        folderMetricMap.set(folder, (folderMetricMap.get(folder) || 0) + delta);
      }
    }

    const videosByFolder = new Map<string, Video[]>();
    for (const video of filtered) {
      const folder = getFolder(video);
      const folderVideos = videosByFolder.get(folder) ?? [];
      folderVideos.push(video);
      videosByFolder.set(folder, folderVideos);
    }
    const folderEntries = Array.from(videosByFolder.entries());
    folderEntries.sort(([folderA], [folderB]) => {
      if (folderMetricMap) {
        const metricCmp = (folderMetricMap.get(folderA) || 0) - (folderMetricMap.get(folderB) || 0);
        if (metricCmp !== 0) {
          return state.folderSortOrder === 'asc' ? metricCmp : -metricCmp;
        }
        // Keep tied metric folders in A-to-Z order even when sorting descending.
        return FOLDER_COLLATOR.compare(folderA, folderB);
      }
      const nameCmp = FOLDER_COLLATOR.compare(folderA, folderB);
      return state.folderSortOrder === 'asc' ? nameCmp : -nameCmp;
    });

    filtered = [];
    for (const [, folderVideos] of folderEntries) {
      folderVideos.sort((a, b) => {
        const cmp = getSortCmp(a, b);
        return state.sortOrder === 'asc' ? cmp : -cmp;
      });
      for (const video of folderVideos) filtered.push(video);
    }
  } else {
    filtered.sort((a, b) => {
      const cmp = getSortCmp(a, b);
      return state.sortOrder === 'asc' ? cmp : -cmp;
    });
  }
  recordDevPerf('computeFiltered', performance.now() - startedAt, { items: state.videos.length });
  return filtered;
}

function normalizeSortForGrouping(sortBy: SortField, groupByFolder: boolean): SortField {
  return groupByFolder && sortBy === 'folder' ? 'name' : sortBy;
}

const DEFAULT_VIEW_SORT_STATE: ViewSortState = {
  sortBy: 'name',
  sortOrder: 'asc',
  groupByFolder: true,
  folderSortBy: 'name',
  folderSortOrder: 'asc',
};

function pickViewSortState(state: Pick<VideoStore, 'sortBy' | 'sortOrder' | 'groupByFolder' | 'folderSortBy' | 'folderSortOrder'>): ViewSortState {
  return {
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
    groupByFolder: state.groupByFolder,
    folderSortBy: state.folderSortBy,
    folderSortOrder: state.folderSortOrder,
  };
}

function sanitizeViewSortEntry(
  entry: ViewSortState,
  mergedSettings: VideoStore['settings'],
  overrides: { defaultSortChanged?: boolean; defaultSortOrderChanged?: boolean; defaultGroupByFolderChanged?: boolean } = {},
): ViewSortState {
  const rawSortBy =
    (!mergedSettings.features.ratings && entry.sortBy === 'rating') ||
    (!mergedSettings.features.codecBadges && (entry.sortBy === 'resolution' || entry.sortBy === 'fps' || entry.sortBy === 'codec' || entry.sortBy === 'bitrate'))
      ? 'name'
      : (overrides.defaultSortChanged ? mergedSettings.defaultSortBy : entry.sortBy);
  const groupByFolder = overrides.defaultGroupByFolderChanged ? mergedSettings.defaultGroupByFolder : entry.groupByFolder;
  return {
    sortBy: normalizeSortForGrouping(rawSortBy, groupByFolder),
    sortOrder: overrides.defaultSortOrderChanged ? mergedSettings.defaultSortOrder : entry.sortOrder,
    groupByFolder,
    folderSortBy: entry.folderSortBy,
    folderSortOrder: entry.folderSortOrder,
  };
}

function syncActiveViewSort(current: VideoStore, patch: Partial<ViewSortState>): Partial<VideoStore> {
  const nextEntry: ViewSortState = {
    ...pickViewSortState(current),
    ...patch,
  };
  nextEntry.sortBy = normalizeSortForGrouping(nextEntry.sortBy, nextEntry.groupByFolder);
  const nextState = { ...current, ...nextEntry };
  return {
    ...nextEntry,
    viewSortState: {
      ...current.viewSortState,
      [current.gridViewMode]: nextEntry,
    },
    filteredVideos: computeFiltered(nextState),
  };
}

function applyFilterPatch(
  current: VideoStore,
  patch: Partial<VideoStore>,
  pruneSelection = false,
): Partial<VideoStore> {
  const nextState = { ...current, ...patch };
  const filteredVideos = computeFiltered(nextState);
  if (!pruneSelection) {
    return {
      ...patch,
      filteredVideos,
      reviewIndex: 0,
    };
  }
  const visibleIds = new Set(filteredVideos.map((video) => video.id));
  const gridSelectionIds = new Set(
    Array.from(current.gridSelectionIds).filter((id) => visibleIds.has(id)),
  );
  const gridSelectionAnchorId = current.gridSelectionAnchorId && visibleIds.has(current.gridSelectionAnchorId)
    ? current.gridSelectionAnchorId
    : null;
  return {
    ...patch,
    filteredVideos,
    gridSelectionIds,
    gridSelectionAnchorId,
    reviewIndex: 0,
  };
}

function arraysEqual<T>(a: T[], b: T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function computeStats(videos: Video[]): VideoStats {
  const startedAt = import.meta.env.DEV ? performance.now() : 0;
  const stats = {
    total: videos.length,
    pending: 0,
    skipped: 0,
    keep: 0,
    delete: 0,
    totalSize: 0,
    deleteSize: 0,
  };
  for (const video of videos) {
    if (video.status === 'pending') stats.pending += 1;
    else if (video.status === 'skipped') stats.skipped += 1;
    else if (video.status === 'keep') stats.keep += 1;
    else if (video.status === 'delete') stats.delete += 1;
    stats.totalSize += video.sizeBytes;
    if (video.status === 'delete') stats.deleteSize += video.sizeBytes;
  }
  recordDevPerf('computeStats', performance.now() - startedAt, { items: videos.length });
  return stats;
}

function computeSidebarAggregates(videos: Video[]): SidebarAggregates {
  let maxSizeBytes = 0;
  let maxDurationSeconds = 0;
  let duplicateCount = 0;
  let incompatibleCount = 0;
  const resolutionCounts = createEmptyResolutionCounts();

  for (const video of videos) {
    if (Number.isFinite(video.sizeBytes) && video.sizeBytes > maxSizeBytes) {
      maxSizeBytes = video.sizeBytes;
    }
    if (Number.isFinite(video.durationSecs) && (video.durationSecs ?? 0) > maxDurationSeconds) {
      maxDurationSeconds = video.durationSecs ?? 0;
    }
    if (video.duplicateGroupId) duplicateCount += 1;
    if (video.compatible === false) incompatibleCount += 1;
    const bucket = getResolutionBucket(video.width, video.height);
    if (bucket) resolutionCounts[bucket] += 1;
  }

  return {
    maxSizeBytes,
    maxDurationSeconds,
    duplicateCount,
    incompatibleCount,
    resolutionCounts,
  };
}

function changeAffectsSidebarAggregates(changedFields: Iterable<InvalidationField>): boolean {
  for (const field of changedFields) {
    switch (field) {
      case 'duration':
      case 'size':
      case 'compatible':
      case 'duplicate':
      case 'resolution':
        return true;
      case 'thumbnails':
      case 'metadataDate':
      case 'rating':
      case 'favorite':
      case 'tags':
      case 'status':
      case 'fps':
        break;
      default:
        return true;
    }
  }

  return false;
}

function resolveMediaBatchCompatibility(previousVideo: Video, item: ThumbReadyEvent): boolean {
  if (item.compatible !== undefined) return item.compatible;
  if (item.containerFormat === undefined && item.videoCodec === undefined) {
    return previousVideo.compatible ?? false;
  }

  const containerFormat = item.containerFormat ?? previousVideo.containerFormat;
  const videoCodec = item.videoCodec ?? previousVideo.videoCodec;
  return detectVideoCompatibility(containerFormat, videoCodec, previousVideo.path);
}

type VideoStateUpdateOptions = {
  duplicateFilter?: boolean;
  duplicateGroups?: DuplicateGroup[];
  duplicateGroupsMode?: boolean;
  recomputeStats?: boolean;
  recomputeSidebarAggregates?: boolean;
  reviewIndex?: number;
  undoStack?: UndoEntry[];
};

function buildVideoStateUpdate(
  currentState: VideoStore,
  videos: Video[],
  changedFields: Iterable<InvalidationField>,
  options: VideoStateUpdateOptions = {}
) {
  const changedFieldList = Array.from(changedFields);
  const nextState = {
    ...currentState,
    videos,
    duplicateFilter: options.duplicateFilter ?? currentState.duplicateFilter,
    duplicateGroups: options.duplicateGroups ?? currentState.duplicateGroups,
    duplicateGroupsMode: options.duplicateGroupsMode ?? currentState.duplicateGroupsMode,
  };

  const filteredVideos = changeAffectsCurrentView(changedFieldList, nextState)
    ? computeFiltered(nextState)
    : patchFilteredVideosPreservingOrder(currentState.filteredVideos, videos);
  const sidebarAggregates = (options.recomputeSidebarAggregates ?? changeAffectsSidebarAggregates(changedFieldList))
    ? computeSidebarAggregates(videos)
    : currentState.sidebarAggregates;

  const videosById = indexVideosById(videos);

  return {
    videos,
    videosById,
    filteredVideos,
    sidebarAggregates,
    ...(options.duplicateFilter !== undefined ? { duplicateFilter: options.duplicateFilter } : {}),
    ...(options.duplicateGroups !== undefined ? { duplicateGroups: options.duplicateGroups } : {}),
    ...(options.duplicateGroupsMode !== undefined ? { duplicateGroupsMode: options.duplicateGroupsMode } : {}),
    ...(options.undoStack !== undefined ? { undoStack: options.undoStack } : {}),
    ...(options.reviewIndex !== undefined ? { reviewIndex: options.reviewIndex } : {}),
    ...(options.recomputeStats ? { stats: computeStats(videos) } : {}),
  };
}

function duplicatePairKey(aId: string, bId: string): string {
  return aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
}

function normalizeDuplicatePairKey(pairKey: string): string | null {
  if (typeof pairKey !== 'string') return null;
  const parts = pairKey.toLowerCase().split('|');
  if (parts.length !== 2 || !parts.every((part) => /^[0-9a-f]{16}$/.test(part))) return null;
  if (parts[0] === parts[1]) return null;
  return duplicatePairKey(parts[0], parts[1]);
}

function applyDuplicateGroupsToVideos(videos: Video[], groups: DuplicateGroup[]): Video[] {
  const groupByVideo = new Map<string, DuplicateGroup>();
  for (const group of groups) {
    for (const videoId of group.videoIds) groupByVideo.set(videoId, group);
  }

  return videos.map((video) => {
    const group = groupByVideo.get(video.id);
    if (!group) {
      if (
        video.duplicateGroupId == null &&
        video.duplicateSimilarity == null &&
        video.duplicateMatchType == null &&
        !video.duplicateSuggestedKeeper &&
        !video.duplicateExact &&
        !video.duplicateGroupSize &&
        video.duplicateMatchReason == null
      ) return video;
      return {
        ...video,
        duplicateGroupId: null,
        duplicateSimilarity: null,
        duplicateMatchType: null,
        duplicateSuggestedKeeper: false,
        duplicateExact: false,
        duplicateGroupSize: 0,
        duplicateMatchReason: null,
      };
    }

    return {
      ...video,
      duplicateGroupId: group.id,
      duplicateSimilarity: group.similarity,
      duplicateMatchType: group.matchType,
      duplicateSuggestedKeeper: group.suggestedKeeperId === video.id,
      duplicateExact: group.matchType === 'exact' || Boolean(group.exactVideoIds?.includes(video.id)),
      duplicateGroupSize: group.videoIds.length,
      duplicateMatchReason: group.reason,
    };
  });
}

function uniqueVideoIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter(Boolean)));
}

/**
 * Rebuilds duplicate groups from their remaining pairs: a removed member also takes away the matches
 * that only it linked, and groups left with fewer than two members disappear.
 */
function groupsWithoutVideos(
  groups: DuplicateGroup[],
  removedVideoIds: Set<string>,
  videos: Video[],
  settings: AppSettings['duplicates'],
): DuplicateGroup[] {
  if (removedVideoIds.size === 0) return groups;
  return applyKeeperOrderToGroups(
    rebuildDuplicateGroups(groups, { removedVideoIds }, new Map(videos.map((video) => [video.id, video]))),
    videos,
    settings.keeperOrder,
    settings.codecOrder,
  );
}

function getReviewScopeIdsForVideo(videoId: string, scopeIds: string[] | undefined, videos: Video[], filteredVideos: Video[]): string[] {
  const explicitScope = uniqueVideoIds(scopeIds ?? []);
  if (explicitScope.includes(videoId)) return explicitScope;

  const filteredScope = filteredVideos.map((video) => video.id);
  if (filteredScope.includes(videoId)) return filteredScope;

  const allScope = videos.map((video) => video.id);
  return allScope.includes(videoId) ? allScope : [];
}

function getVideoByReviewIndex(videos: Video[], scopeIds: string[] | null, fallbackVideos: Video[], reviewIndex: number): Video | null {
  if (scopeIds && scopeIds.length > 0) {
    const byId = new Map(videos.map((video) => [video.id, video]));
    const videoId = scopeIds[reviewIndex];
    return videoId ? byId.get(videoId) ?? null : null;
  }
  return fallbackVideos[reviewIndex] ?? null;
}

/** Settings with `session` as the one to reopen and at the front of the recents. */
// Counts every change to the session to reopen, so settings loaded meanwhile can tell it changed,
// also when it was closed (back to null).
let sessionChangeCount = 0;

function withSession(settings: AppSettings, session: SavedSession, replacing?: string[]): AppSettings {
  sessionChangeCount += 1;
  return {
    ...settings,
    lastSession: session,
    recentSessions: rememberSession(settings.recentSessions, session, Date.now(), replacing),
  };
}

let settingsWrites: Promise<boolean> = Promise.resolve(true);

function changedSettings(next: AppSettings, saved: Partial<AppSettings>): Partial<AppSettings> {
  const savedValues = saved as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(savedValues[key])),
  ) as Partial<AppSettings>;
}

/**
 * The one renderer path that writes settings. Writes run one at a time and read the store when they start,
 * so a save queued behind a slow one sends the newest values, and only the keys that changed since the last
 * confirmed write (main merges them onto its copy). Resolves false when main could not write the file.
 */
export function persistSettings(): Promise<boolean> {
  const api = window.electronAPI;
  if (!api) return Promise.resolve(true);
  const write = async () => {
    const { settings, persistedSettings } = useStore.getState();
    const patch = changedSettings(settings, persistedSettings);
    if (Object.keys(patch).length === 0) return true;
    const ok = await api.saveConfig(patch).catch((err: unknown) => {
      console.error('[store] Failed to save settings:', err);
      return false;
    });
    if (ok) useStore.setState((state) => ({ persistedSettings: { ...state.persistedSettings, ...patch } }));
    return ok;
  };
  const next = settingsWrites.then(write, write);
  settingsWrites = next;
  return next;
}

export function saveSettingsQuietly(): void {
  void persistSettings().then((ok) => {
    if (ok) return;
    console.error('[store] Settings could not be saved');
    useStore.getState().pushToast({
      title: t('store.settingsNotSavedTitle'),
      detail: t('store.settingsNotSavedDetail'),
      kind: 'error',
      dedupeKey: 'settings-save-failed',
    });
  });
}

function uniqueDirectories(dirs: string[]): string[] {
  const result: string[] = [];
  for (const dir of dirs) {
    const key = normalizeFolder(dir);
    if (result.some((existing) => isPathInsideRoot(dir, existing))) continue;
    for (let i = result.length - 1; i >= 0; i -= 1) {
      const existing = result[i];
      if (normalizeFolder(existing) !== key && isPathInsideRoot(existing, dir)) {
        result.splice(i, 1);
      }
    }
    result.push(dir);
  }
  return result;
}

const DEFAULT_TOAST_DURATION_MS = 4200;
const IMPORTANT_TOAST_DURATION_MS = 7000;
const TOAST_DEDUPE_WINDOW_MS = 2500;
const MAX_VISIBLE_TOASTS = 5;
let toastIdCounter = 0;
const toastTimers = new Map<number, { timer: ReturnType<typeof setTimeout>; endsAt: number }>();
/** Time left on toasts held open while the pointer or focus is on them. */
const pausedToastRemaining = new Map<number, number>();
const recentToastByKey = new Map<string, number>();

function scheduleToastDismiss(id: number, delayMs: number, dismiss: (id: number) => void) {
  const timer = setTimeout(() => {
    toastTimers.delete(id);
    dismiss(id);
  }, delayMs);
  toastTimers.set(id, { timer, endsAt: Date.now() + delayMs });
}

function pruneRecentToastKeys(now: number) {
  for (const [key, lastShownAt] of recentToastByKey) {
    if (now - lastShownAt >= TOAST_DEDUPE_WINDOW_MS) {
      recentToastByKey.delete(key);
    }
  }
}

type StoreGet = () => VideoStore;
type StoreSet = (partial: Partial<VideoStore>) => void;

/** Writes review values to the videos and saves them; `extra` lands in the same store update. */
function applyReviewEdits(get: StoreGet, set: StoreSet, edits: ReviewEdit[], extra: Partial<VideoStore>) {
  const stateBefore = get();
  const valuesById = new Map(edits.map((edit) => [edit.videoId, edit.values]));
  const changedVideos: Video[] = [];
  const videos = stateBefore.videos.map((video) => {
    const values = valuesById.get(video.id);
    if (!values) return video;
    const next = { ...video, ...values };
    changedVideos.push(next);
    return next;
  });
  const fields = [...new Set(edits.flatMap((edit) => reviewFieldsOf(edit.values)))];
  // Bookmarks affect no filter, sort or count, so they never invalidate the view.
  const viewFields = fields.filter((field): field is 'status' | 'rating' | 'favorite' | 'tags' => field !== 'bookmarks');
  set({
    ...buildVideoStateUpdate(stateBefore, videos, viewFields, { recomputeStats: fields.includes('status') }),
    ...extra,
  });
  const stateNow = get();
  persistReviewState(stateNow.directory, stateNow.directories, changedVideos, fields);
}

/** Every review edit goes through here, so each one can be undone and redone. */
function recordReviewEdit(get: StoreGet, set: StoreSet, action: string, edits: ReviewEdit[]) {
  const entry = buildUndoEntry(get().videos, action, edits);
  if (!entry) return;
  applyReviewEdits(get, set, editsFor(entry, 'after'), { undoStack: [...get().undoStack, entry], redoStack: [] });
}

function moveThroughHistory(get: StoreGet, set: StoreSet, direction: 'undo' | 'redo'): UndoEntry | null {
  const { undoStack, redoStack, historyJump } = get();
  const source = direction === 'undo' ? undoStack : redoStack;
  const entry = source[source.length - 1];
  if (!entry) return null;
  const rest = source.slice(0, -1);
  const videoIds = entry.changes.map((change) => change.videoId);
  applyReviewEdits(get, set, editsFor(entry, direction === 'undo' ? 'before' : 'after'), {
    undoStack: direction === 'undo' ? rest : [...undoStack, entry],
    redoStack: direction === 'undo' ? [...redoStack, entry] : rest,
    historyJump: { videoIds, id: (historyJump?.id ?? 0) + 1 },
  });

  // The grid scrolls to the changed video when it is shown; Review follows historyJump itself.
  const state = get();
  if (!state.reviewMode && !state.duplicateGroupsMode) {
    const shownId = state.filteredVideos.find((video) => videoIds.includes(video.id))?.id;
    if (shownId) set({ gridVideoJump: { videoId: shownId, id: (state.gridVideoJump?.id ?? 0) + 1 } });
  }

  const opposite = direction === 'undo' ? 'redo' : 'undo';
  state.pushToast({
    title: direction === 'undo' ? t('store.undone') : t('store.redone'),
    detail: entry.label,
    kind: 'info',
    replaceKey: 'undo-history',
    actionLabel: direction === 'undo' ? t('common.redo') : t('common.undo'),
    action: () => { get()[opposite](); },
  });
  return entry;
}

/**
 * Runs `edit` and returns the Undo button fields for its notice. There is no button when the edit
 * recorded nothing (it changed nothing), so Undo never reverts an unrelated earlier edit, and the
 * button does nothing once a newer edit exists.
 */
export function runWithUndoAction(edit: () => void): { actionLabel?: string; action?: () => void } {
  const top = () => { const stack = useStore.getState().undoStack; return stack[stack.length - 1]; };
  const previous = top();
  edit();
  const entry = top();
  if (!entry || entry === previous) return {};
  return {
    actionLabel: t('common.undo'),
    action: () => {
      const state = useStore.getState();
      if (top() === entry) state.undo();
    },
  };
}

// Found tags already offered back this session, so a folder check does not offer them again.
const offeredTagIds = new Set<string>();

/** Changes the vocabulary and saves it; puts it back and tells the person when the save failed. */
async function saveTagVocabulary(get: StoreGet, set: StoreSet, change: (tags: TagDefinition[]) => TagDefinition[], failureTitle: string): Promise<boolean> {
  const before = get().settings.tags;
  set({ settings: { ...get().settings, tags: change(before) } });
  if (await persistSettings()) return true;
  set({ settings: { ...get().settings, tags: before } });
  get().pushToast({ title: failureTitle, detail: t('store.settingsSaveFailedDetail'), kind: 'error' });
  return false;
}

async function restoreTags(get: StoreGet, set: StoreSet, found: TagDefinition[]) {
  let renamed: ReturnType<typeof restoreFoundTags>['renamed'] = [];
  const saved = await saveTagVocabulary(get, set, (tags) => {
    const result = restoreFoundTags(tags, found);
    renamed = result.renamed;
    return result.vocabulary;
  }, t('store.tagsNotRestored'));
  if (!saved) return;
  for (const { found: restored, existing } of renamed) {
    get().pushToast({
      title: t('store.tagRestoredAs', { name: restored.name }),
      detail: t('store.tagNameExistsMergeDetail', { name: existing.name }),
      kind: 'info',
      durationMs: 15000,
      actionLabel: t('common.merge'),
      action: () => { void get().mergeTag(restored.id, existing.id); },
    });
  }
}

/**
 * Deletes a tag, or merges it into another. Not an undoable edit: folders that are not open change when they
 * load, which an undo could not take back.
 */
async function retireTag(get: StoreGet, set: StoreSet, tagId: string, intoId: string | null): Promise<boolean> {
  const { tags, tagTombstones, tagMerges } = get().settings;
  const merges = intoId
    // Tags merged into this one earlier follow it to the new tag.
    ? { ...Object.fromEntries(Object.entries(tagMerges).map(([from, into]) => [from, into === tagId ? intoId : into])), [tagId]: intoId }
    : tagMerges;
  set({
    settings: { ...get().settings, tags: tags.filter((tag) => tag.id !== tagId), tagTombstones: [...tagTombstones, tagId], tagMerges: merges },
  });
  if (!await persistSettings()) {
    set({ settings: { ...get().settings, tags, tagTombstones, tagMerges } });
    get().pushToast({ title: intoId ? t('store.tagsNotMerged') : t('store.tagNotDeleted'), detail: t('store.settingsSaveFailedDetail'), kind: 'error' });
    return false;
  }
  // Videos first, so a filter that moves to the replacing tag finds them.
  get().reconcileLoadedTags();
  const { tagFilter } = get();
  if (tagFilter.includes(tagId)) {
    get().setTagFilter([...new Set(tagFilter.flatMap((id) => (id === tagId ? intoId ?? [] : id)))]);
  }
  return true;
}

/** One key for a set of copies of one video, whatever order they come in. */
export const partialClipCopyKey = (copyIds: string[]) => [...copyIds].sort().join('|');

/** No kind chosen: every entry is shown. Choosing kinds shows only those. */
export const DEFAULT_PARTIAL_CLIP_KINDS: Record<PartialClipKind, boolean> = { sameVideo: false, excerpt: false, contains: false, sameSound: false };

const useStore = create<VideoStore>((set, get) => ({
  // ── Directory ──
  directory: null,
  directories: [],
  includeSubfolders: true,

  // ── Videos ──
  videos: [],
  videosById: {},
  filteredVideos: [],

  // ── Scanning ──
  isScanning: false,
  isVerifying: false,
  scanProgress: { found: 0, currentFile: '' },
  isDeleting: false,

  // ── Thumbnail generation ──
  isGenerating: false,
  genProgress: { current: 0, total: 0 },

  // ── Queued long-running actions ──
  queuedActions: [],

  // ── Filters & Sort ──
  searchQuery: '',
  statusFilter: 'all',
  sortBy: 'name',
  sortOrder: 'asc',
  minSizeFilter: 0,
  maxSizeFilter: null,
  minDurationFilter: 0,
  maxDurationFilter: null,
  folderFilter: null,
  minRatingFilter: 0,
  favoritesFilter: false,
  tagFilter: [],
  tagPickerVideoIds: null,
  tagPickerAnchor: null,
  tagManagerOpen: false,
  incompatibleFilter: false,
  duplicateFilter: false,
  resolutionFilter: [],
  groupByFolder: true,
  folderSortBy: 'name',
  folderSortOrder: 'asc',

  // ── View Mode ──
  reviewMode: false,
  reviewIndex: 0,
  reviewScopeIds: null,
  reviewAutoPlay: false,
  reviewSeekRequest: null,
  activeReviewVideoPath: null,
  gridTopFolder: null,
  gridFolderJump: null,
  gridVideoJump: null,
  duplicateGroupsMode: false,
  duplicateGroups: [],
  duplicateRun: null,
  partialClips: null,
  partialClipsCommonSound: 0,
  partialClipsMode: false,
  duplicateProgress: null,
  isFindingDuplicates: false,
  duplicateViewMode: 'rows',
  duplicatePathFilter: '',
  duplicateMinSimilarity: 0,
  duplicateSortBy: 'similarity',
  duplicateSortOrder: 'desc',
  partialClipSortBy: 'sharedLength',
  partialClipSortOrder: 'desc',
  partialClipKinds: DEFAULT_PARTIAL_CLIP_KINDS,
  partialClipKeepers: {},
  duplicateScrollTop: 0,
  reviewPosition: null,
  duplicatePosition: null,
  duplicateGroupJump: null,
  lastDuplicateMethod: null,
  gridSelectionIds: new Set(),
  gridSelectionAnchorId: null,
  gridViewMode: 'grid',
  viewSortState: {
    grid: { ...DEFAULT_VIEW_SORT_STATE },
    list: { ...DEFAULT_VIEW_SORT_STATE },
  },
  compareSession: null,
  // ── Card sizing ──
  cardScale: 1,

  // ── Undo stack ──
  undoStack: [],
  redoStack: [],
  historyJump: null,

  // ── Settings ──
  isSettingsModalOpen: false,
  deleteStagingOpen: false,
  persistedSettings: {},
  settings: {
    theme: getPreloadedColorTheme(),
    language: 'auto',
    cacheLocation: 'centralised',
    centralCachePath: null,
    perDriveCachePaths: {},
    autoPruneMissingSubfolderCache: false,
    removeEmptyFoldersAfterDelete: false,
    rescanAfterDelete: false,
    followLinks: false,
    thumbsPerVideo: 6,
    defaultCardScale: 1,
    defaultSortBy: 'name',
    defaultSortOrder: 'asc',
    defaultGroupByFolder: true,
    keepReviewControlsVisible: false,
    seekStepSecs: 5,
    wheelSeek: true,
    wheelSeekSensitivity: DEFAULT_WHEEL_SEEK_SENSITIVITY,
    wheelSeekReversed: false,
    loopPlayback: false,
    alwaysPlayExternally: false,
    maxConcurrent: 'auto',
    cpuThreadsLimited: true,
    selectionGesture: 'both',
    skipIntroDelaySecs: 3,
    singleThumbnailBelowSecs: 10,
    hardwareAccel: false,
    keepAwakeWhileProcessing: true,
    micaTitleBar: true,
    lastSession: null,
    recentSessions: [],
    reopenLastSession: false,
    autoUpdates: true,
    globalMute: false,
    features: { ...DEFAULT_FEATURES },
    tags: [],
    tagTombstones: [],
    tagMerges: {},
    duplicates: { ...DEFAULT_DUPLICATE_SETTINGS },
    ...DEFAULT_KEYBINDS,
  },

  // ── Statistics ──
  stats: { total: 0, pending: 0, skipped: 0, keep: 0, delete: 0, totalSize: 0, deleteSize: 0 },
  sidebarAggregates: { maxSizeBytes: 0, maxDurationSeconds: 0, duplicateCount: 0, incompatibleCount: 0, resolutionCounts: createEmptyResolutionCounts() },

  // ── Notifications ──
  toasts: [],

  unreachableFolders: new Set(),

  // ── Actions ──
  setDirectory: async (dir: string | null) => {
    if (dir !== null) {
      await get().openSession({ folders: [dir], includeSubfolders: get().includeSubfolders });
      return;
    }
    if (hasPendingReviewSaves()) await resetAllRetryQueues();
    void window.electronAPI?.cancelFinishAction?.();
    // A session closed on purpose stays closed at the next start.
    sessionChangeCount += 1;
    const settings = { ...get().settings, lastSession: null };
    saveSettingsQuietly();
    set({
      settings,
      directory: null,
      directories: [],
      videos: [],
      videosById: {},
      filteredVideos: [],
      stats: computeStats([]),
      sidebarAggregates: computeSidebarAggregates([]),
      searchQuery: '',
      folderFilter: null,
      resolutionFilter: [],
      reviewMode: false,
      reviewIndex: 0,
      reviewScopeIds: null,
      activeReviewVideoPath: null,
      duplicateGroupsMode: false,
      duplicateGroups: [],
      duplicateRun: null,
      partialClips: null,
      partialClipsMode: false,
      duplicateProgress: null,
      duplicateFilter: false,
      duplicatePathFilter: '',
      duplicateMinSimilarity: 0,
      duplicateSortBy: 'similarity',
      duplicateSortOrder: 'desc',
      partialClipSortBy: 'sharedLength',
      partialClipSortOrder: 'desc',
      partialClipKinds: DEFAULT_PARTIAL_CLIP_KINDS,
      partialClipKeepers: {},
      undoStack: [],
      redoStack: [],
      queuedActions: [],
      gridSelectionIds: new Set(),
      gridSelectionAnchorId: null,
      compareSession: null,
    });
  },

  openSession: async (session: SavedSession, available: string[] = session.folders) => {
    // Publishing new folders starts a scan that closes the old cache.
    if (hasPendingReviewSaves()) await resetAllRetryQueues();
    // Replacing the session ends the run a chosen sleep or shutdown belonged to; it must
    // not carry over to the processing of the next folder.
    void window.electronAPI?.cancelFinishAction?.();
    const nextDirs = uniqueDirectories(available);
    // A folder opened by hand after its drive came back is no longer shown as unavailable.
    get().markFolderReachability(nextDirs, []);
    // Folders that could not be opened stay in the saved session, so a drive that comes back is not lost.
    const settings = withSession(get().settings, { ...session, folders: uniqueDirectories(session.folders) });
    saveSettingsQuietly();
    set({
      directory: nextDirs[0] ?? null,
      directories: nextDirs,
      includeSubfolders: session.includeSubfolders,
      settings,
      searchQuery: '',
      folderFilter: null,
      resolutionFilter: [],
      reviewMode: false,
      reviewIndex: 0,
      reviewScopeIds: null,
      activeReviewVideoPath: null,
      duplicateGroupsMode: false,
      duplicateGroups: [],
      duplicateRun: null,
      partialClips: null,
      partialClipsMode: false,
      duplicateProgress: null,
      duplicateFilter: false,
      duplicatePathFilter: '',
      duplicateMinSimilarity: 0,
      duplicateSortBy: 'similarity',
      duplicateSortOrder: 'desc',
      partialClipSortBy: 'sharedLength',
      partialClipSortOrder: 'desc',
      partialClipKinds: DEFAULT_PARTIAL_CLIP_KINDS,
      partialClipKeepers: {},
      undoStack: [],
      redoStack: [],
      queuedActions: [],
      gridSelectionIds: new Set(),
      gridSelectionAnchorId: null,
      compareSession: null,
    });
  },

  reopenSession: async (session: SavedSession) => {
    const validator = window.electronAPI?.validateDroppedPath;
    const { reachable, missing } = validator
      ? await checkSessionFolders(session.folders, validator)
      : { reachable: session.folders, missing: [] };
    if (missing.length > 0) {
      get().pushToast({
        title: reachable.length === 0
          ? (missing.length === 1 ? t('common.folderUnavailable') : t('common.foldersUnavailable'))
          : t(missing.length === 1 ? 'store.foldersNotOpenedOne' : 'store.foldersNotOpenedOther', { count: missing.length }),
        detail: missing.map(formatRecentPath).join('\n'),
        kind: 'warning',
        dedupeKey: `recent-unavailable:${sessionKey(session.folders)}`,
      });
    }
    get().markFolderReachability(reachable, missing);
    if (reachable.length === 0) return false;
    await get().openSession(session, reachable);
    return true;
  },

  markFolderReachability: (reachable: string[], missing: string[]) => {
    const current = get().unreachableFolders;
    const next = new Set(current);
    for (const folder of reachable) next.delete(folderKey(folder));
    for (const folder of missing) next.add(folderKey(folder));
    if (next.size === current.size && [...next].every((key) => current.has(key))) return;
    set({ unreachableFolders: next });
  },

  addDirectory: (dir: string) => {
    const state = get();
    const nextDirs = uniqueDirectories([...state.directories, dir]);
    const settings = withSession(state.settings, { folders: nextDirs, includeSubfolders: state.includeSubfolders }, state.directories);
    set({
      directory: nextDirs[0] ?? null,
      directories: nextDirs,
      settings,
      folderFilter: null,
      reviewIndex: 0,
    });
    saveSettingsQuietly();
  },

  removeDirectory: async (dir: string) => {
    const before = get();
    if (!before.directories.includes(dir) || before.directories.length < 2) return;
    // While nothing runs, the folder's videos are dropped in place. During a scan or processing, the
    // videos stay and the changed folder list triggers the usual rescan, which cancels that work first.
    let unloaded = false;
    if (!before.isScanning && !before.isGenerating && !before.isFindingDuplicates && window.electronAPI?.unloadDirectory) {
      // Decisions still waiting to be written for the folder must land before main stops accepting them.
      await resetAllRetryQueues();
      unloaded = await window.electronAPI.unloadDirectory(dir).catch(() => false);
    }
    const state = get();
    const nextDirs = state.directories.filter((root) => root !== dir);
    if (nextDirs.length === state.directories.length || nextDirs.length === 0) return;
    const settings = withSession(state.settings, { folders: nextDirs, includeSubfolders: state.includeSubfolders }, state.directories);
    if (unloaded) {
      // The folder list changes before the videos leave, so the grid can tell they left with their
      // folder and keep the videos in view where they are.
      set({ directory: nextDirs[0], directories: nextDirs, settings });
      get().removeDeletedVideos(state.videos.filter((video) => isPathInsideRoot(video.path, dir)).map((video) => video.path));
      if (state.folderFilter && isPathInsideRoot(state.folderFilter.path, dir)) get().setFolderFilter(null);
      saveSettingsQuietly();
      return;
    }
    set({
      directory: nextDirs[0],
      directories: nextDirs,
      settings,
      folderFilter: null,
      reviewMode: false,
      reviewIndex: 0,
      reviewScopeIds: null,
      activeReviewVideoPath: null,
      gridSelectionIds: new Set(),
      gridSelectionAnchorId: null,
    });
    saveSettingsQuietly();
  },

  setDirectories: async (dirs: string[]) => {
    if (hasPendingReviewSaves()) await resetAllRetryQueues();
    const nextDirs = uniqueDirectories(dirs);
    set({
      directory: nextDirs[0] ?? null,
      directories: nextDirs,
      searchQuery: '',
      folderFilter: null,
      resolutionFilter: [],
      reviewMode: false,
      reviewIndex: 0,
      reviewScopeIds: null,
      activeReviewVideoPath: null,
      gridSelectionIds: new Set(),
      gridSelectionAnchorId: null,
    });
  },

  setIncludeSubfolders: (val: boolean) => {
    const { directories, settings } = get();
    if (directories.length === 0) {
      set({ includeSubfolders: val });
      return;
    }
    const nextSettings = withSession(settings, { folders: directories, includeSubfolders: val });
    set({ includeSubfolders: val, settings: nextSettings });
    saveSettingsQuietly();
  },

  setVideos: (videos: Video[], options: { keepView?: boolean; keepDuplicates?: boolean } = {}) => {
    const previousVideos = get().videos;
    const keptDates = new Map(videos.map((video) => [video.id, video.date]));
    // A file rewritten at the same size keeps its ID, so the date decides whether results still describe it.
    const removedIds = new Set(previousVideos.filter((video) => keptDates.get(video.id) !== video.date).map((video) => video.id));
    const videosChanged = removedIds.size > 0 || previousVideos.length !== videos.length;
    const shouldClearDuplicates = videosChanged && !options.keepDuplicates;
    const duplicateGroups = shouldClearDuplicates
      ? []
      : groupsWithoutVideos(get().duplicateGroups, removedIds, videos, get().settings.duplicates);
    const orderedVideos = videos.map((video) => {
      const thumbnails = orderedThumbnails(video.thumbnails);
      return thumbnails === video.thumbnails ? video : { ...video, thumbnails };
    });
    const nextVideos = videosChanged
      ? applyDuplicateGroupsToVideos(orderedVideos, duplicateGroups)
      : orderedVideos;
    const { partialClips, partialClipsMode } = get();
    const state = {
      ...get(),
      videos: nextVideos,
      duplicateGroups,
      duplicateGroupsMode: shouldClearDuplicates ? false : get().duplicateGroupsMode,
      duplicateFilter: shouldClearDuplicates ? false : get().duplicateFilter,
    };
    const activeCompare = get().compareSession;
    const nextVideoIdSet = new Set(nextVideos.map((video) => video.id));
    const prunedCompare = activeCompare && nextVideoIdSet.has(activeCompare.aId) && nextVideoIdSet.has(activeCompare.bId)
      ? {
        ...activeCompare,
        candidateIds: activeCompare.candidateIds?.filter((id) => nextVideoIdSet.has(id)),
      }
      : null;

    set({
      videos: nextVideos,
      videosById: indexVideosById(nextVideos),
      filteredVideos: computeFiltered(state),
      stats: computeStats(nextVideos),
      sidebarAggregates: computeSidebarAggregates(nextVideos),
      ...(options.keepView ? {
        compareSession: prunedCompare,
      } : {
        compareSession: null,
      }),
      ...(videosChanged && !shouldClearDuplicates ? {
        duplicateGroups,
        ...(get().duplicateGroups.length > 0 && duplicateGroups.length === 0 && !partialClipsMode ? { duplicateGroupsMode: false } : {}),
        // A partial clip needs both of its videos.
        partialClips: partialClips && partialClips.filter((clip) => !removedIds.has(clip.aId) && !removedIds.has(clip.bId)),
        gridSelectionIds: new Set([...get().gridSelectionIds].filter((id) => keptDates.has(id))),
      } : {}),
      ...(shouldClearDuplicates ? {
        duplicateGroups: [],
        duplicateRun: null,
        partialClips: null,
        partialClipsMode: false,
        duplicateGroupsMode: false,
        duplicateFilter: false,
        ...(options.keepView ? {
          gridSelectionIds: new Set([...get().gridSelectionIds].filter((id) => nextVideos.some((video) => video.id === id))),
        } : {
          reviewMode: false,
          reviewIndex: 0,
          reviewScopeIds: null,
          activeReviewVideoPath: null,
          gridSelectionIds: new Set(),
          gridSelectionAnchorId: null,
        }),
      } : {}),
    });
  },

  updateVideoThumbnailsBatch: (batch) => {
    const startedAt = import.meta.env.DEV ? performance.now() : 0;
    const stateBefore = get();
    const videos = [...stateBefore.videos];
    const indexById = new Map(videos.map((video, index) => [video.id, index]));
    let changed = false;
    const changedFields = new Set<InvalidationField>();
    for (const item of batch) {
      const vIdx = indexById.get(item.videoId);
      if (vIdx === undefined) continue;

      const previousVideo = videos[vIdx];
      const compatible = resolveMediaBatchCompatibility(previousVideo, item);
      const nextVideo: Video = {
        ...previousVideo,
        thumbnails: item.thumbnails ? orderedThumbnails(item.thumbnails) : previousVideo.thumbnails,
        // Times only travel with the paths they were recorded for; a reused set of legacy frames has none.
        thumbSeekSecs: item.thumbSeekSecs
          ?? (item.thumbnails && !arraysEqual(previousVideo.thumbnails, item.thumbnails) ? undefined : previousVideo.thumbSeekSecs),
        thumbGeneration: item.thumbGeneration ?? previousVideo.thumbGeneration,
        durationSecs: item.durationSecs ?? previousVideo.durationSecs,
        metadataDate: item.metadataDate ?? previousVideo.metadataDate,
        videoCodec: item.videoCodec ?? previousVideo.videoCodec,
        audioCodec: item.audioCodec ?? previousVideo.audioCodec,
        videoBitrate: item.videoBitrate ?? previousVideo.videoBitrate,
        audioBitrate: item.audioBitrate ?? previousVideo.audioBitrate,
        totalBitrate: item.totalBitrate ?? previousVideo.totalBitrate,
        metadataCheckedAt: item.metadataCheckedAt ?? previousVideo.metadataCheckedAt,
        metadataVersion: item.metadataVersion ?? previousVideo.metadataVersion,
        metadataFailedAt: Object.prototype.hasOwnProperty.call(item, 'metadataFailedAt') ? item.metadataFailedAt : previousVideo.metadataFailedAt,
        metadataFailureReason: Object.prototype.hasOwnProperty.call(item, 'metadataFailureReason') ? item.metadataFailureReason : previousVideo.metadataFailureReason,
        containerFormat: item.containerFormat ?? previousVideo.containerFormat,
        width: item.width ?? previousVideo.width,
        height: item.height ?? previousVideo.height,
        fps: item.fps ?? previousVideo.fps,
        compatible,
      };

      const changedThumbnails = !arraysEqual(previousVideo.thumbnails, nextVideo.thumbnails)
        || !arraysEqual(previousVideo.thumbSeekSecs ?? [], nextVideo.thumbSeekSecs ?? []);
      const changedDuration = previousVideo.durationSecs !== nextVideo.durationSecs;
      const changedMetadataDate = previousVideo.metadataDate !== nextVideo.metadataDate;
      const changedResolution = previousVideo.width !== nextVideo.width || previousVideo.height !== nextVideo.height;
      const changedFps = previousVideo.fps !== nextVideo.fps;
      const changedCodec = previousVideo.videoCodec !== nextVideo.videoCodec;
      const changedBitrate = (previousVideo.totalBitrate ?? previousVideo.videoBitrate) !== (nextVideo.totalBitrate ?? nextVideo.videoBitrate);
      const changedType = previousVideo.containerFormat !== nextVideo.containerFormat;
      const changedCompatibility = previousVideo.compatible !== nextVideo.compatible;
      const changedMetadata =
        changedCodec ||
        previousVideo.audioCodec !== nextVideo.audioCodec ||
        previousVideo.videoBitrate !== nextVideo.videoBitrate ||
        previousVideo.audioBitrate !== nextVideo.audioBitrate ||
        previousVideo.totalBitrate !== nextVideo.totalBitrate ||
        previousVideo.metadataCheckedAt !== nextVideo.metadataCheckedAt ||
        previousVideo.metadataVersion !== nextVideo.metadataVersion ||
        previousVideo.metadataFailedAt !== nextVideo.metadataFailedAt ||
        previousVideo.metadataFailureReason !== nextVideo.metadataFailureReason ||
        changedType;

      if (!changedThumbnails && !changedDuration && !changedMetadataDate && !changedResolution && !changedFps && !changedCompatibility && !changedMetadata) {
        continue;
      }

      if (changedThumbnails) changedFields.add('thumbnails');
      if (changedDuration) changedFields.add('duration');
      if (changedMetadataDate) changedFields.add('metadataDate');
      if (changedResolution) changedFields.add('resolution');
      if (changedFps) changedFields.add('fps');
      if (changedCodec) changedFields.add('codec');
      if (changedBitrate) changedFields.add('bitrate');
      if (changedType) changedFields.add('type');
      if (changedCompatibility) changedFields.add('compatible');

      videos[vIdx] = nextVideo;
      changed = true;
    }
    if (!changed) return;
    set(buildVideoStateUpdate(stateBefore, videos, changedFields));

    recordDevPerf('updateVideoThumbnailsBatch', performance.now() - startedAt, { items: batch.length });
  },

  setVideoStatus: (videoId: string, status: VideoStatus) => {
    recordReviewEdit(get, set, STATUS_LABELS[status], [{ videoId, values: { status } }]);
  },

  setVideoStatusesBatch: (videoIds: string[], status: VideoStatus) => {
    recordReviewEdit(get, set, STATUS_LABELS[status], videoIds.map((videoId) => ({ videoId, values: { status } })));
  },

  applyStatusEdits: (label: string, edits: Array<{ videoId: string; status: VideoStatus }>) => {
    recordReviewEdit(get, set, label, edits.map(({ videoId, status }) => ({ videoId, values: { status } })));
  },

  setVideoRating: (videoId, rating) => {
    recordReviewEdit(get, set, rating === 0 ? t('store.clearRating') : t('store.rateRating', { rating }), [{ videoId, values: { rating } }]);
  },

  toggleFavorite: (videoId) => {
    const video = get().videos.find((item) => item.id === videoId);
    if (!video) return;
    recordReviewEdit(get, set, video.favorite ? t('store.removeFavourite') : t('store.favourite'), [
      { videoId, values: { favorite: !video.favorite } },
    ]);
  },

  resetVideoDecisions: (videoIds) => {
    const { features } = get().settings;
    // A hidden feature keeps its data, so only what the person can see is cleared.
    const values = {
      status: 'pending' as const,
      bookmarks: [],
      ...(features.ratings ? { rating: 0 as const } : {}),
      ...(features.favorites ? { favorite: false } : {}),
    };
    recordReviewEdit(get, set, t('store.resetEverything'), videoIds.map((videoId) => ({ videoId, values })));
  },

  undo: () => moveThroughHistory(get, set, 'undo'),
  redo: () => moveThroughHistory(get, set, 'redo'),

  // ── Filter/Sort ──
  setSearchQuery: (searchQuery: string) => set((current) => applyFilterPatch(current, { searchQuery }, true)),

  setStatusFilter: (statusFilter: StatusFilter) => set((current) => applyFilterPatch(current, { statusFilter })),

  setSortBy: (sortBy: SortField, sortOrder?: SortOrder) => {
    const current = get();
    set(syncActiveViewSort(current, {
      sortBy,
      sortOrder: sortOrder ?? current.sortOrder,
    }));
  },

  setSortOrder: (sortOrder: SortOrder) => {
    set(syncActiveViewSort(get(), { sortOrder }));
  },

  setMinSizeFilter: (minSizeFilter: number) => set((current) => applyFilterPatch(current, { minSizeFilter })),

  setSizeFilterRange: (minSizeFilter: number, maxSizeFilter: number | null) => {
    const safeMin = Math.max(0, Math.floor(minSizeFilter));
    const safeMax = maxSizeFilter === null ? null : Math.max(safeMin, Math.floor(maxSizeFilter));
    set((current) => applyFilterPatch(current, { minSizeFilter: safeMin, maxSizeFilter: safeMax }));
  },

  setMinDurationFilter: (minDurationFilter: number) => set((current) => applyFilterPatch(current, { minDurationFilter })),

  setDurationFilterRange: (minDurationFilter: number, maxDurationFilter: number | null) => {
    const safeMin = Math.max(0, Math.floor(minDurationFilter));
    const safeMax = maxDurationFilter === null ? null : Math.max(safeMin, Math.floor(maxDurationFilter));
    set((current) => applyFilterPatch(current, { minDurationFilter: safeMin, maxDurationFilter: safeMax }));
  },

  setFolderFilter: (folderFilter: FolderFilter | null) => set((current) => applyFilterPatch(current, { folderFilter })),

  setMinRatingFilter: (minRatingFilter: RatingFilter) => set((current) => applyFilterPatch(current, { minRatingFilter })),

  setFavoritesFilter: (favoritesFilter: boolean) => set((current) => applyFilterPatch(current, { favoritesFilter })),

  setTagFilter: (tagFilter: string[]) => set((current) => applyFilterPatch(current, { tagFilter })),

  openTagPicker: (videoIds, anchor) => {
    if (videoIds.length === 0 || !get().settings.features.tags) return;
    const rect = anchor?.getBoundingClientRect();
    set({ tagPickerVideoIds: videoIds, tagPickerAnchor: rect ? { left: rect.left, top: rect.top, bottom: rect.bottom } : null });
  },

  closeTagPicker: () => set({ tagPickerVideoIds: null }),

  setTagManagerOpen: (tagManagerOpen) => set({ tagManagerOpen }),

  createTag: async (name) => {
    const trimmed = name.trim().slice(0, MAX_TAG_NAME_LENGTH);
    if (!trimmed) return null;
    const existing = findTagByName(get().settings.tags, trimmed);
    if (existing) return existing;
    const tag: TagDefinition = { id: createTagId(), name: trimmed, color: nextTagColor(get().settings.tags) };
    if (!await saveTagVocabulary(get, set, (tags) => [...tags, tag], t('store.tagNotCreated'))) return null;
    return tag;
  },

  updateTag: async (tagId, patch) => {
    const name = patch.name?.trim().slice(0, MAX_TAG_NAME_LENGTH);
    if (patch.name !== undefined && !name) return false;
    const clash = name ? findTagByName(get().settings.tags, name) : undefined;
    if (clash && clash.id !== tagId) {
      get().pushToast({ title: t('store.tagNotRenamed'), detail: t('store.tagNameExistsDetail', { name: clash.name }), kind: 'warning' });
      return false;
    }
    return saveTagVocabulary(get, set, (tags) => tags.map((tag) => (
      tag.id === tagId ? { ...tag, ...(name ? { name } : {}), ...(patch.color ? { color: patch.color } : {}) } : tag
    )), t('store.tagNotChanged'));
  },

  deleteTag: (tagId) => retireTag(get, set, tagId, null),

  mergeTag: async (fromId, intoId) => {
    const ids = get().settings.tags.map((tag) => tag.id);
    if (fromId === intoId || !ids.includes(fromId) || !ids.includes(intoId)) return false;
    return retireTag(get, set, fromId, intoId);
  },

  moveTag: (tagId, index) => saveTagVocabulary(get, set, (tags) => moveTagTo(tags, tagId, index), t('store.tagNotMoved')),

  toggleTag: (videoIds, tagId) => {
    const { videosById } = get();
    const videos = videoIds.flatMap((id) => videosById[id] ?? []);
    if (videos.length === 0) return;
    get().setTagOnVideos(videoIds, tagId, tagStateOf(countTags(videos).get(tagId), videos.length) !== 'all');
  },

  setTagOnVideos: (videoIds, tagId, add) => {
    const vocabularyById = new Map(get().settings.tags.map((tag) => [tag.id, tag]));
    const tag = vocabularyById.get(tagId);
    if (!tag) return;
    const { videosById } = get();
    const edits = videoIds.flatMap((videoId) => {
      const video = videosById[videoId];
      return video ? [{ videoId, values: { tags: withTag(video, tag, add, vocabularyById) } }] : [];
    });
    recordReviewEdit(get, set, t(add ? 'store.tagVideo' : 'store.untagVideo', { name: tag.name }), edits);
  },

  reconcileLoadedTags: () => {
    const { videos, settings } = get();
    const { unknown, withDeletedTags } = reconcileFolderTags(videos, settings.tags, settings.tagTombstones, settings.tagMerges);
    // Not an edit the person made, so not undoable: the tag was deleted or merged on purpose.
    if (withDeletedTags.length > 0) {
      applyReviewEdits(get, set, withDeletedTags.map(({ videoId, tags }) => ({ videoId, values: { tags } })), {});
    }
    const fresh = unknown.filter((tag) => !offeredTagIds.has(tag.id));
    if (fresh.length === 0 || !settings.features.tags) return;
    for (const tag of fresh) offeredTagIds.add(tag.id);
    get().pushToast({
      title: t(fresh.length === 1 ? 'store.restoreFoundTagsOne' : 'store.restoreFoundTagsOther', { count: fresh.length }),
      detail: fresh.map((tag) => tag.name).join(', '),
      kind: 'info',
      durationMs: 15000,
      actionLabel: t('common.restore'),
      action: () => { void restoreTags(get, set, fresh); },
    });
  },

  setIncompatibleFilter: (incompatibleFilter: boolean) => set((current) => applyFilterPatch(current, { incompatibleFilter })),

  setDuplicateFilter: (duplicateFilter: boolean) => set((current) => applyFilterPatch(current, { duplicateFilter })),

  toggleResolutionFilter: (bucket: ResolutionBucket) => {
    const current = get();
    const next = current.resolutionFilter.includes(bucket)
      ? current.resolutionFilter.filter((item) => item !== bucket)
      : [...current.resolutionFilter, bucket];
    set(applyFilterPatch(current, { resolutionFilter: next }));
  },

  setResolutionFilter: (resolutionFilter: ResolutionBucket[]) => {
    set((current) => applyFilterPatch(current, { resolutionFilter }));
  },

  clearFilters: () => {
    const cleared: Partial<VideoStore> = {
      searchQuery: '',
      statusFilter: 'all' as StatusFilter,
      folderFilter: null,
      favoritesFilter: false,
      tagFilter: [],
      incompatibleFilter: false,
      duplicateFilter: false,
      resolutionFilter: [],
      minRatingFilter: 0 as RatingFilter,
      minSizeFilter: 0,
      maxSizeFilter: null,
      minDurationFilter: 0,
      maxDurationFilter: null,
    };
    set((current) => applyFilterPatch(current, cleared));
  },

  setGridTopFolder: (gridTopFolder: string | null) => {
    if (get().gridTopFolder !== gridTopFolder) set({ gridTopFolder });
  },
  requestGridFolderJump: (folderPath: string) => set((state) => ({
    gridFolderJump: { folderPath, id: (state.gridFolderJump?.id ?? 0) + 1 },
  })),
  requestGridVideoJump: (videoId: string) => set((state) => ({
    gridVideoJump: { videoId, id: (state.gridVideoJump?.id ?? 0) + 1 },
    gridSelectionIds: new Set([videoId]),
    gridSelectionAnchorId: videoId,
  })),

  setGroupByFolder: (groupByFolder: boolean) => {
    set(syncActiveViewSort(get(), { groupByFolder }));
  },

  setFolderSortBy: (folderSortBy: FolderSortField) => {
    set(syncActiveViewSort(get(), { folderSortBy }));
  },

  setFolderSortOrder: (folderSortOrder: SortOrder) => {
    set(syncActiveViewSort(get(), { folderSortOrder }));
  },

  // ── Scanning state ──
  setIsScanning: (isScanning: boolean) => set({ isScanning }),
  setIsVerifying: (isVerifying: boolean) => set({ isVerifying }),
  setIsDeleting: (isDeleting: boolean) => set({ isDeleting }),
  setScanProgress: (scanProgress: ScanProgress) => set({ scanProgress }),
  setIsGenerating: (isGenerating: boolean) => set({ isGenerating }),
  setGenProgress: (genProgress: ThumbProgress) => set({ genProgress }),

  // ── View ──
  setReviewMode: (reviewMode: boolean) => {
    const state = get();
    // Freeze the scope on entry. ReviewMode snapshots the filtered list too; if the store kept
    // following the live list, a status filter (e.g. Pending) would drop each decided video and the
    // index would resolve to a different video than the one on screen.
    const reviewScopeIds = reviewMode
      ? state.reviewScopeIds ?? state.filteredVideos.map((video) => video.id)
      : null;
    const activeVideo = reviewMode
      ? getVideoByReviewIndex(state.videos, reviewScopeIds, state.filteredVideos, state.reviewIndex)
      : null;
    set({
      reviewMode,
      reviewScopeIds,
      activeReviewVideoPath: reviewMode ? activeVideo?.path ?? state.activeReviewVideoPath : null,
    });
  },
  setReviewIndex: (reviewIndex: number) => {
    const state = get();
    const activeVideo = getVideoByReviewIndex(state.videos, state.reviewScopeIds, state.filteredVideos, reviewIndex);
    set({
      reviewIndex,
      activeReviewVideoPath: state.reviewMode ? activeVideo?.path ?? null : state.activeReviewVideoPath,
    });
  },
  setReviewScopeIds: (reviewScopeIds: string[] | null) => set({ reviewScopeIds: reviewScopeIds ? uniqueVideoIds(reviewScopeIds) : null }),
  setReviewAutoPlay: (reviewAutoPlay: boolean) => set({ reviewAutoPlay }),
  clearReviewSeekRequest: () => set({ reviewSeekRequest: null }),
  setActiveReviewVideoPath: (activeReviewVideoPath: string | null) => set({ activeReviewVideoPath }),
  // Leaving for the grid also leaves the partial clips list, so Duplicate Groups opens the groups again.
  setDuplicateGroupsMode: (duplicateGroupsMode: boolean) => set(duplicateGroupsMode ? { duplicateGroupsMode } : { duplicateGroupsMode, partialClipsMode: false }),
  setDuplicateGroups: (duplicateGroups) => {
    const stateBefore = get();
    const groupsWithKeepers = applyKeeperOrderToGroups(duplicateGroups, stateBefore.videos, stateBefore.settings.duplicates.keeperOrder, stateBefore.settings.duplicates.codecOrder);
    const videos = applyDuplicateGroupsToVideos(stateBefore.videos, groupsWithKeepers);
    set(buildVideoStateUpdate(stateBefore, videos, ['duplicate'], {
      duplicateGroups: groupsWithKeepers,
      duplicateGroupsMode: groupsWithKeepers.length > 0,
    }));
  },
  setManualDuplicateKeeper: (groupId, videoId) => {
    const stateBefore = get();
    const groupIndex = stateBefore.duplicateGroups.findIndex((group) => group.id === groupId);
    if (groupIndex < 0) return;

    const group = stateBefore.duplicateGroups[groupIndex]!;
    const manualSuggestedKeeperId = videoId && group.videoIds.includes(videoId) ? videoId : null;
    const groupVideoIds = new Set(group.videoIds);
    const suggestedKeeperId = manualSuggestedKeeperId ?? chooseSuggestedKeeperId(
      stateBefore.videos.filter((video) => groupVideoIds.has(video.id)),
      stateBefore.settings.duplicates.keeperOrder,
      stateBefore.settings.duplicates.codecOrder,
      group.unreadableSamples,
      group.pictureSizes,
    );
    if (
      group.manualSuggestedKeeperId === manualSuggestedKeeperId &&
      group.suggestedKeeperId === suggestedKeeperId
    ) return;

    const nextGroup = {
      ...group,
      manualSuggestedKeeperId,
      suggestedKeeperId,
    };
    const duplicateGroups = [...stateBefore.duplicateGroups];
    duplicateGroups[groupIndex] = nextGroup;

    let videos = stateBefore.videos;
    let videosById = stateBefore.videosById;
    const changedVideos = new Map<string, Video>();
    for (let index = 0; index < stateBefore.videos.length; index += 1) {
      const video = stateBefore.videos[index]!;
      if (video.duplicateGroupId !== groupId) continue;
      const duplicateSuggestedKeeper = video.id === suggestedKeeperId;
      if (video.duplicateSuggestedKeeper === duplicateSuggestedKeeper) continue;
      if (videos === stateBefore.videos) {
        videos = [...stateBefore.videos];
        videosById = { ...stateBefore.videosById };
      }
      const nextVideo = { ...video, duplicateSuggestedKeeper };
      videos[index] = nextVideo;
      videosById[video.id] = nextVideo;
      changedVideos.set(video.id, nextVideo);
    }

    const filteredVideos = changedVideos.size > 0
      ? stateBefore.filteredVideos.map((video) => changedVideos.get(video.id) ?? video)
      : stateBefore.filteredVideos;
    set({ duplicateGroups, videos, videosById, filteredVideos });
  },
  applyDuplicateResult: (result, run) => {
    const stateBefore = get();
    const duplicateRun = run && result.settingsKey
      ? { ...describeDuplicateRun(run.videos, result.settingsKey, run.scope), verification: result.stats?.verification }
      : null;
    const groupsWithKeepers = result.groups
      ? applyKeeperOrderToGroups(result.groups, stateBefore.videos, stateBefore.settings.duplicates.keeperOrder, stateBefore.settings.duplicates.codecOrder)
      : [];
    const videos = result.groups
      ? applyDuplicateGroupsToVideos(stateBefore.videos, groupsWithKeepers)
      : applyDuplicateGroupsToVideos(stateBefore.videos, []);
    // Clips found under other matching settings are not shown or stored as current.
    const partialClips = duplicateRun && stateBefore.duplicateRun?.settingsKey === duplicateRun.settingsKey ? stateBefore.partialClips : null;
    // A narrower run must not drop the snapshots of kept clips' videos, or a later change to one of
    // their files would go unnoticed on restore and bring back a stale clip.
    const clipVideoIds = new Set((partialClips ?? []).flatMap((clip) => [clip.aId, clip.bId]));
    const keptSnapshots = (stateBefore.duplicateRun?.videos ?? []).filter((video) => clipVideoIds.has(video.id));
    set({
      ...buildVideoStateUpdate(stateBefore, videos, ['duplicate'], {
        duplicateGroups: groupsWithKeepers,
        duplicateGroupsMode: groupsWithKeepers.length > 0,
      }),
      duplicateRun: duplicateRun && keptSnapshots.length > 0
        // The new run's snapshot wins for a video in both.
        ? { ...duplicateRun, videos: [...new Map([...keptSnapshots, ...duplicateRun.videos].map((video) => [video.id, video])).values()] }
        : duplicateRun,
      partialClipsMode: false,
      partialClips,
    });
  },
  restoreDuplicateResults: async () => {
    const before = get();
    if (
      !window.electronAPI?.loadDuplicateResults
      || before.directories.length === 0
      || before.duplicateGroups.length > 0
      || before.duplicateRun !== null
      || before.partialClips !== null
    ) {
      return 'skipped';
    }
    const session = {
      folders: [...before.directories],
      includeSubfolders: before.includeSubfolders,
      scope: before.settings.duplicates.defaultScope === 'filtered' ? 'filtered' as const : 'all' as const,
    };
    const loaded = await window.electronAPI.loadDuplicateResults(session);
    if (loaded.status !== 'ok') return loaded.status;
    const state = get();
    // A run, another folder or a new session while the file was read wins over the stored result.
    // A partial-clips run leaves duplicateGroups empty, so also compare the run and clips by reference.
    if (
      state.duplicateGroups.length > 0
      || state.duplicateRun !== before.duplicateRun
      || state.partialClips !== before.partialClips
      || state.directories.join('\n') !== session.folders.join('\n')
    ) return 'skipped';
    const { groups, partialClips, run } = restoreStoredResults(loaded.results, state.videos, state.settings.duplicates.ignoredDuplicatePairs ?? []);
    const groupsWithKeepers = applyKeeperOrderToGroups(groups, state.videos, state.settings.duplicates.keeperOrder, state.settings.duplicates.codecOrder);
    const videos = applyDuplicateGroupsToVideos(state.videos, groupsWithKeepers);
    // The grid stays in front; the sidebar offers the restored groups with their date.
    set({ ...buildVideoStateUpdate(state, videos, ['duplicate'], { duplicateGroups: groupsWithKeepers }), duplicateRun: run, partialClips, partialClipsCommonSound: 0 });
    return 'ok';
  },
  applyPartialClips: (partialClips, run, commonSoundVideos = 0) => {
    const state = get();
    // Groups found under other matching settings are outdated next to these clips, as clips are next to
    // a newer duplicate run; keeping them would store both under the older settings, and restoring
    // under the current ones would then discard the new clips with them.
    if (state.duplicateRun && run?.settingsKey && run.settingsKey !== state.duplicateRun.settingsKey) {
      set({
        ...buildVideoStateUpdate(state, applyDuplicateGroupsToVideos(state.videos, []), ['duplicate'], { duplicateGroups: [] }),
        partialClips,
        partialClipsCommonSound: commonSoundVideos,
        partialClipsMode: true,
        duplicateGroupsMode: true,
        duplicateRun: describeDuplicateRun(run.videos, run.settingsKey, run.scope),
      });
      return;
    }
    set({
      partialClips,
      partialClipsCommonSound: commonSoundVideos,
      partialClipsMode: true,
      duplicateGroupsMode: true,
      // Stored results are kept per duplicate run; a session without one gets a record for the clips.
      // The clips' videos join the run's list, so a later change to one of their files drops its clips on restore.
      duplicateRun: state.duplicateRun
        ? { ...state.duplicateRun, videos: [...new Map([...state.duplicateRun.videos, ...(run ? describeDuplicateRun(run.videos, '', run.scope).videos : [])].map((video) => [video.id, video])).values()] }
        : (run?.settingsKey ? describeDuplicateRun(run.videos, run.settingsKey, run.scope) : null),
    });
  },
  setPartialClipsMode: (partialClipsMode) => set({ partialClipsMode }),
  dismissPartialClips: (pairs) => {
    const keys = pairs.map(({ aId, bId }) => (aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`));
    const dismissed = new Set(keys);
    set((state) => ({
      partialClips: state.partialClips?.filter((clip) => (
        !dismissed.has(clip.aId < clip.bId ? `${clip.aId}|${clip.bId}` : `${clip.bId}|${clip.aId}`)
      )) ?? null,
    }));
    get().addIgnoredDuplicatePairs(keys);
  },
  addIgnoredDuplicatePairs: (pairKeys) => {
    const normalized = pairKeys
      .map(normalizeDuplicatePairKey)
      .filter((pairKey): pairKey is string => Boolean(pairKey));
    if (normalized.length === 0) return;

    const settings = get().settings;
    const existing = settings.duplicates.ignoredDuplicatePairs ?? [];
    const merged = Array.from(new Set([...existing, ...normalized]));
    if (merged.length === existing.length) return;

    const nextSettings = {
      ...settings,
      duplicates: {
        ...settings.duplicates,
        ignoredDuplicatePairs: merged,
      },
    };
    set({ settings: nextSettings });
    saveSettingsQuietly();
  },
  removeIgnoredDuplicatePairs: (pairKeys) => {
    const removeSet = new Set(
      pairKeys
        .map(normalizeDuplicatePairKey)
        .filter((pairKey): pairKey is string => Boolean(pairKey))
    );
    if (removeSet.size === 0) return;

    const settings = get().settings;
    const existing = settings.duplicates.ignoredDuplicatePairs ?? [];
    const remaining = existing.filter((pairKey) => !removeSet.has(pairKey));
    if (remaining.length === existing.length) return;

    const nextSettings = {
      ...settings,
      duplicates: {
        ...settings.duplicates,
        ignoredDuplicatePairs: remaining,
      },
    };
    set({ settings: nextSettings });
    saveSettingsQuietly();
  },
  clearIgnoredDuplicatePairs: () => {
    const settings = get().settings;
    if ((settings.duplicates.ignoredDuplicatePairs ?? []).length === 0) return;
    const nextSettings = {
      ...settings,
      duplicates: {
        ...settings.duplicates,
        ignoredDuplicatePairs: [],
      },
    };
    set({ settings: nextSettings });
    saveSettingsQuietly();
  },
  setDuplicateProgress: (duplicateProgress) => set({ duplicateProgress }),
  setIsFindingDuplicates: (isFindingDuplicates) => set({ isFindingDuplicates }),
  enqueueAction: (action: QueuedAction) => {
    const key = queuedActionKey(action);
    const current = get().queuedActions;
    if (current.some((existing) => queuedActionKey(existing) === key)) return false;
    set({ queuedActions: [...current, action] });
    return true;
  },
  removeQueuedAction: (id: string) => set((state) => ({
    queuedActions: state.queuedActions.filter((action) => action.id !== id),
  })),
  shiftQueuedAction: () => {
    const current = get().queuedActions;
    if (current.length === 0) return null;
    const [next, ...rest] = current;
    set({ queuedActions: rest });
    return next;
  },
  clearQueuedActions: () => set((state) => (state.queuedActions.length === 0 ? state : { queuedActions: [] })),
  setDuplicateViewMode: (duplicateViewMode) => set({ duplicateViewMode }),
  setGridViewMode: (gridViewMode) => {
    const current = get();
    if (gridViewMode === current.gridViewMode) return;
    // Live top-level sort/group fields are the source of truth for the active view until switched.
    const savedCurrent = pickViewSortState(current);
    const nextEntry = sanitizeViewSortEntry(current.viewSortState[gridViewMode], current.settings);
    const nextState: VideoStore = {
      ...current,
      gridViewMode,
      ...nextEntry,
      viewSortState: {
        ...current.viewSortState,
        [current.gridViewMode]: savedCurrent,
        [gridViewMode]: nextEntry,
      },
    };
    set({
      gridViewMode,
      ...nextEntry,
      viewSortState: nextState.viewSortState,
      filteredVideos: computeFiltered(nextState),
    });
  },
  openCompare: (aId, bId, options = {}) => {
    if (!aId || !bId || aId === bId) return;
    if (options.initialOffsetBSecs === undefined && options.initialTimeSecs === undefined) {
      const sync = findPartialClipSync(aId, bId, get().partialClips, options.syncOffsetsById);
      if (sync) {
        set({
          compareSession: {
            aId,
            bId,
            ...options,
            initialTimeSecs: sync.initialTimeSecs,
            initialOffsetBSecs: sync.initialOffsetBSecs,
          },
        });
        return;
      }
    }
    set({ compareSession: { aId, bId, ...options } });
  },
  closeCompare: () => set({ compareSession: null }),
  setDuplicatePathFilter: (duplicatePathFilter) => set({ duplicatePathFilter }),
  setDuplicateMinSimilarity: (duplicateMinSimilarity) => set({ duplicateMinSimilarity: Math.max(0, Math.min(100, duplicateMinSimilarity)) }),
  setDuplicateSortBy: (duplicateSortBy) => set((state) => ({
    duplicateSortBy,
    duplicateSortOrder: state.duplicateSortBy === duplicateSortBy ? state.duplicateSortOrder : 'desc',
  })),
  setDuplicateSortOrder: (duplicateSortOrder) => set({ duplicateSortOrder }),
  setPartialClipSortBy: (partialClipSortBy) => set((state) => ({
    partialClipSortBy,
    partialClipSortOrder: state.partialClipSortBy === partialClipSortBy ? state.partialClipSortOrder : 'desc',
  })),
  setPartialClipSortOrder: (partialClipSortOrder) => set({ partialClipSortOrder }),
  togglePartialClipKind: (kind) => set((state) => ({ partialClipKinds: { ...state.partialClipKinds, [kind]: !state.partialClipKinds[kind] } })),
  setPartialClipKeeper: (copyIds, videoId) => set((state) => {
    const key = partialClipCopyKey(copyIds);
    const { [key]: _previous, ...rest } = state.partialClipKeepers;
    return { partialClipKeepers: videoId ? { ...rest, [key]: videoId } : rest };
  }),
  setDuplicateScrollTop: (duplicateScrollTop) => set({ duplicateScrollTop: Math.max(0, duplicateScrollTop) }),
  setReviewPosition: (reviewPosition) => {
    const current = get().reviewPosition;
    if (current?.index !== reviewPosition?.index || current?.total !== reviewPosition?.total) set({ reviewPosition });
  },
  setDuplicatePosition: (duplicatePosition) => {
    const current = get().duplicatePosition;
    if (current?.group !== duplicatePosition?.group || current?.total !== duplicatePosition?.total) set({ duplicatePosition });
  },
  setLastDuplicateMethod: (lastDuplicateMethod) => set({ lastDuplicateMethod }),
  requestDuplicateGroupJump: (index) => set((state) => ({
    duplicateGroupJump: { index, id: (state.duplicateGroupJump?.id ?? 0) + 1 },
  })),
  clearDuplicateListFilters: () => set({
    duplicatePathFilter: '',
    duplicateMinSimilarity: 0,
    duplicateSortBy: 'similarity',
    duplicateSortOrder: 'desc',
    partialClipSortBy: 'sharedLength',
    partialClipSortOrder: 'desc',
    partialClipKinds: DEFAULT_PARTIAL_CLIP_KINDS,
  }),
  setGridSelectionIds: (gridSelectionIds) => set((state) => ({
    gridSelectionIds: typeof gridSelectionIds === 'function'
      ? gridSelectionIds(state.gridSelectionIds)
      : gridSelectionIds,
  })),
  setGridSelectionAnchorId: (gridSelectionAnchorId: string | null) => set({ gridSelectionAnchorId }),
  clearGridSelection: () => set({ gridSelectionIds: new Set(), gridSelectionAnchorId: null }),
  enterReviewAndPlay: (videoId: string, scopeIds?: string[], options?: { startAt?: number; autoPlay?: boolean }) => {
    const state = get();
    const reviewScopeIds = getReviewScopeIdsForVideo(videoId, scopeIds, state.videos, state.filteredVideos);
    const idx = reviewScopeIds.indexOf(videoId);
    if (idx < 0) return;
    const activeVideo = state.videos.find((video) => video.id === videoId) ?? null;
    set({
      reviewMode: true,
      reviewScopeIds,
      reviewIndex: idx,
      reviewAutoPlay: options?.autoPlay ?? true,
      reviewSeekRequest: options?.startAt != null && options.startAt > 0
        ? { requestId: ++reviewSeekRequestCounter, videoId, secs: options.startAt }
        : null,
      activeReviewVideoPath: activeVideo?.path ?? null,
    });
  },
  setCardScale: (cardScale: number) => set({ cardScale }),

  advanceReview: () => {
    const { reviewIndex, filteredVideos } = get();
    if (reviewIndex < filteredVideos.length - 1) {
      set({ reviewIndex: reviewIndex + 1 });
    }
  },

  // ── Batch delete ──
  removeDeletedVideos: (deletedPaths: string[]) => {
    const pathSet = new Set(deletedPaths);
    const stateBefore = get();
    const videos = stateBefore.videos.filter((v) => !pathSet.has(v.path));
    const remainingVideoIds = new Set(videos.map((video) => video.id));
    const nextGridSelectionIds = new Set(
      Array.from(stateBefore.gridSelectionIds).filter((id) => remainingVideoIds.has(id))
    );
    const nextGridSelectionAnchorId = stateBefore.gridSelectionAnchorId && remainingVideoIds.has(stateBefore.gridSelectionAnchorId)
      ? stateBefore.gridSelectionAnchorId
      : null;
    const activeReviewVideoId = stateBefore.videos.find((video) => video.path === stateBefore.activeReviewVideoPath)?.id ?? null;
    const nextReviewScopeIds = stateBefore.reviewScopeIds
      ? stateBefore.reviewScopeIds.filter((id) => remainingVideoIds.has(id))
      : null;
    const activeReviewRemoved = Boolean(activeReviewVideoId && !remainingVideoIds.has(activeReviewVideoId));
    const shouldCloseReview = stateBefore.reviewMode && (
      activeReviewRemoved ||
      (Boolean(stateBefore.reviewScopeIds) && (nextReviewScopeIds?.length ?? 0) === 0)
    );
    const nextReviewIndex = shouldCloseReview
      ? 0
      : Math.max(0, activeReviewVideoId && nextReviewScopeIds
        ? nextReviewScopeIds.indexOf(activeReviewVideoId)
        : Math.min(stateBefore.reviewIndex, Math.max(0, videos.length - 1)));

    const deletedVideoIds = new Set(
      stateBefore.videos.filter((v) => pathSet.has(v.path)).map((v) => v.id)
    );
    const prevGroups = stateBefore.duplicateGroups;
    const prunedGroups = groupsWithoutVideos(prevGroups, deletedVideoIds, videos, stateBefore.settings.duplicates);
    const groupsChanged = prunedGroups !== prevGroups;

    const state = { ...stateBefore, videos, duplicateGroups: prunedGroups };
    const nextCompareSession = stateBefore.compareSession
      && !deletedVideoIds.has(stateBefore.compareSession.aId)
      && !deletedVideoIds.has(stateBefore.compareSession.bId)
      ? {
        ...stateBefore.compareSession,
        candidateIds: stateBefore.compareSession.candidateIds?.filter((id) => !deletedVideoIds.has(id)),
      }
      : null;

    set({
      videos,
      videosById: indexVideosById(videos),
      filteredVideos: computeFiltered(state),
      stats: computeStats(videos),
      sidebarAggregates: computeSidebarAggregates(videos),
      undoStack: [],
      redoStack: [],
      reviewMode: shouldCloseReview ? false : stateBefore.reviewMode,
      reviewIndex: nextReviewIndex,
      reviewScopeIds: shouldCloseReview ? null : nextReviewScopeIds,
      activeReviewVideoPath: shouldCloseReview ? null : stateBefore.activeReviewVideoPath,
      gridSelectionIds: nextGridSelectionIds,
      gridSelectionAnchorId: nextGridSelectionAnchorId,
      compareSession: nextCompareSession,
      ...(groupsChanged ? {
        duplicateGroups: prunedGroups,
        ...(prunedGroups.length === 0 && !stateBefore.partialClipsMode ? { duplicateGroupsMode: false } : {}),
      } : {}),
      // A partial clip needs both of its videos.
      ...(deletedVideoIds.size > 0 && stateBefore.partialClips ? {
        partialClips: stateBefore.partialClips.filter((clip) => !deletedVideoIds.has(clip.aId) && !deletedVideoIds.has(clip.bId)),
      } : {}),
    });
  },

  addBookmark: (videoId, time) => {
    const rounded = Math.round(time * 10) / 10;
    const existing = get().videos.find((v) => v.id === videoId)?.bookmarks ?? [];
    if (existing.includes(rounded)) return;
    recordReviewEdit(get, set, t('store.addBookmark'), [
      { videoId, values: { bookmarks: [...existing, rounded].sort((a, b) => a - b) } },
    ]);
  },

  removeBookmark: (videoId, time) => {
    const existing = get().videos.find((v) => v.id === videoId)?.bookmarks ?? [];
    if (!existing.includes(time)) return;
    recordReviewEdit(get, set, t('store.removeBookmark'), [
      { videoId, values: { bookmarks: existing.filter((t) => t !== time) } },
    ]);
  },

  clearRecentSessions: () => {
    const settings = { ...get().settings, recentSessions: [] };
    set({ settings });
    saveSettingsQuietly();
  },

  removeRecentSession: (folders: string[]) => {
    const { settings } = get();
    const nextSettings = {
      ...settings,
      recentSessions: settings.recentSessions.filter((recent) => !sameSessionFolders(recent.folders, folders)),
    };
    set({ settings: nextSettings });
    saveSettingsQuietly();
  },

  pushToast: (toast, kind = 'info') => {
    const input: ToastInput = typeof toast === 'string'
      ? { title: toast, kind }
      : { ...toast, kind: toast.kind ?? kind };
    const now = Date.now();
    pruneRecentToastKeys(now);

    if (input.dedupeKey) {
      const lastShown = recentToastByKey.get(input.dedupeKey) ?? 0;
      if (now - lastShown < TOAST_DEDUPE_WINDOW_MS) return;
      recentToastByKey.set(input.dedupeKey, now);
    }

    const toastKind = input.kind ?? 'info';
    const id = ++toastIdCounter;
    const duration = input.durationMs
      ?? (toastKind === 'error' || toastKind === 'warning' ? IMPORTANT_TOAST_DURATION_MS : DEFAULT_TOAST_DURATION_MS);

    if (input.replaceKey) {
      for (const shown of get().toasts) {
        if (shown.replaceKey === input.replaceKey) get().dismissToast(shown.id);
      }
    }

    set((state) => ({
      toasts: [
        ...state.toasts.slice(-(MAX_VISIBLE_TOASTS - 1)),
        {
          id,
          title: input.title,
          detail: input.detail,
          kind: toastKind,
          createdAt: now,
          durationMs: duration,
          replaceKey: input.replaceKey,
          actionLabel: input.actionLabel,
          action: input.action,
        },
      ],
    }));

    scheduleToastDismiss(id, duration, get().dismissToast);
  },

  dismissToast: (id) => {
    const scheduled = toastTimers.get(id);
    if (scheduled) {
      clearTimeout(scheduled.timer);
      toastTimers.delete(id);
    }
    pausedToastRemaining.delete(id);
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  pauseToast: (id) => {
    const scheduled = toastTimers.get(id);
    if (!scheduled) return;
    clearTimeout(scheduled.timer);
    toastTimers.delete(id);
    pausedToastRemaining.set(id, Math.max(0, scheduled.endsAt - Date.now()));
  },

  resumeToast: (id) => {
    const remaining = pausedToastRemaining.get(id);
    if (remaining === undefined) return;
    pausedToastRemaining.delete(id);
    scheduleToastDismiss(id, remaining, get().dismissToast);
  },

  clearToasts: () => {
    for (const scheduled of toastTimers.values()) clearTimeout(scheduled.timer);
    toastTimers.clear();
    pausedToastRemaining.clear();
    recentToastByKey.clear();
    set({ toasts: [] });
  },

  // ── Settings ──
  setIsSettingsModalOpen: (val: boolean) => set({ isSettingsModalOpen: val }),
  setDeleteStagingOpen: (open: boolean) => set({ deleteStagingOpen: open }),
  updateSettings: (newSettings) => {
    const state = get();
    const mergedSettings = {
      ...state.settings,
      ...newSettings,
      features: normalizeFeatureSettings({
        ...state.settings.features,
        ...(newSettings.features ?? {}),
      }),
      duplicates: {
        ...state.settings.duplicates,
        ...(newSettings.duplicates ?? {}),
      },
    };
    if (mergedSettings.language !== state.settings.language) applyLanguageSetting(mergedSettings.language);
    const defaultSortChanged = mergedSettings.defaultSortBy !== state.settings.defaultSortBy;
    const defaultSortOrderChanged = mergedSettings.defaultSortOrder !== state.settings.defaultSortOrder;
    const defaultGroupByFolderChanged = mergedSettings.defaultGroupByFolder !== state.settings.defaultGroupByFolder;
    const defaultCardScaleChanged = mergedSettings.defaultCardScale !== state.settings.defaultCardScale;
    const duplicateGroups = applyKeeperOrderToGroups(state.duplicateGroups, state.videos, mergedSettings.duplicates.keeperOrder, mergedSettings.duplicates.codecOrder);
    const videos = duplicateGroups.length > 0
      ? applyDuplicateGroupsToVideos(state.videos, duplicateGroups)
      : state.videos;
    const activeEntryBefore = pickViewSortState(state);
    const overrides = { defaultSortChanged, defaultSortOrderChanged, defaultGroupByFolderChanged };
    const nextGridSort = sanitizeViewSortEntry(
      state.gridViewMode === 'grid' ? activeEntryBefore : state.viewSortState.grid,
      mergedSettings,
      overrides,
    );
    const nextListSort = sanitizeViewSortEntry(
      state.gridViewMode === 'list' ? activeEntryBefore : state.viewSortState.list,
      mergedSettings,
      overrides,
    );
    const nextViewSortState = { grid: nextGridSort, list: nextListSort };
    const nextActiveSort = nextViewSortState[state.gridViewMode];
    const newState = {
      ...state,
      videos,
      duplicateGroups,
      settings: mergedSettings,
      cardScale: defaultCardScaleChanged ? mergedSettings.defaultCardScale : state.cardScale,
      ...nextActiveSort,
      viewSortState: nextViewSortState,
      minRatingFilter: mergedSettings.features.ratings ? state.minRatingFilter : 0,
      favoritesFilter: mergedSettings.features.favorites ? state.favoritesFilter : false,
      tagFilter: mergedSettings.features.tags ? state.tagFilter : [],
      incompatibleFilter: mergedSettings.features.compatibilityCheck ? state.incompatibleFilter : false,
    };
    set({
      ...newState,
      videosById: videos === state.videos ? state.videosById : indexVideosById(videos),
      filteredVideos: computeFiltered(newState)
    });

    const activeFeatureSortDisabled =
      (!mergedSettings.features.ratings && state.sortBy === 'rating') ||
      (!mergedSettings.features.codecBadges && (state.sortBy === 'resolution' || state.sortBy === 'fps' || state.sortBy === 'codec' || state.sortBy === 'bitrate'));
    if (activeFeatureSortDisabled && !defaultSortChanged) {
      get().pushToast({
        title: t('store.sortResetTitle'),
        detail: state.sortBy === 'rating' ? t('store.sortResetRatingDetail') : t('store.sortResetMediaDetail'),
        kind: 'warning',
        dedupeKey: 'settings-sort-reset',
      });
    }
    if (state.minRatingFilter > 0 && !mergedSettings.features.ratings) {
      get().pushToast({
        title: t('store.filterClearedTitle'),
        detail: t('store.ratingFilterClearedDetail'),
        kind: 'warning',
        dedupeKey: 'settings-rated-filter-cleared',
      });
    }
    if (state.favoritesFilter && !mergedSettings.features.favorites) {
      get().pushToast({
        title: t('store.filterClearedTitle'),
        detail: t('store.favoritesFilterClearedDetail'),
        kind: 'warning',
        dedupeKey: 'settings-favorites-filter-cleared',
      });
    }
    if (state.incompatibleFilter && !mergedSettings.features.compatibilityCheck) {
      get().pushToast({
        title: t('store.filterClearedTitle'),
        detail: t('store.incompatibleFilterClearedDetail'),
        kind: 'warning',
        dedupeKey: 'settings-incompatible-filter-cleared',
      });
    }
  },
  saveSettings: async () => {
    if (!await persistSettings()) throw new Error('Settings could not be saved');
  },
  loadSettings: async () => {
    if (!window.electronAPI) return;
    // A folder opened while the settings are read must not be replaced by the session read from disk.
    const sessionChangesBeforeLoad = sessionChangeCount;
    // Until the settings are applied the store holds defaults, so saves wait: written now, those
    // defaults would replace what is on disk.
    let releaseWrites: (ok: boolean) => void = () => {};
    const applied = new Promise<boolean>((resolve) => { releaseWrites = resolve; });
    settingsWrites = settingsWrites.then(() => applied);
    let recentsOnDisk: RecentSession[] = [];
    try {
      const raw = await window.electronAPI.getConfig();
      set({ persistedSettings: raw ?? {} });
      if (!raw) return;
      let migrated = migrateSettings(raw as unknown as Record<string, unknown>);
      recentsOnDisk = migrated.recentSessions ?? [];

      if (sessionChangeCount !== sessionChangesBeforeLoad) {
        const liveSession = get().settings.lastSession;
        migrated = {
          ...migrated,
          lastSession: liveSession,
          recentSessions: liveSession
            ? rememberSession(recentsOnDisk, liveSession, Date.now())
            : recentsOnDisk,
        };
      }

      const fullSettings = {
        ...get().settings,
        ...migrated,
        features: normalizeFeatureSettings({
          ...get().settings.features,
          ...(migrated.features ?? {}),
        }),
      };
      const initialViewSort: ViewSortState = {
        ...DEFAULT_VIEW_SORT_STATE,
        sortBy: normalizeSortForGrouping(fullSettings.defaultSortBy, fullSettings.defaultGroupByFolder),
        sortOrder: fullSettings.defaultSortOrder,
        groupByFolder: fullSettings.defaultGroupByFolder,
      };
      applyLanguageSetting(fullSettings.language);
      set({
        settings: fullSettings,
        cardScale: fullSettings.defaultCardScale,
        ...initialViewSort,
        viewSortState: {
          grid: { ...initialViewSort },
          list: { ...initialViewSort },
        },
      });
    } finally {
      releaseWrites(true);
    }

    // Drop recent sessions none of whose folders exist any more. This can take a while (an offline share
    // times out), so it only removes those entries from the settings as they are by then.
    if (recentsOnDisk.length > 0) {
      try {
        const { recentSessions, missingFolders } = await pruneRecentSessions(
          recentsOnDisk,
          (path: string) => window.electronAPI!.validateDroppedPath(path)
        );
        const gone = new Set(recentsOnDisk.filter((recent) => !recentSessions.includes(recent)));
        set((state) => ({
          settings: { ...state.settings, recentSessions: state.settings.recentSessions.filter((recent) => !gone.has(recent)) },
        }));
        get().markFolderReachability([], missingFolders);
      } catch (err) {
        console.warn('[store] Failed to prune recent sessions:', err);
      }
    }

    // Save pruned and migrated settings back to disk
    if (!await persistSettings()) console.warn('[store] Failed to save pruned settings');
  },
}));

setReviewPersistenceNotifier((toast, kind) => useStore.getState().pushToast(toast, kind));

export const __test__ = {
  orderedThumbnails,
  computeFiltered,
  computeStats,
  computeSidebarAggregates,
  buildVideoStateUpdate,
  resolveMediaBatchCompatibility,
  normalizeDuplicatePairKey,
  applyDuplicateGroupsToVideos,
  chooseSuggestedKeeperId,
  rankKeeperCandidates,
  applyKeeperOrderToGroups,
  getReviewScopeIdsForVideo,
  getVideoByReviewIndex,
  isPathInsideRoot,
  findRootForVideo,
  folderLabel,
  plural,
  uniqueDirectories,
};

/** True when any filter other than search narrows the loaded videos. */
export function hasNonSearchFilters(state: VideoStore): boolean {
  return state.statusFilter !== 'all'
    || Boolean(state.folderFilter)
    || state.favoritesFilter
    || state.tagFilter.length > 0
    || state.incompatibleFilter
    || state.duplicateFilter
    || state.resolutionFilter.length > 0
    || state.minRatingFilter > 0
    || state.minSizeFilter > 0
    || state.maxSizeFilter !== null
    || state.minDurationFilter > 0
    || state.maxDurationFilter !== null;
}

/** True when any grid filter or search narrows the loaded videos; matches what Clear all filters resets. */
export function hasActiveFilters(state: VideoStore): boolean {
  return state.searchQuery.trim().length > 0 || hasNonSearchFilters(state);
}

// Stored duplicate results follow the groups on screen: after a run, a deletion, Not a match or a
// manual keeper, and after a restore (which writes its pruning back). Debounced, since a review
// changes groups in quick succession. A session whose last group is gone loses its file.
const DUPLICATE_RESULTS_SAVE_DELAY_MS = 1500;
let duplicateResultsSaveTimer: ReturnType<typeof setTimeout> | null = null;
useStore.subscribe((state, previous) => {
  if (state.duplicateGroups === previous.duplicateGroups && state.duplicateRun === previous.duplicateRun
    && state.partialClips === previous.partialClips) return;
  if (!state.duplicateRun || typeof window === 'undefined' || !window.electronAPI?.saveDuplicateResults) return;
  if (duplicateResultsSaveTimer) clearTimeout(duplicateResultsSaveTimer);
  duplicateResultsSaveTimer = setTimeout(() => {
    duplicateResultsSaveTimer = null;
    const latest = useStore.getState();
    const run = latest.duplicateRun;
    if (!run || latest.directories.length === 0 || !window.electronAPI?.saveDuplicateResults) return;
    const session = { folders: [...latest.directories], includeSubfolders: latest.includeSubfolders, scope: run.scope };
    const write = latest.duplicateGroups.length > 0 || (latest.partialClips?.length ?? 0) > 0
      ? window.electronAPI.saveDuplicateResults(session, toStoredResults(run, latest.duplicateGroups, latest.partialClips))
      : window.electronAPI.clearDuplicateResults(session);
    write.catch((error) => console.warn('[duplicates] Could not store results:', error));
  }, DUPLICATE_RESULTS_SAVE_DELAY_MS);
});

export default useStore;

let outsideFolderFilterCache: { inputs: FilterInputs; result: Video[] } | null = null;

/**
 * The grid's videos as if no folder filter were set, unsorted, for listing the folders around
 * it. Cached on the filter inputs, since an open folder list rebuilds on every render.
 */
export function videosOutsideFolderFilter(state: VideoStore): Video[] {
  if (!state.folderFilter) return state.filteredVideos;
  const inputs: FilterInputs = {
    videos: state.videos,
    searchQuery: state.searchQuery,
    statusFilter: state.statusFilter,
    minSizeFilter: state.minSizeFilter,
    maxSizeFilter: state.maxSizeFilter,
    minDurationFilter: state.minDurationFilter,
    maxDurationFilter: state.maxDurationFilter,
    folderFilter: null,
    minRatingFilter: state.minRatingFilter,
    favoritesFilter: state.favoritesFilter,
    tagFilter: state.tagFilter,
    incompatibleFilter: state.incompatibleFilter,
    duplicateFilter: state.duplicateFilter,
    resolutionFilter: state.resolutionFilter,
  };
  const cached = outsideFolderFilterCache;
  if (cached && (Object.keys(inputs) as Array<keyof FilterInputs>).every((key) => cached.inputs[key] === inputs[key])) {
    return cached.result;
  }
  const result = applyFilters(inputs);
  outsideFolderFilterCache = { inputs, result };
  return result;
}
