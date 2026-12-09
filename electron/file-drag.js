// @ts-check
const nodeFs = require('node:fs');
const path = require('node:path');
const { pathKey } = require('./path-key');

const FALLBACK_ICON_SIZE = 32;
/** @type {WeakMap<object, any>} */
const fallbackIconCache = new WeakMap();

/**
 * @param {string} targetPath
 * @param {string} rootPath
 */
function isSameOrInside(targetPath, rootPath) {
  const relative = path.relative(pathKey(rootPath), pathKey(targetPath));
  return relative === '' || (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/**
 * Synchronous containment check for a resolved file path against a loaded root and optional
 * followed links. Keeps startDrag on the same event-loop turn as the OS drag gesture.
 *
 * @param {string} candidate
 * @param {string} resolvedBase
 * @param {string} realBase
 * @param {Map<string, string> | null} followedLinks
 * @param {string} realPath
 */
function isPathWithinDirSync(candidate, resolvedBase, realBase, followedLinks, realPath) {
  const resolved = path.resolve(candidate);
  if (!isSameOrInside(resolved, resolvedBase)) return false;
  if (isSameOrInside(realPath, realBase)) return true;
  if (!followedLinks) return false;
  for (const [link, target] of followedLinks) {
    if (isSameOrInside(resolved, path.resolve(link)) && isSameOrInside(realPath, path.resolve(target))) {
      return true;
    }
  }
  return false;
}

/**
 * @param {Iterable<string> | null | undefined} dirs
 * @param {{ realpathSync: (p: string) => string }} fs
 */
function precomputeRoots(dirs, fs) {
  /** @type {Array<{ resolvedBase: string, realBase: string }>} */
  const roots = [];
  if (!dirs) return roots;
  for (const dirPath of dirs) {
    if (typeof dirPath !== 'string' || !dirPath) continue;
    const resolvedBase = path.resolve(dirPath);
    let realBase = resolvedBase;
    try {
      realBase = fs.realpathSync(dirPath);
    } catch {
      realBase = resolvedBase;
    }
    roots.push({ resolvedBase, realBase });
  }
  return roots;
}

/**
 * @typedef {{
 *   rootCount: () => number,
 *   loadedRoots: () => Set<string>,
 *   followedLinks: () => Map<string, string>,
 *   isKnownPath: (filePath: string) => boolean,
 *   scannedRealPathFor: (filePath: string) => string | undefined,
 * }} DragLibraryRegistry
 */

/**
 * Filters `filePaths` down to existing regular files that belong to the active scanned session.
 *
 * @param {unknown} filePaths
 * @param {{
 *   libraryRegistry: DragLibraryRegistry,
 *   fs?: { realpathSync: (p: string) => string, statSync: (p: string) => { isFile: () => boolean } }
 * }} deps
 * @returns {string[]}
 */
function resolveValidDragPaths(filePaths, { libraryRegistry, fs = nodeFs }) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) return [];
  if (!libraryRegistry || libraryRegistry.rootCount() === 0) return [];

  const rootEntries = precomputeRoots(libraryRegistry.loadedRoots(), fs);
  if (rootEntries.length === 0) return [];

  const followedLinks = libraryRegistry.followedLinks();
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const validPaths = [];

  for (const filePath of filePaths) {
    if (typeof filePath !== 'string' || filePath.length === 0) continue;
    const key = pathKey(filePath);
    if (seen.has(key)) continue;
    seen.add(key);

    if (!libraryRegistry.isKnownPath(filePath)) continue;

    /** @type {string} */
    let realPath;
    try {
      realPath = fs.realpathSync(filePath);
      if (!fs.statSync(realPath).isFile()) continue;
    } catch {
      continue;
    }

    const scannedRealPath = libraryRegistry.scannedRealPathFor(filePath);
    if (scannedRealPath && pathKey(realPath) !== pathKey(scannedRealPath)) continue;

    const insideLoadedRoot = rootEntries.some(({ resolvedBase, realBase }) =>
      isPathWithinDirSync(filePath, resolvedBase, realBase, followedLinks, realPath));
    if (!insideLoadedRoot) continue;

    validPaths.push(filePath);
  }

  return validPaths;
}

/**
 * Builds an opaque monochrome 32x32 bitmap so RGBA (macOS) and BGRA (Windows/Linux) are identical
 * and macOS never rejects an empty drag image.
 *
 * @param {{ createFromBitmap: (buf: Buffer, opts: { width: number, height: number }) => any }} nativeImage
 */
