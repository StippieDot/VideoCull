const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { createFileIdentity, resolveRealPath } = require('./main-helpers');
const { pathKey } = require('./path-key');

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.flv', '.m4v', '.ts', '.mts', '.mpg', '.mpeg',
  '.asf', '.m2ts', '.divx', '.ogv', '.3gp', '.3g2', '.mxf', '.dv',
]);
const SCAN_PROGRESS_BATCH_SIZE = 25;
const SCAN_FILE_STAT_BATCH_SIZE = 8;
// Our own cache folders, plus source and dependency folders that are never a video library.
const IGNORED_DIRECTORIES = new Set(['.video-cull-thumbs', '.videocull', '.video-cull-cache.json', '.git', 'node_modules']);
const SOURCE_CODE_EXTENSION = /\.(?:ts|mts)$/i;
const SOURCE_CODE_SAMPLE_SIZE = 8192;

function isVideoFile(filename) {
  return VIDEO_EXTENSIONS.has(path.extname(filename).toLowerCase());
}

function shouldIgnoreDirectory(name) {
  const normalizedName = name.toLowerCase();
  return IGNORED_DIRECTORIES.has(normalizedName) || (
    process.platform === 'darwin' && path.extname(normalizedName) === '.app'
  );
}

// MPEG transport streams share these extensions with TypeScript, so only omit files that look like source code.
async function isTypeScriptSource(filePath) {
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const sample = Buffer.alloc(SOURCE_CODE_SAMPLE_SIZE);
    const { bytesRead } = await handle.read(sample, 0, sample.length, 0);
    if (bytesRead === 0) return false;
    let source;
    try {
      source = new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, bytesRead));
    } catch {
      return false;
    }
    return !source.includes('\0') && /\b(?:import|export|interface|type|declare|const|let|function|class)\b/.test(source);
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

// On drives without Mac file attributes (exFAT, FAT32, many network shares) macOS stores those of "clip.mp4"
// in a small file named "._clip.mp4". Checked by content too, so a real video with such a name stays.
const APPLE_DOUBLE_MAGIC = 0x00051607;

