import { useState, useRef, useEffect } from 'react';
import type { Video } from '../types';
import useStore from '../store';
import ThumbnailStrip from './ThumbnailStrip';
import { formatSize, formatDuration, formatCodecLabel, formatFps, formatResolutionLabel, isWebSupported, modKeyName, thumbnailSeekSecs } from '../utils';
import { Check, SkipForward, Square, CheckSquare, Trash2, Play, Heart, Star } from 'lucide-react';
import './VideoCard.css';
import { openVideoExternally } from '../appCommands';
import { startVideoFileDrag } from '../fileDrag';
import useVideoTags from '../hooks/useVideoTags';
import { AddTagButton } from './TagBar';
import { useT } from '../i18n';

const MAX_CARD_TAGS = 2;

interface VideoCardProps {
  video: Video;
  style?: React.CSSProperties;
  isSelected?: boolean;
  isFocused?: boolean;
  showSelectionControls?: boolean;
  onClick?: (video: Video, event: React.MouseEvent) => void;
  onPlay?: (video: Video, event: React.MouseEvent, startAt?: number) => void;
  onToggleSelect?: (video: Video, event: React.MouseEvent) => void;
  onContextMenu?: (video: Video, event: React.MouseEvent) => void;
  onDragStart?: (video: Video, event: React.DragEvent<HTMLDivElement>) => void;
  /** Tooltip of the resolution badge, for a duplicate group that knows the picture inside black bars. */
  resolutionTitle?: string;
  /** In a duplicate group: which of size, duration, resolution and fps are the group's best or worse. */
  metricFlags?: Record<string, 'best' | 'equal' | 'worse'>;
}

