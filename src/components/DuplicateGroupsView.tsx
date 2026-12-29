import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { List } from 'react-window';
import type { ListImperativeAPI, RowComponentProps } from 'react-window';
import useStore, { DUPLICATE_METHOD_NAMES, KEEPER_RESOLUTION_MARGIN_SHARE, otherDuplicateMethod } from '../store';
import { isPartialClipsRunning, queuedActionKey } from '../actionQueue';
import useActiveValue from '../hooks/useActiveValue';
import type { DuplicateGroup, DuplicateViewMode, Video } from '../types';
import {
  formatDuration,
  formatFps,
  formatPictureSizeNote,
  formatResolutionLabel,
  formatSize,
  resolutionTier,
} from '../utils';
import {
  beginDevInteraction,
  completeDevInteractionOnNextPaint,
  measureDevNextPaint,
  recordDevPerf,
} from '../perf-dev';
import VideoCard from './VideoCard';
import ContextMenu, { copyTextToClipboard } from './ContextMenu';
import {
  buildDuplicateGalleryRows,
  buildDuplicateRowsRows,
  computeDuplicateGalleryLayout,
  DUPLICATE_GALLERY_CARD_GAP,
  DUPLICATE_GALLERY_ROW_PADDING,
  DUPLICATE_GROUP_GAP,
  getDuplicateVirtualRowHeight,
  type DuplicateVirtualRow,
} from './duplicateVirtualRows';
import {
  buildCopyPathSuccessDetail,
  buildDuplicateGroupHeaderMenu,
  buildDuplicateVideoMenu,
  canPlayDuplicateGroupKeeper,
} from './contextMenuBuilders';
import { Ban, Check, CheckCircle2, Columns2, CopyCheck, Play, RefreshCw, SkipForward, SlidersHorizontal, Trash2 } from 'lucide-react';
import './DuplicateGroupsView.css';
import { opensExternally, openVideoExternally, playButtonTitle, revealInExplorer } from '../appCommands';
import { KEEPER_RULE_LABELS } from '../keybind-defaults';
import { rebuildDuplicateGroups } from '../duplicateGroupRebuild';
import { translateDuplicateReason, translateKeeperReason } from '../duplicateReasonText';
import { formatNumber, t, useT } from '../i18n';

type MetricState = 'best' | 'equal' | 'worse';
export type MetricFlags = Record<string, MetricState>;
type DuplicateGroupView = {
  group: DuplicateGroup;
  videos: Video[];
  groupSize: number;
  totalSize: number;
  searchText: string;
  bestFlags: Map<string, MetricFlags>;
};

type DuplicateGroupViewCacheEntry = {
  videoRefs: Video[];
  view: DuplicateGroupView;
};

type DuplicateGroupViewCache = Map<string, DuplicateGroupViewCacheEntry>;

type DuplicateContextMenuState =
  | {
      kind: 'video';
      x: number;
      y: number;
      groupId: string;
      videoId: string;
    }
  | {
      kind: 'group';
      x: number;
      y: number;
      groupId: string;
    };

type DuplicateRowItemProps = {
  video: Video;
  groupVideoIds: string[];
  groupId: string;
  suggestedKeeperId: string | null;
  manualSuggestedKeeperId: string | null | undefined;
  flags: MetricFlags;
  /** The picture inside the video's black bars, when it has them. */
  pictureSize: { width: number; height: number } | null;
  /** Why this video is not the suggested keeper; shown only while the keeper is not chosen by hand. */
  keeperReason: string | null;
  /** For the suggested keeper: which rule chose it. */
  keeperDecision: string | null;
  isSelected: boolean;
  isLastInGroup: boolean;
  onToggleSelection: (video: Video) => void;
  onPlayVideo: (videoId: string, scopeIds: string[], event?: React.MouseEvent) => void;
  onOpenInReview: (videoId: string, scopeIds: string[]) => void;
  onOpenVideoContextMenu: (event: React.MouseEvent, groupId: string, videoId: string) => void;
};

type DuplicateGalleryCardProps = {
  video: Video;
  groupVideoIds: string[];
  groupId: string;
  isSelected: boolean;
  onToggleSelection: (video: Video) => void;
  onPlayVideo: (videoId: string, scopeIds: string[], event?: React.MouseEvent) => void;
  onOpenInReview: (videoId: string, scopeIds: string[]) => void;
  onOpenVideoContextMenu: (event: React.MouseEvent, groupId: string, videoId: string) => void;
  pictureSize: { width: number; height: number } | null;
  flags: MetricFlags;
  /** 'Suggested keeper' or 'Selected keeper' on the group's keeper; null on the others. */
  keeperLabel: string | null;
  keeperDecision: string | null;
  /** Reports the frame shape of a loaded thumbnail, which sets the row height. */
  onThumbnailAspect: (videoId: string, aspect: number) => void;
};

type DuplicateRowRuntimeData = {
  rows: DuplicateVirtualRow[];
  groupViewsById: Map<string, DuplicateGroupView>;
  videosById: Map<string, Video>;
  selectedIds: Set<string>;
  galleryCardWidth: number;
  dismissGroup: (group: DuplicateGroup) => void;
  selectSuggestedDuplicatesForGroup: (groupView: DuplicateGroupView) => void;
  handleToggleSelection: (video: Video) => void;
  handlePlayVideo: (videoId: string, scopeIds: string[], event?: React.MouseEvent) => void;
  handleOpenInReview: (videoId: string, scopeIds: string[]) => void;
  handleOpenVideoContextMenu: (event: React.MouseEvent, groupId: string, videoId: string) => void;
  handleOpenGroupContextMenu: (event: React.MouseEvent, groupId: string) => void;
  reportThumbnailAspect: (videoId: string, aspect: number) => void;
};

type DuplicateRowRenderSignals = {
  galleryCardWidth: number;
  rowContentVersion: number;
  selectionVersion: number;
  viewMode: DuplicateViewMode;
};

let duplicateRowRuntime: DuplicateRowRuntimeData | null = null;
let duplicateRowRuntimeOwner: symbol | null = null;

function thumbSrc(video: Video): string | null {
  if (video.thumbnails[0]) return `thumb://local/${encodeURIComponent(video.thumbnails[0])}`;
  return video.osThumbnail ?? null;
}

export function bitrateLabel(video: Video): string {
  const bitrate = video.videoBitrate ?? video.totalBitrate;
  if (!bitrate) return t('duplicates.bitrateUnknown');
  return t('duplicates.bitrateValue', { value: formatNumber(Math.round(bitrate / 1000)) });
}

export function computeBestFlags(videos: Video[], pictureSizes: DuplicateGroup['pictureSizes'] = {}): Map<string, MetricFlags> {
  const flags = new Map<string, MetricFlags>();
  for (const v of videos) flags.set(v.id, {});
  if (videos.length < 2) return flags;

  // The keeper's resolution class, of the picture inside black bars when a video has them, so the
  // best-marked resolution is the one the keeper rule prefers.
  const pictureTier = (v: Video) => {
    const picture = pictureSizes[v.id];
    return picture ? resolutionTier(picture.width, picture.height) : resolutionTier(v.width, v.height);
  };
  const qualityMetrics: { key: string; value: (v: Video) => number; higher: boolean }[] = [
    { key: 'resolution', value: pictureTier, higher: true },
    { key: 'fps', value: (v) => v.fps ?? 0, higher: true },
    { key: 'bitrate', value: (v) => v.videoBitrate ?? v.totalBitrate ?? 0, higher: true },
    { key: 'duration', value: (v) => v.durationSecs ?? 0, higher: true },
  ];

  for (const metric of qualityMetrics) {
    const values = videos.map((v) => metric.value(v));
    const best = metric.higher ? Math.max(...values) : Math.min(...values);
    // Resolutions within the keeper's margin count as equal, as they do for the keeper.
    const margin = metric.key === 'resolution' ? best * KEEPER_RESOLUTION_MARGIN_SHARE : 0;
    const isBest = (value: number) => value >= best - margin;
    const allEqual = values.every(isBest);
    for (let i = 0; i < videos.length; i += 1) {
      flags.get(videos[i].id)![metric.key] = allEqual
        ? 'equal'
        : isBest(values[i])
          ? 'best'
          : 'worse';
    }
  }
  const sizes = videos.map((v) => v.sizeBytes ?? 0);
  const bestSize = Math.max(...sizes);
  const allSizesEqual = sizes.every((size) => size === bestSize);
  for (let i = 0; i < videos.length; i += 1) {
    flags.get(videos[i].id)!.size = allSizesEqual ? 'equal' : sizes[i] === bestSize ? 'best' : 'worse';
  }
  return flags;
}

