import type { Video } from './types';

let outboundDragActive = false;
const recentDraggedPaths = new Set<string>();
let detachActiveListeners: (() => void) | null = null;
let detachResetListeners: (() => void) | null = null;

function normalizeDragPath(filePath: string): string {
  const isWindows = typeof window !== 'undefined' && window.electronAPI?.platform === 'win32';
  return isWindows ? filePath.toLowerCase() : filePath;
}

function detachActiveWindowListeners(): void {
  detachActiveListeners?.();
  detachActiveListeners = null;
}

function detachWindowListeners(): void {
  detachActiveWindowListeners();
  detachResetListeners?.();
  detachResetListeners = null;
}

function attachWindowCleanupListeners(): void {
  detachWindowListeners();
  if (typeof window === 'undefined') return;

  // Keep recentDraggedPaths until the next pointer press so Linux focus-follows-mouse blur
  // during a drag still suppresses self-drop if the user drops back onto VideoCull.
  const endActiveDrag = () => {
    outboundDragActive = false;
    detachActiveWindowListeners();
  };

  const resetAll = () => {
    outboundDragActive = false;
    recentDraggedPaths.clear();
    detachWindowListeners();
  };

  const passiveOpts: AddEventListenerOptions = { passive: true };
  window.addEventListener('blur', endActiveDrag, passiveOpts);
  window.addEventListener('pointermove', endActiveDrag, passiveOpts);
  window.addEventListener('mousemove', endActiveDrag, passiveOpts);
  window.addEventListener('keydown', endActiveDrag, passiveOpts);
  window.addEventListener('dragend', endActiveDrag, passiveOpts);
  window.addEventListener('pointerdown', resetAll, passiveOpts);
  window.addEventListener('mousedown', resetAll, passiveOpts);

  detachActiveListeners = () => {
    window.removeEventListener('blur', endActiveDrag);
    window.removeEventListener('pointermove', endActiveDrag);
    window.removeEventListener('mousemove', endActiveDrag);
    window.removeEventListener('keydown', endActiveDrag);
    window.removeEventListener('dragend', endActiveDrag);
  };

  detachResetListeners = () => {
    window.removeEventListener('pointerdown', resetAll);
    window.removeEventListener('mousedown', resetAll);
  };
}

/**
 * Resolves which videos should be dragged when starting a drag from `draggedVideo` in Grid view.
 * Dragging a selected card includes all selected available videos in display order; dragging an
 * unselected card drags only that card.
 */
export function resolveGridDragVideos(
  draggedVideo: Video,
  selectedIds: ReadonlySet<string>,
  orderedVideos: readonly Video[],
): Video[] {
  if (draggedVideo.offline) return [];
  if (!selectedIds.has(draggedVideo.id)) return [draggedVideo];

  const selected = orderedVideos.filter((video) => selectedIds.has(video.id) && !video.offline);
  return selected.length > 0 ? selected : [draggedVideo];
}

/** Starts an OS drag-out copy of one or more video files and tracks self-drop suppression. */
export function startVideoFileDrag(filePaths: readonly string[], thumbnailPath?: string | null): boolean {
  if (typeof window === 'undefined' || !window.electronAPI?.startFileDrag) return false;

  const seen = new Set<string>();
  const uniquePaths: string[] = [];
  for (const filePath of filePaths) {
    if (typeof filePath !== 'string' || filePath.length === 0) continue;
    const key = normalizeDragPath(filePath);
    if (seen.has(key)) continue;
    seen.add(key);
    uniquePaths.push(filePath);
  }
  if (uniquePaths.length === 0) return false;

  recentDraggedPaths.clear();
  for (const key of seen) recentDraggedPaths.add(key);
  outboundDragActive = true;
  attachWindowCleanupListeners();

  window.electronAPI.startFileDrag({
    filePaths: uniquePaths,
    thumbnailPath: thumbnailPath ?? null,
  });
  return true;
}

export function isOutboundFileDragActive(): boolean {
  return outboundDragActive;
}

export function isOutboundDraggedFile(filePath: string): boolean {
  if (!filePath) return false;
  return recentDraggedPaths.has(normalizeDragPath(filePath));
}

export function finishOutboundFileDrag(): void {
  outboundDragActive = false;
  recentDraggedPaths.clear();
  detachWindowListeners();
}