export default function VideoCard({ video, style, isSelected = false, isFocused = false, showSelectionControls = false, onClick, onPlay, onToggleSelect, onContextMenu, onDragStart, resolutionTitle, metricFlags }: VideoCardProps) {
  const t = useT();
  const metric = (key: string) => (metricFlags?.[key] ? `metric-${metricFlags[key]}` : undefined);
  const [isVisible, setIsVisible] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    // Hard-throttle IPC protocol overloading by deferring DOM parsing until approaching viewport
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '350px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const setVideoStatus = useStore((s) => s.setVideoStatus);
  const enterReviewAndPlay = useStore((s) => s.enterReviewAndPlay);
  const setVideoRating = useStore((s) => s.setVideoRating);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const features = useStore((s) => s.settings.features);
  const skipIntroDelaySecs = useStore((s) => s.settings.skipIntroDelaySecs);
  const thumbsPerVideo = useStore((s) => s.settings.thumbsPerVideo);
  const tags = useVideoTags(video);

  const statusClass =
    video.status === 'keep' ? 'card-keep' :
    video.status === 'delete' ? 'card-delete' :
    video.status === 'skipped' ? 'card-skipped' : '';

  const handleKeep = (e: React.MouseEvent) => {
    e.stopPropagation();
    setVideoStatus(video.id, video.status === 'keep' ? 'pending' : 'keep');
  };

  const handleDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    setVideoStatus(video.id, video.status === 'delete' ? 'pending' : 'delete');
  };

  const isWeb = isWebSupported(video.path);
  const canPlayInReview = isWeb && (!features.compatibilityCheck || video.compatible !== false);
  const resolutionLabel = formatResolutionLabel(video.width, video.height);
  const codecLabel = formatCodecLabel(video.videoCodec);
  const fpsLabel = formatFps(video.fps);

  const handleFavorite = (e: React.MouseEvent) => {
    e.stopPropagation();
    toggleFavorite(video.id);
  };

  const handleRate = (e: React.MouseEvent, rating: 1 | 2 | 3 | 4 | 5) => {
    e.stopPropagation();
    setVideoRating(video.id, video.rating === rating ? 0 : rating);
  };

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onPlay) {
      onPlay(video, e);
      return;
    }
    if (canPlayInReview && !e.ctrlKey && !e.metaKey) {
      enterReviewAndPlay(video.id);
    } else if (window.electronAPI) {
      openVideoExternally(video.path);
    }
  };

  // A plain click on a frame is a click on the card (Review, not playing). Ctrl/Cmd+click plays from the
  // moment the frame was taken; legacy frames use an estimate, and 0 means the start.
  const handleFrameClick = (index: number, e: React.MouseEvent) => {
    if (showSelectionControls || (!e.ctrlKey && !e.metaKey)) return;
    e.stopPropagation();
    const startAt = thumbnailSeekSecs(video, index, skipIntroDelaySecs, thumbsPerVideo) ?? 0;
    if (onPlay) onPlay(video, e, startAt);
    else if (canPlayInReview) enterReviewAndPlay(video.id, undefined, { startAt });
    else if (window.electronAPI) openVideoExternally(video.path);
  };

  const handleInfoDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    if (video.offline) return;
    if (onDragStart) {
      onDragStart(video, e);
      return;
    }
    e.preventDefault();
    startVideoFileDrag([video.path], video.thumbnails[0] ?? null);
  };

  const frameTitle = (index: number) => {
    if (showSelectionControls || !canPlayInReview) return undefined;
    const startAt = thumbnailSeekSecs(video, index, skipIntroDelaySecs, thumbsPerVideo);
    return startAt ? t('card.framePlayFromTitle', { mod: modKeyName(), time: formatDuration(startAt) }) : t('card.framePlayTitle', { mod: modKeyName() });
  };

  return (
    <div
      ref={cardRef}
      className={`video-card ${statusClass} ${video.offline ? 'card-offline' : ''} ${isSelected ? 'card-selected' : ''} ${isFocused ? 'card-focused' : ''} ${features.favorites ? 'has-favorite-control' : ''} ${showSelectionControls ? 'has-selection-control' : ''}`}
      style={style}
      onMouseDown={(e) => {
        if (e.shiftKey) e.preventDefault();
      }}
      onClick={(e) => onClick?.(video, e)}
      onContextMenu={(e) => onContextMenu?.(video, e)}
    >
      <div className="card-thumb-area">
        {showSelectionControls && onToggleSelect && (
          <button
            className={`card-select-toggle ${isSelected ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(video, e);
            }}
            title={t(isSelected ? 'card.unselect' : 'card.select')}
            aria-label={t(isSelected ? 'card.unselectVideo' : 'card.selectVideo')}
          >
            {isSelected ? <CheckSquare size={16} /> : <Square size={16} />}
          </button>
        )}

        {isVisible ? (
          <ThumbnailStrip thumbnails={video.thumbnails} compact onFrameClick={handleFrameClick} frameTitle={frameTitle} />
        ) : (
          <div className="thumb-strip thumb-strip-placeholder thumb-strip-compact" />
        )}

        {features.tags && (
          <div className="card-tags" title={tags.map((tag) => tag.name).join(', ') || undefined}>
            {tags.slice(0, MAX_CARD_TAGS).map((tag) => (
              <span key={tag.id} className="card-tag">
                <span className="tag-dot" style={{ background: tag.color }} aria-hidden="true" />
                {tag.name}
              </span>
            ))}
            {tags.length > MAX_CARD_TAGS && <span className="card-tag">+{tags.length - MAX_CARD_TAGS}</span>}
            <AddTagButton videoIds={[video.id]} className="card-tag card-tag-add" />
          </div>
        )}

        {video.status === 'skipped' && (
          <div className="card-status-badge badge-skipped" title={t('card.skipped')}>
            <SkipForward size={12} />
          </div>
        )}

        {features.favorites && (
          <button
            className={`card-favorite-btn ${video.favorite ? 'active' : ''}`}
            onClick={handleFavorite}
            title={t(video.favorite ? 'card.removeFromFavorites' : 'card.addToFavorites')}
            aria-label={t(video.favorite ? 'card.removeFromFavorites' : 'card.addToFavorites')}
          >
            <Heart size={13} fill={video.favorite ? 'currentColor' : 'none'} />
          </button>
        )}

        <div className="card-hover-overlay">
          <button 
            className="card-action-btn card-play-btn" 
            onClick={handlePlay} 
            title={canPlayInReview ? t('card.playInReviewTitle', { mod: modKeyName() }) : t('card.openExternalTitle')}
          >
            <Play size={20} />
          </button>
        </div>
      </div>

      <div
        className="card-info"
        draggable={!video.offline}
        onDragStart={handleInfoDragStart}
      >
        <p className="card-filename" title={video.offline ? t('card.offlineFilename', { filename: video.filename }) : video.filename}>
          {video.filename}
        </p>
        <div className="card-meta">
          <span className={metric('size')}>{formatSize(video.sizeBytes)}</span>
          <span className="meta-sep">•</span>
          <span className={metric('duration')}>{formatDuration(video.durationSecs)}</span>
        </div>
        {features.codecBadges && (resolutionLabel || codecLabel || fpsLabel) && (
          <div className="card-badges">
            {resolutionLabel && <span className={`card-badge ${metric('resolution') ?? ''}`} title={resolutionTitle}>{resolutionLabel}</span>}
            {codecLabel && <span className="card-badge">{codecLabel}</span>}
            {fpsLabel && <span className={`card-badge ${metric('fps') ?? ''}`}>{fpsLabel}</span>}
            {video.duplicateGroupId && <span className="card-badge">{video.duplicateSimilarity != null ? t('card.dupBadgePercent', { percent: Math.floor(video.duplicateSimilarity) }) : t('card.dupBadge')}</span>}
          </div>
        )}
      </div>

      {features.ratings && (
        <div className={`card-stars ${(video.rating ?? 0) > 0 ? 'has-rating' : ''}`}>
          {([1, 2, 3, 4, 5] as const).map((rating) => (
            <button
              key={rating}
              className={`card-star-btn ${(video.rating ?? 0) >= rating ? 'active' : ''}`}
              onClick={(e) => handleRate(e, rating)}
              title={t(rating > 1 ? 'card.rateStarOther' : 'card.rateStarOne', { rating })}
              aria-label={t(rating > 1 ? 'card.rateStarOther' : 'card.rateStarOne', { rating })}
            >
              <Star size={12} fill={(video.rating ?? 0) >= rating ? 'currentColor' : 'none'} />
            </button>
          ))}
        </div>
      )}

      <div className="card-actions">
        <button
          className={`card-btn card-btn-keep ${video.status === 'keep' ? 'active' : ''}`}
          onClick={handleKeep}
          title={t('card.keepTitle')}
        >
          <Check size={14} />
        </button>
        <button
          className={`card-btn card-btn-delete ${video.status === 'delete' ? 'active' : ''}`}
          onClick={handleDelete}
          title={t('card.deleteTitle')}
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
}