function haveSameVideoRefs(previous: Video[], current: Video[]): boolean {
  return previous.length === current.length
    && previous.every((video, index) => video === current[index]);
}

function buildDuplicateGroupViews(
  groups: DuplicateGroup[],
  videosById: Map<string, Video>,
  previousCache: DuplicateGroupViewCache
) {
  const nextCache: DuplicateGroupViewCache = new Map();
  const views: DuplicateGroupView[] = [];
  let recomputedCount = 0;

  for (const group of groups) {
    const groupVideos = group.videoIds
      .map((id) => videosById.get(id))
      .filter((video): video is Video => Boolean(video));
    const cached = previousCache.get(group.id);
    let view: DuplicateGroupView;

    if (cached && haveSameVideoRefs(cached.videoRefs, groupVideos)) {
      view = cached.view.group === group
        ? cached.view
        : {
            ...cached.view,
            group,
            groupSize: group.videoIds.length,
            bestFlags: cached.view.group.pictureSizes === group.pictureSizes
              ? cached.view.bestFlags
              : computeBestFlags(groupVideos, group.pictureSizes),
          };
    } else {
      recomputedCount += 1;
      view = {
        group,
        videos: groupVideos,
        groupSize: group.videoIds.length,
        totalSize: groupVideos.reduce((sum, video) => sum + (video.sizeBytes ?? 0), 0),
        searchText: groupVideos
          .map((video) => `${video.filename} ${video.path}`)
          .join('\n')
          .toLowerCase(),
        bestFlags: computeBestFlags(groupVideos, group.pictureSizes),
      };
    }

    nextCache.set(group.id, { videoRefs: groupVideos, view });
    views.push(view);
  }

  return { views, cache: nextCache, recomputedCount };
}

export function parentPath(filePath: string): string {
  const lastSeparator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return lastSeparator >= 0 ? filePath.slice(0, lastSeparator) : filePath;
}

function duplicatePairKey(aId: string, bId: string): string {
  return aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
}

function pairKeysForGroup(group: DuplicateGroup): string[] {
  const keys: string[] = [];
  for (let i = 0; i < group.videoIds.length; i += 1) {
    for (let j = i + 1; j < group.videoIds.length; j += 1) {
      keys.push(duplicatePairKey(group.videoIds[i], group.videoIds[j]));
    }
  }
  return keys;
}

export function statusBadgeContent(video: Video) {
  if (video.status === 'keep') {
    return { label: t('duplicates.markedKeep'), icon: <Check size={12} />, className: 'keep' };
  }
  if (video.status === 'delete') {
    return { label: t('duplicates.markedDelete'), icon: <Trash2 size={12} />, className: 'delete' };
  }
  if (video.status === 'skipped') {
    return { label: t('duplicates.skipped'), icon: <SkipForward size={12} />, className: 'skipped' };
  }
  return null;
}

/** Whether a click landed on a button or the checkbox of a row, which must not also open the row in Review. */
export function isRowControl(target: EventTarget): boolean {
  return target instanceof Element && target.closest('button, label') !== null;
}

const DuplicateRowItem = memo(function DuplicateRowItem({
  video,
  groupVideoIds,
  groupId,
  suggestedKeeperId,
  manualSuggestedKeeperId,
  flags,
  pictureSize,
  keeperReason,
  keeperDecision,
  isSelected,
  isLastInGroup,
  onToggleSelection,
  onPlayVideo,
  onOpenInReview,
  onOpenVideoContextMenu,
}: DuplicateRowItemProps) {
  const t = useT();
  const playTitle = useStore((s) => playButtonTitle(video, s.settings));
  const statusBadge = statusBadgeContent(video);
  const thumbnailSrc = thumbSrc(video);
  const chip = (key: string, label: string, title?: string) => {
    const state = flags[key] ?? 'equal';
    return (
      <span key={key} className={`meta-chip ${state}`} title={title}>
        {label}
      </span>
    );
  };

  return (
    <div
      className={`duplicate-row ${suggestedKeeperId === video.id ? 'keeper' : ''} ${video.status !== 'pending' ? `status-${video.status}` : ''} ${video.offline ? 'offline' : ''} ${isSelected ? 'selected' : ''} ${isLastInGroup ? 'last-in-group' : ''}`}
      onClick={(event) => {
        if (!isRowControl(event.target)) onOpenInReview(video.id, groupVideoIds);
      }}
      onContextMenu={(event) => onOpenVideoContextMenu(event, groupId, video.id)}
    >
      <label className="duplicate-select-cell" title={t('duplicates.selectVideo')}>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleSelection(video)}
        />
      </label>
      {thumbnailSrc && <img src={thumbnailSrc} alt="" />}
      <div className="duplicate-row-copy">
        <div className="duplicate-row-title">
          <strong>{video.filename}</strong>
          {statusBadge && (
            <span className={`duplicate-inline-flag ${statusBadge.className}`}>
              {statusBadge.icon}
              {statusBadge.label}
            </span>
          )}
        </div>
        <span className="duplicate-row-path" title={video.path}>
          {parentPath(video.path)}
        </span>
        <span className="duplicate-meta-chips">
          {chip('resolution', formatResolutionLabel(video.width, video.height), formatPictureSizeNote(video.width, video.height, pictureSize))}
          {chip('fps', formatFps(video.fps))}
          {chip('bitrate', bitrateLabel(video))}
          {chip('duration', formatDuration(video.durationSecs))}
          {chip('size', formatSize(video.sizeBytes))}
        </span>
        {keeperReason && <span className="duplicate-row-reason">{t('duplicates.notSuggested', { reason: translateKeeperReason(keeperReason) })}</span>}
      </div>
      {suggestedKeeperId === video.id && (
        <span className="duplicate-keeper-badge" title={keeperDecision ?? undefined}>
          <CheckCircle2 size={13} />
          {manualSuggestedKeeperId === video.id ? t('duplicates.selectedKeeper') : t('duplicates.suggestedKeeper')}
        </span>
      )}
      <button
        className="duplicate-play-btn"
        onClick={(event) => onPlayVideo(video.id, groupVideoIds, event)}
        title={playTitle}
      >
        <Play size={14} />
      </button>
    </div>
  );
});

/** Frame shape of each video's loaded thumbnails, kept for the session so rows keep their height. */
const thumbnailAspects = new Map<string, number>();

