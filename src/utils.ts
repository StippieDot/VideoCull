import type { FolderFilter, ResolutionBucket, Video } from './types';
import { currentLocale, t } from './i18n';

/**
 * Format bytes to a human-readable string.
 */
export function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

/** The system the app runs on; undefined outside Electron (tests, a plain browser), which reads as Windows. */
function currentPlatform(): string | undefined {
  return typeof window === 'undefined' ? undefined : window.electronAPI?.platform;
}

/** Windows, or no platform at all (tests, a plain browser), which the app treats as Windows. */
export function isWindows(): boolean {
  const platform = currentPlatform();
  return !platform || platform === 'win32';
}

/** What the system calls deleted-file storage: the Recycle Bin on Windows, the Trash elsewhere. */
export function trashName(): string {
  const platform = currentPlatform();
  return platform && platform !== 'win32' ? t('utils.trashTrash') : t('utils.trashRecycleBin');
}

/** The app that shows files, named as the native menu names it (`fileManagerName` in electron/app-menu.js). */
export function fileManagerName(): string {
  const platform = currentPlatform();
  return platform === 'darwin' ? 'Finder' : platform === 'linux' ? t('utils.fileManager') : 'Explorer';
}

/** The system's name as the documentation titles its platform tabs (`<Tab title="macOS">`). */
export function platformName(): 'Windows' | 'macOS' | 'Linux' {
  const platform = currentPlatform();
  return platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : 'Windows';
}

/** The modifier shortcuts show: Cmd on macOS, where it stands in for Ctrl (see `matchesKeybind`). */
export function modKeyName(): string {
  return currentPlatform() === 'darwin' ? 'Cmd' : 'Ctrl';
}

/** The Alt modifier label: Option on macOS, Alt elsewhere. */
export function altKeyName(): string {
  return currentPlatform() === 'darwin' ? 'Option' : 'Alt';
}

/** Ctrl is held, or Cmd on macOS. Elsewhere Meta is the Windows or Super key and must not act as Ctrl. */
export function isModKeyDown(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || (event.metaKey && currentPlatform() === 'darwin');
}

/** Windows paths ignore letter case; macOS and Linux paths keep it. Kept in step with electron/path-key.js. */
export function foldPathCase(value: string): string {
  return isWindows() ? value.toLowerCase() : value;
}

export function formatDeleteConfirmation({
  count,
  sizeBytes,
  removeEmptyFoldersAfterDelete,
}: {
  count: number;
  sizeBytes: number;
  removeEmptyFoldersAfterDelete: boolean;
}): string {
  const folderDetail = removeEmptyFoldersAfterDelete
    ? t('utils.deleteConfirmationEmptyFoldersCleaned')
    : t('utils.deleteConfirmationEmptyFoldersKept');
  return t(count === 1 ? 'utils.deleteConfirmationOne' : 'utils.deleteConfirmationOther', {
    count,
    size: formatSize(sizeBytes),
    trash: trashName(),
    folderDetail,
  });
}

/**
 * Format seconds to HH:MM:SS or MM:SS.
 */
export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '--:--';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Format a timestamp (ms) to a readable date string.
 */
