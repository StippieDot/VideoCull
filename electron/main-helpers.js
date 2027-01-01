const fs = require('fs');
const path = require('path');
const { pathKey } = require('./path-key');

const SERVABLE_VIDEO_EXTENSIONS = new Set([
  '.mp4', '.webm', '.ogg', '.ogv', '.mov', '.mkv', '.m4v',
]);

const COMPAT_UNSUPPORTED_EXTS = new Set([
  '.wmv', '.asf', '.avi', '.flv', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.vob', '.divx',
  '.3gp', '.3g2', '.mxf', '.dv',
]);
const COMPAT_UNSUPPORTED_CODECS = new Set([
  'wmv1', 'wmv2', 'wmv3', 'vc1', 'msmpeg4v1', 'msmpeg4v2', 'msmpeg4v3', 'mpeg2video',
  'mpeg4', 'mp4v', 'prores', 'h263', 'dvvideo', 'theora',
]);
const COMPAT_SUPPORTED_CODECS = new Set([
  'h264', 'avc', 'avc1', 'hevc', 'h265', 'hvc1', 'av1', 'av01', 'vp8', 'vp9',
]);
const COMPAT_SUPPORTED_FORMATS = ['mp4', 'mov', 'matroska', 'webm', 'ogg', '3gp', '3g2', 'm4a', 'mj2'];
const COMPAT_WEB_EXTS = ['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.mkv', '.m4v'];
const VALID_VIDEO_ID = /^[0-9a-f]{16}$/;

function createFileIdentity(stats) {
  return {
    sizeBytes: Number(stats?.size),
    mtimeMs: Number(stats?.mtimeMs),
    birthtimeMs: Number.isFinite(Number(stats?.birthtimeMs)) ? Number(stats.birthtimeMs) : null,
    dev: stats?.dev == null ? null : String(stats.dev),
    ino: stats?.ino == null ? null : String(stats.ino),
  };
}

function matchesFileIdentity(expectedIdentity, stats) {
  if (!expectedIdentity || !stats) return false;
  const currentIdentity = createFileIdentity(stats);
  if (
    expectedIdentity.sizeBytes !== currentIdentity.sizeBytes ||
    expectedIdentity.mtimeMs !== currentIdentity.mtimeMs
  ) return false;

  for (const field of ['birthtimeMs', 'dev', 'ino']) {
    if (expectedIdentity[field] != null && String(expectedIdentity[field]) !== String(currentIdentity[field])) {
      return false;
    }
  }
  return true;
}

// Why a file cannot be confirmed as the scanned one: 'changed' (it differs), 'not-found', or
// 'unverifiable' (the stat itself failed; `code`/`message` keep the cause). Deletion needs ok:true.
async function checkFileIdentityAtPath({ filePath, expectedIdentity, statPath }) {
  if (!filePath || !expectedIdentity || typeof statPath !== 'function') return { ok: false, reason: 'unverifiable' };
  try {
    return matchesFileIdentity(expectedIdentity, await statPath(filePath)) ? { ok: true } : { ok: false, reason: 'changed' };
  } catch (err) {
    const code = err?.code;
    return { ok: false, reason: code === 'ENOENT' ? 'not-found' : 'unverifiable', code, message: err?.message };
  }
}

async function matchesFileIdentityAtPath(options) {
  return (await checkFileIdentityAtPath(options)).ok;
}

function hasAnyCompatFormat(containerFormat, tokens) {
  const parts = (containerFormat || '').toLowerCase().split(',').map((part) => part.trim());
  return tokens.some((token) => parts.includes(token));
}

