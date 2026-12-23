const assert = require('node:assert/strict');
const { test: nodeTest } = require('node:test');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const test = globalThis.test || nodeTest;
const cache = require('../../electron/cache');
const log = require('../../electron/logger');

log.transports.console.level = false;
log.transports.file.level = false;

async function openTempCacheDb() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-cache-'));
  const folderPath = path.join(tempRoot, 'library');
  await fs.mkdir(folderPath, { recursive: true });

  try {
    const db = cache.openDb(folderPath, { mode: 'centralised', centralCachePath: tempRoot });
    return { tempRoot, folderPath, db };
  } catch (err) {
    await fs.rm(tempRoot, { recursive: true, force: true });
    throw err;
  }
}

function insertVideo(db, id, filePath) {
  db.prepare(`
    INSERT INTO videos (id, filename, path, size_bytes, file_date, status, bookmarks, rating, favorite)
    VALUES (?, ?, ?, 0, 0, 'pending', '[]', 0, 0)
  `).run(id, path.basename(filePath), filePath);
}

function insertFingerprint(db, videoId, sampleIndex) {
  db.prepare(`
    INSERT INTO video_fingerprints
      (video_id, sample_index, timestamp_secs, phash_hex, flipped_phash_hex, gray_bytes, frame_dark_ratio, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)
  `).run(
    videoId,
    sampleIndex,
    sampleIndex * 10,
    `${videoId}${sampleIndex}`.padEnd(16, '0').slice(0, 16),
    null,
    Buffer.from([sampleIndex]),
    0.1
  );
}

function buildCachedVideo(id, filePath, overrides = {}) {
  return {
    id,
    filename: path.basename(filePath),
    path: filePath,
    sizeBytes: overrides.sizeBytes ?? 0,
    date: overrides.date ?? 0,
    metadataDate: overrides.metadataDate ?? null,
    metadataCheckedAt: overrides.metadataCheckedAt ?? null,
    metadataVersion: overrides.metadataVersion ?? null,
    metadataFailedAt: overrides.metadataFailedAt ?? null,
    metadataFailureReason: overrides.metadataFailureReason ?? null,
    durationSecs: overrides.durationSecs ?? null,
    fps: overrides.fps ?? null,
    status: overrides.status ?? 'pending',
    rating: overrides.rating ?? 0,
    favorite: overrides.favorite ?? false,
    compatible: overrides.compatible ?? true,
    videoCodec: overrides.videoCodec ?? null,
    audioCodec: overrides.audioCodec ?? null,
    videoBitrate: overrides.videoBitrate ?? null,
    audioBitrate: overrides.audioBitrate ?? null,
    totalBitrate: overrides.totalBitrate ?? null,
    containerFormat: overrides.containerFormat ?? null,
    width: overrides.width ?? null,
    height: overrides.height ?? null,
    bookmarks: overrides.bookmarks ?? [],
    osThumbnail: overrides.osThumbnail ?? null,
    duplicateHash: overrides.duplicateHash ?? null,
    thumbnails: overrides.thumbnails ?? [],
  };
}

