import type { Video } from './types';
import { isFolderInside } from './utils';

export interface VerifiedScan {
  /** The session's videos after the check: unchanged ones as the store has them, now with any edits made meanwhile. */
  videos: Video[];
  /** Videos the cache did not have, or whose file changed: they still need metadata and thumbnails. */
  fresh: Video[];
  removedCount: number;
}

/**
 * Applies a walk of `roots` to a session that was opened from the cache (ADR-0008). Videos outside the
 * roots are kept; inside them, the walk decides which videos exist. A video's ID includes its size, so a
 * changed size arrives as removed plus added; a changed modified time keeps the ID and takes the walk's
 * row, whose review state the cache already reset.
 */
export function mergeVerifiedScan(current: Video[], scanned: Video[], roots: string[]): VerifiedScan {
  const scannedById = new Map(scanned.map((video) => [video.id, video]));
  const inRoots = (video: Video) => roots.some((root) => isFolderInside(video.path, root));
  const placed = new Set<string>();
  const fresh: Video[] = [];
  let removedCount = 0;
  const videos: Video[] = [];
  for (const video of current) {
    if (!inRoots(video)) {
      videos.push(video);
      continue;
    }
    const found = scannedById.get(video.id);
    if (!found) {
      removedCount += 1;
      continue;
    }
    placed.add(video.id);
    if (found.date === video.date) {
      videos.push(video);
    } else {
      videos.push(found);
      fresh.push(found);
    }
  }
  for (const video of scanned) {
    if (placed.has(video.id)) continue;
    videos.push(video);
    fresh.push(video);
  }
  return { videos, fresh, removedCount };
}
