import { createContext, useContext, useEffect, useCallback, useState, useRef, useMemo, memo, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import useStore, { runWithUndoAction } from '../store';
import ThumbnailStrip from './ThumbnailStrip';
import { formatSize, formatDuration, formatDate, calcThumbGrid, formatCodecLabel, formatFps, formatResolutionLabel, fileManagerName, modKeyName } from '../utils';
import {
  Check, Trash2, SkipForward, Undo2, X, Play,
  ChevronLeft, ChevronRight, HardDrive, Clock, Calendar, Bookmark, RotateCcw, Heart, Star,
  LayoutGrid,
  FolderOpen,
  Pause,
  Repeat,
  Repeat1,
} from 'lucide-react';
import '@videojs/react/video/neutral-skin.css';
import { NeutralVideoSkin, Video, VideoPlayer as VideoJsPlayer } from '@videojs/react/video';
import { Hotkey, type HotkeyProps } from '@videojs/react';
import { isPlayableInReview, thumbnailSeekSecs } from '../utils';
import { matchesKeybind, formatKeybind } from '../keybinds';
import { beginDevInteraction, completeDevInteractionOnNextPaint, recordDevCounter } from '../perf-dev';
import ContextMenu, { copyTextToClipboard } from './ContextMenu';
import { buildCopyPathSuccessDetail, buildReviewVideoMenu } from './contextMenuBuilders';
import { tagForKey } from '../tags';
import TagBar from './TagBar';
import './ReviewMode.css';
import { openVideoExternally, playsExternally, revealInExplorer } from '../appCommands';
import { startVideoFileDrag } from '../fileDrag';
import { useI18n, useT } from '../i18n';

const REVIEW_MAX_MEDIA_WIDTH = 1950;
const REVIEW_ASPECT_RATIO = 16 / 9;
// 24 notches (~2400 px on a standard mouse wheel) = 60 s at 1x sensitivity.
const WHEEL_SEEK_SECS_PER_PX = 60 / 2400;
const WHEEL_SEEK_FAST_MULTIPLIER = 4;
const WHEEL_SEEK_FINE_MULTIPLIER = 0.1;
const WHEEL_LINE_PX = 100 / 3;
const WHEEL_PAGE_PX = 300;
const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

function wheelDeltaToSeekSeconds(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'> & Partial<Pick<WheelEvent, 'altKey' | 'shiftKey'>>,
  sensitivity: number,
  reverseVertical = false,
): number {
  const isHorizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
  const rawDelta = isHorizontal ? event.deltaX : event.deltaY;
  if (!Number.isFinite(rawDelta) || rawDelta === 0) return 0;
  const scale = event.deltaMode === DOM_DELTA_LINE
    ? WHEEL_LINE_PX
    : event.deltaMode === DOM_DELTA_PAGE
      ? WHEEL_PAGE_PX
      : 1;
  const modifierScale = event.altKey && !event.shiftKey
    ? WHEEL_SEEK_FAST_MULTIPLIER
    : event.shiftKey && !event.altKey
      ? WHEEL_SEEK_FINE_MULTIPLIER
      : 1;
  // A swipe to the right scrolls the content left (negative deltaX) but should move forward. With Shift
  // held, a plain mouse wheel also arrives as deltaX, so that counts as vertical scrolling.
  const reversed = isHorizontal && !event.shiftKey ? true : reverseVertical;
  return (reversed ? -rawDelta : rawDelta) * scale * WHEEL_SEEK_SECS_PER_PX * sensitivity * modifierScale;
}

function clampSeekTime(targetSecs: number, durationSecs: number): number {
  if (!Number.isFinite(durationSecs) || durationSecs <= 0) return 0;
  return Math.min(durationSecs, Math.max(0, targetSecs));
}

/** For looping playback: seeking past either end continues from the other end. */
function wrapSeekTime(targetSecs: number, durationSecs: number): number {
  if (!Number.isFinite(durationSecs) || durationSecs <= 0) return 0;
  return ((targetSecs % durationSecs) + durationSecs) % durationSecs;
}
type LoopMode = 'off' | 'current' | 'all';
// The bar (30px) and the largest gap above it.
const TAG_BAR_HEIGHT = 48;
const ReviewShortcutsBlocked = createContext(false);
const PLAYER_HOTKEYS = [
  { keys: 'Space', action: 'togglePaused' },
  { keys: 'k', action: 'togglePaused' },
  { keys: 'm', action: 'toggleMuted' },
  { keys: 'ArrowRight', action: 'seekStep' },
  { keys: 'ArrowLeft', action: 'seekStep' },
  { keys: 'l', action: 'seekStep' },
  { keys: 'j', action: 'seekStep' },
  { keys: 'ArrowUp', action: 'volumeStep' },
  { keys: 'ArrowDown', action: 'volumeStep' },
  { keys: '0-9', action: 'seekToPercent' },
  { keys: 'Home', action: 'seekToPercent', value: 0 },
  { keys: 'End', action: 'seekToPercent', value: 100 },
  { keys: '>', action: 'speedUp' },
  { keys: '<', action: 'speedDown' },
  { keys: 'f', action: 'toggleFullscreen' },
  { keys: 'c', action: 'toggleSubtitles' },
  { keys: 'i', action: 'togglePictureInPicture' },
] satisfies HotkeyProps[];

const SEEK_BACK_KEYS = new Set(['ArrowLeft', 'j']);

function PlayerHotkeys() {
  const blocked = useContext(ReviewShortcutsBlocked);
  const seekStepSecs = useStore((s) => s.settings.seekStepSecs);
  return PLAYER_HOTKEYS.map((props) => {
    // Without a value the player seeks 10 s, which would disagree with the app's own seek keys.
    const value = props.action === 'seekStep' ? (SEEK_BACK_KEYS.has(props.keys) ? -seekStepSecs : seekStepSecs) : undefined;
    return <Hotkey key={props.keys} {...props} {...(value === undefined ? {} : { value })} target="document" disabled={blocked} />;
  });
}

/** `tagBarHeight` is the room the tag bar takes from the video; 0 while tags are turned off. */
function getReviewMediaWidth(viewportWidth: number, viewportHeight: number, isPlaying: boolean, tagBarHeight = 0): number {
  const horizontalReserve = viewportWidth >= 1600 ? 280 : 160;
  const verticalReserve = viewportWidth >= 1800 && viewportHeight >= 1000
    ? 470
    : viewportHeight >= 1400
      ? 520
      : isPlaying ? 370 : 320;
  const widthLimit = Math.max(320, viewportWidth - horizontalReserve);
  const heightLimit = Math.max(240, (viewportHeight - verticalReserve - tagBarHeight) * REVIEW_ASPECT_RATIO);
  return Math.round(Math.min(REVIEW_MAX_MEDIA_WIDTH, widthLimit, heightLimit));
}

function getViewportSize() {
  return {
    width: window.innerWidth || 1280,
    height: window.innerHeight || 800,
  };
}

interface ReviewSummary {
  keep: number;
  delete: number;
  skipped: number;
  pending: number;
  deleteSize: number;
}

interface ReviewScopeState {
  reviewVideos: ReturnType<typeof useStore.getState>['videos'];
  pendingIndexes: number[];
  decidedCount: number;
  remainingCount: number;
  progressPct: number;
  summary: ReviewSummary;
}

function buildReviewScope(videosById: Map<string, ReturnType<typeof useStore.getState>['videos'][number]>, scopeIds: string[]): ReviewScopeState {
  const reviewVideos: ReturnType<typeof useStore.getState>['videos'] = [];
  const pendingIndexes: number[] = [];
  const summary: ReviewSummary = {
    keep: 0,
    delete: 0,
    skipped: 0,
    pending: 0,
    deleteSize: 0,
  };

  for (const id of scopeIds) {
    const video = videosById.get(id);
    if (!video) continue;

    const index = reviewVideos.length;
    reviewVideos.push(video);

    if (video.status === 'keep') {
      summary.keep += 1;
      continue;
    }
    if (video.status === 'delete') {
      summary.delete += 1;
      summary.deleteSize += video.sizeBytes;
      continue;
    }
    if (video.status === 'skipped') {
      summary.skipped += 1;
      continue;
    }

    summary.pending += 1;
    pendingIndexes.push(index);
  }

  const decidedCount = reviewVideos.length - summary.pending;
  return {
    reviewVideos,
    pendingIndexes,
    decidedCount,
    remainingCount: summary.pending,
    progressPct: reviewVideos.length > 0 ? (decidedCount / reviewVideos.length) * 100 : 0,
    summary,
  };
}

// Memoized so it never re-renders due to currentTime/bookmark state updates in the parent.
// Frequent re-renders of the @videojs/react Player stack while the native decoder is active
// can trigger a 0xC0000005 access violation in Chromium's media pipeline.
const VideoPlayer = memo(({ videoUrl, videoRef, muted, loop }: {
  videoUrl: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  muted: boolean;
  loop: boolean;
}) => {
  const t = useT();
  return (
  <VideoJsPlayer>
    <NeutralVideoSkin className="review-video-skin">
      <Video
        ref={videoRef}
        className="video-player"
        src={videoUrl}
        autoPlay
        muted={muted}
        loop={loop}
        playsInline
        draggable
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
      >
        <track kind="chapters" label={t('review.bookmarksTrack')} default />
      </Video>
      <PlayerHotkeys />
    </NeutralVideoSkin>
  </VideoJsPlayer>
  );
},(prev, next) => prev.videoUrl === next.videoUrl && prev.videoRef === next.videoRef);

function isFocusableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || target === document.body) return false;
  if (target.closest('.review-video-skin')) return false;
  return Boolean(target.closest('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'));
}

