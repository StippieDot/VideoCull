import useStore, { DUPLICATE_METHOD_NAMES, otherDuplicateMethod } from './store';
import {
  createQueuedAction,
  describeActiveProcessing,
  describeQueuedAction,
  isPartialClipsRunning,
  pruneDuplicateResultToActiveVideos,
  queuedActionKey,
  SMALL_REGENERATE_PARALLEL_LIMIT,
  type QueuedActionInput,
} from './actionQueue';
import { mergeClipsByDuplicateGroup } from './components/PartialClipsView';
import { describeUncheckedNearMisses } from './duplicateResultsPersistence';
import { recordDevPerf } from './perf-dev';
import type {
  DuplicateComparisonMode,
  DuplicateResult,
  DuplicateScope,
  MediaProbeVideoInput,
  ScanDirectoryResult,
  ScanSummary,
  ThumbReadyEvent,
  Video,
} from './types';
import {
  describeThumbnailWork,
  detectVideoCompatibility,
  formatRecentPath,
  isFolderInside,
  normalizeFolder,
} from './utils';
import { mergeVerifiedScan } from './verifiedScan';
import { t } from './i18n';

const CURRENT_METADATA_VERSION = 2;
const METADATA_FAILURE_RETRY_MS = 24 * 60 * 60 * 1000;

export function hasRecentMetadataFailure(video: Video): boolean {
  return video.metadataFailedAt != null && video.metadataFailedAt >= Date.now() - METADATA_FAILURE_RETRY_MS;
}

export function groupVideosByLoadedRoot(videos: Video[], roots: string[], fallbackRoot: string | null): Map<string, Video[]> {
  const groups = new Map<string, Video[]>();
  for (const video of videos) {
    const root = roots.find((candidate) => isFolderInside(video.path, candidate)) ?? fallbackRoot;
    if (!root) continue;
    const group = groups.get(root) ?? [];
    group.push(video);
    groups.set(root, group);
  }
  return groups;
}

// Mirrors expectedThumbnailCount in electron/processor.js; both read the same setting.
export function expectedThumbnailCountForDuration(
  durationSecs: number | null | undefined,
  thumbsPerVideo: number,
  skipIntroDelaySecs: number,
  singleThumbnailBelowSecs: number,
): number {
  if (durationSecs !== null && durationSecs !== undefined && durationSecs > 0) {
    const end = durationSecs * 0.97;
    if (
      durationSecs < singleThumbnailBelowSecs ||
      durationSecs < skipIntroDelaySecs ||
      end <= skipIntroDelaySecs
    ) return 1;
  }
  return thumbsPerVideo;
}

// A single stored frame is never rebuilt on its own, so changing the cut-off leaves existing thumbnails alone.
export const thumbnailSetIncomplete = (storedCount: number, expectedCount: number): boolean => (
  storedCount < expectedCount && storedCount !== 1
);

export function needsMetadataRefresh(video: Video): boolean {
  return video.metadataVersion !== CURRENT_METADATA_VERSION;
}

export function toMediaProbeInput(video: Video): MediaProbeVideoInput {
  return {
    id: video.id,
    filename: video.filename,
    path: video.path,
    sizeBytes: video.sizeBytes,
    date: video.date,
  };
}

export function normalizeScanResult(
  result: ScanDirectoryResult,
): { videos: Video[]; summary?: ScanSummary; offlineFolders?: string[]; incompleteFolders?: string[] } {
  return Array.isArray(result) ? { videos: result } : result;
}

/** Applies a finished run to the videos whose file is still the one the run started with, and returns what was applied. */
function applyCurrentDuplicateResult(result: DuplicateResult, scopeVideos: Video[], scope: DuplicateScope): DuplicateResult | null {
  const { videos, videosById, applyDuplicateResult } = useStore.getState();
  if (videos.length === 0) return null;
  const currentVideos = scopeVideos.filter((video) => isUnchanged(video, videosById));
  const pruned = pruneDuplicateResultToActiveVideos(result, new Set(currentVideos.map((video) => video.id)), new Map(Object.entries(videosById)));
  applyDuplicateResult(pruned, { videos: currentVideos, scope });
  return pruned;
}

/** A file rewritten at the same size keeps its ID, so a folder check during a run shows only in the date. */
function isUnchanged(video: Video, videosById: Record<string, Video>): boolean {
  return videosById[video.id]?.date === video.date;
}

/** Resolves once no thumbnail, metadata, duplicate or partial clip work is running. */
function waitUntilIdle(): Promise<void> {
  const isIdle = () => !useStore.getState().isGenerating && !useStore.getState().isFindingDuplicates;
  if (isIdle()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useStore.subscribe(() => {
      if (!isIdle()) return;
      unsubscribe();
      resolve();
    });
  });
}

export interface SessionControllerCallbacks {
  onRequestQueueConfirm: (payload: { action: QueuedActionInput; activeLabel: string; runNow?: () => void }) => void;
  onClearQueueConfirm: () => void;
}

