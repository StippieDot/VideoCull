import { rebuildDuplicateGroups } from './duplicateGroupRebuild';
import { describeDuplicateRun, restoreStoredResults, toStoredResults } from './duplicateResultsPersistence';
import { create } from 'zustand';
import type {
  AppSettings, DuplicateComparisonMode, DuplicateGroup,
  Video, VideoReviewChanges, VideoReviewUpdate, VideoStatus, VideoStats, SidebarAggregates, VideoStore, ThumbReadyEvent,
  ScanProgress, ThumbProgress, UndoEntry,
  StatusFilter, SortField, SortOrder, FolderSortField, FolderFilter, RatingFilter,
  ToastInput, ToastKind, SavedSession, PartialClipKind, QueuedAction,
} from './types';
import { queuedActionKey } from './actionQueue';
import { DEFAULT_DUPLICATE_SETTINGS, DEFAULT_FEATURES, DEFAULT_KEYBINDS, DEFAULT_WHEEL_SEEK_SENSITIVITY, migrateSettings, normalizeFeatureSettings } from './keybind-defaults';
import { checkSessionFolders, folderKey, pruneRecentSessions, rememberSession, sameSessionFolders, sessionKey } from './sessions';
import { recordDevPerf } from './perf-dev';
import { changeAffectsCurrentView, patchFilteredVideosPreservingOrder, type InvalidationField } from './store-invalidation';
import { resolutionTier, detectVideoCompatibility, folderInsideTest, formatRecentPath, isFolderInside, normalizeFolder } from './utils';
import { getPreloadedColorTheme } from './theme';
import { buildUndoEntry, editsFor, reviewFieldsOf, STATUS_LABELS, type ReviewEdit } from './undo-history';

export const DUPLICATE_METHOD_NAMES: Record<DuplicateComparisonMode, string> = { phash: 'pHash', visual: 'Visual Similarity' };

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

