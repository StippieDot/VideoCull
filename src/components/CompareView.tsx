import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import useStore, { runWithUndoAction } from '../store';
import { findPartialClipSync } from '../compareSync';
import { isTopKeyScope, useKeyScope } from '../keyScope';
import { openVideoExternally } from '../appCommands';
import AppMenu, { type AppMenuItem } from './AppMenu';
import ThumbnailStrip from './ThumbnailStrip';
import {
  formatBitrate,
  formatCodecLabel,
  formatDuration,
  formatFps,
  formatResolutionLabel,
  formatSize,
  isWebSupported,
  resolutionTier,
} from '../utils';
import type { Video, VideoStatus } from '../types';
import './CompareView.css';

type AudioSolo = 'none' | 'a' | 'b';
export type CompareWinner = 'a' | 'b' | 'tie';
export type CompareQualityWinners = Record<'resolution' | 'bitrate' | 'fps', CompareWinner>;

const PLAYBACK_RATES = [0.25, 0.5, 1, 1.5, 2] as const;
const DRIFT_THRESHOLD_SECS = 0.15;

export function resolveCompareWinners(a: Video, b: Video): CompareQualityWinners {
  const cmp = (va: number, vb: number): CompareWinner => (va === vb ? 'tie' : va > vb ? 'a' : 'b');

  const tierA = resolutionTier(a.width, a.height);
  const tierB = resolutionTier(b.width, b.height);
  const pixelsA = (a.width ?? 0) * (a.height ?? 0);
  const pixelsB = (b.width ?? 0) * (b.height ?? 0);
  const resolution: CompareWinner = tierA !== tierB ? cmp(tierA, tierB) : cmp(pixelsA, pixelsB);

  const brA = a.videoBitrate ?? a.totalBitrate ?? 0;
  const brB = b.videoBitrate ?? b.totalBitrate ?? 0;

  return {
    resolution,
    bitrate: cmp(brA, brB),
    fps: cmp(a.fps ?? 0, b.fps ?? 0),
  };
}

export function computeSyncedTimeB(
  timeA: number,
  offsetBSecs: number,
  durationB: number | null,
): { targetTime: number; inRange: boolean } {
  const raw = timeA + offsetBSecs;
  const hasDuration = durationB !== null && Number.isFinite(durationB) && durationB > 0;
  const inRange = raw >= 0 && (!hasDuration || raw <= durationB);
  const targetTime = hasDuration
    ? Math.max(0, Math.min(durationB, raw))
    : Math.max(0, raw);
  return { targetTime, inRange };
}

export function shouldCorrectDrift(
  actualB: number,
  expectedB: number,
  thresholdSecs = DRIFT_THRESHOLD_SECS,
): boolean {
  return Math.abs(actualB - expectedB) > thresholdSecs;
}