function detectCompatibility(containerFormat, videoCodec, filePath) {
  const extMatch = (filePath || '').match(/\.[^.\\/]+$/);
  const ext = extMatch ? extMatch[0].toLowerCase() : '';
  const codec = (videoCodec || '').toLowerCase();

  if (COMPAT_UNSUPPORTED_EXTS.has(ext) || COMPAT_UNSUPPORTED_CODECS.has(codec)) return false;
  if (codec) {
    if (!COMPAT_SUPPORTED_CODECS.has(codec)) return false;
    if (hasAnyCompatFormat(containerFormat, COMPAT_SUPPORTED_FORMATS)) return true;
    if (hasAnyCompatFormat(containerFormat, ['asf', 'avi', 'flv', 'mpegts', 'mpeg', 'vob'])) return false;
    return COMPAT_WEB_EXTS.includes(ext);
  }
  if (hasAnyCompatFormat(containerFormat, COMPAT_SUPPORTED_FORMATS)) return true;
  if (COMPAT_WEB_EXTS.includes(ext) && !containerFormat) return true;
  if (hasAnyCompatFormat(containerFormat, ['asf', 'avi', 'flv', 'mpegts', 'mpeg', 'vob'])) return false;
  return false;
}

function mergeScannedVideoWithCache(video, cached) {
  // Rows imported from the legacy JSON cache or older schemas have no size/date;
  // treat unknown values as unchanged instead of wiping their review state.
  const identityChanged = cached && (
    (cached.sizeBytes > 0 && cached.sizeBytes !== video.sizeBytes) ||
    (cached.date != null && cached.date !== video.date)
  );
  if (!cached || identityChanged) {
    return {
      ...video,
      status: 'pending',
      thumbnails: [],
      metadataDate: null,
      bookmarks: [],
      tags: [],
      rating: 0,
      favorite: false,
      compatible: detectCompatibility(null, null, video.path),
      videoCodec: null,
      audioCodec: null,
      videoBitrate: null,
      audioBitrate: null,
      totalBitrate: null,
      metadataCheckedAt: null,
      metadataVersion: null,
      metadataFailedAt: null,
      metadataFailureReason: null,
      containerFormat: null,
      width: null,
      height: null,
      fps: null,
    };
  }

  return {
    ...video,
    status: cached.status,
    durationSecs: cached.durationSecs ?? video.durationSecs,
    thumbnails: cached.thumbnails,
    duplicateHash: cached.duplicateHash || video.duplicateHash,
    metadataDate: cached.metadataDate ?? null,
    bookmarks: cached.bookmarks,
    tags: cached.tags ?? [],
    rating: cached.rating ?? 0,
    favorite: Boolean(cached.favorite),
    videoCodec: cached.videoCodec ?? null,
    audioCodec: cached.audioCodec ?? null,
    videoBitrate: cached.videoBitrate ?? null,
    audioBitrate: cached.audioBitrate ?? null,
    totalBitrate: cached.totalBitrate ?? null,
    metadataCheckedAt: cached.metadataCheckedAt ?? null,
    metadataVersion: cached.metadataVersion ?? null,
    metadataFailedAt: cached.metadataFailedAt ?? null,
    metadataFailureReason: cached.metadataFailureReason ?? null,
    containerFormat: cached.containerFormat ?? null,
    width: cached.width ?? null,
    height: cached.height ?? null,
    fps: cached.fps ?? null,
    compatible: detectCompatibility(cached.containerFormat ?? null, cached.videoCodec ?? null, video.path),
  };
}

async function canServeThumbPath({
  filePath,
  activeCacheRoots,
  isPathWithinAnyDir,
}) {
  if (!filePath?.toLowerCase().endsWith('.jpg')) return false;
  if (!activeCacheRoots || activeCacheRoots.size === 0) return false;
  return isPathWithinAnyDir(filePath, activeCacheRoots);
}

function canServeVideoPath({
  filePath,
  knownVideoPaths,
  isServableVideoPath,
}) {
  return Boolean(filePath && knownVideoPaths?.has(filePath) && isServableVideoPath(filePath));
}

