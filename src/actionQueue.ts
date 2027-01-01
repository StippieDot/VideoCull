import type { DuplicateComparisonMode, DuplicateResult, Video } from './types';
import { rebuildDuplicateGroups } from './duplicateGroupRebuild';
import { formatNumber, t } from './i18n';

// SYNC NOTE: the progress stages of electron/partial-clips.js.
export const PARTIAL_CLIP_STAGES = new Set(['Reading sound', 'Searching partial clips', 'Checking pictures']);

export const SMALL_REGENERATE_PARALLEL_LIMIT = 10;

export function isPartialClipsRunning(isFindingDuplicates: boolean, stage?: string | null): boolean {
  return isFindingDuplicates && PARTIAL_CLIP_STAGES.has(stage ?? '');
}

export type QueuedAction =
  | { id: string; kind: 'find-duplicates'; checkAllNearMisses?: boolean; waitForVerify?: boolean }
  | { id: string; kind: 'switch-duplicate-method'; comparisonMode: DuplicateComparisonMode; waitForVerify?: boolean }
  | { id: string; kind: 'find-partial-clips'; waitForVerify?: boolean }
  | { id: string; kind: 'regenerate-thumbnails'; videoIds: string[]; waitForVerify?: boolean };

export type QueuedActionInput =
  | { kind: 'find-duplicates'; checkAllNearMisses?: boolean; waitForVerify?: boolean }
  | { kind: 'switch-duplicate-method'; comparisonMode: DuplicateComparisonMode; waitForVerify?: boolean }
  | { kind: 'find-partial-clips'; waitForVerify?: boolean }
  | { kind: 'regenerate-thumbnails'; videoIds: string[]; waitForVerify?: boolean };

let nextQueuedActionId = 1;

export function createQueuedAction(input: QueuedActionInput): QueuedAction {
  const id = `q-${nextQueuedActionId++}`;
  if (input.kind === 'regenerate-thumbnails') {
    return { id, ...input, videoIds: [...input.videoIds] };
  }
  return { id, ...input };
}

export function queuedActionKey(action: QueuedActionInput | QueuedAction): string {
  switch (action.kind) {
    case 'find-duplicates':
      return action.checkAllNearMisses ? 'find-duplicates:near-misses' : 'find-duplicates';
    case 'switch-duplicate-method':
      return `switch-duplicate-method:${action.comparisonMode}`;
    case 'find-partial-clips':
      return 'find-partial-clips';
    case 'regenerate-thumbnails':
      return `regenerate-thumbnails:${[...action.videoIds].sort().join(',')}`;
  }
}

export function describeQueuedAction(action: QueuedActionInput | QueuedAction): string {
  switch (action.kind) {
    case 'find-duplicates':
      return action.checkAllNearMisses ? t('queue.checkRemainingNearMisses') : t('queue.findDuplicates');
    case 'switch-duplicate-method':
      return t('queue.findDuplicatesWith', { method: action.comparisonMode === 'phash' ? 'pHash' : t('queue.methodVisualSimilarity') });
    case 'find-partial-clips':
      return t('queue.findPartialClips');
    case 'regenerate-thumbnails':
      return t(action.videoIds.length === 1 ? 'queue.regenerateThumbnailsOne' : 'queue.regenerateThumbnailsOther', { count: formatNumber(action.videoIds.length) });
  }
}

export function describeActiveProcessing(state: {
  isGenerating: boolean;
  genPhase?: string;
  isFindingDuplicates: boolean;
  duplicateStage?: string | null;
  isVerifying?: boolean;
}): string | null {
  if (state.isGenerating && state.genPhase === 'metadata') return t('queue.readingVideoInfo');
  if (state.isGenerating) return t('queue.generatingThumbnails');
  if (isPartialClipsRunning(state.isFindingDuplicates, state.duplicateStage)) return t('queue.findingPartialClips');
  if (state.isFindingDuplicates) return t('queue.findingDuplicates');
  if (state.isVerifying) return t('queue.checkingFolders');
  return null;
}

/**
 * Drops videos that left the session during a duplicate run (for example when a background folder
 * check discovered a deleted file) so surviving groups are kept instead of discarding the whole run.
 */
export function pruneDuplicateResultToActiveVideos(
  result: DuplicateResult,
  activeIds: ReadonlySet<string>,
  videosById: Map<string, Video> = new Map(),
): DuplicateResult {
  if (!result.groups) {
    return result.videos
      ? { ...result, videos: result.videos.filter((video) => activeIds.has(video.id)) }
      : result;
  }

  const removedVideoIds = new Set<string>();
  for (const group of result.groups) {
    for (const id of group.videoIds) {
      if (!activeIds.has(id)) removedVideoIds.add(id);
    }
    for (const pair of group.pairs ?? []) {
      if (!activeIds.has(pair.aId)) removedVideoIds.add(pair.aId);
      if (!activeIds.has(pair.bId)) removedVideoIds.add(pair.bId);
    }
  }

  const rebuilt = removedVideoIds.size > 0
    ? rebuildDuplicateGroups(result.groups, { removedVideoIds }, videosById)
    : result.groups;
  const groups = rebuilt.map((group) => (
    group.suggestedKeeperId && group.videoIds.includes(group.suggestedKeeperId)
      ? group
      : { ...group, suggestedKeeperId: group.videoIds[0] ?? null }
  ));

  const survivingIds = new Set(groups.flatMap((group) => group.videoIds));
  const videos = result.videos?.filter((video) => survivingIds.has(video.id));
  const exactGroupCount = groups.filter((group) => group.matchType === 'exact').length;
  const stats = result.stats
    ? {
      groupCount: groups.length,
      duplicateVideoCount: survivingIds.size,
      exactGroupCount,
      similarityGroupCount: groups.length - exactGroupCount,
      ...(result.stats.skippedVideoCount ? { skippedVideoCount: result.stats.skippedVideoCount } : {}),
      ...(result.stats.verification ? { verification: result.stats.verification } : {}),
    }
    : undefined;

  return {
    ...result,
    groups,
    ...(videos ? { videos } : {}),
    ...(stats ? { stats } : {}),
  };
}