export function formatDate(timestampMs: number | null | undefined): string {
  if (!timestampMs) return '--';
  return new Date(timestampMs).toLocaleDateString(currentLocale() === 'ja' ? 'ja-JP' : 'nl-NL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Calculate the optimal grid columns/rows for a given number of thumbnails.
 * Returns { cols, rows } for use in CSS grid layout and aspect ratio calculations.
 */
/**
 * The moment a thumbnail was taken. Exact when it was stored; for thumbnails made before times were stored
 * it is estimated by repeating the old even-spacing rule over the frames that exist. The estimate can be a
 * few seconds off (the intro-skip setting may have changed since, retry offsets are unknown), which is fine
 * for "play from about here" but is not used where a wrong frame would mislead. Returns undefined when it
 * cannot be estimated sensibly: a single frame, an unknown length, a gap in the frame numbers, or a number
 * of frames other than the frames-per-video setting (the original count is not stored, so a set with missing
 * last frames, or one made under another setting, would be spaced wrongly).
 */
export function thumbnailSeekSecs(
  video: Pick<Video, 'thumbnails' | 'thumbSeekSecs' | 'durationSecs'>,
  index: number,
  skipIntroDelaySecs: number,
  thumbsPerVideo: number,
): number | undefined {
  const stored = video.thumbSeekSecs?.[index];
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored;

  const count = video.thumbnails.length;
  const duration = video.durationSecs ?? 0;
  if (count < 2 || count !== thumbsPerVideo || !(duration > 0)) return undefined;
  const slotsAreContiguous = video.thumbnails.every((thumb, i) => (
    Number((thumb.split(/[/\\]/).pop() ?? '').match(/thumb[_-]?(\d+)/i)?.[1]) === i + 1
  ));
  const end = duration * 0.97;
  if (!slotsAreContiguous || duration < skipIntroDelaySecs || end <= skipIntroDelaySecs) return undefined;
  const step = (end - skipIntroDelaySecs) / count;
  return Math.round((skipIntroDelaySecs + step * 0.5 + step * index) * 100) / 100;
}

export function calcThumbGrid(count: number): { cols: number; rows: number } {
  if (count === 1) return { cols: 1, rows: 1 };
  if (count === 2) return { cols: 2, rows: 1 };
  if (count === 4) return { cols: 2, rows: 2 };
  if (count === 6) return { cols: 3, rows: 2 };
  if (count === 9) return { cols: 3, rows: 3 };
  const cols = Math.ceil(Math.sqrt(count));
  return { cols, rows: Math.ceil(count / cols) };
}

/**
 * Format a timestamp (ms) to a relative time string (e.g., "2h ago").
 */
export function formatRelativeTime(ts: number | undefined): string {
  if (!ts) return t('utils.relativeUnknown');
  const diffMs = Date.now() - ts;
  const diffMin = Math.max(1, Math.round(diffMs / 60000));
  if (diffMin < 60) return t('utils.relativeMinutesAgo', { count: diffMin });
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return t('utils.relativeHoursAgo', { count: diffHour });
  const diffDay = Math.round(diffHour / 24);
  return t('utils.relativeDaysAgo', { count: diffDay });
}

/**
 * Format an absolute path to show only the last two segments (e.g., "Videos / Footage").
 */
export function formatRecentPath(p: string): string {
  const parts = p.split(/[/\\]/).filter(Boolean);
  if (parts.length >= 2) return `${parts[parts.length - 2]} / ${parts[parts.length - 1]}`;
  return p;
}

export const WEB_SUPPORTED_EXTS = ['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.mkv', '.m4v'];
const BUILT_IN_UNSUPPORTED_EXTS = new Set([
  '.wmv', '.asf', '.avi', '.flv', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.vob', '.divx',
  '.3gp', '.3g2', '.mxf', '.dv',
]);
const BUILT_IN_UNSUPPORTED_CODECS = new Set([
  'wmv1', 'wmv2', 'wmv3', 'vc1', 'msmpeg4v1', 'msmpeg4v2', 'msmpeg4v3', 'mpeg2video',
  'mpeg4', 'mp4v', 'prores', 'h263', 'dvvideo', 'theora',
]);
const BUILT_IN_SUPPORTED_CODECS = new Set([
  'h264', 'avc', 'avc1', 'hevc', 'h265', 'hvc1', 'av1', 'av01', 'vp8', 'vp9',
]);
const BUILT_IN_SUPPORTED_FORMATS = ['mp4', 'mov', 'matroska', 'webm', 'ogg', '3gp', '3g2', 'm4a', 'mj2'];

export function isWebSupported(path: string): boolean {
  return WEB_SUPPORTED_EXTS.some((ext) => path.toLowerCase().endsWith(ext));
}

/** Whether the built-in player can play the video; `compatibilityCheck` is that feature's setting. */
export function isPlayableInReview(video: Pick<Video, 'path' | 'compatible'>, compatibilityCheck: boolean): boolean {
  return isWebSupported(video.path) && (!compatibilityCheck || video.compatible !== false);
}

function extensionFromPath(path: string | null | undefined): string {
  const match = (path ?? '').toLowerCase().match(/\.[^.\\/]+$/);
  return match?.[0] ?? '';
}

function hasAnyFormat(containerFormat: string | null | undefined, tokens: string[]): boolean {
  const parts = (containerFormat ?? '').toLowerCase().split(',').map((part) => part.trim());
  return tokens.some((token) => parts.includes(token));
}

export function detectVideoCompatibility(
  containerFormat: string | null | undefined,
  videoCodec: string | null | undefined,
  path?: string | null
): boolean {
  const ext = extensionFromPath(path);
  const codec = (videoCodec ?? '').toLowerCase();

  if (BUILT_IN_UNSUPPORTED_EXTS.has(ext) || BUILT_IN_UNSUPPORTED_CODECS.has(codec)) return false;
  if (codec) {
    if (!BUILT_IN_SUPPORTED_CODECS.has(codec)) return false;
    if (hasAnyFormat(containerFormat, BUILT_IN_SUPPORTED_FORMATS)) return true;
    if (hasAnyFormat(containerFormat, ['asf', 'avi', 'flv', 'mpegts', 'mpeg', 'vob'])) return false;
    return WEB_SUPPORTED_EXTS.includes(ext);
  }
  if (hasAnyFormat(containerFormat, BUILT_IN_SUPPORTED_FORMATS)) return true;
  if (WEB_SUPPORTED_EXTS.includes(ext) && !containerFormat) return true;
  if (hasAnyFormat(containerFormat, ['asf', 'avi', 'flv', 'mpegts', 'mpeg', 'vob'])) return false;
  return false;
}

const CODEC_DISPLAY: Record<string, string> = {
  h264: 'H.264',
  avc: 'H.264',
  avc1: 'H.264',
  hevc: 'H.265',
  h265: 'H.265',
  hvc1: 'H.265',
  av1: 'AV1',
  av01: 'AV1',
  vp8: 'VP8',
  vp9: 'VP9',
  theora: 'Theora',
  prores: 'ProRes',
  mpeg4: 'MPEG-4',
  mpeg2video: 'MPEG-2',
  wmv3: 'WMV3',
  vc1: 'VC-1',
  h263: 'H.263',
};

export function formatCodecLabel(codec: string | null | undefined): string {
  if (!codec) return '';
  return CODEC_DISPLAY[codec.toLowerCase()] ?? codec.toUpperCase();
}

/**
 * The resolution class the suggested keeper compares (8K, 5K, 4K, 1440, 1080, 720, else the shortest
 * edge), so labels and the keeper agree on which copy has more picture.
 */
export function resolutionTier(width: number | null | undefined, height: number | null | undefined): number {
  const w = Number(width);
  const h = Number(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  const longestEdge = Math.max(w, h);
  if (longestEdge >= 7680) return 8000;
  if (longestEdge >= 5120) return 5000;
  if (longestEdge >= 3840) return 4000;
  if (longestEdge >= 2560) return 1440;
  if (longestEdge >= 1920) return 1080;
  if (longestEdge >= 1280) return 720;
  return Math.min(w, h);
}

export const RESOLUTION_BUCKETS: readonly { id: ResolutionBucket; label: string }[] = [
  { id: '4k+', label: '4K+' },
  { id: '1440p', label: '1440p' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: 'sd', label: 'SD' },
];

export function createEmptyResolutionCounts(): Record<ResolutionBucket, number> {
  return { '4k+': 0, '1440p': 0, '1080p': 0, '720p': 0, sd: 0 };
}

export function getResolutionBucket(
  width: number | null | undefined,
  height: number | null | undefined,
): ResolutionBucket | null {
  const tier = resolutionTier(width, height);
  if (tier <= 0) return null;
  if (tier >= 4000) return '4k+';
  if (tier === 1440) return '1440p';
  if (tier === 1080) return '1080p';
  if (tier === 720) return '720p';
  return 'sd';
}

/**
 * Tooltip for the resolution of a video in a duplicate group that has black bars, such as "1080p picture
 * inside black bars (1080×1974 of a 1080×2340 frame)"; also when the bars leave the label unchanged, so
 * what was cut off stays visible. Undefined without bars or frame size.
 */
export function formatPictureSizeNote(
  width: number | null | undefined,
  height: number | null | undefined,
  pictureSize: { width: number; height: number } | null | undefined,
): string | undefined {
  if (!pictureSize || !width || !height) return undefined;
  if (pictureSize.width === width && pictureSize.height === height) return undefined;
  const picture = formatResolutionLabel(pictureSize.width, pictureSize.height);
  return t('utils.pictureSizeNote', {
    picture,
    pictureWidth: pictureSize.width,
    pictureHeight: pictureSize.height,
    width,
    height,
  });
}

export function formatResolutionLabel(width: number | null | undefined, height: number | null | undefined): string {
  if (!width || !height) return '';
  const longestEdge = Math.max(width, height);
  const shortestEdge = Math.min(width, height);

  if (longestEdge >= 7680) return '8K';
  if (longestEdge >= 5120) return '5K';
  if (longestEdge >= 3840) return '4K';
  if (longestEdge >= 2560) return '1440p';
  if (longestEdge >= 1920) return '1080p';
  if (longestEdge >= 1280) return '720p';
  return `${shortestEdge}p`;
}

export function formatFps(fps: number | null | undefined): string {
  if (!fps) return '';
  return `${Number.isInteger(fps) ? fps : fps.toFixed(2)}fps`;
}

export function formatBitrate(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return '--';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(bps >= 10_000_000 ? 1 : 2)} Mbps`;
  return `${Math.round(bps / 1_000)} kbps`;
}

export function formatFileType(video: Pick<Video, 'filename' | 'containerFormat'>): string {
  const dotIdx = video.filename.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < video.filename.length - 1) {
    return video.filename.slice(dotIdx + 1).toUpperCase();
  }
  const container = video.containerFormat?.split(',')[0]?.trim();
  return container ? container.toUpperCase() : '--';
}

/** "1 video", "3 videos". */
export function plural(count: number, word: string): string {
  return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
}

/** Grid folder header text: the folder relative to its loaded root. */
export function getFolderLabel(video: Video, rootDirs: string[]): string {
  const sep = video.path.includes('/') ? '/' : '\\';
  const dir = video.path.substring(0, video.path.lastIndexOf(sep));

  if (rootDirs.length === 0) return dir;

  // A drive root is loaded as "P:\" while its videos' folders read "P:" and "P:\Clips".
  const dirFolded = foldPathCase(dir);
  const rootDir = rootDirs
    .map((root) => root.replace(/[\\/]+$/, ''))
    .find((root) => {
      const rootFolded = foldPathCase(root);
      return dirFolded === rootFolded || dirFolded.startsWith(rootFolded + sep);
    });
  if (!rootDir) return dir;

  const rootName = rootDir.split(/[/\\]/).filter(Boolean).slice(-1)[0] || rootDir;
  if (dirFolded === foldPathCase(rootDir)) return rootDirs.length > 1 ? t('utils.rootFolderIn', { root: rootName }) : t('utils.rootFolder');

  const relative = dir
    .substring(rootDir.length + 1)
    .split(/[\\/]+/)
    .filter(Boolean)
    .join(' / ');
  if (rootDirs.length <= 1) return relative || t('utils.rootFolder');
  return relative ? `${rootName} / ${relative}` : t('utils.rootFolderIn', { root: rootName });
}

const folderPaths = new WeakMap<Video, string>();

export function getFolderPath(video: Video): string {
  let folder = folderPaths.get(video);
  if (folder === undefined) {
    const sep = video.path.includes('/') ? '/' : '\\';
    folder = video.path.substring(0, video.path.lastIndexOf(sep));
    folderPaths.set(video, folder);
  }
  return folder;
}

// Sessions hold far fewer folders than videos, so each folder string is normalized once.
// ponytail: grows by one entry per distinct folder seen; clear it per session if that ever matters.
const normalizedFolders = new Map<string, string>();

/** A folder in a form where equal folders compare equal. */
export function normalizeFolder(value: string): string {
  let normalized = normalizedFolders.get(value);
  if (normalized === undefined) {
    normalized = foldPathCase(value.replace(/[\\/]+/g, '\\').replace(/\\$/, ''));
    normalizedFolders.set(value, normalized);
  }
  return normalized;
}

/** Tests whether a folder is `ancestor` or lies below it, compared as `normalizeFolder` compares them. */
export function folderInsideTest(ancestor: string): (folder: string) => boolean {
  const base = normalizeFolder(ancestor);
  const prefix = `${base}\\`;
  return (folder) => {
    const target = normalizeFolder(folder);
    return target === base || target.startsWith(prefix);
  };
}

export function isFolderInside(folder: string, ancestor: string): boolean {
  return folderInsideTest(ancestor)(folder);
}

/** Whether a folder's own videos are shown with this filter; a narrower filter hides its ancestors' videos. */
export function isFolderShownByFilter(folder: string, filter: FolderFilter | null): boolean {
  if (!filter) return true;
  return filter.includeSubfolders
    ? isFolderInside(folder, filter.path)
    : normalizeFolder(folder) === normalizeFolder(filter.path);
}

/** Says what actually happened: first-time thumbnails, rebuilt ones, or both. */
export function describeThumbnailWork(createdCount: number, rebuiltCount: number, thumbsPerVideo: number): string {
  if (rebuiltCount === 0) {
    return t(createdCount === 1 ? 'utils.thumbnailWorkCreatedOne' : 'utils.thumbnailWorkCreatedOther', { count: createdCount });
  }
  if (createdCount === 0) {
    return t(rebuiltCount === 1 ? 'utils.thumbnailWorkRebuiltOne' : 'utils.thumbnailWorkRebuiltOther', {
      count: rebuiltCount,
      frames: thumbsPerVideo,
    });
  }
  const key = rebuiltCount === 1
    ? (createdCount === 1 ? 'utils.thumbnailWorkRebuiltAndCreatedOneOne' : 'utils.thumbnailWorkRebuiltAndCreatedOneOther')
    : (createdCount === 1 ? 'utils.thumbnailWorkRebuiltAndCreatedOtherOne' : 'utils.thumbnailWorkRebuiltAndCreatedOtherOther');
  return t(key, { rebuiltCount, createdCount, frames: thumbsPerVideo });
}
