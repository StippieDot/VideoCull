const path = require('path');
const { pathKey } = require('./path-key');
const fs = require('fs/promises');
const fsSync = require('fs');
const crypto = require('crypto');
const os = require('os');
const log = require('./logger');
const perfMetrics = require('./perf-metrics');
const { createCacheConnectionManager } = require('./cache-connection-manager');
const { isSqliteCorruptionError } = require('./main-helpers');

// better-sqlite3 is a native module unpacked from asar — require it directly.
let Database = null;
let connectionManager = null;

function getDatabaseConstructor() {
  Database ??= require('better-sqlite3');
  return Database;
}

function getConnectionManager() {
  connectionManager ??= createCacheConnectionManager();
  return connectionManager;
}

const OLD_CACHE_FILE = '.video-cull-cache.json';
const MAX_SQLITE_DB_PATH_LENGTH = 240;
const MAX_CACHE_KEY_LENGTH = 96;

function thumbnailIndex(filePath) {
  const basename = path.basename(filePath);
  const match = basename.match(/thumb[_-]?(\d+)/i);
  return match ? Number(match[1]) : null;
}

function compareThumbnailPaths(a, b) {
  const aIndex = thumbnailIndex(a);
  const bIndex = thumbnailIndex(b);
  if (aIndex !== null && bIndex !== null && aIndex !== bIndex) {
    return aIndex - bIndex;
  }
  return path.basename(a).localeCompare(path.basename(b), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

function orderedThumbnails(thumbnails) {
  return Array.isArray(thumbnails) ? [...thumbnails].sort(compareThumbnailPaths) : [];
}

// Pairs each thumbnail path with the time it was taken (null when unknown), in slot order.
function orderedThumbnailFrames(thumbnails, seekSecs) {
  const frames = (Array.isArray(thumbnails) ? thumbnails : []).map((filePath, i) => ({
    path: filePath,
    seekSecs: Number.isFinite(seekSecs?.[i]) ? seekSecs[i] : null,
  }));
  return frames.sort((a, b) => compareThumbnailPaths(a.path, b.path));
}

function sameThumbnailFrames(rows, frames, compareTimes) {
  if (rows.length !== frames.length) return false;
  return frames.every((frame, i) => (
    rows[i].file_path === frame.path && (!compareTimes || (rows[i].seek_secs ?? null) === frame.seekSecs)
  ));
}

// A save that carries no times (a renderer cache save) must not erase the stored ones: seekSecs is
// undefined for it, so only paths are compared and written as unknown when they changed.
function writeThumbnailRowsIfChanged(selectThumbs, deleteThumbs, insertThumb, videoId, thumbnails, seekSecs) {
  const frames = orderedThumbnailFrames(thumbnails, seekSecs);
  const existing = selectThumbs.all(videoId);
  if (sameThumbnailFrames(existing, frames, Array.isArray(seekSecs))) {
    return { thumbnailRowsWritten: 0, thumbnailRowsSkipped: frames.length };
  }

  deleteThumbs.run(videoId);
  for (let i = 0; i < frames.length; i++) {
    insertThumb.run(videoId, i, frames[i].path, frames[i].seekSecs);
  }
  return { thumbnailRowsWritten: frames.length, thumbnailRowsSkipped: 0 };
}

function parseBookmarks(rawBookmarks, videoId) {
  if (!rawBookmarks) return [];
  try {
    const parsed = JSON.parse(rawBookmarks);
    return Array.isArray(parsed) ? parsed.filter((value) => Number.isFinite(value)) : [];
  } catch {
    log.warn(`[cache] Ignoring corrupt bookmarks for video ${videoId}`);
    return [];
  }
}

// ── Path helpers ──────────────────────────────────────────────────────────

/**
 * Convert an absolute folder path to a safe SQLite DB filename.
 * e.g. "C:\Users\Example\Videos\Footage" -> "C_Users_Example_Videos_Footage.db"
 */
function sanitizePathForFilename(folderPath) {
  return folderPath
    .replace(/:/g, '')             // remove drive colon
    .replace(/[/\\]+/g, '_')       // separators → _
    .replace(/[^a-zA-Z0-9_.-]/g, '_') // anything else → _
    .replace(/_+/g, '_')           // collapse consecutive _
    .replace(/^_|_$/g, '');        // trim leading/trailing _
}

function normalizePathForCacheKey(folderPath) {
  return pathKey(folderPath);
}

function pathHashForFilename(folderPath) {
  return crypto
    .createHash('sha256')
    .update(normalizePathForCacheKey(folderPath))
    .digest('hex')
    .slice(0, 12);
}

function cacheKeyForFolder(folderPath) {
  const legacyKey = sanitizePathForFilename(folderPath) || 'root';
  return `${legacyKey}-${pathHashForFilename(folderPath)}`;
}

function boundedCacheKeyForFolder(folderPath) {
  const legacyKey = sanitizePathForFilename(folderPath) || 'root';
  const suffix = `-${pathHashForFilename(folderPath)}`;
  const prefix = legacyKey.slice(0, MAX_CACHE_KEY_LENGTH - suffix.length);
  return `${prefix}${suffix}`;
}

/**
 * Returns the absolute path to the SQLite DB file for a given folder.
 * All cache reads/writes must go through this function.
 * cacheRootDir — the parent cache directory (e.g. %APPDATA%\VideoCull\video-cache).
 * In P3, this will gain a `mode` parameter for per-drive vs centralised.
 */
// Where macOS and Linux mount external and network drives. shortcut: Debian-style /media/<drive>
// without a user folder maps one level too deep; read /proc/mounts if that matters.
const POSIX_VOLUME_ROOT = /^(\/Volumes\/[^/]+|\/(?:run\/)?media\/[^/]+\/[^/]+|\/mnt\/[^/]+)/;

function getDriveKey(folderPath) {
  const resolved = path.resolve(folderPath);
  if (process.platform !== 'win32') return resolved.match(POSIX_VOLUME_ROOT)?.[1] ?? '/';
  return path.parse(resolved).root.replace(/[\\/]$/, '').toUpperCase();
}

function getDefaultPerDriveRoot(folderPath, username) {
  const parsed = path.parse(path.resolve(folderPath));
  const driveRoot = parsed.root;
  if (process.platform !== 'win32') {
    // The system disk's root is read-only on macOS and root-owned on Linux, so its cache goes home.
    const volume = path.resolve(folderPath).match(POSIX_VOLUME_ROOT)?.[1];
    return path.join(volume ?? os.homedir(), '.videocull', 'cache');
  }

  const userRoot = path.join(driveRoot, 'Users', username || '');
  if (username && fsSync.existsSync(userRoot)) {
    return path.join(userRoot, '.videocull', 'cache');
  }
  return path.join(driveRoot, '.videocull', 'cache');
}

function normalizeCacheOptions(cacheOptions) {
  if (typeof cacheOptions === 'string') {
    return {
      mode: 'centralised',
      defaultCentralRoot: cacheOptions,
      centralCachePath: null,
      perDriveCachePaths: {},
      username: '',
    };
  }
  return {
    mode: cacheOptions?.mode || cacheOptions?.cacheLocation || 'centralised',
    defaultCentralRoot: cacheOptions?.defaultCentralRoot,
    centralCachePath: cacheOptions?.centralCachePath || null,
    perDriveCachePaths: cacheOptions?.perDriveCachePaths || {},
    username: cacheOptions?.username || '',
  };
}

function resolveCachePaths(folderPath, cacheOptions) {
  const options = normalizeCacheOptions(cacheOptions);
  const legacyFolderKey = sanitizePathForFilename(folderPath) || 'root';
  const verboseFolderKey = cacheKeyForFolder(folderPath);
  const mode = options.mode;

  if (mode === 'distributed') {
    const cacheRootDir = path.join(folderPath, '.videocull');
    return {
      mode,
      folderKey: verboseFolderKey,
      legacyFolderKey,
      cacheRootDir,
      dbPath: path.join(cacheRootDir, 'cache.db'),
      thumbRootDir: path.join(cacheRootDir, 'thumbs'),
      legacyDbPath: path.join(cacheRootDir, 'cache.db'),
      legacyThumbRootDir: path.join(cacheRootDir, 'thumbs'),
    };
  }

  let cacheRootDir;
  if (mode === 'per-drive') {
    const driveKey = getDriveKey(folderPath);
    cacheRootDir = options.perDriveCachePaths[driveKey] || getDefaultPerDriveRoot(folderPath, options.username);
  } else {
    cacheRootDir = options.centralCachePath || options.defaultCentralRoot;
  }

  const folderKey = boundedCacheKeyForFolder(folderPath);
  const dbPath = path.join(cacheRootDir, `${folderKey}.db`);
  if (dbPath.length > MAX_SQLITE_DB_PATH_LENGTH) {
    throw new Error(`Cache location is too long for SQLite: ${cacheRootDir}`);
  }
  const legacyDbPaths = [verboseFolderKey, legacyFolderKey]
    .filter((key, index, keys) => key !== folderKey && keys.indexOf(key) === index)
    .map((key) => path.join(cacheRootDir, `${key}.db`));
  return {
    mode,
    folderKey,
    legacyFolderKey,
    cacheRootDir,
    dbPath,
    thumbRootDir: path.join(cacheRootDir, 'thumbs', folderKey),
    legacyDbPath: path.join(cacheRootDir, `${legacyFolderKey}.db`),
    legacyDbPaths,
    legacyThumbRootDir: path.join(cacheRootDir, 'thumbs', legacyFolderKey),
  };
}

function resolveCachePath(folderPath, cacheOptions) {
  return resolveCachePaths(folderPath, cacheOptions).dbPath;
}

async function copyIfExists(source, target) {
  try {
    await fs.copyFile(source, target, fsSync.constants.COPYFILE_EXCL);
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'EEXIST') return false;
    throw err;
  }
}

async function migrateLegacyCacheKeyIfNeeded(cachePaths) {
  if (!cachePaths || cachePaths.mode === 'distributed' || fsSync.existsSync(cachePaths.dbPath)) {
    return false;
  }

  const candidates = Array.isArray(cachePaths.legacyDbPaths)
    ? cachePaths.legacyDbPaths
    : [cachePaths.legacyDbPath].filter(Boolean);
  const sourceDbPath = candidates.find((candidate) => (
    candidate !== cachePaths.dbPath && fsSync.existsSync(candidate)
  ));
  if (!sourceDbPath) return false;

  await fs.mkdir(path.dirname(cachePaths.dbPath), { recursive: true });
  const copied = await copyIfExists(sourceDbPath, cachePaths.dbPath);
  if (!copied) return false;

  for (const ext of ['-wal', '-shm']) {
    await copyIfExists(sourceDbPath + ext, cachePaths.dbPath + ext);
  }
  // Keep legacy DBs and thumbnail roots. Copied rows can still reference thumbnails
  // beneath the old root, and retaining the source avoids destructive cleanup.
  return true;
}

// ── Schema ────────────────────────────────────────────────────────────────

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS videos (
    id                TEXT PRIMARY KEY,
    filename          TEXT NOT NULL,
    path              TEXT UNIQUE NOT NULL,
    size_bytes        INTEGER,
    file_date         INTEGER,
    metadata_date     INTEGER,
    metadata_checked_at INTEGER,
    metadata_version  INTEGER,
    metadata_failed_at INTEGER,
    metadata_failure_reason TEXT,
    duration_secs     REAL,
    fps               REAL,
    duplicate_hash    TEXT,
    status            TEXT DEFAULT 'pending',
    rating            INTEGER DEFAULT 0,
    favorite          INTEGER DEFAULT 0,
    compatible        INTEGER DEFAULT 1,
    video_codec       TEXT,
    audio_codec       TEXT,
    video_bitrate     INTEGER,
    audio_bitrate     INTEGER,
    total_bitrate     INTEGER,
    container_format  TEXT,
    width             INTEGER,
    height            INTEGER,
    file_signature_quick TEXT,
    file_signature_full  TEXT,
    signature_updated_at INTEGER,
    fingerprint_failed_at INTEGER,
    fingerprint_failure_key TEXT,
    bookmarks         TEXT,
    os_thumbnail_path TEXT,
    updated_at        INTEGER
  );

  -- Tags: the definitions this folder uses (a copy of the vocabulary in settings, kept so tags found in a
  -- folder can be offered back) and which videos carry them.
  CREATE TABLE IF NOT EXISTS tags (
    id    TEXT PRIMARY KEY,
    name  TEXT NOT NULL,
    color TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS video_tags (
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    tag_id   TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (video_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS thumbnails (
    video_id  TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    idx       INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    seek_secs REAL,
    PRIMARY KEY (video_id, idx)
  );

  CREATE TABLE IF NOT EXISTS video_fingerprints (
    video_id         TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    sample_index     INTEGER NOT NULL,
    timestamp_secs   REAL NOT NULL,
    phash_hex        TEXT NOT NULL,
    flipped_phash_hex TEXT,
    gray_bytes       BLOB NOT NULL,
    frame_dark_ratio REAL,
    fingerprint_key  TEXT,
    sample_state     TEXT,
    luma_range       INTEGER,
    border_ltrb      TEXT,
    crop_phash_hex   TEXT,
    crop_flipped_phash_hex TEXT,
    crop_gray_bytes  BLOB,
    created_at       INTEGER,
    updated_at       INTEGER,
    PRIMARY KEY (video_id, sample_index)
  );

  -- Frames around each sample time, read to double-check near misses. state 'failed' records a video
  -- that gave no frames, so it is not read again until failed extractions are retried.
  CREATE TABLE IF NOT EXISTS video_bursts (
    video_id    TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
    burst_key   TEXT NOT NULL,
    state       TEXT NOT NULL,
    frames_json TEXT,
    created_at  INTEGER
  );

  -- The sound of each video as words, for finding partial clips. state is ok, noAudio, silent,
  -- repetitive or failed; only ok rows hold words.
  CREATE TABLE IF NOT EXISTS video_audio_fingerprints (
    video_id   TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
    audio_key  TEXT NOT NULL,
    state      TEXT NOT NULL,
    words      BLOB,
    word_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER
  );

  -- The same for Visual similarity: the gray frames around each sample time.
  CREATE TABLE IF NOT EXISTS video_gray_bursts (
    video_id    TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
    burst_key   TEXT NOT NULL,
    state       TEXT NOT NULL,
    frames_json TEXT,
    created_at  INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_videos_status ON videos(status);
  CREATE INDEX IF NOT EXISTS idx_videos_duplicate_hash ON videos(duplicate_hash);
  CREATE INDEX IF NOT EXISTS idx_videos_metadata_date ON videos(metadata_date);
  CREATE INDEX IF NOT EXISTS idx_video_fingerprints_video ON video_fingerprints(video_id);
`;

const VIDEO_SCHEMA_COLUMNS = {
  size_bytes: 'INTEGER',
  file_date: 'INTEGER',
  metadata_date: 'INTEGER',
  metadata_checked_at: 'INTEGER',
  metadata_version: 'INTEGER',
  metadata_failed_at: 'INTEGER',
  metadata_failure_reason: 'TEXT',
  duration_secs: 'REAL',
  fps: 'REAL',
  duplicate_hash: 'TEXT',
  status: "TEXT DEFAULT 'pending'",
  rating: 'INTEGER DEFAULT 0',
  favorite: 'INTEGER DEFAULT 0',
  compatible: 'INTEGER DEFAULT 1',
  video_codec: 'TEXT',
  audio_codec: 'TEXT',
  video_bitrate: 'INTEGER',
  audio_bitrate: 'INTEGER',
  total_bitrate: 'INTEGER',
  container_format: 'TEXT',
  width: 'INTEGER',
  height: 'INTEGER',
  file_signature_quick: 'TEXT',
  file_signature_full: 'TEXT',
  signature_updated_at: 'INTEGER',
  fingerprint_failed_at: 'INTEGER',
  fingerprint_failure_key: 'TEXT',
  bookmarks: 'TEXT',
  os_thumbnail_path: 'TEXT',
  // NULL = legacy thumbnails (no stored times); see THUMB_GENERATIONS in processor.js.
  thumb_generation: 'TEXT',
  updated_at: 'INTEGER',
};

const FINGERPRINT_SCHEMA_COLUMNS = {
  flipped_phash_hex: 'TEXT',
  fingerprint_key: 'TEXT',
  // NULL for a decoded sample, 'unreadable' for a position FFmpeg returned no frame for.
  sample_state: 'TEXT',
  // Highest minus lowest luma of the compared frame.
  luma_range: 'INTEGER',
  // Black bars found for the video as "left,top,right,bottom" in 64ths, with the hashes and frame of
  // the picture inside them. NULL when the video has no bars.
  border_ltrb: 'TEXT',
  crop_phash_hex: 'TEXT',
  crop_flipped_phash_hex: 'TEXT',
  crop_gray_bytes: 'BLOB',
};

// ── DB lifecycle ──────────────────────────────────────────────────────────

/**
 * Open (or reuse) the SQLite database for a folder.
 * Creates the cache directory and schema if they don't exist.
 * cacheRootDir — computed by main.js from app.getPath('userData').
 * Returns the open Database instance.
 */
function openPhysicalDb(folderPath, cacheOptions) {
  const dbPath = resolveCachePath(folderPath, cacheOptions);
  fsSync.mkdirSync(path.dirname(dbPath), { recursive: true });
  const DatabaseConstructor = getDatabaseConstructor();
  const db = new DatabaseConstructor(dbPath);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    db.exec(SCHEMA);
    ensureVideoSchemaColumns(db);
    ensureFingerprintSchemaColumns(db);
    ensureThumbnailSchemaColumns(db);
  } catch (err) {
    try { db.close(); } catch { /* best effort */ }
    throw err;
  }

  log.info(`[cache] Opened DB for: ${folderPath}`);
  return db;
}

function openDb(folderPath, cacheOptions) {
  const dbPath = resolveCachePath(folderPath, cacheOptions);
  return getConnectionManager().openUnleased(dbPath, () => openPhysicalDb(folderPath, cacheOptions));
}

function ensureVideoSchemaColumns(db) {
  const existingColumns = new Set(db.prepare('PRAGMA table_info(videos)').all().map((row) => row.name));
  for (const [columnName, columnType] of Object.entries(VIDEO_SCHEMA_COLUMNS)) {
    if (existingColumns.has(columnName)) continue;
    db.exec(`ALTER TABLE videos ADD COLUMN ${columnName} ${columnType}`);
  }
}

function ensureFingerprintSchemaColumns(db) {
  const existingColumns = new Set(db.prepare('PRAGMA table_info(video_fingerprints)').all().map((row) => row.name));
  for (const [columnName, columnType] of Object.entries(FINGERPRINT_SCHEMA_COLUMNS)) {
    if (existingColumns.has(columnName)) continue;
    db.exec(`ALTER TABLE video_fingerprints ADD COLUMN ${columnName} ${columnType}`);
  }
}

function ensureThumbnailSchemaColumns(db) {
  const existingColumns = new Set(db.prepare('PRAGMA table_info(thumbnails)').all().map((row) => row.name));
  if (!existingColumns.has('seek_secs')) db.exec('ALTER TABLE thumbnails ADD COLUMN seek_secs REAL');
}

function closeDbPath(dbPath, options = {}) {
  return getConnectionManager().close(dbPath, options);
}

function closeDbForFolder(folderPath, cacheOptions, options = {}) {
  return closeDbPath(resolveCachePath(folderPath, cacheOptions), options);
}

function acquireDb(folderPath, cacheOptions, options = {}) {
  const dbPath = resolveCachePath(folderPath, cacheOptions);
  return getConnectionManager().acquire(
    dbPath,
    () => openPhysicalDb(folderPath, cacheOptions),
    options.priority,
  );
}

function releaseDb(folderPath, cacheOptions) {
  return getConnectionManager().release(resolveCachePath(folderPath, cacheOptions));
}

/** Close all open DB connections. Call on app quit or before broad migrations. */
function closeDb() {
  getConnectionManager().closeAll();
}

function getDbConnectionStats() {
  return getConnectionManager().getStats();
}

// ── Read ──────────────────────────────────────────────────────────────────

function normalizeVideoIds(videoIds) {
  if (!Array.isArray(videoIds)) return null;
  const uniqueIds = [];
  const seen = new Set();
  for (const videoId of videoIds) {
    if (!videoId || seen.has(videoId)) continue;
    seen.add(videoId);
    uniqueIds.push(videoId);
  }
  return uniqueIds;
}

function hydrateCachedVideos(rows, thumbRows, tagRows = []) {
  if (rows.length === 0) return [];

  const tagsByVideoId = new Map();
  for (const row of tagRows) {
    const list = tagsByVideoId.get(row.video_id) ?? [];
    list.push({ id: row.id, name: row.name, color: row.color });
    tagsByVideoId.set(row.video_id, list);
  }

  const thumbsByVideoId = new Map();
  for (const row of thumbRows) {
    const list = thumbsByVideoId.get(row.video_id) ?? [];
    list.push(row);
    thumbsByVideoId.set(row.video_id, list);
  }

  const map = new Map();
  for (const row of rows) {
    const thumbRowsOfVideo = thumbsByVideoId.get(row.id) ?? [];
    const thumbs = orderedThumbnails(thumbRowsOfVideo.map((t) => t.file_path));
    const secsByPath = new Map(thumbRowsOfVideo.map((t) => [t.file_path, t.seek_secs ?? null]));
    map.set(row.id, {
      id: row.id,
      filename: row.filename,
      path: row.path,
      sizeBytes: row.size_bytes ?? 0,
      date: row.file_date ?? null,
      status: row.status || 'pending',
      durationSecs: row.duration_secs ?? null,
      fps: row.fps ?? null,
      metadataDate: row.metadata_date ?? null,
      metadataCheckedAt: row.metadata_checked_at ?? null,
      metadataVersion: row.metadata_version ?? null,
      metadataFailedAt: row.metadata_failed_at ?? null,
      metadataFailureReason: row.metadata_failure_reason ?? null,
      thumbnails: thumbs,
      thumbGeneration: row.thumb_generation ?? 'legacy',
      thumbSeekSecs: thumbs.map((t) => secsByPath.get(t)),
      bookmarks: parseBookmarks(row.bookmarks, row.id),
      duplicateHash: row.duplicate_hash ?? null,
      rating: row.rating ?? 0,
      favorite: Boolean(row.favorite),
      compatible: row.compatible !== 0,
      videoCodec: row.video_codec ?? null,
      audioCodec: row.audio_codec ?? null,
      videoBitrate: row.video_bitrate ?? null,
      audioBitrate: row.audio_bitrate ?? null,
      totalBitrate: row.total_bitrate ?? null,
      containerFormat: row.container_format ?? null,
      width: row.width ?? null,
      height: row.height ?? null,
      osThumbnail: row.os_thumbnail_path ?? null,
      fileSignatureQuick: row.file_signature_quick ?? null,
      fileSignatureFull: row.file_signature_full ?? null,
      signatureUpdatedAt: row.signature_updated_at ?? null,
      tags: tagsByVideoId.get(row.id) ?? [],
    });
  }
  return Array.from(map.values());
}

/**
 * Load cached videos from the DB.
 * When `videoIds` is provided, only those ids are hydrated.
 */
function loadCacheVideos(db, videoIds = null) {
  const requestedIds = normalizeVideoIds(videoIds);
  if (requestedIds?.length === 0) return [];

  const rows = requestedIds
    ? batchSelectIn(db, 'SELECT * FROM videos WHERE id IN (__IN__)', requestedIds)
    : db.prepare('SELECT * FROM videos').all();
  const thumbRows = requestedIds
    ? batchSelectIn(
      db,
      'SELECT video_id, file_path, seek_secs FROM thumbnails WHERE video_id IN (__IN__) ORDER BY video_id, idx',
      requestedIds,
    )
    : db.prepare(
      'SELECT video_id, file_path, seek_secs FROM thumbnails ORDER BY video_id, idx'
    ).all();

  return hydrateCachedVideos(rows, thumbRows, loadTagRows(db, requestedIds));
}

const TAG_ROWS_SQL = 'SELECT vt.video_id, t.id, t.name, t.color FROM video_tags vt JOIN tags t ON t.id = vt.tag_id';

function loadTagRows(db, requestedIds) {
  // A read-only open of a DB this version never wrote to has no tag tables yet.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'video_tags'").get()) return [];
  return requestedIds
    ? batchSelectIn(db, `${TAG_ROWS_SQL} WHERE vt.video_id IN (__IN__) ORDER BY t.name`, requestedIds)
    : db.prepare(`${TAG_ROWS_SQL} ORDER BY t.name`).all();
}

/** Replaces a video's tags; the definitions are refreshed from the given (vocabulary) copies. */
function createTagWriter(db) {
  const clear = db.prepare('DELETE FROM video_tags WHERE video_id = ?');
  const upsertTag = db.prepare(`
    INSERT INTO tags (id, name, color) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color
  `);
  const link = db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)');
  const pruneUnused = db.prepare('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM video_tags)');
  return {
    replace(videoId, tags) {
      clear.run(videoId);
      for (const tag of tags) {
        upsertTag.run(tag.id, tag.name, tag.color);
        link.run(videoId, tag.id);
      }
    },
    pruneUnused: () => pruneUnused.run(),
  };
}

function loadCacheMap(db, videoIds = null) {
  const videos = loadCacheVideos(db, videoIds);
  const map = new Map();
  for (const video of videos) {
    map.set(video.id, video);
  }
  return map;
}

async function withReadOnlyDb(folderPath, cacheOptions, reader, emptyValue) {
  const dbPath = resolveCachePath(folderPath, cacheOptions);
  const existingDb = getConnectionManager().peek(dbPath);
  if (existingDb) return await reader(existingDb);
  if (!fsSync.existsSync(dbPath)) return typeof emptyValue === 'function' ? emptyValue() : emptyValue;

  const DatabaseConstructor = getDatabaseConstructor();
  let db = null;
  let readError = null;
  try {
    db = new DatabaseConstructor(dbPath, { readonly: true, fileMustExist: true, timeout: 5000 });
    return await reader(db);
  } catch (err) {
    readError = err;
  } finally {
    if (db) {
      try { db.close(); } catch { /* best effort */ }
    }
  }
  if (isSqliteCorruptionError(readError)) throw readError;
  // Older DBs missing a newer column (e.g. thumbnails.seek_secs) or an unrecovered WAL file
  // need the normal read-write open once so schema/WAL recovery runs.
  const fallbackDb = await acquireDb(folderPath, cacheOptions);
  try {
    return await reader(fallbackDb);
  } finally {
    releaseDb(folderPath, cacheOptions);
  }
}

async function loadCacheVideosReadOnly(folderPath, cacheOptions) {
  return withReadOnlyDb(folderPath, cacheOptions, (db) => loadCacheVideos(db), () => []);
}

function deleteVideoArtifactsById(db, videoId) {
  if (!videoId) return;
  db.prepare('DELETE FROM video_fingerprints WHERE video_id = ?').run(videoId);
  db.prepare('DELETE FROM thumbnails WHERE video_id = ?').run(videoId);
  db.prepare('DELETE FROM videos WHERE id = ?').run(videoId);
}

function createPathConflictResolver(db) {
  const selectVideoIdByPath = db.prepare('SELECT id FROM videos WHERE path = ?');
  return (video) => {
    const existing = selectVideoIdByPath.get(video.path);
    if (!existing || existing.id === video.id) return;
    deleteVideoArtifactsById(db, existing.id);
  };
}

// ── Write ─────────────────────────────────────────────────────────────────

function findChangedVideoIds(db, videos, existingVideos = null) {
  if (videos.length === 0) return new Set();
  const existingById = existingVideos ?? new Map(batchSelectIn(
    db,
    'SELECT id, size_bytes, file_date FROM videos WHERE id IN (__IN__)',
    videos.map((video) => video.id),
  ).map((row) => [row.id, row]));
  const changedIds = new Set();
  for (const video of videos) {
    const existing = existingById.get(video.id);
    if (!existing) continue;
    const existingSize = existing.size_bytes ?? existing.sizeBytes ?? null;
    const existingDate = existing.file_date ?? existing.date ?? null;
    if (existingSize !== (video.sizeBytes ?? null) || existingDate !== (video.date ?? null)) {
      changedIds.add(video.id);
    }
  }
  return changedIds;
}

/**
 * Builds the one transactional writer shared by saveCache and saveCacheChunked.
 * `videos` is the full set being saved (used once to find changed file fingerprints);
 * call `write(batch)` per batch and read the accumulated `stats` afterwards.
 */
function createVideoBatchWriter(db, videos, options = {}) {
  const resolvePathConflict = createPathConflictResolver(db);
  const updatedAt = Number.isFinite(options.updatedAt) ? options.updatedAt : Date.now();
  const stats = { thumbnailRowsWritten: 0, thumbnailRowsSkipped: 0 };
  const changedFingerprintIds = findChangedVideoIds(db, videos, options.existingVideos);
  const upsertVideo = db.prepare(`
    INSERT INTO videos
      (id, filename, path, size_bytes, file_date, metadata_date,
       metadata_checked_at, metadata_version, metadata_failed_at, metadata_failure_reason,
       duration_secs, fps, status, rating, favorite, compatible,
       video_codec, audio_codec, video_bitrate, audio_bitrate, total_bitrate,
       container_format, width, height, bookmarks, os_thumbnail_path,
       duplicate_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      filename    = excluded.filename,
      path        = excluded.path,
      size_bytes  = excluded.size_bytes,
      file_date   = excluded.file_date,
      metadata_date = COALESCE(excluded.metadata_date, metadata_date),
      metadata_checked_at = COALESCE(excluded.metadata_checked_at, metadata_checked_at),
      metadata_version = COALESCE(excluded.metadata_version, metadata_version),
      metadata_failed_at = CASE
        WHEN excluded.metadata_version IS NOT NULL THEN NULL
        ELSE COALESCE(excluded.metadata_failed_at, metadata_failed_at)
      END,
      metadata_failure_reason = CASE
        WHEN excluded.metadata_version IS NOT NULL THEN NULL
        ELSE COALESCE(excluded.metadata_failure_reason, metadata_failure_reason)
      END,
      duration_secs = COALESCE(excluded.duration_secs, duration_secs),
      fps = COALESCE(excluded.fps, fps),
      -- Review fields are only replaced when the file itself changed (the scan then resets them);
      -- otherwise a stale full-record snapshot must not undo a decision saved by updateVideoReviewStateBatch.
      status = CASE WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN excluded.status ELSE videos.status END,
      rating = CASE WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN excluded.rating ELSE videos.rating END,
      favorite = CASE WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN excluded.favorite ELSE videos.favorite END,
      bookmarks = CASE WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN excluded.bookmarks ELSE videos.bookmarks END,
      compatible = excluded.compatible,
      video_codec = COALESCE(excluded.video_codec, video_codec),
      audio_codec = COALESCE(excluded.audio_codec, audio_codec),
      video_bitrate = COALESCE(excluded.video_bitrate, video_bitrate),
      audio_bitrate = COALESCE(excluded.audio_bitrate, audio_bitrate),
      total_bitrate = COALESCE(excluded.total_bitrate, total_bitrate),
      container_format = COALESCE(excluded.container_format, container_format),
      width = COALESCE(excluded.width, width),
      height = COALESCE(excluded.height, height),
      -- Invalidate cached file signatures when the file appears to have changed.
      -- IS NOT is intentional: it's SQLite's NULL-safe inequality (unlike != which
      -- treats NULL != NULL as NULL/falsy). This correctly preserves signatures
      -- when both old and new values are NULL.
      file_signature_quick = CASE
        WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN NULL
        ELSE file_signature_quick
      END,
      file_signature_full = CASE
        WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN NULL
        ELSE file_signature_full
      END,
      signature_updated_at = CASE
        WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN NULL
        ELSE signature_updated_at
      END,
      fingerprint_failed_at = CASE
        WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN NULL
        ELSE fingerprint_failed_at
      END,
      fingerprint_failure_key = CASE
        WHEN videos.size_bytes IS NOT excluded.size_bytes OR videos.file_date IS NOT excluded.file_date THEN NULL
        ELSE fingerprint_failure_key
      END,
      os_thumbnail_path = COALESCE(excluded.os_thumbnail_path, os_thumbnail_path),
      duplicate_hash = excluded.duplicate_hash,
      updated_at  = excluded.updated_at
  `);
  const selectThumbs = db.prepare('SELECT file_path, seek_secs FROM thumbnails WHERE video_id = ? ORDER BY idx');
  const deleteThumbs = db.prepare('DELETE FROM thumbnails WHERE video_id = ?');
  const insertThumb = db.prepare(
    'INSERT INTO thumbnails (video_id, idx, file_path, seek_secs) VALUES (?, ?, ?, ?)'
  );
  const deleteFingerprints = db.prepare('DELETE FROM video_fingerprints WHERE video_id = ?');
  const deleteBursts = db.prepare('DELETE FROM video_bursts WHERE video_id = ?');
  const deleteGrayBursts = db.prepare('DELETE FROM video_gray_bursts WHERE video_id = ?');
  const deleteAudio = db.prepare('DELETE FROM video_audio_fingerprints WHERE video_id = ?');
  const videoExists = db.prepare('SELECT 1 FROM videos WHERE id = ?');
  const tagWriter = createTagWriter(db);

  const write = db.transaction((vids) => {
    let tagsChanged = false;
    for (const v of vids) {
      resolvePathConflict(v);
      // Like the review fields, tags in a full record are written only for a row new to this DB (a video
      // moved in from another folder's cache) or a changed file; otherwise a stale snapshot could undo a tag edit.
      const writesTags = Array.isArray(v.tags) && (changedFingerprintIds.has(v.id) || !videoExists.get(v.id));
      // Everything read from the file goes when the file changed; the video row itself stays.
      if (changedFingerprintIds.has(v.id)) {
        deleteFingerprints.run(v.id);
        deleteBursts.run(v.id);
        deleteGrayBursts.run(v.id);
        deleteAudio.run(v.id);
      }
      upsertVideo.run(
        v.id, v.filename, v.path, v.sizeBytes,
        v.date ?? null, v.metadataDate ?? null,
        v.metadataCheckedAt ?? null, v.metadataVersion ?? null,
        v.metadataFailedAt ?? null, v.metadataFailureReason ?? null,
        v.durationSecs ?? null, v.fps ?? null, v.status,
        v.rating ?? 0, v.favorite ? 1 : 0, v.compatible === false ? 0 : 1,
        v.videoCodec ?? null, v.audioCodec ?? null,
        v.videoBitrate ?? null, v.audioBitrate ?? null, v.totalBitrate ?? null,
        v.containerFormat ?? null,
        v.width ?? null, v.height ?? null,
        v.bookmarks?.length ? JSON.stringify(v.bookmarks) : null,
        v.osThumbnail ?? null,
        v.duplicateHash ?? null,
        updatedAt
      );
      if (Array.isArray(v.thumbnails)) {
        const thumbStats = writeThumbnailRowsIfChanged(selectThumbs, deleteThumbs, insertThumb, v.id, v.thumbnails);
        stats.thumbnailRowsWritten += thumbStats.thumbnailRowsWritten;
        stats.thumbnailRowsSkipped += thumbStats.thumbnailRowsSkipped;
      }
      if (writesTags) {
        tagWriter.replace(v.id, v.tags);
        tagsChanged = true;
      }
    }
    if (tagsChanged) tagWriter.pruneUnused();
  });

  return { write, stats };
}

function updateVideoMetadata(db, videoId, metadata) {
  if (!videoId || !metadata) return;

  db.prepare(`
    UPDATE videos SET
      metadata_date = COALESCE(?, metadata_date),
      metadata_checked_at = COALESCE(?, metadata_checked_at),
      metadata_version = COALESCE(?, metadata_version),
      metadata_failed_at = NULL,
      metadata_failure_reason = NULL,
      duration_secs = COALESCE(?, duration_secs),
      fps = COALESCE(?, fps),
      video_codec = COALESCE(?, video_codec),
      audio_codec = COALESCE(?, audio_codec),
      video_bitrate = COALESCE(?, video_bitrate),
      audio_bitrate = COALESCE(?, audio_bitrate),
      total_bitrate = COALESCE(?, total_bitrate),
      container_format = COALESCE(?, container_format),
      width = COALESCE(?, width),
      height = COALESCE(?, height),
      updated_at = ?
    WHERE id = ?
  `).run(
    metadata.metadataDate ?? null,
    metadata.metadataCheckedAt ?? null,
    metadata.metadataVersion ?? null,
    metadata.durationSecs ?? null,
    metadata.fps ?? null,
    metadata.videoCodec ?? null,
    metadata.audioCodec ?? null,
    metadata.videoBitrate ?? null,
    metadata.audioBitrate ?? null,
    metadata.totalBitrate ?? null,
    metadata.containerFormat ?? null,
    metadata.width ?? null,
    metadata.height ?? null,
    Date.now(),
    videoId
  );
}

function updateVideoMetadataBatch(db, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return;

  const now = Date.now();
  const write = db.prepare(`
    UPDATE videos SET
      metadata_date = COALESCE(?, metadata_date),
      metadata_checked_at = COALESCE(?, metadata_checked_at),
      metadata_version = COALESCE(?, metadata_version),
      metadata_failed_at = NULL,
      metadata_failure_reason = NULL,
      duration_secs = COALESCE(?, duration_secs),
      fps = COALESCE(?, fps),
      video_codec = COALESCE(?, video_codec),
      audio_codec = COALESCE(?, audio_codec),
      video_bitrate = COALESCE(?, video_bitrate),
      audio_bitrate = COALESCE(?, audio_bitrate),
      total_bitrate = COALESCE(?, total_bitrate),
      container_format = COALESCE(?, container_format),
      width = COALESCE(?, width),
      height = COALESCE(?, height),
      updated_at = ?
    WHERE id = ?
  `);

  const writeAll = db.transaction((batch) => {
    for (const metadata of batch) {
      if (!metadata?.videoId) continue;
      write.run(
        metadata.metadataDate ?? null,
        metadata.metadataCheckedAt ?? null,
        metadata.metadataVersion ?? null,
        metadata.durationSecs ?? null,
        metadata.fps ?? null,
        metadata.videoCodec ?? null,
        metadata.audioCodec ?? null,
        metadata.videoBitrate ?? null,
        metadata.audioBitrate ?? null,
        metadata.totalBitrate ?? null,
        metadata.containerFormat ?? null,
        metadata.width ?? null,
        metadata.height ?? null,
        now,
        metadata.videoId
      );
    }
  });

  writeAll(updates);
}

function updateVideoReviewStateBatch(db, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return;

  const allowedColumns = {
    status: 'status',
    rating: 'rating',
    favorite: 'favorite',
    bookmarks: 'bookmarks',
  };
  const statements = new Map();
  const now = Date.now();
  const tagWriter = createTagWriter(db);
  const writeAll = db.transaction((batch) => {
    let tagsChanged = false;
    for (const item of batch) {
      if (!item?.id || !item.changes) continue;
      const fields = Object.keys(item.changes).filter((field) => allowedColumns[field]).sort();
      const hasTags = Array.isArray(item.changes.tags);
      if (fields.length === 0 && !hasTags) continue;
      const key = fields.join(',');
      let statement = statements.get(key);
      if (!statement) {
        const assignments = fields.map((field) => `${allowedColumns[field]} = ?, `).join('');
        statement = db.prepare(`UPDATE videos SET ${assignments}updated_at = ? WHERE id = ?`);
        statements.set(key, statement);
      }
      const values = fields.map((field) => {
        const value = item.changes[field];
        if (field === 'favorite') return value ? 1 : 0;
        if (field === 'bookmarks') return JSON.stringify(value);
        return value;
      });
      const result = statement.run(...values, now, item.id);
      if (result.changes !== 1) {
        const error = new Error(`Cached video not found while saving review state: ${item.id}`);
        error.code = 'CACHE_VIDEO_NOT_FOUND';
        throw error;
      }
      if (hasTags) {
        tagWriter.replace(item.id, item.changes.tags);
        tagsChanged = true;
      }
    }
    if (tagsChanged) tagWriter.pruneUnused();
  });

  writeAll(updates);
}

function updateVideoThumbnailMetadataBatch(db, updates) {
  if (!Array.isArray(updates) || updates.length === 0) return;

  const now = Date.now();
  const updateVideo = db.prepare(`
    UPDATE videos SET
      metadata_date = COALESCE(?, metadata_date),
      duration_secs = COALESCE(?, duration_secs),
      fps = COALESCE(?, fps),
      video_codec = COALESCE(?, video_codec),
      audio_codec = COALESCE(?, audio_codec),
      video_bitrate = COALESCE(?, video_bitrate),
      audio_bitrate = COALESCE(?, audio_bitrate),
      total_bitrate = COALESCE(?, total_bitrate),
      container_format = COALESCE(?, container_format),
      width = COALESCE(?, width),
      height = COALESCE(?, height),
      metadata_failed_at = CASE WHEN ? THEN NULL ELSE metadata_failed_at END,
      metadata_failure_reason = CASE WHEN ? THEN NULL ELSE metadata_failure_reason END,
      compatible = COALESCE(?, compatible),
      thumb_generation = COALESCE(?, thumb_generation),
      updated_at = ?
    WHERE id = ?
  `);
  const selectThumbs = db.prepare('SELECT file_path, seek_secs FROM thumbnails WHERE video_id = ? ORDER BY idx');
  const deleteThumbs = db.prepare('DELETE FROM thumbnails WHERE video_id = ?');
  const insertThumb = db.prepare('INSERT INTO thumbnails (video_id, idx, file_path, seek_secs) VALUES (?, ?, ?, ?)');

  const writeAll = db.transaction((batch) => {
    for (const item of batch) {
      if (!item?.videoId) continue;
      updateVideo.run(
        item.metadataDate ?? null,
        item.durationSecs ?? null,
        item.fps ?? null,
        item.videoCodec ?? null,
        item.audioCodec ?? null,
        item.videoBitrate ?? null,
        item.audioBitrate ?? null,
        item.totalBitrate ?? null,
        item.containerFormat ?? null,
        item.width ?? null,
        item.height ?? null,
        item.metadataFailedAt === null ? 1 : 0,
        item.metadataFailedAt === null ? 1 : 0,
        item.compatible == null ? null : (item.compatible ? 1 : 0),
        item.thumbGeneration ?? null,
        now,
        item.videoId,
      );
      if (Array.isArray(item.thumbnails)) {
        writeThumbnailRowsIfChanged(selectThumbs, deleteThumbs, insertThumb, item.videoId, item.thumbnails, item.thumbSeekSecs);
      }
    }
  });

  writeAll(updates);
}


/**
 * Upsert all videos in a single transaction — no progress IPC needed.
 * Review fields (status, rating, favorite, bookmarks) of an existing row are only replaced when the
 * file's size/date changed; use updateVideoReviewStateBatch to change a decision.
 */
function saveCache(db, videos, options = {}) {
  const { write, stats } = createVideoBatchWriter(db, videos, options);
  write(videos);
  return stats;
}

/**
 * Chunked upsert with optional progress callback.
 * Use for bulk operations (initial scan, JSON migration) where IPC progress
 * messages need to flush between chunks.
 * Yields the event loop between chunks via setImmediate so IPC messages flush.
 */
async function saveCacheChunked(db, videos, onProgress, options = {}) {
  const { write, stats } = createVideoBatchWriter(db, videos, options);
  const CHUNK_SIZE = 500;

  for (let i = 0; i < videos.length; i += CHUNK_SIZE) {
    write(videos.slice(i, i + CHUNK_SIZE));
    if (onProgress) onProgress(Math.min(i + CHUNK_SIZE, videos.length), videos.length);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return stats;
}

function pruneStaleVideosBefore(db, updatedBefore, options = {}) {
  if (!Number.isFinite(updatedBefore)) return [];
  const staleRows = db.prepare('SELECT id, path FROM videos WHERE updated_at IS NULL OR updated_at < ?').all(updatedBefore)
    .filter((row) => row.id);
  const staleIds = staleRows
    .map((row) => row.id)
    .filter(Boolean);
  if (staleIds.length === 0) return [];
  db.prepare('DELETE FROM videos WHERE updated_at IS NULL OR updated_at < ?').run(updatedBefore);
  return options.details ? staleRows : staleIds;
}

function deleteVideosByIds(db, videoIds) {
  if (!videoIds.length) return;
  const deleteAll = db.transaction((ids) => {
    for (const id of ids) {
      deleteVideoArtifactsById(db, id);
    }
  });
  deleteAll(videoIds);
}

// SQLite has a default variable limit of 999. Chunk IN-clause queries to stay safe.
const BATCH_CHUNK_SIZE = 500;

function batchSelectIn(db, sql, ids) {
  const results = [];
  for (let i = 0; i < ids.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db.prepare(sql.replace('__IN__', placeholders)).all(...chunk);
    results.push(...rows);
  }
  return results;
}

function getFingerprintCounts(db, videoIds, sampleCount, options = {}) {
  if (!videoIds.length) return new Map();
  const rows = [];
  for (let i = 0; i < videoIds.length; i += BATCH_CHUNK_SIZE) {
    const chunk = videoIds.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const fingerprintFilter = options.fingerprintKey ? 'AND fingerprint_key = ?' : '';
    const batch = db.prepare(`
      SELECT video_id, COUNT(*) AS sample_count
      FROM video_fingerprints
      WHERE video_id IN (${placeholders})
        ${fingerprintFilter}
      GROUP BY video_id
    `).all(...chunk, ...(options.fingerprintKey ? [options.fingerprintKey] : []));
    rows.push(...batch);
  }
  const result = new Map();
  for (const row of rows) {
    result.set(row.video_id, Number(row.sample_count) >= sampleCount);
  }
  return result;
}

function saveVideoFingerprints(db, videoId, fingerprints, options = {}) {
  if (!videoId || !Array.isArray(fingerprints) || fingerprints.length === 0) return;
  const now = Date.now();
  const clear = db.prepare('DELETE FROM video_fingerprints WHERE video_id = ?');
  const insert = db.prepare(`
    INSERT INTO video_fingerprints
      (video_id, sample_index, timestamp_secs, phash_hex, flipped_phash_hex, gray_bytes, frame_dark_ratio, fingerprint_key, sample_state,
       luma_range, border_ltrb, crop_phash_hex, crop_flipped_phash_hex, crop_gray_bytes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const write = db.transaction(() => {
    clear.run(videoId);
    // Frames around the samples were read with the old fingerprint: a position that was unreadable then
    // stays empty in them, so they are read again when a near miss needs them.
    db.prepare('DELETE FROM video_bursts WHERE video_id = ?').run(videoId);
    db.prepare('DELETE FROM video_gray_bursts WHERE video_id = ?').run(videoId);
    for (const fp of fingerprints) {
      insert.run(
        videoId,
        fp.sampleIndex,
        fp.timestampSecs,
        fp.phashHex,
        fp.flippedPHashHex ?? null,
        fp.grayBytes,
        fp.frameDarkRatio ?? null,
        options.fingerprintKey ?? null,
        fp.sampleState ?? null,
        fp.lumaRange ?? null,
        fp.borderLtrb ?? null,
        fp.cropPHashHex ?? null,
        fp.cropFlippedPHashHex ?? null,
        fp.cropGrayBytes ?? null,
        now,
        now
      );
    }
    db.prepare('UPDATE videos SET fingerprint_failed_at = NULL, fingerprint_failure_key = NULL WHERE id = ?').run(videoId);
  });
  write();
}

function markFingerprintFailure(db, videoId, options = {}) {
  if (!videoId) return;
  db.prepare('UPDATE videos SET fingerprint_failed_at = ?, fingerprint_failure_key = ? WHERE id = ?')
    .run(Date.now(), options.fingerprintKey ?? null, videoId);
}

const BURST_TABLES = { hash: 'video_bursts', gray: 'video_gray_bursts' };

function burstTable(kind) {
  const table = BURST_TABLES[kind ?? 'hash'];
  if (!table) throw new Error(`Unknown burst kind: ${kind}`);
  return table;
}

/** Stored bursts of `kind` ('hash' or 'gray') under `burstKey`, as `{ video_id, state, frames_json }` rows. */
function loadVideoBursts(db, videoIds, burstKey, kind = 'hash') {
  if (!videoIds.length) return [];
  return batchSelectIn(
    db,
    `SELECT video_id, burst_key, state, frames_json FROM ${burstTable(kind)} WHERE video_id IN (__IN__)`,
    videoIds,
  ).filter((row) => row.burst_key === burstKey);
}

function saveVideoBurst(db, videoId, burstKey, state, framesJson, kind = 'hash') {
  if (!videoId || !burstKey || (state !== 'ok' && state !== 'failed')) return;
  db.prepare(`
    INSERT INTO ${burstTable(kind)} (video_id, burst_key, state, frames_json, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      burst_key = excluded.burst_key, state = excluded.state, frames_json = excluded.frames_json, created_at = excluded.created_at
  `).run(videoId, burstKey, state, state === 'ok' ? framesJson : null, Date.now());
}

const AUDIO_STATES = new Set(['ok', 'noAudio', 'silent', 'repetitive', 'failed']);

/** Stored sound fingerprints under `audioKey`, as `{ video_id, state, words, word_count }` rows. */
function loadAudioFingerprints(db, videoIds, audioKey) {
  if (!videoIds.length) return [];
  return batchSelectIn(
    db,
    'SELECT video_id, audio_key, state, words, word_count FROM video_audio_fingerprints WHERE video_id IN (__IN__)',
    videoIds,
  ).filter((row) => row.audio_key === audioKey);
}

function saveAudioFingerprint(db, videoId, audioKey, state, words) {
  if (!videoId || !audioKey || !AUDIO_STATES.has(state)) return;
  const stored = state === 'ok' && words ? Buffer.from(words) : null;
  db.prepare(`
    INSERT INTO video_audio_fingerprints (video_id, audio_key, state, words, word_count, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET
      audio_key = excluded.audio_key, state = excluded.state, words = excluded.words,
      word_count = excluded.word_count, created_at = excluded.created_at
  `).run(videoId, audioKey, state, stored, stored ? Math.floor(stored.length / 4) : 0, Date.now());
}

function loadFingerprintFailureIds(db, videoIds, options = {}) {
  if (!videoIds.length) return new Set();
  const rows = [];
  for (let i = 0; i < videoIds.length; i += BATCH_CHUNK_SIZE) {
    const chunk = videoIds.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const fingerprintFilter = options.fingerprintKey ? 'AND fingerprint_failure_key = ?' : '';
    rows.push(...db.prepare(`
      SELECT id
      FROM videos
      WHERE id IN (${placeholders})
        AND fingerprint_failed_at IS NOT NULL
        ${fingerprintFilter}
    `).all(...chunk, ...(options.fingerprintKey ? [options.fingerprintKey] : [])));
  }
  return new Set(rows.map((row) => row.id));
}

function markMetadataFailure(db, videoId, reason) {
  if (!videoId) return;
  db.prepare(`
    UPDATE videos
    SET metadata_failed_at = ?,
        metadata_failure_reason = ?
    WHERE id = ?
  `).run(Date.now(), String(reason || 'Metadata probe failed').slice(0, 500), videoId);
}

function markMetadataFailuresBatch(db, failures) {
  if (!Array.isArray(failures) || failures.length === 0) return;

  const now = Date.now();
  const write = db.prepare(`
    UPDATE videos
    SET metadata_failed_at = ?,
        metadata_failure_reason = ?
    WHERE id = ?
  `);

  const writeAll = db.transaction((batch) => {
    for (const failure of batch) {
      if (!failure?.videoId) continue;
      write.run(now, String(failure.reason || 'Metadata probe failed').slice(0, 500), failure.videoId);
    }
  });

  writeAll(failures);
}

function loadRecentMetadataFailureIds(db, videoIds, retryAfterMs) {
  if (!videoIds.length) return new Set();
  const cutoff = Date.now() - Math.max(0, Number(retryAfterMs) || 0);
  const results = [];
  for (let i = 0; i < videoIds.length; i += BATCH_CHUNK_SIZE) {
    const chunk = videoIds.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id FROM videos WHERE id IN (${placeholders}) AND metadata_failed_at IS NOT NULL AND metadata_failed_at >= ?`
    ).all(...chunk, cutoff);
    results.push(...rows);
  }
  return new Set(results.map((row) => row.id));
}

function loadPHashRows(db, videoIds, sampleCount, options = {}) {
  if (!videoIds.length) return [];
  const rows = [];
  for (let i = 0; i < videoIds.length; i += BATCH_CHUNK_SIZE) {
    const chunk = videoIds.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const fingerprintFilter = options.fingerprintKey ? 'AND fingerprint_key = ?' : '';
    const startedAt = performance.now();
    const batch = db.prepare(`
      SELECT video_id, sample_index, timestamp_secs, phash_hex, flipped_phash_hex, frame_dark_ratio, sample_state, luma_range,
             border_ltrb, crop_phash_hex, crop_flipped_phash_hex
      FROM video_fingerprints
      WHERE video_id IN (${placeholders})
        ${fingerprintFilter}
      ORDER BY video_id, sample_index
    `).all(...chunk, ...(options.fingerprintKey ? [options.fingerprintKey] : []));
    const durationMs = performance.now() - startedAt;
    const duplicateRun = perfMetrics.getActiveRun('duplicate');
    if (duplicateRun) {
      perfMetrics.recordRunCounter(duplicateRun, 'duplicateFingerprintQueryCount');
      perfMetrics.recordRunTiming(duplicateRun, 'duplicateFingerprintQueryMs', durationMs, { items: chunk.length });
    }
    rows.push(...batch);
  }
  return selectCompleteSampleRows(rows, sampleCount);
}

function loadGraySampleRows(db, videoIds, sampleCount, options = {}) {
  if (!videoIds.length) return [];
  const rows = [];
  for (let i = 0; i < videoIds.length; i += BATCH_CHUNK_SIZE) {
    const chunk = videoIds.slice(i, i + BATCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const fingerprintFilter = options.fingerprintKey ? 'AND fingerprint_key = ?' : '';
    const startedAt = performance.now();
    const batch = db.prepare(`
      SELECT video_id, sample_index, timestamp_secs, phash_hex, gray_bytes, frame_dark_ratio, sample_state, luma_range,
             border_ltrb, crop_gray_bytes
      FROM video_fingerprints
      WHERE video_id IN (${placeholders})
        ${fingerprintFilter}
      ORDER BY video_id, sample_index
    `).all(...chunk, ...(options.fingerprintKey ? [options.fingerprintKey] : []));
    const durationMs = performance.now() - startedAt;
    const duplicateRun = perfMetrics.getActiveRun('duplicate');
    if (duplicateRun) {
      perfMetrics.recordRunCounter(duplicateRun, 'duplicateFingerprintQueryCount');
      perfMetrics.recordRunTiming(duplicateRun, 'duplicateFingerprintQueryMs', durationMs, { items: chunk.length });
    }
    rows.push(...batch);
  }
  return selectCompleteSampleRows(rows, sampleCount);
}

function selectCompleteSampleRows(rows, sampleCount) {
  const result = [];
  let currentVideoId = null;
  let currentRows = [];

  const flushCurrentRows = () => {
    if (currentRows.length >= sampleCount) {
      result.push(...currentRows.slice(0, sampleCount));
    }
    currentRows = [];
  };

  for (const row of rows) {
    if (row.video_id !== currentVideoId) {
      if (currentRows.length > 0) flushCurrentRows();
      currentVideoId = row.video_id;
    }
    currentRows.push(row);
  }

  if (currentRows.length > 0) flushCurrentRows();
  return result;
}

function updateVideoSignatures(db, videoId, signatures) {
  if (!videoId || !signatures) return;
  db.prepare(`
    UPDATE videos
    SET file_signature_quick = COALESCE(?, file_signature_quick),
        file_signature_full = COALESCE(?, file_signature_full),
        signature_updated_at = ?
    WHERE id = ?
  `).run(signatures.quick ?? null, signatures.full ?? null, Date.now(), videoId);
}

function loadSignatureRows(db, videoIds) {
  if (!videoIds.length) return [];
  return batchSelectIn(db, 'SELECT id, size_bytes, file_date, file_signature_quick, file_signature_full, signature_updated_at FROM videos WHERE id IN (__IN__)', videoIds);
}

// ── JSON migration ────────────────────────────────────────────────────────

/**
 * If an old JSON cache file exists in folderPath, import status and bookmarks
 * into the open SQLite DB, then delete the JSON file.
 *
 * Only status and bookmarks are imported — durationSecs and thumbnails are
 * intentionally skipped so they are regenerated fresh from ffprobe.
 *
 * Safe to call on every scan — does nothing if no JSON cache exists.
 */
async function migrateJsonIfNeeded(folderPath, db) {
  const jsonPath = path.join(folderPath, OLD_CACHE_FILE);

  let raw;
  try {
    raw = await fs.readFile(jsonPath, 'utf-8');
  } catch {
    return; // no JSON cache — nothing to do
  }

  let cache;
  try {
    cache = JSON.parse(raw);
  } catch {
    log.warn('[cache] JSON cache corrupted, deleting:', jsonPath);
    await fs.unlink(jsonPath).catch(() => {});
    return;
  }

  if (!cache?.videos?.length) {
    await fs.unlink(jsonPath).catch(() => {});
    return;
  }

  // Insert skeleton rows first so the UPDATE below has rows to target.
  // The scan-directory handler will overwrite with fresh filesystem data anyway.
  const insertSkeleton = db.prepare(`
    INSERT OR IGNORE INTO videos (id, filename, path, status, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const updateImported = db.prepare(`
    UPDATE videos SET status = ?, bookmarks = ? WHERE id = ?
  `);

  const importAll = db.transaction((cachedVideos) => {
    for (const v of cachedVideos) {
      if (!v.id || !v.path) continue;
      insertSkeleton.run(
        v.id,
        v.filename || path.basename(v.path),
        v.path,
        v.status || 'pending',
        Date.now()
      );
      updateImported.run(
        v.status || 'pending',
        v.bookmarks?.length ? JSON.stringify(v.bookmarks) : null,
        v.id
      );
    }
  });

  importAll(cache.videos);
  log.info(`[cache] Migrated ${cache.videos.length} entries from JSON cache`);

  await fs.unlink(jsonPath).catch(() => {});
}

// ── Delete ────────────────────────────────────────────────────────────────

/**
 * Delete the SQLite DB file for a folder (used by clear-cache).
 * Closes the connection first if it's the active DB.
 */
function unlinkIfExists(filePath, unlinkSync) {
  try {
    unlinkSync(filePath);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

function deleteDb(folderPath, cacheOptions, options = {}, unlinkSync = fsSync.unlinkSync) {
  if (options.quiet) {
    log.info(`[cache] Removing cache DB for: ${folderPath}`);
  } else {
    log.warn(`[cache] deleteDb called for: ${folderPath}`);
    log.warn(`[cache] deleteDb stack:\n${new Error().stack}`);
  }

  const dbPath = resolveCachePath(folderPath, cacheOptions);
  closeDbPath(dbPath, { force: true });
  unlinkIfExists(dbPath, unlinkSync);

  // Also remove WAL sidecar files if present
  for (const ext of ['-wal', '-shm']) {
    unlinkIfExists(dbPath + ext, unlinkSync);
  }
}

module.exports = {
  resolveCachePaths,
  resolveCachePath,
  migrateLegacyCacheKeyIfNeeded,
  openDb,
  acquireDb,
  releaseDb,
  withReadOnlyDb,
  closeDbForFolder,
  closeDb,
  getDbConnectionStats,
  loadCacheVideos,
  loadCacheVideosReadOnly,
  loadCacheMap,
  saveCache,
  saveCacheChunked,
  pruneStaleVideosBefore,
  deleteVideosByIds,
  getFingerprintCounts,
  saveVideoFingerprints,
  markFingerprintFailure,
  loadVideoBursts,
  saveVideoBurst,
  loadAudioFingerprints,
  saveAudioFingerprint,
  loadFingerprintFailureIds,
  markMetadataFailure,
  loadRecentMetadataFailureIds,
  updateVideoMetadata,
  updateVideoMetadataBatch,
  updateVideoReviewStateBatch,
  updateVideoThumbnailMetadataBatch,
  loadPHashRows,
  loadGraySampleRows,
  markMetadataFailuresBatch,
  updateVideoSignatures,
  loadSignatureRows,
  migrateJsonIfNeeded,
  deleteDb,
};