export function createSessionController(callbacks: SessionControllerCallbacks) {
  let scanIdCounter = 0;
  let rescanIdCounter = 0;
  let duplicateRunIdCounter = 0;
  let genProgressBase = 0;
  let genProgressTotal = 0;
  let genProgressPhase: 'thumbnails' | 'metadata' | 'media' = 'thumbnails';
  let drainingQueue = false;

  const getGenProgressMeta = () => ({
    base: genProgressBase,
    total: genProgressTotal,
    phase: genProgressPhase,
  });

  const applyMediaBatch = (batch: ThumbReadyEvent[]) => {
    const startedAt = import.meta.env.DEV ? performance.now() : 0;
    const preparedAt = import.meta.env.DEV ? performance.now() : 0;
    useStore.getState().updateVideoThumbnailsBatch(batch);
    const finishedAt = import.meta.env.DEV ? performance.now() : 0;
    recordDevPerf('applyMediaBatch.prepare', preparedAt - startedAt, { items: batch.length });
    recordDevPerf('applyMediaBatch.storeUpdate', finishedAt - preparedAt, { items: batch.length });
    recordDevPerf('applyMediaBatch.total', finishedAt - startedAt, { items: batch.length });
  };

  const requestQueueAction = (action: QueuedActionInput, activeLabel: string, runNow?: () => void) => {
    const state = useStore.getState();
    const key = queuedActionKey(action);
    if (state.queuedActions.some((entry) => queuedActionKey(entry) === key)) {
      state.pushToast({
        title: t('session.alreadyQueuedTitle'),
        detail: t('session.alreadyQueuedDetail', { action: describeQueuedAction(action) }),
        kind: 'info',
        dedupeKey: `queue-already:${key}`,
      });
      return;
    }
    callbacks.onRequestQueueConfirm({ action, activeLabel, runNow });
  };

  const runFindDuplicates = async ({ restart = false, checkAllNearMisses = false }: { restart?: boolean; checkAllNearMisses?: boolean } = {}) => {
    const state = useStore.getState();
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI || state.videos.length < 2 || (state.isFindingDuplicates && !restart) || !duplicateSettings.enabled) return;
    const scopeVideos = duplicateSettings.defaultScope === 'filtered' ? state.filteredVideos : state.videos;
    if (scopeVideos.length < 2) {
      state.pushToast({
        title: t('session.notEnoughVideosTitle'),
        detail: t('session.duplicateDetectionNeedsTwoDetail'),
        kind: 'warning',
      });
      return;
    }
    const duplicateRunId = ++duplicateRunIdCounter;
    state.setIsFindingDuplicates(true);
    state.setDuplicateProgress({ stage: 'Preparing', current: 0, total: scopeVideos.length });
    try {
      const result = await window.electronAPI.findDuplicates(scopeVideos, { settings: duplicateSettings, checkAllNearMisses });
      if (duplicateRunId !== duplicateRunIdCounter) return;
      const latest = useStore.getState();
      if (result.status === 'ok') {
        const pruned = applyCurrentDuplicateResult(result, scopeVideos, duplicateSettings.defaultScope === 'filtered' ? 'filtered' : 'all');
        if (!pruned) return;
        latest.setLastDuplicateMethod(duplicateSettings.comparisonMode);
        const count = pruned.stats?.duplicateVideoCount ?? 0;
        const pending = pruned.stats?.verification?.pending ?? 0;
        const skipped = pruned.stats?.skippedVideoCount ?? 0;
        latest.pushToast({
          title: count > 0 ? t('session.duplicatesFoundTitle') : t('session.noDuplicatesFoundTitle'),
          detail: `${count > 0 ? t('session.duplicateGroupsDetectedDetail', { count: pruned.stats?.groupCount ?? 0 }) : t('session.noIdenticalVideosDetail')}${pending > 0 ? t('session.uncheckedNearMissesSuffix', { detail: describeUncheckedNearMisses(pending) }) : ''}${skipped > 0 ? t(skipped === 1 ? 'session.skippedVideosSuffixOne' : 'session.skippedVideosSuffixOther', { count: skipped }) : ''}`,
          kind: count > 0 ? 'success' : 'info',
          ...(pending > 0 ? { actionLabel: t('session.checkThemAction'), action: () => void findDuplicates({ restart: true, checkAllNearMisses: true }) } : {}),
        });
      } else if (result.status === 'cancelled') {
        latest.clearQueuedActions();
        latest.pushToast({ title: t('session.duplicateDetectionCancelledTitle'), kind: 'info' });
      } else {
        latest.pushToast({ title: t('session.duplicateDetectionFailedTitle'), detail: result.error ?? t('common.unexpectedError'), kind: 'error' });
      }
    } finally {
      if (duplicateRunId === duplicateRunIdCounter) {
        useStore.getState().setIsFindingDuplicates(false);
      }
    }
  };

  const findDuplicates = async ({ restart = false, checkAllNearMisses = false }: { restart?: boolean; checkAllNearMisses?: boolean } = {}) => {
    const state = useStore.getState();
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI || state.videos.length < 2 || !duplicateSettings.enabled) return;
    if (restart && !state.isGenerating) {
      await runFindDuplicates({ restart: true, checkAllNearMisses });
      return;
    }
    const activeLabel = describeActiveProcessing({
      isGenerating: state.isGenerating,
      genPhase: state.genProgress.phase,
      isFindingDuplicates: state.isFindingDuplicates,
      duplicateStage: state.duplicateProgress?.stage,
      isVerifying: state.isVerifying,
    });
    if (activeLabel) {
      if (!checkAllNearMisses && state.isFindingDuplicates && !isPartialClipsRunning(state.isFindingDuplicates, state.duplicateProgress?.stage)) {
        state.pushToast({
          title: t('session.duplicateDetectionAlreadyRunningTitle'),
          kind: 'info',
          dedupeKey: 'duplicates-already-running',
        });
        return;
      }
      const verifyingOnly = !state.isGenerating && !state.isFindingDuplicates && state.isVerifying;
      requestQueueAction(
        {
          kind: 'find-duplicates',
          ...(checkAllNearMisses ? { checkAllNearMisses: true } : {}),
          ...(verifyingOnly ? { waitForVerify: true } : {}),
        },
        activeLabel,
        verifyingOnly ? () => void runFindDuplicates({ restart, checkAllNearMisses }) : undefined,
      );
      return;
    }
    await runFindDuplicates({ restart, checkAllNearMisses });
  };

  const runFindPartialClips = async () => {
    const state = useStore.getState();
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI?.findPartialClips || state.videos.length < 2 || state.isFindingDuplicates || duplicateSettings.partialClips === 'off') return;
    const scope = duplicateSettings.defaultScope === 'filtered' ? 'filtered' : 'all';
    const scopeVideos = scope === 'filtered' ? state.filteredVideos : state.videos;
    if (scopeVideos.length < 2) {
      state.pushToast({ title: t('session.notEnoughVideosTitle'), detail: t('session.partialClipsNeedsTwoDetail'), kind: 'warning' });
      return;
    }
    const skipPairKeys = state.duplicateGroups.flatMap((group) => group.videoIds.flatMap((aId, i) => (
      group.videoIds.slice(i + 1).map((bId) => (aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`))
    )));
    const runId = ++duplicateRunIdCounter;
    state.setIsFindingDuplicates(true);
    state.setDuplicateProgress({ stage: 'Reading sound', current: 0, total: scopeVideos.length });
    try {
      const result = await window.electronAPI.findPartialClips(scopeVideos, {
        settings: duplicateSettings,
        skipPairKeys,
        skipPairsSettingsKey: state.duplicateRun?.settingsKey,
      });
      if (runId !== duplicateRunIdCounter) return;
      const latest = useStore.getState();
      if (result.status === 'ok') {
        if (latest.videos.length === 0) return;
        const currentVideos = scopeVideos.filter((video) => isUnchanged(video, latest.videosById));
        const activeIds = new Set(currentVideos.map((video) => video.id));
        const clips = (result.clips ?? []).filter((clip) => activeIds.has(clip.aId) && activeIds.has(clip.bId));
        latest.applyPartialClips(
          clips,
          { videos: currentVideos, scope, settingsKey: result.settingsKey },
          result.stats?.commonSoundVideos ?? 0,
        );
        const entries = mergeClipsByDuplicateGroup(clips, useStore.getState().duplicateGroups);
        const partial = entries.filter((entry) => entry.primary.relation === 'partial').length;
        const soundOnly = entries.length - partial;
        latest.pushToast({
          title: partial > 0 ? t('session.partialClipsFoundTitle') : t('session.noPartialClipsFoundTitle'),
          detail: t(
            partial === 1
              ? (soundOnly === 1 ? 'session.partialClipsFoundDetailOneOne' : 'session.partialClipsFoundDetailOneOther')
              : (soundOnly === 1 ? 'session.partialClipsFoundDetailOtherOne' : 'session.partialClipsFoundDetailOtherOther'),
            { partial, soundOnly },
          ),
          kind: partial > 0 ? 'success' : 'info',
        });
      } else if (result.status === 'cancelled') {
        latest.clearQueuedActions();
        latest.pushToast({ title: t('session.partialClipsCancelledTitle'), detail: t('session.partialClipsCancelledDetail'), kind: 'info' });
      } else {
        latest.pushToast({ title: t('session.partialClipsFailedTitle'), detail: result.error ?? t('common.unexpectedError'), kind: 'error' });
      }
    } finally {
      if (runId === duplicateRunIdCounter) {
        useStore.getState().setIsFindingDuplicates(false);
      }
    }
  };

  const findPartialClips = async () => {
    const state = useStore.getState();
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI?.findPartialClips || state.videos.length < 2 || duplicateSettings.partialClips === 'off') return;
    const activeLabel = describeActiveProcessing({
      isGenerating: state.isGenerating,
      genPhase: state.genProgress.phase,
      isFindingDuplicates: state.isFindingDuplicates,
      duplicateStage: state.duplicateProgress?.stage,
      isVerifying: state.isVerifying,
    });
    if (activeLabel) {
      if (isPartialClipsRunning(state.isFindingDuplicates, state.duplicateProgress?.stage)) return;
      const verifyingOnly = !state.isGenerating && !state.isFindingDuplicates && state.isVerifying;
      requestQueueAction(
        {
          kind: 'find-partial-clips',
          ...(verifyingOnly ? { waitForVerify: true } : {}),
        },
        activeLabel,
        verifyingOnly ? () => void runFindPartialClips() : undefined,
      );
      return;
    }
    await runFindPartialClips();
  };

  const runSwitchDuplicateMethod = (comparisonMode: DuplicateComparisonMode, previousMode?: DuplicateComparisonMode) => {
    const applyMethod = (nextMode: DuplicateComparisonMode) => {
      const current = useStore.getState();
      current.updateSettings({ duplicates: { ...current.settings.duplicates, comparisonMode: nextMode } });
      current.saveSettings().catch(() => useStore.getState().pushToast({
        title: t('session.duplicateMethodNotSavedTitle'),
        detail: t('session.duplicateMethodNotSavedDetail'),
        kind: 'warning',
      }));
      void runFindDuplicates({ restart: true });
    };
    applyMethod(comparisonMode);
    useStore.getState().pushToast({
      title: t('session.findingDuplicatesWithTitle', { method: DUPLICATE_METHOD_NAMES[comparisonMode] }),
      detail: t('session.duplicateMethodSavedDetail'),
      kind: 'info',
      ...(previousMode && previousMode !== comparisonMode ? {
        actionLabel: t('common.undo'),
        action: () => {
          const current = useStore.getState();
          const verifyingOnly = !current.isGenerating && !current.isFindingDuplicates && current.isVerifying;
          if (current.isGenerating || isPartialClipsRunning(current.isFindingDuplicates, current.duplicateProgress?.stage) || verifyingOnly) {
            const activeLabel = describeActiveProcessing({
              isGenerating: current.isGenerating,
              genPhase: current.genProgress.phase,
              isFindingDuplicates: current.isFindingDuplicates,
              duplicateStage: current.duplicateProgress?.stage,
              isVerifying: current.isVerifying,
            });
            if (activeLabel) {
              requestQueueAction(
                {
                  kind: 'switch-duplicate-method',
                  comparisonMode: previousMode,
                  ...(verifyingOnly ? { waitForVerify: true } : {}),
                },
                activeLabel,
                verifyingOnly ? () => applyMethod(previousMode) : undefined,
              );
              return;
            }
          }
          applyMethod(previousMode);
        },
      } : {}),
    });
  };

  const switchDuplicateMethod = () => {
    const state = useStore.getState();
    if (state.videos.length < 2 || !state.settings.duplicates.enabled) {
      state.pushToast({
        title: t('session.duplicateDetectionUnavailableTitle'),
        detail: t('session.duplicateDetectionUnavailableDetail'),
        kind: 'info',
        dedupeKey: 'duplicates-switch-unavailable',
      });
      return;
    }
    const previous = state.lastDuplicateMethod ?? state.settings.duplicates.comparisonMode;
    const next = otherDuplicateMethod(state);
    if (state.isGenerating || isPartialClipsRunning(state.isFindingDuplicates, state.duplicateProgress?.stage) || (!state.isFindingDuplicates && state.isVerifying)) {
      const activeLabel = describeActiveProcessing({
        isGenerating: state.isGenerating,
        genPhase: state.genProgress.phase,
        isFindingDuplicates: state.isFindingDuplicates,
        duplicateStage: state.duplicateProgress?.stage,
        isVerifying: state.isVerifying,
      });
      if (activeLabel) {
        const verifyingOnly = !state.isGenerating && !state.isFindingDuplicates && state.isVerifying;
        requestQueueAction(
          {
            kind: 'switch-duplicate-method',
            comparisonMode: next,
            ...(verifyingOnly ? { waitForVerify: true } : {}),
          },
          activeLabel,
          verifyingOnly ? () => runSwitchDuplicateMethod(next, previous) : undefined,
        );
        return;
      }
    }
    runSwitchDuplicateMethod(next, previous);
  };

  const scanDirectories = async (
    dirPaths: string[],
    options: { preserveExisting?: boolean; background?: 'manual' | 'after-delete' } = {},
  ) => {
    if (!window.electronAPI || dirPaths.length === 0) return;
    const preserveExisting = options.preserveExisting === true;
    const { background } = options;
    if (!background) {
      await window.electronAPI.cancelGeneration();
      duplicateRunIdCounter += 1;
      await window.electronAPI.cancelDuplicateDetection();
    }
    const initialState = useStore.getState();
    if (!preserveExisting && !background) {
      const clearedCount = initialState.queuedActions.length;
      initialState.clearQueuedActions();
      callbacks.onClearQueueConfirm();
      if (clearedCount > 0) {
        initialState.pushToast({
          title: t('session.queueClearedTitle'),
          detail: t(clearedCount === 1 ? 'session.queueClearedDetailOne' : 'session.queueClearedDetailOther', { count: clearedCount }),
          kind: 'info',
          dedupeKey: 'queue-cleared-scan',
        });
      }
      await window.electronAPI.resetLoadedDirectories();
    }

    // A background rescan shares the current id: running work goes on, and a full scan still ends both.
    const scanId = background ? scanIdCounter : ++scanIdCounter;
    const rescanId = ++rescanIdCounter;
    const storeNow = useStore.getState();
    const { includeSubfolders, settings } = storeNow;
    const thumbsPerVideo = settings.thumbsPerVideo;
    const skipIntroDelaySecs = settings.skipIntroDelaySecs;
    const singleThumbnailBelowSecs = settings.singleThumbnailBelowSecs ?? 10;

    if (background) {
      storeNow.setIsVerifying(true);
    } else {
      storeNow.setIsScanning(true);
      storeNow.setIsVerifying(false);
      storeNow.setIsGenerating(false);
      storeNow.setIsFindingDuplicates(false);
      storeNow.setScanProgress({ found: 0, currentFile: '', opening: true });
    }

    const folderLabel = dirPaths.length === 1 ? formatRecentPath(dirPaths[0]) : t('session.folderCount', { count: dirPaths.length });
    const expectedThumbCount = (v: Video) => expectedThumbnailCountForDuration(
      v.durationSecs,
      thumbsPerVideo,
      skipIntroDelaySecs,
      singleThumbnailBelowSecs,
    );
    const normalizeVideoThumbs = (video: Video) => ({
      ...video,
      thumbnails: video.thumbnails?.slice(0, thumbsPerVideo) ?? [],
      thumbSeekSecs: video.thumbSeekSecs?.slice(0, thumbsPerVideo),
      compatible: detectVideoCompatibility(video.containerFormat, video.videoCodec, video.path),
    });
    const uniqueByPath = (groups: Array<{ dirPath: string; videos: Video[] }>, seenVideoPaths: Set<string>) => groups.map((group) => ({
      ...group,
      videos: group.videos.filter((video) => {
        const normalizedPath = normalizeFolder(video.path);
        if (seenVideoPaths.has(normalizedPath)) return false;
        seenVideoPaths.add(normalizedPath);
        return true;
      }),
    }));

    async function processLoadedVideos(groups: Array<{ dirPath: string; videos: Video[] }>) {
      const groupVideos = groups.flatMap((group) => group.videos);
      const needsThumbnails = (v: Video) => (
        !hasRecentMetadataFailure(v) &&
        (!v.thumbnails || thumbnailSetIncomplete(v.thumbnails.length, expectedThumbCount(v)))
      );
      const metadataTasks = groupVideos.filter(needsMetadataRefresh);
      if (metadataTasks.length > 0) {
        if (scanId !== scanIdCounter) return;
        let completedTasks = 0;
        genProgressBase = 0;
        genProgressTotal = metadataTasks.length;
        genProgressPhase = 'metadata';
        useStore.getState().setIsGenerating(true);
        useStore.getState().setGenProgress({ current: 0, total: metadataTasks.length, phase: 'metadata' });
        for (const group of groups) {
          if (scanId !== scanIdCounter) return;
          const needMetadata = group.videos.filter(needsMetadataRefresh);
          if (needMetadata.length === 0) continue;
          genProgressBase = completedTasks;
          await window.electronAPI.processMetadata(needMetadata.map(toMediaProbeInput), group.dirPath);
          completedTasks += needMetadata.length;
          if (scanId === scanIdCounter) {
            useStore.getState().setGenProgress({ current: completedTasks, total: metadataTasks.length, phase: 'metadata' });
          }
        }
      }
      if (scanId !== scanIdCounter) return;
      const scannedVideoIds = new Set(groupVideos.map((video) => video.id));
      const videosAfterMetadata = useStore.getState().videos;
      const unreadableCount = videosAfterMetadata.filter((video) => scannedVideoIds.has(video.id) && hasRecentMetadataFailure(video)).length;
      if (unreadableCount > 0 && scanId === scanIdCounter) {
        useStore.getState().pushToast({
          title: t('session.someVideosUnreadableTitle'),
          detail: t(unreadableCount === 1 ? 'session.unreadableVideosDetailOne' : 'session.unreadableVideosDetailOther', { count: unreadableCount }),
          kind: 'warning',
          dedupeKey: `scan-unreadable:${dirPaths.join('|')}`,
          durationMs: 8000,
        });
      }
      const thumbnailTasks = videosAfterMetadata.filter((video) => (
        scannedVideoIds.has(video.id) && needsThumbnails(video)
      ));
      if (metadataTasks.length > 0 && thumbnailTasks.length === 0 && scanId === scanIdCounter) {
        useStore.getState().setIsGenerating(false);
      }
      if (thumbnailTasks.length > 0) {
        if (scanId !== scanIdCounter) return;
        const thumbnailTaskIds = new Set(thumbnailTasks.map((v) => v.id));
        const rebuiltCount = thumbnailTasks.filter((v) => (v.thumbnails?.length ?? 0) > 0).length;
        const createdCount = thumbnailTasks.length - rebuiltCount;
        let completedTasks = 0;
        genProgressBase = 0;
        genProgressTotal = thumbnailTasks.length;
        genProgressPhase = 'thumbnails';
        useStore.getState().setIsGenerating(true);
        useStore.getState().setGenProgress({ current: 0, total: thumbnailTasks.length, phase: 'thumbnails' });
        const groupsAfterMetadata = groupVideosByLoadedRoot(thumbnailTasks, dirPaths, dirPaths[0] ?? null);
        for (const [root, videosForRoot] of groupsAfterMetadata) {
          if (scanId !== scanIdCounter) return;
          genProgressBase = completedTasks;
          await window.electronAPI.generateThumbnails(videosForRoot, root);
          completedTasks += videosForRoot.length;
          if (scanId === scanIdCounter) {
            useStore.getState().setGenProgress({ current: completedTasks, total: thumbnailTasks.length, phase: 'thumbnails' });
          }
        }
        if (scanId === scanIdCounter) {
          useStore.getState().setIsGenerating(false);
          const currentVideos = useStore.getState().videos;
          const stillIncomplete = currentVideos.filter((v) => (
            thumbnailTaskIds.has(v.id) &&
            (!v.thumbnails || thumbnailSetIncomplete(v.thumbnails.length, expectedThumbCount(v)))
          )).length;
          useStore.getState().pushToast(stillIncomplete > 0
            ? {
              title: t('session.someThumbnailsFailedTitle'),
              detail: t(stillIncomplete === 1 ? 'session.thumbnailsIncompleteDetailOne' : 'session.thumbnailsIncompleteDetailOther', { count: stillIncomplete, frames: thumbsPerVideo }),
              kind: 'warning',
              dedupeKey: `thumbs-incomplete:${dirPaths.join('|')}`,
            }
            : {
              title: createdCount > 0 && rebuiltCount === 0 ? t('session.thumbnailsCreatedTitle') : t('session.thumbnailsUpdatedTitle'),
              detail: describeThumbnailWork(createdCount, rebuiltCount, thumbsPerVideo),
              kind: 'success',
              dedupeKey: `thumbs-updated:${dirPaths.join('|')}`,
            });
        }
      }
    }

    try {
      let cachedCount = 0;
      const offlineFolders: string[] = [];
      const incompleteFolders: string[] = [];
      let cachedProcessing = Promise.resolve();
      const cachedGroups = [];
      // In the background the videos on screen take the place of the cached ones.
      for (const dirPath of background ? [] : dirPaths) {
        const cached: { videos: Video[]; reachable?: boolean } = await window.electronAPI
          .loadCachedFolder(dirPath, includeSubfolders)
          .catch(() => ({ videos: [] }));
        const offline = cached.reachable === false && cached.videos.length > 0;
        if (offline) offlineFolders.push(dirPath);
        cachedGroups.push({
          dirPath,
          videos: cached.videos.map((video) => ({ ...normalizeVideoThumbs(video), ...(offline ? { offline: true } : {}) })),
        });
      }
      if (scanId !== scanIdCounter) return;
      useStore.getState().setScanProgress({ found: 0, currentFile: '' });
      const existingVideos = preserveExisting ? useStore.getState().videos : [];
      const uniqueCachedGroups = uniqueByPath(
        cachedGroups,
        new Set(existingVideos.map((video) => normalizeFolder(video.path))),
      );
      const cachedVideos = uniqueCachedGroups.flatMap((group) => group.videos);
      cachedCount = cachedVideos.length;
      if (cachedCount > 0) {
        useStore.getState().setVideos(
          preserveExisting ? [...existingVideos, ...cachedVideos] : cachedVideos,
          preserveExisting ? { keepView: true } : undefined,
        );
        useStore.getState().setIsScanning(false);
        const hasReachableFolder = dirPaths.some((dirPath) => !offlineFolders.includes(dirPath));
        if (hasReachableFolder) {
          useStore.getState().setIsVerifying(true);
          useStore.getState().pushToast({
            title: dirPaths.length === 1 ? t('session.folderLoadedTitle') : t('session.foldersLoadedTitle'),
            detail: t(cachedCount === 1 ? 'session.cachedVideosCheckingDetailOne' : 'session.cachedVideosCheckingDetailOther', { count: cachedCount, folder: folderLabel }),
            kind: 'success',
            dedupeKey: `scan-loaded:${dirPaths.join('|')}`,
          });
        }
        const reachableGroups = uniqueCachedGroups.filter((group) => !offlineFolders.includes(group.dirPath));
        cachedProcessing = processLoadedVideos(reachableGroups).catch((err) => {
          console.warn('[app] Processing the cached videos failed:', err);
        });
      }

      if (background) cachedCount = storeNow.videos.length;
      const idsBeforeWalk = new Set(useStore.getState().videos.map((video) => video.id));

      const scannedGroups = [];
      const scanSummaries: ScanSummary[] = [];
      for (const dirPath of dirPaths) {
        if (offlineFolders.includes(dirPath)) continue;
        let scanResult;
        try {
          scanResult = normalizeScanResult(await window.electronAPI.scanDirectory(dirPath, includeSubfolders));
        } catch (err) {
          const unreachable = err instanceof Error && err.message.includes('Invalid directory path');
          if (cachedCount === 0 || scanId !== scanIdCounter || !unreachable) throw err;
          console.warn('[app] Folder could not be reached; showing its videos from the cache:', dirPath);
          offlineFolders.push(dirPath);
          continue;
        }
        scannedGroups.push({ dirPath, videos: scanResult.videos });
        if (scanResult.summary) scanSummaries.push(scanResult.summary);
        offlineFolders.push(...(scanResult.offlineFolders ?? []));
        incompleteFolders.push(...(scanResult.incompleteFolders ?? []));
      }
      if (scanId !== scanIdCounter) return;
      const preservedVideos = preserveExisting
        ? useStore.getState().videos.filter((video) => (
          !dirPaths.some((rootPath) => isFolderInside(video.path, rootPath))
        ))
        : [];
      const uniqueScannedGroups = uniqueByPath(scannedGroups, new Set(preservedVideos.map((video) => normalizeFolder(video.path))));
      const normalizedGroups = uniqueScannedGroups.map((group) => {
        const videos = group.videos.map(normalizeVideoThumbs);
        const compatibilityChanged = videos.filter((video, index) => video.compatible !== group.videos[index].compatible);
        return { ...group, videos, compatibilityChanged };
      });
      const normalizedVideos = normalizedGroups.flatMap((group) => group.videos);
      let groupsToProcess: Array<{ dirPath: string; videos: Video[] }> = normalizedGroups;
      let offlineCount = 0;
      let hasNewVideos = true;
      if (cachedCount > 0) {
        const current = useStore.getState().videos;
        const currentIds = new Set(current.map((video) => video.id));
        // The walk may have listed a video just before it was deleted here; it must not come back.
        const stillLoaded = normalizedVideos.filter((video) => !idsBeforeWalk.has(video.id) || currentIds.has(video.id));
        const verified = mergeVerifiedScan(
          background ? current.map((video) => ((video.thumbnails?.length ?? 0) > thumbsPerVideo ? normalizeVideoThumbs(video) : video)) : current,
          stillLoaded, dirPaths, offlineFolders, incompleteFolders,
        );
        useStore.getState().setVideos(verified.videos, {
          keepView: true,
          keepDuplicates: Boolean(background),
        });
        const freshIds = new Set(verified.fresh.map((video) => video.id));
        groupsToProcess = normalizedGroups.map((group) => ({ ...group, videos: group.videos.filter((video) => freshIds.has(video.id)) }));
        if (verified.fresh.length > 0 || verified.removedCount > 0) {
          useStore.getState().pushToast({
            title: t('session.foldersCheckedTitle'),
            detail: t('session.foldersCheckedDetail', { fresh: verified.fresh.length, removed: verified.removedCount }),
            kind: 'info',
            dedupeKey: `scan-verified:${dirPaths.join('|')}`,
          });
        } else if (background === 'manual') {
          useStore.getState().pushToast({ title: t('session.foldersCheckedTitle'), detail: t('session.foldersUnchangedDetail'), kind: 'info', dedupeKey: `scan-unchanged:${dirPaths.join('|')}` });
        }
        hasNewVideos = verified.fresh.length > 0;
        offlineCount = verified.offlineCount;
        if (offlineCount > 0) {
          useStore.getState().pushToast({
            title: offlineFolders.length === 1 ? t('session.folderOfflineTitleOne') : t('session.folderOfflineTitleOther'),
            detail: t(verified.offlineCount === 1 ? 'session.offlineVideosDetailOne' : 'session.offlineVideosDetailOther', { count: verified.offlineCount, folder: formatRecentPath(offlineFolders[0]) }),
            kind: 'warning',
            dedupeKey: `scan-offline:${dirPaths.join('|')}`,
            durationMs: 8000,
          });
        }
      } else {
        useStore.getState().setVideos([...preservedVideos, ...normalizedVideos]);
      }

      await Promise.all(normalizedGroups
        .filter((group) => group.compatibilityChanged.length > 0)
        .map((group) => window.electronAPI.saveCacheAtomic(group.dirPath, group.compatibilityChanged)
          .then((ok) => {
            if (!ok) console.warn('[app] Compatibility update save was rejected:', group.dirPath);
          })
          .catch((err) => {
            console.warn('[app] Failed to persist compatibility updates:', err);
          })));

      useStore.getState().setIsScanning(false);
      if (cachedCount === 0) {
        useStore.getState().pushToast({
          title: dirPaths.length === 1 ? t('session.folderLoadedTitle') : t('session.foldersLoadedTitle'),
          detail: t(normalizedVideos.length === 1 ? 'session.videosFoundDetailOne' : 'session.videosFoundDetailOther', { count: normalizedVideos.length, folder: folderLabel }),
          kind: 'success',
          dedupeKey: `scan-loaded:${dirPaths.join('|')}`,
        });
      }

      const skippedDirectoryCount = scanSummaries.reduce((sum, summary) => sum + (summary.skippedDirectoryCount ?? 0), 0);
      const skippedFileCount = scanSummaries.reduce((sum, summary) => sum + (summary.skippedFileCount ?? 0), 0);
      if (skippedFileCount > 0) {
        const sample = scanSummaries.flatMap((summary) => summary.skippedFileSamples ?? [])[0];
        useStore.getState().pushToast({
          title: t('session.someFilesUnreadableTitle'),
          detail: `${t(skippedFileCount === 1 ? 'session.skippedFilesDetailOne' : 'session.skippedFilesDetailOther', { count: skippedFileCount })}${sample ? t('session.exampleSuffix', { example: formatRecentPath(sample.path) }) : ''}`,
          kind: 'warning',
          dedupeKey: `scan-skipped-files:${dirPaths.join('|')}`,
          durationMs: 8000,
        });
      }
      if (skippedDirectoryCount > 0 && offlineCount === 0) {
        const sample = scanSummaries.flatMap((summary) => summary.skippedDirectorySamples ?? [])[0];
        useStore.getState().pushToast({
          title: t('session.someFoldersSkippedTitle'),
          detail: `${t(skippedDirectoryCount === 1 ? 'session.skippedFoldersDetailOne' : 'session.skippedFoldersDetailOther', { count: skippedDirectoryCount })}${sample ? t('session.exampleWithReasonSuffix', { example: formatRecentPath(sample.path), reason: sample.reason }) : ''}`,
          kind: 'warning',
          dedupeKey: `scan-skipped:${dirPaths.join('|')}`,
          durationMs: 8000,
        });
      }

      if (skippedDirectoryCount === 0 && skippedFileCount === 0 && offlineFolders.length === 0 && scanId === scanIdCounter) {
        void useStore.getState().restoreDuplicateResults().then((status) => {
          if (status !== 'outdated') return;
          useStore.getState().pushToast({
            title: t('session.savedDuplicateResultsClearedTitle'),
            detail: t('session.savedDuplicateResultsClearedDetail'),
            kind: 'info',
            dedupeKey: 'duplicate-results-outdated',
          });
        });
      }

      await cachedProcessing;
      if (scanId !== scanIdCounter) return;
      if (cachedCount > 0) useStore.getState().setIsVerifying(false);
      if (background) {
        // Starting now would cancel a running thumbnail or metadata job of the same kind.
        await waitUntilIdle();
        if (scanId !== scanIdCounter || rescanId !== rescanIdCounter) return;
        // That job may have finished these videos, so what they still need is read from the store. After a
        // delete only new videos are processed; a manual rescan also retries what is still missing.
        const { videosById } = useStore.getState();
        groupsToProcess = (background === 'manual' ? normalizedGroups : groupsToProcess).map((group) => ({
          ...group,
          videos: group.videos.flatMap((video) => videosById[video.id] ?? []),
        }));
      }
      await processLoadedVideos(groupsToProcess);

      if (scanId === scanIdCounter) {
        const latest = useStore.getState();
        const duplicateConfig = latest.settings.duplicates;
        const hasQueuedDuplicateRun = latest.queuedActions.some((action) => (
          action.kind === 'find-duplicates' || action.kind === 'switch-duplicate-method'
        ));
        if ((!background || hasNewVideos) && duplicateConfig.enabled && duplicateConfig.runAfterScan && window.electronAPI && offlineFolders.length === 0 && !latest.isFindingDuplicates && !hasQueuedDuplicateRun) {
          const scope = duplicateConfig.defaultScope === 'filtered' ? 'filtered' : 'all';
          const scopeVideos = scope === 'filtered' ? latest.filteredVideos : latest.videos;
          if (scopeVideos.length >= 2) {
            const duplicateRunId = ++duplicateRunIdCounter;
            useStore.getState().setIsFindingDuplicates(true);
            useStore.getState().setDuplicateProgress({ stage: 'Preparing', current: 0, total: scopeVideos.length });
            try {
              const result = await window.electronAPI.findDuplicates(scopeVideos, { settings: duplicateConfig });
              if (scanId === scanIdCounter && duplicateRunId === duplicateRunIdCounter) {
                const afterDup = useStore.getState();
                if (result.status === 'ok') {
                  applyCurrentDuplicateResult(result, scopeVideos, scope);
                  afterDup.setLastDuplicateMethod(duplicateConfig.comparisonMode);
                } else if (result.status !== 'cancelled') {
                  afterDup.pushToast({
                    title: t('session.duplicateDetectionFailedTitle'),
                    detail: result.error ?? t('common.unexpectedError'),
                    kind: 'error',
                  });
                }
              }
            } catch (dupErr) {
              if (scanId === scanIdCounter && duplicateRunId === duplicateRunIdCounter) {
                useStore.getState().pushToast({
                  title: t('session.duplicateDetectionFailedTitle'),
                  detail: dupErr instanceof Error ? dupErr.message : t('common.unexpectedError'),
                  kind: 'error',
                });
              }
            } finally {
              if (duplicateRunId === duplicateRunIdCounter) {
                useStore.getState().setIsFindingDuplicates(false);
              }
            }
          }
        }
      }
    } catch (err) {
      if (scanId !== scanIdCounter) return;
      console.error('Scan failed:', err);
      const latest = useStore.getState();
      latest.setIsVerifying(false);
      if (!background) {
        latest.setIsScanning(false);
        latest.setIsGenerating(false);
        latest.setIsFindingDuplicates(false);
      }
      latest.pushToast({
        title: t('session.scanFailedTitle'),
        detail: dirPaths.length === 1 ? formatRecentPath(dirPaths[0]) : t('session.folderCount', { count: dirPaths.length }),
        kind: 'error',
      });
    }
  };

  /** Checks the loaded folders for changes while the videos stay on screen and running work goes on. */
  const rescan = async (reason: 'manual' | 'after-delete') => {
    const { directories, videos, isScanning, isVerifying } = useStore.getState();
    if (directories.length === 0) return;
    // Nothing on screen to keep, or a first scan the user wants to restart.
    if (isScanning || videos.length === 0) return scanDirectories(directories);
    // A check is already running; the title bar shows it.
    if (isVerifying) return;
    await scanDirectories(directories, { background: reason });
  };

  const runRegenerateThumbnails = async (selectedVideos: Video[]) => {
    const state = useStore.getState();
    const activeDirectory = state.directory;
    if (!window.electronAPI || !activeDirectory || selectedVideos.length === 0) return;

    const { thumbsPerVideo, skipIntroDelaySecs } = state.settings;
    const singleThumbnailBelowSecs = state.settings.singleThumbnailBelowSecs ?? 10;
    const uniqueSelected = Array.from(new Map(selectedVideos.map((video) => [video.id, video])).values());
    const selectedIds = new Set(uniqueSelected.map((video) => video.id));
    const selectedGroups = groupVideosByLoadedRoot(
      state.videos.filter((video) => selectedIds.has(video.id)),
      state.directories,
      activeDirectory,
    );

    const expectedThumbCount = (video: Video) => expectedThumbnailCountForDuration(
      video.durationSecs,
      thumbsPerVideo,
      skipIntroDelaySecs,
      singleThumbnailBelowSecs,
    );

    const countIncompleteSelected = () => useStore.getState().videos.filter((video) => (
      selectedIds.has(video.id) &&
      (!video.thumbnails || thumbnailSetIncomplete(video.thumbnails.length, expectedThumbCount(video)))
    )).length;

    genProgressBase = 0;
    genProgressTotal = uniqueSelected.length;
    genProgressPhase = 'thumbnails';
    state.setIsGenerating(true);
    state.setGenProgress({ current: 0, total: uniqueSelected.length, phase: 'thumbnails' });

    try {
      let completedGroups = 0;
      const failedRoots: Array<{ root: string; count: number }> = [];
      for (const [root, videosForRoot] of selectedGroups) {
        if (useStore.getState().directory !== activeDirectory) return;
        genProgressBase = completedGroups;
        const ok = await window.electronAPI.generateThumbnails(videosForRoot, root, { force: true });
        if (!ok) {
          failedRoots.push({ root, count: videosForRoot.length });
        }
        completedGroups += videosForRoot.length;
        useStore.getState().setGenProgress({ current: completedGroups, total: uniqueSelected.length, phase: 'thumbnails' });
      }

      if (failedRoots.length > 0) {
        const failedCount = failedRoots.reduce((sum, entry) => sum + entry.count, 0);
        const rootSummary = failedRoots.length === 1
          ? formatRecentPath(failedRoots[0]!.root)
          : t('session.folderCount', { count: failedRoots.length });
        useStore.getState().pushToast({
          title: t('session.regenerationFailedTitle'),
          detail: t(failedCount === 1 ? 'session.regenerationFailedInDetailOne' : 'session.regenerationFailedInDetailOther', { count: failedCount, folder: rootSummary }),
          kind: 'error',
          dedupeKey: `thumbs-regenerate-failed:${Array.from(selectedIds).join('|')}`,
        });
        return;
      }

      const incomplete = countIncompleteSelected();
      useStore.getState().pushToast(incomplete > 0
        ? {
          title: t('session.someThumbnailsFailedTitle'),
          detail: t(incomplete === 1 ? 'session.thumbnailsIncompleteSelectedDetailOne' : 'session.thumbnailsIncompleteSelectedDetailOther', { count: incomplete }),
          kind: 'warning',
          dedupeKey: `thumbs-regenerate-incomplete:${Array.from(selectedIds).join('|')}`,
        }
        : {
          title: t('session.thumbnailsRegeneratedTitle'),
          detail: t(uniqueSelected.length === 1 ? 'session.thumbnailsRegeneratedDetailOne' : 'session.thumbnailsRegeneratedDetailOther', { count: uniqueSelected.length }),
          kind: 'success',
          dedupeKey: `thumbs-regenerated:${Array.from(selectedIds).join('|')}`,
        });
    } catch (err) {
      console.error('Thumbnail regeneration failed:', err);
      useStore.getState().pushToast({
        title: t('session.regenerationFailedTitle'),
        detail: t(uniqueSelected.length === 1 ? 'session.regenerationFailedDetailOne' : 'session.regenerationFailedDetailOther', { count: uniqueSelected.length }),
        kind: 'error',
      });
    } finally {
      useStore.getState().setIsGenerating(false);
      genProgressBase = 0;
      genProgressTotal = 0;
    }
  };

  const regenerateThumbnails = async (selectedVideos: Video[]) => {
    const state = useStore.getState();
    const uniqueSelected = Array.from(new Map(selectedVideos.map((video) => [video.id, video])).values());
    if (!window.electronAPI || !state.directory || uniqueSelected.length === 0) return;

    const activeLabel = describeActiveProcessing({
      isGenerating: state.isGenerating,
      genPhase: state.genProgress.phase,
      isFindingDuplicates: state.isFindingDuplicates,
      duplicateStage: state.duplicateProgress?.stage,
      isVerifying: state.isVerifying,
    });

    if (!state.isGenerating && (state.isFindingDuplicates || state.isVerifying)) {
      if (uniqueSelected.length <= SMALL_REGENERATE_PARALLEL_LIMIT) {
        await runRegenerateThumbnails(uniqueSelected);
        return;
      }
      const verifyingOnly = !state.isFindingDuplicates && state.isVerifying;
      requestQueueAction(
        {
          kind: 'regenerate-thumbnails',
          videoIds: uniqueSelected.map((video) => video.id),
          ...(verifyingOnly ? { waitForVerify: true } : {}),
        },
        activeLabel ?? t('session.duplicateDetectionLabel'),
        () => void runRegenerateThumbnails(uniqueSelected),
      );
      return;
    }

    if (state.isGenerating && activeLabel) {
      requestQueueAction(
        { kind: 'regenerate-thumbnails', videoIds: uniqueSelected.map((video) => video.id) },
        activeLabel,
      );
      return;
    }

    await runRegenerateThumbnails(uniqueSelected);
  };

  const closeSession = () => {
    scanIdCounter += 1;
    duplicateRunIdCounter += 1;
    const state = useStore.getState();
    state.clearQueuedActions();
    callbacks.onClearQueueConfirm();
    state.setDeleteStagingOpen(false);
    state.setIsScanning(false);
    state.setIsVerifying(false);
    state.setIsGenerating(false);
    state.setScanProgress({ found: 0, currentFile: '' });
    state.setGenProgress({ current: 0, total: 0 });
    void (async () => {
      try {
        await useStore.getState().setDirectory(null);
        await window.electronAPI?.cancelGeneration();
        await window.electronAPI?.cancelDuplicateDetection();
        await window.electronAPI?.resetLoadedDirectories();
      } catch (err) {
        console.warn('[app] Failed to finish session cleanup:', err);
      }
    })();
    state.pushToast({
      title: t('session.sessionClosedTitle'),
      detail: t('session.sessionClosedDetail'),
      kind: 'info',
    });
  };

  const exportReport = async () => {
    if (!window.electronAPI) return;
    const state = useStore.getState();
    if (!state.directory || state.videos.length === 0 || state.isScanning) return;

    const scope = await window.electronAPI.chooseReportScope();
    if (!scope) return;

    const payload = scope === 'filtered' ? state.filteredVideos : state.videos;
    if (payload.length === 0) {
      state.pushToast({
        title: t('session.nothingToExportTitle'),
        detail: scope === 'filtered' ? t('session.noFilteredVideosDetail') : t('session.noLoadedVideosDetail'),
        kind: 'warning',
        dedupeKey: `export-empty:${scope}`,
      });
      return;
    }

    const roots = state.directories.length > 0 ? state.directories : [state.directory];
    const result = await window.electronAPI.exportReport(payload, roots);
    if (result === 'saved') {
      state.pushToast({
        title: t('session.reportExportedTitle'),
        detail: t(payload.length === 1 ? 'session.reportExportedDetailOne' : 'session.reportExportedDetailOther', { count: payload.length }),
        kind: 'success',
        dedupeKey: `export-saved:${scope}:${payload.length}`,
      });
    } else if (result === 'error') {
      state.pushToast({
        title: t('session.exportFailedTitle'),
        detail: t('session.exportFailedDetail'),
        kind: 'error',
      });
    }
  };

  const drainQueuedActions = () => {
    const currentState = useStore.getState();
    if (currentState.isGenerating || currentState.isFindingDuplicates || currentState.isScanning || currentState.queuedActions.length === 0 || drainingQueue) {
      return;
    }
    drainingQueue = true;
    try {
      while (true) {
        const current = useStore.getState();
        if (current.isGenerating || current.isFindingDuplicates || current.isScanning) break;
        const head = current.queuedActions[0];
        if (!head) break;
        if (head.waitForVerify && current.isVerifying) break;
        const next = current.shiftQueuedAction();
        if (!next) break;
        if (next.kind === 'find-duplicates') {
          void runFindDuplicates({ checkAllNearMisses: next.checkAllNearMisses });
        } else if (next.kind === 'switch-duplicate-method') {
          const prev = current.lastDuplicateMethod ?? current.settings.duplicates.comparisonMode;
          runSwitchDuplicateMethod(next.comparisonMode, prev);
        } else if (next.kind === 'find-partial-clips') {
          void runFindPartialClips();
        } else if (next.kind === 'regenerate-thumbnails') {
          const resolved = next.videoIds
            .map((id) => current.videosById[id] ?? current.videos.find((v) => v.id === id))
            .filter((video): video is Video => Boolean(video));
          if (resolved.length > 0) {
            void runRegenerateThumbnails(resolved);
          }
        }
        const after = useStore.getState();
        if (after.isGenerating || after.isFindingDuplicates) break;
      }
    } finally {
      drainingQueue = false;
    }
  };

  return {
    getGenProgressMeta,
    applyMediaBatch,
    scanDirectories,
    rescan,
    findDuplicates,
    runFindDuplicates,
    findPartialClips,
    runFindPartialClips,
    switchDuplicateMethod,
    regenerateThumbnails,
    closeSession,
    exportReport,
    drainQueuedActions,
  };
}