async function isAppleDoubleFile(filePath) {
  let handle;
  try {
    handle = await fs.open(filePath, 'r');
    const magic = Buffer.alloc(4);
    const { bytesRead } = await handle.read(magic, 0, 4, 0);
    return bytesRead === 4 && magic.readUInt32BE(0) === APPLE_DOUBLE_MAGIC;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

function makeVideoId(filePath, sizeBytes) {
  return crypto.createHash('md5').update(`${filePath}:${sizeBytes}`).digest('hex').slice(0, 16);
}

function makeDuplicateHash(sizeBytes, durationSecs) {
  // Coarse duplicate detection: same file size implies likely duplicate
  return crypto.createHash('md5').update(`${sizeBytes}`).digest('hex').slice(0, 12);
}

function createProgressReporter(onProgress) {
  let lastReportedFound = 0;
  let pendingProgress = null;

  return {
    report(found, currentFile) {
      if (!onProgress) return;
      pendingProgress = { found, currentFile };
      if (found === 1 || found - lastReportedFound >= SCAN_PROGRESS_BATCH_SIZE) {
        onProgress(pendingProgress);
        lastReportedFound = found;
        pendingProgress = null;
      }
    },
    flush() {
      if (!onProgress || !pendingProgress) return;
      if (pendingProgress.found === lastReportedFound) return;
      onProgress(pendingProgress);
      lastReportedFound = pendingProgress.found;
      pendingProgress = null;
    },
  };
}

async function statVideoEntries(entries, statPath = fs.stat) {
  const results = new Array(entries.length).fill(null);

  for (let start = 0; start < entries.length; start += SCAN_FILE_STAT_BATCH_SIZE) {
    const batch = entries.slice(start, start + SCAN_FILE_STAT_BATCH_SIZE);
    const batchResults = await Promise.all(batch.map(async ({ entryName, fullPath, realPath = fullPath }) => {
      try {
        const stat = await statPath(fullPath);
        return {
          id: makeVideoId(fullPath, stat.size),
          filename: entryName,
          path: fullPath,
          // The file itself when `path` goes through a link or junction; delete acts on this.
          realPath,
          sizeBytes: stat.size,
          date: stat.mtimeMs,
          fileIdentity: createFileIdentity(stat),
          durationSecs: null,
          duplicateHash: makeDuplicateHash(stat.size, null),
          status: 'pending',
          thumbnails: [],
          rating: 0,
          favorite: false,
          compatible: true,
          videoCodec: null,
          audioCodec: null,
          containerFormat: null,
          width: null,
          height: null,
          fps: null,
        };
      } catch {
        return null;
      }
    }));

    for (let i = 0; i < batchResults.length; i += 1) {
      results[start + i] = batchResults[i];
    }
  }

  return results;
}

/**
 * Recursively walk a directory and collect video file info.
 * @param {string} dirPath - Root directory to scan.
 * @param {boolean} includeSubfolders - Whether to recurse into subdirectories.
 * @param {function} onProgress - Callback with { found, current, currentFile }.
 * @param {{ followLinks?: boolean, beforeRead?: () => Promise<void> }} [options] - `followLinks` (default off)
 *   walks symbolic links and junctions, including ones whose target is outside `dirPath`. `beforeRead` is
 *   awaited before each folder listing and each batch of file stats (it holds the walk while a video plays).
 * @returns {Promise<Array>|Promise<{ videos: Array, visitedDirs: Array<string>, incompleteDirs: Array<string>, skippedDirs: Array<string>, followedLinks: Array<{ link: string, target: string }> }>} - Scan results.
 */
async function scanDirectory(dirPath, includeSubfolders, onProgress, options = {}) {
  const videos = [];
  const visitedDirs = options.includeVisitedDirs ? [] : null;
  const readDir = typeof options.readdir === 'function' ? options.readdir : fs.readdir;
  const statPath = typeof options.statPath === 'function' ? options.statPath : fs.stat;
  const followLinks = options.followLinks === true;
  // Every folder and video is listed once, by its real path: this stops link loops, and a video
  // reached twice would otherwise be paired with itself as a duplicate and deleted as the "copy".
  const walkedRealDirs = new Set();
  const seenRealFiles = new Set();
  // The links this scan followed (path as shown -> real target); only these are trusted outside `dirPath`.
  const followedLinks = new Map();
  const summary = {
    skippedDirectoryCount: 0,
    skippedDirectorySamples: [],
    skippedFileCount: 0,
    skippedFileSamples: [],
  };
  // Folders where a file could not be read: their cache rows must not be pruned as missing.
  const incompleteDirs = new Set();
  // Folders that could not be listed at all (offline share, unmounted drive, no access): their cached
  // videos are kept and shown as offline rather than treated as deleted.
  const skippedDirs = [];
  const assertNotCancelled = typeof options.assertNotCancelled === 'function'
    ? options.assertNotCancelled
    : () => {};
  const beforeRead = typeof options.beforeRead === 'function' ? options.beforeRead : async () => {};
  let found = 0;
  const progressReporter = createProgressReporter(onProgress);

  const skipFile = (filePath, reason) => {
    summary.skippedFileCount += 1;
    if (summary.skippedFileSamples.length < 5) summary.skippedFileSamples.push(reason ? { path: filePath, reason } : { path: filePath });
  };

  async function walk(currentDir, realDir) {
    assertNotCancelled();
    const realDirKey = pathKey(realDir);
    if (walkedRealDirs.has(realDirKey)) return;
    walkedRealDirs.add(realDirKey);
    let entries;
    await beforeRead();
    try {
      entries = await readDir(currentDir, { withFileTypes: true });
    } catch (err) {
      summary.skippedDirectoryCount += 1;
      skippedDirs.push(currentDir);
      if (summary.skippedDirectorySamples.length < 5) {
        summary.skippedDirectorySamples.push({
          path: currentDir,
          reason: err?.code || err?.message || 'unknown',
        });
      }
      return; // Skip inaccessible directories
    }
    assertNotCancelled();
    visitedDirs?.push(currentDir);

    let pendingVideoEntries = [];
    const flushPendingVideoEntries = async () => {
      assertNotCancelled();
      if (pendingVideoEntries.length === 0) return;
      const pending = pendingVideoEntries;
      pendingVideoEntries = [];
      const isNoVideo = await Promise.all(pending.map(async ({ entryName, fullPath }) => (
        (entryName.startsWith('._') && await isAppleDoubleFile(fullPath))
        || (SOURCE_CODE_EXTENSION.test(entryName) && await isTypeScriptSource(fullPath))
      )));
      const batch = pending.filter((_, index) => !isNoVideo[index]);
      await beforeRead();
      const scannedVideos = await statVideoEntries(batch, options.statPath);
      assertNotCancelled();
      for (let i = 0; i < scannedVideos.length; i += 1) {
        const video = scannedVideos[i];
        if (!video) {
          incompleteDirs.add(currentDir);
          skipFile(batch[i].fullPath);
          continue;
        }
        found += 1;
        videos.push(video);
        progressReporter.report(found, batch[i].entryName);
      }
    };

    for (const entry of entries) {
      assertNotCancelled();
      const fullPath = path.join(currentDir, entry.name);
      let isDirectory = entry.isDirectory();
      let isFile = entry.isFile();
      let realPath = path.join(realDir, entry.name);

      // Junctions and symbolic links are only `isSymbolicLink()`; the target decides folder or file.
      // Every link is checked, so one that points at nothing is reported even when it would not be scanned.
      const isSymbolicLink = entry.isSymbolicLink?.();
      if (isSymbolicLink) {
        if (!followLinks) continue;
        try {
          const stat = await statPath(fullPath);
          realPath = await resolveRealPath(fullPath);
          isDirectory = stat.isDirectory();
          isFile = stat.isFile();
        } catch {
          incompleteDirs.add(currentDir);
          skipFile(fullPath, 'broken-link');
          continue;
        }
      }

      if (isDirectory && shouldIgnoreDirectory(entry.name)) continue;
      if (isSymbolicLink && ((isDirectory && includeSubfolders) || (isFile && isVideoFile(entry.name)))) {
        followedLinks.set(fullPath, realPath);
      }

      if (isDirectory && includeSubfolders) {
        await flushPendingVideoEntries();
        assertNotCancelled();
        await walk(fullPath, realPath);
      } else if (isFile && isVideoFile(entry.name)) {
        const realFileKey = pathKey(realPath);
        if (seenRealFiles.has(realFileKey)) continue;
        seenRealFiles.add(realFileKey);
        pendingVideoEntries.push({ entryName: entry.name, fullPath, realPath });
        if (pendingVideoEntries.length >= SCAN_FILE_STAT_BATCH_SIZE) {
          await flushPendingVideoEntries();
        }
      }
    }

    await flushPendingVideoEntries();
  }

  assertNotCancelled();
  const realRoot = await resolveRealPath(dirPath).catch(() => path.resolve(dirPath));
  await walk(dirPath, realRoot);
  assertNotCancelled();
  progressReporter.flush();
  return visitedDirs
    ? { videos, visitedDirs, incompleteDirs: Array.from(incompleteDirs), skippedDirs, summary, followedLinks: Array.from(followedLinks, ([link, target]) => ({ link, target })) }
    : videos;
}

module.exports = {
  scanDirectory,
  __test__: {
    createProgressReporter,
    isTypeScriptSource,
    statVideoEntries,
    SCAN_FILE_STAT_BATCH_SIZE,
  },
};