function getRangeDetails(rangeHeader, fileSize) {
  if (!rangeHeader) {
    return { hasRange: false, start: 0, end: fileSize - 1, chunkSize: fileSize, valid: true };
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return { hasRange: true, valid: false, error: 'Malformed Range header.' };
  }

  let start;
  let end;
  if (match[1] === '' && match[2] === '') {
    return { hasRange: true, valid: false, error: 'Range start and end are both empty.' };
  }

  if (match[1] === '') {
    const suffixLength = Number(match[2]);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return { hasRange: true, valid: false, error: 'Invalid suffix byte range.' };
    }
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? fileSize - 1 : Number(match[2]);
  }

  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= fileSize) {
    return { hasRange: true, valid: false, start, end, error: 'Requested range is outside the file.' };
  }

  end = Math.min(end, fileSize - 1);
  return { hasRange: true, start, end, chunkSize: end - start + 1, valid: true };
}

function getFilePathFromProtocolRequest(request, scheme) {
  try {
    const url = new URL(request.url);
    if (url.hostname === 'local' && url.pathname.length > 1) {
      return decodeURIComponent(url.pathname.slice(1));
    }
  } catch {
    // Fall through to the legacy parser below.
  }

  return decodeURIComponent(request.url.slice(`${scheme}:///`.length));
}

function getDriveKeyForPath(targetPath) {
  return path.parse(path.resolve(targetPath)).root.replace(/[\\/]$/, '').toUpperCase();
}

function isSqliteCorruptionError(err) {
  return (
    err?.code === 'SQLITE_CORRUPT' ||
    err?.code === 'SQLITE_CORRUPT_INDEX' ||
    err?.code === 'SQLITE_NOTADB' ||
    /database disk image is malformed|file is not a database/i.test(String(err?.message || err))
  );
}

function cacheRelevantSettingsChanged(oldSettings = {}, newSettings = {}) {
  return (
    oldSettings.cacheLocation !== newSettings.cacheLocation ||
    (oldSettings.centralCachePath || null) !== (newSettings.centralCachePath || null) ||
    JSON.stringify(oldSettings.perDriveCachePaths || {}) !== JSON.stringify(newSettings.perDriveCachePaths || {})
  );
}

async function filterValidCacheSaveVideos({
  dirPath,
  loadedDirectories,
  videos,
  isKnownVideoRecord,
  isPathWithinDir,
  onReject = () => {},
}) {
  const hasLoadedDir = typeof dirPath === 'string' && dirPath.length > 0 && (
    loadedDirectories?.has(dirPath) ||
    Array.from(loadedDirectories ?? []).some((root) => isSameFolderSync(root, dirPath))
  );
  if (!hasLoadedDir) {
    onReject('unloaded-directory', dirPath);
    return [];
  }
  if (!Array.isArray(videos)) return [];

  const safeVideos = [];
  for (const video of videos) {
    if (!video || !VALID_VIDEO_ID.test(String(video.id || ''))) {
      onReject('invalid-id', video?.id);
      continue;
    }
    if (!isKnownVideoRecord(video)) {
      onReject('unknown-record', video.path);
      continue;
    }
    if (!await isPathWithinDir(video.path, dirPath)) {
      onReject('outside-root', video.path);
      continue;
    }
    safeVideos.push(video);
  }

  return safeVideos;
}

const MAX_TAGS_PER_VIDEO = 200;
const TAG_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TAG_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

/** A video's tags as sent by the renderer: `{ id, name, color }` definitions, or null when malformed. */
function normalizeTagList(value) {
  if (!Array.isArray(value) || value.length > MAX_TAGS_PER_VIDEO) return null;
  const byId = new Map();
  for (const tag of value) {
    if (!tag || typeof tag !== 'object') return null;
    const name = typeof tag.name === 'string' ? tag.name.trim() : '';
    // Checked as strings first: a pattern test turns undefined into the valid-looking id "undefined".
    if (typeof tag.id !== 'string' || typeof tag.color !== 'string') return null;
    if (!TAG_ID_PATTERN.test(tag.id) || !name || name.length > 100 || !TAG_COLOR_PATTERN.test(tag.color)) return null;
    byId.set(tag.id, { id: tag.id, name, color: tag.color });
  }
  return Array.from(byId.values());
}