const DuplicateGalleryCard = memo(function DuplicateGalleryCard({
  video,
  onThumbnailAspect,
  groupVideoIds,
  groupId,
  isSelected,
  onToggleSelection,
  onPlayVideo,
  onOpenInReview,
  onOpenVideoContextMenu,
  pictureSize,
  flags,
  keeperLabel,
  keeperDecision,
}: DuplicateGalleryCardProps) {
  useT();
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = cardRef.current;
    if (!element) return;
    const handleLoad = (event: Event) => {
      const image = event.target;
      if (image instanceof HTMLImageElement && image.classList.contains('thumb-img') && image.naturalHeight > 0) {
        onThumbnailAspect(video.id, image.naturalWidth / image.naturalHeight);
      }
    };
    // Image load events do not bubble, but an ancestor still sees them while capturing.
    element.addEventListener('load', handleLoad, true);
    return () => element.removeEventListener('load', handleLoad, true);
  }, [onThumbnailAspect, video.id]);

  return (
    <div
      ref={cardRef}
      className="duplicate-gallery-card"
      onContextMenu={(event) => onOpenVideoContextMenu(event, groupId, video.id)}
    >
      <VideoCard
        video={video}
        showSelectionControls
        isSelected={isSelected}
        onToggleSelect={() => onToggleSelection(video)}
        onClick={() => onOpenInReview(video.id, groupVideoIds)}
        onPlay={(_video, event) => onPlayVideo(video.id, groupVideoIds, event)}
        resolutionTitle={formatPictureSizeNote(video.width, video.height, pictureSize)}
        metricFlags={flags}
      />
      {/* Over the thumbnail, so the card keeps the height the gallery rows are measured with. */}
      {keeperLabel && (
        <span className="duplicate-keeper-badge duplicate-gallery-keeper" title={keeperDecision ?? undefined}>
          <CheckCircle2 size={12} />
          {keeperLabel}
        </span>
      )}
    </div>
  );
});

function keeperBadgeLabel(group: DuplicateGroup, videoId: string): string | null {
  if (group.suggestedKeeperId !== videoId) return null;
  return group.manualSuggestedKeeperId === videoId ? t('duplicates.selectedKeeper') : t('duplicates.suggestedKeeper');
}

function keeperDecisionLabel(group: DuplicateGroup): string | null {
  if (!group.keeperRule) return null;
  if (group.keeperRule === 'path') return t('duplicates.keeperDecidedByFileName');
  const rule = KEEPER_RULE_LABELS[group.keeperRule]?.title ?? group.keeperRule;
  return group.keeperTieBreak ? t('duplicates.keeperDecidedByTieBreak', { rule }) : t('duplicates.keeperDecidedBy', { rule });
}

/** Warnings that ask for a look before deleting, and plain facts about how the group matched. */
function groupEvidenceNotes(group: DuplicateGroup): { warnings: string[]; notes: string[] } {
  const warnings: string[] = [];
  if (group.confidence === 'low') {
    if (group.comparedSamples === 1) warnings.push(t('duplicates.warningSingleFrame'));
    if (group.static) warnings.push(t('duplicates.warningLittleMovement'));
  }
  const notes: string[] = [];
  if (group.borderAdjusted) notes.push(t('duplicates.noteBlackBarsIgnored'));
  if (group.flipped) notes.push(t('duplicates.noteMirrored'));
  if (group.partialFingerprint) notes.push(t('duplicates.notePartlyUnreadable'));
  if (group.timingAdjusted) notes.push(t('duplicates.noteTimingAdjusted'));
  if (group.durationDifferenceSecs) notes.push(t('duplicates.noteLengthsDiffer', { seconds: group.durationDifferenceSecs.toFixed(1) }));
  return { warnings, notes };
}

const DuplicateGroupHeaderPanel = memo(function DuplicateGroupHeaderPanel({
  groupView,
  onDismissGroup,
  onSelectSuggestedDeletions,
  onOpenGroupContextMenu,
}: {
  groupView: DuplicateGroupView;
  onDismissGroup: (group: DuplicateGroup) => void;
  onSelectSuggestedDeletions: (groupView: DuplicateGroupView) => void;
  onOpenGroupContextMenu: (event: React.MouseEvent, groupId: string) => void;
}) {
  const t = useT();
  const { warnings, notes } = groupEvidenceNotes(groupView.group);
  const handleCompareGroup = () => {
    if (groupView.videos.length < 2) return;
    const candidateIds = groupView.videos.map((v) => v.id);
    const keeperId = groupView.group.suggestedKeeperId && candidateIds.includes(groupView.group.suggestedKeeperId)
      ? groupView.group.suggestedKeeperId
      : candidateIds[0]!;
    const secondId = candidateIds.find((id) => id !== keeperId) ?? candidateIds[1]!;
    useStore.getState().openCompare(keeperId, secondId, {
      candidateIds,
      suggestedKeeperId: groupView.group.suggestedKeeperId,
      title: t('duplicates.compareGroupTitle'),
    });
  };
  return (
    <div className="duplicate-group-panel duplicate-group-panel-header">
      <div
        className="duplicate-group-header"
        onContextMenu={(event) => onOpenGroupContextMenu(event, groupView.group.id)}
      >
        <div className="duplicate-group-title">
          <span
            className={`duplicate-match-badge ${groupView.group.matchType === 'exact' ? 'exact' : 'potential'}`}
          >
            {groupView.group.matchType === 'exact' ? t('duplicates.exactMatches') : t('duplicates.potentialDuplicates')}
          </span>
          <strong
            title={groupView.group.averageSimilarity != null
              ? t('duplicates.similarityTitle', { weakest: groupView.group.similarity.toFixed(1), average: groupView.group.averageSimilarity.toFixed(1) })
              : undefined}
          >
            {groupView.group.similarity.toFixed(1)}%
          </strong>
          <em className="duplicate-group-fact">{t('duplicates.groupVideoCount', { count: groupView.groupSize })}</em>
          <em className="duplicate-group-fact">{formatSize(groupView.totalSize)}</em>
          {warnings.map((warning) => (
            <span key={warning} className="duplicate-match-badge low-confidence">{warning}</span>
          ))}
          {/* Only the description gives way when the header is narrow; the full text is in the tooltip. */}
          <span className="duplicate-group-notes" title={[translateDuplicateReason(groupView.group.reason), ...notes].join(' · ')}>
            <em>{translateDuplicateReason(groupView.group.reason)}</em>
            {notes.map((note) => <em key={note}>{note}</em>)}
          </span>
        </div>
        <div className="duplicate-group-actions">
          {groupView.videos.length >= 2 && (
            <button
              className="duplicate-group-action-btn"
              onClick={handleCompareGroup}
              title={t('duplicates.compareTitle')}
            >
              <Columns2 size={13} />
              {t('duplicates.compare')}
            </button>
          )}
          <button
            className="duplicate-group-action-btn select"
            onClick={() => onSelectSuggestedDeletions(groupView)}
            title={t('duplicates.selectForDeletionTitle')}
          >
            <Trash2 size={13} />
            {t('duplicates.selectForDeletion')}
          </button>
          <button
            className="duplicate-group-action-btn"
            onClick={() => onDismissGroup(groupView.group)}
          >
            <Ban size={13} />
            {t('duplicates.dismissGroup')}
          </button>
        </div>
      </div>
    </div>
  );
});

