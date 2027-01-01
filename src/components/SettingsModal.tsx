import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import useStore from '../store';
import type {
  AppSettings,
  CacheLocationInfo,
  DistributionInfo,
  LegacyInstallStatus,
  LegalFileName,
  ToastInput,
  UpdateInfo,
} from '../types';
import { ALL_SHORTCUTS, findConflict, type Keybind, type KeybindSettingKey } from '../keybinds';
import { DEFAULT_KEYBINDS } from '../keybind-defaults';
import { isWindows as isWindowsPlatform } from '../utils';
import { useI18n, useT } from '../i18n';
import ModalDialog from './ModalDialog';
import {
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_TABS,
  type SettingsSearchItem,
  type SettingsTab,
} from './settings/shared';
import GeneralTab from './settings/GeneralTab';
import ViewAndReviewTab from './settings/ViewAndReviewTab';
import LibraryAndCacheTab from './settings/LibraryAndCacheTab';
import DuplicatesTab from './settings/DuplicatesTab';
import ProcessingTab from './settings/ProcessingTab';
import ShortcutsTab from './settings/ShortcutsTab';
import UpdatesTab from './settings/UpdatesTab';
import AboutTab from './settings/AboutTab';
import './Dialog.css';
import './SettingsModal.css';

export type { SettingsTab };

type SaveChangeSummary = {
  hasNextRunChanges: boolean;
  hasRestartRequiredChanges: boolean;
};

export interface SettingsModalProps {
  initialTab?: SettingsTab;
  tabRequestId?: number;
}

