import { useEffect, useCallback, useLayoutEffect, useRef, useState } from 'react';
import useStore, { DUPLICATE_METHOD_NAMES, flushPendingReviewSaves, otherDuplicateMethod } from './store';
import { Profiler } from 'react';
import { formatKeybind, matchesKeybind } from './keybinds';
import { DEFAULT_KEYBINDS } from './keybind-defaults';
import Sidebar from './components/Sidebar';
import GridMode from './components/GridMode';
import ReviewMode from './components/ReviewMode';
import EmptyState from './components/EmptyState';
import WhatsNewDialog from './components/WhatsNewDialog';
import { latestRelease, releasesToShow, type WhatsNewRelease } from './whats-new';
import SettingsModal, { type SettingsTab } from './components/SettingsModal';
import DuplicateGroupsView from './components/DuplicateGroupsView';
import PartialClipsView, { mergeClipsByDuplicateGroup } from './components/PartialClipsView';
import ShortcutsHelp from './components/ShortcutsHelp';
import ShortVideosDialog from './components/ShortVideosDialog';
import DocumentationModal from './components/DocumentationModal';
import StoreTransition from './components/StoreTransition';
import FinishActionCountdown from './components/FinishActionCountdown';
import TitleBar from './components/TitleBar';
import CommandPalette from './components/CommandPalette';
import ToastStack from './components/ToastStack';
import { copyTextToClipboard } from './components/ContextMenu';
import useAppMenuState from './hooks/useAppMenuState';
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
import privacyScreenDashboardCover from './assets/privacy-screen-dashboard-cover.png';
import type { DeleteResult, DuplicateComparisonMode, FolderFilter, MediaProbeVideoInput, MenuAction, ScanDirectoryResult, ScanSummary, SortField, UpdateInfo, Video } from './types';
import { describeThumbnailWork, detectVideoCompatibility, formatDeleteConfirmation, formatRecentPath, isFolderInside, normalizeFolder, trashName } from './utils';
import { deleteMarkedVideos, summarizeDeleteResults } from './deletion';
import { completeDevInteractionOnNextPaint, recordDevPerf, recordReactCommit } from './perf-dev';
import { Volume2, VolumeX } from 'lucide-react';
import { applyDocumentTheme } from './theme';
import './App.css';
import { openVideoExternally, revealInExplorer } from './appCommands';
import { sameSessionFolders } from './sessions';
import { describeUncheckedNearMisses } from './duplicateResultsPersistence';
import { mergeVerifiedScan } from './verifiedScan';
import { finishOutboundFileDrag, isOutboundDraggedFile, isOutboundFileDragActive } from './fileDrag';

const CURRENT_METADATA_VERSION = 2;
const METADATA_FAILURE_RETRY_MS = 24 * 60 * 60 * 1000;

function hasRecentMetadataFailure(video: Video): boolean {
  return video.metadataFailedAt != null && video.metadataFailedAt >= Date.now() - METADATA_FAILURE_RETRY_MS;
}