function getFallbackDragIcon(nativeImage) {
  const cached = fallbackIconCache.get(nativeImage);
  if (cached) return cached;

  const size = FALLBACK_ICON_SIZE;
  const buffer = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let shade = 38;
      if (x < 2 || x >= size - 2 || y < 2 || y >= size - 2) {
        shade = 168;
      } else if (x >= 11 && x <= 22) {
        const halfHeight = ((22 - x) / 11) * 7;
        if (Math.abs(y - 15.5) <= halfHeight) {
          shade = 230;
        }
      }
      const offset = (y * size + x) * 4;
      buffer[offset] = shade;
      buffer[offset + 1] = shade;
      buffer[offset + 2] = shade;
      buffer[offset + 3] = 255;
    }
  }

  const icon = nativeImage.createFromBitmap(buffer, { width: size, height: size });
  fallbackIconCache.set(nativeImage, icon);
  return icon;
}

/**
 * Resolves a validated thumbnail drag icon or falls back to a built-in bitmap icon.
 *
 * @param {unknown} thumbnailPath
 * @param {{
 *   activeCacheRoots: Iterable<string> | null | undefined,
 *   nativeImage: {
 *     createFromPath: (p: string) => { isEmpty: () => boolean, resize: (opts: { width: number }) => any },
 *     createFromBitmap: (buf: Buffer, opts: { width: number, height: number }) => any
 *   },
 *   fs?: { realpathSync: (p: string) => string, statSync: (p: string) => { isFile: () => boolean } }
 * }} deps
 */
function resolveDragIcon(thumbnailPath, { activeCacheRoots, nativeImage, fs = nodeFs }) {
  if (typeof thumbnailPath === 'string' && thumbnailPath.toLowerCase().endsWith('.jpg') && activeCacheRoots) {
    const cacheRoots = precomputeRoots(activeCacheRoots, fs);
    if (cacheRoots.length > 0) {
      try {
        const realThumbPath = fs.realpathSync(thumbnailPath);
        const insideCache = cacheRoots.some(({ resolvedBase, realBase }) =>
          isPathWithinDirSync(thumbnailPath, resolvedBase, realBase, null, realThumbPath));
        if (insideCache && fs.statSync(realThumbPath).isFile()) {
          const img = nativeImage.createFromPath(realThumbPath);
          if (img && !img.isEmpty()) {
            return img.resize({ width: 96 });
          }
        }
      } catch {
        // Fall back to generated bitmap icon when the thumbnail is missing or unreadable.
      }
    }
  }

  return getFallbackDragIcon(nativeImage);
}

/**
 * Initiates an OS file drag from the renderer's `dragstart` turn.
 *
 * @param {{ isDestroyed?: () => boolean, startDrag: (item: { file: string, files?: string[], icon: any }) => void } | null | undefined} sender
 * @param {{ filePaths?: unknown, thumbnailPath?: unknown } | null | undefined} payload
 * @param {{
 *   libraryRegistry: DragLibraryRegistry,
 *   activeCacheRoots: Iterable<string> | null | undefined,
 *   nativeImage: {
 *     createFromPath: (p: string) => { isEmpty: () => boolean, resize: (opts: { width: number }) => any },
 *     createFromBitmap: (buf: Buffer, opts: { width: number, height: number }) => any
 *   },
 *   fs?: { realpathSync: (p: string) => string, statSync: (p: string) => { isFile: () => boolean } },
 *   log?: { warn?: (...args: any[]) => void }
 * }} deps
 * @returns {boolean}
 */
function startFileDrag(sender, payload, { libraryRegistry, activeCacheRoots, nativeImage, fs = nodeFs, log = console }) {
  if (!sender || sender.isDestroyed?.()) return false;
  const validPaths = resolveValidDragPaths(payload?.filePaths, { libraryRegistry, fs });
  if (validPaths.length === 0) return false;

  const icon = resolveDragIcon(payload?.thumbnailPath, { activeCacheRoots, nativeImage, fs });
  try {
    sender.startDrag({ file: validPaths[0], files: validPaths, icon });
    return true;
  } catch (error) {
    log?.warn?.('[file-drag] Could not start file drag:', error);
    return false;
  }
}

module.exports = {
  resolveValidDragPaths,
  resolveDragIcon,
  startFileDrag,
};