export default function SettingsModal({ initialTab = 'general', tabRequestId = 0 }: SettingsModalProps) {
  const t = useT();
  // Search results are matched on translated names, so they must be
  // recomputed when the language changes, not only when the query does.
  const locale = useI18n((s) => s.locale);
  const isWindows = isWindowsPlatform();
  const isOpen = useStore((s) => s.isSettingsModalOpen);
  const close = () => useStore.getState().setIsSettingsModalOpen(false);
  const globalSettings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const saveSettings = useStore((s) => s.saveSettings);
  const pushToast = useStore((s) => s.pushToast);
  const directory = useStore((s) => s.directory);
  const directories = useStore((s) => s.directories);
  const videos = useStore((s) => s.videos);
  const filteredVideos = useStore((s) => s.filteredVideos);
  const isScanning = useStore((s) => s.isScanning);

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [searchQuery, setSearchQuery] = useState('');
  const [localSettings, setLocalSettings] = useState<AppSettings>(globalSettings);
  const [appVersion, setAppVersion] = useState<string>('');
  // Collapsed by default: most people never change the codec preference.
  const [codecListOpen, setCodecListOpen] = useState(false);
  const [duplicateAdvancedOpen, setDuplicateAdvancedOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo>({ status: 'idle' });
  const [exportMessage, setExportMessage] = useState<string>('');
  const [cacheMessage, setCacheMessage] = useState<string>('');
  const [autoConcurrency, setAutoConcurrency] = useState<number | null>(null);
  const [distributionInfo, setDistributionInfo] = useState<DistributionInfo | null>(null);
  const [cacheLocationInfo, setCacheLocationInfo] = useState<CacheLocationInfo | null>(null);
  const [legacyInstall, setLegacyInstall] = useState<LegacyInstallStatus | null>(null);
  const appVersionLabel = __APP_VERSION__ || appVersion || '...';

  const openExternal = (url: string) => {
    void window.electronAPI?.openExternalUrl(url).catch((err) => {
      console.warn('[settings] Failed to open external URL:', err);
    });
  };

  const openLegalFile = (name: LegalFileName) => {
    void window.electronAPI?.openLegalFile(name).then((opened) => {
      if (!opened) console.warn(`[settings] Bundled ${name} file is not available.`);
    }).catch((err) => {
      console.warn('[settings] Failed to open bundled legal file:', err);
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    setLocalSettings(useStore.getState().settings);
    if (window.electronAPI?.getAppVersion) {
      window.electronAPI.getAppVersion().then(setAppVersion);
    }
    setExportMessage('');
    setCacheMessage('');
    setSearchQuery('');
    void window.electronAPI?.getDistributionInfo?.().then(setDistributionInfo).catch(() => setDistributionInfo(null));
    void window.electronAPI?.getCacheLocationInfo?.().then(setCacheLocationInfo).catch(() => setCacheLocationInfo(null));
    void window.electronAPI?.getLegacyInstallStatus?.().then(setLegacyInstall).catch(() => setLegacyInstall(null));
  }, [isOpen, globalSettings]);

  useEffect(() => {
    if (!isOpen || !window.electronAPI?.getAutoConcurrency) return;
    window.electronAPI.getAutoConcurrency(localSettings).then(setAutoConcurrency).catch(() => setAutoConcurrency(null));
  }, [isOpen, localSettings]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSearchQuery('');
    }
  }, [isOpen, initialTab, tabRequestId]);

  useEffect(() => {
    if (activeTab !== 'general') {
      setExportMessage('');
    }
  }, [activeTab]);

  useEffect(() => {
    if (!window.electronAPI?.onUpdateStatus) return;
    return window.electronAPI.onUpdateStatus((info) => setUpdateInfo(info));
  }, []);

  const isSearching = searchQuery.trim().length > 0;

  useEffect(() => {
    if (!isOpen || !isSearching) return;
    const handleEscapeClearSearch = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.shiftKey) return;
      if (document.body.getAttribute('data-capturing-keybind') === 'true') return;
      const surfaces = document.querySelectorAll('.modal-dialog-surface');
      const topSurface = surfaces[surfaces.length - 1];
      if (topSurface && !topSurface.classList.contains('settings-window')) return;
      event.preventDefault();
      event.stopPropagation();
      setSearchQuery('');
    };
    window.addEventListener('keydown', handleEscapeClearSearch, true);
    return () => window.removeEventListener('keydown', handleEscapeClearSearch, true);
  }, [isOpen, isSearching]);

  const searchMatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    return SETTINGS_SEARCH_ITEMS.filter((item) => (
      (item.labelKey ? t(item.labelKey) : item.labelText ?? '').toLowerCase().includes(query)
      || (item.sectionKey ? t(item.sectionKey) : item.sectionText ?? '').toLowerCase().includes(query)
      || t(item.tabLabelKey).toLowerCase().includes(query)
      || item.keywords.toLowerCase().includes(query)
    ));
  }, [searchQuery, locale, t]);

  if (!isOpen) return null;

  const handleChange = (key: keyof AppSettings, val: unknown) => {
    setLocalSettings((prev) => ({ ...prev, [key]: val }));
  };

  const handleFeatureChange = (key: keyof AppSettings['features'], val: boolean) => {
    setLocalSettings((prev) => ({
      ...prev,
      features: {
        ...prev.features,
        [key]: val,
      },
    }));
  };

  const handleDuplicateChange = (key: keyof AppSettings['duplicates'], val: unknown) => {
    setLocalSettings((prev) => ({
      ...prev,
      duplicates: {
        ...prev.duplicates,
        [key]: val,
      },
    }));
  };

  const handleDuplicatesPatch = (updater: (prev: AppSettings['duplicates']) => AppSettings['duplicates']) => {
    setLocalSettings((prev) => ({
      ...prev,
      duplicates: updater(prev.duplicates),
    }));
  };

  const handleCacheLocationChange = async (val: string) => {
    if (val === 'distributed') {
      const confirmed = await window.electronAPI.confirmDistributedMode();
      if (!confirmed) return;
    }
    handleChange('cacheLocation', val);
  };

  const handleKeybind = (id: KeybindSettingKey, bind: Keybind) => {
    setLocalSettings((prev) => ({ ...prev, [id]: bind }));
  };

  const resetKeybinds = () => {
    setLocalSettings((prev) => ({ ...prev, ...DEFAULT_KEYBINDS }));
  };

  const countKeybindConflicts = (settings: AppSettings) => {
    const binds = Object.fromEntries(
      ALL_SHORTCUTS.map((s) => [s.id, (settings[s.id] ?? DEFAULT_KEYBINDS[s.id]) as Keybind]),
    ) as Record<KeybindSettingKey, Keybind>;
    return ALL_SHORTCUTS.filter((shortcut) => (
      Boolean(findConflict(shortcut.id, binds[shortcut.id], binds))
    )).length;
  };

  const cacheSettingsChanged = (a: AppSettings, b: AppSettings) => (
    a.cacheLocation !== b.cacheLocation ||
    (a.centralCachePath || null) !== (b.centralCachePath || null) ||
    JSON.stringify(a.perDriveCachePaths || {}) !== JSON.stringify(b.perDriveCachePaths || {})
  );

  const summarizeSaveChanges = (before: AppSettings, after: AppSettings): SaveChangeSummary => {
    const hasProcessingChanges =
      before.thumbsPerVideo !== after.thumbsPerVideo ||
      before.skipIntroDelaySecs !== after.skipIntroDelaySecs ||
      before.singleThumbnailBelowSecs !== after.singleThumbnailBelowSecs ||
      before.maxConcurrent !== after.maxConcurrent ||
      before.cpuThreadsLimited !== after.cpuThreadsLimited ||
      before.hardwareAccel !== after.hardwareAccel;

    const hasDuplicateRunChanges =
      JSON.stringify(before.duplicates) !== JSON.stringify(after.duplicates);

    const hasCacheChanges = cacheSettingsChanged(before, after);
    const hasCacheMaintenanceChanges =
      before.autoPruneMissingSubfolderCache !== after.autoPruneMissingSubfolderCache ||
      before.removeEmptyFoldersAfterDelete !== after.removeEmptyFoldersAfterDelete ||
      before.followLinks !== after.followLinks;
    const hasRestartRequiredChanges = before.autoUpdates !== after.autoUpdates;

    return {
      hasNextRunChanges: hasProcessingChanges || hasDuplicateRunChanges || hasCacheChanges || hasCacheMaintenanceChanges,
      hasRestartRequiredChanges,
    };
  };

  const handleSave = async () => {
    if (countKeybindConflicts(localSettings) > 0) {
      pushToast({
        title: t('settings.toast.shortcutConflictTitle'),
        detail: t('settings.toast.shortcutConflictDetail'),
        kind: 'warning',
      });
      return;
    }
    let cacheToast: ToastInput | null = null;
    const changeSummary = summarizeSaveChanges(globalSettings, localSettings);
    const thumbnailVideoCount = videos.filter((video) => (video.thumbnails?.length ?? 0) > 0).length;
    if (
      localSettings.thumbsPerVideo > globalSettings.thumbsPerVideo &&
      thumbnailVideoCount > 0 &&
      window.electronAPI?.confirmThumbnailRebuild
    ) {
      const confirmed = await window.electronAPI.confirmThumbnailRebuild(
        globalSettings.thumbsPerVideo,
        localSettings.thumbsPerVideo,
        thumbnailVideoCount,
      );
      if (!confirmed) return;
    }
    if (window.electronAPI?.migrateCacheSettings && cacheSettingsChanged(globalSettings, localSettings)) {
      setCacheMessage(t('settings.cache.preparingMigration'));
      const result = await window.electronAPI.migrateCacheSettings(globalSettings, localSettings, directories);
      if (result.status === 'cancelled') {
        setCacheMessage(t('settings.cache.migrationCancelledMessage'));
        pushToast({
          title: t('settings.toast.cacheMigrationCancelledTitle'),
          detail: t('settings.toast.preferencesNotSavedDetail'),
          kind: 'info',
        });
        return;
      }
      if (result.status === 'error') {
        setCacheMessage(result.errors[0] || t('settings.cache.migrationFailed'));
        pushToast({
          title: t('settings.cache.migrationFailed'),
          detail: (result.errors[0] || t('settings.toast.noCacheFilesMoved')).slice(0, 120),
          kind: 'error',
        });
        return;
      }
      if (result.status === 'partial') {
        setCacheMessage(t('settings.cache.migrationPartialMessage', { count: result.errors.length }));
        pushToast({
          title: t('settings.toast.cacheMigrationPartialTitle'),
          detail: t(result.errors.length === 1 ? 'settings.toast.cacheMigrationPartialDetailOne' : 'settings.toast.cacheMigrationPartialDetailOther', { moved: result.migrated, count: result.errors.length }),
          kind: 'warning',
        });
        return;
      } else if (result.status === 'migrated') {
        const deferred = result.deferred ?? 0;
        cacheToast = {
          title: t('settings.toast.cacheMigratedTitle'),
          detail: `${t(result.migrated === 1 ? 'settings.toast.cacheFoldersMovedOne' : 'settings.toast.cacheFoldersMovedOther', { count: result.migrated })}${deferred > 0 ? t(deferred === 1 ? 'settings.toast.cacheFoldersDeferredSuffixOne' : 'settings.toast.cacheFoldersDeferredSuffixOther', { count: deferred }) : ''}`,
          kind: deferred > 0 ? 'warning' : 'success',
        };
      } else if (result.status === 'fresh') {
        cacheToast = {
          title: t('settings.toast.cacheResetTitle'),
          detail: t('settings.toast.cacheResetDetail'),
          kind: 'warning',
        };
      } else if (result.status === 'no-cache') {
        cacheToast = {
          title: t('settings.toast.cacheLocationSavedTitle'),
          detail: t('settings.toast.cacheLocationSavedDetail'),
          kind: 'success',
        };
      }
    }
    try {
      const normalizedCustomEnd = Math.max(5, Math.min(100, Math.round(localSettings.duplicates.customEndPercent)));
      const normalizedCustomStart = Math.max(
        0,
        Math.min(Math.round(localSettings.duplicates.customStartPercent), normalizedCustomEnd - 5),
      );
      const settingsToSave: AppSettings =
        normalizedCustomStart === localSettings.duplicates.customStartPercent
        && normalizedCustomEnd === localSettings.duplicates.customEndPercent
          ? localSettings
          : {
            ...localSettings,
            duplicates: {
              ...localSettings.duplicates,
              customStartPercent: normalizedCustomStart,
              customEndPercent: normalizedCustomEnd,
            },
          };
      // Tags are saved as soon as they change, here or anywhere else, so this window's copy may be old.
      const { tags, tagTombstones, tagMerges } = useStore.getState().settings;
      updateSettings({ ...settingsToSave, tags, tagTombstones, tagMerges });
      await saveSettings();
      close();
      if (cacheToast) pushToast(cacheToast);
      const detail = t(changeSummary.hasRestartRequiredChanges
        ? (changeSummary.hasNextRunChanges
          ? 'settings.toast.savedDetailRestartAndNextRun'
          : 'settings.toast.savedDetailRestart')
        : (changeSummary.hasNextRunChanges
          ? 'settings.toast.savedDetailNextRun'
          : 'settings.toast.savedDetailNow'));
      pushToast({
        title: t('settings.toast.preferencesSavedTitle'),
        detail,
        kind: 'success',
        dedupeKey: 'preferences-saved',
      });
    } catch (err) {
      console.error('Failed to save preferences:', err);
      pushToast({
        title: t('settings.toast.preferencesNotSavedTitle'),
        detail: t('settings.toast.preferencesNotSavedErrorDetail'),
        kind: 'error',
      });
    }
  };

  const handleExportReport = async () => {
    if (!window.electronAPI || !directory || videos.length === 0 || isScanning) return;

    const scope = await window.electronAPI.chooseReportScope();
    if (!scope) {
      setExportMessage(t('settings.export.cancelled'));
      return;
    }

    const payload = scope === 'filtered' ? filteredVideos : videos;
    if (payload.length === 0) {
      setExportMessage(t(scope === 'filtered' ? 'settings.export.noFilteredVideos' : 'settings.export.noVideos'));
      return;
    }

    const result = await window.electronAPI.exportReport(payload, directories.length > 0 ? directories : [directory]);
    if (result === 'saved') {
      setExportMessage(t(scope === 'filtered' ? 'settings.export.exportedFilteredReport' : 'settings.export.exportedAllReport', { count: payload.length }));
    } else if (result === 'cancelled') {
      setExportMessage(t('settings.export.cancelled'));
    } else {
      setExportMessage(t('settings.export.failed'));
    }
  };

  const currentBinds = Object.fromEntries(
    ALL_SHORTCUTS.map((s) => [s.id, (localSettings[s.id] ?? DEFAULT_KEYBINDS[s.id]) as Keybind]),
  ) as Record<KeybindSettingKey, Keybind>;
  const keybindConflictCount = countKeybindConflicts(localSettings);

  const currentDriveKey = directory
    ? directory.match(/^[a-zA-Z]:/)?.[0].toUpperCase()
    : null;

  const handleChooseCacheFolder = async (setting: 'centralCachePath' | 'perDriveCachePaths') => {
    const dir = await window.electronAPI?.selectDirectory();
    if (!dir) return;
    const result = await window.electronAPI?.validateCacheLocation(
      dir,
      setting === 'perDriveCachePaths' ? currentDriveKey : null,
    );
    if (!result?.ok) {
      setCacheMessage(result?.error ? t('settings.cache.cannotUseFolder', { error: result.error }) : t('settings.cache.cannotWriteFolder'));
      return;
    }
    if (setting === 'centralCachePath') {
      handleChange('centralCachePath', dir);
      setCacheMessage(t('settings.cache.selectedFolder', { path: dir }));
      return;
    }
    if (!currentDriveKey) {
      setCacheMessage(t('settings.cache.openFolderFirstForDrive'));
      return;
    }
    handleChange('perDriveCachePaths', {
      ...localSettings.perDriveCachePaths,
      [currentDriveKey]: dir,
    });
    setCacheMessage('');
  };

  const handleOpenCache = async (cachePath: string) => {
    const opened = await window.electronAPI?.openCacheFolder?.(cachePath);
    setCacheMessage(t(opened ? 'settings.cache.openedFolder' : 'settings.cache.folderUnavailable'));
  };

  const handleCopyCachePath = async (cachePath: string) => {
    const copied = await window.electronAPI?.copyCachePath?.(cachePath);
    setCacheMessage(t(copied ? 'settings.cache.pathCopied' : 'settings.cache.pathCopyFailed'));
  };

  const handleUseDefaultCentralCache = () => {
    handleChange('centralCachePath', null);
    setCacheMessage(t('settings.cache.defaultSelected'));
  };

  const activeCacheLocations = cacheLocationInfo?.mode === localSettings.cacheLocation
    ? cacheLocationInfo.locations
    : [];

  const selectTab = (tab: SettingsTab) => {
    setActiveTab(tab);
    setSearchQuery('');
  };

  const selectSearchItem = (item: SettingsSearchItem) => {
    setActiveTab(item.tab);
    setSearchQuery('');
    if (item.tab === 'duplicates' && item.sectionKey === 'settings.duplicates.advanced') {
      setDuplicateAdvancedOpen(true);
    }
  };

  return (
    <ModalDialog
      open={isOpen}
      onClose={close}
      ariaLabelledBy="settings-dialog-title"
      backdropClassName="dialog-overlay settings-overlay"
      className="dialog-window settings-window"
      closeOnBackdrop={false}
      closeOnEscape={!isSearching}
      scopeId="settings"
    >
      <div className="dialog-header settings-dialog-header">
        <h2 id="settings-dialog-title">{t('settings.modal.title')}</h2>
        <div className="settings-search-box">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            className="settings-search-input"
            placeholder={t('settings.modal.searchSettings')}
            aria-label={t('settings.modal.searchSettings')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <button className="dialog-close-btn" onClick={close} title={t('settings.modal.closeWithoutSaving')} aria-label={t('settings.modal.closeWithoutSaving')}>
          <X size={20} />
        </button>
      </div>

      <div className="settings-body">
        <div className="settings-sidebar">
          {SETTINGS_TABS.map((tab) => (
            <button key={tab.id} className={`tab-btn ${!isSearching && activeTab === tab.id ? 'active' : ''}`} onClick={() => selectTab(tab.id)}>
              {t(tab.labelKey)}
            </button>
          ))}
          <button className={`tab-btn ${!isSearching && activeTab === 'updates' ? 'active' : ''}`} onClick={() => selectTab('updates')}>
            {t('settings.tab.updates')}
            {(updateInfo.status === 'ready' || updateInfo.status === 'scheduled' || updateInfo.status === 'deferred') && <span className="update-dot" />}
          </button>
          <button className={`tab-btn ${!isSearching && activeTab === 'about' ? 'active' : ''}`} onClick={() => selectTab('about')}>{t('settings.tab.about')}</button>
        </div>

        <div className="settings-content">
          {isSearching ? (
            <div className="settings-form settings-search-results">
              <div className="settings-search-summary">
                <span>
                  {searchMatches.length === 0
                    ? t('settings.modal.noSearchMatches', { query: searchQuery.trim() })
                    : t(searchMatches.length === 1 ? 'settings.modal.matchingSettingsOne' : 'settings.modal.matchingSettingsOther', { count: searchMatches.length })}
                </span>
                <button type="button" className="duplicates-clear-btn" onClick={() => setSearchQuery('')}>
                  {t('settings.modal.clearSearch')}
                </button>
              </div>
              {searchMatches.map((item, idx) => (
                <button
                  key={`${item.tab}-${item.labelKey ?? item.labelText}-${idx}`}
                  type="button"
                  className="settings-search-hit"
                  onClick={() => selectSearchItem(item)}
                >
                  <div className="settings-search-hit-text">
                    <strong>{item.labelKey ? t(item.labelKey) : item.labelText}</strong>
                    <span>{t(item.tabLabelKey)} · {item.sectionKey ? t(item.sectionKey) : item.sectionText}</span>
                  </div>
                  <span className="settings-search-jump">{t('settings.modal.openTab')}</span>
                </button>
              ))}
            </div>
          ) : (
            <>
              {activeTab === 'general' && (
                <GeneralTab
                  localSettings={localSettings}
                  onChange={handleChange}
                  onExportReport={handleExportReport}
                  exportMessage={exportMessage}
                  canExport={Boolean(directory) && videos.length > 0 && !isScanning}
                />
              )}

              {activeTab === 'view' && (
                <ViewAndReviewTab
                  localSettings={localSettings}
                  onChange={handleChange}
                  onFeatureChange={handleFeatureChange}
                />
              )}

              {activeTab === 'duplicates' && (
                <DuplicatesTab
                  localSettings={localSettings}
                  codecListOpen={codecListOpen}
                  setCodecListOpen={setCodecListOpen}
                  duplicateAdvancedOpen={duplicateAdvancedOpen}
                  setDuplicateAdvancedOpen={setDuplicateAdvancedOpen}
                  onDuplicateChange={handleDuplicateChange}
                  onDuplicatesPatch={handleDuplicatesPatch}
                />
              )}

              {activeTab === 'library' && (
                <LibraryAndCacheTab
                  localSettings={localSettings}
                  globalSettings={globalSettings}
                  isWindows={isWindows}
                  currentDriveKey={currentDriveKey}
                  activeCacheLocations={activeCacheLocations}
                  cacheMessage={cacheMessage}
                  onChange={handleChange}
                  onCacheLocationChange={handleCacheLocationChange}
                  onChooseCacheFolder={handleChooseCacheFolder}
                  onUseDefaultCentralCache={handleUseDefaultCentralCache}
                  onOpenCache={handleOpenCache}
                  onCopyCachePath={handleCopyCachePath}
                />
              )}

              {activeTab === 'processing' && (
                <ProcessingTab
                  localSettings={localSettings}
                  autoConcurrency={autoConcurrency}
                  onChange={handleChange}
                />
              )}

              {activeTab === 'shortcuts' && (
                <ShortcutsTab
                  localSettings={localSettings}
                  currentBinds={currentBinds}
                  onKeybind={handleKeybind}
                  onResetKeybinds={resetKeybinds}
                />
              )}

              {activeTab === 'updates' && (
                <UpdatesTab
                  localSettings={localSettings}
                  appVersionLabel={appVersionLabel}
                  distributionInfo={distributionInfo}
                  updateInfo={updateInfo}
                  onChange={handleChange}
                />
              )}

              {activeTab === 'about' && (
                <AboutTab
                  appVersionLabel={appVersionLabel}
                  legacyInstall={legacyInstall}
                  onOpenExternal={openExternal}
                  onOpenLegalFile={openLegalFile}
                />
              )}
            </>
          )}
        </div>
      </div>

      <div className="settings-footer">
        <span className="help-text settings-footer-note">{t('settings.modal.footerNote')}</span>
        <button className="btn-cancel" onClick={close}>{t('settings.modal.cancel')}</button>
        <button className="btn-save" onClick={handleSave} disabled={keybindConflictCount > 0}>{t('settings.modal.savePreferences')}</button>
      </div>
    </ModalDialog>
  );
}