function groupVideosByLoadedRoot(videos: Video[], roots: string[], fallbackRoot: string | null): Map<string, Video[]> {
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
function expectedThumbnailCountForDuration(durationSecs: number | null | undefined, thumbsPerVideo: number, skipIntroDelaySecs: number, singleThumbnailBelowSecs: number): number {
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
const thumbnailSetIncomplete = (storedCount: number, expectedCount: number): boolean => storedCount < expectedCount && storedCount !== 1;

function needsMetadataRefresh(video: Video): boolean {
  return video.metadataVersion !== CURRENT_METADATA_VERSION;
}

function toMediaProbeInput(video: Video): MediaProbeVideoInput {
  return {
    id: video.id,
    filename: video.filename,
    path: video.path,
    sizeBytes: video.sizeBytes,
    date: video.date,
  };
}

function normalizeScanResult(result: ScanDirectoryResult): { videos: Video[]; summary?: ScanSummary; offlineFolders?: string[]; incompleteFolders?: string[] } {
  return Array.isArray(result) ? { videos: result } : result;
}

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

const SORT_FIELDS = ['name', 'size', 'duration', 'date', 'rating', 'resolution', 'fps'] as const satisfies readonly SortField[];

function blurPointerActivatedButton(event: MouseEvent) {
  if (event.detail === 0) return;
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('button');
  if (!(button instanceof HTMLButtonElement) || button.disabled) return;
  queueMicrotask(() => {
    if (document.activeElement === button) button.blur();
  });
}

export default function App() {
  const directory = useStore((s) => s.directory);
  const directories = useStore((s) => s.directories);
  const videoCount = useStore((s) => s.videos.length);
  const reviewMode = useStore((s) => s.reviewMode);
  const isScanning = useStore((s) => s.isScanning);
  const isVerifying = useStore((s) => s.isVerifying);
  const globalMute = useStore((s) => s.settings.globalMute);
  const theme = useStore((s) => s.settings.theme);
  const globalMuteEnabled = useStore((s) => s.settings.features.globalMute);
  const globalMuteKeybind = useStore((s) => s.settings.keyGlobalMute);
  const duplicateGroupsMode = useStore((s) => s.duplicateGroupsMode);
  const partialClipsMode = useStore((s) => s.partialClipsMode);
  const isFindingDuplicates = useStore((s) => s.isFindingDuplicates);
  const isGenerating = useStore((s) => s.isGenerating);
  const genProgress = useStore((s) => s.genProgress);
  const setVideos = useStore((s) => s.setVideos);
  const setIsScanning = useStore((s) => s.setIsScanning);
  const setScanProgress = useStore((s) => s.setScanProgress);
  const setIsGenerating = useStore((s) => s.setIsGenerating);
  const setGenProgress = useStore((s) => s.setGenProgress);
  const updateVideoThumbnailsBatch = useStore((s) => s.updateVideoThumbnailsBatch);
  const applyDuplicateResult = useStore((s) => s.applyDuplicateResult);
  const setDuplicateProgress = useStore((s) => s.setDuplicateProgress);
  const setIsFindingDuplicates = useStore((s) => s.setIsFindingDuplicates);
  const setDuplicateGroupsMode = useStore((s) => s.setDuplicateGroupsMode);
  const setFolderFilter = useStore((s) => s.setFolderFilter);
  const includeSubfolders = useStore((s) => s.includeSubfolders);
  const thumbsPerVideo = useStore((s) => s.settings.thumbsPerVideo);
  const skipIntroDelaySecs = useStore((s) => s.settings.skipIntroDelaySecs);
  const singleThumbnailBelowSecs = useStore((s) => s.settings.singleThumbnailBelowSecs ?? 10);
  const pushToast = useStore((s) => s.pushToast);
  const scanIdRef = useRef(0);
  const duplicateRunIdRef = useRef(0);
  const genProgressBaseRef = useRef(0);
  const genProgressTotalRef = useRef(0);
  const genProgressPhaseRef = useRef<'thumbnails' | 'metadata' | 'media'>('thumbnails');
  const isPrivateRef = useRef(false);
  // The menu listener is set up once; handlers defined further down reach it through this ref.
  const menuHandlersRef = useRef({
    closeSession: () => {},
    findDuplicates: async () => {},
    addFolderToSession: (_folderPath: string) => {},
    openRecent: async (_folders: string[]) => {},
    regenerateThumbnails: async (_videos: Video[]) => {},
  });
  const showShortcutsHelpRef = useRef(false);
  const showDocumentationRef = useRef(false);
  const whatsNewOpenRef = useRef(false);
  const dragDepthRef = useRef(0);
  // The folder filter from before Review This Folder, restored when Review closes.
  const folderReviewRestoreRef = useRef<{ previous: FolderFilter | null; applied: FolderFilter } | null>(null);
  const settingsSaveQueueRef = useRef(Promise.resolve());
  const previousReviewModeRef = useRef(reviewMode);
  const autoScanStateRef = useRef({
    key: '',
    directories: [] as string[],
    includeSubfolders,
  });

  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [showShortVideos, setShowShortVideos] = useState(false);
  const [whatsNew, setWhatsNew] = useState<WhatsNewRelease[] | null>(null);
  /** The text the quick-open palette starts with, or null while it is closed. */
  const [paletteQuery, setPaletteQuery] = useState<string | null>(null);
  const closePalette = useCallback(() => setPaletteQuery(null), []);
  const [showDocumentation, setShowDocumentation] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropModalPath, setDropModalPath] = useState<string | null>(null);
  const [pendingQueueConfirm, setPendingQueueConfirm] = useState<{
    action: QueuedActionInput;
    activeLabel: string;
    runNow?: () => void;
  } | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settingsTabRequestId, setSettingsTabRequestId] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo>({ status: 'idle' });
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [permanentDeletePaths, setPermanentDeletePaths] = useState<string[]>([]);
  const permanentDeleteResolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const requestPermanentDelete = useCallback((filePaths: string[]) => new Promise<boolean>((resolve) => {
    permanentDeleteResolverRef.current?.(false);
    permanentDeleteResolverRef.current = resolve;
    setPermanentDeletePaths(filePaths);
  }), []);

  const settlePermanentDeleteReview = useCallback((confirmed: boolean) => {
    permanentDeleteResolverRef.current?.(confirmed);
    permanentDeleteResolverRef.current = null;
    setPermanentDeletePaths([]);
  }, []);

  useEffect(() => () => {
    permanentDeleteResolverRef.current?.(false);
    permanentDeleteResolverRef.current = null;
  }, []);

  const handleSidebarProfiler = useCallback((
    id: string,
    phase: 'mount' | 'update' | 'nested-update',
    actualDuration: number,
    baseDuration: number,
    startTime: number,
    commitTime: number
  ) => {
    recordReactCommit(id, phase, actualDuration, baseDuration, startTime, commitTime, isScanning ? 'scan' : 'idle');
  }, [isScanning]);

  const handleMainProfiler = useCallback((
    id: string,
    phase: 'mount' | 'update' | 'nested-update',
    actualDuration: number,
    baseDuration: number,
    startTime: number,
    commitTime: number
  ) => {
    const context = reviewMode
      ? 'review'
      : isScanning
        ? 'scan'
        : duplicateGroupsMode
          ? 'duplicates'
          : 'grid';
    recordReactCommit(id, phase, actualDuration, baseDuration, startTime, commitTime, context);
  }, [duplicateGroupsMode, isScanning, reviewMode]);

  useEffect(() => {
    isPrivateRef.current = isPrivate;
  }, [isPrivate]);

  useEffect(() => {
    applyDocumentTheme(theme);
  }, [theme]);

  useEffect(() => {
    showShortcutsHelpRef.current = showShortcutsHelp;
  }, [showShortcutsHelp]);

  useEffect(() => {
    showDocumentationRef.current = showDocumentation;
  }, [showDocumentation]);

  // Waits behind the privacy screen, a running scan and Settings (so a link into Settings leads back here);
  // while hidden it must not hold the keyboard either.
  const isSettingsOpen = useStore((s) => s.isSettingsModalOpen);
  const whatsNewVisible = Boolean(whatsNew?.length) && !isPrivate && !isScanning && !isSettingsOpen;

  useEffect(() => {
    whatsNewOpenRef.current = whatsNewVisible;
  }, [whatsNewVisible]);

  useEffect(() => {
    if (previousReviewModeRef.current && !reviewMode) {
      completeDevInteractionOnNextPaint('review.exit');
    }
    previousReviewModeRef.current = reviewMode;
  }, [reviewMode]);

  const handleDirectoryPicked = useCallback((pickedPath: string) => {
    const currentDirs = useStore.getState().directories;
    if (currentDirs.length === 0 || currentDirs.includes(pickedPath)) {
      useStore.getState().setDirectory(pickedPath);
      return;
    }
    setDropModalPath(pickedPath);
  }, []);

  const openSettings = useCallback((tab: SettingsTab = 'general') => {
    setSettingsTab(tab);
    setSettingsTabRequestId((prev) => prev + 1);
    useStore.getState().setIsSettingsModalOpen(true);
  }, []);

  const openDocumentationSettings = useCallback((tab: SettingsTab) => {
    setShowDocumentation(false);
    openSettings(tab);
  }, [openSettings]);

  const openDocumentationShortcuts = useCallback(() => {
    setShowDocumentation(false);
    setShowShortcutsHelp(true);
  }, []);

  const queueSettingsSave = useCallback((settingName: string) => {
    if (!window.electronAPI) return;
    settingsSaveQueueRef.current = settingsSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        await window.electronAPI?.saveConfig(useStore.getState().settings);
      })
      .catch((err) => {
        console.warn(`[app] Failed to save ${settingName} setting:`, err);
      });
  }, []);

  const toggleGlobalMute = useCallback(() => {
    const state = useStore.getState();
    if (!state.settings.features.globalMute) return;
    const nextGlobalMute = !state.settings.globalMute;
    state.updateSettings({ globalMute: nextGlobalMute });
    queueSettingsSave('global mute');
    pushToast({
      title: nextGlobalMute ? 'Muted' : 'Audio on',
      detail: nextGlobalMute ? 'In-app video playback is muted.' : 'In-app video playback can use audio.',
      kind: 'info',
      dedupeKey: 'global-mute-toggle',
    });
  }, [pushToast, queueSettingsSave]);

  const toggleTheme = useCallback(() => {
    const state = useStore.getState();
    const nextTheme = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.updateSettings({ theme: nextTheme });
    queueSettingsSave('theme');
    pushToast({
      title: nextTheme === 'light' ? 'Light mode' : 'Dark mode',
      detail: `VideoCull now uses the ${nextTheme} theme.`,
      kind: 'info',
      dedupeKey: 'theme-toggle',
    });
  }, [pushToast, queueSettingsSave]);

  const handleScheduleUpdateOnExit = useCallback(async () => {
    try {
      const scheduled = await window.electronAPI?.scheduleUpdateOnExit();
      if (!scheduled) throw new Error('No downloaded update is ready');
      setUpdateBannerDismissed(true);
      pushToast({
        title: 'Update scheduled',
        detail: `VideoCull v${updateInfo.version ?? 'the latest version'} will install when the app closes.`,
        kind: 'info',
        dedupeKey: 'update-scheduled',
      });
    } catch (err) {
      console.warn('[app] Failed to schedule update:', err);
      pushToast({
        title: 'Could not schedule update',
        detail: 'Try updating now or check for updates again.',
        kind: 'error',
        dedupeKey: 'update-schedule-failed',
      });
    }
  }, [pushToast, updateInfo.version]);

  const handleAskForUpdateLater = useCallback(async () => {
    try {
      const deferred = await window.electronAPI?.deferUpdate();
      if (!deferred) throw new Error('No downloaded update is ready');
      setUpdateBannerDismissed(true);
    } catch (err) {
      console.warn('[app] Failed to defer update:', err);
      pushToast({
        title: 'Could not defer update',
        detail: 'The update choice could not be saved for this session.',
        kind: 'error',
        dedupeKey: 'update-defer-failed',
      });
    }
  }, [pushToast]);

  const handleExportReport = useCallback(async () => {
    if (!window.electronAPI) return;
    const state = useStore.getState();
    if (!state.directory || state.videos.length === 0 || state.isScanning) return;

    const scope = await window.electronAPI.chooseReportScope();
    if (!scope) return;

    const payload = scope === 'filtered' ? state.filteredVideos : state.videos;
    if (payload.length === 0) {
      pushToast({
        title: 'Nothing to export',
        detail: scope === 'filtered' ? 'No videos match the current filters.' : 'No videos are loaded.',
        kind: 'warning',
        dedupeKey: `export-empty:${scope}`,
      });
      return;
    }

    const roots = state.directories.length > 0 ? state.directories : [state.directory];
    const result = await window.electronAPI.exportReport(payload, roots);
    if (result === 'saved') {
      pushToast({
        title: 'Report exported',
        detail: `${payload.length} ${payload.length === 1 ? 'video' : 'videos'} included.`,
        kind: 'success',
        dedupeKey: `export-saved:${scope}:${payload.length}`,
      });
    } else if (result === 'error') {
      pushToast({
        title: 'Export failed',
        detail: 'The report could not be written.',
        kind: 'error',
      });
    }
  }, [pushToast]);

  const requestQueueAction = useCallback((action: QueuedActionInput, activeLabel: string, runNow?: () => void) => {
    const key = queuedActionKey(action);
    const alreadyQueued = useStore.getState().queuedActions.some((entry) => queuedActionKey(entry) === key);
    if (alreadyQueued) {
      pushToast({
        title: 'Already queued',
        detail: `${describeQueuedAction(action)} is already waiting in the queue.`,
        kind: 'info',
        dedupeKey: `queue-already:${key}`,
      });
      return;
    }
    setPendingQueueConfirm({ action, activeLabel, runNow });
  }, [pushToast]);

  /** `restart` starts over while a run is going; the main process cancels the earlier run. */
  const runFindDuplicates = useCallback(async ({ restart = false, checkAllNearMisses = false }: { restart?: boolean; checkAllNearMisses?: boolean } = {}) => {
    const state = useStore.getState();
    // Read at call time: a method switch updates the settings just before calling this.
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI || state.videos.length < 2 || (state.isFindingDuplicates && !restart) || !duplicateSettings.enabled) return;
    const scopeVideos = duplicateSettings.defaultScope === 'filtered' ? state.filteredVideos : state.videos;
    if (scopeVideos.length < 2) {
      pushToast({
        title: 'Not enough videos',
        detail: 'Duplicate detection needs at least two videos in scope.',
        kind: 'warning',
      });
      return;
    }
    const duplicateRunId = ++duplicateRunIdRef.current;
    setIsFindingDuplicates(true);
    setDuplicateProgress({ stage: 'Preparing', current: 0, total: scopeVideos.length });
    try {
      const result = await window.electronAPI.findDuplicates(scopeVideos, { settings: duplicateSettings, checkAllNearMisses });
      if (duplicateRunId !== duplicateRunIdRef.current) return;
      if (result.status === 'ok') {
        const activeVideos = useStore.getState().videos;
        const activeIds = new Set(activeVideos.map((video) => video.id));
        if (activeIds.size === 0) return;
        const pruned = pruneDuplicateResultToActiveVideos(
          result,
          activeIds,
          new Map(activeVideos.map((video) => [video.id, video])),
        );
        applyDuplicateResult(pruned, {
          videos: scopeVideos.filter((video) => activeIds.has(video.id)),
          scope: duplicateSettings.defaultScope === 'filtered' ? 'filtered' : 'all',
        });
        useStore.getState().setLastDuplicateMethod(duplicateSettings.comparisonMode);
        const count = pruned.stats?.duplicateVideoCount ?? 0;
        const pending = pruned.stats?.verification?.pending ?? 0;
        pushToast({
          title: count > 0 ? 'Duplicates found' : 'No duplicates found',
          detail: `${count > 0 ? `${pruned.stats?.groupCount ?? 0} duplicate groups detected.` : 'No mostly identical videos matched.'}${pending > 0 ? ` ${describeUncheckedNearMisses(pending)}.` : ''}`,
          kind: count > 0 ? 'success' : 'info',
          ...(pending > 0 ? { actionLabel: 'Check them', action: () => void findDuplicatesRef.current({ restart: true, checkAllNearMisses: true }) } : {}),
        });
      } else if (result.status === 'cancelled') {
        useStore.getState().clearQueuedActions();
        pushToast({ title: 'Duplicate detection cancelled', kind: 'info' });
      } else {
        pushToast({ title: 'Duplicate detection failed', detail: result.error ?? 'Unexpected error.', kind: 'error' });
      }
    } finally {
      if (duplicateRunId === duplicateRunIdRef.current) {
        setIsFindingDuplicates(false);
      }
    }
  }, [applyDuplicateResult, pushToast, setDuplicateProgress, setIsFindingDuplicates]);

  const handleFindDuplicates = useCallback(async ({ restart = false, checkAllNearMisses = false }: { restart?: boolean; checkAllNearMisses?: boolean } = {}) => {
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
        pushToast({
          title: 'Duplicate detection is already running',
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
        verifyingOnly ? () => void runFindDuplicatesRef.current({ restart, checkAllNearMisses }) : undefined,
      );
      return;
    }
    await runFindDuplicates({ restart, checkAllNearMisses });
  }, [pushToast, requestQueueAction, runFindDuplicates]);

  /** Find partial clips: same scope, progress and cancel as a duplicate run; pairs already grouped are skipped. */
  const runFindPartialClips = useCallback(async () => {
    const state = useStore.getState();
    const duplicateSettings = state.settings.duplicates;
    if (!window.electronAPI?.findPartialClips || state.videos.length < 2 || state.isFindingDuplicates || duplicateSettings.partialClips === 'off') return;
    const scope = duplicateSettings.defaultScope === 'filtered' ? 'filtered' : 'all';
    const scopeVideos = scope === 'filtered' ? state.filteredVideos : state.videos;
    if (scopeVideos.length < 2) {
      pushToast({ title: 'Not enough videos', detail: 'Finding partial clips needs at least two videos in scope.', kind: 'warning' });
      return;
    }
    const skipPairKeys = state.duplicateGroups.flatMap((group) => group.videoIds.flatMap((aId, i) => (
      group.videoIds.slice(i + 1).map((bId) => (aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`))
    )));
    const runId = ++duplicateRunIdRef.current;
    setIsFindingDuplicates(true);
    setDuplicateProgress({ stage: 'Reading sound', current: 0, total: scopeVideos.length });
    try {
      const result = await window.electronAPI.findPartialClips(scopeVideos, { settings: duplicateSettings, skipPairKeys, skipPairsSettingsKey: state.duplicateRun?.settingsKey });
      if (runId !== duplicateRunIdRef.current) return;
      if (result.status === 'ok') {
        const activeIds = new Set(useStore.getState().videos.map((video) => video.id));
        if (activeIds.size === 0) return;
        const clips = (result.clips ?? []).filter((clip) => activeIds.has(clip.aId) && activeIds.has(clip.bId));
        useStore.getState().applyPartialClips(
          clips,
          { videos: scopeVideos.filter((video) => activeIds.has(video.id)), scope, settingsKey: result.settingsKey },
          result.stats?.commonSoundVideos ?? 0,
        );
        // Counted as the list shows them: copies of the same videos are one entry.
        const entries = mergeClipsByDuplicateGroup(clips, useStore.getState().duplicateGroups);
        const partial = entries.filter((entry) => entry.primary.relation === 'partial').length;
        const soundOnly = entries.length - partial;
        pushToast({
          title: partial > 0 ? 'Partial clips found' : 'No partial clips found',
          detail: `${partial} ${partial === 1 ? 'video contains' : 'videos contain'} part of another; ${soundOnly} other ${soundOnly === 1 ? 'pair shares' : 'pairs share'} sound.`,
          kind: partial > 0 ? 'success' : 'info',
        });
      } else if (result.status === 'cancelled') {
        useStore.getState().clearQueuedActions();
        pushToast({ title: 'Finding partial clips cancelled', detail: 'The sound read so far is kept for the next time.', kind: 'info' });
      } else {
        pushToast({ title: 'Finding partial clips failed', detail: result.error ?? 'Unexpected error.', kind: 'error' });
      }
    } finally {
      if (runId === duplicateRunIdRef.current) setIsFindingDuplicates(false);
    }
  }, [pushToast, setDuplicateProgress, setIsFindingDuplicates]);

  const handleFindPartialClips = useCallback(async () => {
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
        verifyingOnly ? () => void runFindPartialClipsRef.current() : undefined,
      );
      return;
    }
    await runFindPartialClips();
  }, [requestQueueAction, runFindPartialClips]);

  const findDuplicatesRef = useRef(handleFindDuplicates);
  findDuplicatesRef.current = handleFindDuplicates;
  const runFindDuplicatesRef = useRef(runFindDuplicates);
  runFindDuplicatesRef.current = runFindDuplicates;
  const runFindPartialClipsRef = useRef(runFindPartialClips);
  runFindPartialClipsRef.current = runFindPartialClips;

  /** Saves the other comparison method and finds duplicates again with it; the toast can switch back. */
  const runSwitchDuplicateMethod = useCallback((comparisonMode: DuplicateComparisonMode, previousMode?: DuplicateComparisonMode) => {
    const applyMethod = (nextMode: DuplicateComparisonMode) => {
      const current = useStore.getState();
      current.updateSettings({ duplicates: { ...current.settings.duplicates, comparisonMode: nextMode } });
      current.saveSettings().catch(() => pushToast({
        title: 'Duplicate method not saved',
        detail: 'It applies until VideoCull closes.',
        kind: 'warning',
      }));
      void runFindDuplicatesRef.current({ restart: true });
    };
    applyMethod(comparisonMode);
    pushToast({
      title: `Finding duplicates with ${DUPLICATE_METHOD_NAMES[comparisonMode]}`,
      detail: 'Saved as the method in Duplicate Settings.',
      kind: 'info',
      ...(previousMode && previousMode !== comparisonMode ? {
        actionLabel: 'Undo',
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
  }, [pushToast, requestQueueAction]);

  const runSwitchDuplicateMethodRef = useRef(runSwitchDuplicateMethod);
  runSwitchDuplicateMethodRef.current = runSwitchDuplicateMethod;

  const handleSwitchDuplicateMethod = useCallback(() => {
    const state = useStore.getState();
    // Switching saves a setting; do not claim a scan that the run itself would refuse to start.
    if (state.videos.length < 2 || !state.settings.duplicates.enabled) {
      pushToast({
        title: 'Duplicate detection unavailable',
        detail: 'It needs at least two videos, duplicate detection enabled and finished metadata.',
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
          verifyingOnly ? () => runSwitchDuplicateMethodRef.current(next, previous) : undefined,
        );
        return;
      }
    }
    runSwitchDuplicateMethod(next, previous);
  }, [pushToast, requestQueueAction, runSwitchDuplicateMethod]);

  // Scan directory when selected
  const handleScan = useCallback(async (
    dirPaths: string[],
    options: { preserveExisting?: boolean } = {}
  ) => {
    if (!window.electronAPI || dirPaths.length === 0) return;
    const preserveExisting = options.preserveExisting === true;
    await window.electronAPI.cancelGeneration();
    duplicateRunIdRef.current += 1;
    await window.electronAPI.cancelDuplicateDetection();
    if (!preserveExisting) {
      const clearedCount = useStore.getState().queuedActions.length;
      useStore.getState().clearQueuedActions();
      setPendingQueueConfirm(null);
      if (clearedCount > 0) {
        pushToast({
          title: 'Queue cleared',
          detail: `Cleared ${clearedCount} queued ${clearedCount === 1 ? 'action' : 'actions'} because a new scan started.`,
          kind: 'info',
          dedupeKey: 'queue-cleared-scan',
        });
      }
      await window.electronAPI.resetLoadedDirectories();
    }
    const scanId = ++scanIdRef.current;
    setIsScanning(true);
    useStore.getState().setIsVerifying(false);
    setIsGenerating(false);
    setIsFindingDuplicates(false);
    setScanProgress({ found: 0, currentFile: '', opening: true });
    const folderLabel = dirPaths.length === 1 ? formatRecentPath(dirPaths[0]) : `${dirPaths.length} folders`;
    const expectedThumbCount = (v: Video) => expectedThumbnailCountForDuration(v.durationSecs, thumbsPerVideo, skipIntroDelaySecs, singleThumbnailBelowSecs);
    const normalizeVideoThumbs = (video: Video) => ({
      ...video,
      // Capped at the frames-per-video setting, not at what a cut-off change would now expect.
      thumbnails: video.thumbnails?.slice(0, thumbsPerVideo) ?? [],
      thumbSeekSecs: video.thumbSeekSecs?.slice(0, thumbsPerVideo),
      compatible: detectVideoCompatibility(video.containerFormat, video.videoCodec, video.path),
    });
    // Folders loaded together can overlap; each video is listed once, under the first folder that has it.
    const uniqueByPath = (groups: Array<{ dirPath: string; videos: Video[] }>, seenVideoPaths: Set<string>) => groups.map((group) => ({
      ...group,
      videos: group.videos.filter((video) => {
        const normalizedPath = normalizeFolder(video.path);
        if (seenVideoPaths.has(normalizedPath)) return false;
        seenVideoPaths.add(normalizedPath);
        return true;
      }),
    }));
    // Metadata, then thumbnails, for videos of this session that need them.
    async function processLoadedVideos(groups: Array<{ dirPath: string; videos: Video[] }>) {
      const groupVideos = groups.flatMap((group) => group.videos);
    const needsThumbnails = (v: Video) => (
      !hasRecentMetadataFailure(v) &&
      (!v.thumbnails || thumbnailSetIncomplete(v.thumbnails.length, expectedThumbCount(v)))
    );
    const metadataTasks = groupVideos.filter(needsMetadataRefresh);
    if (metadataTasks.length > 0) {
      let completedTasks = 0;
      genProgressBaseRef.current = 0;
      genProgressTotalRef.current = metadataTasks.length;
      genProgressPhaseRef.current = 'metadata';
      setIsGenerating(true);
      setGenProgress({ current: 0, total: metadataTasks.length, phase: 'metadata' });
      for (const group of groups) {
        const needMetadata = group.videos.filter(needsMetadataRefresh);
        if (needMetadata.length === 0) continue;
        genProgressBaseRef.current = completedTasks;
        await window.electronAPI.processMetadata(needMetadata.map(toMediaProbeInput), group.dirPath);
        completedTasks += needMetadata.length;
        if (scanId === scanIdRef.current) {
          setGenProgress({ current: completedTasks, total: metadataTasks.length, phase: 'metadata' });
        }
      }
    }
    const scannedVideoIds = new Set(groupVideos.map((video) => video.id));
    const videosAfterMetadata = useStore.getState().videos;
    const unreadableCount = videosAfterMetadata.filter((video) => scannedVideoIds.has(video.id) && hasRecentMetadataFailure(video)).length;
    if (unreadableCount > 0 && scanId === scanIdRef.current) {
      pushToast({
        title: 'Some videos could not be read',
        detail: `No new previews for ${unreadableCount} ${unreadableCount === 1 ? 'video' : 'videos'}. To try again, use Regenerate Thumbnails and Metadata.`,
        kind: 'warning',
        dedupeKey: `scan-unreadable:${dirPaths.join('|')}`,
        durationMs: 8000,
      });
    }
    const thumbnailTasks = videosAfterMetadata.filter((video) => (
      scannedVideoIds.has(video.id) && needsThumbnails(video)
    ));
    if (metadataTasks.length > 0 && thumbnailTasks.length === 0 && scanId === scanIdRef.current) {
      setIsGenerating(false);
    }
    if (thumbnailTasks.length > 0) {
      const thumbnailTaskIds = new Set(thumbnailTasks.map((v) => v.id));
      // Videos that already had some frames are rebuilt; the rest are getting their first set.
      const rebuiltCount = thumbnailTasks.filter((v) => (v.thumbnails?.length ?? 0) > 0).length;
      const createdCount = thumbnailTasks.length - rebuiltCount;
      let completedTasks = 0;
      genProgressBaseRef.current = 0;
      genProgressTotalRef.current = thumbnailTasks.length;
      genProgressPhaseRef.current = 'thumbnails';
      setIsGenerating(true);
      setGenProgress({ current: 0, total: thumbnailTasks.length, phase: 'thumbnails' });
      const groupsAfterMetadata = groupVideosByLoadedRoot(thumbnailTasks, dirPaths, dirPaths[0] ?? null);
      for (const [root, videosForRoot] of groupsAfterMetadata) {
        genProgressBaseRef.current = completedTasks;
        await window.electronAPI.generateThumbnails(videosForRoot, root);
        completedTasks += videosForRoot.length;
        if (scanId === scanIdRef.current) {
          setGenProgress({ current: completedTasks, total: thumbnailTasks.length, phase: 'thumbnails' });
        }
      }
      if (scanId === scanIdRef.current) {
        setIsGenerating(false);
        const currentVideos = useStore.getState().videos;
        const stillIncomplete = currentVideos.filter((v) => (
          thumbnailTaskIds.has(v.id) &&
          (!v.thumbnails || thumbnailSetIncomplete(v.thumbnails.length, expectedThumbCount(v)))
        )).length;
        pushToast(stillIncomplete > 0
          ? {
            title: 'Some thumbnails failed',
            detail: `${stillIncomplete} ${stillIncomplete === 1 ? 'video still has' : 'videos still have'} fewer than ${thumbsPerVideo} frames.`,
            kind: 'warning',
            dedupeKey: `thumbs-incomplete:${dirPaths.join('|')}`,
          }
          : {
            title: createdCount > 0 && rebuiltCount === 0 ? 'Thumbnails created' : 'Thumbnails updated',
            detail: describeThumbnailWork(createdCount, rebuiltCount, thumbsPerVideo),
            kind: 'success',
            dedupeKey: `thumbs-updated:${dirPaths.join('|')}`,
          });
      }
    }
    }
    try {
      // ADR-0008: show what the cache knows at once, then walk the folders in the background.
      let cachedCount = 0;
      // Loaded folders, or folders inside them, that could not be reached (roadmap L.4).
      const offlineFolders: string[] = [];
      // Folders the walk listed but with files it could not read; their unlisted videos are kept.
      const incompleteFolders: string[] = [];
      let cachedProcessing = Promise.resolve();
      const cachedGroups = [];
      // One at a time: each load starts a new scan generation in main, which supersedes a load in flight.
      for (const dirPath of dirPaths) {
        const cached: { videos: Video[]; reachable?: boolean } = await window.electronAPI.loadCachedFolder(dirPath, includeSubfolders).catch(() => ({ videos: [] }));
        const offline = cached.reachable === false && cached.videos.length > 0;
        if (offline) offlineFolders.push(dirPath);
        cachedGroups.push({ dirPath, videos: cached.videos.map((video) => ({ ...normalizeVideoThumbs(video), ...(offline ? { offline: true } : {}) })) });
      }
      if (scanId !== scanIdRef.current) return;
      setScanProgress({ found: 0, currentFile: '' });
      const existingVideos = preserveExisting ? useStore.getState().videos : [];
      const uniqueCachedGroups = uniqueByPath(
        cachedGroups,
        new Set(existingVideos.map((video) => normalizeFolder(video.path))),
      );
      const cachedVideos = uniqueCachedGroups.flatMap((group) => group.videos);
      cachedCount = cachedVideos.length;
      if (cachedCount > 0) {
        setVideos(preserveExisting ? [...existingVideos, ...cachedVideos] : cachedVideos, preserveExisting ? { keepView: true } : undefined);
        setIsScanning(false);
        const hasReachableFolder = dirPaths.some((dirPath) => !offlineFolders.includes(dirPath));
        if (hasReachableFolder) {
          useStore.getState().setIsVerifying(true);
          pushToast({
            title: dirPaths.length === 1 ? 'Folder loaded' : 'Folders loaded',
            detail: `${cachedCount} ${cachedCount === 1 ? 'video' : 'videos'} from the last visit. Checking ${folderLabel} for changes.`,
            kind: 'success',
            dedupeKey: `scan-loaded:${dirPaths.join('|')}`,
          });
        }
        // An unreachable folder's videos would only fail, and be remembered as unreadable.
        const reachableGroups = uniqueCachedGroups.filter((group) => !offlineFolders.includes(group.dirPath));
        cachedProcessing = processLoadedVideos(reachableGroups).catch((err) => {
          console.warn('[app] Processing the cached videos failed:', err);
        });
      }
      const scannedGroups = [];
      const scanSummaries: ScanSummary[] = [];
      for (const dirPath of dirPaths) {
        if (offlineFolders.includes(dirPath)) continue;
        let scanResult;
        try {
          scanResult = normalizeScanResult(await window.electronAPI.scanDirectory(dirPath, includeSubfolders));
        } catch (err) {
          // Opened from the cache, a folder that can't be reached keeps its videos as offline. Any other
          // failure is a failed scan, not an offline folder. Main sends this message for an unreachable folder.
          const unreachable = err instanceof Error && err.message.includes('Invalid directory path');
          if (cachedCount === 0 || scanId !== scanIdRef.current || !unreachable) throw err;
          console.warn('[app] Folder could not be reached; showing its videos from the cache:', dirPath);
          offlineFolders.push(dirPath);
          continue;
        }
        scannedGroups.push({ dirPath, videos: scanResult.videos });
        if (scanResult.summary) scanSummaries.push(scanResult.summary);
        offlineFolders.push(...(scanResult.offlineFolders ?? []));
        incompleteFolders.push(...(scanResult.incompleteFolders ?? []));
      }
      if (scanId !== scanIdRef.current) return;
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
      if (cachedCount > 0) {
        const verified = mergeVerifiedScan(useStore.getState().videos, normalizedVideos, dirPaths, offlineFolders, incompleteFolders);
        setVideos(verified.videos, { keepView: true });
        const freshIds = new Set(verified.fresh.map((video) => video.id));
        groupsToProcess = normalizedGroups.map((group) => ({ ...group, videos: group.videos.filter((video) => freshIds.has(video.id)) }));
        if (verified.fresh.length > 0 || verified.removedCount > 0) {
          pushToast({
            title: 'Folders checked',
            detail: `${verified.fresh.length} new or changed, ${verified.removedCount} no longer there.`,
            kind: 'info',
            dedupeKey: `scan-verified:${dirPaths.join('|')}`,
          });
        }
        offlineCount = verified.offlineCount;
        if (offlineCount > 0) {
          pushToast({
            title: offlineFolders.length === 1 ? 'A folder is offline' : 'Some folders are offline',
            detail: `${verified.offlineCount} ${verified.offlineCount === 1 ? 'video is' : 'videos are'} shown from the last visit, dimmed. Example: ${formatRecentPath(offlineFolders[0])}`,
            kind: 'warning',
            dedupeKey: `scan-offline:${dirPaths.join('|')}`,
            durationMs: 8000,
          });
        }
      } else {
        setVideos([...preservedVideos, ...normalizedVideos]);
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
      setIsScanning(false);
      if (cachedCount === 0) {
        pushToast({
          title: dirPaths.length === 1 ? 'Folder loaded' : 'Folders loaded',
          detail: `${normalizedVideos.length} ${normalizedVideos.length === 1 ? 'video' : 'videos'} found in ${folderLabel}.`,
          kind: 'success',
          dedupeKey: `scan-loaded:${dirPaths.join('|')}`,
        });
      }
      const skippedDirectoryCount = scanSummaries.reduce((sum, summary) => sum + (summary.skippedDirectoryCount ?? 0), 0);
      const skippedFileCount = scanSummaries.reduce((sum, summary) => sum + (summary.skippedFileCount ?? 0), 0);
      if (skippedFileCount > 0) {
        const sample = scanSummaries.flatMap((summary) => summary.skippedFileSamples ?? [])[0];
        pushToast({
          title: 'Some files could not be read',
          detail: `${skippedFileCount} ${skippedFileCount === 1 ? 'file' : 'files'} skipped; their saved decisions were kept.${sample ? ` Example: ${formatRecentPath(sample.path)}` : ''}`,
          kind: 'warning',
          dedupeKey: `scan-skipped-files:${dirPaths.join('|')}`,
          durationMs: 8000,
        });
      }
      if (skippedDirectoryCount > 0 && offlineCount === 0) {
        const sample = scanSummaries.flatMap((summary) => summary.skippedDirectorySamples ?? [])[0];
        pushToast({
          title: 'Some folders were skipped',
          detail: `${skippedDirectoryCount} ${skippedDirectoryCount === 1 ? 'folder' : 'folders'} could not be scanned.${sample ? ` Example: ${formatRecentPath(sample.path)} (${sample.reason})` : ''}`,
          kind: 'warning',
          dedupeKey: `scan-skipped:${dirPaths.join('|')}`,
          durationMs: 8000,
        });
      }
      // Stored duplicate groups come back once the session's videos are known. Not when part of it could
      // not be read: its videos would look deleted and their groups would be pruned for good.
      if (skippedDirectoryCount === 0 && skippedFileCount === 0 && offlineFolders.length === 0 && scanId === scanIdRef.current) {
        void useStore.getState().restoreDuplicateResults().then((status) => {
          if (status !== 'outdated') return;
          pushToast({
            title: 'Saved duplicate results cleared',
            detail: 'Duplicate settings changed since they were found. Run duplicate detection again.',
            kind: 'info',
            dedupeKey: 'duplicate-results-outdated',
          });
        });
      }
      await cachedProcessing;
      if (scanId !== scanIdRef.current) return;
      if (cachedCount > 0) useStore.getState().setIsVerifying(false);
      await processLoadedVideos(groupsToProcess);
      if (scanId === scanIdRef.current) {
        const duplicateConfig = useStore.getState().settings.duplicates;
        const hasQueuedDuplicateRun = useStore.getState().queuedActions.some((action) => (
          action.kind === 'find-duplicates' || action.kind === 'switch-duplicate-method'
        ));
        if (duplicateConfig.enabled && duplicateConfig.runAfterScan && window.electronAPI && offlineFolders.length === 0 && !useStore.getState().isFindingDuplicates && !hasQueuedDuplicateRun) {
          const currentVideos = useStore.getState().videos;
          if (currentVideos.length >= 2) {
            const duplicateRunId = ++duplicateRunIdRef.current;
            setIsFindingDuplicates(true);
            setDuplicateProgress({ stage: 'Preparing', current: 0, total: currentVideos.length });
            const result = await window.electronAPI.findDuplicates(currentVideos, { settings: duplicateConfig });
            if (scanId === scanIdRef.current && duplicateRunId === duplicateRunIdRef.current && result.status === 'ok') {
              applyDuplicateResult(result, { videos: currentVideos, scope: 'all' });
              useStore.getState().setLastDuplicateMethod(duplicateConfig.comparisonMode);
            }
            if (duplicateRunId === duplicateRunIdRef.current) {
              setIsFindingDuplicates(false);
            }
          }
        }
      }
    } catch (err) {
      if (scanId !== scanIdRef.current) return;
      console.error('Scan failed:', err);
      setIsScanning(false);
      useStore.getState().setIsVerifying(false);
      setIsGenerating(false);
      setIsFindingDuplicates(false);
      pushToast({
        title: 'Scan failed',
        detail: dirPaths.length === 1 ? formatRecentPath(dirPaths[0]) : `${dirPaths.length} folders`,
        kind: 'error',
      });
    }
  }, [applyDuplicateResult, includeSubfolders, thumbsPerVideo, skipIntroDelaySecs, singleThumbnailBelowSecs, setVideos, setIsScanning, setScanProgress, setIsGenerating, setGenProgress, setDuplicateProgress, setIsFindingDuplicates, pushToast]);

  const runRegenerateThumbnails = useCallback(async (selectedVideos: Video[]) => {
    const state = useStore.getState();
    const activeDirectory = state.directory;
    if (!window.electronAPI || !activeDirectory || selectedVideos.length === 0) return;

    const uniqueSelected = Array.from(new Map(selectedVideos.map((video) => [video.id, video])).values());
    const selectedIds = new Set(uniqueSelected.map((video) => video.id));
    // The old frames stay on screen until the rebuilt ones arrive; main swaps them in only once saved.
    const selectedGroups = groupVideosByLoadedRoot(
      state.videos.filter((video) => selectedIds.has(video.id)),
      state.directories,
      activeDirectory,
    );

    const expectedThumbCount = (video: Video) => expectedThumbnailCountForDuration(video.durationSecs, thumbsPerVideo, skipIntroDelaySecs, singleThumbnailBelowSecs);

    const countIncompleteSelected = () => useStore.getState().videos.filter((video) => (
      selectedIds.has(video.id) &&
      (!video.thumbnails || thumbnailSetIncomplete(video.thumbnails.length, expectedThumbCount(video)))
    )).length;

    genProgressBaseRef.current = 0;
    genProgressTotalRef.current = uniqueSelected.length;
    genProgressPhaseRef.current = 'thumbnails';
    setIsGenerating(true);
    setGenProgress({ current: 0, total: uniqueSelected.length, phase: 'thumbnails' });

    try {
      let completedGroups = 0;
      for (const [root, videosForRoot] of selectedGroups) {
        genProgressBaseRef.current = completedGroups;
        const ok = await window.electronAPI.generateThumbnails(videosForRoot, root, { force: true });
        if (!ok) {
          pushToast({
            title: 'Regeneration failed',
            detail: `${videosForRoot.length} selected ${videosForRoot.length === 1 ? 'video was' : 'videos were'} not processed in ${formatRecentPath(root)}.`,
            kind: 'error',
            dedupeKey: `thumbs-regenerate-failed:${Array.from(selectedIds).join('|')}`,
          });
          return;
        }
        completedGroups += videosForRoot.length;
        setGenProgress({ current: completedGroups, total: uniqueSelected.length, phase: 'thumbnails' });
      }

      // Results are pushed to the store before the generate call returns.
      const incomplete = countIncompleteSelected();

      pushToast(incomplete > 0
        ? {
          title: 'Some thumbnails failed',
          detail: `${incomplete} selected ${incomplete === 1 ? 'video still has' : 'videos still have'} fewer frames than expected.`,
          kind: 'warning',
          dedupeKey: `thumbs-regenerate-incomplete:${Array.from(selectedIds).join('|')}`,
        }
        : {
          title: 'Thumbnails and metadata regenerated',
          detail: `${uniqueSelected.length} selected ${uniqueSelected.length === 1 ? 'video was' : 'videos were'} rebuilt.`,
          kind: 'success',
          dedupeKey: `thumbs-regenerated:${Array.from(selectedIds).join('|')}`,
        });
    } catch (err) {
      console.error('Thumbnail regeneration failed:', err);
      pushToast({
        title: 'Regeneration failed',
        detail: `${uniqueSelected.length} selected ${uniqueSelected.length === 1 ? 'video was' : 'videos were'} not processed.`,
        kind: 'error',
      });
    } finally {
      setIsGenerating(false);
      genProgressBaseRef.current = 0;
      genProgressTotalRef.current = 0;
    }
  }, [setIsGenerating, setGenProgress, pushToast, skipIntroDelaySecs, singleThumbnailBelowSecs, thumbsPerVideo]);

  const runRegenerateThumbnailsRef = useRef(runRegenerateThumbnails);
  runRegenerateThumbnailsRef.current = runRegenerateThumbnails;

  const handleRegenerateThumbnails = useCallback(async (selectedVideos: Video[]) => {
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
        activeLabel ?? 'Duplicate detection',
        () => void runRegenerateThumbnailsRef.current(uniqueSelected),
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
  }, [requestQueueAction, runRegenerateThumbnails]);

  useEffect(() => {
    void (async () => {
      await useStore.getState().loadSettings();
      const { settings, directories, reopenSession } = useStore.getState();
      const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
      // shortcut: a fresh install is told apart by having no session history; upgrade if installs ever get an explicit marker.
      const freshInstall = !settings.lastSeenVersion && !settings.lastSession && (settings.recentSessions?.length ?? 0) === 0;
      if (appVersion && settings.lastSeenVersion !== appVersion) {
        const releases = freshInstall ? [] : releasesToShow(settings.lastSeenVersion ?? '0.0.0', appVersion);
        if (releases.length > 0) setWhatsNew(releases);
        useStore.getState().updateSettings({ lastSeenVersion: appVersion });
        queueSettingsSave('lastSeenVersion');
      }
      // A folder opened before the settings arrived (e.g. "Open with") wins over the saved session.
      if (settings.reopenLastSession && settings.lastSession && directories.length === 0) {
        await reopenSession(settings.lastSession);
      }
    })().catch((err) => {
      console.warn('[app] Failed to load settings or reopen the last session:', err);
    });
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.onUpdateStatus) return;
    const unsub = window.electronAPI.onUpdateStatus((info) => {
      setUpdateInfo(info);
      if (info.status === 'ready') setUpdateBannerDismissed(false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!window.electronAPI) return;

    const unsub1 = window.electronAPI.onScanProgress((progress) => setScanProgress(progress));
    const unsub2 = window.electronAPI.onThumbProgress((progress) => {
      const total = genProgressTotalRef.current || progress.total;
      setGenProgress({
        current: Math.min(total, genProgressBaseRef.current + progress.current),
        total,
        phase: genProgressPhaseRef.current,
      });
    });
    const unsubMetadataProgress = window.electronAPI.onMetadataProgress((progress) => {
      const total = genProgressTotalRef.current || progress.total;
      setGenProgress({
        current: Math.min(total, genProgressBaseRef.current + progress.current),
        total,
        phase: genProgressPhaseRef.current,
      });
    });
    const applyMediaBatch = (batch: Parameters<typeof updateVideoThumbnailsBatch>[0]) => {
      const startedAt = import.meta.env.DEV ? performance.now() : 0;
      const preparedAt = import.meta.env.DEV ? performance.now() : 0;
      updateVideoThumbnailsBatch(batch);
      const finishedAt = import.meta.env.DEV ? performance.now() : 0;
      recordDevPerf('applyMediaBatch.prepare', preparedAt - startedAt, { items: batch.length });
      recordDevPerf('applyMediaBatch.storeUpdate', finishedAt - preparedAt, { items: batch.length });
      recordDevPerf('applyMediaBatch.total', finishedAt - startedAt, { items: batch.length });
    };
    const unsubMetadataReady = window.electronAPI.onMetadataReadyBatch(applyMediaBatch);
    const unsub3 = window.electronAPI.onThumbReadyBatch((batch) => {
      applyMediaBatch(batch);
    });
    const unsubNotifications = window.electronAPI.onAppNotification
      ? window.electronAPI.onAppNotification((notification) => pushToast(notification))
      : () => {};
    const unsubFlushPendingSaves = window.electronAPI.onFlushPendingSaves
      ? window.electronAPI.onFlushPendingSaves(flushPendingReviewSaves)
      : () => {};
    const unsubDuplicates = window.electronAPI.onDuplicateProgress
      ? window.electronAPI.onDuplicateProgress((progress) => setDuplicateProgress(progress))
      : () => {};

    const handleMenuAction = async (action: MenuAction) => {
      if (action === 'toggle-privacy') {
        setIsPrivate((v) => !v);
        return;
      }
      if (isPrivateRef.current) return;
      const state = useStore.getState();
      if (action.startsWith('open-recent:')) {
        await menuHandlersRef.current.openRecent(action.slice('open-recent:'.length).split('|'));
        return;
      }
      if (action.startsWith('remove-folder:')) {
        const folder = action.slice('remove-folder:'.length);
        if (state.directories.includes(folder)) await state.removeDirectory(folder);
        return;
      }
      if (action.startsWith('reveal-folder:')) {
        const folder = action.slice('reveal-folder:'.length);
        if (state.directories.includes(folder)) revealInExplorer(folder);
        return;
      }
      if (action.startsWith('sort:')) {
        const field = action.slice('sort:'.length);
        if ((SORT_FIELDS as readonly string[]).includes(field)) state.setSortBy(field as SortField);
        return;
      }
      if (action === 'sort-order:asc' || action === 'sort-order:desc') {
        state.setSortOrder(action === 'sort-order:asc' ? 'asc' : 'desc');
        return;
      }
      // Grid selection cleanup runs in an effect; resolve menu targets against the current filter immediately.
      const activeVideos = state.reviewMode
        ? state.videos.filter((video) => video.path === state.activeReviewVideoPath)
        : state.duplicateGroupsMode ? []
          : state.filteredVideos.filter((video) => state.gridSelectionIds.has(video.id));
      const activeVideoPath = activeVideos.length === 1 ? activeVideos[0].path : null;
      switch (action) {
        case 'copy-path': {
          if (activeVideos.length === 0) break;
          try {
            await copyTextToClipboard(activeVideos.map((video) => video.path).join('\n'));
            pushToast({ title: activeVideos.length === 1 ? 'Path copied' : `${activeVideos.length} paths copied`, kind: 'success' });
          } catch {
            pushToast({ title: 'Copy failed', detail: 'The path could not be copied to the clipboard.', kind: 'error' });
          }
          break;
        }
        case 'regenerate-thumbnails': { void menuHandlersRef.current.regenerateThumbnails(activeVideos); break; }
        case 'toggle-group-by-folder': { state.setGroupByFolder(!state.groupByFolder); break; }
        case 'clear-filters': { state.clearFilters(); break; }
        case 'toggle-mute': { toggleGlobalMute(); break; }
        case 'add-folder': {
          const dir = await window.electronAPI.selectDirectory();
          if (dir) menuHandlersRef.current.addFolderToSession(dir);
          break;
        }
        case 'close-session': { menuHandlersRef.current.closeSession(); break; }
        case 'find-duplicates': { void menuHandlersRef.current.findDuplicates(); break; }
        case 'toggle-theme': { toggleTheme(); break; }
        case 'show-shortcuts': { setShowShortcutsHelp(true); break; }
        case 'mark-short-videos': { setShowShortVideos(true); break; }
        case 'open-command-palette': { setPaletteQuery(''); break; }
        case 'go-to-folder': { setPaletteQuery('/'); break; }
        case 'open-about': { openSettings('about'); break; }
        case 'check-updates': { openSettings('updates'); break; }
        case 'open-settings': { openSettings('general'); break; }
        case 'show-whats-new': {
          const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
          const releases = appVersion ? latestRelease(appVersion) : [];
          if (releases.length > 0) {
            setWhatsNew(releases);
          } else {
            pushToast({
              title: 'No highlights yet',
              detail: appVersion ? `There are no What's New highlights for v${appVersion}.` : 'There are no What\'s New highlights for this version.',
              kind: 'info',
              dedupeKey: 'whats-new-empty',
            });
          }
          break;
        }
        case 'open-documentation': { setShowDocumentation(true); break; }
        case 'open-directory': {
          const dir = await window.electronAPI.selectDirectory();
          if (dir) handleDirectoryPicked(dir);
          break;
        }
        case 'rescan-directory': { if (state.directories.length > 0) handleScan(state.directories); break; }
        case 'clear-cache': {
          if (state.directories.length > 0) {
            const confirmed = window.confirm('Are you sure you want to clear the cache for all loaded folders? All manual review decisions will be lost.');
            if (confirmed) {
              let clearedCount = 0;
              let failedCount = 0;
              for (const dir of state.directories) {
                const ok = await window.electronAPI.clearCache(dir);
                if (ok) {
                  clearedCount += 1;
                } else {
                  failedCount += 1;
                  pushToast({
                    title: 'Cache clear failed',
                    detail: formatRecentPath(dir),
                    kind: 'error',
                    dedupeKey: `cache-clear-failed:${dir}`,
                  });
                }
              }
              pushToast({
                title: failedCount > 0 ? 'Cache clear incomplete' : 'Cache cleared',
                detail: failedCount > 0
                  ? `${clearedCount} cleared, ${failedCount} failed.`
                  : `${clearedCount} ${clearedCount === 1 ? 'folder' : 'folders'} will be rebuilt.`,
                kind: failedCount > 0 ? 'warning' : 'success',
                dedupeKey: `cache-cleared:${state.directories.join('|')}`,
              });
              // A rescan recreates the same video IDs, so old undo entries would restore cleared decisions.
              useStore.setState({ undoStack: [], redoStack: [] });
              state.setVideos([]);
              void handleScan(state.directories);
            }
          }
          break;
        }
        case 'undo': { state.undo(); break; }
        case 'redo': { state.redo(); break; }
        case 'delete-all': {
          if (state.isScanning || state.isDeleting) break;
          const toDelete = state.videos.filter((v) => v.status === 'delete');
          if (toDelete.length === 0) break;
          const confirmed = window.confirm(formatDeleteConfirmation({
            count: toDelete.length,
            sizeBytes: state.stats.deleteSize,
            removeEmptyFoldersAfterDelete: state.settings.removeEmptyFoldersAfterDelete,
          }));
          if (confirmed) {
            state.setIsDeleting(true);
            let results: DeleteResult[];
            try {
              results = await deleteMarkedVideos({
                filePaths: toDelete.map((video) => video.path),
                moveToTrash: window.electronAPI.batchDelete,
                permanentlyDelete: window.electronAPI.permanentlyDelete,
                confirmPermanentDelete: requestPermanentDelete,
              });
            } finally {
              state.setIsDeleting(false);
            }
            state.removeDeletedVideos(results.filter((r) => r.success).map((r) => r.path));
            pushToast(summarizeDeleteResults(results));
          }
          break;
        }
        case 'zoom-in': { state.setCardScale(Math.min(state.cardScale + 0.1, 1.5)); break; }
        case 'zoom-out': { state.setCardScale(Math.max(state.cardScale - 0.1, 0.5)); break; }
        case 'reveal-video': {
          if (activeVideoPath) revealInExplorer(activeVideoPath);
          break;
        }
        case 'play-external': {
          if (activeVideoPath) openVideoExternally(activeVideoPath);
          break;
        }
        case 'export-report': {
          await handleExportReport();
          break;
        }
      }
    };
    // The IPC listener ignores the returned promise, so a failed dialog or scan would otherwise vanish.
    const unsub4 = window.electronAPI.onMenuAction((action) => {
      handleMenuAction(action).catch((err) => {
        console.warn(`[app] Menu action "${action}" failed:`, err);
        useStore.getState().pushToast({
          title: 'Menu action failed',
          detail: 'The action could not be completed. See the log for details.',
          kind: 'error',
          dedupeKey: 'menu-action-failed',
        });
      });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      // Privacy screen: Shift+Escape toggles regardless of any other state
      if (e.shiftKey && e.key === 'Escape') {
        e.preventDefault();
        setIsPrivate((v) => !v);
        return;
      }
      if (isPrivateRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.defaultPrevented) return;

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) return;
      if (document.body.hasAttribute('data-capturing-keybind')) return;
      const s = useStore.getState().settings;
      const modalOpen = useStore.getState().isSettingsModalOpen || showShortcutsHelpRef.current || showDocumentationRef.current || whatsNewOpenRef.current;
      if (!modalOpen && matchesKeybind(e, s.keyToggleTheme ?? DEFAULT_KEYBINDS.keyToggleTheme)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleTheme();
      } else if (!modalOpen && s.features.globalMute && matchesKeybind(e, s.keyGlobalMute)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleGlobalMute();
      } else if (matchesKeybind(e, s.keyShowHelp)) {
        e.preventDefault();
        setShowShortcutsHelp((v) => !v);
      } else if (e.key === 'Escape') {
        setShowShortcutsHelp(false);
        setShowDocumentation(false);
      }
    };
    // Global app shortcuts run before the player's container/document hotkeys.
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('click', blurPointerActivatedButton, true);

    return () => {
      unsub1();
      unsub2();
      unsubMetadataProgress();
      unsubMetadataReady();
      unsub3();
      unsubNotifications();
      unsubFlushPendingSaves();
      unsubDuplicates();
      unsub4();
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('click', blurPointerActivatedButton, true);
    };
  }, [setScanProgress, setGenProgress, setDuplicateProgress, updateVideoThumbnailsBatch, handleScan, handleDirectoryPicked, openSettings, pushToast, requestPermanentDelete, toggleGlobalMute, toggleTheme, handleExportReport]);

  useAppMenuState(isPrivate);

  const micaTitleBar = useStore((s) => s.settings.micaTitleBar);
  useEffect(() => {
    if (!window.electronAPI?.micaSupported) return;
    document.documentElement.classList.toggle('mica', micaTitleBar);
  }, [micaTitleBar]);

  const queuedActionsCount = useStore((s) => s.queuedActions.length);
  const drainingQueueRef = useRef(false);

  useEffect(() => {
    if (isGenerating || isFindingDuplicates || isScanning || queuedActionsCount === 0 || drainingQueueRef.current) return;
    drainingQueueRef.current = true;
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
          void runFindDuplicatesRef.current({ checkAllNearMisses: next.checkAllNearMisses });
        } else if (next.kind === 'switch-duplicate-method') {
          const prev = current.lastDuplicateMethod ?? current.settings.duplicates.comparisonMode;
          runSwitchDuplicateMethodRef.current(next.comparisonMode, prev);
        } else if (next.kind === 'find-partial-clips') {
          void runFindPartialClipsRef.current();
        } else if (next.kind === 'regenerate-thumbnails') {
          const byId = new Map(current.videos.map((video) => [video.id, video]));
          const resolved = next.videoIds.map((id) => byId.get(id)).filter((video): video is Video => Boolean(video));
          if (resolved.length > 0) {
            void runRegenerateThumbnailsRef.current(resolved);
          }
        }
        const after = useStore.getState();
        if (after.isGenerating || after.isFindingDuplicates) break;
      }
    } finally {
      drainingQueueRef.current = false;
    }
  }, [isFindingDuplicates, isGenerating, isScanning, isVerifying, queuedActionsCount]);

  useEffect(() => {
    if (!isGenerating && !isFindingDuplicates) {
      void window.electronAPI?.setProcessingPaused(false);
    }
  }, [isFindingDuplicates, isGenerating]);

  useEffect(() => {
    if (!reviewMode && folderReviewRestoreRef.current) {
      const { previous, applied } = folderReviewRestoreRef.current;
      folderReviewRestoreRef.current = null;
      const { directories: loaded, folderFilter } = useStore.getState();
      // An explicit filter choice made while leaving Review takes precedence over restoration.
      if (folderFilter !== applied) return;
      // Opening another folder also ends Review; the old session's filter would hide all of the new one.
      if (previous && !loaded.some((root) => isFolderInside(previous.path, root))) return;
      setFolderFilter(previous);
    }
  }, [reviewMode, setFolderFilter]);

  useEffect(() => {
    const key = `${directories.join('\0')}|subfolders:${includeSubfolders}`;
    const previous = autoScanStateRef.current;
    if (key === previous.key) return;

    const previousDirectoryKeys = new Set(previous.directories.map(normalizeFolder));
    const rootsToScan = directories.filter((rootPath) => !previousDirectoryKeys.has(normalizeFolder(rootPath)));
    const canPreserveExisting = previous.directories.length > 0 &&
      previous.includeSubfolders === includeSubfolders &&
      previous.directories.every((previousRoot) => (
        directories.some((currentRoot) => isFolderInside(previousRoot, currentRoot))
      ));

    autoScanStateRef.current = {
      key,
      directories: [...directories],
      includeSubfolders,
    };
    if (directories.length === 0) return;
    // Remove from Session already dropped the folder's videos in place: the rest stay loaded as they are.
    // A scan still running (e.g. of the folder just removed) must be superseded by the rescan instead,
    // or it would add the removed folder's videos back when it finishes.
    const droppedInPlace = rootsToScan.length === 0 &&
      !useStore.getState().isScanning &&
      !useStore.getState().isVerifying &&
      previous.includeSubfolders === includeSubfolders &&
      useStore.getState().videos.every((video) => directories.some((root) => isFolderInside(video.path, root)));
    if (droppedInPlace) return;
    if (canPreserveExisting && rootsToScan.length > 0) {
      void handleScan(rootsToScan, { preserveExisting: true });
      return;
    }
    void handleScan(directories);
  }, [directories, handleScan, includeSubfolders]);

  // ── Drag & Drop ──────────────────────────────────────────────────────────
  const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOutboundFileDragActive()) {
      e.dataTransfer.dropEffect = 'none';
      return;
    }
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current += 1;
    setIsDragOver(true);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOutboundFileDragActive()) {
      e.dataTransfer.dropEffect = 'none';
      return;
    }
    if (e.dataTransfer.types.includes('Files')) setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback(async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    if (isOutboundFileDragActive()) {
      finishOutboundFileDrag();
      return;
    }
    if (!window.electronAPI) return;
    const file = e.dataTransfer.files[0];
    if (!file) return;
    const droppedPath = window.electronAPI.getPathForFile(file);
    if (!droppedPath) return;
    if (isOutboundDraggedFile(droppedPath)) {
      finishOutboundFileDrag();
      return;
    }
    const result = await window.electronAPI.validateDroppedPath(droppedPath);
    if (!result.valid || !result.isDirectory) {
      const isShortcut = droppedPath.toLowerCase().endsWith('.lnk');
      pushToast(isShortcut
        ? 'Shortcuts are not supported. Please drop the actual folder.'
        : 'Please drop a valid folder path. Files are not supported.', 'error');
      return;
    }
    handleDirectoryPicked(droppedPath);
  }, [handleDirectoryPicked, pushToast]);

  const handleDropModalOpenNew = useCallback(() => {
    if (!dropModalPath) return;
    useStore.getState().setDirectory(dropModalPath);
    setDropModalPath(null);
  }, [dropModalPath]);

  const addFolderToSession = useCallback((folderPath: string) => {
    const beforeDirs = useStore.getState().directories;
    useStore.getState().addDirectory(folderPath);
    const afterDirs = useStore.getState().directories;
    const changed = !sameStrings(beforeDirs, afterDirs);
    setTimeout(() => {
      pushToast(changed
        ? {
          title: 'Folder added',
          detail: formatRecentPath(folderPath),
          kind: 'success',
          dedupeKey: `folder-added:${folderPath}`,
        }
        : {
          title: 'Folder already covered',
          detail: formatRecentPath(folderPath),
          kind: 'info',
          dedupeKey: `folder-covered:${folderPath}`,
        });
    }, 50);
  }, [pushToast]);

  const handleDropModalAddSession = useCallback(() => {
    if (!dropModalPath) return;
    setDropModalPath(null);
    addFolderToSession(dropModalPath);
  }, [dropModalPath, addFolderToSession]);

  const handleConfirmQueueAction = useCallback(() => {
    if (!pendingQueueConfirm) return;
    const queued = createQueuedAction(pendingQueueConfirm.action);
    const added = useStore.getState().enqueueAction(queued);
    setPendingQueueConfirm(null);
    if (added) {
      pushToast({
        title: 'Action queued',
        detail: `${describeQueuedAction(queued)} will start automatically when current processing finishes.`,
        kind: 'info',
        dedupeKey: `queued:${queuedActionKey(queued)}`,
      });
    }
  }, [pendingQueueConfirm, pushToast]);

  const handleQueueModalKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      setPendingQueueConfirm(null);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const buttons = (e.currentTarget as HTMLDivElement).querySelectorAll<HTMLButtonElement>('button');
      if (buttons.length === 0) return;
      const focused = document.activeElement;
      const focusedIndex = focused instanceof HTMLButtonElement ? Array.from(buttons).indexOf(focused) : -1;
      const nextIndex = e.shiftKey ? focusedIndex - 1 : focusedIndex + 1;
      const wrappedIndex = (nextIndex + buttons.length) % buttons.length;
      (buttons[wrappedIndex] as HTMLButtonElement).focus();
    }
  }, []);

  const handleDropModalKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      setDropModalPath(null);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const buttons = (e.currentTarget as HTMLDivElement).querySelectorAll<HTMLButtonElement>('button');
      if (buttons.length === 0) return;
      const focused = document.activeElement;
      const focusedIndex = focused instanceof HTMLButtonElement ? Array.from(buttons).indexOf(focused) : -1;
      const nextIndex = e.shiftKey ? focusedIndex - 1 : focusedIndex + 1;
      const wrappedIndex = (nextIndex + buttons.length) % buttons.length;
      (buttons[wrappedIndex] as HTMLButtonElement).focus();
    }
  }, []);

  const handleReviewFolder = useCallback((folderPath: string) => {
    const applied = { path: folderPath, includeSubfolders: false };
    folderReviewRestoreRef.current = {
      previous: folderReviewRestoreRef.current ? folderReviewRestoreRef.current.previous : useStore.getState().folderFilter,
      applied,
    };
    setFolderFilter(applied);
    // A mounted Review keeps its snapshot until an explicit scope replaces it.
    useStore.getState().setReviewScopeIds(useStore.getState().filteredVideos.map((video) => video.id));
    useStore.getState().setReviewIndex(0);
    useStore.getState().setReviewMode(true);
  }, [setFolderFilter]);

  const handleCloseSession = useCallback(() => {
    scanIdRef.current += 1;
    duplicateRunIdRef.current += 1;
    useStore.getState().clearQueuedActions();
    setPendingQueueConfirm(null);
    setIsScanning(false);
    useStore.getState().setIsVerifying(false);
    setIsGenerating(false);
    setScanProgress({ found: 0, currentFile: '' });
    setGenProgress({ current: 0, total: 0 });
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
    pushToast({
      title: 'Session closed',
      detail: 'Loaded folders and generated work were cancelled.',
      kind: 'info',
    });
  }, [pushToast, setGenProgress, setIsGenerating, setIsScanning, setScanProgress]);

  const openRecentSession = useCallback(async (folders: string[]) => {
    // Only sessions the app listed itself are opened.
    const recent = useStore.getState().settings.recentSessions.find((session) => sameSessionFolders(session.folders, folders));
    if (recent) await useStore.getState().reopenSession(recent);
  }, []);

  useLayoutEffect(() => {
    menuHandlersRef.current = {
      closeSession: handleCloseSession,
      findDuplicates: handleFindDuplicates,
      addFolderToSession,
      openRecent: openRecentSession,
      regenerateThumbnails: handleRegenerateThumbnails,
    };
  });

  return (
    <div
      className={`app-layout${isDragOver ? ' drag-over' : ''}${reviewMode ? ' review-active' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {window.electronAPI && (
        <TitleBar
          isPrivate={isPrivate}
          onOpenCommandPalette={() => setPaletteQuery('')}
          locationActions={{
            reviewFolder: handleReviewFolder,
            regenerateThumbnails: (videos) => void handleRegenerateThumbnails(videos),
            findDuplicates: () => void handleFindDuplicates(),
            switchDuplicateMethod: handleSwitchDuplicateMethod,
            openDuplicateSettings: () => openSettings('duplicates'),
            openFolderSearch: () => setPaletteQuery('/'),
            openRecent: (folders) => void openRecentSession(folders),
          }}
        />
      )}
      {paletteQuery !== null && !isPrivate && <CommandPalette key={paletteQuery} initialQuery={paletteQuery} onClose={closePalette} />}
      <SettingsModal initialTab={settingsTab} tabRequestId={settingsTabRequestId} />
      <StoreTransition />
      {showShortcutsHelp && (
        <ShortcutsHelp
          onClose={() => setShowShortcutsHelp(false)}
          onOpenShortcutSettings={() => {
            setShowShortcutsHelp(false);
            openSettings('shortcuts');
          }}
        />
      )}
      {whatsNewVisible && whatsNew && <WhatsNewDialog releases={whatsNew} onClose={() => setWhatsNew(null)} onOpenSettings={openSettings} />}
      {showShortVideos && !isPrivate && <ShortVideosDialog onClose={() => setShowShortVideos(false)} />}
      {showDocumentation && (
        <DocumentationModal
          onClose={() => setShowDocumentation(false)}
          onOpenSettings={openDocumentationSettings}
          onOpenShortcutsHelp={openDocumentationShortcuts}
        />
      )}
      {reviewMode && globalMuteEnabled && !isPrivate && (
        <button
          className={`app-global-mute ${globalMute ? 'active' : ''}`}
          onClick={toggleGlobalMute}
          title={`${globalMute ? 'Unmute' : 'Mute'} in-app playback (${formatKeybind(globalMuteKeybind)})`}
          aria-label={globalMute ? 'Unmute in-app playback' : 'Mute in-app playback'}
        >
          {globalMute ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
      )}
      {directory && (
        <Profiler id="Sidebar" onRender={handleSidebarProfiler}>
          <Sidebar
            onRescan={() => directories.length > 0 && handleScan(directories)}
            onDirectoryPicked={handleDirectoryPicked}
            onNotify={pushToast}
            onOpenSettings={() => openSettings('general')}
            onOpenDocumentation={() => setShowDocumentation(true)}
            onCloseSession={() => void handleCloseSession()}
            onFindDuplicates={() => void handleFindDuplicates()}
            onSwitchDuplicateMethod={handleSwitchDuplicateMethod}
            onCheckNearMisses={() => void handleFindDuplicates({ checkAllNearMisses: true })}
            onFindPartialClips={() => void handleFindPartialClips()}
            onOpenDuplicateSettings={() => openSettings('duplicates')}
            onMarkShortVideos={() => setShowShortVideos(true)}
            onRequestPermanentDelete={requestPermanentDelete}
            globalMute={globalMute}
            globalMuteEnabled={globalMuteEnabled && !isPrivate}
            globalMuteLabel={formatKeybind(globalMuteKeybind)}
            onToggleGlobalMute={toggleGlobalMute}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        </Profiler>
      )}

      <Profiler id="AppMain" onRender={handleMainProfiler}>
        <main className="app-main">
          {!directory && !isScanning && videoCount === 0 && (
            <EmptyState
              onNotify={pushToast}
              onOpenDocumentation={() => setShowDocumentation(true)}
              onToggleTheme={toggleTheme}
            />
          )}
          {directory && videoCount > 0 && duplicateGroupsMode && (
            <Profiler id="DuplicateGroupsView" onRender={handleMainProfiler}>
              <div
                style={{
                  display: 'flex',
                  flex: 1,
                  minHeight: 0,
                  visibility: reviewMode ? 'hidden' : 'visible',
                  pointerEvents: reviewMode ? 'none' : 'auto',
                }}
                aria-hidden={reviewMode}
              >
                {partialClipsMode ? <PartialClipsView /> : <DuplicateGroupsView />}
              </div>
            </Profiler>
          )}
          {directory && videoCount > 0 && !duplicateGroupsMode && (
            <div
              style={{
                display: 'flex',
                flex: 1,
                minHeight: 0,
                visibility: reviewMode ? 'hidden' : 'visible',
                pointerEvents: reviewMode ? 'none' : 'auto',
              }}
              aria-hidden={reviewMode}
            >
              <GridMode
                onReviewFolder={handleReviewFolder}
                onRegenerateThumbnails={handleRegenerateThumbnails}
              />
            </div>
          )}
          {reviewMode && (
            <Profiler id="ReviewMode" onRender={handleMainProfiler}>
              <ReviewMode keyboardBlocked={showShortcutsHelp || showShortVideos || showDocumentation || whatsNewVisible || isPrivate || dropModalPath !== null || pendingQueueConfirm !== null || permanentDeletePaths.length > 0} />
            </Profiler>
          )}
          {isScanning && videoCount === 0 && (
            <div className="scanning-overlay">
              <div className="scanning-spinner" />
              <p>Scanning for videos...</p>
            </div>
          )}
          {isScanning && videoCount > 0 && (
            <div className="scanning-overlay">
              <div className="scanning-spinner" />
              <p>Scanning folders...</p>
            </div>
          )}
        </main>
      </Profiler>

      {/* Drag-over hint overlay */}
      {isDragOver && (
        <div className="drag-overlay">
          <div className="drag-overlay-inner">
            <span className="drag-overlay-icon">Folder</span>
            <span>Drop folder to open</span>
          </div>
        </div>
      )}

      {/* Modal shown when a folder is dropped while another is already open */}
      {dropModalPath && (
        <div className="drop-modal-backdrop" onClick={() => setDropModalPath(null)}>
          <div
            className="drop-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="drop-modal-title"
            aria-describedby="drop-modal-path"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleDropModalKeyDown}
          >
            <p className="drop-modal-title" id="drop-modal-title">Open folder</p>
            <p className="drop-modal-path" id="drop-modal-path" title={dropModalPath}>
              {dropModalPath.split(/[/\\]/).slice(-2).join(' / ')}
            </p>
            <div className="drop-modal-actions">
              <button className="btn btn-primary" autoFocus onClick={handleDropModalOpenNew}>Open as new</button>
              <button className="btn btn-ghost" onClick={handleDropModalAddSession}>Add to session</button>
              <button className="btn btn-ghost" onClick={() => setDropModalPath(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {pendingQueueConfirm && (
        <div className="drop-modal-backdrop" onClick={() => setPendingQueueConfirm(null)}>
          <div
            className="drop-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="queue-confirm-title"
            aria-describedby="queue-confirm-detail"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleQueueModalKeyDown}
          >
            <p className="drop-modal-title" id="queue-confirm-title">
              {pendingQueueConfirm.runNow ? 'Queue or run now?' : 'Queue action?'}
            </p>
            <p className="permanent-delete-warning" id="queue-confirm-detail">
              <strong>{pendingQueueConfirm.activeLabel}</strong> is currently running.{' '}
              {pendingQueueConfirm.runNow
                ? pendingQueueConfirm.action.waitForVerify
                  ? `Queue "${describeQueuedAction(pendingQueueConfirm.action)}" to start automatically when it finishes, or run it now using the cached list.`
                  : `Queue "${describeQueuedAction(pendingQueueConfirm.action)}" to start automatically when it finishes, or run it now in parallel.`
                : `Queue "${describeQueuedAction(pendingQueueConfirm.action)}" to start automatically when it finishes?`}
            </p>
            <div className="drop-modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setPendingQueueConfirm(null)}>
                Cancel
              </button>
              {pendingQueueConfirm.runNow && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    const runNow = pendingQueueConfirm.runNow;
                    setPendingQueueConfirm(null);
                    runNow?.();
                  }}
                >
                  Run now
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={handleConfirmQueueAction}
              >
                Queue after
              </button>
            </div>
          </div>
        </div>
      )}

      {permanentDeletePaths.length > 0 && (
        <div className="drop-modal-backdrop" onClick={() => settlePermanentDeleteReview(false)}>
          <div
            className="drop-modal permanent-delete-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="permanent-delete-title"
            aria-describedby="permanent-delete-warning"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') settlePermanentDeleteReview(false);
            }}
          >
            <p className="drop-modal-title" id="permanent-delete-title">{trashName()} unavailable</p>
            <p className="permanent-delete-warning" id="permanent-delete-warning">
              {permanentDeletePaths.length} {permanentDeletePaths.length === 1 ? 'file could' : 'files could'} not be moved to the {trashName()}. Review every path before permanently deleting. This cannot be undone.
            </p>
            <ul className="permanent-delete-paths" aria-label="Files to permanently delete">
              {permanentDeletePaths.map((filePath) => (
                <li key={filePath} title={filePath}>{filePath}</li>
              ))}
            </ul>
            <div className="drop-modal-actions">
              <button className="btn btn-ghost" autoFocus onClick={() => settlePermanentDeleteReview(false)}>Cancel</button>
              <button className="btn btn-danger" onClick={() => settlePermanentDeleteReview(true)}>Delete permanently</button>
            </div>
          </div>
        </div>
      )}

      <FinishActionCountdown />

      {/* Update-ready banner */}
      {updateInfo.status === 'ready' && !updateBannerDismissed && !isPrivate && (
        <div className="update-banner">
          <span>VideoCull v{updateInfo.version} is ready to install.</span>
          <div className="update-banner-actions">
            <button className="update-banner-btn primary" onClick={() => void window.electronAPI?.installUpdate()}>
              Update now
            </button>
            <button className="update-banner-btn" onClick={() => void handleScheduleUpdateOnExit()}>
              Install on exit
            </button>
            <button className="update-banner-btn" onClick={() => void handleAskForUpdateLater()}>
              Ask me later
            </button>
          </div>
        </div>
      )}

      {/* Privacy screen overlay image, full-bleed without stretching */}
      {isPrivate && <div className="privacy-screen" style={{ backgroundImage: `url(${privacyScreenDashboardCover})` }} />}

      {!isPrivate && <ToastStack />}
    </div>
  );
}
