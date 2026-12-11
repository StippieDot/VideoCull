import type { DuplicateComparisonMode, DuplicateResult } from './types';
import { plural } from './utils';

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
    return { id, kind: 'regenerate-thumbnails', videoIds: [...input.videoIds] };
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
      return action.checkAllNearMisses ? 'Check remaining near misses' : 'Find Duplicates';
    case 'switch-duplicate-method':
      return `Find Duplicates with ${action.comparisonMode === 'phash' ? 'pHash' : 'Visual Similarity'}`;
    case 'find-partial-clips':
      return 'Find Partial Clips';
    case 'regenerate-thumbnails':
      return `Regenerate thumbnails (${plural(action.videoIds.length, 'video')})`;
  }
}

export function describeActiveProcessing(state: {
  isGenerating: boolean;
  genPhase?: string;
  isFindingDuplicates: boolean;
  duplicateStage?: string | null;
  isVerifying?: boolean;
}): string | null {
  if (state.isGenerating && state.genPhase === 'metadata') return 'Reading video info';
  if (state.isGenerating) return 'Generating thumbnails';
  if (isPartialClipsRunning(state.isFindingDuplicates, state.duplicateStage)) return 'Finding partial clips';
  if (state.isFindingDuplicates) return 'Finding duplicates';
  if (state.isVerifying) return 'Checking folders for changes';
  return null;
}

/**
 * Drops videos that left the session during a duplicate run (for example when a background folder
 * check discovered a deleted file) so surviving groups are kept instead of discarding the whole run.
 */
export function pruneDuplicateResultToActiveVideos(
  result: DuplicateResult,
  activeIds: ReadonlySet<string>,
): DuplicateResult {
  if (!result.groups) {
    return result.videos
      ? { ...result, videos: result.videos.filter((video) => activeIds.has(video.id)) }
      : result;
  }

  const groups = result.groups.flatMap((group) => {
    const videoIds = group.videoIds.filter((id) => activeIds.has(id));
    if (videoIds.length < 2) return [];
    return [{
      ...group,
      videoIds,
      ...(group.exactVideoIds ? { exactVideoIds: group.exactVideoIds.filter((id) => activeIds.has(id)) } : {}),
      ...(group.pairs ? { pairs: group.pairs.filter((pair) => activeIds.has(pair.aId) && activeIds.has(pair.bId)) } : {}),
      ...(group.manualSuggestedKeeperId !== undefined
        ? {
          manualSuggestedKeeperId:
            group.manualSuggestedKeeperId && activeIds.has(group.manualSuggestedKeeperId)
              ? group.manualSuggestedKeeperId
              : null,
        }
        : {}),
      suggestedKeeperId:
        group.suggestedKeeperId && activeIds.has(group.suggestedKeeperId)
          ? group.suggestedKeeperId
          : (videoIds[0] ?? null),
    }];
  });

  const survivingIds = new Set(groups.flatMap((group) => group.videoIds));
  const videos = result.videos?.filter((video) => survivingIds.has(video.id));
  const exactGroupCount = groups.filter((group) => group.matchType === 'exact').length;
  const stats = result.stats
    ? {
      groupCount: groups.length,
      duplicateVideoCount: survivingIds.size,
      exactGroupCount,
      similarityGroupCount: groups.length - exactGroupCount,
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