function normalizeReviewStateChanges(changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return null;
  const allowed = new Set(['status', 'rating', 'favorite', 'bookmarks', 'tags']);
  const keys = Object.keys(changes);
  if (keys.length === 0 || keys.some((key) => !allowed.has(key))) return null;

  const normalized = {};
  if (Object.hasOwn(changes, 'status')) {
    if (!['pending', 'keep', 'delete', 'skipped'].includes(changes.status)) return null;
    normalized.status = changes.status;
  }
  if (Object.hasOwn(changes, 'rating')) {
    if (!Number.isInteger(changes.rating) || changes.rating < 0 || changes.rating > 5) return null;
    normalized.rating = changes.rating;
  }
  if (Object.hasOwn(changes, 'favorite')) {
    if (typeof changes.favorite !== 'boolean') return null;
    normalized.favorite = changes.favorite;
  }
  if (Object.hasOwn(changes, 'bookmarks')) {
    if (!Array.isArray(changes.bookmarks) || changes.bookmarks.length > 10000) return null;
    if (changes.bookmarks.some((value) => !Number.isFinite(value) || value < 0)) return null;
    normalized.bookmarks = [...changes.bookmarks];
  }
  if (Object.hasOwn(changes, 'tags')) {
    const tags = normalizeTagList(changes.tags);
    if (!tags) return null;
    normalized.tags = tags;
  }
  return normalized;
}

const WIN_VIRTUAL_FS_REALPATH_ERRORS = new Set(['ENOENT', 'EINVAL', 'ENOSYS', 'ENOTSUP', 'UNKNOWN']);

/**
 * Resolves symlinks and junctions, falling back on Windows to `fs.realpath`'s JS segment walk
 * when `fs.promises.realpath` (`GetFinalPathNameByHandleW`) fails on virtual drives such as
 * Google Drive for Desktop, WinFsp, or Dokan.
 */
async function resolveRealPath(targetPath, platform = process.platform) {
  try {
    return await fs.promises.realpath(targetPath);
  } catch (err) {
    if (platform === 'win32' && WIN_VIRTUAL_FS_REALPATH_ERRORS.has(err?.code)) {
      return await new Promise((resolve, reject) => {
        fs.realpath(targetPath, (cbErr, resolved) => (cbErr ? reject(cbErr) : resolve(resolved)));
      });
    }
    throw err;
  }
}

/**
 * Returns true if `candidate` resolves to `baseDir` or a path inside it.
 * First does a fast path.resolve check (catches ../ traversal), then follows
 * symlinks with resolveRealPath to prevent symlink-based directory traversal.
 * `followedLinks` maps each link a scan followed (its path as shown) to its real target: a path that
 * goes through one of those links and resolves inside its target is accepted too. A link created
 * after the scan is not, even when it points at a trusted target.
 */
async function isPathWithinDir(candidate, baseDir, followedLinks = null) {
  const resolved = path.resolve(candidate);
  const resolvedBase = path.resolve(baseDir);

  const isSameOrInside = (targetPath, rootPath) => {
    const relative = path.relative(rootPath, targetPath);
    return relative === '' || (
      relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative)
    );
  };

  // Fast check: deny immediately if the normalised path escapes the base dir.
  // path.relative handles drive roots like "D:\" correctly; string prefix checks
  // can accidentally require "D:\\" and reject every child on the drive.
  if (!isSameOrInside(resolved, resolvedBase)) {
    return false;
  }

  const realBase = await resolveRealPath(baseDir).catch(() => resolvedBase);
  /** Whether `shownPath`, whose real location is `real`, stays inside the folder or a followed link. */
  const leadsInside = (shownPath, real) => {
    if (isSameOrInside(real, realBase)) return true;
    for (const [link, target] of followedLinks ?? []) {
      if (isSameOrInside(shownPath, path.resolve(link)) && isSameOrInside(real, target)) return true;
    }
    return false;
  };

  // Symlink check: follow real paths for files that exist
  try {
    return leadsInside(resolved, await resolveRealPath(candidate));
  } catch (err) {
    // Any failure other than "not there" (access denied) cannot prove where the path leads.
    if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') return false;
    // Nothing exists here yet (e.g. a thumbnail still being generated): the nearest part of the path
    // that does exist decides. A link that points at nothing exists but cannot be resolved, so it,
    // and anything below it, is refused.
    for (let dir = resolved; isSameOrInside(dir, resolvedBase); dir = path.dirname(dir)) {
      if (!await fs.promises.lstat(dir).then(() => true, () => false)) continue;
      try {
        return leadsInside(dir, await resolveRealPath(dir));
      } catch {
        return false;
      }
    }
    // Not even the base folder exists, so there is nothing a path could lead into.
    return true;
  }
}