export default function ReviewMode({ keyboardBlocked = false }: { keyboardBlocked?: boolean }) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const allVideos = useStore((s) => s.videos);
  const reviewIndex = useStore((s) => s.reviewIndex);
  const reviewScopeIds = useStore((s) => s.reviewScopeIds);
  const setReviewIndex = useStore((s) => s.setReviewIndex);
  const setReviewMode = useStore((s) => s.setReviewMode);
  const setActiveReviewVideoPath = useStore((s) => s.setActiveReviewVideoPath);
  const folderFilterPath = useStore((s) => s.folderFilter?.path ?? null);
  const setVideoStatus = useStore((s) => s.setVideoStatus);
  const undo = useStore((s) => s.undo);
  const undoStack = useStore((s) => s.undoStack);
  const globalMute = useStore((s) => s.settings.globalMute);
  const keepReviewControlsVisible = useStore((s) => s.settings.keepReviewControlsVisible);
  const wheelSeek = useStore((s) => s.settings.wheelSeek);
  const wheelSeekSensitivity = useStore((s) => s.settings.wheelSeekSensitivity);
  const wheelSeekReversed = useStore((s) => s.settings.wheelSeekReversed);
  const loopPlayback = useStore((s) => s.settings.loopPlayback);
  const keyReset = useStore((s) => s.settings.keyReset);
  const keyUndo = useStore((s) => s.settings.keyUndo);
  const keyDelete = useStore((s) => s.settings.keyDelete);
  const keyPlay = useStore((s) => s.settings.keyPlay);
  const keySkip = useStore((s) => s.settings.keySkip);
  const keyKeep = useStore((s) => s.settings.keyKeep);
  const addBookmark = useStore((s) => s.addBookmark);
  const removeBookmark = useStore((s) => s.removeBookmark);
  const setVideoRating = useStore((s) => s.setVideoRating);
  const toggleFavorite = useStore((s) => s.toggleFavorite);
  const features = useStore((s) => s.settings.features);
  const pushToast = useStore((s) => s.pushToast);
  const isSettingsModalOpen = useStore((s) => s.isSettingsModalOpen);
  const effectiveGlobalMute = features.globalMute && globalMute;
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const shortcutsBlocked = keyboardBlocked || isSettingsModalOpen || contextMenu !== null;

  // Keep the filtered snapshot until an explicit action starts a different review scope.
  const scopeIds = useMemo(() => (
    reviewScopeIds ?? useStore.getState().filteredVideos.map((item) => item.id)
  ), [reviewScopeIds]);

  const videosById = useMemo(() => new Map(allVideos.map((item) => [item.id, item])), [allVideos]);
  const reviewScope = useMemo(() => (
    buildReviewScope(videosById, scopeIds)
  ), [videosById, scopeIds]);
  const { reviewVideos, pendingIndexes, decidedCount, remainingCount, progressPct, summary } = reviewScope;

  const scopeLabel = useMemo(() => {
    if (folderFilterPath) {
      return folderFilterPath.split(/[/\\]/).filter(Boolean).slice(-1)[0] || folderFilterPath;
    }
    return reviewVideos.length === allVideos.length ? t('review.scopeSession') : t('review.scopeFiltered');
  }, [allVideos.length, folderFilterPath, locale, reviewVideos.length, t]);

  const video = reviewVideos[reviewIndex] ?? null;
  const reviewVideoIds = useMemo(() => (video ? [video.id] : []), [video]);
  const total = reviewVideos.length;
  const bookmarks = video?.bookmarks ?? [];

  const lastVideoIdRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  /** What Chromium reported when decoding failed; null while there is no such error. */
  const [decodeError, setDecodeError] = useState<string | null>(null);
  const [viewportSize, setViewportSize] = useState(getViewportSize);
  const [loopCurrentVideoId, setLoopCurrentVideoId] = useState<string | null>(null);
  const [loopSlot, setLoopSlot] = useState<HTMLSpanElement | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const loopMode: LoopMode = loopPlayback
    ? 'all'
    : video && loopCurrentVideoId === video.id
      ? 'current'
      : 'off';
  const isLooping = loopMode !== 'off';

  const dynamicAspectRatio = useMemo(() => {
    const { cols, rows } = calcThumbGrid(video?.thumbnails?.length || 1);
    return (cols * 16) / (rows * 9);
  }, [video?.thumbnails?.length]);

  const canPlayInReview = video !== null && isPlayableInReview(video, features.compatibilityCheck);

  const videoUrl = useMemo(() => (
    video ? `video://local/${encodeURIComponent(video.path)}` : ''
  ), [video]);
  const tagBarHeight = features.tags ? TAG_BAR_HEIGHT : 0;
  const reviewMediaWidth = useMemo(() => (
    getReviewMediaWidth(viewportSize.width, viewportSize.height, isPlaying, tagBarHeight)
  ), [isPlaying, tagBarHeight, viewportSize.height, viewportSize.width]);
  // The nav arrows line up with the player's edges in preview too, so they do not move on Play.
  const reviewPlayerWidth = useMemo(() => (
    getReviewMediaWidth(viewportSize.width, viewportSize.height, true, tagBarHeight)
  ), [tagBarHeight, viewportSize.height, viewportSize.width]);

  useEffect(() => {
    completeDevInteractionOnNextPaint('review.enter');
  }, [video?.id]);

  useEffect(() => {
    const onResize = () => setViewportSize(getViewportSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    return () => setActiveReviewVideoPath(null);
  }, [setActiveReviewVideoPath]);

  const hasVideo = video !== null;
  useEffect(() => {
    useStore.getState().setReviewPosition(hasVideo ? { index: reviewIndex, total } : null);
  }, [hasVideo, reviewIndex, total]);
  useEffect(() => () => useStore.getState().setReviewPosition(null), []);

  // One-shot autoplay: only the initially play-clicked video should auto-play.
  useEffect(() => {
    const currentVideoId = video?.id ?? null;
    if (lastVideoIdRef.current === currentVideoId) return;
    lastVideoIdRef.current = currentVideoId;

    const shouldPlay = useStore.getState().reviewAutoPlay;
    if (shouldPlay) {
      useStore.getState().setReviewAutoPlay(false);
      setIsPlaying(true);
    } else {
      setIsPlaying(false);
    }
    setCurrentTime(0);
    setDecodeError(null);
    setLoopCurrentVideoId(null);
  }, [video?.id]);

  // Jump to the moment a clicked grid frame was taken at: at once when the player already knows the
  // length, otherwise as soon as it does. A request for another video (the user navigated away) is dropped.
  const seekRequest = useStore((s) => s.reviewSeekRequest);
  useEffect(() => {
    if (!seekRequest) return;
    if (seekRequest.videoId !== video?.id) {
      useStore.getState().clearReviewSeekRequest();
      return;
    }
    const el = videoRef.current;
    if (!isPlaying || !el) return;
    const seek = () => {
      el.currentTime = seekRequest.secs;
      useStore.getState().clearReviewSeekRequest();
    };
    if (el.readyState >= HTMLMediaElement.HAVE_METADATA) {
      seek();
      return;
    }
    el.addEventListener('loadedmetadata', seek, { once: true });
    return () => el.removeEventListener('loadedmetadata', seek);
  }, [seekRequest, video?.id, isPlaying]);

  // When playback starts: apply persisted speed, then sync speed changes back from the player
  useEffect(() => {
    if (!isPlaying) return;
    const el = videoRef.current;
    if (!el) return;

    recordDevCounter('review.playbackSessionStart');
    el.playbackRate = playbackSpeed;

    const onRateChange = () => setPlaybackSpeed(el.playbackRate);
    const onPlayerPlay = () => setIsPaused(false);
    const onPlayerPause = () => setIsPaused(true);
    const onTimeUpdate = () => {
      recordDevCounter('review.playerTimeUpdate');
      setCurrentTime(el.currentTime);
    };

    el.addEventListener('ratechange', onRateChange);
    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('play', onPlayerPlay);
    el.addEventListener('pause', onPlayerPause);
    return () => {
      el.removeEventListener('ratechange', onRateChange);
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('play', onPlayerPlay);
      el.removeEventListener('pause', onPlayerPause);
      setIsPaused(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]); // intentionally excludes playbackSpeed — only apply once on start

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = effectiveGlobalMute;
    }
  }, [effectiveGlobalMute]);

  useEffect(() => {
    if (!isPlaying || !wheelSeek) return;
    const el = videoRef.current;
    const skin = el?.closest<HTMLElement>('.review-video-skin');
    if (!el || !skin) return;

    let pendingTarget: number | null = null;
    let ownTarget = 0;

    const applySeek = (target: number) => {
      if (Math.abs(target - el.currentTime) < 1e-4) return;
      ownTarget = target;
      el.currentTime = target;
    };

    // A seek from anywhere else (timeline, keys, bookmark) wins over a queued wheel step.
    const onSeeking = () => {
      if (Math.abs(el.currentTime - ownTarget) > 0.01) pendingTarget = null;
    };

    const onSeeked = () => {
      if (pendingTarget === null) return;
      const next = pendingTarget;
      pendingTarget = null;
      applySeek(next);
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest('.video-controls-content, .media-popup, [role="menu"]')) return;
      if (!Number.isFinite(el.duration) || el.duration <= 0) return;

      const deltaSecs = wheelDeltaToSeekSeconds(event, wheelSeekSensitivity, wheelSeekReversed);
      if (deltaSecs === 0) return;
      event.preventDefault();

      // While a seek is in flight, currentTime already reports its destination.
      const baseTime = el.seeking ? (pendingTarget ?? el.currentTime) : el.currentTime;
      const target = (el.loop ? wrapSeekTime : clampSeekTime)(baseTime + deltaSecs, el.duration);
      if (el.seeking) {
        pendingTarget = target;
      } else {
        pendingTarget = null;
        applySeek(target);
      }
    };

    skin.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('seeking', onSeeking);
    el.addEventListener('seeked', onSeeked);
    return () => {
      skin.removeEventListener('wheel', onWheel);
      el.removeEventListener('seeking', onSeeking);
      el.removeEventListener('seeked', onSeeked);
    };
  }, [isPlaying, videoUrl, wheelSeek, wheelSeekSensitivity, wheelSeekReversed]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.loop = isLooping;
      videoRef.current.draggable = !video?.offline;
    }
  }, [isLooping, isPlaying, video?.offline, videoUrl]);

  // shortcut: depends on NeutralVideoSkin's .video-controls-start / .video-controls-play-button DOM, eject the skin if a @videojs/react update breaks it
  useEffect(() => {
    if (!isPlaying) {
      setLoopSlot(null);
      return;
    }
    const skin = videoRef.current?.closest<HTMLElement>('.review-video-skin');
    const controlsStart = skin?.querySelector<HTMLElement>('.video-controls-start');
    if (!controlsStart) {
      setLoopSlot(null);
      return;
    }
    const slot = document.createElement('span');
    slot.className = 'review-loop-slot';
    const playButton = controlsStart.querySelector('.video-controls-play-button');
    if (playButton) playButton.after(slot);
    else controlsStart.prepend(slot);
    setLoopSlot(slot);
    return () => {
      slot.remove();
      setLoopSlot(null);
    };
  }, [isPlaying, videoUrl]);

  const cycleLoopMode = useCallback(() => {
    if (useStore.getState().settings.loopPlayback) {
      setLoopCurrentVideoId(null);
      useStore.getState().updateSettings({ loopPlayback: false });
      void useStore.getState().saveSettings().catch((err) => {
        console.warn('[review] Failed to save loop playback setting:', err);
      });
      return;
    }
    if (video && loopCurrentVideoId !== video.id) {
      setLoopCurrentVideoId(video.id);
      return;
    }
    setLoopCurrentVideoId(null);
    useStore.getState().updateSettings({ loopPlayback: true });
    void useStore.getState().saveSettings().catch((err) => {
      console.warn('[review] Failed to save loop playback setting:', err);
    });
  }, [loopCurrentVideoId, video]);

  useEffect(() => {
    if (!isPlaying) return;
    const el = videoRef.current;
    const track = el?.querySelector<HTMLTrackElement>('track[kind="chapters"]')?.track;
    if (!el || !track) return;

    const syncBookmarks = () => {
      track.mode = 'hidden';
      for (const cue of Array.from(track.cues ?? [])) track.removeCue(cue);
      const duration = el.duration;
      if (Number.isFinite(duration) && duration > 0) {
        const times = [...new Set(video?.bookmarks ?? [])]
          .filter((time) => Number.isFinite(time) && time >= 0 && time < duration)
          .sort((a, b) => a - b);
        times.forEach((time, index) => {
          track.addCue(new VTTCue(time, times[index + 1] ?? duration, t('review.bookmarkAt', { time: formatDuration(time) })));
        });
      }
      // Video.js listens to the track list, rather than individual cue edits.
      el.textTracks.dispatchEvent(new Event('change'));
    };

    syncBookmarks();
    el.addEventListener('loadedmetadata', syncBookmarks);
    el.addEventListener('durationchange', syncBookmarks);
    return () => {
      el.removeEventListener('loadedmetadata', syncBookmarks);
      el.removeEventListener('durationchange', syncBookmarks);
    };
  }, [isPlaying, locale, t, videoUrl, video?.bookmarks]);

  // Hovering the seek bar shows the actual footage at that moment, as most players do: a second, muted
  // <video> of the same file is seeked to the hovered time. It lives outside the memoized player, and
  // seeks never queue up: a new position is only requested once the previous one has landed.
  useEffect(() => {
    if (!isPlaying) return;
    const el = videoRef.current;
    const skin = el?.closest<HTMLElement>('.review-video-skin');
    if (!el || !skin) return;

    const popup = document.createElement('div');
    popup.className = 'review-scrub-preview';
    popup.hidden = true;
    const preview = document.createElement('video');
    preview.muted = true;
    preview.preload = 'auto';
    preview.src = videoUrl;
    const label = document.createElement('span');
    popup.append(preview, label);
    skin.append(popup);

    let wanted: number | null = null;
    let seeking = false;
    const seekNext = () => {
      if (seeking || wanted === null) return;
      seeking = true;
      preview.currentTime = wanted;
      wanted = null;
    };
    const onSeeked = () => { seeking = false; seekNext(); };
    preview.addEventListener('seeked', onSeeked);

    const onMove = (event: PointerEvent) => {
      const slider = event.target instanceof Element ? event.target.closest<HTMLElement>('.media-time-slider') : null;
      if (!slider || !Number.isFinite(el.duration) || el.duration <= 0) {
        popup.hidden = true;
        return;
      }
      const sliderRect = slider.getBoundingClientRect();
      const skinRect = skin.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - sliderRect.left) / sliderRect.width));
      const time = fraction * el.duration;
      popup.hidden = false;
      const half = popup.offsetWidth / 2;
      const center = Math.min(skinRect.width - half, Math.max(half, event.clientX - skinRect.left));
      popup.style.left = `${center}px`;
      popup.style.bottom = `${skinRect.bottom - sliderRect.top + 10}px`;
      label.textContent = formatDuration(time);
      wanted = time;
      seekNext();
    };
    const hide = () => { popup.hidden = true; };
    skin.addEventListener('pointermove', onMove);
    skin.addEventListener('pointerleave', hide);
    return () => {
      skin.removeEventListener('pointermove', onMove);
      skin.removeEventListener('pointerleave', hide);
      preview.removeEventListener('seeked', onSeeked);
      preview.removeAttribute('src');
      preview.load();
      popup.remove();
    };
  }, [isPlaying, videoUrl]);

  // Show an overlay when Chromium can't decode the file. The error code does not say whether the picture
  // or the sound failed (unsupported audio such as AC3/DTS, or a video decoder that gave up), so the
  // overlay shows Chromium's own message. Muting doesn't prevent decoding.
  useEffect(() => {
    if (!isPlaying) return;
    const el = videoRef.current;
    if (!el) return;
    const onError = () => {
      if (el.error?.code !== MediaError.MEDIA_ERR_DECODE) return;
      console.warn('[review] Playback could not be decoded:', el.error.message);
      setDecodeError(el.error.message);
    };
    el.addEventListener('error', onError);
    return () => el.removeEventListener('error', onError);
  }, [isPlaying]);

  const advance = useCallback(() => {
    if (reviewIndex < total) setReviewIndex(reviewIndex + 1);
  }, [reviewIndex, total, setReviewIndex]);

  const goBack = useCallback(() => {
    if (reviewIndex > 0) setReviewIndex(reviewIndex - 1);
  }, [reviewIndex, setReviewIndex]);

  const jumpToNextUndecided = useCallback(() => {
    if (total === 0) return;
    const nextAfterCurrent = pendingIndexes.find((index) => index > reviewIndex);
    const wrappedIndex = nextAfterCurrent
      ?? pendingIndexes.find((index) => index !== reviewIndex);

    if (wrappedIndex !== undefined) {
      setIsPlaying(false);
      setReviewIndex(wrappedIndex);
      return;
    }

    pushToast({
      title: t('review.noUndecidedTitle'),
      detail: t('review.noUndecidedDetail'),
      kind: 'info',
      dedupeKey: 'review-next-undecided-empty',
    });
  }, [pendingIndexes, pushToast, reviewIndex, setReviewIndex, total]);

  const markKeep = useCallback(() => {
    if (!video) return;
    setVideoStatus(video.id, 'keep');
    advance();
  }, [video, advance, setVideoStatus]);

  const markDelete = useCallback(() => {
    if (!video) return;
    setVideoStatus(video.id, 'delete');
    advance();
  }, [video, advance, setVideoStatus]);

  const skip = useCallback(() => {
    if (!video) return;
    setVideoStatus(video.id, 'skipped');
    advance();
  }, [video, advance, setVideoStatus]);

  const resetStatus = useCallback(() => {
    if (!video) return;
    setVideoStatus(video.id, 'pending');
  }, [video, setVideoStatus]);

  const handleUndo = useCallback(() => { undo(); }, [undo]);

  // After an undo or redo, show the video it changed when it is in this review.
  const historyJump = useStore((s) => s.historyJump);
  const handledHistoryJumpRef = useRef(historyJump?.id ?? 0);
  useEffect(() => {
    if (!historyJump || handledHistoryJumpRef.current === historyJump.id) return;
    handledHistoryJumpRef.current = historyJump.id;
    const index = reviewVideos.findIndex((item) => historyJump.videoIds.includes(item.id));
    if (index < 0 || index === reviewIndex) return;
    setIsPlaying(false);
    setReviewIndex(index);
  }, [historyJump, reviewVideos, reviewIndex, setReviewIndex]);

  const alwaysPlayExternally = useStore((s) => s.settings.alwaysPlayExternally);
  const playOpensExternally = !canPlayInReview || (alwaysPlayExternally && !isPlaying);

  // A click on a frame of the strip plays from the moment it was taken. The external player cannot be told
  // where to start, so when that is the default, Ctrl/Cmd+click still plays the moment here, as in the grid.
  const skipIntroDelaySecs = useStore((s) => s.settings.skipIntroDelaySecs);
  const thumbsPerVideo = useStore((s) => s.settings.thumbsPerVideo);
  const handleFrameClick = useCallback((index: number, event: React.MouseEvent) => {
    if (!video) return;
    if (!canPlayInReview || (alwaysPlayExternally && !event.ctrlKey && !event.metaKey)) {
      if (window.electronAPI) openVideoExternally(video.path);
      return;
    }
    const secs = thumbnailSeekSecs(video, index, skipIntroDelaySecs, thumbsPerVideo);
    if (secs) useStore.setState({ reviewSeekRequest: { requestId: Date.now(), videoId: video.id, secs } });
    setIsPlaying(true);
  }, [alwaysPlayExternally, canPlayInReview, skipIntroDelaySecs, thumbsPerVideo, video]);

  const handlePlay = useCallback((event?: React.MouseEvent) => {
    if (!video) return;
    // A video already playing here keeps its pause and resume.
    if (!canPlayInReview || (!isPlaying && playsExternally(event))) {
      if (window.electronAPI) openVideoExternally(video.path);
      return;
    }
    if (!isPlaying) {
      setIsPlaying(true);
      return;
    }
    // Pausing keeps the player open on the current frame; Esc returns to the thumbnails.
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch((err) => console.warn('[review] Could not resume playback:', err));
    } else {
      el.pause();
    }
  }, [video, canPlayInReview, isPlaying]);

  const close = useCallback(() => {
    beginDevInteraction('review.exit');
    setReviewMode(false);
  }, [setReviewMode]);

  const handleReviewContextMenu = useCallback((event: React.MouseEvent) => {
    if (!video) return;
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY });
  }, [video]);

  const handleCopyPath = useCallback(async () => {
    if (!video) return;
    try {
      await copyTextToClipboard(video.path);
      pushToast({
        title: t('review.pathCopied'),
        detail: buildCopyPathSuccessDetail(video.path),
        kind: 'success',
      });
    } catch (error) {
      console.error('Failed to copy path:', error);
      pushToast({
        title: t('review.copyFailed'),
        detail: t('review.copyFailedDetail'),
        kind: 'error',
      });
    }
  }, [pushToast, video]);

  const addBookmarkNow = useCallback(() => {
    if (!video || !videoRef.current) return;
    addBookmark(video.id, videoRef.current.currentTime);
  }, [video, addBookmark]);

  const seekTo = useCallback((time: number) => {
    if (videoRef.current) videoRef.current.currentTime = time;
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (shortcutsBlocked) return;
      if (document.querySelector('.settings-overlay, .shortcuts-overlay')) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      // Stand down while the keybind recorder is capturing
      if (document.body.hasAttribute('data-capturing-keybind')) return;
      // This capture listener runs before an open menu's own keys: Escape there closes the menu, not Review.
      if (e.target instanceof Element && e.target.closest('[role="menu"]')) return;

      const s = useStore.getState().settings;

      // Escape is always hardcoded — not configurable
      // Skip if Shift is held (reserved for privacy screen toggle in App.tsx)
      if (e.key === 'Escape' && !e.shiftKey) {
        e.preventDefault();
        if (isPlaying) setIsPlaying(false);
        else close();
        return;
      }
      if (isFocusableKeyboardTarget(e.target)) return;

      // Playing-context shortcuts
      if (isPlaying) {
        if (matchesKeybind(e, s.keySeekBack)) {
          e.preventDefault();
          if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - s.seekStepSecs);
          return;
        }
        if (matchesKeybind(e, s.keySeekForward)) {
          e.preventDefault();
          if (videoRef.current) videoRef.current.currentTime += s.seekStepSecs;
          return;
        }
        if (matchesKeybind(e, s.keySpeedDown)) {
          e.preventDefault();
          if (videoRef.current) {
            const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
            const idx = speeds.indexOf(videoRef.current.playbackRate);
            if (idx > 0) videoRef.current.playbackRate = speeds[idx - 1];
          }
          return;
        }
        if (matchesKeybind(e, s.keySpeedUp)) {
          e.preventDefault();
          if (videoRef.current) {
            const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
            const idx = speeds.indexOf(videoRef.current.playbackRate);
            if (idx < speeds.length - 1) videoRef.current.playbackRate = speeds[idx + 1];
          }
          return;
        }
        if (matchesKeybind(e, s.keyBookmark)) {
          e.preventDefault();
          addBookmarkNow();
          return;
        }
      } else {
        // Not-playing navigation
        if (matchesKeybind(e, s.keyPrevVideo)) { e.preventDefault(); goBack(); return; }
        if (matchesKeybind(e, s.keyNextVideo)) { e.preventDefault(); advance(); return; }
      }

      // Context-independent shortcuts
      if (matchesKeybind(e, s.keyExternalPlayer)) {
        e.preventDefault();
        if (window.electronAPI && video?.path) openVideoExternally(video.path);
        return;
      }
      if (s.features.nextUndecided && matchesKeybind(e, s.keyNextUndecided)) {
        if (isFocusableKeyboardTarget(e.target)) return;
        e.preventDefault();
        jumpToNextUndecided();
        return;
      }
      if (matchesKeybind(e, s.keyEnterPlay)) {
        e.preventDefault();
        if (isPlaying) setIsPlaying(false);
        else handlePlay();
        return;
      }
      // A hidden feature must not change data the person cannot see.
      if (s.features.favorites && video && matchesKeybind(e, s.keyFavorite)) { e.preventDefault(); toggleFavorite(video.id); return; }
      if (s.features.tags && video && matchesKeybind(e, s.keyTag)) { e.preventDefault(); useStore.getState().openTagPicker([video.id], document.querySelector('.review-tag-bar [data-tag-add]')); return; }
      if (s.features.ratings && video) {
        const step = matchesKeybind(e, s.keyRatingUp) ? 1 : matchesKeybind(e, s.keyRatingDown) ? -1 : 0;
        if (step !== 0) {
          e.preventDefault();
          // Clamped, not wrapped: five stars is as high as it goes, and lowering from one clears it.
          const next = Math.min(5, Math.max(0, (video.rating ?? 0) + step)) as Parameters<typeof setVideoRating>[1];
          if (next !== (video.rating ?? 0)) setVideoRating(video.id, next);
          return;
        }
      }
      if (matchesKeybind(e, s.keyKeep))      { e.preventDefault(); markKeep(); return; }
      if (matchesKeybind(e, s.keyDelete))    { e.preventDefault(); markDelete(); return; }
      if (matchesKeybind(e, s.keySkip))      { e.preventDefault(); skip(); return; }
      if (matchesKeybind(e, s.keyReset))     { e.preventDefault(); resetStatus(); return; }
      if (matchesKeybind(e, s.keyUndo))      { e.preventDefault(); handleUndo(); return; }
      if (matchesKeybind(e, s.keyPlay))      { e.preventDefault(); handlePlay(); return; }
      // Last, so a shortcut someone put on Shift and a number wins.
      const keyedTag = s.features.tags && video ? tagForKey(e, s.tags) : undefined;
      if (keyedTag) { e.preventDefault(); useStore.getState().toggleTag([video.id], keyedTag.id); }
    };

    // Run before the embedded player so configured Review shortcuts (notably K)
    // cannot be consumed by the player's own keyboard bindings first.
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [markKeep, markDelete, skip, resetStatus, handleUndo, close, goBack, advance, handlePlay, isPlaying, video, addBookmarkNow, jumpToNextUndecided, shortcutsBlocked, toggleFavorite, setVideoRating]);

  const handleReviewDragStart = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!video || video.offline) return;
    if (isPlaying && e.target instanceof Element && e.target.closest('.video-controls-content, .video-controls-center, .review-decode-error-overlay, button, [role="slider"]')) {
      return;
    }
    e.preventDefault();
    startVideoFileDrag([video.path], video.thumbnails[0] ?? null);
  }, [isPlaying, video]);

  if (!video) {
    return (
      <div className="review-mode review-preview">
        <div className="review-finished">
          <div className="review-finished-kicker">{t('review.reviewComplete')}</div>
          <h2>{scopeLabel}</h2>
          <p>{t(total === 1 ? 'review.videosInScopeOne' : 'review.videosInScopeOther', { count: total })}</p>
          <div className="review-summary-grid">
            <div className="review-summary-item summary-keep">
              <span>{summary.keep}</span>
              <label>{t('review.keep')}</label>
            </div>
            <div className="review-summary-item summary-delete">
              <span>{summary.delete}</span>
              <label>{t('review.delete')}</label>
            </div>
            <div className="review-summary-item summary-skip">
              <span>{summary.skipped}</span>
              <label>{t('review.skipped')}</label>
            </div>
            <div className="review-summary-item">
              <span>{summary.pending}</span>
              <label>{t('review.pending')}</label>
            </div>
          </div>
          {summary.deleteSize > 0 && (
            <div className="review-summary-delete-size">
              {t('review.markedForDeletion', { size: formatSize(summary.deleteSize) })}
            </div>
          )}
          <button className="btn btn-accent" onClick={close} style={{ marginTop: 18 }}>
            {t('review.backToGrid')}
          </button>
        </div>
      </div>
    );
  }

  const showPause = isPlaying && !isPaused;
  const revealLabel = t('review.revealIn', { fileManager: fileManagerName() });
  const revealShortcut = `${modKeyName()}+E`;

  const statusClass =
    video.status === 'keep' ? 'review-keep' :
    video.status === 'delete' ? 'review-delete' :
    video.status === 'skipped' ? 'review-skip' : '';

  const contextMenuItems = buildReviewVideoMenu({
    onOpenExternal: () => {
      openVideoExternally(video.path);
    },
    onReveal: () => {
      revealInExplorer(video.path);
    },
    onCopyPath: () => {
      void handleCopyPath();
    },
    onResetEverything: () => {
      const undo = runWithUndoAction(() => useStore.getState().resetVideoDecisions([video.id]));
      pushToast({ title: t('review.resetEverything'), detail: video.filename, kind: 'success', ...undo });
    },
  });

  return (
    <div
      className={`review-mode ${isPlaying ? 'review-playing' : 'review-preview'} ${statusClass} ${video.offline ? 'review-offline' : ''} ${isPlaying && keepReviewControlsVisible ? 'review-controls-persistent' : ''}`}
      style={{ '--review-media-width': `${reviewMediaWidth}px`, '--review-player-width': `${reviewPlayerWidth}px`, '--review-tag-bar-height': `${tagBarHeight}px` } as CSSProperties}
    >
      <button className="review-close" onClick={close} title={t('review.closeTitle')}>
        <X size={20} />
      </button>

      <div
        className="review-counter review-counter-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progressPct)}
        style={{ '--review-progress': `${progressPct}%` } as CSSProperties}
      >
        <span className="review-counter-text">{t('review.counter', { index: reviewIndex + 1, total, decided: decidedCount, remaining: remainingCount })}</span>
      </div>

      <div className={`review-content ${isPlaying ? 'playing' : ''}`}>
        <button
          className="review-nav review-nav-left"
          onClick={goBack}
          disabled={reviewIndex === 0}
        >
          <ChevronLeft size={28} />
        </button>

        <div className="review-center" onContextMenu={handleReviewContextMenu}>
          <div
            className={`review-thumbs ${isPlaying ? 'playing' : ''}`}
            style={!isPlaying ? { aspectRatio: `${dynamicAspectRatio}` } : undefined}
            draggable={!isPlaying && !video.offline}
            onDragStart={handleReviewDragStart}
          >
            {isPlaying ? (
              <>
                <ReviewShortcutsBlocked.Provider value={shortcutsBlocked}>
                  <VideoPlayer
                    videoUrl={videoUrl}
                    videoRef={videoRef}
                    muted={effectiveGlobalMute}
                    loop={isLooping}
                  />
                </ReviewShortcutsBlocked.Provider>
                {loopSlot && createPortal(
                  <button
                    type="button"
                    className={`media-button review-loop-button loop-${loopMode}`}
                    data-loop-mode={loopMode}
                    aria-label={
                      t(loopMode === 'all'
                        ? 'review.loopAllAria'
                        : loopMode === 'current'
                          ? 'review.loopCurrentAria'
                          : 'review.loopOffAria')
                    }
                    aria-pressed={isLooping}
                    title={
                      t(loopMode === 'all'
                        ? 'review.loopAllTitle'
                        : loopMode === 'current'
                          ? 'review.loopCurrentTitle'
                          : 'review.loopOffTitle')
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      cycleLoopMode();
                    }}
                  >
                    {loopMode === 'current' ? (
                      <Repeat1 className="media-button-icon" aria-hidden="true" />
                    ) : (
                      <Repeat className="media-button-icon" aria-hidden="true" />
                    )}
                  </button>,
                  loopSlot,
                )}
                {playbackSpeed !== 1 && (
                  <div className="review-speed-badge">{playbackSpeed}x</div>
                )}
                {decodeError !== null && (
                  <div className="review-decode-error-overlay">
                    <p>{t('review.decodeFailed')}</p>
                    {decodeError && <p className="review-decode-error-detail">{decodeError}</p>}
                    <div className="review-decode-error-actions">
                      <button onClick={() => { openVideoExternally(video.path); }}>
                        {t('review.openExternal')}
                      </button>
                      <button onClick={() => setDecodeError(null)}>{t('review.dismiss')}</button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <ThumbnailStrip thumbnails={video.thumbnails} osThumbnail={video.osThumbnail} compact={true} onFrameClick={handleFrameClick} />
                {bookmarks.length > 0 && (
                  <div className="review-bookmark-count">
                    <Bookmark size={11} />
                    {bookmarks.length}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Bookmark controls — only shown while playing */}
          {isPlaying && (
            <div className="review-bookmark-bar">
              <button
                className="review-bookmark-btn"
                onClick={addBookmarkNow}
                title={t('review.bookmarkCurrentTitle')}
              >
                <Bookmark size={13} />
                <span>{formatDuration(currentTime)}</span>
              </button>

              <button
                className="review-bookmark-btn"
                onClick={() => setIsPlaying(false)}
                title={t('review.backToThumbnailsTitle')}
              >
                <LayoutGrid size={13} />
                <span>{t('review.thumbnails')}</span>
              </button>

              {bookmarks.length > 0 && (
                <div className="review-bookmark-chips">
                  {bookmarks.map((bookmarkTime) => (
                    <span key={bookmarkTime} className="review-bookmark-chip">
                      <button className="chip-seek" onClick={() => seekTo(bookmarkTime)} title={t('review.seekHere')}>
                        {formatDuration(bookmarkTime)}
                      </button>
                      <button
                        className="chip-remove"
                        onClick={() => removeBookmark(video.id, bookmarkTime)}
                        title={t('review.removeBookmark')}
                      >
                        <X size={12} strokeWidth={3} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="review-title-row">
            <div className="review-filename">{video.filename}</div>
            {features.favorites && (
              <button
                className={`review-favorite-btn ${video.favorite ? 'active' : ''}`}
                onClick={() => toggleFavorite(video.id)}
                title={t(video.favorite ? 'review.removeFromFavorites' : 'review.addToFavorites')}
                aria-label={t(video.favorite ? 'review.removeFromFavorites' : 'review.addToFavorites')}
              >
                <Heart size={15} fill={video.favorite ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>

          <div className="review-meta-row">
            {/* In the meta row, not beside the title, so a long filename can't push it around. */}
            {video.status !== 'pending' && (
              <span className={`review-status-badge badge-${video.status}`}>
                {video.status === 'keep' && <Check size={13} />}
                {video.status === 'delete' && <Trash2 size={13} />}
                {video.status === 'skipped' && <SkipForward size={13} />}
                {t(video.status === 'keep' ? 'review.keep' : video.status === 'delete' ? 'review.delete' : 'review.skipped')}
              </span>
            )}
            <span className="review-meta-item"><HardDrive size={13} />{formatSize(video.sizeBytes)}</span>
            <span className="review-meta-item"><Clock size={13} />{formatDuration(video.durationSecs)}</span>
            <span className="review-meta-item"><Calendar size={13} />{formatDate(video.metadataDate || video.date)}</span>
            {features.codecBadges && formatResolutionLabel(video.width, video.height) && (
              <span className="review-meta-item review-meta-badge">{formatResolutionLabel(video.width, video.height)}</span>
            )}
            {features.codecBadges && formatCodecLabel(video.videoCodec) && (
              <span className="review-meta-item review-meta-badge">{formatCodecLabel(video.videoCodec)}</span>
            )}
            {features.codecBadges && formatFps(video.fps) && (
              <span className="review-meta-item review-meta-badge">{formatFps(video.fps)}</span>
            )}
          </div>

          {features.ratings && (
            <div className={`review-stars ${(video.rating ?? 0) > 0 ? 'has-rating' : ''}`}>
              {([1, 2, 3, 4, 5] as const).map((rating) => (
                <button
                  key={rating}
                  className={`review-star-btn ${(video.rating ?? 0) >= rating ? 'active' : ''}`}
                  onClick={() => setVideoRating(video.id, video.rating === rating ? 0 : rating)}
                  title={t(rating > 1 ? 'review.rateStarOther' : 'review.rateStarOne', { rating })}
                  aria-label={t(rating > 1 ? 'review.rateStarOther' : 'review.rateStarOne', { rating })}
                >
                  <Star size={15} fill={(video.rating ?? 0) >= rating ? 'currentColor' : 'none'} />
                </button>
              ))}
            </div>
          )}

          {features.tags && <TagBar videoIds={reviewVideoIds} className="review-tag-bar" />}
        </div>

        <button
          className="review-nav review-nav-right"
          onClick={advance}
          disabled={reviewIndex >= total}
        >
          <ChevronRight size={28} />
        </button>
      </div>

      <div className="review-actions">
        <button
          className="review-action-btn review-btn-reveal"
          onClick={() => { void revealInExplorer(video.path); }}
          disabled={Boolean(video.offline)}
          title={`${revealLabel} (${revealShortcut})`}
          aria-label={revealLabel}
        >
          <FolderOpen size={18} />
          <span>{t('review.reveal')}</span>
          <kbd>{revealShortcut}</kbd>
        </button>

        <button className="review-action-btn review-btn-reset" onClick={resetStatus} title={t('review.resetStatusTitle', { shortcut: formatKeybind(keyReset) })}>
          <RotateCcw size={18} />
          <span>{t('review.resetStatus')}</span>
          <kbd>{formatKeybind(keyReset)}</kbd>
        </button>

        <button
          className="review-action-btn review-undo"
          onClick={handleUndo}
          disabled={undoStack.length === 0}
          title={t('review.undoTitle', { shortcut: formatKeybind(keyUndo) })}
        >
          <Undo2 size={18} />
          <span>{t('review.undo')}</span>
          <kbd>{formatKeybind(keyUndo)}</kbd>
        </button>

        <button className="review-action-btn review-btn-delete" onClick={markDelete} title={t('review.deleteTitle', { shortcut: formatKeybind(keyDelete) })}>
          <Trash2 size={20} />
          <span>{t('review.delete')}</span>
          <kbd>{formatKeybind(keyDelete)}</kbd>
        </button>

        <button
          className="review-action-btn review-btn-play"
          onClick={handlePlay}
          title={t(playOpensExternally ? 'review.openExternalTitle' : showPause ? 'review.pauseTitle' : 'review.playTitle', { shortcut: formatKeybind(keyPlay) })}
        >
          {showPause ? <Pause size={20} /> : <Play size={20} />}
          <span>{t(playOpensExternally ? 'review.openExternalShort' : showPause ? 'review.pause' : 'review.play')}</span>
          <kbd>{formatKeybind(keyPlay)}</kbd>
        </button>

        <button className="review-action-btn review-btn-skip" onClick={skip} title={t('review.skipTitle', { shortcut: formatKeybind(keySkip) })}>
          <SkipForward size={20} />
          <span>{t('review.skip')}</span>
          <kbd>{formatKeybind(keySkip)}</kbd>
        </button>

        <button className="review-action-btn review-btn-keep" onClick={markKeep} title={t('review.keepTitle', { shortcut: formatKeybind(keyKeep) })}>
          <Check size={20} />
          <span>{t('review.keep')}</span>
          <kbd>{formatKeybind(keyKeep)}</kbd>
        </button>
      </div>
      {contextMenu && (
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

export const __test__ = {
  buildReviewScope,
  getReviewMediaWidth,
  wheelDeltaToSeekSeconds,
  clampSeekTime,
  wrapSeekTime,
};