type FilterInputs = Pick<VideoStore, 'videos' | 'searchQuery' | 'statusFilter' | 'minSizeFilter' | 'maxSizeFilter' | 'minDurationFilter' | 'maxDurationFilter' | 'folderFilter' | 'minRatingFilter' | 'favoritesFilter' | 'incompatibleFilter' | 'duplicateFilter'>;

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

  if (state.incompatibleFilter) {
    filtered = filtered.filter((v) => v.compatible === false);
  }

  if (state.duplicateFilter) {
    filtered = filtered.filter((v) => Boolean(v.duplicateGroupId));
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
    }
  };

  if (state.groupByFolder) {
    let folderSizeMap: Map<string, number> | null = null;
    if (state.folderSortBy === 'size') {
      folderSizeMap = new Map();
      for (const v of state.videos) {
        const folder = getFolder(v);
        folderSizeMap.set(folder, (folderSizeMap.get(folder) || 0) + v.sizeBytes);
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
      let folderCmp = 0;
      if (state.folderSortBy === 'size' && folderSizeMap) {
        folderCmp = (folderSizeMap.get(folderA) || 0) - (folderSizeMap.get(folderB) || 0);
        if (folderCmp === 0) folderCmp = FOLDER_COLLATOR.compare(folderA, folderB);
      } else {
        folderCmp = FOLDER_COLLATOR.compare(folderA, folderB);
      }
      return state.folderSortOrder === 'asc' ? folderCmp : -folderCmp;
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

  for (const video of videos) {
    if (Number.isFinite(video.sizeBytes) && video.sizeBytes > maxSizeBytes) {
      maxSizeBytes = video.sizeBytes;
    }
    if (Number.isFinite(video.durationSecs) && (video.durationSecs ?? 0) > maxDurationSeconds) {
      maxDurationSeconds = video.durationSecs ?? 0;
    }
    if (video.duplicateGroupId) duplicateCount += 1;
    if (video.compatible === false) incompatibleCount += 1;
  }

  return {
    maxSizeBytes,
    maxDurationSeconds,
    duplicateCount,
    incompatibleCount,
  };
}

function changeAffectsSidebarAggregates(changedFields: Iterable<InvalidationField>): boolean {
  for (const field of changedFields) {
    switch (field) {
      case 'duration':
      case 'size':
      case 'compatible':
      case 'duplicate':
        return true;
      case 'thumbnails':
      case 'metadataDate':
      case 'rating':
      case 'favorite':
      case 'status':
      case 'resolution':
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

  return {
    videos,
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

function finiteNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function resolutionDisplayTier(video: Pick<Video, 'width' | 'height'>): number {
  return resolutionTier(video.width, video.height);
}

function resolutionSortValue(video: Video) {
  const width = finiteNumber(video.width);
  const height = finiteNumber(video.height);
  return {
    tier: resolutionDisplayTier(video),
    pixels: width * height,
    longestEdge: Math.max(width, height),
    shortestEdge: Math.min(width, height),
  };
}

// The renderer copy of the keeper ranking exists for instant re-computation when settings change.
// ffprobe names other than the family keys in codecOrder. SYNC NOTE: mirrors electron/duplicate-utils.js.
const CODEC_ALIASES: Record<string, string> = { h265: 'hevc', wmv1: 'vc1', wmv2: 'vc1', wmv3: 'vc1' };

function codecPreferenceScore(video: Video, codecOrder: string[]): number {
  const name = (video.videoCodec ?? '').toLowerCase();
  const index = codecOrder.indexOf(CODEC_ALIASES[name] ?? name);
  return index === -1 ? 0 : codecOrder.length - index;
}

type UnreadableSamples = Record<string, Array<{ index: number; percent: number | null }>>;
type PictureSizes = Record<string, { width: number; height: number }>;

function hasProbedMetadata(video: Video): boolean {
  return video.metadataVersion != null && !video.metadataFailedAt;
}

function confirmedUnreadablePositions(videos: Video[], unreadableSamples: UnreadableSamples = {}) {
  const result = new Map<string, Array<{ index: number; percent: number | null }>>();
  for (const video of videos) {
    const own = unreadableSamples[video.id];
    if (!own) continue;
    const confirmed = own.filter((sample) => videos.some((other) => {
      const otherUnreadable = unreadableSamples[other.id];
      return other.id !== video.id && otherUnreadable && !otherUnreadable.some((item) => item.index === sample.index);
    }));
    if (confirmed.length > 0) result.set(video.id, confirmed);
  }
  return result;
}

function formatPositions(samples: Array<{ index: number; percent: number | null }>): string {
  const labels = samples.map((sample) => (sample.percent == null ? `sample ${sample.index + 1}` : `${sample.percent} %`));
  return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0] ?? '';
}

type KeeperRanking = { keeper: Video; rule: string; tieBreak: boolean; reasons: Record<string, string> };

// Higher is better for every rule.
function keeperRuleScore(video: Video, rule: string, codecOrder: string[], health: Map<string, unknown[]>, pictureSizes: PictureSizes = {}): number {
  if (rule === 'health') return -(health.get(video.id)?.length ?? 0);
  // Unknown metadata ties with the best, so an unprobed video is never demoted for missing sound.
  if (rule === 'audio') return !hasProbedMetadata(video) || video.audioCodec ? 1 : 0;
  // Extra black around a picture is not more picture: a member with bars counts with the picture inside them.
  if (rule === 'resolution') return resolutionDisplayTier({ ...video, ...pictureSizes[video.id] });
  if (rule === 'videoBitrate') return finiteNumber(video.videoBitrate ?? video.totalBitrate);
  if (rule === 'duration') return finiteNumber(video.durationSecs);
  if (rule === 'fps') return finiteNumber(video.fps);
  if (rule === 'size') return finiteNumber(video.sizeBytes);
  if (rule === 'codec') return codecPreferenceScore(video, codecOrder);
  return 0;
}

const KEEPER_DURATION_MARGIN_SECS = 2;
const KEEPER_DURATION_MARGIN_SHARE = 0.01;

// SYNC NOTE: KEEPER_RESOLUTION_MARGIN_SHARE in electron/duplicate-utils.js.
export const KEEPER_RESOLUTION_MARGIN_SHARE = 0.04;

function keeperRuleMargin(rule: string, videos: Video[], best = 0): number {
  if (rule === 'resolution') return best * KEEPER_RESOLUTION_MARGIN_SHARE;
  if (rule !== 'duration') return 0;
  const longest = Math.max(0, ...videos.map((video) => finiteNumber(video.durationSecs)));
  return Math.max(KEEPER_DURATION_MARGIN_SECS, longest * KEEPER_DURATION_MARGIN_SHARE);
}

const KEEPER_TIE_BREAK_RULES = new Set(['size', 'codec', 'path']);

function formatSeconds(seconds: number): string {
  return seconds >= 10 ? String(Math.round(seconds)) : String(Math.round(seconds * 10) / 10);
}

function keeperReason(rule: string, video: Video, best: number, codecOrder: string[], health: Map<string, Array<{ index: number; percent: number | null }>>, pictureSizes: PictureSizes = {}): string {
  const score = keeperRuleScore(video, rule, codecOrder, health, pictureSizes);
  if (rule === 'health') return `could not be read at ${formatPositions(health.get(video.id) ?? [])}`;
  if (rule === 'audio') return 'has no audio track';
  if (rule === 'resolution') return pictureSizes[video.id] ? 'smaller picture inside black bars' : 'lower resolution';
  if (rule === 'videoBitrate') return 'lower bitrate';
  if (rule === 'duration') return `shorter by ${formatSeconds(best - score)} s`;
  if (rule === 'fps') return score > 0 ? `${score} fps instead of ${best}` : 'unknown frame rate';
  if (rule === 'size') return 'smaller file';
  if (rule === 'codec') return 'less preferred codec';
  return 'no difference found; chosen by file name';
}

// SYNC NOTE: This function mirrors rankKeeperCandidates in electron/duplicate-utils.js; the parity
// test in tests/src/store.test.ts runs both on the same groups.
function rankKeeperCandidates(videos: Video[], order: string[], codecOrder: string[], unreadableSamples: UnreadableSamples = {}, pictureSizes: PictureSizes = {}): KeeperRanking | null {
  if (videos.length === 0) return null;
  const health = confirmedUnreadablePositions(videos, unreadableSamples);
  let candidates = [...videos];
  const reasons: Record<string, string> = {};
  let rule = 'path';
  for (const current of order) {
    if (candidates.length < 2) break;
    const scores = new Map(candidates.map((video) => [video.id, keeperRuleScore(video, current, codecOrder, health, pictureSizes)]));
    const best = Math.max(...scores.values());
    const margin = keeperRuleMargin(current, videos, best);
    const kept = candidates.filter((video) => (scores.get(video.id) ?? 0) >= best - margin);
    for (const video of candidates) {
      if (!kept.includes(video)) reasons[video.id] = keeperReason(current, video, best, codecOrder, health, pictureSizes);
    }
    if (kept.length === 1) rule = current;
    candidates = kept;
  }
  candidates.sort((a, b) => String(a.path ?? '').localeCompare(String(b.path ?? '')));
  for (const video of candidates.slice(1)) reasons[video.id] = keeperReason('path', video, 0, codecOrder, health);
  return { keeper: candidates[0]!, rule, tieBreak: KEEPER_TIE_BREAK_RULES.has(rule), reasons };
}

export function chooseSuggestedKeeperId(
  videos: Video[],
  order: string[],
  codecOrder: string[] = DEFAULT_DUPLICATE_SETTINGS.codecOrder,
  unreadableSamples: UnreadableSamples = {},
  pictureSizes: PictureSizes = {},
): string | null {
  return rankKeeperCandidates(videos, order, codecOrder, unreadableSamples, pictureSizes)?.keeper.id ?? null;
}

function applyKeeperOrderToGroups(groups: DuplicateGroup[], videos: Video[], order: string[], codecOrder: string[] = DEFAULT_DUPLICATE_SETTINGS.codecOrder): DuplicateGroup[] {
  if (groups.length === 0) return groups;
  const videosById = new Map(videos.map((video) => [video.id, video]));
  return groups.map((group) => {
    const groupVideos = group.videoIds
      .map((videoId) => videosById.get(videoId))
      .filter((video): video is Video => Boolean(video));
    const manualSuggestedKeeperId = group.manualSuggestedKeeperId && group.videoIds.includes(group.manualSuggestedKeeperId)
      ? group.manualSuggestedKeeperId
      : null;
    const ranking = rankKeeperCandidates(groupVideos, order, codecOrder, group.unreadableSamples, group.pictureSizes);
    return {
      ...group,
      manualSuggestedKeeperId,
      suggestedKeeperId: manualSuggestedKeeperId ?? ranking?.keeper.id ?? null,
      keeperRule: ranking?.rule,
      keeperTieBreak: ranking?.tieBreak,
      keeperReasons: ranking?.reasons,
    };
  });
}

function uniqueVideoIds(ids: string[]): string[] {
  return Array.from(new Set(ids.filter(Boolean)));
}

function sameVideoIdentitySet(a: Video[], b: Video[]): boolean {
  if (a.length !== b.length) return false;
  const ids = new Set(a.map((video) => video.id));
  return b.every((video) => ids.has(video.id));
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

function saveSettingsQuietly(settings: AppSettings) {
  if (!window.electronAPI) return;
  void window.electronAPI.saveConfig(settings).catch((err) => {
    console.error('[store] Failed to save settings:', err);
  });
}

function isPathInsideRoot(filePath: string, rootPath: string): boolean {
  return isFolderInside(filePath, rootPath);
}

function findRootForVideo(video: Video, directories: string[], fallback: string | null): string | null {
  const root = directories.find((dir) => isPathInsideRoot(video.path, dir));
  return root ?? fallback;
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

function folderLabel(pathValue: string | null | undefined): string {
  if (!pathValue) return 'folder';
  const parts = pathValue.split(/[/\\]/).filter(Boolean);
  return parts.slice(-1)[0] || pathValue;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

type NotifyFn = (toast: ToastInput | string, kind?: ToastKind) => void;
let notifyToast: NotifyFn | null = null;

function notify(toast: ToastInput | string, kind?: ToastKind) {
  notifyToast?.(toast, kind);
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

const SAVE_RETRY_DELAY_MS = 750;
const MAX_SAVE_RETRY_ATTEMPTS = 3;

type ReviewStateField = keyof VideoReviewChanges;

type RetryQueueEntry = {
  update: VideoReviewUpdate;
  field: ReviewStateField;
  token: number;
};

type RetryState = {
  attempts: number;
  queueByField: Map<string, RetryQueueEntry>;
  timer: ReturnType<typeof setTimeout> | null;
  flushInFlight: boolean;
};

const retryStatesByDirectory = new Map<string, RetryState>();
const reviewSavesByDirectory = new Map<string, Promise<boolean>>();
// Highest request token already saved per `${directory}\0${videoId}:${field}`; older retries must not overwrite it.
const savedTokenByDirectoryKey = new Map<string, number>();
// Whole request chains (save plus its failure handling), so a quit flush sees retries queued by late failures.
const pendingReviewRequests = new Set<Promise<unknown>>();
let retryTokenCounter = 0;
let finalReviewSave: Promise<number> | null = null;

function saveReviewStateInOrder(directory: string, updates: VideoReviewUpdate[]): Promise<boolean> {
  const previous = reviewSavesByDirectory.get(directory);
  const write = () => window.electronAPI?.saveReviewState(directory, updates) ?? Promise.resolve(false);
  // A slow retry must finish before a newer decision for the same folder can be written.
  const save = previous ? previous.catch(() => {}).then(write) : write();
  reviewSavesByDirectory.set(directory, save);
  const remove = () => {
    if (reviewSavesByDirectory.get(directory) === save) reviewSavesByDirectory.delete(directory);
  };
  void save.then(remove, remove);
  return save;
}

function nextRetryToken() {
  retryTokenCounter += 1;
  return retryTokenCounter;
}

function getRetryState(directory: string) {
  let state = retryStatesByDirectory.get(directory);
  if (!state) {
    state = {
      attempts: 0,
      queueByField: new Map<string, RetryQueueEntry>(),
      timer: null,
      flushInFlight: false,
    };
    retryStatesByDirectory.set(directory, state);
  }
  return state;
}

function resetRetryQueue(directory: string) {
  const state = retryStatesByDirectory.get(directory);
  if (state?.timer) clearTimeout(state.timer);
  retryStatesByDirectory.delete(directory);
}

function mergeQueuedUpdates(state: RetryState): VideoReviewUpdate[] {
  const updatesByVideoId = new Map<string, VideoReviewUpdate>();
  for (const { update } of state.queueByField.values()) {
    const existing = updatesByVideoId.get(update.id);
    updatesByVideoId.set(update.id, existing
      ? { ...existing, changes: { ...existing.changes, ...update.changes } }
      : update);
  }
  return Array.from(updatesByVideoId.values());
}

async function saveQueuedUpdatesOnce(directory: string, updates: VideoReviewUpdate[]): Promise<number> {
  let saved = false;
  try {
    saved = await saveReviewStateInOrder(directory, updates);
  } catch (err) {
    console.error('[store] Final saveReviewState before dropping the retry queue failed', err);
  }
  if (saved) return 0;
  notify({
    title: 'Decisions not saved',
    detail: `${plural(updates.length, 'change')} could be lost for "${folderLabel(directory)}".`,
    kind: 'error',
    dedupeKey: `save-exhausted:${directory}`,
  });
  return updates.length;
}

/**
 * Drops every retry queue, but only after one last save of what it still holds, so a folder switch
 * or a quit does not lose decisions silently. Resolves with the number of changes left unsaved.
 */
function resetAllRetryQueues(): Promise<number> {
  if (finalReviewSave) return finalReviewSave;
  for (const state of retryStatesByDirectory.values()) {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }
  finalReviewSave = (async () => {
    let unsaved = 0;
    do {
      // Include initial writes (and their failure handling) and retries in flight before taking the final snapshot.
      while (reviewSavesByDirectory.size > 0 || pendingReviewRequests.size > 0) {
        await Promise.allSettled([...reviewSavesByDirectory.values(), ...pendingReviewRequests]);
      }
      const saves = Array.from(retryStatesByDirectory, ([directory, state]) => {
        const updates = mergeQueuedUpdates(state);
        resetRetryQueue(directory);
        return updates.length > 0 ? saveQueuedUpdatesOnce(directory, updates) : Promise.resolve(0);
      });
      const counts = await Promise.all(saves);
      unsaved += counts.reduce((sum, count) => sum + count, 0);
    } while (reviewSavesByDirectory.size > 0 || pendingReviewRequests.size > 0 || retryStatesByDirectory.size > 0);
    savedTokenByDirectoryKey.clear();
    return unsaved;
  })().finally(() => { finalReviewSave = null; });
  return finalReviewSave;
}

export const flushPendingReviewSaves = resetAllRetryQueues;

function retryKey(videoId: string, field: ReviewStateField) {
  return `${videoId}:${field}`;
}

function acknowledgeSavedTokens(directory: string, savedTokenByKey: Map<string, number>) {
  for (const [key, token] of savedTokenByKey) {
    const savedKey = `${directory}\0${key}`;
    if ((savedTokenByDirectoryKey.get(savedKey) ?? 0) < token) savedTokenByDirectoryKey.set(savedKey, token);
  }
  const state = retryStatesByDirectory.get(directory);
  if (!state || savedTokenByKey.size === 0 || state.queueByField.size === 0) return;

  const nextQueue = new Map(state.queueByField);
  for (const [key, savedToken] of savedTokenByKey) {
    const queued = nextQueue.get(key);
    if (!queued) continue;

    // Only clear the queue entry if the queued version is not newer.
    if (queued.token <= savedToken) {
      nextQueue.delete(key);
    }
  }
  state.queueByField = nextQueue;

  if (state.queueByField.size === 0 && !state.flushInFlight) {
    resetRetryQueue(directory);
  }
}

function scheduleRetryFlush(directory: string) {
  if (finalReviewSave) return;
  const state = retryStatesByDirectory.get(directory);
  if (!state || state.queueByField.size === 0 || state.timer || state.flushInFlight) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    flushRetryQueue(directory);
  }, SAVE_RETRY_DELAY_MS);
}

function enqueueRetryUpdates(directory: string, updates: VideoReviewUpdate[], token: number) {
  if (updates.length === 0) return;

  const state = getRetryState(directory);
  const nextQueue = new Map(state.queueByField);
  for (const update of updates) {
    for (const field of Object.keys(update.changes) as ReviewStateField[]) {
      const key = retryKey(update.id, field);
      if ((savedTokenByDirectoryKey.get(`${directory}\0${key}`) ?? 0) > token) continue;
      const existing = nextQueue.get(key);
      if (!existing || existing.token <= token) {
        nextQueue.set(key, {
          update: { id: update.id, path: update.path, changes: { [field]: update.changes[field] } },
          field,
          token,
        });
      }
    }
  }
  state.queueByField = nextQueue;
  scheduleRetryFlush(directory);
}

function flushRetryQueue(directory: string) {
  const state = retryStatesByDirectory.get(directory);
  if (!state || state.queueByField.size === 0 || !window.electronAPI || state.flushInFlight) return;
  const pendingSave = reviewSavesByDirectory.get(directory);
  if (pendingSave) {
    // Wait for acknowledgements before choosing which queued fields still need a retry.
    void pendingSave.then(() => scheduleRetryFlush(directory), () => scheduleRetryFlush(directory));
    return;
  }

  const retryEntries = Array.from(state.queueByField.entries());
  const updatesByVideoId = new Map<string, VideoReviewUpdate>();
  const sentTokenByKey = new Map<string, number>();
  for (const [key, entry] of retryEntries) {
    const existing = updatesByVideoId.get(entry.update.id);
    updatesByVideoId.set(entry.update.id, existing
      ? { ...existing, changes: { ...existing.changes, ...entry.update.changes } }
      : entry.update);
    sentTokenByKey.set(key, entry.token);
  }
  const retryPayload = Array.from(updatesByVideoId.values());
  state.flushInFlight = true;

  void saveReviewStateInOrder(directory, retryPayload)
    .then((ok) => {
      if (retryStatesByDirectory.get(directory) !== state) return;
      state.flushInFlight = false;

      if (state.queueByField.size === 0) {
        resetRetryQueue(directory);
        return;
      }

      if (ok) {
        state.attempts = 0;
        // Remove only queue entries that match the successful payload version.
        acknowledgeSavedTokens(directory, sentTokenByKey);
        if (retryStatesByDirectory.get(directory)?.queueByField.size) {
          scheduleRetryFlush(directory);
        }
        return;
      }

      state.attempts += 1;
      if (state.attempts >= MAX_SAVE_RETRY_ATTEMPTS) {
        console.error('[store] saveReviewState retry exhausted', {
          attempts: state.attempts,
          count: retryPayload.length,
        });
        notify({
          title: 'Decisions not saved',
          detail: `${plural(retryPayload.length, 'change')} could be lost for "${folderLabel(directory)}".`,
          kind: 'error',
          dedupeKey: `save-exhausted:${directory}`,
        });
        resetRetryQueue(directory);
        return;
      }

      console.warn('[store] saveReviewState retry scheduled after false result', {
        attempt: state.attempts,
        count: retryPayload.length,
      });
      if (state.attempts === 1) {
        notify({
          title: 'Saving decisions delayed',
          detail: `Retrying ${plural(retryPayload.length, 'change')} for "${folderLabel(directory)}".`,
          kind: 'warning',
          dedupeKey: `save-delayed:${directory}`,
        });
      }
      scheduleRetryFlush(directory);
    })
    .catch((err) => {
      if (retryStatesByDirectory.get(directory) !== state) return;
      state.flushInFlight = false;

      if (state.queueByField.size === 0) {
        resetRetryQueue(directory);
        return;
      }

      state.attempts += 1;
      if (state.attempts >= MAX_SAVE_RETRY_ATTEMPTS) {
        console.error('[store] saveReviewState retry failed permanently', err);
        notify({
          title: 'Decisions not saved',
          detail: `${plural(retryPayload.length, 'change')} could be lost for "${folderLabel(directory)}".`,
          kind: 'error',
          dedupeKey: `save-exhausted:${directory}`,
        });
        resetRetryQueue(directory);
        return;
      }

      console.warn('[store] saveReviewState retry scheduled after error', {
        attempt: state.attempts,
        count: retryPayload.length,
      });
      if (state.attempts === 1) {
        notify({
          title: 'Saving decisions delayed',
          detail: `Retrying ${plural(retryPayload.length, 'change')} for "${folderLabel(directory)}".`,
          kind: 'warning',
          dedupeKey: `save-delayed:${directory}`,
        });
      }
      scheduleRetryFlush(directory);
    });
}

function persistReviewState(
  directory: string | null,
  directories: string[],
  videos: Video[],
  fields: ReviewStateField[],
) {
  if (!window.electronAPI || videos.length === 0) return;

  const updatesByRoot = new Map<string, VideoReviewUpdate[]>();
  for (const video of videos) {
    const root = findRootForVideo(video, directories, directory);
    if (!root) continue;
    const list = updatesByRoot.get(root) ?? [];
    list.push({
      id: video.id,
      path: video.path,
      changes: Object.fromEntries(fields.map((field) => [field, video[field]])) as VideoReviewChanges,
    });
    updatesByRoot.set(root, list);
  }

  for (const [root, rootUpdates] of updatesByRoot) {
    const requestToken = nextRetryToken();

    const request = saveReviewStateInOrder(root, rootUpdates)
      .then((ok) => {
        if (ok) {
          const retryState = retryStatesByDirectory.get(root);
          const queueSizeBeforeAck = retryState?.queueByField.size ?? 0;
          const savedTokenByKey = new Map<string, number>();
          for (const update of rootUpdates) {
            for (const field of Object.keys(update.changes) as ReviewStateField[]) {
              savedTokenByKey.set(retryKey(update.id, field), requestToken);
            }
          }
          acknowledgeSavedTokens(root, savedTokenByKey);
          const queueSizeAfterAck = retryStatesByDirectory.get(root)?.queueByField.size ?? 0;
          if (retryState && queueSizeAfterAck < queueSizeBeforeAck) {
            retryState.attempts = 0;
          }
          return;
        }

        console.warn('[store] saveReviewState returned false', { count: rootUpdates.length });
        notify({
          title: 'Saving decisions delayed',
          detail: `Retrying ${plural(rootUpdates.length, 'change')} for "${folderLabel(root)}".`,
          kind: 'warning',
          dedupeKey: `save-delayed:${root}`,
        });
        enqueueRetryUpdates(root, rootUpdates, requestToken);
      })
      .catch((err) => {
        console.error('[store] saveReviewState failed', err);
        notify({
          title: 'Saving decisions delayed',
          detail: `Retrying ${plural(rootUpdates.length, 'change')} for "${folderLabel(root)}".`,
          kind: 'warning',
          dedupeKey: `save-delayed:${root}`,
        });
        enqueueRetryUpdates(root, rootUpdates, requestToken);
      });
    pendingReviewRequests.add(request);
    const forget = () => pendingReviewRequests.delete(request);
    void request.then(forget, forget);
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
  const viewFields = fields.filter((field): field is 'status' | 'rating' | 'favorite' => field !== 'bookmarks');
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
    title: direction === 'undo' ? 'Undone' : 'Redone',
    detail: entry.label,
    kind: 'info',
    replaceKey: 'undo-history',
    actionLabel: direction === 'undo' ? 'Redo' : 'Undo',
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
    actionLabel: 'Undo',
    action: () => {
      const state = useStore.getState();
      if (top() === entry) state.undo();
    },
  };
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
  incompatibleFilter: false,
  duplicateFilter: false,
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
  // ── Card sizing ──
  cardScale: 1,

  // ── Undo stack ──
  undoStack: [],
  redoStack: [],
  historyJump: null,

  // ── Settings ──
  isSettingsModalOpen: false,
  settings: {
    theme: getPreloadedColorTheme(),
    cacheLocation: 'centralised',
    centralCachePath: null,
    perDriveCachePaths: {},
    autoPruneMissingSubfolderCache: false,
    removeEmptyFoldersAfterDelete: false,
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
    loopPlayback: false,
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
    duplicates: { ...DEFAULT_DUPLICATE_SETTINGS },
    ...DEFAULT_KEYBINDS,
  },

  // ── Statistics ──
  stats: { total: 0, pending: 0, skipped: 0, keep: 0, delete: 0, totalSize: 0, deleteSize: 0 },
  sidebarAggregates: { maxSizeBytes: 0, maxDurationSeconds: 0, duplicateCount: 0, incompatibleCount: 0 },

  // ── Notifications ──
  toasts: [],

  unreachableFolders: new Set(),

  // ── Actions ──
  setDirectory: async (dir: string | null) => {
    if (dir !== null) {
      await get().openSession({ folders: [dir], includeSubfolders: get().includeSubfolders });
      return;
    }
    if (finalReviewSave || retryStatesByDirectory.size > 0 || reviewSavesByDirectory.size > 0) await resetAllRetryQueues();
    void window.electronAPI?.cancelFinishAction?.();
    // A session closed on purpose stays closed at the next start.
    sessionChangeCount += 1;
    const settings = { ...get().settings, lastSession: null };
    saveSettingsQuietly(settings);
    set({
      settings,
      directory: null,
      directories: [],
      videos: [],
      filteredVideos: [],
      stats: computeStats([]),
      sidebarAggregates: computeSidebarAggregates([]),
      searchQuery: '',
      folderFilter: null,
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
    });
  },

  openSession: async (session: SavedSession, available: string[] = session.folders) => {
    // Publishing new folders starts a scan that closes the old cache.
    if (finalReviewSave || retryStatesByDirectory.size > 0 || reviewSavesByDirectory.size > 0) await resetAllRetryQueues();
    // Replacing the session ends the run a chosen sleep or shutdown belonged to; it must
    // not carry over to the processing of the next folder.
    void window.electronAPI?.cancelFinishAction?.();
    const nextDirs = uniqueDirectories(available);
    // A folder opened by hand after its drive came back is no longer shown as unavailable.
    get().markFolderReachability(nextDirs, []);
    // Folders that could not be opened stay in the saved session, so a drive that comes back is not lost.
    const settings = withSession(get().settings, { ...session, folders: uniqueDirectories(session.folders) });
    saveSettingsQuietly(settings);
    set({
      directory: nextDirs[0] ?? null,
      directories: nextDirs,
      includeSubfolders: session.includeSubfolders,
      settings,
      searchQuery: '',
      folderFilter: null,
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
          ? (missing.length === 1 ? 'Folder unavailable' : 'Folders unavailable')
          : `${missing.length} ${missing.length === 1 ? 'folder' : 'folders'} not opened`,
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
    saveSettingsQuietly(settings);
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
      saveSettingsQuietly(settings);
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
    saveSettingsQuietly(settings);
  },

  setDirectories: async (dirs: string[]) => {
    if (finalReviewSave || retryStatesByDirectory.size > 0 || reviewSavesByDirectory.size > 0) await resetAllRetryQueues();
    const nextDirs = uniqueDirectories(dirs);
    set({
      directory: nextDirs[0] ?? null,
      directories: nextDirs,
      searchQuery: '',
      folderFilter: null,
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
    saveSettingsQuietly(nextSettings);
  },

  setVideos: (videos: Video[], options: { keepView?: boolean } = {}) => {
    const previousVideos = get().videos;
    const shouldClearDuplicates = !sameVideoIdentitySet(previousVideos, videos);
    const orderedVideos = videos.map((video) => {
      const thumbnails = orderedThumbnails(video.thumbnails);
      return thumbnails === video.thumbnails ? video : { ...video, thumbnails };
    });
    const nextVideos = shouldClearDuplicates
      ? applyDuplicateGroupsToVideos(orderedVideos, [])
      : orderedVideos;
    const state = {
      ...get(),
      videos: nextVideos,
      duplicateGroups: shouldClearDuplicates ? [] : get().duplicateGroups,
      duplicateGroupsMode: shouldClearDuplicates ? false : get().duplicateGroupsMode,
      duplicateFilter: shouldClearDuplicates ? false : get().duplicateFilter,
    };
    set({
      videos: nextVideos,
      filteredVideos: computeFiltered(state),
      stats: computeStats(nextVideos),
      sidebarAggregates: computeSidebarAggregates(nextVideos),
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
      const changedCompatibility = previousVideo.compatible !== nextVideo.compatible;
      const changedMetadata =
        previousVideo.videoCodec !== nextVideo.videoCodec ||
        previousVideo.audioCodec !== nextVideo.audioCodec ||
        previousVideo.videoBitrate !== nextVideo.videoBitrate ||
        previousVideo.audioBitrate !== nextVideo.audioBitrate ||
        previousVideo.totalBitrate !== nextVideo.totalBitrate ||
        previousVideo.metadataCheckedAt !== nextVideo.metadataCheckedAt ||
        previousVideo.metadataVersion !== nextVideo.metadataVersion ||
        previousVideo.metadataFailedAt !== nextVideo.metadataFailedAt ||
        previousVideo.metadataFailureReason !== nextVideo.metadataFailureReason ||
        previousVideo.containerFormat !== nextVideo.containerFormat;

      if (!changedThumbnails && !changedDuration && !changedMetadataDate && !changedResolution && !changedFps && !changedCompatibility && !changedMetadata) {
        continue;
      }

      if (changedThumbnails) changedFields.add('thumbnails');
      if (changedDuration) changedFields.add('duration');
      if (changedMetadataDate) changedFields.add('metadataDate');
      if (changedResolution) changedFields.add('resolution');
      if (changedFps) changedFields.add('fps');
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

  setVideoRating: (videoId, rating) => {
    recordReviewEdit(get, set, rating === 0 ? 'Clear rating' : `Rate ${rating} ★`, [{ videoId, values: { rating } }]);
  },

  toggleFavorite: (videoId) => {
    const video = get().videos.find((item) => item.id === videoId);
    if (!video) return;
    recordReviewEdit(get, set, video.favorite ? 'Remove favourite' : 'Favourite', [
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
    recordReviewEdit(get, set, 'Reset everything', videoIds.map((videoId) => ({ videoId, values })));
  },

  undo: () => moveThroughHistory(get, set, 'undo'),
  redo: () => moveThroughHistory(get, set, 'redo'),

  // ── Filter/Sort ──
  setSearchQuery: (searchQuery: string) => {
    const state = { ...get(), searchQuery };
    const filteredVideos = computeFiltered(state);
    const visibleIds = new Set(filteredVideos.map((video) => video.id));
    const gridSelectionIds = new Set(
      Array.from(state.gridSelectionIds).filter((id) => visibleIds.has(id))
    );
    const gridSelectionAnchorId = state.gridSelectionAnchorId && visibleIds.has(state.gridSelectionAnchorId)
      ? state.gridSelectionAnchorId
      : null;
    set({ searchQuery, filteredVideos, gridSelectionIds, gridSelectionAnchorId, reviewIndex: 0 });
  },

  setStatusFilter: (filter: StatusFilter) => {
    const state = { ...get(), statusFilter: filter };
    set({ statusFilter: filter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setSortBy: (sortBy: SortField) => {
    const state = { ...get(), sortBy };
    set({ sortBy, filteredVideos: computeFiltered(state) });
  },

  setSortOrder: (sortOrder: SortOrder) => {
    const state = { ...get(), sortOrder };
    set({ sortOrder, filteredVideos: computeFiltered(state) });
  },

  setMinSizeFilter: (minSizeFilter: number) => {
    const state = { ...get(), minSizeFilter };
    set({ minSizeFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },
  setSizeFilterRange: (minSizeFilter: number, maxSizeFilter: number | null) => {
    const safeMin = Math.max(0, Math.floor(minSizeFilter));
    const safeMax = maxSizeFilter === null ? null : Math.max(safeMin, Math.floor(maxSizeFilter));
    const state = { ...get(), minSizeFilter: safeMin, maxSizeFilter: safeMax };
    set({ minSizeFilter: safeMin, maxSizeFilter: safeMax, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setMinDurationFilter: (minDurationFilter: number) => {
    const state = { ...get(), minDurationFilter };
    set({ minDurationFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },
  setDurationFilterRange: (minDurationFilter: number, maxDurationFilter: number | null) => {
    const safeMin = Math.max(0, Math.floor(minDurationFilter));
    const safeMax = maxDurationFilter === null ? null : Math.max(safeMin, Math.floor(maxDurationFilter));
    const state = { ...get(), minDurationFilter: safeMin, maxDurationFilter: safeMax };
    set({ minDurationFilter: safeMin, maxDurationFilter: safeMax, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setFolderFilter: (folderFilter: FolderFilter | null) => {
    const state = { ...get(), folderFilter };
    set({ folderFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setMinRatingFilter: (minRatingFilter: RatingFilter) => {
    const state = { ...get(), minRatingFilter };
    set({ minRatingFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setFavoritesFilter: (favoritesFilter: boolean) => {
    const state = { ...get(), favoritesFilter };
    set({ favoritesFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setIncompatibleFilter: (incompatibleFilter: boolean) => {
    const state = { ...get(), incompatibleFilter };
    set({ incompatibleFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  setDuplicateFilter: (duplicateFilter: boolean) => {
    const state = { ...get(), duplicateFilter };
    set({ duplicateFilter, filteredVideos: computeFiltered(state), reviewIndex: 0 });
  },

  clearFilters: () => {
    const cleared = {
      statusFilter: 'all' as StatusFilter,
      folderFilter: null,
      favoritesFilter: false,
      incompatibleFilter: false,
      duplicateFilter: false,
      minRatingFilter: 0 as RatingFilter,
      minSizeFilter: 0,
      maxSizeFilter: null,
      minDurationFilter: 0,
      maxDurationFilter: null,
    };
    set({ ...cleared, filteredVideos: computeFiltered({ ...get(), ...cleared }), reviewIndex: 0 });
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
    const state = { ...get(), groupByFolder };
    set({ groupByFolder, filteredVideos: computeFiltered(state) });
  },

  setFolderSortBy: (folderSortBy: FolderSortField) => {
    const state = { ...get(), folderSortBy };
    set({ folderSortBy, filteredVideos: computeFiltered(state) });
  },

  setFolderSortOrder: (folderSortOrder: SortOrder) => {
    const state = { ...get(), folderSortOrder };
    set({ folderSortOrder, filteredVideos: computeFiltered(state) });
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
    const changedVideos = new Map<string, Video>();
    for (let index = 0; index < stateBefore.videos.length; index += 1) {
      const video = stateBefore.videos[index]!;
      if (video.duplicateGroupId !== groupId) continue;
      const duplicateSuggestedKeeper = video.id === suggestedKeeperId;
      if (video.duplicateSuggestedKeeper === duplicateSuggestedKeeper) continue;
      if (videos === stateBefore.videos) videos = [...stateBefore.videos];
      const nextVideo = { ...video, duplicateSuggestedKeeper };
      videos[index] = nextVideo;
      changedVideos.set(video.id, nextVideo);
    }

    const filteredVideos = changedVideos.size > 0
      ? stateBefore.filteredVideos.map((video) => changedVideos.get(video.id) ?? video)
      : stateBefore.filteredVideos;
    set({ duplicateGroups, videos, filteredVideos });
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
    saveSettingsQuietly(nextSettings);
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
    saveSettingsQuietly(nextSettings);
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
    saveSettingsQuietly(nextSettings);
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
  enterReviewAndPlay: (videoId: string, scopeIds?: string[], options?: { startAt?: number }) => {
    const state = get();
    const reviewScopeIds = getReviewScopeIdsForVideo(videoId, scopeIds, state.videos, state.filteredVideos);
    const idx = reviewScopeIds.indexOf(videoId);
    if (idx < 0) return;
    const activeVideo = state.videos.find((video) => video.id === videoId) ?? null;
    set({
      reviewMode: true,
      reviewScopeIds,
      reviewIndex: idx,
      reviewAutoPlay: true,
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

    // Rebuild duplicate groups from their remaining pairs: a deleted member also takes away the
    // matches that only it linked, and groups left with fewer than two members disappear.
    const deletedVideoIds = new Set(
      stateBefore.videos.filter((v) => pathSet.has(v.path)).map((v) => v.id)
    );
    const prevGroups = stateBefore.duplicateGroups;
    const prunedGroups = deletedVideoIds.size > 0
      ? applyKeeperOrderToGroups(
        rebuildDuplicateGroups(
          prevGroups,
          { removedVideoIds: deletedVideoIds },
          new Map(videos.map((video) => [video.id, video])),
        ),
        videos,
        stateBefore.settings.duplicates.keeperOrder,
        stateBefore.settings.duplicates.codecOrder
      )
      : prevGroups;
    const groupsChanged = prunedGroups !== prevGroups;

    const state = { ...stateBefore, videos, duplicateGroups: prunedGroups };
    set({
      videos,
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
    recordReviewEdit(get, set, 'Add bookmark', [
      { videoId, values: { bookmarks: [...existing, rounded].sort((a, b) => a - b) } },
    ]);
  },

  removeBookmark: (videoId, time) => {
    const existing = get().videos.find((v) => v.id === videoId)?.bookmarks ?? [];
    if (!existing.includes(time)) return;
    recordReviewEdit(get, set, 'Remove bookmark', [
      { videoId, values: { bookmarks: existing.filter((t) => t !== time) } },
    ]);
  },

  clearRecentSessions: () => {
    const settings = { ...get().settings, recentSessions: [] };
    set({ settings });
    saveSettingsQuietly(settings);
  },

  removeRecentSession: (folders: string[]) => {
    const { settings } = get();
    const nextSettings = {
      ...settings,
      recentSessions: settings.recentSessions.filter((recent) => !sameSessionFolders(recent.folders, folders)),
    };
    set({ settings: nextSettings });
    saveSettingsQuietly(nextSettings);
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
    const defaultSortChanged = mergedSettings.defaultSortBy !== state.settings.defaultSortBy;
    const defaultSortOrderChanged = mergedSettings.defaultSortOrder !== state.settings.defaultSortOrder;
    const defaultGroupByFolderChanged = mergedSettings.defaultGroupByFolder !== state.settings.defaultGroupByFolder;
    const defaultCardScaleChanged = mergedSettings.defaultCardScale !== state.settings.defaultCardScale;
    const duplicateGroups = applyKeeperOrderToGroups(state.duplicateGroups, state.videos, mergedSettings.duplicates.keeperOrder, mergedSettings.duplicates.codecOrder);
    const videos = duplicateGroups.length > 0
      ? applyDuplicateGroupsToVideos(state.videos, duplicateGroups)
      : state.videos;
    const nextSortBy =
      (!mergedSettings.features.ratings && state.sortBy === 'rating') ||
      (!mergedSettings.features.codecBadges && (state.sortBy === 'resolution' || state.sortBy === 'fps'))
        ? 'name'
        : (defaultSortChanged ? mergedSettings.defaultSortBy : state.sortBy);
    const newState = {
      ...state,
      videos,
      duplicateGroups,
      settings: mergedSettings,
      cardScale: defaultCardScaleChanged ? mergedSettings.defaultCardScale : state.cardScale,
      sortBy: nextSortBy,
      sortOrder: defaultSortOrderChanged ? mergedSettings.defaultSortOrder : state.sortOrder,
      groupByFolder: defaultGroupByFolderChanged ? mergedSettings.defaultGroupByFolder : state.groupByFolder,
      minRatingFilter: mergedSettings.features.ratings ? state.minRatingFilter : 0,
      favoritesFilter: mergedSettings.features.favorites ? state.favoritesFilter : false,
      incompatibleFilter: mergedSettings.features.compatibilityCheck ? state.incompatibleFilter : false,
    };
    set({
      ...newState,
      filteredVideos: computeFiltered(newState)
    });

    if (nextSortBy !== state.sortBy) {
      get().pushToast({
        title: 'Sort reset',
        detail: `${state.sortBy === 'rating' ? 'Rating' : 'Media'} sort was disabled, so sorting changed to Name.`,
        kind: 'warning',
        dedupeKey: 'settings-sort-reset',
      });
    }
    if (state.minRatingFilter > 0 && !mergedSettings.features.ratings) {
      get().pushToast({
        title: 'Filter cleared',
        detail: 'Rating filter was cleared because Ratings is disabled.',
        kind: 'warning',
        dedupeKey: 'settings-rated-filter-cleared',
      });
    }
    if (state.favoritesFilter && !mergedSettings.features.favorites) {
      get().pushToast({
        title: 'Filter cleared',
        detail: 'Favorites filter was cleared because Favorites is disabled.',
        kind: 'warning',
        dedupeKey: 'settings-favorites-filter-cleared',
      });
    }
    if (state.incompatibleFilter && !mergedSettings.features.compatibilityCheck) {
      get().pushToast({
        title: 'Filter cleared',
        detail: 'Incompatible filter was cleared because compatibility checks are disabled.',
        kind: 'warning',
        dedupeKey: 'settings-incompatible-filter-cleared',
      });
    }
  },
  saveSettings: async () => {
    const s = get().settings;
    if (window.electronAPI) {
      const ok = await window.electronAPI.saveConfig(s);
      if (!ok) throw new Error('saveConfig returned false');
    }
  },
  loadSettings: async () => {
    if (window.electronAPI) {
      // Checking the recent folders can take a while (an offline share times out); a folder opened
      // meanwhile must not be replaced by the session read from disk.
      const sessionChangesBeforeLoad = sessionChangeCount;
      const raw = await window.electronAPI.getConfig();
      if (raw) {
        let migrated = migrateSettings(raw as unknown as Record<string, unknown>);

        // Drop recent sessions none of whose folders exist any more
        if (migrated.recentSessions && migrated.recentSessions.length > 0) {
          try {
            const { recentSessions, missingFolders } = await pruneRecentSessions(
              migrated.recentSessions,
              (path: string) => window.electronAPI!.validateDroppedPath(path)
            );
            migrated = { ...migrated, recentSessions };
            get().markFolderReachability([], missingFolders);
          } catch (err) {
            console.warn('[store] Failed to prune recent sessions:', err);
          }
        }

        if (sessionChangeCount !== sessionChangesBeforeLoad) {
          const liveSession = get().settings.lastSession;
          migrated = {
            ...migrated,
            lastSession: liveSession,
            recentSessions: liveSession
              ? rememberSession(migrated.recentSessions ?? [], liveSession, Date.now())
              : migrated.recentSessions,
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
        set({
          settings: fullSettings,
          cardScale: fullSettings.defaultCardScale,
          sortBy: fullSettings.defaultSortBy,
          sortOrder: fullSettings.defaultSortOrder,
          groupByFolder: fullSettings.defaultGroupByFolder,
        });

        // Save pruned settings back to disk
        try {
          await window.electronAPI.saveConfig(fullSettings);
        } catch (err) {
          console.warn('[store] Failed to save pruned settings:', err);
        }
      }
    }
  },
}));

notifyToast = (toast, kind) => useStore.getState().pushToast(toast, kind);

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

/** True when any grid filter narrows the loaded videos; matches what Clear all filters resets. */
export function hasActiveFilters(state: VideoStore): boolean {
  return state.statusFilter !== 'all'
    || Boolean(state.folderFilter)
    || state.favoritesFilter
    || state.incompatibleFilter
    || state.duplicateFilter
    || state.minRatingFilter > 0
    || state.minSizeFilter > 0
    || state.maxSizeFilter !== null
    || state.minDurationFilter > 0
    || state.maxDurationFilter !== null;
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
    incompatibleFilter: state.incompatibleFilter,
    duplicateFilter: state.duplicateFilter,
  };
  const cached = outsideFolderFilterCache;
  if (cached && (Object.keys(inputs) as Array<keyof FilterInputs>).every((key) => cached.inputs[key] === inputs[key])) {
    return cached.result;
  }
  const result = applyFilters(inputs);
  outsideFolderFilterCache = { inputs, result };
  return result;
}