test('closeDbForFolder releases one cached connection and preserves its data', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;
  const cacheOptions = { mode: 'centralised', centralCachePath: tempRoot };

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    cache.closeDbForFolder(folderPath, cacheOptions);
    assert.equal(db.open, false);

    const reopened = cache.openDb(folderPath, cacheOptions);
    assert.notEqual(reopened, db);
    assert.equal(reopened.prepare('SELECT COUNT(*) AS count FROM videos').get().count, 1);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('database leases prevent overlapping operations from closing a shared connection', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;
  const cacheOptions = { mode: 'centralised', centralCachePath: tempRoot };

  try {
    const firstLease = await cache.acquireDb(folderPath, cacheOptions);
    const secondLease = await cache.acquireDb(folderPath, cacheOptions);
    assert.equal(firstLease, db);
    assert.equal(secondLease, db);

    assert.equal(cache.closeDbForFolder(folderPath, cacheOptions), false);
    assert.equal(db.open, true);
    assert.equal(cache.releaseDb(folderPath, cacheOptions), false);
    assert.equal(db.open, true);
    assert.equal(cache.releaseDb(folderPath, cacheOptions), true);
    assert.equal(db.open, true);

    const reused = await cache.acquireDb(folderPath, cacheOptions);
    assert.equal(reused, db);
    cache.releaseDb(folderPath, cacheOptions);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('loadPHashRows and loadGraySampleRows batch rows and keep only complete samples', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    insertVideo(db, 'b', path.join(folderPath, 'b.mp4'));
    insertVideo(db, 'c', path.join(folderPath, 'c.mp4'));

    for (let i = 0; i < 3; i++) insertFingerprint(db, 'a', i);
    for (let i = 0; i < 2; i++) insertFingerprint(db, 'b', i);
    for (let i = 0; i < 4; i++) insertFingerprint(db, 'c', i);

    const pHashRows = cache.loadPHashRows(db, ['a', 'b', 'c'], 3);
    const grayRows = cache.loadGraySampleRows(db, ['a', 'b', 'c'], 3);

    assert.deepEqual(
      pHashRows.map((row) => `${row.video_id}:${row.sample_index}`),
      ['a:0', 'a:1', 'a:2', 'c:0', 'c:1', 'c:2']
    );
    assert.deepEqual(
      grayRows.map((row) => `${row.video_id}:${row.sample_index}`),
      ['a:0', 'a:1', 'a:2', 'c:0', 'c:1', 'c:2']
    );
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('fingerprint reads ignore rows created for different extraction settings', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    const fingerprint = {
      sampleIndex: 0,
      timestampSecs: 10,
      phashHex: 'ffff000000000000',
      flippedPHashHex: null,
      grayBytes: Buffer.from([1]),
      frameDarkRatio: 0.1,
    };

    cache.saveVideoFingerprints(db, 'a', [fingerprint], { fingerprintKey: 'samples:3:even' });

    assert.equal(cache.getFingerprintCounts(db, ['a'], 1, { fingerprintKey: 'samples:3:even' }).get('a'), true);
    assert.equal(cache.getFingerprintCounts(db, ['a'], 1, { fingerprintKey: 'samples:5:center' }).get('a'), undefined);
    // Frames read around the old samples go when the video is fingerprinted again.
    cache.saveVideoBurst(db, 'a', 'burst-key', 'ok', '[]');
    cache.saveVideoFingerprints(db, 'a', [fingerprint], { fingerprintKey: 'samples:3:even' });
    assert.deepEqual(db.prepare('SELECT video_id FROM video_bursts').all(), []);
    assert.equal(cache.loadPHashRows(db, ['a'], 1, { fingerprintKey: 'samples:5:center' }).length, 0);
    assert.equal(cache.loadGraySampleRows(db, ['a'], 1, { fingerprintKey: 'samples:5:center' }).length, 0);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('an unreadable sample is stored with its marker and completes the fingerprint', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    cache.saveVideoFingerprints(db, 'a', [
      {
        sampleIndex: 0, timestampSecs: 10, phashHex: 'ffff000000000000', flippedPHashHex: 'ffff000000000001', grayBytes: Buffer.from([1]), frameDarkRatio: 0.1,
        lumaRange: 200, borderLtrb: '0,8,0,8', cropPHashHex: 'aaaa000000000000', cropFlippedPHashHex: 'bbbb000000000000', cropGrayBytes: Buffer.from([2, 3]),
      },
      { sampleIndex: 1, timestampSecs: 20, phashHex: '', flippedPHashHex: null, grayBytes: Buffer.alloc(0), frameDarkRatio: null, sampleState: 'unreadable' },
    ], { fingerprintKey: 'key' });

    assert.equal(cache.getFingerprintCounts(db, ['a'], 2, { fingerprintKey: 'key' }).get('a'), true);
    assert.deepEqual(cache.loadPHashRows(db, ['a'], 2, { fingerprintKey: 'key' }).map((row) => row.sample_state), [null, 'unreadable']);
    assert.deepEqual(cache.loadGraySampleRows(db, ['a'], 2, { fingerprintKey: 'key' }).map((row) => row.sample_state), [null, 'unreadable']);
    assert.equal(cache.loadPHashRows(db, ['a'], 2, { fingerprintKey: 'key' })[0].crop_phash_hex, 'aaaa000000000000');
    assert.deepEqual(cache.loadGraySampleRows(db, ['a'], 2, { fingerprintKey: 'key' })[0].crop_gray_bytes, Buffer.from([2, 3]));
    const stored = db.prepare('SELECT luma_range, border_ltrb, crop_phash_hex, crop_flipped_phash_hex, crop_gray_bytes FROM video_fingerprints ORDER BY sample_index').all();
    assert.deepEqual(stored[0], {
      luma_range: 200, border_ltrb: '0,8,0,8', crop_phash_hex: 'aaaa000000000000', crop_flipped_phash_hex: 'bbbb000000000000', crop_gray_bytes: Buffer.from([2, 3]),
    });
    assert.deepEqual(stored[1], { luma_range: null, border_ltrb: null, crop_phash_hex: null, crop_flipped_phash_hex: null, crop_gray_bytes: null });
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('a fingerprint table from an earlier version gains the newer columns', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    db.exec('ALTER TABLE video_fingerprints DROP COLUMN sample_state');
    db.exec('ALTER TABLE video_fingerprints DROP COLUMN crop_gray_bytes');
    cache.closeDb();
    const reopened = cache.openDb(folderPath, { mode: 'centralised', centralCachePath: tempRoot });
    const columns = reopened.prepare('PRAGMA table_info(video_fingerprints)').all().map((row) => row.name);
    assert.ok(columns.includes('sample_state'));
    assert.ok(columns.includes('crop_gray_bytes'));
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('fingerprint failures are scoped to the extraction settings key', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));

    cache.markFingerprintFailure(db, 'a', { fingerprintKey: 'samples:3:even' });

    assert.equal(cache.loadFingerprintFailureIds(db, ['a'], { fingerprintKey: 'samples:3:even' }).has('a'), true);
    assert.equal(cache.loadFingerprintFailureIds(db, ['a'], { fingerprintKey: 'samples:5:center' }).has('a'), false);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCache replaces stale rows when the same path gets a new id', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const filePath = path.join(folderPath, 'clip.mp4');
    cache.saveCache(db, [buildCachedVideo('old-id', filePath)]);
    insertFingerprint(db, 'old-id', 0);

    cache.saveCache(db, [buildCachedVideo('new-id', filePath, {
      sizeBytes: 42,
      thumbnails: ['thumbs/new-id/thumb_1.jpg'],
    })]);

    const rows = db.prepare('SELECT id, path, size_bytes FROM videos').all();
    const fingerprints = db.prepare('SELECT video_id FROM video_fingerprints').all();
    const thumbnails = db.prepare('SELECT video_id FROM thumbnails').all();

    assert.deepEqual(rows, [{ id: 'new-id', path: filePath, size_bytes: 42 }]);
    assert.deepEqual(fingerprints, []);
    assert.deepEqual(thumbnails, [{ video_id: 'new-id' }]);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCacheChunked replaces stale rows when the same path gets a new id', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const filePath = path.join(folderPath, 'clip.mp4');
    cache.saveCache(db, [buildCachedVideo('old-id', filePath)]);
    insertFingerprint(db, 'old-id', 0);

    await cache.saveCacheChunked(db, [buildCachedVideo('new-id', filePath, {
      sizeBytes: 84,
      thumbnails: ['thumbs/new-id/thumb_1.jpg'],
    })]);

    const rows = db.prepare('SELECT id, path, size_bytes FROM videos').all();
    const fingerprints = db.prepare('SELECT video_id FROM video_fingerprints').all();
    const thumbnails = db.prepare('SELECT video_id FROM thumbnails').all();

    assert.deepEqual(rows, [{ id: 'new-id', path: filePath, size_bytes: 84 }]);
    assert.deepEqual(fingerprints, []);
    assert.deepEqual(thumbnails, [{ video_id: 'new-id' }]);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('cache saves invalidate duplicate data when the same video id refers to a changed file', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const syncVideo = buildCachedVideo('sync-id', path.join(folderPath, 'sync.mp4'), { sizeBytes: 10, date: 100 });
    const chunkedVideo = buildCachedVideo('chunked-id', path.join(folderPath, 'chunked.mp4'), { sizeBytes: 20, date: 200 });
    cache.saveCache(db, [syncVideo, chunkedVideo]);
    for (const video of [syncVideo, chunkedVideo]) {
      insertFingerprint(db, video.id, 0);
      cache.saveVideoBurst(db, video.id, 'burst-key', 'ok', '[]');
      cache.saveAudioFingerprint(db, video.id, 'audio-key', 'ok', Buffer.alloc(8, 1));
      cache.updateVideoSignatures(db, video.id, { quick: `${video.id}-quick` });
      cache.markFingerprintFailure(db, video.id, { fingerprintKey: 'settings-a' });
    }

    cache.saveCache(db, [{ ...syncVideo, date: 101 }]);
    await cache.saveCacheChunked(db, [{ ...chunkedVideo, date: 201 }]);

    assert.deepEqual(db.prepare('SELECT video_id FROM video_fingerprints').all(), []);
    assert.deepEqual(db.prepare('SELECT video_id FROM video_bursts').all(), []);
    assert.deepEqual(db.prepare('SELECT video_id FROM video_audio_fingerprints').all(), []);
    assert.deepEqual(
      db.prepare(`
        SELECT id, file_signature_quick, signature_updated_at, fingerprint_failed_at, fingerprint_failure_key
        FROM videos ORDER BY id
      `).all(),
      [
        { id: 'chunked-id', file_signature_quick: null, signature_updated_at: null, fingerprint_failed_at: null, fingerprint_failure_key: null },
        { id: 'sync-id', file_signature_quick: null, signature_updated_at: null, fingerprint_failed_at: null, fingerprint_failure_key: null },
      ],
    );
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('sound fingerprints are stored per video with their state and read back under their key', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    cache.saveCache(db, ['a', 'b'].map((id) => buildCachedVideo(id, path.join(folderPath, `${id}.mp4`))));
    cache.saveAudioFingerprint(db, 'a', 'key-1', 'ok', Uint8Array.from([1, 0, 0, 0, 2, 0, 0, 0]));
    // Only ok rows keep words.
    cache.saveAudioFingerprint(db, 'b', 'key-1', 'silent', Buffer.alloc(4));
    cache.saveAudioFingerprint(db, 'b', 'key-1', 'unknown-state', null);

    const rows = cache.loadAudioFingerprints(db, ['a', 'b'], 'key-1');
    assert.deepEqual(rows.map(({ video_id, state, word_count }) => ({ video_id, state, word_count })), [
      { video_id: 'a', state: 'ok', word_count: 2 },
      { video_id: 'b', state: 'silent', word_count: 0 },
    ]);
    assert.equal(rows[0].words.readUInt32LE(4), 2);
    assert.equal(rows[1].words, null);
    assert.deepEqual(cache.loadAudioFingerprints(db, ['a'], 'key-2'), []);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('bursts are stored per video and read back only under their key', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const videos = ['a', 'b'].map((id) => buildCachedVideo(id, path.join(folderPath, `${id}.mp4`)));
    cache.saveCache(db, videos);
    cache.saveVideoBurst(db, 'a', 'key-1', 'ok', '[[[0,"00ff","ff00",null,null]]]');
    cache.saveVideoBurst(db, 'b', 'key-1', 'failed', 'ignored');
    // A later burst for the same video replaces the earlier one.
    cache.saveVideoBurst(db, 'a', 'key-1', 'ok', '[null]');

    assert.deepEqual(
      cache.loadVideoBursts(db, ['a', 'b'], 'key-1').map(({ video_id, state, frames_json }) => ({ video_id, state, frames_json })),
      [{ video_id: 'a', state: 'ok', frames_json: '[null]' }, { video_id: 'b', state: 'failed', frames_json: null }],
    );
    assert.deepEqual(cache.loadVideoBursts(db, ['a', 'b'], 'key-2'), []);

    cache.deleteVideosByIds(db, ['a']);
    assert.deepEqual(cache.loadVideoBursts(db, ['a'], 'key-1'), []);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCacheChunked round-trips cached video metadata, bookmarks, and thumbnails', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const filePath = path.join(folderPath, 'trip.mp4');
    const cachedVideo = buildCachedVideo('trip-1', filePath, {
      sizeBytes: 987654,
      date: 1_710_000_000_000,
      metadataDate: 1_710_000_000_123,
      metadataCheckedAt: 1_710_000_000_456,
      metadataVersion: 3,
      durationSecs: 91.5,
      fps: 29.97,
      status: 'keep',
      rating: 4,
      favorite: true,
      compatible: false,
      videoCodec: 'h264',
      audioCodec: 'aac',
      videoBitrate: 2_500_000,
      audioBitrate: 192_000,
      totalBitrate: 2_692_000,
      containerFormat: 'mp4',
      width: 1920,
      height: 1080,
      bookmarks: [12.5, 45, 88.25],
      osThumbnail: 'D:\\Thumbs\\trip.jpg',
      duplicateHash: 'dup-trip-1',
      thumbnails: [
        'thumbs/trip-1/thumb_1.jpg',
        'thumbs/trip-1/thumb_2.jpg',
      ],
    });

    await cache.saveCacheChunked(db, [cachedVideo]);

    const loadedMap = cache.loadCacheMap(db);
    const reloaded = loadedMap.get('trip-1');

    assert.equal(loadedMap.size, 1);
    assert.ok(reloaded);
    assert.equal(reloaded.path, filePath);
    assert.equal(reloaded.status, 'keep');
    assert.equal(reloaded.rating, 4);
    assert.equal(reloaded.favorite, true);
    assert.equal(reloaded.compatible, false);
    assert.equal(reloaded.durationSecs, 91.5);
    assert.equal(reloaded.fps, 29.97);
    assert.equal(reloaded.videoCodec, 'h264');
    assert.equal(reloaded.audioCodec, 'aac');
    assert.equal(reloaded.videoBitrate, 2_500_000);
    assert.equal(reloaded.audioBitrate, 192_000);
    assert.equal(reloaded.totalBitrate, 2_692_000);
    assert.equal(reloaded.containerFormat, 'mp4');
    assert.equal(reloaded.width, 1920);
    assert.equal(reloaded.height, 1080);
    assert.equal(reloaded.metadataVersion, 3);
    assert.equal(reloaded.metadataDate, 1_710_000_000_123);
    assert.equal(reloaded.metadataCheckedAt, 1_710_000_000_456);
    assert.equal(reloaded.duplicateHash, 'dup-trip-1');
    assert.equal(reloaded.osThumbnail, 'D:\\Thumbs\\trip.jpg');
    assert.deepEqual(reloaded.bookmarks, [12.5, 45, 88.25]);
    assert.deepEqual(reloaded.thumbnails, [
      'thumbs/trip-1/thumb_1.jpg',
      'thumbs/trip-1/thumb_2.jpg',
    ]);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCache reports and skips unchanged thumbnail rows', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const filePath = path.join(folderPath, 'stable.mp4');
    const video = buildCachedVideo('stable-1', filePath, {
      thumbnails: [
        'thumbs/stable-1/thumb_2.jpg',
        'thumbs/stable-1/thumb_1.jpg',
      ],
    });

    const firstStats = cache.saveCache(db, [video]);
    const secondStats = cache.saveCache(db, [video]);

    assert.deepEqual(firstStats, { thumbnailRowsWritten: 2, thumbnailRowsSkipped: 0 });
    assert.deepEqual(secondStats, { thumbnailRowsWritten: 0, thumbnailRowsSkipped: 2 });
    assert.deepEqual(
      db.prepare('SELECT idx, file_path FROM thumbnails WHERE video_id = ? ORDER BY idx').all('stable-1'),
      [
        { idx: 0, file_path: 'thumbs/stable-1/thumb_1.jpg' },
        { idx: 1, file_path: 'thumbs/stable-1/thumb_2.jpg' },
      ]
    );
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCacheChunked reports and skips unchanged thumbnail rows', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const filePath = path.join(folderPath, 'chunked-stable.mp4');
    const video = buildCachedVideo('chunked-stable-1', filePath, {
      thumbnails: [
        'thumbs/chunked-stable-1/thumb_1.jpg',
        'thumbs/chunked-stable-1/thumb_2.jpg',
      ],
    });

    const firstStats = await cache.saveCacheChunked(db, [video]);
    const secondStats = await cache.saveCacheChunked(db, [video]);

    assert.deepEqual(firstStats, { thumbnailRowsWritten: 2, thumbnailRowsSkipped: 0 });
    assert.deepEqual(secondStats, { thumbnailRowsWritten: 0, thumbnailRowsSkipped: 2 });
    assert.deepEqual(
      db.prepare('SELECT idx, file_path FROM thumbnails WHERE video_id = ? ORDER BY idx').all('chunked-stable-1'),
      [
        { idx: 0, file_path: 'thumbs/chunked-stable-1/thumb_1.jpg' },
        { idx: 1, file_path: 'thumbs/chunked-stable-1/thumb_2.jpg' },
      ]
    );
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('loadCacheMap can selectively hydrate requested video ids', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    cache.saveCache(db, [
      buildCachedVideo('keep-a', path.join(folderPath, 'keep-a.mp4'), {
        status: 'keep',
        durationSecs: 11,
        thumbnails: [
          'thumbs/keep-a/thumb_2.jpg',
          'thumbs/keep-a/thumb_1.jpg',
        ],
      }),
      buildCachedVideo('skip-b', path.join(folderPath, 'skip-b.mp4'), {
        status: 'delete',
        durationSecs: 22,
        thumbnails: ['thumbs/skip-b/thumb_1.jpg'],
      }),
      buildCachedVideo('keep-c', path.join(folderPath, 'keep-c.mp4'), {
        status: 'pending',
        durationSecs: 33,
        thumbnails: ['thumbs/keep-c/thumb_1.jpg'],
      }),
    ]);

    const loadedMap = cache.loadCacheMap(db, ['keep-c', 'keep-a', 'missing']);

    assert.deepEqual(Array.from(loadedMap.keys()).sort(), ['keep-a', 'keep-c']);
    assert.equal(loadedMap.get('keep-a')?.status, 'keep');
    assert.equal(loadedMap.get('keep-c')?.durationSecs, 33);
    assert.deepEqual(loadedMap.get('keep-a')?.thumbnails, [
      'thumbs/keep-a/thumb_1.jpg',
      'thumbs/keep-a/thumb_2.jpg',
    ]);
    assert.equal(loadedMap.has('skip-b'), false);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('updateVideoMetadataBatch applies metadata updates transactionally for multiple videos', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    insertVideo(db, 'b', path.join(folderPath, 'b.mp4'));
    db.prepare('UPDATE videos SET metadata_failed_at = 123, metadata_failure_reason = ? WHERE id IN (?, ?)')
      .run('old failure', 'a', 'b');

    cache.updateVideoMetadataBatch(db, [
      {
        videoId: 'a',
        metadataDate: 1000,
        metadataCheckedAt: 2000,
        metadataVersion: 2,
        durationSecs: 12.5,
        fps: 29.97,
        videoCodec: 'h264',
        audioCodec: 'aac',
        videoBitrate: 2_000_000,
        audioBitrate: 128_000,
        totalBitrate: 2_128_000,
        containerFormat: 'mp4',
        width: 1920,
        height: 1080,
      },
      {
        videoId: 'b',
        metadataDate: 3000,
        metadataCheckedAt: 4000,
        metadataVersion: 2,
        durationSecs: 45,
        fps: 60,
        videoCodec: 'hevc',
        audioCodec: 'aac',
        videoBitrate: 5_000_000,
        audioBitrate: 192_000,
        totalBitrate: 5_192_000,
        containerFormat: 'mov',
        width: 3840,
        height: 2160,
      },
    ]);

    const rows = db.prepare(`
      SELECT id, metadata_date, metadata_checked_at, metadata_version, metadata_failed_at, metadata_failure_reason,
             duration_secs, fps, video_codec, audio_codec, video_bitrate, audio_bitrate, total_bitrate,
             container_format, width, height
      FROM videos
      ORDER BY id
    `).all();

    assert.equal(rows[0].metadata_failed_at, null);
    assert.equal(rows[0].metadata_failure_reason, null);
    assert.equal(rows[0].metadata_date, 1000);
    assert.equal(rows[0].metadata_checked_at, 2000);
    assert.equal(rows[0].metadata_version, 2);
    assert.equal(rows[0].video_codec, 'h264');
    assert.equal(rows[1].metadata_failed_at, null);
    assert.equal(rows[1].metadata_failure_reason, null);
    assert.equal(rows[1].metadata_date, 3000);
    assert.equal(rows[1].metadata_checked_at, 4000);
    assert.equal(rows[1].metadata_version, 2);
    assert.equal(rows[1].video_codec, 'hevc');
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('updateVideoThumbnailMetadataBatch changes only generated media fields', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    cache.saveCache(db, [buildCachedVideo('a', path.join(folderPath, 'a.mp4'), {
      status: 'keep',
      rating: 4,
      metadataFailedAt: 123,
      metadataFailureReason: 'Invalid media data',
      thumbnails: ['thumbs/a/old.jpg'],
    })]);

    cache.updateVideoThumbnailMetadataBatch(db, [{
      videoId: 'a',
      thumbnails: ['thumbs/a/new-1.jpg', 'thumbs/a/new-2.jpg'],
      durationSecs: 15,
      videoCodec: 'h264',
      compatible: true,
    }]);

    let video = db.prepare('SELECT status, rating, duration_secs, video_codec, compatible, metadata_failed_at, metadata_failure_reason FROM videos WHERE id = ?').get('a');
    const thumbnails = db.prepare('SELECT file_path FROM thumbnails WHERE video_id = ? ORDER BY idx').all('a');
    assert.deepEqual(video, { status: 'keep', rating: 4, duration_secs: 15, video_codec: 'h264', compatible: 1, metadata_failed_at: 123, metadata_failure_reason: 'Invalid media data' });
    assert.deepEqual(thumbnails, [
      { file_path: 'thumbs/a/new-1.jpg' },
      { file_path: 'thumbs/a/new-2.jpg' },
    ]);

    cache.updateVideoThumbnailMetadataBatch(db, [{ videoId: 'a', metadataFailedAt: null, metadataFailureReason: null }]);
    video = db.prepare('SELECT metadata_failed_at, metadata_failure_reason FROM videos WHERE id = ?').get('a');
    assert.deepEqual(video, { metadata_failed_at: null, metadata_failure_reason: null });
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('updateVideoReviewStateBatch changes only requested review fields', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    cache.saveCache(db, [buildCachedVideo('a', path.join(folderPath, 'a.mp4'), {
      status: 'pending',
      rating: 1,
      favorite: false,
      bookmarks: [2],
      durationSecs: 15,
    })]);

    cache.updateVideoReviewStateBatch(db, [
      { id: 'a', changes: { status: 'keep', favorite: true } },
      { id: 'a', changes: { bookmarks: [2, 4.5] } },
    ]);

    const video = db.prepare('SELECT status, rating, favorite, bookmarks, duration_secs FROM videos WHERE id = ?').get('a');
    assert.deepEqual(video, {
      status: 'keep',
      rating: 1,
      favorite: 1,
      bookmarks: '[2,4.5]',
      duration_secs: 15,
    });
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('saveCache with a stale snapshot does not undo review changes', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const video = buildCachedVideo('a', path.join(folderPath, 'a.mp4'), { status: 'pending', rating: 0, thumbnails: ['t/1.jpg'] });
    cache.saveCache(db, [video]);
    cache.updateVideoReviewStateBatch(db, [
      { id: 'a', changes: { status: 'keep', rating: 4, favorite: true, bookmarks: [3] } },
    ]);

    cache.saveCache(db, [{ ...video, thumbnails: [] }]);

    const row = db.prepare('SELECT status, rating, favorite, bookmarks FROM videos WHERE id = ?').get('a');
    assert.deepEqual(row, { status: 'keep', rating: 4, favorite: 1, bookmarks: '[3]' });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM thumbnails WHERE video_id = ?').get('a').n, 0);

    // A changed file is new content, so its review state is reset.
    cache.saveCache(db, [{ ...video, date: (video.date ?? 0) + 1, status: 'pending', rating: 0, favorite: false, bookmarks: [] }]);
    assert.deepEqual(
      db.prepare('SELECT status, rating, favorite, bookmarks FROM videos WHERE id = ?').get('a'),
      { status: 'pending', rating: 0, favorite: 0, bookmarks: null },
    );
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('updateVideoReviewStateBatch rejects missing rows without partially saving the batch', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    cache.saveCache(db, [buildCachedVideo('a', path.join(folderPath, 'a.mp4'), {
      status: 'pending',
    })]);

    assert.throws(
      () => cache.updateVideoReviewStateBatch(db, [
        { id: 'a', changes: { status: 'keep' } },
        { id: 'missing', changes: { status: 'delete' } },
      ]),
      (error) => error.code === 'CACHE_VIDEO_NOT_FOUND',
    );

    const video = db.prepare('SELECT status FROM videos WHERE id = ?').get('a');
    assert.deepEqual(video, { status: 'pending' });
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('markMetadataFailuresBatch records failure state for multiple videos', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    insertVideo(db, 'a', path.join(folderPath, 'a.mp4'));
    insertVideo(db, 'b', path.join(folderPath, 'b.mp4'));

    cache.markMetadataFailuresBatch(db, [
      { videoId: 'a', reason: 'ffprobe failed' },
      { videoId: 'b', reason: 'stream missing' },
    ]);

    const rows = db.prepare('SELECT id, metadata_failed_at, metadata_failure_reason FROM videos ORDER BY id').all();
    assert.equal(typeof rows[0].metadata_failed_at, 'number');
    assert.equal(rows[0].metadata_failure_reason, 'ffprobe failed');
    assert.equal(typeof rows[1].metadata_failed_at, 'number');
    assert.equal(rows[1].metadata_failure_reason, 'stream missing');
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('pruneStaleVideosBefore removes videos not touched by the latest folder sync and cascades artifacts', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const stalePath = path.join(folderPath, 'stale.mp4');
    const keepPath = path.join(folderPath, 'keep.mp4');
    cache.saveCache(db, [
      buildCachedVideo('stale-id', stalePath, {
        thumbnails: ['thumbs/stale-id/thumb_1.jpg'],
      }),
      buildCachedVideo('keep-id', keepPath, {
        thumbnails: ['thumbs/keep-id/thumb_1.jpg'],
      }),
    ], { updatedAt: 10 });
    insertFingerprint(db, 'stale-id', 0);
    insertFingerprint(db, 'keep-id', 0);

    cache.saveCache(db, [
      buildCachedVideo('keep-id', keepPath, {
        status: 'keep',
        thumbnails: ['thumbs/keep-id/thumb_1.jpg'],
      }),
    ], { updatedAt: 20 });

    const removed = cache.pruneStaleVideosBefore(db, 20);
    const rows = db.prepare('SELECT id FROM videos ORDER BY id').all();
    const thumbnails = db.prepare('SELECT video_id FROM thumbnails ORDER BY video_id').all();
    const fingerprints = db.prepare('SELECT video_id FROM video_fingerprints ORDER BY video_id').all();

    assert.deepEqual(removed, ['stale-id']);
    assert.deepEqual(rows, [{ id: 'keep-id' }]);
    assert.deepEqual(thumbnails, [{ video_id: 'keep-id' }]);
    assert.deepEqual(fingerprints, [{ video_id: 'keep-id' }]);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('pruneStaleVideosBefore can return video paths for scan diagnostics', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const stalePath = path.join(folderPath, 'stale.mp4');
    const keepPath = path.join(folderPath, 'keep.mp4');
    cache.saveCache(db, [
      buildCachedVideo('stale-id', stalePath),
      buildCachedVideo('keep-id', keepPath),
    ], { updatedAt: 10 });
    cache.saveCache(db, [buildCachedVideo('keep-id', keepPath)], { updatedAt: 20 });

    const removed = cache.pruneStaleVideosBefore(db, 20, { details: true });

    assert.deepEqual(removed, [{ id: 'stale-id', path: stalePath }]);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('resolveCachePaths gives underscore-similar folders distinct central cache files', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-cache-key-'));
  try {
    const options = { mode: 'centralised', defaultCentralRoot: tempRoot };
    const first = cache.resolveCachePaths('X:\\Fixture\\Folder__', options);
    const second = cache.resolveCachePaths('X:\\Fixture\\Folder___', options);

    assert.notEqual(first.dbPath, second.dbPath);
    assert.notEqual(first.thumbRootDir, second.thumbRootDir);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('migrateLegacyCacheKeyIfNeeded copies old cache db and sidecars to hashed path', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-cache-migrate-key-'));
  try {
    const options = { mode: 'centralised', defaultCentralRoot: tempRoot };
    const paths = cache.resolveCachePaths('X:\\Fixture\\Folder__', options);
    const legacyThumb = path.join(tempRoot, 'thumbs', 'legacy', 'thumb.jpg');
    await fs.mkdir(path.dirname(legacyThumb), { recursive: true });
    await fs.writeFile(paths.legacyDbPath, 'db');
    await fs.writeFile(paths.legacyDbPath + '-wal', 'wal');
    await fs.writeFile(paths.legacyDbPath + '-shm', 'shm');
    await fs.writeFile(legacyThumb, 'thumb');

    const migrated = await cache.migrateLegacyCacheKeyIfNeeded(paths);

    assert.equal(migrated, true);
    assert.equal(await fs.readFile(paths.dbPath, 'utf8'), 'db');
    assert.equal(await fs.readFile(paths.dbPath + '-wal', 'utf8'), 'wal');
    assert.equal(await fs.readFile(paths.dbPath + '-shm', 'utf8'), 'shm');
    assert.equal(await fs.readFile(paths.legacyDbPath, 'utf8'), 'db');
    assert.equal(await fs.readFile(paths.legacyDbPath + '-wal', 'utf8'), 'wal');
    assert.equal(await fs.readFile(paths.legacyDbPath + '-shm', 'utf8'), 'shm');
    assert.equal(await fs.readFile(legacyThumb, 'utf8'), 'thumb');
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('resolveCachePaths shortens cache keys that would exceed a safe SQLite path length', async (t) => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-cache-long-key-'));
  try {
    const shortCacheRoot = path.join(tempRoot, 'short');
    const cacheRoot = path.join(tempRoot, 'a'.repeat(30));
    const folderPath = `X:\\${'long-folder-name\\'.repeat(10)}video`;
    const paths = cache.resolveCachePaths(folderPath, { mode: 'centralised', defaultCentralRoot: cacheRoot });
    const shortRootPaths = cache.resolveCachePaths(folderPath, { mode: 'centralised', defaultCentralRoot: shortCacheRoot });

    assert.match(path.basename(paths.dbPath), /^[a-zA-Z0-9_.-]+-[a-f0-9]{12}\.db$/);
    assert.ok(paths.dbPath.length <= 240);
    assert.ok(paths.folderKey.length <= 96);
    assert.equal(paths.folderKey, shortRootPaths.folderKey);
    assert.ok(paths.legacyDbPaths[0].length > paths.dbPath.length);

    await fs.mkdir(cacheRoot, { recursive: true });
    const verboseThumb = path.join(
      cacheRoot,
      'thumbs',
      path.basename(paths.legacyDbPaths[0], '.db'),
      'video-id',
      'thumb_01.jpg',
    );
    await fs.mkdir(path.dirname(verboseThumb), { recursive: true });
    await fs.writeFile(paths.legacyDbPaths[0], 'db');
    await fs.writeFile(paths.legacyDbPaths[0] + '-wal', 'wal');
    await fs.writeFile(paths.legacyDbPaths[0] + '-shm', 'shm');
    await fs.writeFile(verboseThumb, 'thumb');
    const migrated = await cache.migrateLegacyCacheKeyIfNeeded(paths);

    assert.equal(migrated, true);
    assert.equal(await fs.readFile(paths.dbPath, 'utf8'), 'db');
    assert.equal(await fs.readFile(paths.dbPath + '-wal', 'utf8'), 'wal');
    assert.equal(await fs.readFile(paths.dbPath + '-shm', 'utf8'), 'shm');
    assert.equal(await fs.readFile(paths.legacyDbPaths[0], 'utf8'), 'db');
    assert.equal(await fs.readFile(paths.legacyDbPaths[0] + '-wal', 'utf8'), 'wal');
    assert.equal(await fs.readFile(paths.legacyDbPaths[0] + '-shm', 'utf8'), 'shm');
    assert.equal(await fs.readFile(verboseThumb, 'utf8'), 'thumb');
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('resolveCachePaths keeps distributed cache paths independent of central cache keys', async () => {
  const folderPath = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-distributed-cache-'));
  try {
    const paths = cache.resolveCachePaths(folderPath, { mode: 'distributed' });

    assert.equal(paths.dbPath, path.join(folderPath, '.videocull', 'cache.db'));
    assert.equal(paths.thumbRootDir, path.join(folderPath, '.videocull', 'thumbs'));
    assert.ok(paths.folderKey);
  } finally {
    await fs.rm(folderPath, { recursive: true, force: true });
  }
});

test('deleteDb suppresses missing files but propagates real unlink failures', () => {
  const folderPath = 'D:\\Media';
  const cacheOptions = { mode: 'centralised', defaultCentralRoot: 'D:\\Cache' };
  const missingPaths = [];

  assert.doesNotThrow(() => cache.deleteDb(folderPath, cacheOptions, { quiet: true }, (filePath) => {
    missingPaths.push(filePath);
    const error = new Error('already gone');
    error.code = 'ENOENT';
    throw error;
  }));
  assert.equal(missingPaths.length, 3);

  assert.throws(
    () => cache.deleteDb(folderPath, cacheOptions, { quiet: true }, () => {
      const error = new Error('cache is locked');
      error.code = 'EPERM';
      throw error;
    }),
    (error) => error.code === 'EPERM' && error.message === 'cache is locked'
  );

  let unlinkCount = 0;
  assert.throws(
    () => cache.deleteDb(folderPath, cacheOptions, { quiet: true }, () => {
      unlinkCount += 1;
      if (unlinkCount !== 2) return;
      const error = new Error('WAL is locked');
      error.code = 'EACCES';
      throw error;
    }),
    (error) => error.code === 'EACCES' && error.message === 'WAL is locked'
  );
});

test('per-drive caches on macOS and Linux go to the mounted drive, or home for the system disk', { skip: process.platform === 'win32' }, () => {
  const rootOf = (folder) => path.dirname(cache.resolveCachePaths(folder, { mode: 'per-drive', username: 'me' }).dbPath);
  assert.equal(rootOf('/Volumes/Footage/2024/trip'), '/Volumes/Footage/.videocull/cache');
  assert.equal(rootOf('/run/media/me/Footage/trip'), '/run/media/me/Footage/.videocull/cache');
  assert.equal(rootOf('/mnt/nas/trip'), '/mnt/nas/.videocull/cache');
  assert.equal(rootOf('/home/me/Videos'), path.join(os.homedir(), '.videocull', 'cache'));
});

test('thumbnail seek times are stored with the frames and survive a cache save without times', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;

  try {
    const video = buildCachedVideo('a', path.join(folderPath, 'a.mp4'), { thumbnails: ['thumbs/a/thumb_01.jpg', 'thumbs/a/thumb_03.jpg'] });
    cache.saveCache(db, [video]);
    // A legacy row: frames without times, generation unknown.
    let [loaded] = cache.loadCacheVideos(db);
    assert.deepEqual(loaded.thumbSeekSecs, [null, null]);
    assert.equal(loaded.thumbGeneration, 'legacy');

    // Slot 2 is missing: the times stay paired with their own frames.
    cache.updateVideoThumbnailMetadataBatch(db, [{
      videoId: 'a',
      thumbnails: ['thumbs/a/thumb_01.jpg', 'thumbs/a/thumb_03.jpg'],
      thumbSeekSecs: [3.25, 9],
      thumbGeneration: 'v2-seek-times',
    }]);
    [loaded] = cache.loadCacheVideos(db);
    assert.deepEqual(loaded.thumbSeekSecs, [3.25, 9]);
    assert.equal(loaded.thumbGeneration, 'v2-seek-times');

    // Same names, new times: rewritten.
    cache.updateVideoThumbnailMetadataBatch(db, [{ videoId: 'a', thumbnails: loaded.thumbnails, thumbSeekSecs: [3.5, 9] }]);
    assert.deepEqual(cache.loadCacheVideos(db)[0].thumbSeekSecs, [3.5, 9]);

    // A renderer save carries no times and must not erase them.
    cache.saveCache(db, [{ ...video, thumbSeekSecs: undefined }]);
    assert.deepEqual(cache.loadCacheVideos(db)[0].thumbSeekSecs, [3.5, 9]);
  } finally {
    cache.closeDb?.(db);
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('loadCacheVideosReadOnly reads closed DBs without pooling, skips missing DBs, reuses open ones, falls back on old schemas, and rethrows corruption', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;
  const cacheOptions = { mode: 'centralised', defaultCentralRoot: tempRoot };

  try {
    cache.saveCache(db, [buildCachedVideo('a', path.join(folderPath, 'a.mp4'), { thumbnails: ['thumbs/a/thumb_01.jpg'] })]);
    cache.closeDb();

    // 1. Reads from a closed DB without increasing opened count.
    const openedBeforeClosedRead = cache.getDbConnectionStats().opened;
    const fromClosed = await cache.loadCacheVideosReadOnly(folderPath, cacheOptions);
    assert.equal(fromClosed.length, 1);
    assert.equal(fromClosed[0].id, 'a');
    assert.equal(cache.getDbConnectionStats().opened, openedBeforeClosedRead);

    // 2. Returns [] for a missing DB without creating the DB file or its parent directory.
    const missingFolder = path.join(tempRoot, 'missing-folder');
    const missingCacheOptions = { mode: 'centralised', defaultCentralRoot: path.join(tempRoot, 'missing-central') };
    const missingDbPath = cache.resolveCachePath(missingFolder, missingCacheOptions);
    assert.deepEqual(await cache.loadCacheVideosReadOnly(missingFolder, missingCacheOptions), []);
    await assert.rejects(fs.access(missingDbPath));
    await assert.rejects(fs.access(path.dirname(missingDbPath)));

    // 3. Reuses an already-open pooled DB handle.
    cache.openDb(folderPath, cacheOptions);
    const openedWhilePooled = cache.getDbConnectionStats().opened;
    const fromPool = await cache.loadCacheVideosReadOnly(folderPath, cacheOptions);
    assert.equal(fromPool.length, 1);
    assert.equal(cache.getDbConnectionStats().opened, openedWhilePooled);
    cache.closeDb();

    // 4. Falls back to normal open when an older DB lacks thumbnails.seek_secs.
    const legacyFolder = path.join(tempRoot, 'legacy-folder');
    await fs.mkdir(legacyFolder, { recursive: true });
    const legacyDbPath = cache.resolveCachePath(legacyFolder, cacheOptions);
    await fs.mkdir(path.dirname(legacyDbPath), { recursive: true });
    const Database = require('better-sqlite3');
    const legacyDb = new Database(legacyDbPath);
    legacyDb.exec(`
      CREATE TABLE videos (id TEXT PRIMARY KEY, filename TEXT NOT NULL, path TEXT UNIQUE NOT NULL, size_bytes INTEGER, file_date INTEGER, metadata_date INTEGER, duplicate_hash TEXT, status TEXT DEFAULT 'pending', bookmarks TEXT, rating INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0);
      CREATE TABLE thumbnails (video_id TEXT NOT NULL, idx INTEGER NOT NULL, file_path TEXT NOT NULL, PRIMARY KEY (video_id, idx));
    `);
    insertVideo(legacyDb, 'leg', path.join(legacyFolder, 'leg.mp4'));
    legacyDb.prepare('INSERT INTO thumbnails (video_id, idx, file_path) VALUES (?, 0, ?)').run('leg', 'thumbs/leg/thumb_01.jpg');
    legacyDb.close();

    const fromLegacy = await cache.loadCacheVideosReadOnly(legacyFolder, cacheOptions);
    assert.equal(fromLegacy.length, 1);
    assert.equal(fromLegacy[0].id, 'leg');
    assert.deepEqual(fromLegacy[0].thumbnails, ['thumbs/leg/thumb_01.jpg']);
    cache.closeDb();

    // 5. Rethrows on a corrupt DB file instead of opening it read-write.
    const corruptFolder = path.join(tempRoot, 'corrupt-folder');
    const corruptDbPath = cache.resolveCachePath(corruptFolder, cacheOptions);
    await fs.mkdir(path.dirname(corruptDbPath), { recursive: true });
    await fs.writeFile(corruptDbPath, 'not a sqlite db');
    await assert.rejects(cache.loadCacheVideosReadOnly(corruptFolder, cacheOptions));
    assert.equal(await fs.readFile(corruptDbPath, 'utf8'), 'not a sqlite db');
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('loadDuplicateFolderStateBatch and loadAudioFingerprintsBatch read closed DBs without pooling and return empty state for missing DBs', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;
  const cacheOptions = { mode: 'centralised', defaultCentralRoot: tempRoot };
  const { executeCacheOperation } = require('../../electron/cache-worker-operations');

  try {
    cache.saveCache(db, [buildCachedVideo('a', path.join(folderPath, 'a.mp4'))]);
    cache.saveAudioFingerprint(db, 'a', 'audio-k1', 'noAudio', null);
    cache.closeDb();

    const openedBefore = cache.getDbConnectionStats().opened;
    const missingFolder = path.join(tempRoot, 'missing-folder');

    const dupStates = await executeCacheOperation('loadDuplicateFolderStateBatch', {
      cacheOptions,
      entries: [
        { folderPath, videoIds: ['a'] },
        { folderPath: missingFolder, videoIds: ['b'] },
      ],
      settings: { fingerprintKey: 'fp1', sampleCount: 3, comparisonMode: 'phash' },
    });
    assert.equal(dupStates.length, 2);
    assert.equal(dupStates[0].signatureRows.length, 1);
    assert.deepEqual(dupStates[1].signatureRows, []);

    const audioResults = await executeCacheOperation('loadAudioFingerprintsBatch', {
      cacheOptions,
      entries: [
        { folderPath, videoIds: ['a'] },
        { folderPath: missingFolder, videoIds: ['b'] },
      ],
      audioKey: 'audio-k1',
    });
    assert.equal(audioResults.length, 2);
    assert.equal(audioResults[0].rows.length, 1);
    assert.equal(audioResults[0].rows[0].state, 'noAudio');
    assert.deepEqual(audioResults[1].rows, []);

    assert.equal(cache.getDbConnectionStats().opened, openedBefore);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('tags are saved with review changes, loaded with the video, and only touched by a full record when it may', async (t) => {
  const setup = await openTempCacheDb(t);
  if (!setup) return;
  const { tempRoot, folderPath, db } = setup;
  const red = { id: 'tag-red', name: 'Red', color: '#ff0000' };
  const blue = { id: 'tag-blue', name: 'Blue', color: '#0000ff' };
  const tagsOf = (id) => cache.loadCacheVideos(db, [id])[0].tags;

  try {
    const video = buildCachedVideo('a', path.join(folderPath, 'a.mp4'), { status: 'pending' });
    cache.saveCache(db, [video]);
    assert.deepEqual(tagsOf('a'), []);

    cache.updateVideoReviewStateBatch(db, [{ id: 'a', changes: { tags: [red, blue] } }]);
    assert.deepEqual(tagsOf('a'), [blue, red]);

    // The vocabulary's name wins when the tags are saved again; an unused definition is dropped.
    cache.updateVideoReviewStateBatch(db, [{ id: 'a', changes: { tags: [{ ...red, name: 'Crimson' }] } }]);
    assert.deepEqual(tagsOf('a'), [{ ...red, name: 'Crimson' }]);
    assert.deepEqual(db.prepare('SELECT id FROM tags').all(), [{ id: 'tag-red' }]);

    // A stale full record leaves the tags alone; a changed file starts without tags.
    cache.saveCache(db, [{ ...video, tags: [] }]);
    assert.equal(tagsOf('a').length, 1);
    cache.saveCache(db, [{ ...video, date: (video.date ?? 0) + 1, tags: [] }]);
    assert.deepEqual(tagsOf('a'), []);

    // A row new to this DB (moved in from another folder's cache) brings its tags.
    cache.saveCache(db, [{ ...buildCachedVideo('b', path.join(folderPath, 'b.mp4')), tags: [blue] }]);
    assert.deepEqual(tagsOf('b'), [blue]);

    // Removing the video removes its tags.
    cache.deleteVideosByIds(db, ['b']);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM video_tags').get().n, 0);
  } finally {
    cache.closeDb();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
