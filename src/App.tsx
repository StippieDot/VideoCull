import { Profiler, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import useStore, { flushPendingReviewSaves, saveSettingsQuietly } from './store';
import { formatKeybind, matchesKeybind } from './keybinds';
import { DEFAULT_KEYBINDS } from './keybind-defaults';
import Sidebar from './components/Sidebar';
import FolderTree from './components/FolderTree';
import GridMode from './components/GridMode';
import ReviewMode from './components/ReviewMode';
import CompareView from './components/CompareView';
import EmptyState from './components/EmptyState';
import WhatsNewDialog from './components/WhatsNewDialog';
import { latestRelease, releasesToShow, type WhatsNewRelease } from './whats-new';
import SettingsModal, { type SettingsTab } from './components/SettingsModal';
import DeleteStagingModal from './components/DeleteStagingModal';
import DuplicateGroupsView from './components/DuplicateGroupsView';
import PartialClipsView from './components/PartialClipsView';
import ShortcutsHelp from './components/ShortcutsHelp';
import TagManager from './components/TagManager';
import TagPicker from './components/TagPicker';
import ShortVideosDialog from './components/ShortVideosDialog';
import DocumentationModal from './components/DocumentationModal';
import StoreTransition from './components/StoreTransition';
import FinishActionCountdown from './components/FinishActionCountdown';
import TitleBar from './components/TitleBar';
import CommandPalette from './components/CommandPalette';
import ToastStack from './components/ToastStack';
import { copyTextToClipboard } from './components/ContextMenu';
import useAppMenuState from './hooks/useAppMenuState';
import { usePersistedFlag } from './hooks/usePersistedFlag';
import {
  createQueuedAction,
  describeQueuedAction,
  queuedActionKey,
  type QueuedActionInput,
} from './actionQueue';
import { createSessionController } from './sessionController';
import { hasSubfoldersOrMultipleRoots } from './folderTree';
import { hasBlockingKeyScope } from './keyScope';
import privacyScreenDashboardCover from './assets/privacy-screen-dashboard-cover.png';
import type { FolderFilter, MenuAction, SortField, UpdateInfo, Video } from './types';
import { formatRecentPath, isFolderInside, normalizeFolder } from './utils';
import { getDefaultSortOrder } from './listColumns';
import { completeDevInteractionOnNextPaint, recordReactCommit } from './perf-dev';
import { applyDocumentTheme } from './theme';
import { applyLanguageSetting, useT } from './i18n';
import './App.css';
import { openVideoExternally, revealInExplorer } from './appCommands';
import { sameSessionFolders } from './sessions';
import { finishOutboundFileDrag, isOutboundDraggedFile, isOutboundFileDragActive } from './fileDrag';

function sameStrings(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

const SORT_FIELDS = ['name', 'size', 'duration', 'date', 'rating', 'resolution', 'fps', 'status', 'codec', 'bitrate', 'type', 'folder'] as const satisfies readonly SortField[];

function blurPointerActivatedButton(event: MouseEvent) {
  if (event.detail === 0) return;
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('button');
  if (!(button instanceof HTMLButtonElement) || button.disabled) return;
  queueMicrotask(() => {
    if (document.activeElement === button) button.blur();
  });
}

// 280px sidebar + 248px folder pane + 912px (two 450px cards + 12px gap) = 1440px.
const FOLDER_PANE_AUTO_COLLAPSE_WIDTH = 1440;

export default function App() {
  const t = useT();
  const directory = useStore((s) => s.directory);
  const directories = useStore((s) => s.directories);
  const videoCount = useStore((s) => s.videos.length);
  const reviewMode = useStore((s) => s.reviewMode);
  const isScanning = useStore((s) => s.isScanning);
  const isVerifying = useStore((s) => s.isVerifying);
  const tagsEnabled = useStore((s) => s.settings.features.tags);
  const tagEditorOpen = useStore((s) => s.tagPickerVideoIds !== null || s.tagManagerOpen);
  const globalMute = useStore((s) => s.settings.globalMute);
  const theme = useStore((s) => s.settings.theme);
  const globalMuteEnabled = useStore((s) => s.settings.features.globalMute);
  const globalMuteKeybind = useStore((s) => s.settings.keyGlobalMute);
  const duplicateGroupsMode = useStore((s) => s.duplicateGroupsMode);
  const partialClipsMode = useStore((s) => s.partialClipsMode);
  const isFindingDuplicates = useStore((s) => s.isFindingDuplicates);
  const isGenerating = useStore((s) => s.isGenerating);
  const includeSubfolders = useStore((s) => s.includeSubfolders);
  const compareSession = useStore((s) => s.compareSession);
  const openCompare = useStore((s) => s.openCompare);
  const setFolderFilter = useStore((s) => s.setFolderFilter);
  const setScanProgress = useStore((s) => s.setScanProgress);
  const setGenProgress = useStore((s) => s.setGenProgress);
  const setDuplicateProgress = useStore((s) => s.setDuplicateProgress);
  const pushToast = useStore((s) => s.pushToast);

  const isPrivateRef = useRef(false);
  const showShortcutsHelpRef = useRef(false);
  const showDocumentationRef = useRef(false);
  const whatsNewOpenRef = useRef(false);
  const dragDepthRef = useRef(0);
  // The folder filter from before Review This Folder, restored when Review closes.
  const folderReviewRestoreRef = useRef<{ previous: FolderFilter | null; applied: FolderFilter } | null>(null);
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
  const [userSidebarCollapsed, setUserSidebarCollapsed] = usePersistedFlag('sidebar.collapsed', false);
  const [sidebarAutoCollapsed, setSidebarAutoCollapsed] = useState(false);
  const sidebarCollapsed = userSidebarCollapsed || sidebarAutoCollapsed;
  const [folderPaneOpen, setFolderPaneOpen] = useState(false);
  const hasFolders = useStore((s) => hasSubfoldersOrMultipleRoots(s.videos, s.directories));
  const folderPaneVisible = Boolean(directory && videoCount > 0 && !duplicateGroupsMode && folderPaneOpen && hasFolders);
  const userSidebarCollapsedRef = useRef(userSidebarCollapsed);
  userSidebarCollapsedRef.current = userSidebarCollapsed;
  const handleSidebarCollapsedChange = useCallback((nextCollapsed: boolean) => {
    setUserSidebarCollapsed(nextCollapsed);
    setSidebarAutoCollapsed(false);
  }, [setUserSidebarCollapsed]);
  const prevFolderPaneVisibleRef = useRef(false);
  useEffect(() => {
    if (!folderPaneVisible) {
      setSidebarAutoCollapsed(false);
    } else if (!prevFolderPaneVisibleRef.current && !userSidebarCollapsedRef.current && window.innerWidth < FOLDER_PANE_AUTO_COLLAPSE_WIDTH) {
      setSidebarAutoCollapsed(true);
    }
    prevFolderPaneVisibleRef.current = folderPaneVisible;
  }, [folderPaneVisible]);
  const wasNarrowRef = useRef(
    typeof window !== 'undefined' && window.innerWidth < FOLDER_PANE_AUTO_COLLAPSE_WIDTH,
  );
  useEffect(() => {
    const handleResize = () => {
      const isNarrow = window.innerWidth < FOLDER_PANE_AUTO_COLLAPSE_WIDTH;
      if (isNarrow && !wasNarrowRef.current && folderPaneVisible && !userSidebarCollapsedRef.current) {
        setSidebarAutoCollapsed(true);
      } else if (!isNarrow) {
        setSidebarAutoCollapsed(false);
      }
      wasNarrowRef.current = isNarrow;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [folderPaneVisible]);
  const handleToggleFolderPane = useCallback(() => {
    setFolderPaneOpen((open) => !open);
  }, []);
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

  const controllerRef = useRef<ReturnType<typeof createSessionController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createSessionController({
      onRequestQueueConfirm: (payload) => setPendingQueueConfirm(payload),
      onClearQueueConfirm: () => setPendingQueueConfirm(null),
    });
  }
  const controller = controllerRef.current;

  const menuHandlersRef = useRef({
    closeSession: () => {},
    findDuplicates: async () => {},
    addFolderToSession: (_folderPath: string) => {},
    openRecent: async (_folders: string[]) => {},
    regenerateThumbnails: async (_videos: Video[]) => {},
    scanDirectories: async (_dirs: string[]) => {},
    rescan: async () => {},
    exportReport: async () => {},
  });

  const handleSidebarProfiler = useCallback((
    id: string,
    phase: 'mount' | 'update' | 'nested-update',
    actualDuration: number,
    baseDuration: number,
    startTime: number,
    commitTime: number,
  ) => {
    recordReactCommit(id, phase, actualDuration, baseDuration, startTime, commitTime, isScanning ? 'scan' : 'idle');
  }, [isScanning]);

  const handleMainProfiler = useCallback((
    id: string,
    phase: 'mount' | 'update' | 'nested-update',
    actualDuration: number,
    baseDuration: number,
    startTime: number,
    commitTime: number,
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
  const deleteStagingOpen = useStore((s) => s.deleteStagingOpen);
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


  const toggleGlobalMute = useCallback(() => {
    const state = useStore.getState();
    if (!state.settings.features.globalMute) return;
    const nextGlobalMute = !state.settings.globalMute;
    state.updateSettings({ globalMute: nextGlobalMute });
    saveSettingsQuietly();
    pushToast({
      title: nextGlobalMute ? t('app.muted') : t('app.audioOn'),
      detail: nextGlobalMute ? t('app.mutedDetail') : t('app.audioOnDetail'),
      kind: 'info',
      dedupeKey: 'global-mute-toggle',
    });
  }, [pushToast]);

  const toggleTheme = useCallback(() => {
    const state = useStore.getState();
    const nextTheme = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.updateSettings({ theme: nextTheme });
    saveSettingsQuietly();
    pushToast({
      title: nextTheme === 'light' ? t('app.lightMode') : t('app.darkMode'),
      detail: nextTheme === 'light' ? t('app.lightThemeDetail') : t('app.darkThemeDetail'),
      kind: 'info',
      dedupeKey: 'theme-toggle',
    });
  }, [pushToast]);

  const handleScheduleUpdateOnExit = useCallback(async () => {
    try {
      const scheduled = await window.electronAPI?.scheduleUpdateOnExit();
      if (!scheduled) throw new Error('No downloaded update is ready');
      setUpdateBannerDismissed(true);
      pushToast({
        title: t('app.updateScheduled'),
        detail: updateInfo.version
          ? t('app.updateScheduledDetail', { version: updateInfo.version })
          : t('app.updateScheduledDetailLatest'),
        kind: 'info',
        dedupeKey: 'update-scheduled',
      });
    } catch (err) {
      console.warn('[app] Failed to schedule update:', err);
      pushToast({
        title: t('app.couldNotScheduleUpdate'),
        detail: t('app.couldNotScheduleUpdateDetail'),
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
        title: t('app.couldNotDeferUpdate'),
        detail: t('app.couldNotDeferUpdateDetail'),
        kind: 'error',
        dedupeKey: 'update-defer-failed',
      });
    }
  }, [pushToast]);

  useEffect(() => {
    void (async () => {
      await useStore.getState().loadSettings();
      const { settings, directories: loadedDirs, reopenSession } = useStore.getState();
      const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
      // shortcut: a fresh install is told apart by having no session history; upgrade if installs ever get an explicit marker.
      const freshInstall = !settings.lastSeenVersion && !settings.lastSession && (settings.recentSessions?.length ?? 0) === 0;
      if (appVersion && settings.lastSeenVersion !== appVersion) {
        const releases = freshInstall ? [] : releasesToShow(settings.lastSeenVersion ?? '0.0.0', appVersion);
        if (releases.length > 0) setWhatsNew(releases);
        useStore.getState().updateSettings({ lastSeenVersion: appVersion });
        saveSettingsQuietly();
      }
      // A folder opened before the settings arrived (e.g. "Open with") wins over the saved session.
      if (settings.reopenLastSession && settings.lastSession && loadedDirs.length === 0) {
        await reopenSession(settings.lastSession);
      }
    })().catch((err) => {
      console.warn('[app] Failed to load settings or reopen the last session:', err);
    });
  }, []);

  useEffect(() => window.electronAPI?.onSettingsChanged?.((patch) => {
    if (patch.language !== undefined) applyLanguageSetting(patch.language);
    // Already on disk: update the baseline too, so the next save does not send these keys back.
    useStore.setState((state) => ({
      settings: { ...state.settings, ...patch },
      persistedSettings: { ...state.persistedSettings, ...patch },
    }));
  }), []);

  // Once the folders are read, remove deleted tags from them and offer tags from elsewhere back.
  useEffect(() => {
    if (!isScanning && !isVerifying) useStore.getState().reconcileLoadedTags();
  }, [isScanning, isVerifying, tagsEnabled]);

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
      const meta = controller.getGenProgressMeta();
      const total = meta.total || progress.total;
      setGenProgress({
        current: Math.min(total, meta.base + progress.current),
        total,
        phase: meta.phase,
      });
    });
    const unsubMetadataProgress = window.electronAPI.onMetadataProgress((progress) => {
      const meta = controller.getGenProgressMeta();
      const total = meta.total || progress.total;
      setGenProgress({
        current: Math.min(total, meta.base + progress.current),
        total,
        phase: meta.phase,
      });
    });
    const unsubMetadataReady = window.electronAPI.onMetadataReadyBatch(controller.applyMediaBatch);
    const unsub3 = window.electronAPI.onThumbReadyBatch((batch) => {
      controller.applyMediaBatch(batch);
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
        if ((SORT_FIELDS as readonly string[]).includes(field)) {
          const typed = field as SortField;
          state.setSortBy(typed, state.sortBy === typed ? undefined : getDefaultSortOrder(typed));
        }
        return;
      }
      if (action === 'sort-order:asc' || action === 'sort-order:desc') {
        state.setSortOrder(action === 'sort-order:asc' ? 'asc' : 'desc');
        return;
      }
      // Grid selection cleanup runs in an effect; resolve menu targets against the current filter immediately.
      const activeVideos = state.reviewMode
        ? state.videos.filter((video) => video.path === state.activeReviewVideoPath)
        : state.duplicateGroupsMode
          ? []
          : state.filteredVideos.filter((video) => state.gridSelectionIds.has(video.id));
      const activeVideoPath = activeVideos.length === 1 ? activeVideos[0].path : null;
      switch (action) {
        case 'copy-path': {
          if (activeVideos.length === 0) break;
          try {
            await copyTextToClipboard(activeVideos.map((video) => video.path).join('\n'));
            pushToast({ title: activeVideos.length === 1 ? t('app.pathCopied') : t('app.pathsCopied', { count: activeVideos.length }), kind: 'success' });
          } catch {
            pushToast({ title: t('app.copyFailed'), detail: t('app.copyFailedDetail'), kind: 'error' });
          }
          break;
        }
        case 'regenerate-thumbnails': {
          void menuHandlersRef.current.regenerateThumbnails(activeVideos);
          break;
        }
        case 'toggle-group-by-folder': {
          state.setGroupByFolder(!state.groupByFolder);
          break;
        }
        case 'clear-filters': {
          state.clearFilters();
          break;
        }
        case 'toggle-mute': {
          toggleGlobalMute();
          break;
        }
        case 'add-folder': {
          const dir = await window.electronAPI.selectDirectory();
          if (dir) menuHandlersRef.current.addFolderToSession(dir);
          break;
        }
        case 'close-session': {
          menuHandlersRef.current.closeSession();
          break;
        }
        case 'find-duplicates': {
          void menuHandlersRef.current.findDuplicates();
          break;
        }
        case 'toggle-theme': {
          toggleTheme();
          break;
        }
        case 'show-shortcuts': {
          setShowShortcutsHelp(true);
          break;
        }
        case 'mark-short-videos': {
          setShowShortVideos(true);
          break;
        }
        case 'open-command-palette': {
          setPaletteQuery('');
          break;
        }
        case 'go-to-folder': {
          setPaletteQuery('/');
          break;
        }
        case 'open-about': {
          openSettings('about');
          break;
        }
        case 'check-updates': {
          openSettings('updates');
          break;
        }
        case 'open-settings': {
          openSettings('general');
          break;
        }
        case 'show-whats-new': {
          const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';
          const releases = appVersion ? latestRelease(appVersion) : [];
          if (releases.length > 0) {
            setWhatsNew(releases);
          } else {
            pushToast({
              title: t('app.noHighlightsYet'),
              detail: appVersion ? t('app.noHighlightsDetailVersion', { version: appVersion }) : t('app.noHighlightsDetail'),
              kind: 'info',
              dedupeKey: 'whats-new-empty',
            });
          }
          break;
        }
        case 'open-documentation': {
          setShowDocumentation(true);
          break;
        }
        case 'open-directory': {
          const dir = await window.electronAPI.selectDirectory();
          if (dir) handleDirectoryPicked(dir);
          break;
        }
        case 'rescan-directory': {
          void menuHandlersRef.current.rescan();
          break;
        }
        case 'clear-cache': {
          if (state.directories.length > 0) {
            const confirmed = window.confirm(t('app.clearCacheConfirm'));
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
                    title: t('app.cacheClearFailed'),
                    detail: formatRecentPath(dir),
                    kind: 'error',
                    dedupeKey: `cache-clear-failed:${dir}`,
                  });
                }
              }
              pushToast({
                title: failedCount > 0 ? t('app.cacheClearIncomplete') : t('app.cacheCleared'),
                detail: failedCount > 0
                  ? t('app.cacheClearResultDetail', { cleared: clearedCount, failed: failedCount })
                  : t(clearedCount === 1 ? 'app.cacheRebuildDetailOne' : 'app.cacheRebuildDetailOther', { count: clearedCount }),
                kind: failedCount > 0 ? 'warning' : 'success',
                dedupeKey: `cache-cleared:${state.directories.join('|')}`,
              });
              // A rescan recreates the same video IDs, so old undo entries would restore cleared decisions.
              useStore.setState({ undoStack: [], redoStack: [] });
              state.setVideos([]);
              void menuHandlersRef.current.scanDirectories(state.directories);
            }
          }
          break;
        }
        case 'undo': {
          state.undo();
          break;
        }
        case 'redo': {
          state.redo();
          break;
        }
        case 'delete-all': {
          if (state.isScanning || state.isDeleting) break;
          if (!state.videos.some((v) => v.status === 'delete')) break;
          state.setDeleteStagingOpen(true);
          break;
        }
        case 'zoom-in': {
          state.setCardScale(Math.min(state.cardScale + 0.1, 1.5));
          break;
        }
        case 'zoom-out': {
          state.setCardScale(Math.max(state.cardScale - 0.1, 0.5));
          break;
        }
        case 'reveal-video': {
          if (activeVideoPath) revealInExplorer(activeVideoPath);
          break;
        }
        case 'play-external': {
          if (activeVideoPath) openVideoExternally(activeVideoPath);
          break;
        }
        case 'export-report': {
          await menuHandlersRef.current.exportReport();
          break;
        }
      }
    };
    const unsub4 = window.electronAPI.onMenuAction((action) => {
      handleMenuAction(action).catch((err) => {
        console.warn(`[app] Menu action "${action}" failed:`, err);
        useStore.getState().pushToast({
          title: t('app.menuActionFailed'),
          detail: t('app.menuActionFailedDetail'),
          kind: 'error',
          dedupeKey: 'menu-action-failed',
        });
      });
    });

    const handleKeyDown = (e: KeyboardEvent) => {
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
      const modalOpen = (
        useStore.getState().isSettingsModalOpen
        || showShortcutsHelpRef.current
        || showDocumentationRef.current
        || whatsNewOpenRef.current
        || hasBlockingKeyScope()
      );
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
  }, [controller, setScanProgress, setGenProgress, setDuplicateProgress, handleDirectoryPicked, openSettings, pushToast, toggleGlobalMute, toggleTheme]);

  useAppMenuState(isPrivate);

  const micaTitleBar = useStore((s) => s.settings.micaTitleBar);
  useEffect(() => {
    if (!window.electronAPI?.micaSupported) return;
    document.documentElement.classList.toggle('mica', micaTitleBar);
  }, [micaTitleBar]);

  const queuedActionsCount = useStore((s) => s.queuedActions.length);
  useEffect(() => {
    controller.drainQueuedActions();
  }, [controller, isFindingDuplicates, isGenerating, isScanning, isVerifying, queuedActionsCount]);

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
      if (folderFilter !== applied) return;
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
    const droppedInPlace = rootsToScan.length === 0 &&
      !useStore.getState().isScanning &&
      !useStore.getState().isVerifying &&
      previous.includeSubfolders === includeSubfolders &&
      useStore.getState().videos.every((video) => directories.some((root) => isFolderInside(video.path, root)));
    if (droppedInPlace) return;
    if (canPreserveExisting && rootsToScan.length > 0) {
      void controller.scanDirectories(rootsToScan, { preserveExisting: true });
      return;
    }
    void controller.scanDirectories(directories);
  }, [controller, directories, includeSubfolders]);

  // Drag & Drop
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
        ? t('app.dropShortcutUnsupported')
        : t('app.dropInvalidFolder'), 'error');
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
          title: t('app.folderAdded'),
          detail: formatRecentPath(folderPath),
          kind: 'success',
          dedupeKey: `folder-added:${folderPath}`,
        }
        : {
          title: t('app.folderAlreadyCovered'),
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
        title: t('app.actionQueued'),
        detail: t('app.actionQueuedDetail', { action: describeQueuedAction(queued) }),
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

  const handleReviewFolder = useCallback((folderPath: string, includeSubfolders = false) => {
    const applied = { path: folderPath, includeSubfolders };
    folderReviewRestoreRef.current = {
      previous: folderReviewRestoreRef.current ? folderReviewRestoreRef.current.previous : useStore.getState().folderFilter,
      applied,
    };
    setFolderFilter(applied);
    useStore.getState().setReviewScopeIds(useStore.getState().filteredVideos.map((video) => video.id));
    useStore.getState().setReviewIndex(0);
    useStore.getState().setReviewMode(true);
  }, [setFolderFilter]);

  const openRecentSession = useCallback(async (folders: string[]) => {
    const recent = useStore.getState().settings.recentSessions.find((session) => sameSessionFolders(session.folders, folders));
    if (recent) await useStore.getState().reopenSession(recent);
  }, []);

  useLayoutEffect(() => {
    menuHandlersRef.current = {
      closeSession: controller.closeSession,
      findDuplicates: () => controller.findDuplicates(),
      addFolderToSession,
      openRecent: openRecentSession,
      regenerateThumbnails: (videos) => controller.regenerateThumbnails(videos),
      scanDirectories: (dirs) => controller.scanDirectories(dirs),
      rescan: () => controller.rescan('manual'),
      exportReport: controller.exportReport,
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
            regenerateThumbnails: (videos) => void controller.regenerateThumbnails(videos),
            findDuplicates: () => void controller.findDuplicates(),
            switchDuplicateMethod: controller.switchDuplicateMethod,
            openDuplicateSettings: () => openSettings('duplicates'),
            openFolderSearch: () => setPaletteQuery('/'),
            openRecent: (folders) => void openRecentSession(folders),
          }}
        />
      )}
      {paletteQuery !== null && !isPrivate && <CommandPalette key={paletteQuery} initialQuery={paletteQuery} onClose={closePalette} />}
      <SettingsModal initialTab={settingsTab} tabRequestId={settingsTabRequestId} />
      <DeleteStagingModal
        onDeleted={() => {
          if (useStore.getState().settings.rescanAfterDelete) void controller.rescan('after-delete');
        }}
      />
      <TagPicker />
      <TagManager />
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
          title={globalMute
            ? t('app.unmutePlaybackTitle', { key: formatKeybind(globalMuteKeybind) })
            : t('app.mutePlaybackTitle', { key: formatKeybind(globalMuteKeybind) })}
          aria-label={globalMute ? t('app.unmutePlayback') : t('app.mutePlayback')}
        >
          {globalMute ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
      )}
      {directory && (
        <Profiler id="Sidebar" onRender={handleSidebarProfiler}>
          <Sidebar
            onRescan={() => void controller.rescan('manual')}
            onDirectoryPicked={handleDirectoryPicked}
            onNotify={pushToast}
            onOpenSettings={() => openSettings('general')}
            onOpenDocumentation={() => setShowDocumentation(true)}
            onCloseSession={controller.closeSession}
            onFindDuplicates={() => void controller.findDuplicates()}
            onSwitchDuplicateMethod={controller.switchDuplicateMethod}
            onCheckNearMisses={() => void controller.findDuplicates({ checkAllNearMisses: true })}
            onFindPartialClips={() => void controller.findPartialClips()}
            onOpenDuplicateSettings={() => openSettings('duplicates')}
            onMarkShortVideos={() => setShowShortVideos(true)}
            collapsed={sidebarCollapsed}
            onCollapsedChange={handleSidebarCollapsedChange}
            folderPaneOpen={folderPaneOpen}
            onToggleFolderPane={handleToggleFolderPane}
            globalMute={globalMute}
            globalMuteEnabled={globalMuteEnabled && !isPrivate}
            globalMuteLabel={formatKeybind(globalMuteKeybind)}
            onToggleGlobalMute={toggleGlobalMute}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        </Profiler>
      )}
      {folderPaneVisible && (
        <FolderTree
          onClose={() => setFolderPaneOpen(false)}
          onReviewFolder={handleReviewFolder}
          onRegenerateThumbnails={(vids) => void controller.regenerateThumbnails(vids)}
        />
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
                {partialClipsMode ? (
                  <PartialClipsView
                    onFindPartialClips={() => void controller.findPartialClips()}
                    onOpenDuplicateSettings={() => openSettings('duplicates')}
                  />
                ) : (
                  <DuplicateGroupsView
                    onFindDuplicates={() => void controller.findDuplicates()}
                    onSwitchDuplicateMethod={controller.switchDuplicateMethod}
                    onOpenDuplicateSettings={() => openSettings('duplicates')}
                  />
                )}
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
                onRegenerateThumbnails={controller.regenerateThumbnails}
                onCompareVideos={(pair) => openCompare(pair[0], pair[1])}
              />
            </div>
          )}
          {reviewMode && (
            <Profiler id="ReviewMode" onRender={handleMainProfiler}>
              <ReviewMode
                keyboardBlocked={
                  showShortcutsHelp
                  || showShortVideos
                  || showDocumentation
                  || whatsNewVisible
                  || isPrivate
                  || dropModalPath !== null
                  || pendingQueueConfirm !== null
                  || deleteStagingOpen
                  || tagEditorOpen
                  || (compareSession !== null && !isPrivate)
                }
              />
            </Profiler>
          )}
          {compareSession && !isPrivate && <CompareView />}
          {isScanning && videoCount === 0 && (
            <div className="scanning-overlay">
              <div className="scanning-spinner" />
              <p>{t('app.scanningForVideos')}</p>
            </div>
          )}
          {isScanning && videoCount > 0 && (
            <div className="scanning-overlay">
              <div className="scanning-spinner" />
              <p>{t('app.scanningFolders')}</p>
            </div>
          )}
        </main>
      </Profiler>

      {/* Drag-over hint overlay */}
      {isDragOver && (
        <div className="drag-overlay">
          <div className="drag-overlay-inner">
            <span className="drag-overlay-icon">{t('app.dropFolderIcon')}</span>
            <span>{t('app.dropFolderToOpen')}</span>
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
            <p className="drop-modal-title" id="drop-modal-title">{t('app.openFolder')}</p>
            <p className="drop-modal-path" id="drop-modal-path" title={dropModalPath}>
              {dropModalPath.split(/[/\\]/).slice(-2).join(' / ')}
            </p>
            <div className="drop-modal-actions">
              <button className="btn btn-primary" autoFocus onClick={handleDropModalOpenNew}>{t('app.openAsNew')}</button>
              <button className="btn btn-ghost" onClick={handleDropModalAddSession}>{t('app.addToSession')}</button>
              <button className="btn btn-ghost" onClick={() => setDropModalPath(null)}>{t('app.cancel')}</button>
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
              {pendingQueueConfirm.runNow ? t('app.queueOrRunNowTitle') : t('app.queueActionTitle')}
            </p>
            <p className="permanent-delete-warning" id="queue-confirm-detail">
              <strong>{pendingQueueConfirm.activeLabel}</strong>{t('app.queueRunningSuffix')}{' '}
              {pendingQueueConfirm.runNow
                ? pendingQueueConfirm.action.waitForVerify
                  ? t('app.queueDetailCached', { action: describeQueuedAction(pendingQueueConfirm.action) })
                  : t('app.queueDetailParallel', { action: describeQueuedAction(pendingQueueConfirm.action) })
                : t('app.queueDetailOnly', { action: describeQueuedAction(pendingQueueConfirm.action) })}
            </p>
            <div className="drop-modal-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setPendingQueueConfirm(null)}>
                {t('app.cancel')}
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
                  {t('app.runNow')}
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={handleConfirmQueueAction}
              >
                {t('app.queueAfter')}
              </button>
            </div>
          </div>
        </div>
      )}

      <FinishActionCountdown />

      {/* Update-ready banner */}
      {updateInfo.status === 'ready' && !updateBannerDismissed && !isPrivate && (
        <div className="update-banner">
          <span>{t('app.updateReady', { version: updateInfo.version ?? '' })}</span>
          <div className="update-banner-actions">
            <button className="update-banner-btn primary" onClick={() => void window.electronAPI?.installUpdate()}>
              {t('app.updateNow')}
            </button>
            <button className="update-banner-btn" onClick={() => void handleScheduleUpdateOnExit()}>
              {t('app.installOnExit')}
            </button>
            <button className="update-banner-btn" onClick={() => void handleAskForUpdateLater()}>
              {t('app.askMeLater')}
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