async function isKnownLoadedFilePath({
  filePath,
  knownVideoPaths,
  loadedDirectories,
  isPathWithinAnyDir,
}) {
  if (!filePath || !knownVideoPaths?.has(filePath)) return false;
  if (!loadedDirectories || loadedDirectories.size === 0) return false;
  return isPathWithinAnyDir(filePath, loadedDirectories);
}

async function filterLoadedDeletionPaths({
  filePaths,
  isValidLoadedPath,
  onReject = () => {},
}) {
  const validPaths = [];
  for (const filePath of Array.isArray(filePaths) ? filePaths : []) {
    if (await isValidLoadedPath(filePath)) {
      validPaths.push(filePath);
    } else {
      onReject(filePath);
    }
  }
  return validPaths;
}

async function canRevealInExplorerPath({
  filePath,
  knownVideoPaths,
  loadedDirectories,
  isPathWithinAnyDir,
}) {
  if (!filePath) return false;
  if (!loadedDirectories || loadedDirectories.size === 0) return false;
  if (!await isPathWithinAnyDir(filePath, loadedDirectories)) return false;
  return true;
}

function isFolderInsideSync(childFolder, parentFolder) {
  const child = pathKey(childFolder);
  const parent = pathKey(parentFolder);
  // A drive root ("P:\", "/") already ends in a separator; adding another would match nothing inside it.
  return child !== parent && child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
}

function isSameFolderSync(a, b) {
  return pathKey(a) === pathKey(b);
}

/** `rootFolder` and the known folders inside it, without those another loaded folder still shows. */
function foldersLeavingWithRoot(rootFolder, knownFolders, remainingRoots) {
  const isInOrSame = (folder, root) => isSameFolderSync(folder, root) || isFolderInsideSync(folder, root);
  const roots = Array.from(remainingRoots);
  return Array.from(new Set([rootFolder, ...knownFolders])).filter((folder) => (
    isInOrSame(folder, rootFolder) && !roots.some((root) => isInOrSame(folder, root))
  ));
}