function videoUrlFor(video: Video): string {
  return `video://local/${encodeURIComponent(video.path)}`;
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatOffsetLabel(offsetSecs: number): string {
  const rounded = roundTenth(offsetSecs);
  if (rounded === 0) return '+0.0s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}

export default function CompareView() {
  const compareSession = useStore((s) => s.compareSession);
  const openCompare = useStore((s) => s.openCompare);
  const closeCompare = useStore((s) => s.closeCompare);
  const videos = useStore((s) => s.videos);
  const videosById = useStore((s) => s.videosById);
  const setVideoStatus = useStore((s) => s.setVideoStatus);
  const applyStatusEdits = useStore((s) => s.applyStatusEdits);
  const pushToast = useStore((s) => s.pushToast);
  const globalMute = useStore((s) => s.settings.globalMute);
  const compatEnabled = useStore((s) => s.settings.features.compatibilityCheck);
  const partialClips = useStore((s) => s.partialClips);

  useKeyScope('compare-view', Boolean(compareSession));

  const paneAId = compareSession?.aId ?? null;
  const paneBId = compareSession?.bId ?? null;
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [sharedTime, setSharedTime] = useState(compareSession?.initialTimeSecs ?? 0);
  const [offsetBSecs, setOffsetBSecs] = useState(compareSession?.initialOffsetBSecs ?? 0);
  const [offsetOpen, setOffsetOpen] = useState(false);
  const [rateMenu, setRateMenu] = useState<{ x: number; y: number } | null>(null);
  const [playbackRate, setPlaybackRate] = useState<(typeof PLAYBACK_RATES)[number]>(1);
  const [audioSolo, setAudioSolo] = useState<AudioSolo>('a');
  const [volume, setVolume] = useState(0.8);
  const [loadedDurationA, setLoadedDurationA] = useState<number | null>(null);
  const [loadedDurationB, setLoadedDurationB] = useState<number | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const offsetWrapRef = useRef<HTMLDivElement>(null);
  const rateBtnRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const videoARef = useRef<HTMLVideoElement>(null);
  const videoBRef = useRef<HTMLVideoElement>(null);
  const bufferingRef = useRef<{ a: boolean; b: boolean }>({ a: false, b: false });
  const pendingSeekRef = useRef<{ a: boolean; b: boolean }>({ a: false, b: false });
  const readySidesRef = useRef<{ a: boolean; b: boolean }>({ a: false, b: false });
  const swappingRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const sharedTimeRef = useRef(sharedTime);
  sharedTimeRef.current = sharedTime;
  const offsetBSecsRef = useRef(offsetBSecs);
  offsetBSecsRef.current = offsetBSecs;
  const offsetOpenRef = useRef(offsetOpen);
  offsetOpenRef.current = offsetOpen;
  const rateMenuRef = useRef(rateMenu);
  rateMenuRef.current = rateMenu;

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (!offsetOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && offsetWrapRef.current?.contains(event.target)) return;
      setOffsetOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [offsetOpen]);

  useEffect(() => {
    setIsPlaying(false);
    setIsPaused(false);
    setLoadedDurationA(null);
    setLoadedDurationB(null);
    setOffsetOpen(false);
    setRateMenu(null);
    setSharedTime(compareSession?.initialTimeSecs ?? 0);
    setOffsetBSecs(compareSession?.initialOffsetBSecs ?? 0);
    setPlaybackRate(1);
    if (swappingRef.current) {
      swappingRef.current = false;
    } else {
      setAudioSolo('a');
    }
    bufferingRef.current = { a: false, b: false };
    pendingSeekRef.current = { a: false, b: false };
    readySidesRef.current = { a: false, b: false };
  }, [
    compareSession?.aId,
    compareSession?.bId,
    compareSession?.initialOffsetBSecs,
    compareSession?.initialTimeSecs,
  ]);

  const lookupVideo = useCallback((id: string | null): Video | null => {
    if (!id) return null;
    if (videosById[id]) return videosById[id];
    return videos.find((v) => v.id === id) ?? null;
  }, [videos, videosById]);

  const videoA = lookupVideo(paneAId);
  const videoB = lookupVideo(paneBId);

  const candidates = useMemo(() => {
    const ids = compareSession?.candidateIds;
    if (!ids || ids.length < 3) return [];
    return ids
      .map((id) => lookupVideo(id))
      .filter((video): video is Video => Boolean(video));
  }, [compareSession?.candidateIds, lookupVideo]);

  const canPlayA = videoA ? isWebSupported(videoA.path) && (!compatEnabled || videoA.compatible !== false) : false;
  const canPlayB = videoB ? isWebSupported(videoB.path) && (!compatEnabled || videoB.compatible !== false) : false;
  const anyPlayable = canPlayA || canPlayB;
  const bothPlayable = canPlayA && canPlayB;

  const durationA = loadedDurationA ?? videoA?.durationSecs ?? null;
  const durationB = loadedDurationB ?? videoB?.durationSecs ?? null;

  const maxDuration = useMemo(() => (
    Math.max(durationA ?? 0, durationB ?? 0)
  ), [durationA, durationB]);

  const winners = useMemo(() => (
    videoA && videoB ? resolveCompareWinners(videoA, videoB) : null
  ), [videoA, videoB]);

  const syncMatch = useMemo(() => (
    paneAId && paneBId
      ? findPartialClipSync(paneAId, paneBId, partialClips, compareSession?.syncOffsetsById)
      : null
  ), [compareSession?.syncOffsetsById, paneAId, paneBId, partialClips]);

  useEffect(() => {
    const applyMediaProps = (el: HTMLVideoElement | null, side: 'a' | 'b') => {
      if (!el) return;
      el.muted = globalMute || audioSolo !== side;
      el.volume = volume;
      el.playbackRate = playbackRate;
    };
    applyMediaProps(videoARef.current, 'a');
    applyMediaProps(videoBRef.current, 'b');
  }, [audioSolo, globalMute, isPlaying, playbackRate, volume]);

  const applyTimeToSide = useCallback((
    side: 'a' | 'b',
    el: HTMLVideoElement | null,
    target: number,
    fallbackDuration: number | null,
  ) => {
    if (!el) return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (fallbackDuration ?? target);
    const clamped = Math.max(0, Math.min(dur || target, target));
    const moved = Math.abs(el.currentTime - clamped) > 0.02;
    el.currentTime = clamped;
    if (moved && el.seeking) {
      pendingSeekRef.current[side] = true;
      readySidesRef.current[side] = false;
    } else {
      pendingSeekRef.current[side] = false;
      readySidesRef.current[side] = true;
    }
  }, []);

  const tryStartBothIfReady = useCallback(() => {
    if (!isPlayingRef.current || isPausedRef.current) return;
    if (bufferingRef.current.a || bufferingRef.current.b) return;
    if (
      (canPlayA && (!readySidesRef.current.a || pendingSeekRef.current.a))
      || (canPlayB && (!readySidesRef.current.b || pendingSeekRef.current.b))
    ) {
      return;
    }
    const elA = videoARef.current;
    if (canPlayA && elA && elA.paused && (durationA === null || sharedTimeRef.current < durationA - 0.05)) {
      void elA.play().catch(() => {});
    }
    const elB = videoBRef.current;
    if (canPlayB && elB) {
      const synced = computeSyncedTimeB(sharedTimeRef.current, offsetBSecsRef.current, elB.duration || durationB);
      if ((synced.inRange || !canPlayA) && elB.paused) {
        void elB.play().catch(() => {});
      }
    }
  }, [canPlayA, canPlayB, durationA, durationB]);

  const seekBoth = useCallback((
    nextTimeA: number,
    options?: { offset?: number; forcePaused?: boolean; ensureMounted?: boolean },
  ) => {
    const offset = options?.offset ?? offsetBSecsRef.current;
    const pausedAfterSeek = options?.forcePaused ?? isPausedRef.current;
    const ensureMounted = options?.ensureMounted ?? true;
    const clampedA = Math.max(0, maxDuration > 0 ? Math.min(maxDuration, nextTimeA) : nextTimeA);
    sharedTimeRef.current = clampedA;
    setSharedTime(clampedA);

    if (!isPlayingRef.current) {
      if (ensureMounted && anyPlayable) {
        pendingSeekRef.current = { a: false, b: false };
        readySidesRef.current = { a: false, b: false };
        isPlayingRef.current = true;
        isPausedRef.current = true;
        setIsPlaying(true);
        setIsPaused(true);
      }
      return;
    }

    if (canPlayA) {
      const elA = videoARef.current;
      applyTimeToSide('a', elA, clampedA, durationA);
      if (elA && durationA !== null && clampedA >= durationA - 0.05) elA.pause();
    }
    if (canPlayB) {
      const elB = videoBRef.current;
      const synced = computeSyncedTimeB(clampedA, offset, elB?.duration || durationB);
      applyTimeToSide('b', elB, synced.targetTime, durationB);
      if (elB && !synced.inRange) {
        elB.pause();
      }
    }
    if (!pausedAfterSeek) {
      tryStartBothIfReady();
    }
  }, [anyPlayable, applyTimeToSide, canPlayA, canPlayB, durationA, durationB, maxDuration, tryStartBothIfReady]);

  const toggleSyncPlay = useCallback(() => {
    if (!anyPlayable) return;
    if (!isPlayingRef.current) {
      pendingSeekRef.current = { a: false, b: false };
      readySidesRef.current = { a: false, b: false };
      isPlayingRef.current = true;
      isPausedRef.current = false;
      setIsPlaying(true);
      setIsPaused(false);
      return;
    }
    const elA = canPlayA ? videoARef.current : null;
    const elB = canPlayB ? videoBRef.current : null;
    if (isPausedRef.current) {
      isPausedRef.current = false;
      setIsPaused(false);
      tryStartBothIfReady();
    } else {
      isPausedRef.current = true;
      setIsPaused(true);
      elA?.pause();
      elB?.pause();
    }
  }, [anyPlayable, canPlayA, canPlayB, tryStartBothIfReady]);

  const stepFrames = useCallback((direction: -1 | 1) => {
    if (!anyPlayable) return;
    const activeFps = (canPlayA ? videoA?.fps : videoB?.fps) || 30;
    const step = (1 / activeFps) * direction;
    isPausedRef.current = true;
    setIsPaused(true);
    videoARef.current?.pause();
    videoBRef.current?.pause();
    seekBoth(sharedTimeRef.current + step, { forcePaused: true, ensureMounted: true });
  }, [anyPlayable, canPlayA, seekBoth, videoA?.fps, videoB?.fps]);

  const adjustOffset = useCallback((nextOffset: number) => {
    const rounded = roundTenth(nextOffset);
    offsetBSecsRef.current = rounded;
    setOffsetBSecs(rounded);
    if (canPlayB && videoBRef.current) {
      const elB = videoBRef.current;
      const synced = computeSyncedTimeB(sharedTimeRef.current, rounded, elB.duration || durationB);
      applyTimeToSide('b', elB, synced.targetTime, durationB);
      if (isPlayingRef.current) {
        if (!synced.inRange) {
          elB.pause();
        } else {
          tryStartBothIfReady();
        }
      }
    }
  }, [applyTimeToSide, canPlayB, durationB, tryStartBothIfReady]);

  const handleSwapSides = useCallback(() => {
    if (!compareSession || !paneAId || !paneBId) return;
    swappingRef.current = true;
    setAudioSolo((prev) => (prev === 'a' ? 'b' : prev === 'b' ? 'a' : 'none'));
    openCompare(paneBId, paneAId, {
      candidateIds: compareSession.candidateIds,
      syncOffsetsById: compareSession.syncOffsetsById,
      suggestedKeeperId: compareSession.suggestedKeeperId,
      title: compareSession.title,
      initialOffsetBSecs: roundTenth(-offsetBSecsRef.current),
      initialTimeSecs: Math.max(0, sharedTimeRef.current + offsetBSecsRef.current),
    });
  }, [compareSession, openCompare, paneAId, paneBId]);

  const handleCandidateChange = useCallback((side: 'a' | 'b', nextId: string) => {
    if (!compareSession || !paneAId || !paneBId) return;
    if ((side === 'a' && nextId === paneBId) || (side === 'b' && nextId === paneAId)) {
      handleSwapSides();
      return;
    }
    openCompare(side === 'a' ? nextId : paneAId, side === 'b' ? nextId : paneBId, {
      candidateIds: compareSession.candidateIds,
      syncOffsetsById: compareSession.syncOffsetsById,
      suggestedKeeperId: compareSession.suggestedKeeperId,
      title: compareSession.title,
    });
  }, [compareSession, handleSwapSides, openCompare, paneAId, paneBId]);

  const handleWaiting = useCallback((side: 'a' | 'b') => {
    if (!bothPlayable || isPausedRef.current) return;
    bufferingRef.current[side] = true;
    const partner = side === 'a' ? videoBRef.current : videoARef.current;
    partner?.pause();
  }, [bothPlayable]);

  const handleCanPlay = useCallback((side: 'a' | 'b') => {
    bufferingRef.current[side] = false;
    tryStartBothIfReady();
  }, [tryStartBothIfReady]);

  const handleSeeked = useCallback((side: 'a' | 'b') => {
    pendingSeekRef.current[side] = false;
    readySidesRef.current[side] = true;
    tryStartBothIfReady();
  }, [tryStartBothIfReady]);

  const handleLoadedMetadata = useCallback((side: 'a' | 'b', el: HTMLVideoElement) => {
    el.muted = globalMute || audioSolo !== side;
    el.volume = volume;
    el.playbackRate = playbackRate;
    const metaDuration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
    if (side === 'a') {
      if (metaDuration !== null) setLoadedDurationA(metaDuration);
      applyTimeToSide('a', el, sharedTimeRef.current, metaDuration ?? durationA);
    } else {
      if (metaDuration !== null) setLoadedDurationB(metaDuration);
      const synced = computeSyncedTimeB(sharedTimeRef.current, offsetBSecsRef.current, metaDuration ?? durationB);
      applyTimeToSide('b', el, synced.targetTime, metaDuration ?? durationB);
      if (!synced.inRange) el.pause();
    }
    tryStartBothIfReady();
  }, [applyTimeToSide, audioSolo, durationA, durationB, globalMute, playbackRate, tryStartBothIfReady, volume]);

  const handleClockTimeUpdate = useCallback((side: 'a' | 'b', el: HTMLVideoElement) => {
    if (pendingSeekRef.current[side] || el.seeking) return;
    if (side === 'a') {
      if (!canPlayA) return;
      const tA = el.currentTime;
      sharedTimeRef.current = tA;
      setSharedTime(tA);
      if (canPlayB && videoBRef.current) {
        const elB = videoBRef.current;
        if (pendingSeekRef.current.b || elB.seeking) return;
        const synced = computeSyncedTimeB(tA, offsetBSecsRef.current, elB.duration || durationB);
        if (!synced.inRange) {
          if (!elB.paused) elB.pause();
          if (shouldCorrectDrift(elB.currentTime, synced.targetTime, DRIFT_THRESHOLD_SECS)) {
            applyTimeToSide('b', elB, synced.targetTime, durationB);
          }
          return;
        }
        if (isPlayingRef.current && !isPausedRef.current && elB.paused && !bufferingRef.current.a && !bufferingRef.current.b) {
          applyTimeToSide('b', elB, synced.targetTime, durationB);
          if (!pendingSeekRef.current.b) void elB.play().catch(() => {});
        } else if (shouldCorrectDrift(elB.currentTime, synced.targetTime, DRIFT_THRESHOLD_SECS)) {
          applyTimeToSide('b', elB, synced.targetTime, durationB);
        }
      }
    } else {
      const aFinished = !canPlayA || Boolean(videoARef.current?.ended);
      if (!aFinished) return;
      const nextShared = Math.max(0, el.currentTime - offsetBSecsRef.current);
      sharedTimeRef.current = nextShared;
      setSharedTime(nextShared);
    }
  }, [applyTimeToSide, canPlayA, canPlayB, durationB]);

  const handleMasterEnded = useCallback((side: 'a' | 'b', el: HTMLVideoElement) => {
    if (isPausedRef.current) return;
    if (side === 'a') {
      const elB = videoBRef.current;
      const durB = elB?.duration || durationB;
      const endSync = computeSyncedTimeB(el.duration || durationA || 0, offsetBSecsRef.current, durB);
      const bHasMore = Boolean(canPlayB && elB && !elB.ended && durB && endSync.targetTime < durB - 0.1);
      if (bHasMore) return;
    } else {
      const elA = videoARef.current;
      const aHasMore = Boolean(canPlayA && elA && !elA.ended && durationA && sharedTimeRef.current < durationA - 0.1);
      if (aHasMore) return;
    }
    seekBoth(0, { forcePaused: false, ensureMounted: false });
    if (canPlayA) void videoARef.current?.play().catch(() => {});
    if (canPlayB && videoBRef.current) {
      const synced = computeSyncedTimeB(0, offsetBSecsRef.current, videoBRef.current.duration || durationB);
      if (synced.inRange || !canPlayA) void videoBRef.current.play().catch(() => {});
    }
  }, [canPlayA, canPlayB, durationA, durationB, seekBoth]);

  useEffect(() => {
    if (!compareSession) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopKeyScope('compare-view')) return;
      if (rateMenuRef.current !== null) {
        if (event.key === 'Escape' && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          setRateMenu(null);
          rateBtnRef.current?.focus();
        }
        return;
      }
      const target = event.target;
      const isTextControl = target instanceof Element && Boolean(target.closest('input:not([type="range"]), select, textarea, [contenteditable="true"]'));
      if (event.key === 'Escape' && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        if (offsetOpenRef.current) {
          setOffsetOpen(false);
          return;
        }
        closeCompare();
        return;
      }
      if (isTextControl) return;
      if (event.key === ' ' && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        event.stopPropagation();
        toggleSyncPlay();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        seekBoth(sharedTimeRef.current - 5);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        seekBoth(sharedTimeRef.current + 5);
      } else if (event.key === ',') {
        event.preventDefault();
        event.stopPropagation();
        stepFrames(-1);
      } else if (event.key === '.') {
        event.preventDefault();
        event.stopPropagation();
        stepFrames(1);
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        const key = event.key.toLowerCase();
        if (key === 'a' && canPlayA) {
          event.preventDefault();
          event.stopPropagation();
          setAudioSolo('a');
        } else if (key === 'b' && canPlayB) {
          event.preventDefault();
          event.stopPropagation();
          setAudioSolo('b');
        } else if (key === 'm') {
          event.preventDefault();
          event.stopPropagation();
          setAudioSolo((prev) => (prev === 'none' ? (canPlayA ? 'a' : 'b') : 'none'));
        } else if (key === 's') {
          event.preventDefault();
          event.stopPropagation();
          handleSwapSides();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [canPlayA, canPlayB, closeCompare, compareSession, handleSwapSides, seekBoth, stepFrames, toggleSyncPlay]);

  if (!compareSession || !videoA || !videoB || !winners) return null;

  const toggleStatus = (video: Video, status: VideoStatus) => {
    setVideoStatus(video.id, video.status === status ? 'pending' : status);
  };

  const handlePairDecision = (keepVideo: Video, deleteVideo: Video) => {
    const undo = runWithUndoAction(() => {
      applyStatusEdits(`Keep ${keepVideo.filename}`, [
        { videoId: keepVideo.id, status: 'keep' },
        { videoId: deleteVideo.id, status: 'delete' },
      ]);
    });
    pushToast({
      title: 'Comparison decision applied',
      detail: `Kept ${keepVideo.filename}, marked ${deleteVideo.filename} for deletion.`,
      kind: 'success',
      ...undo,
    });
    closeCompare();
  };

  const handleKeepBoth = () => {
    const undo = runWithUndoAction(() => {
      applyStatusEdits('Keep both', [
        { videoId: videoA.id, status: 'keep' },
        { videoId: videoB.id, status: 'keep' },
      ]);
    });
    pushToast({
      title: 'Kept both videos',
      detail: `${videoA.filename} and ${videoB.filename}`,
      kind: 'success',
      ...undo,
    });
    closeCompare();
  };

  const renderPane = (
    side: 'a' | 'b',
    video: Video,
    ref: React.RefObject<HTMLVideoElement | null>,
    playable: boolean,
  ) => {
    const bitrate = video.videoBitrate ?? video.totalBitrate;
    const res = formatResolutionLabel(video.width, video.height) || '--';
    const fps = formatFps(video.fps) || '--';
    const codec = formatCodecLabel(video.videoCodec) || '--';
    const isWinner = (key: keyof CompareQualityWinners) => winners[key] === side;
    const isSuggestedKeeper = compareSession.suggestedKeeperId === video.id;

    return (
      <section className={`compare-pane compare-pane-${side}`} aria-label={`Compare video ${side.toUpperCase()}`}>
        <div className="compare-pane-bar">
          <span className="compare-pane-tag">{side.toUpperCase()}</span>
          {candidates.length >= 3 ? (
            <select
              className="compare-pane-select"
              aria-label={`Select video ${side.toUpperCase()}`}
              value={video.id}
              onChange={(event) => handleCandidateChange(side, event.target.value)}
              title={video.path}
            >
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.filename}
                </option>
              ))}
            </select>
          ) : (
            <span className="compare-pane-name" title={video.path}>{video.filename}</span>
          )}
          {isSuggestedKeeper && (
            <span className="compare-keeper-badge" title="Suggested keeper">Keeper</span>
          )}
          <div className="compare-pane-quick-status">
            <button
              type="button"
              className={`compare-mini-btn keep${video.status === 'keep' ? ' active' : ''}`}
              onClick={() => toggleStatus(video, 'keep')}
              title="Mark Keep"
              aria-label={`Mark ${video.filename} Keep`}
              aria-pressed={video.status === 'keep'}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className={`compare-mini-btn delete${video.status === 'delete' ? ' active' : ''}`}
              onClick={() => toggleStatus(video, 'delete')}
              title="Mark Delete"
              aria-label={`Mark ${video.filename} Delete`}
              aria-pressed={video.status === 'delete'}
            >
              <Trash2 size={13} />
            </button>
            <button
              type="button"
              className={`compare-mini-btn skip${video.status === 'skipped' ? ' active' : ''}`}
              onClick={() => toggleStatus(video, 'skipped')}
              title="Mark Skip"
              aria-label={`Mark ${video.filename} Skip`}
              aria-pressed={video.status === 'skipped'}
            >
              <SkipForward size={13} />
            </button>
          </div>
        </div>

        <div className="compare-media-stage">
          {isPlaying && playable ? (
            <video
              key={`${side}:${video.id}`}
              ref={ref}
              className="compare-video"
              src={videoUrlFor(video)}
              muted={globalMute || audioSolo !== side}
              playsInline
              onLoadedMetadata={(event) => handleLoadedMetadata(side, event.currentTarget)}
              onSeeked={() => handleSeeked(side)}
              onTimeUpdate={(event) => handleClockTimeUpdate(side, event.currentTarget)}
              onWaiting={() => handleWaiting(side)}
              onCanPlay={() => handleCanPlay(side)}
              onEnded={(event) => handleMasterEnded(side, event.currentTarget)}
            />
          ) : (
            <>
              <ThumbnailStrip thumbnails={video.thumbnails} osThumbnail={video.osThumbnail} compact />
              {!playable && (
                <div className="compare-unsupported-overlay">
                  <span>Unsupported codec for built-in playback</span>
                  {window.electronAPI && (
                    <button
                      type="button"
                      className="btn btn-outline compare-external-btn"
                      onClick={() => openVideoExternally(video.path)}
                    >
                      <ExternalLink size={13} />
                      Open externally
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="compare-spec-strip">
          <div className="compare-spec-items">
            <span className={`compare-spec${isWinner('resolution') ? ' winner' : ''}`}>{res}</span>
            <span className="compare-spec-dot" aria-hidden="true">·</span>
            <span className={`compare-spec${isWinner('bitrate') ? ' winner' : ''}`}>{formatBitrate(bitrate)}</span>
            <span className="compare-spec-dot" aria-hidden="true">·</span>
            <span className={`compare-spec${isWinner('fps') ? ' winner' : ''}`}>{fps}</span>
            <span className="compare-spec-dot" aria-hidden="true">·</span>
            <span className="compare-spec">{formatDuration(video.durationSecs)}</span>
            <span className="compare-spec-dot" aria-hidden="true">·</span>
            <span className="compare-spec">{formatSize(video.sizeBytes)}</span>
            <span className="compare-spec-dot" aria-hidden="true">·</span>
            <span className="compare-spec">{codec}{video.audioCodec ? ` / ${video.audioCodec}` : ' (no audio)'}</span>
          </div>
          <span className="compare-pane-path" title={video.path}>{video.path}</span>
        </div>
      </section>
    );
  };

  const hasOffset = roundTenth(offsetBSecs) !== 0;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="compare-view"
      role="region"
      aria-label={compareSession.title ?? 'Side-by-side comparison'}
    >
      <header className="compare-header">
        <div className="compare-header-left">
          <h2>{compareSession.title ?? 'Compare'}</h2>
          {candidates.length >= 3 && (
            <span className="compare-subtitle">Comparing 2 of {candidates.length} videos side by side</span>
          )}
        </div>
        <div className="compare-header-actions">
          <button type="button" className="compare-ghost-btn" onClick={handleSwapSides} title="Swap left and right videos (S)">
            <ArrowLeftRight size={14} />
            Swap sides
          </button>
          <button type="button" className="compare-close-btn" onClick={closeCompare} title="Close (Esc)" aria-label="Close comparison">
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="compare-panes">
        {renderPane('a', videoA, videoARef, canPlayA)}
        {renderPane('b', videoB, videoBRef, canPlayB)}
      </div>

      <footer className="compare-footer">
        <div className="compare-scrub-row">
          <span className="compare-time-label">{formatDuration(sharedTime)}</span>
          <input
            type="range"
            className="compare-scrub-slider"
            aria-label="Synchronized seek"
            min={0}
            max={maxDuration || 1}
            step={0.1}
            value={Math.min(sharedTime, maxDuration || 1)}
            disabled={!anyPlayable || maxDuration <= 0}
            onChange={(event) => seekBoth(Number(event.target.value))}
          />
          <span className="compare-time-label">{formatDuration(maxDuration)}</span>
        </div>

        <div className="compare-control-bar">
          <div className="compare-transport-left">
            <button
              type="button"
              className="compare-play-btn"
              disabled={!anyPlayable}
              onClick={toggleSyncPlay}
              title={anyPlayable ? 'Play or pause synchronized playback (Space)' : 'Built-in playback unavailable for both files'}
            >
              {isPlaying && !isPaused ? <Pause size={14} /> : <Play size={14} />}
              <span>{isPlaying && !isPaused ? 'Pause both' : 'Sync play'}</span>
            </button>

            <button
              type="button"
              className="compare-tool-btn"
              disabled={!anyPlayable}
              onClick={() => stepFrames(-1)}
              title="Step back 1 frame (,)"
              aria-label="Step back 1 frame"
            >
              <ChevronLeft size={14} />
              <span>1f</span>
            </button>
            <button
              type="button"
              className="compare-tool-btn"
              disabled={!anyPlayable}
              onClick={() => stepFrames(1)}
              title="Step forward 1 frame (.)"
              aria-label="Step forward 1 frame"
            >
              <span>1f</span>
              <ChevronRight size={14} />
            </button>

            <button
              ref={rateBtnRef}
              type="button"
              className={`compare-tool-btn compare-rate-btn${rateMenu ? ' active' : ''}`}
              onClick={() => {
                const rect = rateBtnRef.current?.getBoundingClientRect();
                setRateMenu((open) => (open || !rect ? null : { x: rect.left, y: Math.max(8, rect.top - 168) }));
              }}
              aria-label="Playback speed"
              aria-haspopup="menu"
              aria-expanded={rateMenu !== null}
              title="Playback speed"
            >
              <span>{playbackRate}x</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>

            <div className="compare-offset-anchor" ref={offsetWrapRef}>
              <button
                type="button"
                className={`compare-tool-btn compare-offset-trigger${offsetOpen || hasOffset ? ' active' : ''}`}
                onClick={() => setOffsetOpen((open) => !open)}
                aria-label="Video B sync offset"
                aria-expanded={offsetOpen}
                title="Adjust Video B sync offset"
              >
                <Clock size={14} />
                <span>Offset</span>
                <span className="compare-offset-badge" data-testid="compare-offset-value">{formatOffsetLabel(offsetBSecs)}</span>
              </button>

              {offsetOpen && (
                <div className="compare-offset-popover" role="dialog" aria-label="Video B offset adjustment">
                  <button type="button" onClick={() => adjustOffset(offsetBSecs - 1)} title="Shift B 1s earlier">-1s</button>
                  <button type="button" onClick={() => adjustOffset(offsetBSecs - 0.1)} title="Shift B 0.1s earlier">-0.1s</button>
                  <span className="compare-offset-popover-readout">{formatOffsetLabel(offsetBSecs)}</span>
                  <button type="button" onClick={() => adjustOffset(offsetBSecs + 0.1)} title="Shift B 0.1s later">+0.1s</button>
                  <button type="button" onClick={() => adjustOffset(offsetBSecs + 1)} title="Shift B 1s later">+1s</button>
                  {syncMatch && (
                    <button
                      type="button"
                      className="compare-offset-autosync"
                      onClick={() => {
                        adjustOffset(syncMatch.initialOffsetBSecs);
                        seekBoth(syncMatch.initialTimeSecs, { offset: syncMatch.initialOffsetBSecs });
                      }}
                      title="Align and jump to detected matching moment"
                    >
                      Auto-sync
                    </button>
                  )}
                  {hasOffset && (
                    <button
                      type="button"
                      className="compare-offset-reset"
                      onClick={() => adjustOffset(0)}
                      title="Reset offset"
                      aria-label="Reset B offset"
                    >
                      <RotateCcw size={14} />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="compare-decisions">
            <button
              type="button"
              className="compare-decision-btn keep-a"
              onClick={() => handlePairDecision(videoA, videoB)}
            >
              <Check size={14} />
              Keep A · Delete B
            </button>
            <button
              type="button"
              className="compare-decision-btn keep-both"
              onClick={handleKeepBoth}
            >
              Keep Both
            </button>
            <button
              type="button"
              className="compare-decision-btn keep-b"
              onClick={() => handlePairDecision(videoB, videoA)}
            >
              <Check size={14} />
              Keep B · Delete A
            </button>
          </div>

          <div className="compare-transport-right">
            <div className="compare-audio-switch" role="group" aria-label="Audio source">
              <button
                type="button"
                className={!globalMute && audioSolo === 'a' ? 'active' : ''}
                onClick={() => setAudioSolo('a')}
                disabled={!canPlayA}
                aria-label="Audio A"
                title="Listen to video A (A)"
              >
                <Volume2 size={14} />
                <span>A</span>
              </button>
              <button
                type="button"
                className={!globalMute && audioSolo === 'b' ? 'active' : ''}
                onClick={() => setAudioSolo('b')}
                disabled={!canPlayB}
                aria-label="Audio B"
                title="Listen to video B (B)"
              >
                <Volume2 size={14} />
                <span>B</span>
              </button>
              <button
                type="button"
                className={globalMute || audioSolo === 'none' ? 'active' : ''}
                onClick={() => setAudioSolo('none')}
                aria-label="Mute both"
                title="Mute both (M)"
              >
                <VolumeX size={14} />
              </button>
            </div>

            <input
              type="range"
              className="compare-volume-slider"
              aria-label="Comparison volume"
              min={0}
              max={1}
              step={0.05}
              value={globalMute ? 0 : volume}
              onChange={(event) => {
                const next = Number(event.target.value);
                setVolume(next);
                if (next > 0 && audioSolo === 'none') setAudioSolo('a');
              }}
              title={`Volume ${Math.round((globalMute ? 0 : volume) * 100)}%`}
            />
          </div>
        </div>
      </footer>

      {rateMenu && (
        <AppMenu
          className="compare-rate-menu"
          label="Playback speed"
          selection
          x={rateMenu.x}
          y={rateMenu.y}
          items={PLAYBACK_RATES.map((rate): AppMenuItem => ({
            key: String(rate),
            label: `${rate}x`,
            checked: playbackRate === rate,
            onSelect: () => setPlaybackRate(rate),
          }))}
          keepOpenWithin=".compare-rate-btn"
          onClose={(refocus) => {
            setRateMenu(null);
            if (refocus) rateBtnRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
