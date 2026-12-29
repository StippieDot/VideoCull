import { describeUncheckedNearMisses, type DuplicateRunInfo } from '../duplicateResultsPersistence';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePartialClipCards } from './PartialClipsView';
import { reclaimableBytes } from './locationMenus';
import type { ColorTheme, DuplicateSortField, PartialClipKind, PartialClipSortField, RecentSession, StatusFilter, ToastInput, ToastKind, Video } from '../types';
import useStore, { DEFAULT_PARTIAL_CLIP_KINDS, DUPLICATE_METHOD_NAMES, hasActiveFilters, otherDuplicateMethod } from '../store';
import { hasSubfoldersOrMultipleRoots } from '../folderTree';
import { isPartialClipsRunning, queuedActionKey } from '../actionQueue';
import { beginDevInteraction } from '../perf-dev';
import { usePersistedFlag } from '../hooks/usePersistedFlag';
import useRecentSessions from '../hooks/useRecentSessions';
import { sameSessionFolders, sessionKey } from '../sessions';
import { snapBytes, snapSeconds } from './rangeScale';
import RangeSlider from './RangeSlider';
import SidebarTags from './SidebarTags';
import { formatKeybind } from '../keybinds';
import { DEFAULT_KEYBINDS } from '../keybind-defaults';
import { runAppCommand } from '../appCommands';
import { formatSize, formatRecentPath, modKeyName, RESOLUTION_BUCKETS } from '../utils';
import AppMenu, { type AppMenuItem } from './AppMenu';
import ContextMenu from './ContextMenu';
import { PRODUCT } from '../product';
import videoCullLogo from '../assets/videocull-logo.png';
import {
  FolderOpen, Folder, FolderTree as FolderTreeIcon, RefreshCw, Play, Trash2, Filter,
  ArrowUpDown, X, Settings, ChevronDown,
  Heart, Star, AlertTriangle, Volume2, VolumeX, CopyCheck, Grid3X3, List, CircleHelp, Moon, Sun, History, FolderPlus, FolderMinus,
  Search, SlidersHorizontal, ListChecks, PanelLeftClose, PanelLeftOpen, Library, Scissors, Layers, Clock, Check, Tag
} from 'lucide-react';
import { currentLocale, formatNumber, t as translate, useI18n, useT, type MessageKey } from '../i18n';
import './Sidebar.css';

interface SidebarProps {
  onRescan: () => void;
  onDirectoryPicked: (path: string) => void;
  onNotify: (toast: ToastInput | string, kind?: ToastKind) => void;
  onOpenSettings: () => void;
  onCloseSession: () => void;
  onFindDuplicates: () => void;
  /** Finds duplicates again with the other comparison method, which becomes the setting. */
  onSwitchDuplicateMethod: () => void;
  /** Finds duplicates again and double-checks every near miss, without the per-run limit. */
  onCheckNearMisses: () => void;
  /** Reads the sound of every video once and finds videos that contain part of another. */
  onFindPartialClips: () => void;
  onOpenDuplicateSettings: () => void;
  /** Opens the dialog that marks the short videos of the current view for deletion. */
  onMarkShortVideos: () => void;
  onOpenDocumentation: () => void;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  folderPaneOpen?: boolean;
  onToggleFolderPane?: () => void;
  globalMute: boolean;
  globalMuteEnabled: boolean;
  globalMuteLabel: string;
  onToggleGlobalMute: () => void;
  theme: ColorTheme;
  onToggleTheme: () => void;
}

/** The last part of a path; a drive root keeps its letter. */
function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** How strongly the size and duration tracks favour small values; see rangeScale. */
const SIZE_CURVE = 2.5;
const DURATION_CURVE = 2;
const BYTE_UNITS = [1, 1024, 1024 ** 2, 1024 ** 3, 1024 ** 4];

function roundUpNice(value: number): number {
  if (value <= 0) return 0;
  let step = 1;
  if (value > 500) step = 100;
  else if (value > 100) step = 50;
  else if (value > 50) step = 10;
  else if (value > 10) step = 5;
  return Math.ceil(value / step) * step;
}