/** Like `formatDate` in src/utils.ts: English follows the system's regional format. */
function formatDate(timestampMs, locale) {
  if (!timestampMs) return '--';
  return new Date(timestampMs).toLocaleDateString(locale === 'ja' ? 'ja-JP' : undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function sanitizeFollowedLinks(links) {
  if (!Array.isArray(links)) return [];
  return links.filter((entry) => (
    entry
    && typeof entry.link === 'string'
    && entry.link.length > 0
    && typeof entry.target === 'string'
    && entry.target.length > 0
  ));
}

function isLinkInFolderScope(linkPath, dirPath, includeSubfolders) {
  return isSameFolderSync(path.dirname(linkPath), dirPath)
    || (Boolean(includeSubfolders) && isFolderInsideSync(linkPath, dirPath));
}

function selectFollowedLinksForFolder(storedLinks, dirPath, includeSubfolders) {
  return sanitizeFollowedLinks(storedLinks)
    .filter((entry) => isLinkInFolderScope(entry.link, dirPath, includeSubfolders));
}

function updateFollowedLinksForScan(existingLinks, {
  dirPath,
  includeSubfolders,
  scannedLinks,
  offlineFolders = [],
}) {
  const cleanExisting = sanitizeFollowedLinks(existingLinks);
  const cleanScanned = sanitizeFollowedLinks(scannedLinks);
  const isOffline = (link) => offlineFolders.some((offline) => isSameFolderSync(link, offline) || isFolderInsideSync(link, offline));

  const existingByKey = new Map(cleanExisting.map((entry) => [pathKey(entry.link), entry]));
  const mergedByKey = new Map();
  for (const entry of cleanExisting) {
    if (!isLinkInFolderScope(entry.link, dirPath, includeSubfolders) || isOffline(entry.link)) {
      mergedByKey.set(pathKey(entry.link), entry);
    }
  }
  for (const entry of cleanScanned) {
    mergedByKey.set(pathKey(entry.link), entry);
  }

  const changed = mergedByKey.size !== existingByKey.size || Array.from(mergedByKey.entries()).some(([key, entry]) => {
    const prev = existingByKey.get(key);
    return !prev || pathKey(prev.target) !== pathKey(entry.target);
  });
  return { links: Array.from(mergedByKey.values()), changed };
}

function resolveRealPathViaLinks(filePath, followedLinks) {
  let best = null;
  let bestLength = -1;
  for (const entry of sanitizeFollowedLinks(followedLinks)) {
    if (!isSameFolderSync(filePath, entry.link) && !isFolderInsideSync(filePath, entry.link)) continue;
    const linkLength = path.resolve(entry.link).length;
    if (linkLength > bestLength) {
      best = entry;
      bestLength = linkLength;
    }
  }
  if (!best) return filePath;
  if (isSameFolderSync(filePath, best.link)) return best.target;
  return path.join(best.target, path.relative(path.resolve(best.link), path.resolve(filePath)));
}

function isMissingPathError(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR';
}

async function listMissingDescendantCacheFolders({
  rootFolder,
  knownCacheFolders,
  statPath,
  offlineFolders = [],
}) {
  const isOffline = (folderPath) => offlineFolders.some((offline) => isSameFolderSync(folderPath, offline) || isFolderInsideSync(folderPath, offline));
  const missingFolders = [];
  for (const folderPath of Array.isArray(knownCacheFolders) ? knownCacheFolders : []) {
    if (!folderPath || !isFolderInsideSync(folderPath, rootFolder) || isOffline(folderPath)) continue;
    try {
      const stats = await statPath(folderPath);
      if (!stats.isDirectory()) missingFolders.push(folderPath);
    } catch (err) {
      if (isMissingPathError(err)) missingFolders.push(folderPath);
    }
  }
  return missingFolders;
}

const EXPECTED_EMPTY_FOLDER_CLEANUP_ERRORS = new Set([
  'ENOENT',
  'ENOTEMPTY',
  'EEXIST',
  'EPERM',
  'EACCES',
  'EBUSY',
]);

async function removeEmptyDeletedVideoFolders({
  deletedFilePaths,
  loadedDirectories,
  isPathWithinAnyDir,
  removeDir,
  isLink = async () => false,
  onWarn = () => {},
}) {
  const folders = Array.from(new Set(
    (Array.isArray(deletedFilePaths) ? deletedFilePaths : [])
      .filter((filePath) => typeof filePath === 'string' && filePath.length > 0)
      .map((filePath) => path.dirname(filePath))
  )).sort((a, b) => b.length - a.length);

  const removed = new Set();
  for (const folderPath of folders) {
    const resolved = path.resolve(folderPath);
    if (resolved === path.parse(resolved).root) continue;
    if (!loadedDirectories || loadedDirectories.size === 0) continue;
    if (!await isPathWithinAnyDir(resolved, loadedDirectories)) continue;
    // Removing a junction or folder link removes the link itself, which the person made on purpose.
    if (await isLink(resolved)) continue;
    try {
      await removeDir(resolved);
      removed.add(resolved);
    } catch (err) {
      if (EXPECTED_EMPTY_FOLDER_CLEANUP_ERRORS.has(err?.code)) continue;
      onWarn(`[batch-delete] Failed to remove empty folder ${resolved}: ${err?.message || err}`);
    }
  }

  return removed;
}

function thumbAbsolute(relPath, cacheRootDir) {
  if (!relPath || path.isAbsolute(relPath)) return relPath;
  return path.join(cacheRootDir, relPath);
}

function thumbRelative(absPath, cacheRootDir) {
  if (!absPath || !path.isAbsolute(absPath)) return absPath;
  const rel = path.relative(cacheRootDir, absPath);
  return rel.startsWith('..') ? absPath : rel;
}

function videoForDb(video, cacheRootDir) {
  return { ...video, thumbnails: video.thumbnails?.map((thumb) => thumbRelative(thumb, cacheRootDir)) ?? [] };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.floor(Math.log(bytes) / Math.log(1024));
  const value = bytes / Math.pow(1024, index);
  return `${value.toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}

function formatDuration(seconds) {
  if (seconds == null || seconds <= 0) return '--:--';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(remainingSeconds).padStart(2, '0')}`;
}

function summarizeMediaProbeError(err) {
  const raw = err?.message || String(err);
  const stripExtendedWindowsPrefix = (value) => String(value)
    .replace(/\\\\\?\\UNC\\/g, '\\\\')
    .replace(/\\\\\?\\/g, '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const finalLine = stripExtendedWindowsPrefix(lines[lines.length - 1] || raw);
  if (/no such file or directory/i.test(finalLine)) return `File not available to ffprobe: ${finalLine}`;
  if (/permission denied/i.test(finalLine)) return `Permission denied: ${finalLine}`;
  if (/invalid data found/i.test(finalLine)) return `Invalid media data: ${finalLine}`;
  return finalLine.slice(0, 500);
}

// A timeout says the drive was slow or busy, not that the file is unreadable, so the video is
// probed again on the next scan instead of being skipped as a recent failure.
/**
 * Whether a failed probe says something about the file itself, so it is stored and not retried soon.
 * A timeout means a slow drive, and a folder that cannot be reached right now (an offline subfolder of a
 * session opened from the cache, a dropped share) means the file was never read: neither is stored.
 */
async function shouldRememberMediaProbeFailure(err, folderPath, statPath = fs.promises.stat) {
  if (err?.code === 'ETIMEDOUT') return false;
  return statPath(folderPath).then((stats) => stats.isDirectory(), () => false);
}

function normalizeReportRoots(dirPaths) {
  return (Array.isArray(dirPaths) ? dirPaths : [dirPaths])
    .filter((dirPath) => typeof dirPath === 'string' && dirPath.length > 0)
    .map((dirPath) => path.resolve(dirPath));
}

async function listExistingMigrationTargets({ moves, pathExists }) {
  const conflicts = [];
  for (const move of Array.isArray(moves) ? moves : []) {
    if (!move?.source || !move?.target) continue;
    if (path.resolve(move.source) === path.resolve(move.target)) continue;
    if (!(await pathExists(move.source))) continue;
    if (await pathExists(move.target)) conflicts.push(move);
  }
  return conflicts;
}

function isServableVideoPath(filePath) {
  return SERVABLE_VIDEO_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function isAllowedExternalUrl(url, exactUrls, allowedHttpsHosts) {
  if (typeof url !== 'string') return false;
  if (exactUrls?.has(url)) return true;

  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:'
      && parsed.port === ''
      && parsed.username === ''
      && parsed.password === ''
      && allowedHttpsHosts?.has(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Filters candidate videos for duplicate or partial-clip comparison without running per-video
 * realpath checks on regular files, returning per-gate rejection counts and sample paths.
 */
async function selectComparableVideos({
  videos,
  loadedRoots,
  isKnownVideoRecord,
  scannedRealPathFor,
  stillLeadsToScannedFile,
}) {
  const input = Array.isArray(videos) ? videos : [];
  const roots = Array.from(loadedRoots ?? []).filter((dir) => typeof dir === 'string' && dir.length > 0);
  const safeVideos = [];
  // One file reached by two paths must never be paired with itself.
  const seenRealPaths = new Set();
  const counts = {
    invalidId: 0,
    unknownRecord: 0,
    outsideLoadedRoots: 0,
    linkTargetChanged: 0,
    duplicateRealPath: 0,
  };
  const samples = [];
  const recordReject = (gate, video) => {
    counts[gate] += 1;
    if (samples.length < 5) {
      samples.push({ gate, id: video?.id ?? null, path: video?.path ?? null });
    }
  };

  for (const video of input) {
    if (!video || !VALID_VIDEO_ID.test(String(video.id || ''))) {
      recordReject('invalidId', video);
      continue;
    }
    if (!isKnownVideoRecord(video)) {
      recordReject('unknownRecord', video);
      continue;
    }
    if (typeof video.path !== 'string' || video.path.length === 0 || !roots.some((root) => isFolderInsideSync(video.path, root))) {
      recordReject('outsideLoadedRoots', video);
      continue;
    }
    // A link pointed elsewhere since the scan would fingerprint a file nobody reviewed.
    if (!await stillLeadsToScannedFile(video.path)) {
      recordReject('linkTargetChanged', video);
      continue;
    }
    const realKey = pathKey(scannedRealPathFor?.(video.path) ?? video.path);
    if (seenRealPaths.has(realKey)) {
      counts.duplicateRealPath += 1;
      continue;
    }
    seenRealPaths.add(realKey);
    safeVideos.push(video);
  }

  const rejectedCount = counts.invalidId + counts.unknownRecord + counts.outsideLoadedRoots + counts.linkTargetChanged;
  return {
    videos: safeVideos,
    inputCount: input.length,
    rejectedCount,
    counts,
    samples,
  };
}

function buildComparableVideosRejectionError(inputCount, acceptedCount, counts) {
  const rejectedCount = counts.invalidId + counts.unknownRecord + counts.outsideLoadedRoots + counts.linkTargetChanged;
  if (rejectedCount > 0 && counts.linkTargetChanged === rejectedCount) {
    return 'Could not compare videos because linked files no longer match the scanned targets. Rescan the folder and try again.';
  }
  return `Could not compare videos: ${rejectedCount} of ${inputCount} videos did not pass session validation (${acceptedCount} accepted). Rescan the folder or check the log for details.`;
}

module.exports = {
  buildComparableVideosRejectionError,
  selectComparableVideos,
  shouldRememberMediaProbeFailure,
  canServeThumbPath,
  canServeVideoPath,
  canRevealInExplorerPath,
  filterLoadedDeletionPaths,
  filterValidCacheSaveVideos,
  isKnownLoadedFilePath,
  cacheRelevantSettingsChanged,
  createFileIdentity,
  detectCompatibility,
  escapeHtml,
  foldersLeavingWithRoot,
  formatBytes,
  formatDate,
  formatDuration,
  getDriveKeyForPath,
  getFilePathFromProtocolRequest,
  getRangeDetails,
  hasAnyCompatFormat,
  isFolderInsideSync,
  isAllowedExternalUrl,
  isPathWithinDir,
  isSameFolderSync,
  isServableVideoPath,
  isSqliteCorruptionError,
  listExistingMigrationTargets,
  listMissingDescendantCacheFolders,
  checkFileIdentityAtPath,
  matchesFileIdentityAtPath,
  mergeScannedVideoWithCache,
  normalizeReportRoots,
  normalizeReviewStateChanges,
  normalizeTagList,
  removeEmptyDeletedVideoFolders,
  resolveRealPath,
  resolveRealPathViaLinks,
  selectFollowedLinksForFolder,
  summarizeMediaProbeError,
  thumbAbsolute,
  thumbRelative,
  updateFollowedLinksForScan,
  videoForDb,
};