function DuplicateVirtualRowRenderer({
  index,
  style,
  ariaAttributes,
}: RowComponentProps<DuplicateRowRenderSignals>) {
  useT();
  const runtime = duplicateRowRuntime;
  if (!runtime) return null;

  const row = runtime.rows[index];
  const groupView = runtime.groupViewsById.get(row.groupId);
  if (!row || !groupView) return null;

  const topGap = row.type === 'group-header' && !row.isFirstGroup ? DUPLICATE_GROUP_GAP : 0;
  const rowStyle = {
    ...style,
    boxSizing: 'border-box' as const,
    paddingLeft: 20,
    paddingRight: 20,
    paddingTop: topGap,
  };

  if (row.type === 'group-header') {
    return (
      <div style={rowStyle} className="duplicate-virtual-row-shell group-header" {...ariaAttributes}>
        <DuplicateGroupHeaderPanel
          groupView={groupView}
          onDismissGroup={runtime.dismissGroup}
          onSelectSuggestedDeletions={runtime.selectSuggestedDuplicatesForGroup}
          onOpenGroupContextMenu={runtime.handleOpenGroupContextMenu}
        />
      </div>
    );
  }

  if (row.type === 'video-row') {
    const video = runtime.videosById.get(row.videoId);
    if (!video) return null;
    return (
      <div style={rowStyle} className="duplicate-virtual-row-shell video-row" {...ariaAttributes}>
        <div className={`duplicate-group-panel duplicate-group-panel-row ${row.isLastInGroup ? 'group-end' : ''}`}>
          <DuplicateRowItem
            video={video}
            groupId={groupView.group.id}
            groupVideoIds={groupView.group.videoIds}
            suggestedKeeperId={groupView.group.suggestedKeeperId}
            manualSuggestedKeeperId={groupView.group.manualSuggestedKeeperId}
            flags={groupView.bestFlags.get(video.id) ?? {}}
            pictureSize={groupView.group.pictureSizes?.[video.id] ?? null}
            keeperReason={groupView.group.manualSuggestedKeeperId ? null : groupView.group.keeperReasons?.[video.id] ?? null}
            keeperDecision={groupView.group.manualSuggestedKeeperId ? null : keeperDecisionLabel(groupView.group)}
            isSelected={runtime.selectedIds.has(video.id)}
            isLastInGroup={row.isLastInGroup}
            onToggleSelection={runtime.handleToggleSelection}
            onPlayVideo={runtime.handlePlayVideo}
            onOpenInReview={runtime.handleOpenInReview}
            onOpenVideoContextMenu={runtime.handleOpenVideoContextMenu}
          />
        </div>
      </div>
    );
  }

  return (
    <div style={rowStyle} className="duplicate-virtual-row-shell gallery-row" {...ariaAttributes}>
      <div className={`duplicate-group-panel duplicate-group-panel-gallery ${row.isLastInGroup ? 'group-end' : ''}`}>
        <div
          className="duplicate-card-grid-row"
          style={{
            gridTemplateColumns: `repeat(${row.videoIds.length}, minmax(0, ${runtime.galleryCardWidth}px))`,
          }}
        >
          {row.videoIds.map((videoId) => {
            const video = runtime.videosById.get(videoId);
            if (!video) return null;
            return (
              <div
                key={video.id}
                className="duplicate-card-grid-cell"
                style={{ height: row.cardHeight }}
              >
                <DuplicateGalleryCard
                  video={video}
                  onThumbnailAspect={runtime.reportThumbnailAspect}
                  groupId={groupView.group.id}
                  groupVideoIds={groupView.group.videoIds}
                  isSelected={runtime.selectedIds.has(video.id)}
                  onToggleSelection={runtime.handleToggleSelection}
                  onPlayVideo={runtime.handlePlayVideo}
                  onOpenInReview={runtime.handleOpenInReview}
                  onOpenVideoContextMenu={runtime.handleOpenVideoContextMenu}
                  pictureSize={groupView.group.pictureSizes?.[video.id] ?? null}
                  flags={groupView.bestFlags.get(video.id) ?? {}}
                  keeperLabel={keeperBadgeLabel(groupView.group, video.id)}
                  keeperDecision={groupView.group.manualSuggestedKeeperId ? null : keeperDecisionLabel(groupView.group)}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export interface DuplicateGroupsViewProps {
  onFindDuplicates?: () => void;
  onSwitchDuplicateMethod?: () => void;
  onOpenDuplicateSettings?: () => void;
}

function DuplicateGroupsView({
  onFindDuplicates,
  onSwitchDuplicateMethod,
  onOpenDuplicateSettings,
}: DuplicateGroupsViewProps) {
  const t = useT();
  const videos = useStore((s) => s.videos);
  const groups = useStore((s) => s.duplicateGroups);
  const duplicatesEnabled = useStore((s) => s.settings.duplicates.enabled);
  const isFindingDuplicates = useStore((s) => s.isFindingDuplicates);
  const duplicateProgress = useStore((s) => s.duplicateProgress);
  const duplicateRun = useStore((s) => s.duplicateRun);
  const otherMethod = useStore(otherDuplicateMethod);
  const queuedActions = useStore((s) => s.queuedActions);
  const viewMode = useStore((s) => s.duplicateViewMode);
  const reviewMode = useStore((s) => s.reviewMode);
  const setVideoStatusesBatch = useStore((s) => s.setVideoStatusesBatch);
  const enterReviewAndPlay = useStore((s) => s.enterReviewAndPlay);
  const protectKeep = useStore((s) => s.settings.duplicates.protectKeep);
  const protectSkipped = useStore((s) => s.settings.duplicates.protectSkipped);
  const duplicatePathFilter = useStore((s) => s.duplicatePathFilter);
  const duplicateMinSimilarity = useStore((s) => s.duplicateMinSimilarity);
  const setDuplicatePathFilter = useStore((s) => s.setDuplicatePathFilter);
  const setDuplicateMinSimilarity = useStore((s) => s.setDuplicateMinSimilarity);
  const duplicateSortBy = useStore((s) => s.duplicateSortBy);
  const duplicateSortOrder = useStore((s) => s.duplicateSortOrder);
  const setDuplicateGroups = useStore((s) => s.setDuplicateGroups);
  const setManualDuplicateKeeper = useStore((s) => s.setManualDuplicateKeeper);
  const setDuplicateScrollTop = useStore((s) => s.setDuplicateScrollTop);
  const addIgnoredDuplicatePairs = useStore((s) => s.addIgnoredDuplicatePairs);
  const removeIgnoredDuplicatePairs = useStore((s) => s.removeIgnoredDuplicatePairs);
  const pushToast = useStore((s) => s.pushToast);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [contextMenu, setContextMenu] = useState<DuplicateContextMenuState | null>(null);
  const [listShellNode, setListShellNode] = useState<HTMLDivElement | null>(null);
  const listRef = useRef<ListImperativeAPI | null>(null);
  const previousReviewModeRef = useRef(reviewMode);
  const restoringScrollRef = useRef(false);
  const lastRowsRef = useRef<DuplicateVirtualRow[] | null>(null);
  const rowContentVersionRef = useRef(0);
  const lastSelectedIdsRef = useRef(selectedIds);
  const selectionVersionRef = useRef(0);
  const groupViewCacheRef = useRef<DuplicateGroupViewCache>(new Map());
  const runtimeOwnerRef = useRef(Symbol('duplicate-row-runtime'));
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const activeVideos = useActiveValue(videos, !reviewMode);
  const activeGroups = useActiveValue(groups, !reviewMode);

  const videosById = useMemo(
    () => new Map(activeVideos.map((video) => [video.id, video])),
    [activeVideos]
  );

  const groupViews = useMemo<DuplicateGroupView[]>(() => {
    const startedAt = performance.now();
    const built = buildDuplicateGroupViews(activeGroups, videosById, groupViewCacheRef.current);
    groupViewCacheRef.current = built.cache;
    recordDevPerf('duplicates.groupViews.compute', performance.now() - startedAt, {
      items: built.recomputedCount,
    });
    return built.views;
  }, [activeGroups, videosById]);

  const visibleGroupViews = useMemo(() => {
    const startedAt = performance.now();
    const pathQuery = duplicatePathFilter.trim().toLowerCase();
    const filtered = groupViews.filter(({ group, searchText }) => {
      if (group.similarity < duplicateMinSimilarity) return false;
      if (!pathQuery) return true;
      return searchText.includes(pathQuery);
    });

    const isLow = (view: DuplicateGroupView) => (view.group.confidence === 'low' ? 1 : 0);
    const sorted = [...filtered].sort((a, b) => {
      // Matches that need a check stay after the others in either sort order.
      if (isLow(a) !== isLow(b)) return isLow(a) - isLow(b);
      let diff = 0;
      if (duplicateSortBy === 'similarity') diff = a.group.similarity - b.group.similarity;
      else if (duplicateSortBy === 'groupSize') diff = a.groupSize - b.groupSize;
      else if (duplicateSortBy === 'totalSize') diff = a.totalSize - b.totalSize;
      if (diff === 0 && duplicateSortBy !== 'groupSize') diff = a.groupSize - b.groupSize;
      if (diff === 0 && duplicateSortBy !== 'totalSize') diff = a.totalSize - b.totalSize;
      if (diff === 0) diff = b.group.similarity - a.group.similarity;
      return duplicateSortOrder === 'asc' ? diff : -diff;
    });
    recordDevPerf('duplicates.visibleGroups.compute', performance.now() - startedAt, {
      items: filtered.length,
    });
    return sorted;
  }, [
    duplicateMinSimilarity,
    duplicatePathFilter,
    duplicateSortBy,
    duplicateSortOrder,
    groupViews,
  ]);

  const groupViewsById = useMemo(
    () => new Map(visibleGroupViews.map((groupView) => [groupView.group.id, groupView])),
    [visibleGroupViews]
  );

  const visibleVideoIds = useMemo(() => {
    const ids = new Set<string>();
    for (const groupView of visibleGroupViews) {
      for (const video of groupView.videos) ids.add(video.id);
    }
    return ids;
  }, [visibleGroupViews]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(Array.from(prev).filter((id) => visibleVideoIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleVideoIds]);

  useEffect(() => {
    if (!contextMenu) return;
    if (!groupViewsById.has(contextMenu.groupId)) {
      setContextMenu(null);
      return;
    }
    if (contextMenu.kind === 'video' && !visibleVideoIds.has(contextMenu.videoId)) {
      setContextMenu(null);
    }
  }, [contextMenu, groupViewsById, visibleVideoIds]);

  // The list shell unmounts while empty or scanning, so observe the node whenever it mounts.
  useEffect(() => {
    if (!listShellNode) {
      setDimensions({ width: 0, height: 0 });
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDimensions({ width, height });
    });
    observer.observe(listShellNode);
    return () => observer.disconnect();
  }, [listShellNode]);

  const isProtectedFromSuggestion = useCallback((video: Video) => (
    (protectKeep && video.status === 'keep') ||
    (protectSkipped && video.status === 'skipped')
  ), [protectKeep, protectSkipped]);

  const getMarkableDuplicateIds = useCallback((scopeGroups: DuplicateGroupView[]) => {
    const ids: string[] = [];
    for (const { group, videos: groupVideos } of scopeGroups) {
      // With the suggested keeper already marked for deletion, marking the rest would delete every copy.
      if (groupVideos.some((video) => video.id === group.suggestedKeeperId && video.status === 'delete')) continue;
      for (const video of groupVideos) {
        if (group.suggestedKeeperId === video.id) continue;
        if (isProtectedFromSuggestion(video)) continue;
        ids.push(video.id);
      }
    }
    return ids;
  }, [isProtectedFromSuggestion]);

  useEffect(() => {
    completeDevInteractionOnNextPaint('duplicates.sort');
  }, [
    duplicateSortBy,
    duplicateSortOrder,
    duplicateMinSimilarity,
    duplicatePathFilter,
    visibleGroupViews,
  ]);

  useEffect(() => {
    completeDevInteractionOnNextPaint('duplicates.select');
  }, [selectedIds]);

  const toggleVideoSelection = useCallback((video: Video) => {
    beginDevInteraction('duplicates.select');
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(video.id)) next.delete(video.id);
      else next.add(video.id);
      return next;
    });
  }, []);

  const openVideoContextMenu = useCallback((event: React.MouseEvent, groupId: string, videoId: string) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      kind: 'video',
      x: event.clientX,
      y: event.clientY,
      groupId,
      videoId,
    });
  }, []);

  const openGroupContextMenu = useCallback((event: React.MouseEvent, groupId: string) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      kind: 'group',
      x: event.clientX,
      y: event.clientY,
      groupId,
    });
  }, []);

  const openReview = useCallback((videoId: string, scopeIds: string[], autoPlay: boolean) => {
    const currentScrollTop = listRef.current?.element?.scrollTop;
    if (typeof currentScrollTop === 'number' && Number.isFinite(currentScrollTop)) {
      setDuplicateScrollTop(currentScrollTop);
    }
    beginDevInteraction('review.enter');
    enterReviewAndPlay(videoId, scopeIds, { autoPlay });
  }, [enterReviewAndPlay, setDuplicateScrollTop]);

  const handleOpenInReview = useCallback((videoId: string, scopeIds: string[]) => {
    openReview(videoId, scopeIds, false);
  }, [openReview]);

  const handlePlayVideo = useCallback((videoId: string, scopeIds: string[], event?: React.MouseEvent) => {
    const video = videosById.get(videoId);
    if (video && opensExternally(video, event)) openVideoExternally(video.path);
    else openReview(videoId, scopeIds, true);
  }, [openReview, videosById]);

  const selectSuggestedDuplicates = () => {
    const startedAt = performance.now();
    setSelectedIds(new Set(getMarkableDuplicateIds(visibleGroupViews)));
    measureDevNextPaint('duplicates.selectSuggested.nextPaint', startedAt);
  };

  const withGroupSelected = useCallback((previousIds: Set<string>, groupView: DuplicateGroupView) => {
    const groupVideoIds = new Set(groupView.group.videoIds);
    const nextIds = new Set(Array.from(previousIds).filter((id) => !groupVideoIds.has(id)));
    for (const id of getMarkableDuplicateIds([groupView])) nextIds.add(id);
    if (
      nextIds.size === previousIds.size &&
      Array.from(nextIds).every((id) => previousIds.has(id))
    ) return previousIds;
    return nextIds;
  }, [getMarkableDuplicateIds]);

  const selectSuggestedDuplicatesForGroup = useCallback((groupView: DuplicateGroupView) => {
    setSelectedIds((previousIds) => withGroupSelected(previousIds, groupView));
  }, [withGroupSelected]);

  // A selection made for one keeper can hold the next one (Mark as selected keeper, another keeper
  // order), and marking it would delete every copy; such a group's selection is made again.
  const keepersSeenRef = useRef(new Map<string, string | null>());
  useEffect(() => {
    const changed = visibleGroupViews.filter(({ group }) => {
      const before = keepersSeenRef.current.get(group.id);
      keepersSeenRef.current.set(group.id, group.suggestedKeeperId);
      return before !== undefined && before !== group.suggestedKeeperId;
    });
    if (changed.length === 0) return;
    setSelectedIds((previousIds) => changed.reduce(
      (ids, groupView) => (groupView.group.videoIds.some((id) => ids.has(id)) ? withGroupSelected(ids, groupView) : ids),
      previousIds,
    ));
  }, [visibleGroupViews, withGroupSelected]);

  const markSelectedDuplicates = () => {
    const startedAt = performance.now();
    // Checked again now: a keeper marked Delete after selecting (or selected too) would leave no copy,
    // so the rest of its group stays unmarked.
    const held = new Set(visibleGroupViews
      .filter(({ group }) => group.suggestedKeeperId && (videosById.get(group.suggestedKeeperId)?.status === 'delete' || selectedIds.has(group.suggestedKeeperId)))
      .flatMap(({ group }) => group.videoIds.filter((id) => id !== group.suggestedKeeperId)));
    const existing = Array.from(selectedIds).filter((id) => Boolean(videosById.get(id)));
    const ids = existing.filter((id) => !held.has(id));
    const skipped = existing.length - ids.length;
    const skippedNote = skipped > 0 ? t(skipped === 1 ? 'duplicates.skippedNoteOne' : 'duplicates.skippedNoteOther', { count: skipped }) : '';
    if (ids.length === 0) {
      if (skipped > 0) pushToast({ title: t('duplicates.nothingMarked'), detail: skippedNote.trim(), kind: 'warning' });
      return;
    }
    setVideoStatusesBatch(ids, 'delete');
    measureDevNextPaint('duplicates.markSelected.nextPaint', startedAt);
    pushToast({
      title: t('duplicates.markedTitle'),
      detail: t(ids.length === 1 ? 'duplicates.markedDetailOne' : 'duplicates.markedDetailOther', { count: ids.length, note: skippedNote }),
      kind: skipped > 0 ? 'warning' : 'success',
    });
  };

  const selectedCount = selectedIds.size;
  const selectedPair = useMemo(() => {
    if (selectedIds.size !== 2) return null;
    const ids = Array.from(selectedIds);
    const groupView =
      visibleGroupViews.find(({ group }) => ids.every((id) => group.videoIds.includes(id))) ?? null;
    return groupView ? { ids: ids as [string, string], group: groupView.group } : null;
  }, [selectedIds, visibleGroupViews]);

  const ignorePairsWithUndo = useCallback((
    nextIgnoredPairKeys: string[],
    groupsToHide: DuplicateGroup[],
    selectionIdsToRemove: string[],
    title: string,
    detail: string,
    // Groups rebuilt without the ignored pairs; they take the place of the hidden groups.
    replacementGroups: DuplicateGroup[] = []
  ) => {
    if (nextIgnoredPairKeys.length === 0) return;
    const hiddenGroupIds = new Set(groupsToHide.map((group) => group.id));
    const replacementIds = new Set(replacementGroups.map((group) => group.id));
    const removedGroups =
      hiddenGroupIds.size > 0
        ? groups.filter((group) => hiddenGroupIds.has(group.id))
        : [];
    addIgnoredDuplicatePairs(nextIgnoredPairKeys);
    if (hiddenGroupIds.size > 0) {
      let replaced = false;
      setDuplicateGroups(groups.flatMap((group) => {
        if (!hiddenGroupIds.has(group.id)) return [group];
        if (replaced) return [];
        replaced = true;
        return replacementGroups;
      }));
    }
    if (selectionIdsToRemove.length > 0) {
      const idsToRemove = new Set(selectionIdsToRemove);
      setSelectedIds((previousIds) => {
        if (!selectionIdsToRemove.some((id) => previousIds.has(id))) return previousIds;
        return new Set(Array.from(previousIds).filter((id) => !idsToRemove.has(id)));
      });
    }
    pushToast({
      title,
      detail,
      kind: 'info',
      durationMs: 8000,
      actionLabel: t('duplicates.undo'),
      action: () => {
        removeIgnoredDuplicatePairs(nextIgnoredPairKeys);
        if (removedGroups.length > 0) {
          const currentGroups = useStore.getState().duplicateGroups.filter((group) => !replacementIds.has(group.id));
          const currentIds = new Set(currentGroups.map((group) => group.id));
          const toRestore = removedGroups.filter((group) => !currentIds.has(group.id));
          if (toRestore.length > 0 || replacementIds.size > 0) {
            setDuplicateGroups([...currentGroups, ...toRestore]);
          }
        }
      },
    });
  }, [
    addIgnoredDuplicatePairs,
    groups,
    pushToast,
    removeIgnoredDuplicatePairs,
    setDuplicateGroups,
    t,
  ]);

  const dismissGroup = useCallback((group: DuplicateGroup) => {
    ignorePairsWithUndo(
      pairKeysForGroup(group),
      [group],
      group.videoIds,
      t('duplicates.groupDismissedTitle'),
      t('duplicates.groupDismissedDetail')
    );
  }, [ignorePairsWithUndo, t]);

  const dismissSelectedPair = () => {
    if (!selectedPair) return;
    const { group } = selectedPair;
    const pairKey = duplicatePairKey(selectedPair.ids[0], selectedPair.ids[1]);
    if (group.videoIds.length === 2 || !group.pairs) {
      const hideCurrentGroup = group.videoIds.length === 2 ? [group] : [];
      ignorePairsWithUndo(
        [pairKey],
        hideCurrentGroup,
        selectedPair.ids,
        t('duplicates.pairNotMatchTitle'),
        hideCurrentGroup.length > 0
          ? t('duplicates.pairIgnoredDetail')
          : t('duplicates.pairIgnoredRebuildDetail')
      );
      return;
    }
    // The group keeps its other matches: rebuilt without this pair it may stay whole or split.
    const rebuilt = rebuildDuplicateGroups([group], { ignoredPairKeys: new Set([pairKey]) }, videosById);
    ignorePairsWithUndo(
      [pairKey],
      [group],
      selectedPair.ids,
      t('duplicates.pairNotMatchTitle'),
      rebuilt.length === 1
        ? t('duplicates.pairIgnoredRestMatchesDetail')
        : t('duplicates.pairIgnoredRebuiltDetail'),
      rebuilt
    );
  };

  const excludeVideoFromGroup = useCallback((group: DuplicateGroup, videoId: string) => {
    if (!group.videoIds.includes(videoId)) return;

    const pairKeys = group.videoIds
      .filter((id) => id !== videoId)
      .map((id) => duplicatePairKey(videoId, id));
    if (pairKeys.length === 0) return;

    const originalGroupIndex = groups.findIndex((entry) => entry.id === group.id);
    // Without the video, the rest is rebuilt from the matches that remain between them.
    const rebuilt = rebuildDuplicateGroups([group], { removedVideoIds: new Set([videoId]) }, videosById);
    const rebuiltIds = new Set(rebuilt.map((entry) => entry.id));
    const nextGroups = groups.flatMap((entry) => (entry.id === group.id ? rebuilt : [entry]));

    addIgnoredDuplicatePairs(pairKeys);
    setDuplicateGroups(nextGroups);
    setSelectedIds((prev) => {
      if (!prev.has(videoId)) return prev;
      const next = new Set(prev);
      next.delete(videoId);
      return next;
    });

    const removedVideo = videosById.get(videoId);
    pushToast({
      title: t('duplicates.videoExcludedTitle'),
      detail: removedVideo
        ? t('duplicates.videoExcludedDetail', { filename: removedVideo.filename })
        : t('duplicates.videoExcludedDetailUnknown'),
      kind: 'info',
      durationMs: 8000,
      actionLabel: t('duplicates.undo'),
      action: () => {
        removeIgnoredDuplicatePairs(pairKeys);
        const currentGroups = useStore.getState().duplicateGroups;
        const withoutGroup = currentGroups.filter((entry) => entry.id !== group.id && !rebuiltIds.has(entry.id));
        const restoredGroups = [...withoutGroup];
        const insertIndex = originalGroupIndex >= 0
          ? Math.min(originalGroupIndex, restoredGroups.length)
          : restoredGroups.length;
        restoredGroups.splice(insertIndex, 0, group);
        setDuplicateGroups(restoredGroups);
      },
    });
  }, [
    addIgnoredDuplicatePairs,
    groups,
    pushToast,
    removeIgnoredDuplicatePairs,
    setDuplicateGroups,
    t,
    videosById,
  ]);

  const handleSetSelectedKeeper = useCallback((groupId: string, videoId: string | null) => {
    setManualDuplicateKeeper(groupId, videoId);
    const group = groupViewsById.get(groupId);
    const video = videoId ? videosById.get(videoId) : null;
    if (videoId && group && video) {
      pushToast({
        title: t('duplicates.selectedKeeperUpdatedTitle'),
        detail: t('duplicates.selectedKeeperUpdatedDetail', { filename: video.filename }),
        kind: 'success',
      });
      return;
    }
    if (group) {
      pushToast({
        title: t('duplicates.keeperOverrideClearedTitle'),
        detail: t('duplicates.keeperOverrideClearedDetail'),
        kind: 'info',
      });
    }
  }, [groupViewsById, pushToast, setManualDuplicateKeeper, t, videosById]);

  // Phone videos often report their size before rotation, so the loaded thumbnails correct it.
  const [thumbnailAspectVersion, setThumbnailAspectVersion] = useState(0);
  const aspectFrameRef = useRef(0);
  useEffect(() => () => window.cancelAnimationFrame(aspectFrameRef.current), []);
  const reportThumbnailAspect = useCallback((videoId: string, aspect: number) => {
    const known = thumbnailAspects.get(videoId);
    if (known && Math.abs(known - aspect) < 0.01) return;
    thumbnailAspects.set(videoId, aspect);
    window.cancelAnimationFrame(aspectFrameRef.current);
    // One row update for all thumbnails that load in the same frame.
    aspectFrameRef.current = window.requestAnimationFrame(() => setThumbnailAspectVersion((version) => version + 1));
  }, []);

  const galleryLayout = useMemo(
    () => computeDuplicateGalleryLayout(dimensions.width),
    [dimensions.width]
  );

  const virtualRows = useMemo(() => {
    if (viewMode === 'rows') {
      return buildDuplicateRowsRows(visibleGroupViews);
    }
    const aspectOf = (videoId: string) => {
      const measured = thumbnailAspects.get(videoId);
      if (measured) return measured;
      const video = videosById.get(videoId);
      return video?.width && video.height ? video.width / video.height : null;
    };
    return buildDuplicateGalleryRows(visibleGroupViews, galleryLayout, aspectOf);
    // thumbnailAspectVersion: the measured shapes live outside React state.
  }, [galleryLayout, thumbnailAspectVersion, videosById, viewMode, visibleGroupViews]);

  if (lastRowsRef.current !== virtualRows) {
    lastRowsRef.current = virtualRows;
    rowContentVersionRef.current += 1;
  }

  if (lastSelectedIdsRef.current !== selectedIds) {
    lastSelectedIdsRef.current = selectedIds;
    selectionVersionRef.current += 1;
  }

  const getItemSize = useCallback(
    (index: number) => getDuplicateVirtualRowHeight(virtualRows[index]!),
    [virtualRows]
  );

  const itemData = useMemo<DuplicateRowRuntimeData>(() => ({
    rows: virtualRows,
    groupViewsById,
    videosById,
    selectedIds,
    galleryCardWidth: galleryLayout.cardWidth,
    dismissGroup,
    selectSuggestedDuplicatesForGroup,
    handleToggleSelection: toggleVideoSelection,
    handlePlayVideo,
    handleOpenInReview,
    handleOpenVideoContextMenu: openVideoContextMenu,
    handleOpenGroupContextMenu: openGroupContextMenu,
    reportThumbnailAspect,
  }), [
    dismissGroup,
    galleryLayout.cardWidth,
    groupViewsById,
    openGroupContextMenu,
    openVideoContextMenu,
    handleOpenInReview,
    handlePlayVideo,
    reportThumbnailAspect,
    selectSuggestedDuplicatesForGroup,
    selectedIds,
    toggleVideoSelection,
    videosById,
    virtualRows,
  ]);

  duplicateRowRuntimeOwner = runtimeOwnerRef.current;
  duplicateRowRuntime = itemData;

  useLayoutEffect(() => {
    duplicateRowRuntimeOwner = runtimeOwnerRef.current;
    duplicateRowRuntime = itemData;
    return () => {
      if (duplicateRowRuntimeOwner !== runtimeOwnerRef.current) return;
      duplicateRowRuntimeOwner = null;
      duplicateRowRuntime = null;
    };
  }, [itemData]);

  const rowRenderSignals = useMemo<DuplicateRowRenderSignals>(() => ({
    galleryCardWidth: galleryLayout.cardWidth,
    rowContentVersion: rowContentVersionRef.current,
    selectionVersion: selectionVersionRef.current,
    viewMode,
  }), [galleryLayout.cardWidth, selectedIds, viewMode, virtualRows]);

  useLayoutEffect(() => {
    const wasReviewMode = previousReviewModeRef.current;
    previousReviewModeRef.current = reviewMode;
    if (reviewMode) restoringScrollRef.current = false;
    else if (wasReviewMode) restoringScrollRef.current = true;

    // Read, not subscribed: as a dependency every scroll event re-ran this and, with smooth wheel
    // scrolling a frame ahead of the stored value, pulled the list back to where it just was.
    const duplicateScrollTop = useStore.getState().duplicateScrollTop;
    const element = listRef.current?.element;
    if (!element) return;
    if (Math.abs(element.scrollTop - duplicateScrollTop) > 1) {
      element.scrollTop = duplicateScrollTop;
    }
    if (!restoringScrollRef.current) return;

    let frameOne = 0;
    let frameTwo = 0;
    const restore = () => {
      const element = listRef.current?.element;
      if (!element) return;
      if (Math.abs(element.scrollTop - duplicateScrollTop) > 1) {
        element.scrollTop = duplicateScrollTop;
      }
    };
    frameOne = window.requestAnimationFrame(() => {
      restore();
      frameTwo = window.requestAnimationFrame(() => {
        restore();
        restoringScrollRef.current = false;
      });
    });
    return () => {
      window.cancelAnimationFrame(frameOne);
      window.cancelAnimationFrame(frameTwo);
    };
  }, [dimensions.height, dimensions.width, reviewMode, viewMode, virtualRows.length]);

  const handleRowsRendered = useCallback(({ startIndex }: { startIndex: number; stopIndex: number }) => {
    const row = virtualRows[startIndex];
    if (row) useStore.getState().setDuplicatePosition({ group: row.groupIndex, total: visibleGroupViews.length });
  }, [virtualRows, visibleGroupViews.length]);
  useEffect(() => () => useStore.getState().setDuplicatePosition(null), []);

  const duplicateGroupJump = useStore((s) => s.duplicateGroupJump);
  const handledGroupJumpRef = useRef(duplicateGroupJump?.id ?? 0);
  useEffect(() => {
    if (!duplicateGroupJump || handledGroupJumpRef.current === duplicateGroupJump.id || reviewMode) return;
    const rowIndex = virtualRows.findIndex((row) => row.type === 'group-header' && row.groupIndex === duplicateGroupJump.index);
    if (rowIndex < 0) return;
    handledGroupJumpRef.current = duplicateGroupJump.id;
    listRef.current?.scrollToRow({ index: rowIndex, align: 'start' });
  }, [duplicateGroupJump, reviewMode, virtualRows]);

  const handleScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
    if (reviewMode || restoringScrollRef.current) return;
    setDuplicateScrollTop(event.currentTarget.scrollTop);
  }, [reviewMode, setDuplicateScrollTop]);

  const visibleVideoCount = useMemo(
    () => visibleGroupViews.reduce((sum, groupView) => sum + groupView.groupSize, 0),
    [visibleGroupViews]
  );

  const contextMenuGroup = contextMenu ? groupViewsById.get(contextMenu.groupId) ?? null : null;
  const contextMenuVideo =
    contextMenu?.kind === 'video'
      ? videosById.get(contextMenu.videoId) ?? null
      : null;

  const handleCopyPath = useCallback(async (pathValue: string) => {
    try {
      await copyTextToClipboard(pathValue);
      pushToast({
        title: t('duplicates.pathCopied'),
        detail: buildCopyPathSuccessDetail(pathValue),
        kind: 'success',
      });
    } catch (error) {
      console.error('Failed to copy path:', error);
      pushToast({
        title: t('duplicates.copyFailed'),
        detail: t('duplicates.copyFailedDetail'),
        kind: 'error',
      });
    }
  }, [pushToast, t]);

  const contextMenuItems = useMemo(() => {
    if (!contextMenuGroup) return [];
    if (contextMenu?.kind === 'group') {
      return buildDuplicateGroupHeaderMenu({
        group: contextMenuGroup.group,
        canPlaySelectedKeeper: canPlayDuplicateGroupKeeper(contextMenuGroup.group, videosById),
        onDismissGroup: () => dismissGroup(contextMenuGroup.group),
        onSelectSuggestedDeletions: () => selectSuggestedDuplicatesForGroup(contextMenuGroup),
        onClearManualKeeperOverride: () => handleSetSelectedKeeper(contextMenuGroup.group.id, null),
        onPlaySelectedKeeper: () => {
          const keeperId = contextMenuGroup.group.suggestedKeeperId;
          if (!keeperId) return;
          handlePlayVideo(keeperId, contextMenuGroup.group.videoIds);
        },
      });
    }
    if (!contextMenuVideo) return [];
    return buildDuplicateVideoMenu({
      onPlay: opensExternally(contextMenuVideo) ? undefined : () => handlePlayVideo(contextMenuVideo.id, contextMenuGroup.group.videoIds),
      onOpenInReview: () => handleOpenInReview(contextMenuVideo.id, contextMenuGroup.group.videoIds),
      onOpenExternal: () => {
        openVideoExternally(contextMenuVideo.path);
      },
      onReveal: () => {
        revealInExplorer(contextMenuVideo.path);
      },
      onMarkDelete: () => setVideoStatusesBatch([contextMenuVideo.id], 'delete'),
      onMarkKeep: () => setVideoStatusesBatch([contextMenuVideo.id], 'keep'),
      onResetPending: () => setVideoStatusesBatch([contextMenuVideo.id], 'pending'),
      onExcludeFromGroup: () => excludeVideoFromGroup(contextMenuGroup.group, contextMenuVideo.id),
      onSetSelectedKeeper: () => handleSetSelectedKeeper(contextMenuGroup.group.id, contextMenuVideo.id),
      onCopyPath: () => {
        void handleCopyPath(contextMenuVideo.path);
      },
    });
  }, [
    contextMenu,
    contextMenuGroup,
    contextMenuVideo,
    dismissGroup,
    excludeVideoFromGroup,
    handleCopyPath,
    handleOpenInReview,
    handlePlayVideo,
    handleSetSelectedKeeper,
    selectSuggestedDuplicatesForGroup,
    setVideoStatusesBatch,
    videosById,
  ]);

  const renderToolbar = () => (
    <div className="duplicate-toolbar">
      <div>
        <h2>{t('duplicates.title')}</h2>
        <span>
          {t('duplicates.toolbarSummary', { visible: visibleGroupViews.length, total: activeGroups.length, videos: visibleVideoCount })}
        </span>
      </div>
      <div className="duplicate-toolbar-actions">
        <button
          className="duplicate-action-btn secondary"
          onClick={selectSuggestedDuplicates}
          title={t('duplicates.selectSuggestedTitle')}
        >
          {t('duplicates.selectSuggestedDeletions')}
        </button>
        {selectedCount > 0 && (
          <button
            className="duplicate-action-btn secondary"
            onClick={() => setSelectedIds(new Set())}
          >
            {t('duplicates.clearSelected')}
          </button>
        )}
        <button
          className="duplicate-action-btn secondary"
          onClick={dismissSelectedPair}
          disabled={!selectedPair}
          title={selectedPair ? t('duplicates.notAMatchTitleSelected') : t('duplicates.notAMatchTitleUnselected')}
        >
          <Ban size={14} />
          {t('duplicates.notAMatch')}
        </button>
        <button
          className="duplicate-action-btn"
          onClick={markSelectedDuplicates}
          disabled={selectedCount === 0}
          title={t('duplicates.markSelectedTitle')}
        >
          <Trash2 size={14} />
          {selectedCount > 0 ? t('duplicates.markSelectedAsDeleteCount', { count: selectedCount }) : t('duplicates.markSelectedAsDelete')}
        </button>
      </div>
    </div>
  );

  if (activeGroups.length === 0) {
    const findingPartialClips = isPartialClipsRunning(isFindingDuplicates, duplicateProgress?.stage ?? null);
    const findingDuplicates = isFindingDuplicates && !findingPartialClips;
    const queuedDuplicates = queuedActions.some((action) => queuedActionKey(action) === 'find-duplicates');
    const queuedOtherMethod = queuedActions.some(
      (action) => queuedActionKey(action) === `switch-duplicate-method:${otherMethod}`,
    );
    const tooFewVideos = videos.length < 2;

    if (!duplicatesEnabled) {
      return (
        <div className="duplicate-empty">
          <CopyCheck size={28} aria-hidden="true" />
          <h2>{t('duplicates.disabledTitle')}</h2>
          <p>{t('duplicates.disabledDetail')}</p>
          {onOpenDuplicateSettings && (
            <div className="duplicate-empty-actions">
              <button type="button" className="duplicate-action-btn secondary" onClick={onOpenDuplicateSettings}>
                <SlidersHorizontal size={14} />
                {t('duplicates.duplicateSettings')}
              </button>
            </div>
          )}
        </div>
      );
    }

    if (findingDuplicates) {
      return (
        <div className="duplicate-empty">
          <RefreshCw size={26} className="duplicate-empty-spin" aria-hidden="true" />
          <h2>{t('duplicates.findingTitle')}</h2>
          <p>
            {duplicateProgress
              ? (duplicateProgress.total > 0 ? t('duplicates.progress', { stage: duplicateProgress.stage, current: duplicateProgress.current, total: duplicateProgress.total }) : duplicateProgress.stage)
              : t('duplicates.scanningLoaded')}
          </p>
        </div>
      );
    }

    if (duplicateRun) {
      return (
        <div className="duplicate-empty">
          <CopyCheck size={28} aria-hidden="true" />
          <h2>{t('duplicates.noGroupsTitle')}</h2>
          <p>{t('duplicates.noGroupsDetail')}</p>
          <div className="duplicate-empty-actions">
            {onFindDuplicates && (
              <button
                type="button"
                className="duplicate-action-btn"
                onClick={onFindDuplicates}
                disabled={tooFewVideos}
              >
                <RefreshCw size={14} />
                {queuedDuplicates ? t('duplicates.queuedRunAgain') : t('duplicates.runAgain')}
              </button>
            )}
            {onSwitchDuplicateMethod && (
              <button
                type="button"
                className="duplicate-action-btn secondary"
                onClick={onSwitchDuplicateMethod}
                disabled={tooFewVideos}
              >
                {queuedOtherMethod ? t('duplicates.queuedMethod', { method: DUPLICATE_METHOD_NAMES[otherMethod] }) : t('duplicates.runAgainWithMethod', { method: DUPLICATE_METHOD_NAMES[otherMethod] })}
              </button>
            )}
            {onOpenDuplicateSettings && (
              <button type="button" className="duplicate-action-btn secondary" onClick={onOpenDuplicateSettings}>
                <SlidersHorizontal size={14} />
                {t('duplicates.duplicateSettings')}
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="duplicate-empty">
        <CopyCheck size={28} aria-hidden="true" />
        <h2>{t('duplicates.findTitle')}</h2>
        <p>{t('duplicates.findDetail')}</p>
        <div className="duplicate-empty-actions">
          {onFindDuplicates && (
            <button
              type="button"
              className="duplicate-action-btn"
              onClick={onFindDuplicates}
              disabled={tooFewVideos}
            >
              <CopyCheck size={14} />
              {queuedDuplicates ? t('duplicates.queuedFindDuplicates') : t('duplicates.findDuplicates')}
            </button>
          )}
          {onOpenDuplicateSettings && (
            <button type="button" className="duplicate-action-btn secondary" onClick={onOpenDuplicateSettings}>
              <SlidersHorizontal size={14} />
              {t('duplicates.duplicateSettings')}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="duplicate-groups-view">
      {renderToolbar()}
      <div className="duplicate-list-shell" ref={setListShellNode}>
        {visibleGroupViews.length === 0 ? (
          <div className="duplicate-empty duplicate-empty-panel">
            <h2>{t('duplicates.noGroupsMatchFiltersTitle')}</h2>
            <p>{t('duplicates.noGroupsMatchFiltersDetail')}</p>
            <div className="duplicate-empty-actions">
              <button
                type="button"
                className="duplicate-action-btn"
                onClick={() => {
                  setDuplicatePathFilter('');
                  setDuplicateMinSimilarity(0);
                }}
              >
                {t('duplicates.resetFilters')}
              </button>
            </div>
          </div>
        ) : dimensions.height > 0 && dimensions.width > 0 ? (
          <List
            listRef={listRef}
            rowCount={virtualRows.length}
            rowComponent={DuplicateVirtualRowRenderer}
            rowHeight={getItemSize}
            rowProps={rowRenderSignals}
            overscanCount={2}
            onRowsRendered={handleRowsRendered}
            onScroll={handleScroll}
            style={{ height: dimensions.height, width: dimensions.width }}
          />
        ) : null}
      </div>
      {contextMenu && contextMenuGroup && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}

export default memo(DuplicateGroupsView);

export const __test__ = {
  buildDuplicateGroupViews,
  hasActiveRowRuntime: () => duplicateRowRuntime !== null,
};