function roundUpSizeBytes(bytes: number): number {
  if (bytes <= 0) return 0;
  const unitIndex = Math.min(
    BYTE_UNITS.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const roundedValue = roundUpNice(bytes / BYTE_UNITS[unitIndex]);
  if (roundedValue >= 1000 && unitIndex < BYTE_UNITS.length - 1) {
    return BYTE_UNITS[unitIndex + 1];
  }
  return Math.ceil(roundedValue * BYTE_UNITS[unitIndex]);
}

function roundUpDurationSeconds(seconds: number): number {
  if (seconds <= 0) return 0;
  if (seconds <= 60) return Math.ceil(seconds / 5) * 5;
  if (seconds <= 5 * 60) return Math.ceil(seconds / 15) * 15;
  if (seconds <= 60 * 60) return Math.ceil(seconds / (5 * 60)) * 5 * 60;
  if (seconds <= 3 * 60 * 60) return Math.ceil(seconds / (15 * 60)) * 15 * 60;
  if (seconds <= 12 * 60 * 60) return Math.ceil(seconds / (30 * 60)) * 30 * 60;
  return Math.ceil(seconds / (60 * 60)) * 60 * 60;
}

function formatSliderSize(bytes: number): string {
  return formatSize(bytes).replace('.0 ', ' ');
}

/** The partial clip kinds, named as the cards' badges name them. */
const PARTIAL_KIND_PILLS: { kind: PartialClipKind; labelKey: MessageKey; titleKey: MessageKey }[] = [
  { kind: 'sameVideo', labelKey: 'sidebar.partialKindSameVideo', titleKey: 'sidebar.partialKindSameVideoTitle' },
  { kind: 'excerpt', labelKey: 'sidebar.partialKindFullyInside', titleKey: 'sidebar.partialKindFullyInsideTitle' },
  { kind: 'contains', labelKey: 'sidebar.partialKindShares', titleKey: 'sidebar.partialKindSharesTitle' },
  { kind: 'sameSound', labelKey: 'sidebar.partialKindSameSound', titleKey: 'sidebar.partialKindSameSoundTitle' },
];

function SidebarDuplicateSection({
  onFindDuplicates,
  onSwitchDuplicateMethod,
  onCheckNearMisses,
  onFindPartialClips,
  onOpenDuplicateSettings,
  partialCards,
}: Pick<SidebarProps, 'onFindDuplicates' | 'onSwitchDuplicateMethod' | 'onCheckNearMisses' | 'onFindPartialClips' | 'onOpenDuplicateSettings'> & {
  partialCards: ReturnType<typeof usePartialClipCards>;
}) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const partialClips = useStore((s) => s.partialClips);
  const partialClipsCommonSound = useStore((s) => s.partialClipsCommonSound);
  const partialClipsMode = useStore((s) => s.partialClipsMode);
  const setPartialClipsMode = useStore((s) => s.setPartialClipsMode);
  const partialClipsEnabled = useStore((s) => s.settings.duplicates.partialClips !== 'off');
  const otherMethod = useStore(otherDuplicateMethod);
  const duplicateSettings = useStore((s) => s.settings.duplicates);
  const statsTotal = useStore((s) => s.stats.total);
  const videoCount = useStore((s) => s.videos.length);
  const duplicateCount = useStore((s) => s.sidebarAggregates.duplicateCount);
  const duplicateGroupCount = useStore((s) => s.duplicateGroups.length);
  const duplicateGroupsMode = useStore((s) => s.duplicateGroupsMode);
  const setDuplicateGroupsMode = useStore((s) => s.setDuplicateGroupsMode);
  const duplicateRun = useStore((s) => s.duplicateRun);
  const duplicateViewMode = useStore((s) => s.duplicateViewMode);
  const setDuplicateViewMode = useStore((s) => s.setDuplicateViewMode);
  const duplicatePathFilter = useStore((s) => s.duplicatePathFilter);
  const setDuplicatePathFilter = useStore((s) => s.setDuplicatePathFilter);
  const duplicateMinSimilarity = useStore((s) => s.duplicateMinSimilarity);
  const setDuplicateMinSimilarity = useStore((s) => s.setDuplicateMinSimilarity);
  const duplicateSortBy = useStore((s) => s.duplicateSortBy);
  const setDuplicateSortBy = useStore((s) => s.setDuplicateSortBy);
  const duplicateSortOrder = useStore((s) => s.duplicateSortOrder);
  const setDuplicateSortOrder = useStore((s) => s.setDuplicateSortOrder);
  const partialClipSortBy = useStore((s) => s.partialClipSortBy);
  const setPartialClipSortBy = useStore((s) => s.setPartialClipSortBy);
  const partialClipSortOrder = useStore((s) => s.partialClipSortOrder);
  const setPartialClipSortOrder = useStore((s) => s.setPartialClipSortOrder);
  const clearDuplicateListFilters = useStore((s) => s.clearDuplicateListFilters);
  const isFindingDuplicates = useStore((s) => s.isFindingDuplicates);
  const duplicateGroups = useStore((s) => s.duplicateGroups);
  const duplicateStage = useStore((s) => s.duplicateProgress?.stage ?? null);
  const findingPartialClips = isPartialClipsRunning(isFindingDuplicates, duplicateStage);
  const queuedActions = useStore((s) => s.queuedActions);
  const videos = useStore((s) => s.videos);
  const partialClipKinds = useStore((s) => s.partialClipKinds);
  const togglePartialClipKind = useStore((s) => s.togglePartialClipKind);
  // Counted as the list shows them: one card per set of related videos, after the filters.
  const { matching: partialMatching, shown: partialShown, suggestKeepers, sortBy: partialSortShown } = partialCards;
  const partialEntryCount = partialShown.length;
  const summaryStats = useMemo(() => {
    if (partialClipsMode) {
      const clipVideoCount = new Set(partialShown.flatMap((card) => card.lanes.map((lane) => lane.video.id))).size;
      const free = partialShown.reduce((sum, card) => sum + card.freeBytes, 0);
      return [
        { label: t(partialEntryCount === 1 ? 'sidebar.entryOne' : 'sidebar.entryOther'), value: formatNumber(partialEntryCount) },
        { label: t('sidebar.videos'), value: formatNumber(clipVideoCount) },
        ...(suggestKeepers
          ? [{ label: t('sidebar.toFree'), value: formatSize(free), title: t('sidebar.toFreePartialTitle') }]
          : []),
      ];
    }
    const reclaim = reclaimableBytes(duplicateGroups, new Map(videos.map((video) => [video.id, video])));
    return [
      { label: t(duplicateGroupCount === 1 ? 'sidebar.groupOne' : 'sidebar.groupOther'), value: formatNumber(duplicateGroupCount) },
      { label: t('sidebar.videos'), value: formatNumber(duplicateCount) },
      { label: t('sidebar.toFree'), value: formatSize(reclaim), title: t('sidebar.toFreeGroupsTitle') },
    ];
  }, [duplicateCount, duplicateGroupCount, duplicateGroups, locale, partialClipsMode, partialEntryCount, partialShown, suggestKeepers, t, videos]);

  if (statsTotal <= 0 || !duplicateGroupsMode) return null;

  // Each run button stays clickable while another job runs so the user can queue it; only its own active run disables it.
  const findingDuplicates = isFindingDuplicates && !findingPartialClips;
  const queuedKeys = new Set(queuedActions.map((action) => queuedActionKey(action)));
  const queuedDuplicates = queuedKeys.has('find-duplicates');
  const queuedNearMisses = queuedKeys.has('find-duplicates:near-misses');
  const queuedPartialClips = queuedKeys.has('find-partial-clips');
  const queuedOtherMethod = queuedKeys.has(`switch-duplicate-method:${otherMethod}`);
  const partialClipsLabel = findingPartialClips ? t('sidebar.findingPartialClips') : queuedPartialClips ? t('sidebar.queuedFindPartialClips') : t('sidebar.findPartialClips');
  const duplicateActionLabel = findingDuplicates
    ? t('sidebar.findingDuplicates')
    : queuedDuplicates
      ? t('sidebar.queuedRunAgain')
      : (duplicateRun || duplicateGroupCount > 0 ? t('sidebar.runAgain') : t('sidebar.findDuplicates'));
  const tooFewVideos = videoCount < 2;
  const duplicateDisabled = tooFewVideos || findingDuplicates;
  const partialClipsDisabled = tooFewVideos || findingPartialClips;
  const duplicateDisabledTitle = tooFewVideos
    ? t('sidebar.needsTwoVideos')
    : t('sidebar.findWholeDuplicatesTitle');
  const duplicateListFiltersActive = duplicatePathFilter.trim() !== '' || (partialClipsMode
    ? partialClipSortBy !== 'sharedLength' || partialClipSortOrder !== 'desc'
      || (Object.keys(DEFAULT_PARTIAL_CLIP_KINDS) as PartialClipKind[]).some((kind) => partialClipKinds[kind] !== DEFAULT_PARTIAL_CLIP_KINDS[kind])
    : duplicateMinSimilarity > 0 || duplicateSortBy !== 'similarity' || duplicateSortOrder !== 'desc');
  const sortOrder = partialClipsMode ? partialClipSortOrder : duplicateSortOrder;
  const toggleSortOrder = () => {
    beginDevInteraction('duplicates.sort');
    const next = sortOrder === 'asc' ? 'desc' : 'asc';
    if (partialClipsMode) setPartialClipSortOrder(next);
    else setDuplicateSortOrder(next);
  };

  if (!duplicateSettings.enabled) {
    return (
      <section className="sidebar-section sidebar-duplicate-mode-section">
        <h3 className="sidebar-section-title">
          <CopyCheck size={14} /> {t('sidebar.duplicates')}
        </h3>
        <p className="help-text">{t('sidebar.duplicateDetectionDisabled')}</p>
        <button className="btn btn-outline sidebar-wide-action" onClick={() => { setPartialClipsMode(false); setDuplicateGroupsMode(false); }}>
          {t('sidebar.backToGrid')}
        </button>
        <button className="btn btn-outline sidebar-wide-action" onClick={onOpenDuplicateSettings}>
          <Settings size={14} />
          {t('sidebar.duplicateSettings')}
        </button>
      </section>
    );
  }

  return (
    <section className="sidebar-section sidebar-duplicate-mode-section">
      <div className="duplicate-sidebar-title-row">
        <h3 className="sidebar-section-title">
          {partialClipsMode ? <Scissors size={14} /> : <CopyCheck size={14} />}
          {partialClipsMode ? t('sidebar.partialClips') : t('sidebar.duplicates')}
        </h3>
        {/* Sliders, not a gear: the footer's gear opens all preferences. */}
        <button type="button" className="sidebar-icon-btn" onClick={onOpenDuplicateSettings} aria-label={t('sidebar.duplicateSettings')} title={t('sidebar.duplicateSettings')}>
          <SlidersHorizontal size={15} />
        </button>
      </div>

      <div className="duplicate-mode-summary">
        <div className="duplicate-summary-stats">
          {summaryStats.map((stat) => (
            <div key={stat.label} className="duplicate-summary-stat" title={stat.title}>
              <span className="stat-value">{stat.value}</span>
              <span className="stat-label">{stat.label}</span>
            </div>
          ))}
        </div>
        {/* The date is the duplicate run's; partial clips are searched separately, later. */}
        {duplicateRun?.restored && !partialClipsMode && (
          <p className="duplicate-summary-caption">
            <History size={12} aria-hidden="true" />
            {describeRestoredRun(duplicateRun, videoCount)}
          </p>
        )}
      </div>

      {!partialClipsMode && (
      <div className="duplicate-sidebar-view-toggle" role="tablist" aria-label={t('sidebar.duplicateViewMode')}>
        <button
          type="button"
          className={duplicateViewMode === 'rows' ? 'active' : ''}
          onClick={() => setDuplicateViewMode('rows')}
          aria-pressed={duplicateViewMode === 'rows'}
        >
          <List size={14} />
          {t('sidebar.rows')}
        </button>
        <button
          type="button"
          className={duplicateViewMode === 'gallery' ? 'active' : ''}
          onClick={() => setDuplicateViewMode('gallery')}
          aria-pressed={duplicateViewMode === 'gallery'}
        >
          <Grid3X3 size={14} />
          {t('sidebar.gallery')}
        </button>
      </div>
      )}

      <div className="duplicate-sidebar-controls">
        <div className="duplicate-sidebar-heading-row">
          <span className="sidebar-section-title">{t('sidebar.filterAndSort')}</span>
          {duplicateListFiltersActive && (
            <button
              type="button"
              className="filter-reset-btn"
              onClick={clearDuplicateListFilters}
              title={t('sidebar.resetDuplicateFilters')}
              aria-label={t('sidebar.resetDuplicateFilters')}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <label className="duplicate-sidebar-search">
          <Search size={13} aria-hidden="true" />
          <input
            type="text"
            aria-label={t('sidebar.pathContains')}
            value={duplicatePathFilter}
            onChange={(e) => setDuplicatePathFilter(e.target.value)}
            placeholder={t('sidebar.filterByFolderOrFilename')}
          />
        </label>

        {partialClipsMode && (
          <div className="filter-pills filter-pills-extra" role="group" aria-label={t('sidebar.showEntries')}>
            {PARTIAL_KIND_PILLS.map(({ kind, labelKey, titleKey }) => (
              <button
                key={kind}
                type="button"
                className={`pill ${partialClipKinds[kind] ? 'pill-active' : ''}`}
                aria-pressed={partialClipKinds[kind]}
                onClick={() => togglePartialClipKind(kind)}
                title={t(titleKey)}
              >
                <span className="pill-text">{t(labelKey)}</span>
                {partialClipKinds[kind]
                  ? <X size={11} className="pill-clear-icon" />
                  : <span className="pill-count">{partialMatching.filter((card) => card.kinds.includes(kind)).length}</span>}
              </button>
            ))}
          </div>
        )}

        {/* Similarity belongs to groups; partial clips have their own sort fields. */}
        {!partialClipsMode && (
          <label className="duplicate-sidebar-field">
            <span className="duplicate-sidebar-field-heading">
              {t('sidebar.minimumSimilarity')}
              <strong>{duplicateMinSimilarity > 0 ? `${duplicateMinSimilarity}%` : t('sidebar.any')}</strong>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={duplicateMinSimilarity}
              onChange={(e) => setDuplicateMinSimilarity(Number(e.target.value))}
            />
          </label>
        )}

        <label className="duplicate-sidebar-field">
          <span className="duplicate-sidebar-field-heading">{t('sidebar.sortBy')}</span>
          <div className="sort-row">
            {partialClipsMode ? (
              <select
                className="sidebar-select"
                value={partialSortShown}
                onChange={(e) => setPartialClipSortBy(e.target.value as PartialClipSortField)}
              >
                <option value="sharedLength">{t('sidebar.sortSharedLength')}</option>
                <option value="similarity">{t('sidebar.sortSimilarity')}</option>
                <option value="videoCount">{t('sidebar.sortVideosInEntry')}</option>
                {suggestKeepers && <option value="spaceToFree">{t('sidebar.sortSpaceToFree')}</option>}
                <option value="totalSize">{t('sidebar.sortTotalSize')}</option>
              </select>
            ) : (
              <select
                className="sidebar-select"
                value={duplicateSortBy}
                onChange={(e) => {
                  beginDevInteraction('duplicates.sort');
                  setDuplicateSortBy(e.target.value as DuplicateSortField);
                }}
              >
                <option value="similarity">{t('sidebar.sortSimilarity')}</option>
                <option value="groupSize">{t('sidebar.sortGroupCount')}</option>
                <option value="totalSize">{t('sidebar.sortTotalSize')}</option>
              </select>
            )}
            <button
              className="btn btn-icon"
              onClick={toggleSortOrder}
              title={t(sortOrder === 'asc' ? 'sidebar.ascending' : 'sidebar.descending')}
              aria-label={t(sortOrder === 'asc' ? 'sidebar.ascending' : 'sidebar.descending')}
            >
              <ArrowUpDown size={14} style={{ transform: sortOrder === 'desc' ? 'scaleY(-1)' : 'none' }} />
            </button>
          </div>
        </label>
      </div>

      {!partialClipsMode && <UncheckedNearMisses run={duplicateRun} disabled={duplicateDisabled} queued={queuedNearMisses} onCheck={onCheckNearMisses} />}
      {/* Skipped sound can hide a clip reused in many videos, so the list says it is not everything. */}
      {partialClipsMode && partialClipsCommonSound > 0 && (
        <p className="sidebar-duplicate-note">
          {t(partialClipsCommonSound === 1 ? 'sidebar.commonSoundNoteOne' : 'sidebar.commonSoundNoteOther', {
            limit: duplicateSettings.partialClipCommonLimit,
            count: formatNumber(partialClipsCommonSound),
          })}
        </p>
      )}

      <div className="duplicate-sidebar-actions">
        <span className="sort-label">{partialClipsMode ? t('sidebar.audioScan') : t('sidebar.scan')}</span>
        {partialClipsMode ? (
          partialClipsEnabled && (
            <button
              className="btn btn-primary sidebar-wide-action"
              onClick={onFindPartialClips}
              disabled={partialClipsDisabled}
              title={tooFewVideos ? t('sidebar.needsTwoVideos') : t('sidebar.readsSoundTitle')}
            >
              <RefreshCw size={14} />
              {partialClipsLabel}
            </button>
          )
        ) : (
          <>
            <button
              className="btn btn-primary sidebar-wide-action"
              onClick={onFindDuplicates}
              disabled={duplicateDisabled}
              title={tooFewVideos ? duplicateDisabledTitle : t('sidebar.runDuplicateDetectionTitle')}
            >
              <RefreshCw size={14} />
              {duplicateActionLabel}
            </button>

            <button
              className="btn btn-outline sidebar-wide-action"
              onClick={onSwitchDuplicateMethod}
              disabled={tooFewVideos}
              title={t('sidebar.switchMethodTitle', { method: DUPLICATE_METHOD_NAMES[otherMethod] })}
            >
              {queuedOtherMethod ? t('sidebar.queuedMethod', { method: DUPLICATE_METHOD_NAMES[otherMethod] }) : t('sidebar.runAgainWithMethod', { method: DUPLICATE_METHOD_NAMES[otherMethod] })}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** While near misses of the last run are unchecked, the result is not complete; says so, with the action. */
function UncheckedNearMisses({ run, disabled, queued, onCheck }: { run: DuplicateRunInfo | null; disabled: boolean; queued?: boolean; onCheck: () => void }) {
  const t = useT();
  const verification = run?.verification;
  const unlisted = verification?.unlisted ?? 0;
  if (!verification || (verification.pending === 0 && unlisted === 0)) return null;
  return (
    <>
      {verification.pending > 0 && (
        <>
          <p className="sidebar-duplicate-note">
            {describeUncheckedNearMisses(verification.pending)}
            {verification.manyNearMisses ? t('sidebar.manyNearMissesNote') : ''}
          </p>
          <button className="btn btn-outline sidebar-wide-action" onClick={onCheck} disabled={disabled}>
            {queued ? t('sidebar.queuedCheckNearMisses') : t('sidebar.checkNearMisses')}
          </button>
        </>
      )}
      {/* No action: Check remaining reads the same list again, so it cannot reach these. */}
      {unlisted > 0 && (
        <p className="sidebar-duplicate-note">
          {t(unlisted === 1 ? 'sidebar.unlistedNearMissesOne' : 'sidebar.unlistedNearMissesOther', { count: formatNumber(unlisted) })}
        </p>
      )}
    </>
  );
}

/** "From 14 Nov 2026, 3 videos added since", for groups brought back from an earlier run. */
function describeRestoredRun(run: DuplicateRunInfo, videoCount: number): string {
  // Keep the system's own date format in English; only Japanese pins its locale.
  const date = new Date(run.createdAt).toLocaleDateString(
    currentLocale() === 'ja' ? 'ja-JP' : undefined,
    { day: 'numeric', month: 'short', year: 'numeric' },
  );
  if (run.scope === 'filtered') return translate('sidebar.restoredRunFiltered', { date, covered: run.videos.length, total: videoCount });
  if (run.addedSince > 0) {
    return translate(run.addedSince === 1 ? 'sidebar.restoredRunAddedOne' : 'sidebar.restoredRunAddedOther', { date, count: run.addedSince });
  }
  return translate('sidebar.restoredRun', { date });
}

function SidebarFiltersSection({
  showFilters,
  onToggleFilters,
  onMarkShortVideos,
}: {
  showFilters: boolean;
  onToggleFilters: () => void;
  onMarkShortVideos: () => void;
}) {
  const t = useT();
  const folderFilter = useStore((s) => s.folderFilter);
  const setFolderFilter = useStore((s) => s.setFolderFilter);
  const minSizeFilter = useStore((s) => s.minSizeFilter);
  const maxSizeFilter = useStore((s) => s.maxSizeFilter);
  const setSizeFilterRange = useStore((s) => s.setSizeFilterRange);
  const minDurationFilter = useStore((s) => s.minDurationFilter);
  const maxDurationFilter = useStore((s) => s.maxDurationFilter);
  const setDurationFilterRange = useStore((s) => s.setDurationFilterRange);
  const minRatingFilter = useStore((s) => s.minRatingFilter);
  const setMinRatingFilter = useStore((s) => s.setMinRatingFilter);
  const favoritesFilter = useStore((s) => s.favoritesFilter);
  const setFavoritesFilter = useStore((s) => s.setFavoritesFilter);
  const incompatibleFilter = useStore((s) => s.incompatibleFilter);
  const setIncompatibleFilter = useStore((s) => s.setIncompatibleFilter);
  const duplicateFilter = useStore((s) => s.duplicateFilter);
  const setDuplicateFilter = useStore((s) => s.setDuplicateFilter);
  const resolutionFilter = useStore((s) => s.resolutionFilter);
  const toggleResolutionFilter = useStore((s) => s.toggleResolutionFilter);
  const setResolutionFilter = useStore((s) => s.setResolutionFilter);
  const hasAnyFilter = useStore(hasActiveFilters);
  const features = useStore((s) => s.settings.features);
  const filteredVideoCount = useStore((s) => s.filteredVideos.length);
  const videoCount = useStore((s) => s.videos.length);
  const sidebarAggregates = useStore((s) => s.sidebarAggregates);

  const formatDurationInput = (seconds: number): string => {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    if (safeSeconds >= 60 * 60) {
      const hours = Math.floor(safeSeconds / (60 * 60));
      const mins = Math.floor((safeSeconds % (60 * 60)) / 60);
      return `${hours}h ${mins}m`;
    }
    const mins = Math.floor(safeSeconds / 60);
    const secs = safeSeconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };

  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const sizeRangeMax = roundUpSizeBytes(sidebarAggregates.maxSizeBytes);
  const sizeRange = {
    min: 0,
    max: sizeRangeMax,
  };
  const durationRangeMax = roundUpDurationSeconds(Math.ceil(sidebarAggregates.maxDurationSeconds));
  const durationRange = {
    min: 0,
    max: durationRangeMax,
  };

  const effectiveMinSize = sizeRange.max > sizeRange.min
    ? clamp(minSizeFilter > 0 ? minSizeFilter : sizeRange.min, sizeRange.min, sizeRange.max)
    : sizeRange.min;
  const effectiveMaxSize = sizeRange.max > sizeRange.min
    ? clamp(maxSizeFilter ?? sizeRange.max, effectiveMinSize, sizeRange.max)
    : sizeRange.max;
  const effectiveMinDuration = durationRange.max > durationRange.min
    ? clamp(minDurationFilter > 0 ? minDurationFilter : durationRange.min, durationRange.min, durationRange.max)
    : durationRange.min;
  const effectiveMaxDuration = durationRange.max > durationRange.min
    ? clamp(maxDurationFilter ?? durationRange.max, effectiveMinDuration, durationRange.max)
    : durationRange.max;
  const hasSizeRange = sizeRange.max > sizeRange.min;
  const hasDurationRange = durationRange.max > durationRange.min;
  const hasSizeFilter = minSizeFilter > 0 || maxSizeFilter !== null;
  const hasDurationFilter = minDurationFilter > 0 || maxDurationFilter !== null;
  const hasRatingFilter = minRatingFilter > 0;
  const duplicateCount = sidebarAggregates.duplicateCount;
  const incompatibleCount = sidebarAggregates.incompatibleCount;
  const hasIncompatibleVideos = incompatibleCount > 0;
  const visibleResolutionBuckets = RESOLUTION_BUCKETS.filter(
    (bucket) => sidebarAggregates.resolutionCounts[bucket.id] > 0 || resolutionFilter.includes(bucket.id),
  );
  const filteredSummary = `${formatNumber(filteredVideoCount)} / ${formatNumber(videoCount)}`;

  const updateSizeRange = (nextMin: number, nextMax: number) => {
    const safeMin = clamp(Math.min(nextMin, nextMax), sizeRange.min, sizeRange.max);
    const safeMax = clamp(Math.max(nextMin, nextMax), safeMin, sizeRange.max);
    setSizeFilterRange(safeMin <= sizeRange.min ? 0 : safeMin, safeMax >= sizeRange.max ? null : safeMax);
  };

  const updateDurationRange = (nextMin: number, nextMax: number) => {
    const safeMin = clamp(Math.min(nextMin, nextMax), durationRange.min, durationRange.max);
    const safeMax = clamp(Math.max(nextMin, nextMax), safeMin, durationRange.max);
    setDurationFilterRange(safeMin <= durationRange.min ? 0 : safeMin, safeMax >= durationRange.max ? null : safeMax);
  };

  const clearFilters = useStore((s) => s.clearFilters);

  return (
    <section className="sidebar-section sidebar-collapsible-section">
      <div className="sidebar-section-toggle-row">
        <button className="sidebar-section-toggle" onClick={onToggleFilters} aria-expanded={showFilters}>
          <span className="sidebar-section-title">
            <Filter size={14} /> {t('sidebar.filters')}
          </span>
          {hasAnyFilter && (
            <span className="filter-header-meta">
              <span className="filter-count filter-count-active">{filteredSummary}</span>
            </span>
          )}
        </button>
        {hasAnyFilter && (
          <button
            type="button"
            className="filter-clear-all-btn"
            onClick={clearFilters}
            title={t('sidebar.clearAllFiltersSearchTitle')}
            aria-label={t('sidebar.clearAllFilters')}
          >
            <X size={13} />
          </button>
        )}
        <button
          type="button"
          className="filter-chevron-btn"
          onClick={onToggleFilters}
          title={t(showFilters ? 'sidebar.collapseFilters' : 'sidebar.expandFilters')}
          aria-label={t(showFilters ? 'sidebar.collapseFilters' : 'sidebar.expandFilters')}
          aria-expanded={showFilters}
        >
          <ChevronDown size={14} className={showFilters ? 'chevron-open' : ''} />
        </button>
      </div>

      {/* Set from the title bar path or a folder header; shown even while the filters are folded away. */}
      {folderFilter && (
        <div className="filter-folder-chip-row">
          <button
            type="button"
            className="pill pill-active filter-folder-chip"
            onClick={() => setFolderFilter(null)}
            title={t(folderFilter.includeSubfolders ? 'sidebar.folderFilterTitleWithSubfolders' : 'sidebar.folderFilterTitleOnly', { path: folderFilter.path })}
            aria-label={t('sidebar.clearFolderFilter', { path: folderFilter.path })}
          >
            <Folder size={12} />
            <span className="pill-text">{formatRecentPath(folderFilter.path)}{folderFilter.includeSubfolders ? '' : t('sidebar.onlySuffix')}</span>
            <X size={11} className="pill-clear-icon" />
          </button>
        </div>
      )}

      {showFilters && (
        <div className="sidebar-section-content">
          {(features.favorites || (features.compatibilityCheck && hasIncompatibleVideos) || duplicateCount > 0) && (
            <div className="filter-pills filter-pills-extra">
              {features.favorites && (
                <button
                  type="button"
                  className={`pill ${favoritesFilter ? 'pill-active' : ''}`}
                  aria-pressed={favoritesFilter}
                  onClick={() => setFavoritesFilter(!favoritesFilter)}
                  title={t(favoritesFilter ? 'sidebar.clearFavoritesFilter' : 'sidebar.showOnlyFavorites')}
                >
                  <Heart size={12} /> {t('sidebar.favorites')}
                  {favoritesFilter && <X size={11} className="pill-clear-icon" />}
                </button>
              )}
              {features.compatibilityCheck && hasIncompatibleVideos && (
                <button
                  type="button"
                  className={`pill pill-delete ${incompatibleFilter ? 'pill-active' : ''}`}
                  aria-pressed={incompatibleFilter}
                  onClick={() => setIncompatibleFilter(!incompatibleFilter)}
                  title={t(incompatibleFilter ? 'sidebar.clearIncompatibleFilter' : 'sidebar.showOnlyIncompatible')}
                >
                  <AlertTriangle size={12} />
                  <span className="pill-text">{t('sidebar.incompatible')}</span>
                  {incompatibleFilter ? <X size={11} className="pill-clear-icon" /> : <span className="pill-count">{formatNumber(incompatibleCount)}</span>}
                </button>
              )}
              {duplicateCount > 0 && (
                <button
                  type="button"
                  className={`pill ${duplicateFilter ? 'pill-active' : ''}`}
                  aria-pressed={duplicateFilter}
                  onClick={() => setDuplicateFilter(!duplicateFilter)}
                  title={t(duplicateFilter ? 'sidebar.clearDuplicatesFilter' : 'sidebar.showOnlyDuplicates')}
                >
                  <CopyCheck size={12} />
                  <span className="pill-text">{t('sidebar.duplicates')}</span>
                  {duplicateFilter ? <X size={11} className="pill-clear-icon" /> : <span className="pill-count">{formatNumber(duplicateCount)}</span>}
                </button>
              )}
            </div>
          )}

          <div className="filter-field filter-field-divided">
            <div className="filter-field-heading">
              <span className="filter-input-label">{t('sidebar.fileSize')}</span>
              {hasSizeFilter && (
                <button
                  type="button"
                  className="filter-reset-btn"
                  onClick={() => setSizeFilterRange(0, null)}
                  title={t('sidebar.resetFileSizeFilter')}
                  aria-label={t('sidebar.resetFileSizeFilter')}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <RangeSlider
              min={sizeRange.min}
              max={sizeRange.max}
              low={effectiveMinSize}
              high={effectiveMaxSize}
              curve={SIZE_CURVE}
              snap={snapBytes}
              format={formatSliderSize}
              onChange={updateSizeRange}
              lowLabel={t('sidebar.minFileSize')}
              highLabel={t('sidebar.maxFileSize')}
              disabled={!hasSizeRange}
            />
          </div>

          <div className="filter-field">
            <div className="filter-field-heading">
              <span className="filter-input-label">{t('sidebar.duration')}</span>
              <span className="filter-field-actions">
                <button
                  type="button"
                  className="filter-reset-btn"
                  onClick={onMarkShortVideos}
                  title={t('sidebar.markShortVideosTitle')}
                  aria-label={t('sidebar.markShortVideos')}
                >
                  <ListChecks size={12} />
                </button>
                {hasDurationFilter && (
                  <button
                    type="button"
                    className="filter-reset-btn"
                    onClick={() => setDurationFilterRange(0, null)}
                    title={t('sidebar.resetDurationFilter')}
                    aria-label={t('sidebar.resetDurationFilter')}
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            </div>
            <RangeSlider
              min={durationRange.min}
              max={durationRange.max}
              low={effectiveMinDuration}
              high={effectiveMaxDuration}
              curve={DURATION_CURVE}
              snap={snapSeconds}
              format={formatDurationInput}
              onChange={updateDurationRange}
              lowLabel={t('sidebar.minDuration')}
              highLabel={t('sidebar.maxDuration')}
              disabled={!hasDurationRange}
            />
          </div>

          {visibleResolutionBuckets.length > 0 && (
            <div className="filter-field">
              <div className="filter-field-heading">
                <span className="filter-input-label">{t('sidebar.resolution')}</span>
                {resolutionFilter.length > 0 && (
                  <button
                    type="button"
                    className="filter-reset-btn"
                    onClick={() => setResolutionFilter([])}
                    title={t('sidebar.resetResolutionFilter')}
                    aria-label={t('sidebar.resetResolutionFilter')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="filter-pills filter-pills-extra" role="group" aria-label={t('sidebar.resolutionFilter')}>
                {visibleResolutionBuckets.map((bucket) => {
                  const isActive = resolutionFilter.includes(bucket.id);
                  const count = sidebarAggregates.resolutionCounts[bucket.id];
                  return (
                    <button
                      key={bucket.id}
                      type="button"
                      className={`pill ${isActive ? 'pill-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => toggleResolutionFilter(bucket.id)}
                      title={t(isActive ? 'sidebar.clearBucketFilter' : 'sidebar.showBucketVideos', { label: bucket.label })}
                    >
                      <span className="pill-text">{bucket.label}</span>
                      {isActive ? <X size={11} className="pill-clear-icon" /> : <span className="pill-count">{formatNumber(count)}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {features.ratings && (
            <div className="filter-field filter-field-inline">
              <span className="filter-input-label">
                <Star size={11} /> {t('sidebar.rating')}
              </span>
              <div className={`filter-star-row ${minRatingFilter > 0 ? 'has-rating' : ''}`} aria-label={t('sidebar.minRatingFilter')}>
                {([1, 2, 3, 4, 5] as const).map((rating) => (
                  <button
                    key={rating}
                    type="button"
                    className={`filter-star-btn ${minRatingFilter >= rating ? 'active' : ''}`}
                    onClick={() => setMinRatingFilter(minRatingFilter === rating ? 0 : rating)}
                    title={t('sidebar.showStarVideosTitle', { rating })}
                    aria-label={t('sidebar.showStarVideos', { rating })}
                    aria-pressed={minRatingFilter >= rating}
                  >
                    <Star size={15} fill={minRatingFilter >= rating ? 'currentColor' : 'none'} />
                  </button>
                ))}
                {minRatingFilter > 0 && (
                  <button
                    type="button"
                    className="filter-star-clear"
                    onClick={() => setMinRatingFilter(0)}
                    title={t('sidebar.clearRatingFilter')}
                    aria-label={t('sidebar.clearRatingFilter')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function Sidebar({
  onRescan,
  onDirectoryPicked,
  onNotify,
  onOpenSettings,
  onCloseSession,
  onFindDuplicates,
  onSwitchDuplicateMethod,
  onCheckNearMisses,
  onFindPartialClips,
  onOpenDuplicateSettings,
  onMarkShortVideos,
  onOpenDocumentation,
  collapsed,
  onCollapsedChange,
  folderPaneOpen,
  onToggleFolderPane,
  globalMute,
  globalMuteEnabled,
  globalMuteLabel,
  onToggleGlobalMute,
  theme,
  onToggleTheme,
}: SidebarProps) {
  const t = useT();
  const directory = useStore((s) => s.directory);
  const themeKeybind = useStore((s) => s.settings.keyToggleTheme);
  const directories = useStore((s) => s.directories);
  const includeSubfolders = useStore((s) => s.includeSubfolders);
  const setIncludeSubfolders = useStore((s) => s.setIncludeSubfolders);
  const statusFilter = useStore((s) => s.statusFilter);
  const setStatusFilter = useStore((s) => s.setStatusFilter);
  const features = useStore((s) => s.settings.features);
  const stats = useStore((s) => s.stats);
  const videoCount = useStore((s) => s.videos.length);
  const filteredVideoCount = useStore((s) => s.filteredVideos.length);
  const isScanning = useStore((s) => s.isScanning);
  const setReviewMode = useStore((s) => s.setReviewMode);
  const setReviewIndex = useStore((s) => s.setReviewIndex);
  const duplicateGroupsMode = useStore((s) => s.duplicateGroupsMode);
  const setDuplicateGroupsMode = useStore((s) => s.setDuplicateGroupsMode);
  const partialClipsMode = useStore((s) => s.partialClipsMode);
  const setPartialClipsMode = useStore((s) => s.setPartialClipsMode);
  const duplicateGroupCount = useStore((s) => s.duplicateGroups.length);
  const partialClips = useStore((s) => s.partialClips);
  const duplicatesEnabled = useStore((s) => s.settings.duplicates.enabled);
  const partialClipsEnabled = useStore((s) => s.settings.duplicates.partialClips !== 'off');

  const hasTagFilter = useStore((s) => s.tagFilter.length > 0);

  const isDeleting = useStore((s) => s.isDeleting);
  const [showRecents, setShowRecents] = useState(false);
  const switcherRef = useRef<HTMLButtonElement>(null);
  const collapseBtnRef = useRef<HTMLButtonElement>(null);
  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const pendingSidebarFocusRef = useRef<'expand' | 'collapse' | null>(null);
  const [switcherAt, setSwitcherAt] = useState<{ x: number; y: number } | null>(null);
  const [internalCollapsed, setInternalCollapsed] = usePersistedFlag('sidebar.collapsed', false);
  const isCollapsedControlled = collapsed !== undefined;
  const sidebarCollapsed = isCollapsedControlled ? collapsed : internalCollapsed;
  const setSidebarCollapsed = useCallback((next: boolean) => {
    if (!isCollapsedControlled) setInternalCollapsed(next);
    onCollapsedChange?.(next);
  }, [isCollapsedControlled, onCollapsedChange, setInternalCollapsed]);

  useEffect(() => {
    const pending = pendingSidebarFocusRef.current;
    if (!pending) return;
    pendingSidebarFocusRef.current = null;
    if (sidebarCollapsed && pending === 'expand') {
      expandBtnRef.current?.focus();
    } else if (!sidebarCollapsed && pending === 'collapse') {
      collapseBtnRef.current?.focus();
    }
  }, [sidebarCollapsed]);
  const [showFilters, setShowFilters] = usePersistedFlag('sidebar.filters-open', true);
  const [recentContextMenu, setRecentContextMenu] = useState<{ x: number; y: number; recent: RecentSession } | null>(null);
  const recents = useRecentSessions(onNotify, () => setShowRecents(false));
  const partialCards = usePartialClipCards();
  const partialEntryCount = partialCards.shown.length;

  const handleSelectDir = async () => {
    if (!window.electronAPI) return;
    const dir = await window.electronAPI.selectDirectory();
    if (dir) onDirectoryPicked(dir);
  };



  const toggleSwitcher = () => {
    const rect = switcherRef.current?.getBoundingClientRect();
    setSwitcherAt((open) => (open || !rect ? null : { x: rect.left, y: rect.bottom + 4 }));
  };
  const closeSwitcher = useCallback((refocus: boolean) => {
    setSwitcherAt(null);
    if (refocus) switcherRef.current?.focus();
  }, []);
  const sessionName = directories.length > 1
    ? t('sidebar.sessionMoreFolders', { name: folderName(directories[0]), count: directories.length - 1 })
    : directory ? folderName(directory) : t('sidebar.noFolderOpen');
  const switcherItems: AppMenuItem[] = [
    { key: 'open', label: t('sidebar.openAnotherFolder'), icon: FolderOpen, detail: `${modKeyName()}+O`, onSelect: () => void handleSelectDir() },
    {
      key: 'add',
      label: t('sidebar.addFolderToSession'),
      icon: FolderPlus,
      onSelect: () => void runAppCommand('File > Add Folder to Session'),
    },
    {
      key: 'remove',
      label: t('sidebar.removeFromSession'),
      icon: FolderMinus,
      // One folder is closed with Close Session instead.
      disabled: directories.length < 2,
      submenu: directories.map((folder) => ({
        key: folder,
        label: folder,
        onSelect: () => void useStore.getState().removeDirectory(folder),
      })),
    },
    { type: 'separator', key: 'sep-session' },
    { key: 'rescan', label: t('sidebar.rescan'), icon: RefreshCw, detail: 'F5', disabled: isScanning, onSelect: onRescan },
    { key: 'close', label: t('sidebar.closeSession'), icon: X, onSelect: onCloseSession },
  ];

  const handleBatchDelete = () => {
    const { videos: currentVideos, isScanning: scanningNow, isDeleting: deletingNow } = useStore.getState();
    if (scanningNow || deletingNow) return;
    if (!currentVideos.some((v) => v.status === 'delete')) return;
    useStore.getState().setDeleteStagingOpen(true);
  };

  const handleStartReview = () => {
    setReviewIndex(0);
    setReviewMode(true);
  };

  const statusStatItems: { key: StatusFilter; label: string; value: number; className: string }[] = [
    { key: 'all', label: t('sidebar.statusAll'), value: stats.total, className: 'stat-total' },
    { key: 'pending', label: t('sidebar.statusPending'), value: stats.pending, className: 'stat-pending' },
    { key: 'keep', label: t('sidebar.statusKeep'), value: stats.keep, className: 'stat-keep' },
    { key: 'skipped', label: t('sidebar.statusSkipped'), value: stats.skipped, className: 'stat-skipped' },
    { key: 'delete', label: t('sidebar.statusDelete'), value: stats.delete, className: 'stat-delete' },
  ];
  const reviewedPercent = stats.total > 0 ? Math.round(((stats.total - stats.pending) / stats.total) * 100) : 0;
  const showReview = filteredVideoCount > 0 && !duplicateGroupsMode;
  const deleteCard = stats.total > 0 && stats.delete > 0 ? (
    <div className="sidebar-delete-card">
      <Trash2 size={16} aria-hidden="true" />
      <span className="sidebar-delete-summary">
        <span className="sidebar-delete-count">{t('sidebar.markedCount', { count: formatNumber(stats.delete) })}</span>
        <span className="sidebar-delete-size">{t('sidebar.toFreeUp', { size: formatSize(stats.deleteSize) })}</span>
      </span>
      <button
        type="button"
        className="sidebar-delete-btn"
        onClick={handleBatchDelete}
        disabled={isDeleting || isScanning}
        aria-label={isScanning || isDeleting ? undefined : t('sidebar.deleteVideosAria', { count: stats.delete, size: formatSize(stats.deleteSize) })}
      >
        {isScanning ? t('sidebar.scanning') : isDeleting ? t('sidebar.deleting') : t('sidebar.statusDelete')}
      </button>
    </div>
  ) : null;
  const reviewLabel = filteredVideoCount === videoCount
    ? t(filteredVideoCount === 1 ? 'sidebar.reviewVideosOne' : 'sidebar.reviewVideosOther', { count: formatNumber(filteredVideoCount) })
    : t('sidebar.reviewFiltered', { count: formatNumber(filteredVideoCount) });
  const hasFolders = useStore((s) => hasSubfoldersOrMultipleRoots(s.videos, s.directories));
  const hasFolderFilter = useStore((s) => s.folderFilter !== null);
  const showDuplicatesWorkspace = duplicatesEnabled || (duplicateGroupsMode && !partialClipsMode);
  const showClipsWorkspace = (duplicatesEnabled && (partialClipsEnabled || partialClips !== null)) || (duplicateGroupsMode && partialClipsMode);
  const showWorkspaceSwitcher = stats.total > 0 && (showDuplicatesWorkspace || showClipsWorkspace);
  const showFolderPaneToggle = Boolean(onToggleFolderPane) && stats.total > 0 && !duplicateGroupsMode && hasFolders;

  if (sidebarCollapsed) {
    return (
      <aside className="sidebar sidebar-collapsed" aria-label={t('sidebar.collapsedSidebar')}>
        <button
          ref={expandBtnRef}
          type="button"
          className="sidebar-rail-btn"
          onClick={() => {
            pendingSidebarFocusRef.current = 'collapse';
            setSidebarCollapsed(false);
          }}
          title={t('sidebar.expandSidebar')}
          aria-label={t('sidebar.expandSidebar')}
        >
          <PanelLeftOpen size={17} />
        </button>

        {showWorkspaceSwitcher && (
          <>
            <div className="sidebar-rail-divider" />
            <button
              type="button"
              className={`sidebar-rail-btn${!duplicateGroupsMode ? ' active' : ''}`}
              onClick={() => { setPartialClipsMode(false); setDuplicateGroupsMode(false); }}
              title={t('sidebar.library')}
              aria-label={t('sidebar.libraryWorkspace')}
              aria-pressed={!duplicateGroupsMode}
            >
              <Library size={17} />
            </button>
            {showDuplicatesWorkspace && (
              <button
                type="button"
                className={`sidebar-rail-btn${duplicateGroupsMode && !partialClipsMode ? ' active' : ''}`}
                onClick={() => { setPartialClipsMode(false); setDuplicateGroupsMode(true); }}
                title={duplicateGroupCount > 0 ? t('sidebar.duplicatesWithCount', { count: formatNumber(duplicateGroupCount) }) : t('sidebar.duplicates')}
                aria-label={t('sidebar.duplicatesWorkspace')}
                aria-pressed={duplicateGroupsMode && !partialClipsMode}
              >
                <CopyCheck size={17} />
              </button>
            )}
            {showClipsWorkspace && (
              <button
                type="button"
                className={`sidebar-rail-btn${duplicateGroupsMode && partialClipsMode ? ' active' : ''}`}
                onClick={() => { setPartialClipsMode(true); setDuplicateGroupsMode(true); }}
                title={partialClips !== null ? t('sidebar.partialClipsWithCount', { count: partialEntryCount }) : t('sidebar.partialClips')}
                aria-label={t('sidebar.partialClipsWorkspace')}
                aria-pressed={duplicateGroupsMode && partialClipsMode}
              >
                <Scissors size={17} />
              </button>
            )}
          </>
        )}

        {showFolderPaneToggle && (
          <>
            <div className="sidebar-rail-divider" />
            <button
              type="button"
              className={`sidebar-rail-btn${folderPaneOpen ? ' active' : ''}`}
              onClick={onToggleFolderPane}
              title={t(folderPaneOpen ? 'sidebar.hideFolderExplorer' : 'sidebar.showFolderExplorer')}
              aria-label={t('sidebar.toggleFolderExplorer')}
              aria-pressed={Boolean(folderPaneOpen)}
            >
              <FolderTreeIcon size={16} />
              {hasFolderFilter && !folderPaneOpen && <span className="sidebar-rail-dot" aria-hidden="true" />}
            </button>
          </>
        )}

        {features.tags && stats.total > 0 && (
          <>
            <div className="sidebar-rail-divider" />
            <button
              type="button"
              className="sidebar-rail-btn"
              onClick={() => useStore.getState().setTagManagerOpen(true)}
              title={t('tags.manageTags')}
              aria-label={t('tags.manageTags')}
            >
              <Tag size={16} />
              {hasTagFilter && <span className="sidebar-rail-dot" aria-hidden="true" />}
            </button>
          </>
        )}

        {stats.total > 0 && !duplicateGroupsMode && (
          <>
            <div className="sidebar-rail-divider" />
            <button
              type="button"
              className={`sidebar-rail-btn${statusFilter === 'all' ? ' active' : ''}`}
              onClick={() => setStatusFilter('all')}
              title={t('sidebar.allWithCount', { count: stats.total })}
              aria-label={t('sidebar.showAllVideos')}
              aria-pressed={statusFilter === 'all'}
            >
              <Layers size={16} />
            </button>
            <button
              type="button"
              className={`sidebar-rail-btn${statusFilter === 'pending' ? ' active' : ''}`}
              onClick={() => setStatusFilter('pending')}
              title={t('sidebar.pendingWithCount', { count: stats.pending })}
              aria-label={t('sidebar.showPendingVideos')}
              aria-pressed={statusFilter === 'pending'}
            >
              <Clock size={16} />
            </button>
            <button
              type="button"
              className={`sidebar-rail-btn sidebar-rail-keep${statusFilter === 'keep' ? ' active' : ''}`}
              onClick={() => setStatusFilter('keep')}
              title={t('sidebar.keepWithCount', { count: stats.keep })}
              aria-label={t('sidebar.showKeepVideos')}
              aria-pressed={statusFilter === 'keep'}
            >
              <Check size={16} />
            </button>
            <button
              type="button"
              className={`sidebar-rail-btn sidebar-rail-delete${statusFilter === 'delete' ? ' active' : ''}`}
              onClick={() => setStatusFilter('delete')}
              title={t('sidebar.deleteWithCount', { count: stats.delete })}
              aria-label={t('sidebar.showDeleteVideos')}
              aria-pressed={statusFilter === 'delete'}
            >
              <Trash2 size={16} />
            </button>
          </>
        )}

        <div className="sidebar-rail-spacer" />

        {showReview && (
          <button
            type="button"
            className="sidebar-rail-btn sidebar-rail-review"
            onClick={handleStartReview}
            title={reviewLabel}
            aria-label={reviewLabel}
          >
            <Play size={16} />
          </button>
        )}

        {stats.total > 0 && stats.delete > 0 && (
          <button
            type="button"
            className="sidebar-rail-btn sidebar-rail-danger"
            onClick={handleBatchDelete}
            disabled={isDeleting || isScanning}
            title={isScanning ? t('sidebar.scanning') : t('sidebar.deleteMarkedVideosTitle', { count: stats.delete, size: formatSize(stats.deleteSize) })}
            aria-label={t(stats.delete === 1 ? 'sidebar.deleteVideoAriaOne' : 'sidebar.deleteVideoAriaOther', { count: stats.delete, size: formatSize(stats.deleteSize) })}
          >
            <Trash2 size={16} />
            <span className="sidebar-rail-badge" aria-hidden="true">
              {stats.delete > 99 ? '99+' : stats.delete}
            </span>
          </button>
        )}

        <button
          type="button"
          className="sidebar-rail-btn"
          onClick={onToggleTheme}
          title={t(theme === 'dark' ? 'sidebar.switchToLightMode' : 'sidebar.switchToDarkMode')}
          aria-label={t(theme === 'dark' ? 'sidebar.switchToLightMode' : 'sidebar.switchToDarkMode')}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        <button
          type="button"
          className="sidebar-rail-btn"
          onClick={onOpenSettings}
          title={t('sidebar.preferencesWithKeybind', { keybind: `${modKeyName()}+,` })}
          aria-label={t('sidebar.preferences')}
        >
          <Settings size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <h1 className="sidebar-logo">
          <img className="sidebar-logo-icon" src={videoCullLogo} alt="" aria-hidden="true" />
          {PRODUCT.displayName}
        </h1>
        <div className="sidebar-header-actions">
          {globalMuteEnabled && (
            <button
              className={`sidebar-icon-btn ${globalMute ? 'active' : ''}`}
              onClick={onToggleGlobalMute}
              title={t(globalMute ? 'sidebar.unmutePlaybackTitle' : 'sidebar.mutePlaybackTitle', { label: globalMuteLabel })}
              aria-label={t('sidebar.mutePlayback')}
              aria-pressed={globalMute}
            >
              {globalMute ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          )}
          <button
            className="sidebar-icon-btn"
            onClick={onToggleTheme}
            title={t(theme === 'dark' ? 'sidebar.switchToLightModeWithKeybind' : 'sidebar.switchToDarkModeWithKeybind', { keybind: formatKeybind(themeKeybind ?? DEFAULT_KEYBINDS.keyToggleTheme) })}
            aria-label={t(theme === 'dark' ? 'sidebar.switchToLightMode' : 'sidebar.switchToDarkMode')}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button
            className="sidebar-icon-btn"
            onClick={onOpenDocumentation}
            title={t('sidebar.openDocumentation')}
            aria-label={t('sidebar.openDocumentation')}
          >
            <CircleHelp size={15} />
          </button>
          <span className="sidebar-header-divider" aria-hidden="true" />
          <button
            ref={collapseBtnRef}
            className="sidebar-icon-btn"
            onClick={() => {
              pendingSidebarFocusRef.current = 'expand';
              setSidebarCollapsed(true);
            }}
            title={t('sidebar.collapseSidebar')}
            aria-label={t('sidebar.collapseSidebar')}
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {showWorkspaceSwitcher && (
        <div className="sidebar-workspace-bar">
          <div role="group" className="workspace-switcher" aria-label={t('sidebar.workspace')}>
            <button
              type="button"
              className={`workspace-tab${!duplicateGroupsMode ? ' active' : ''}`}
              onClick={() => { setPartialClipsMode(false); setDuplicateGroupsMode(false); }}
              aria-pressed={!duplicateGroupsMode}
            >
              <span className="workspace-tab-label">{t('sidebar.library')}</span>
              <span className="workspace-tab-top">
                <Library size={14} aria-hidden="true" />
              </span>
            </button>
            {showDuplicatesWorkspace && (
              <button
                type="button"
                className={`workspace-tab${duplicateGroupsMode && !partialClipsMode ? ' active' : ''}`}
                onClick={() => { setPartialClipsMode(false); setDuplicateGroupsMode(true); }}
                aria-pressed={duplicateGroupsMode && !partialClipsMode}
              >
                <span className="workspace-tab-label">{t('sidebar.duplicates')}</span>
                <span className="workspace-tab-top">
                  <CopyCheck size={14} aria-hidden="true" />
                  {duplicateGroupCount > 0 && (
                    <span className="workspace-tab-badge">{formatNumber(duplicateGroupCount)}</span>
                  )}
                </span>
              </button>
            )}
            {showClipsWorkspace && (
              <button
                type="button"
                className={`workspace-tab${duplicateGroupsMode && partialClipsMode ? ' active' : ''}`}
                onClick={() => { setPartialClipsMode(true); setDuplicateGroupsMode(true); }}
                aria-pressed={duplicateGroupsMode && partialClipsMode}
              >
                <span className="workspace-tab-label">{t('sidebar.clips')}</span>
                <span className="workspace-tab-top">
                  <Scissors size={14} aria-hidden="true" />
                  {partialClips !== null && partialEntryCount > 0 && (
                    <span className="workspace-tab-badge">{formatNumber(partialEntryCount)}</span>
                  )}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* One switcher for the session: the title bar shows the full path, this names the folder and holds what you do with it. */}
      <section className="sidebar-section sidebar-session-section" aria-label={t('sidebar.folder')}>
        <button
          ref={switcherRef}
          type="button"
          className="session-switcher"
          title={directories.join('\n') || directory || undefined}
          aria-haspopup="menu"
          aria-expanded={switcherAt !== null}
          onClick={toggleSwitcher}
        >
          <Folder size={15} aria-hidden="true" />
          <span className="session-switcher-name">{sessionName}</span>
          <ChevronDown size={14} aria-hidden="true" className={switcherAt ? 'chevron-open' : ''} />
        </button>
        <div className="session-option-row">
          <label className="session-subfolders-toggle">
            <input
              type="checkbox"
              checked={includeSubfolders}
              onChange={(e) => setIncludeSubfolders(e.target.checked)}
            />
            <span className="session-subfolders-box" />
            <span>{t('sidebar.includeSubfolders')}</span>
          </label>
          {showFolderPaneToggle && (
            <button
              type="button"
              className={`session-recents-btn${folderPaneOpen ? ' active' : ''}`}
              title={t(folderPaneOpen ? 'sidebar.hideFolderExplorer' : 'sidebar.showFolderExplorer')}
              aria-label={t('sidebar.toggleFolderExplorer')}
              aria-pressed={Boolean(folderPaneOpen)}
              onClick={onToggleFolderPane}
            >
              <FolderTreeIcon size={14} />
              {hasFolderFilter && !folderPaneOpen && <span className="session-btn-dot" aria-hidden="true" />}
            </button>
          )}
          {recents.recentSessions.length > 1 && (
            <button
              type="button"
              className={`session-recents-btn${showRecents ? ' active' : ''}`}
              title={t('sidebar.recentFolders')}
              aria-label={t('sidebar.recentFolders')}
              aria-expanded={showRecents}
              aria-controls="sidebar-recents-list"
              onClick={() => setShowRecents((v) => !v)}
            >
              <History size={14} />
            </button>
          )}
        </div>
        {showRecents && recents.recentSessions.length > 1 && (
          <div className="recents-panel">
            <ul className="recents-list" id="sidebar-recents-list">
              {recents.recentSessions.slice(0, 5).map((recent) => (
                <li key={sessionKey(recent.folders)} className="recents-row">
                  <button
                    className={`recents-item ${sameSessionFolders(recent.folders, directories) ? 'recents-item-active' : ''}`}
                    title={recents.tooltip(recent)}
                    onClick={() => void recents.open(recent)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setRecentContextMenu({ x: event.clientX, y: event.clientY, recent });
                    }}
                  >
                    <FolderOpen size={12} />
                    <span className="recents-item-copy">
                      <span className="recents-item-path">{recents.name(recent)}</span>
                      <span className="recents-item-meta">{recents.meta(recent)}</span>
                    </span>
                  </button>
                  <button
                    className="recents-remove-btn"
                    title={t('sidebar.removeRecent', { name: recents.name(recent) })}
                    aria-label={t('sidebar.removeRecent', { name: recents.name(recent) })}
                    onClick={() => recents.remove(recent)}
                  >
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
            <button
              className="recents-clear-btn"
              onClick={() => {
                recents.clearAll();
                setShowRecents(false);
              }}
            >
              {t('sidebar.clearAllRecent')}
            </button>
          </div>
        )}
        {switcherAt && (
          <AppMenu
            label={t('sidebar.folder')}
            items={switcherItems}
            x={switcherAt.x}
            y={switcherAt.y}
            className="session-switcher-menu"
            onClose={closeSwitcher}
            keepOpenWithin=".session-switcher"
          />
        )}
      </section>


      <SidebarDuplicateSection
        onFindDuplicates={onFindDuplicates}
        onSwitchDuplicateMethod={onSwitchDuplicateMethod}
        onCheckNearMisses={onCheckNearMisses}
        onFindPartialClips={onFindPartialClips}
        onOpenDuplicateSettings={onOpenDuplicateSettings}
        partialCards={partialCards}
      />
      {recentContextMenu && (
        <ContextMenu
          x={recentContextMenu.x}
          y={recentContextMenu.y}
          items={recents.menuItems(recentContextMenu.recent, true)}
          onClose={() => setRecentContextMenu(null)}
        />
      )}

      {stats.total > 0 && !duplicateGroupsMode && (
        <section className="sidebar-section sidebar-library-section">
          <div className="status-heading">
            <h3 className="sidebar-section-title">{t('sidebar.status')}</h3>
            <span className="status-reviewed">{t('sidebar.reviewedPercent', { percent: reviewedPercent })}</span>
          </div>
          <div className="status-bar" aria-hidden="true">
            {statusStatItems.filter((item) => item.key !== 'all' && item.value > 0).map((item) => (
              <span key={item.key} className={`status-bar-segment ${item.className}`} style={{ flexGrow: item.value }} />
            ))}
          </div>
          <div className="stat-grid status-filter-grid">
            {statusStatItems.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`stat-item ${item.className} ${statusFilter === item.key ? 'stat-active' : ''}`}
                onClick={() => setStatusFilter(item.key)}
                aria-pressed={statusFilter === item.key}
                title={t('sidebar.showStatusVideos', { status: item.label.toLowerCase() })}
              >
                <span className="stat-value">{formatNumber(item.value)}</span>
                <span className="stat-label">{item.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {features.tags && stats.total > 0 && <SidebarTags showFilter={!duplicateGroupsMode} />}

      {stats.total > 0 && !duplicateGroupsMode && (
        <SidebarFiltersSection
          showFilters={showFilters}
          onToggleFilters={() => setShowFilters((v) => !v)}
          onMarkShortVideos={onMarkShortVideos}
        />
      )}

      <div className="sidebar-footer">
        {showReview && deleteCard}

        <div className="sidebar-footer-row">
          <button className="settings-icon-btn" onClick={onOpenSettings} title={t('sidebar.preferencesWithKeybind', { keybind: `${modKeyName()}+,` })} aria-label={t('sidebar.preferences')}>
            <Settings size={18} />
          </button>

          {/* Without the review button, the delete card takes its place instead of leaving the gear alone. */}
          {showReview ? (
            <button
              className="btn btn-accent sidebar-review-btn"
              onClick={handleStartReview}
            >
              <Play size={16} />
              {reviewLabel}
            </button>
          ) : deleteCard}
        </div>
      </div>
    </aside>
  );
}
