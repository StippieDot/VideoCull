import { memo } from 'react';
import {
  Check,
  CheckSquare,
  Film,
  Heart,
  Play,
  SkipForward,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import type { RenderedListColumn } from '../listColumns';
import useStore from '../store';
import useVideoTags from '../hooks/useVideoTags';
import type { Video } from '../types';
import {
  formatBitrate,
  formatCodecLabel,
  formatDate,
  formatDuration,
  formatFileType,
  formatFps,
  formatResolutionLabel,
  formatSize,
} from '../utils';
import './VideoListRow.css';
import { useT, type MessageKey } from '../i18n';

interface VideoListRowProps {
  video: Video;
  columns: RenderedListColumn[];
  totalWidth: number;
  rowIndex?: number;
  isSelected: boolean;
  isFocused?: boolean;
  showSelectionControls: boolean;
  folderLabel?: string | null;
  onClick: (video: Video, event: React.MouseEvent) => void;
  onPlay: (video: Video, event: React.MouseEvent) => void;
  onToggleSelect: (video: Video, event: React.MouseEvent) => void;
  onContextMenu: (video: Video, event: React.MouseEvent) => void;
  onDragStart: (video: Video, event: React.DragEvent<HTMLDivElement>) => void;
}

const STATUS_LABEL_KEYS: Record<Video['status'], MessageKey> = {
  keep: 'list.statusKeep',
  delete: 'list.statusDelete',
  skipped: 'list.statusSkipped',
  pending: 'list.statusPending',
};

function VideoListRow({
  video,
  columns,
  totalWidth,
  rowIndex = 0,
  isSelected,
  isFocused = false,
  showSelectionControls,
  folderLabel,
  onClick,
  onPlay,
  onToggleSelect,
  onContextMenu,
  onDragStart,
}: VideoListRowProps) {
  const t = useT();
  const setVideoStatus = useStore((s) => s.setVideoStatus);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const features = useStore((s) => s.settings.features);

  const incompatible = features.compatibilityCheck && video.compatible === false;
  const thumbSrc = video.thumbnails[0]
    ? `thumb://local/${encodeURIComponent(video.thumbnails[0])}`
    : video.osThumbnail ?? null;

  const notes: string[] = [];
  const tags = useVideoTags(video);
  if (video.offline) notes.push(t('list.offline'));
  if (incompatible) notes.push(t('list.incompatible'));

  const statusClass =
    video.status === 'keep'
      ? 'list-row-keep'
      : video.status === 'delete'
        ? 'list-row-delete'
        : video.status === 'skipped'
          ? 'list-row-skipped'
          : '';

  const renderCell = (col: RenderedListColumn) => {
    const cellStyle = { width: col.width, flex: '0 0 auto' as const };
    const alignClass = col.align === 'right'
      ? ' list-cell-right'
      : col.align === 'center'
        ? ' list-cell-center'
        : '';

    switch (col.id) {
      case 'name':
        return (
          <div key={col.id} className="list-cell list-cell-name" style={cellStyle}>
            <button
              type="button"
              className={`list-row-select${isSelected ? ' active' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                onToggleSelect(video, event);
              }}
              title={t(isSelected ? 'list.unselect' : 'list.select')}
              aria-label={t(isSelected ? 'list.unselectVideo' : 'list.selectVideo')}
            >
              {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
            </button>

            <button
              type="button"
              className="list-row-thumb"
              onClick={(event) => {
                event.stopPropagation();
                onPlay(video, event);
              }}
              title={t('list.playVideo')}
              aria-label={t('list.playFilename', { filename: video.filename })}
            >
              {thumbSrc ? (
                <img src={thumbSrc} alt="" draggable={false} decoding="async" />
              ) : (
                <Film size={13} className="list-row-thumb-fallback" aria-hidden="true" />
              )}
              <span className="list-row-thumb-play" aria-hidden="true">
                <Play size={10} fill="currentColor" />
              </span>
            </button>

            <div className="list-row-main">
              <span className="list-row-name" title={video.path}>
                {video.filename}
              </span>
              {(notes.length > 0 || tags.length > 0) && (
                <span className="list-row-sub">
                  {notes.length > 0 && <span className="list-row-note">{notes.join(' · ')}</span>}
                  {tags.map((tag) => (
                    <span key={tag.id} className="list-row-tag">
                      <span className="tag-dot" style={{ background: tag.color }} aria-hidden="true" />
                      {tag.name}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
        );

      case 'folder':
        return (
          <div key={col.id} className="list-cell list-cell-muted" style={cellStyle} title={video.path}>
            <span className="list-cell-truncate">{folderLabel || '--'}</span>
          </div>
        );

      case 'status':
        return (
          <div key={col.id} className="list-cell" style={cellStyle}>
            <span className={`list-row-status-pill status-${video.status}`}>
              {t(STATUS_LABEL_KEYS[video.status])}
            </span>
          </div>
        );

      case 'date':
        return (
          <div key={col.id} className="list-cell list-cell-muted list-cell-num" style={cellStyle}>
            <span className="list-cell-truncate">{formatDate(video.metadataDate || video.date)}</span>
          </div>
        );

      case 'duration':
        return (
          <div key={col.id} className={`list-cell list-cell-num${alignClass}`} style={cellStyle}>
            {formatDuration(video.durationSecs)}
          </div>
        );

      case 'size':
        return (
          <div key={col.id} className={`list-cell list-cell-num${alignClass}`} style={cellStyle}>
            {formatSize(video.sizeBytes)}
          </div>
        );

      case 'resolution': {
        const resLabel = formatResolutionLabel(video.width, video.height);
        return (
          <div
            key={col.id}
            className={`list-cell list-cell-num${resLabel ? '' : ' list-cell-muted'}${alignClass}`}
            style={cellStyle}
            title={video.width && video.height ? `${video.width}×${video.height}` : undefined}
          >
            {resLabel || '--'}
          </div>
        );
      }

      case 'codec': {
        const codec = formatCodecLabel(video.videoCodec);
        return (
          <div
            key={col.id}
            className={`list-cell${codec ? '' : ' list-cell-muted'}`}
            style={cellStyle}
          >
            <span className="list-cell-truncate">{codec || '--'}</span>
          </div>
        );
      }

      case 'fps': {
        const fps = formatFps(video.fps);
        return (
          <div
            key={col.id}
            className={`list-cell list-cell-num${fps ? '' : ' list-cell-muted'}${alignClass}`}
            style={cellStyle}
          >
            {fps || '--'}
          </div>
        );
      }

      case 'bitrate': {
        const bps = video.totalBitrate ?? video.videoBitrate;
        const label = formatBitrate(bps);
        return (
          <div
            key={col.id}
            className={`list-cell list-cell-num${label === '--' ? ' list-cell-muted' : ''}${alignClass}`}
            style={cellStyle}
          >
            {label}
          </div>
        );
      }

      case 'type': {
        const fileType = formatFileType(video);
        return (
          <div
            key={col.id}
            className={`list-cell${fileType === '--' ? ' list-cell-muted' : ''}`}
            style={cellStyle}
          >
            <span className="list-row-type-tag">{fileType}</span>
          </div>
        );
      }

      case 'favorite':
        return (
          <div key={col.id} className={`list-cell list-cell-favorite${alignClass}`} style={cellStyle}>
            <button
              type="button"
              className={`list-row-fav${video.favorite ? ' active' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                toggleFavorite(video.id);
              }}
              aria-label={t(video.favorite ? 'list.removeFavorite' : 'list.favoriteVideo')}
              title={t(video.favorite ? 'list.removeFavorite' : 'list.favorite')}
            >
              <Heart size={13} fill={video.favorite ? 'currentColor' : 'none'} />
            </button>
          </div>
        );

      case 'rating':
        return (
          <div key={col.id} className={`list-cell list-cell-rating${alignClass}`} style={cellStyle}>
            {video.rating > 0 ? (
              <span className="list-row-rating" title={t('list.ratedTitle', { rating: video.rating })}>
                <Star size={11} fill="currentColor" />
                {video.rating}
              </span>
            ) : (
              <span className="list-cell-muted">--</span>
            )}
          </div>
        );

      case 'actions':
        return (
          <div key={col.id} className={`list-cell list-cell-actions${alignClass}`} style={cellStyle}>
            <button
              type="button"
              className={`list-row-action list-row-action-keep${video.status === 'keep' ? ' active' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                setVideoStatus(video.id, video.status === 'keep' ? 'pending' : 'keep');
              }}
              aria-label={t('list.markAsKeep')}
              aria-pressed={video.status === 'keep'}
              title={t('list.keep')}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className={`list-row-action list-row-action-skip${video.status === 'skipped' ? ' active' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                setVideoStatus(video.id, video.status === 'skipped' ? 'pending' : 'skipped');
              }}
              aria-label={t('list.markAsSkip')}
              aria-pressed={video.status === 'skipped'}
              title={t('list.skip')}
            >
              <SkipForward size={13} />
            </button>
            <button
              type="button"
              className={`list-row-action list-row-action-delete${video.status === 'delete' ? ' active' : ''}`}
              onClick={(event) => {
                event.stopPropagation();
                setVideoStatus(video.id, video.status === 'delete' ? 'pending' : 'delete');
              }}
              aria-label={t('list.markAsDelete')}
              aria-pressed={video.status === 'delete'}
              title={t('list.delete')}
            >
              <Trash2 size={13} />
            </button>
          </div>
        );
    }
  };

  return (
    <div
      id={`grid-item-${video.id}`}
      data-video-id={video.id}
      aria-selected={isSelected}
      className={`video-list-row ${statusClass}${rowIndex % 2 === 1 ? ' list-row-alt' : ''}${video.offline ? ' list-row-offline' : ''}${isSelected ? ' list-row-selected' : ''}${isFocused ? ' list-row-focused' : ''}${showSelectionControls ? ' has-selection-control' : ''}`}
      style={{ width: totalWidth, minWidth: '100%' }}
      draggable={!video.offline}
      onDragStart={(event) => {
        if (!video.offline) onDragStart(video, event);
      }}
      onMouseDown={(event) => {
        if (event.shiftKey) event.preventDefault();
      }}
      onClick={(event) => onClick(video, event)}
      onContextMenu={(event) => onContextMenu(video, event)}
    >
      {columns.map(renderCell)}
    </div>
  );
}

export default memo(VideoListRow);
