import type { Video } from './types';
import { getFolderPath, isFolderInside, normalizeFolder } from './utils';

export interface VerifiedScan {
  /** The session's videos after the check: unchanged ones as the store has them, now with any edits made meanwhile. */
  videos: Video[];
  /** Videos the cache did not have, or whose file changed: they still need metadata and thumbnails. */
  fresh: Video[];
  removedCount: number;
  offlineCount: number;
}

/**
 * Applies a walk of `roots` to a session that was opened from the cache (ADR-0008). Videos outside the
 * roots are kept; inside them, the walk decides which videos exist, except under `offlineFolders` (folders
 * the walk could not reach), whose videos stay and are marked offline (roadmap L.4). A video's ID includes
 * its size, so a changed size arrives as removed plus added; a changed modified time keeps the ID and takes
 * the walk's row, whose review state the cache already reset.
 */
export function mergeVerifiedScan(
  current: Video[],
  scanned: Video[],
  roots: string[],
  offlineFolders: string[] = [],
  incompleteFolders: string[] = [],
): VerifiedScan {
  const scannedById = new Map(scanned.map((video) => [video.id, video]));
  const inRoots = (video: Video) => roots.some((root) => isFolderInside(video.path, root));
  const isOffline = (video: Video) => offlineFolders.some((folder) => isFolderInside(video.path, folder));
  // The walk listed these folders but could not read some files in them: an unread file is not a gone one.
  const incompleteKeys = new Set(incompleteFolders.map(normalizeFolder));
  const isUnread = (video: Video) => incompleteKeys.has(normalizeFolder(getFolderPath(video)));
  const placed = new Set<string>();
  const fresh: Video[] = [];
  let removedCount = 0;
  let offlineCount = 0;
  const videos: Video[] = [];
  for (const video of current) {
    if (!inRoots(video)) {
      videos.push(video);
      continue;
    }
    const found = scannedById.get(video.id);
    if (!found) {
      if (isOffline(video)) {
        offlineCount += 1;
        videos.push(video.offline ? video : { ...video, offline: true });
      } else if (isUnread(video)) {
        videos.push(video);
      } else {
        removedCount += 1;
      }
      continue;
    }
    placed.add(video.id);
    if (found.date === video.date) {
      videos.push(video.offline ? { ...video, offline: undefined } : video);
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
  return { videos, fresh, removedCount, offlineCount };
}
