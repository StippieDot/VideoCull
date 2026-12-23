const path = require('path');
const fs = require('fs/promises');
const os = require('os');
const crypto = require('crypto');
const { processingPause } = require('./processing-pause');
const { processingScheduler } = require('./processing-scheduler');
const mediaProcess = require('./media-process');
const { pathKey } = require('./path-key');
const { liveThumbDir, genThumbDir } = require('./thumb-dirs');
const { frameDarkRatio } = require('./duplicate-utils');
const { createRunToken, cancelRun, toFfmpegInputPath } = mediaProcess;

let thumbToken = null;
let metadataToken = null;

/**
 * Which files a run must leave alone (a delete, rename or move is about to touch them) and which
 * it is working on right now. One per run, so a new run starts with nothing skipped.
 */
function createRunFiles() {
  const skipped = new Set();
  const active = new Map();
  return {
    skip(paths) { for (const filePath of paths) skipped.add(pathKey(filePath)); },
    isSkipped: (filePath) => skipped.has(pathKey(filePath)),
    begin(filePath) {
      const key = pathKey(filePath);
      active.set(key, (active.get(key) ?? 0) + 1);
      return () => {
        const left = (active.get(key) ?? 1) - 1;
        if (left > 0) active.set(key, left);
        else active.delete(key);
      };
    },
    isActive: (filePath) => active.has(pathKey(filePath)),
  };
}
let thumbFiles = createRunFiles();
let metadataFiles = createRunFiles();
const METADATA_SCHEMA_VERSION = 2;
const DEFAULT_SINGLE_THUMBNAIL_BELOW_SECS = 10;

/** Videos shorter than this get one thumbnail; 0 turns that off. Anything unusable means the default. */
function resolveSingleThumbnailCutoff(value) {
  const secs = Number(value);
  return value != null && Number.isFinite(secs) && secs >= 0 ? secs : DEFAULT_SINGLE_THUMBNAIL_BELOW_SECS;
}
// A single-frame seek normally takes well under a second. These limits only stop a hung decoder,
// or a file on a very slow share, from holding a worker slot for the rest of the run.
const FRAME_EXTRACTION_TIMEOUT_MS = 120_000;
const VIDEO_EXTRACTION_BUDGET_MS = 300_000;
// Looking for a brighter frame is optional, so all tries for one video together get far less.
const DARK_SEARCH_BUDGET_MS = 30_000;

function parseFpsRational(value) {
  if (!value || value === '0/0') return null;
  const [rawNum, rawDen] = String(value).split('/');
  const num = Number(rawNum);
  const den = Number(rawDen);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return Math.round((num / den) * 100) / 100;
}

function parseBitrate(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null;
}

/**
 * Get duration, creation_time, codec, resolution, fps, and bitrate via ffprobe.
 */
async function getVideoMetadata(filePath, token = createRunToken()) {
  const stat = await fs.stat(filePath);
  if (stat.size < 1) {
    throw new Error('Empty video file (0 bytes)');
  }
  const metadata = await mediaProcess.probe(filePath, token);
  const duration = Number(metadata.format.duration) || 0;
  const formatBitrate = parseBitrate(metadata.format.bit_rate);
  const calculatedTotalBitrate = !formatBitrate && duration > 0 && stat.size
    ? Math.round((stat.size * 8) / duration)
    : null;
  const totalBitrate = formatBitrate ?? calculatedTotalBitrate;
  // Try to extract creation_time from format tags (camera date)
  let creationTime = null;
  const tags = metadata.format.tags;
  if (tags) {
    const raw = tags.creation_time || tags.Creation_Time || tags.CREATION_TIME;
    if (raw) {
      const parsed = new Date(raw).getTime();
      // FFmpeg 9 reports an unset ASF/WMV creation date as exactly 1970-01-01T00:00:00Z; that is
      // "no date". Earlier dates are real (digitised footage) and stay.
      if (!isNaN(parsed) && parsed !== 0) creationTime = parsed;
    }
  }

  const streams = metadata.streams;
  const videoStream = streams.find((stream) => stream.codec_type === 'video');
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  const audioBitrate = parseBitrate(audioStream?.bit_rate);
  const parsedVideoBitrate = parseBitrate(videoStream?.bit_rate);
  const derivedVideoBitrate = !parsedVideoBitrate && totalBitrate && audioBitrate
    ? Math.max(0, totalBitrate - audioBitrate)
    : null;
  const fps =
    parseFpsRational(videoStream?.avg_frame_rate) ??
    parseFpsRational(videoStream?.r_frame_rate) ??
    null;

  return {
    duration,
    creationTime,
    videoCodec: videoStream?.codec_name ?? null,
    audioCodec: audioStream?.codec_name ?? null,
    videoBitrate: parsedVideoBitrate ?? derivedVideoBitrate,
    audioBitrate,
    totalBitrate,
    containerFormat: metadata.format.format_name ?? null,
    width: videoStream?.width ?? null,
    height: videoStream?.height ?? null,
    fps,
    metadataVersion: METADATA_SCHEMA_VERSION,
    metadataCheckedAt: Date.now(),
  };
}

function mediaProbeOrNull(filePath, token) {
  return getVideoMetadata(filePath, token).catch(() => null);
}

/**
 * Calculate N evenly-spaced timestamps.
 * Handles very short videos gracefully.
 */
function calculateTimestamps(duration, count, skipDelaySecs, singleBelowSecs = DEFAULT_SINGLE_THUMBNAIL_BELOW_SECS) {
  if (duration <= 0) return [0];
  if (duration < singleBelowSecs) return [duration * 0.5];

  const start = skipDelaySecs;
  const end = duration * 0.97;

  // For very short videos, or videos where the intro skip would pass the safe
  // capture range, take a single frame in the middle.
  if (duration < skipDelaySecs || end <= start) {
    return [duration * 0.5];
  }

  // Normal videos:
  const timestamps = [];

  const step = (end - start) / count;
  for (let i = 0; i < count; i++) {
    const timestamp = start + (step * 0.5) + (step * i);
    timestamps.push(Math.round(timestamp * 100) / 100);
  }
  
  return timestamps;
}

function expectedThumbnailCount(duration, count, skipDelaySecs, singleBelowSecs = DEFAULT_SINGLE_THUMBNAIL_BELOW_SECS) {
  if (duration != null && duration > 0) {
    const end = duration * 0.97;
    if (duration < singleBelowSecs || duration < skipDelaySecs || end <= skipDelaySecs) return 1;
  }
  return count;
}

/**
 * A single stored frame is never rebuilt on its own. Changing the cut-off must not regenerate existing
 * thumbnails silently, and one frame cannot be told apart from a short video's deliberate single frame.
 */
const thumbnailSetIncomplete = (storedCount, expectedCount) => storedCount < expectedCount && storedCount !== 1;

async function isNonemptyFile(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

async function getReusableThumbnailPaths(existingNames, videoThumbDir, expectedCount) {
  const jpgNames = existingNames.filter((name) => name.toLowerCase().endsWith('.jpg'));
  if (jpgNames.length !== expectedCount) return null;

  const existingByLowerName = new Map(jpgNames.map((name) => [name.toLowerCase(), name]));
  const expectedNames = Array.from(
    { length: expectedCount },
    (_, index) => `thumb_${String(index + 1).padStart(2, '0')}.jpg`
  );
  const reusablePaths = expectedNames.map((name) => {
    const existingName = existingByLowerName.get(name);
    return existingName ? path.join(videoThumbDir, existingName) : null;
  });
  if (reusablePaths.some((filePath) => filePath === null)) return null;

  const completePaths = reusablePaths;
  const nonempty = await Promise.all(completePaths.map((filePath) => isNonemptyFile(filePath)));
  return nonempty.every(Boolean) ? completePaths : null;
}

const THUMB_SOURCE_MARKER = '.source';
// Thumbnails made before frame times were stored are 'legacy' and open Review at the start.
// 'v3-smart' sets can hold a frame moved within its slot to avoid a dark one; nothing reads the value
// to decide on a rebuild, so older sets are kept as they are.
const THUMB_GENERATION = 'v3-smart';

// A frame is dark when this share of its pixels is near black: the same rule partial clips use.
const DARK_THUMB_RATIO = 0.8;
// A candidate replaces a dark frame only when it is clearly less dark, and stops the search once it is not dark.
const DARK_RATIO_GAIN = 0.1;
// Where candidates are taken, as shares of the slot width either side of the frame.
// shortcut: at most 4 tries per dark slot; widen the set if dark frames stay common in practice.
const DARK_CANDIDATE_OFFSETS = [0.35, -0.35, 0.15, -0.15];

// Thumbnails are only reusable if they were made from the video's current contents. The marker records
// size:mtime at generation time; folders from before the marker fall back to comparing thumbnail age.
async function thumbnailsMatchSource(video, videoThumbDir, thumbnailPaths) {
  const sourceKey = `${video.sizeBytes}:${video.date}`;
  const marker = await fs.readFile(path.join(videoThumbDir, THUMB_SOURCE_MARKER), 'utf8').catch(() => null);
  if (marker !== null) return marker === sourceKey;
  if (!Number.isFinite(video.date)) return true;
  const stats = await Promise.all(thumbnailPaths.map((filePath) => fs.stat(filePath)));
  return stats.every((stat) => stat.mtimeMs >= video.date);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForProcessing(token) {
  return processingPause.checkpoint(
    () => Boolean(token?.cancelled),
    () => new Error('Cancelled'),
  );
}

async function runProcessingActivity(token, operation) {
  await waitForProcessing(token);
  const finish = processingPause.beginActivity();
  try {
    return await operation();
  } finally {
    finish();
  }
}

function getGpuCooldownMs(config = {}) {
  if (!config.hardwareAccel) return 0;
  const configured = Number(config.gpuCooldownMs);
  if (Number.isFinite(configured) && configured >= 0) {
    return Math.min(10000, configured);
  }
  return 1250;
}

function getGpuCooldownBatchSize(config = {}, concurrentLimit) {
  if (!config.hardwareAccel) return 0;
  const configured = Number(config.gpuCooldownBatchSize);
  if (Number.isInteger(configured) && configured > 0) {
    return Math.max(concurrentLimit, Math.min(2000, configured));
  }
  const thumbsPerVideo = Math.max(1, Number(config.thumbsPerVideo) || 6);
  const frameBudget = Math.max(75, Math.floor(1200 / thumbsPerVideo));
  return Math.max(concurrentLimit, Math.min(500, frameBudget));
}


/**
 * Fast seeking (-ss before -i). Same arguments, in the same order, that the previous
 * fluent-ffmpeg command builder produced.
 */
function buildFrameArgs(videoPath, seekTime, outputPath, config) {
  const args = ['-ss', String(seekTime)];
  if (config.hardwareAccel) args.push('-hwaccel', 'auto');
  args.push('-i', toFfmpegInputPath(videoPath), '-y', '-vframes', '1', '-filter:v', 'scale=320:-1', '-q:v', '5');
  // Limit CPU threads to prevent massive spikes when processing parallel
  if (config.cpuThreadsLimited !== false) args.push('-threads', '1');
  args.push(outputPath);
  return args;
}

/**
 * Shared by every frame attempt of one video (slots, retries and the t=0 fallback), so one
 * troublesome file holds a worker for at most this long. Only time spent inside attempts counts:
 * a pause between frames must not use up the budget of a healthy video.
 */
function createExtractionBudget() {
  return { remainingMs: VIDEO_EXTRACTION_BUDGET_MS, timedOut: false };
}

/**
 * One video's search for brighter frames. Its budget is its own: a try that hangs ends the search,
 * never the extraction of the frames that are still to come.
 */
function createDarkSearch() {
  return { exhausted: false, budget: { remainingMs: DARK_SEARCH_BUDGET_MS, timedOut: false } };
}

/**
 * Extract a single frame from a video at a given timestamp, retrying at nearby offsets. Resolves the
 * path and the time the frame was really taken at (a retry offset, not the requested time).
 * After any attempt times out, no further attempts are made for this video: a decoder that hung
 * once on a file usually hangs again at the next offset.
 */
async function extractFrame(videoPath, timestamp, outputPath, config, token, budget, { retry = true } = {}) {
  const attempts = retry ? Array.from(new Set([
    timestamp,
    Math.max(0, timestamp + 0.25),
    Math.max(0, timestamp - 0.25),
    Math.max(0, timestamp + 0.75),
    Math.max(0, timestamp - 0.75),
  ])) : [timestamp];

  for (let attemptIndex = 0; ; attemptIndex++) {
    if (token.cancelled) throw new Error('Cancelled');
    if (budget.timedOut || budget.remainingMs <= 0) {
      budget.timedOut = true;
      throw new Error('Frame extraction stopped for this video after a timeout');
    }
    const startedAt = Date.now();
    try {
      await mediaProcess.runFfmpeg(
        buildFrameArgs(videoPath, attempts[attemptIndex], outputPath, config),
        token,
        { timeoutMs: Math.min(FRAME_EXTRACTION_TIMEOUT_MS, budget.remainingMs) },
      );
      return { path: outputPath, seekSecs: attempts[attemptIndex] };
    } catch (err) {
      if (err?.code === 'ETIMEDOUT') budget.timedOut = true;
      if (budget.timedOut || attemptIndex >= attempts.length - 1 || token.cancelled) throw err;
    } finally {
      budget.remainingMs -= Date.now() - startedAt;
    }
  }
}

/**
 * Share of near-black pixels in a thumbnail, or null when it cannot be read. Decoded with Electron's
 * image support, so measuring costs no extra FFmpeg process.
 * @param {string} filePath
 * @returns {number | null}
 */
function measureThumbDarkRatio(filePath) {
  try {
    const { nativeImage } = require('electron');
    if (!nativeImage) return null;
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) return null;
    const bitmap = image.resize({ width: 32 }).toBitmap();
    const gray = new Uint8Array(bitmap.length / 4);
    for (let i = 0; i < gray.length; i++) {
      // BGRA; Rec. 601 luma, as FFmpeg's gray format.
      gray[i] = Math.round(0.114 * bitmap[i * 4] + 0.587 * bitmap[i * 4 + 1] + 0.299 * bitmap[i * 4 + 2]);
    }
    return gray.length > 0 ? frameDarkRatio(gray) : null;
  } catch {
    return null;
  }
}

/**
 * When the frame at `outputPath` is dark, tries a few other times inside its slot and moves the least dark
 * clearly better one into its place. Returns the new frame time, or null when the original stays. A failing
 * candidate is skipped; cancelling stops the search. A search that finds nothing marks `search.exhausted`:
 * the video is likely dark throughout, so its later slots skip the search instead of paying for it again.
 */
async function pickBrighterFrame({ videoPath, timestamp, slotWidth, outputPath, config, token, search, measure = measureThumbDarkRatio }) {
  if (search.exhausted) return null;
  const original = measure(outputPath);
  if (original === null || original < DARK_THUMB_RATIO || !(slotWidth > 0)) return null;
  let best = { ratio: original, seekSecs: timestamp, path: null };
  const discard = (filePath) => (filePath ? fs.rm(filePath, { force: true }).catch(() => {}) : Promise.resolve());
  try {
    for (let k = 0; k < DARK_CANDIDATE_OFFSETS.length; k++) {
      if (token.cancelled) throw new Error('Cancelled');
      if (search.budget.timedOut) break;
      const time = Math.round((timestamp + DARK_CANDIDATE_OFFSETS[k] * slotWidth) * 100) / 100;
      if (time < 0) continue;
      const candidatePath = path.join(path.dirname(outputPath), `candidate_${path.basename(outputPath, '.jpg')}_${k}.jpg`);
      try {
        await runProcessingActivity(token, () => extractFrame(videoPath, time, candidatePath, config, token, search.budget, { retry: false }));
      } catch (err) {
        await discard(candidatePath);
        if (token.cancelled || err?.message === 'Cancelled') throw err;
        continue;
      }
      const ratio = await isNonemptyFile(candidatePath) ? measure(candidatePath) : null;
      if (ratio !== null && ratio <= best.ratio - DARK_RATIO_GAIN) {
        await discard(best.path);
        best = { ratio, seekSecs: time, path: candidatePath };
        if (ratio < DARK_THUMB_RATIO) break;
      } else {
        await discard(candidatePath);
      }
    }
    if (!best.path) {
      search.exhausted = true;
      return null;
    }
    await fs.rename(best.path, outputPath);
    best.path = null;
    return best.seekSecs;
  } finally {
    await discard(best.path);
  }
}

/**
 * Generate all thumbnails for a single video.
 * Returns { thumbnails: string[], durationSecs: number }.
 */
async function generateThumbnailsForVideo(video, thumbDir, config, token, options = {}) {
  const liveDir = liveThumbDir(thumbDir, video);
  if (!options.forceRegenerate) return buildThumbnailsInDir(video, liveDir, config, token, options);

  // A rebuild goes to a folder of its own. The old folder is handed back as `replacedDir` for the caller
  // to delete once the new rows are committed; a failed or cancelled run removes only its own folder.
  const genDir = genThumbDir(thumbDir, video.id, crypto.randomUUID().slice(0, 8));
  const discardGenDir = () => fs.rm(genDir, { recursive: true, force: true }).catch(() => {});
  let result;
  try {
    result = await buildThumbnailsInDir(video, genDir, config, token, options);
  } catch (err) {
    await discardGenDir();
    throw err;
  }
  const kept = (await fs.readdir(liveDir).catch(() => []))
    .filter((name) => name.toLowerCase().endsWith('.jpg'))
    .sort()
    .map((name) => path.join(liveDir, name));
  const expectedCount = expectedThumbnailCount(
    result.durationSecs,
    Math.max(1, Number(config.thumbsPerVideo) || 6),
    config.skipIntroDelaySecs !== undefined ? config.skipIntroDelaySecs : 3,
    resolveSingleThumbnailCutoff(config.singleThumbnailBelowSecs),
  );
  // A rebuild replaces the old frames when it made what was expected, or at least as many as there are.
  // A partial rebuild must not turn a full set into a few frames.
  if (result.thumbnails.length >= Math.min(expectedCount, Math.max(1, kept.length)) && result.thumbnails.length > 0) {
    return { ...result, replacedDir: liveDir };
  }

  // Keep the frames the video already has; the new, smaller set is discarded.
  await discardGenDir();
  return { ...result, thumbnails: kept, thumbSeekSecs: undefined, thumbGeneration: undefined };
}

async function buildThumbnailsInDir(video, videoThumbDir, config, token, options = {}) {
  const THUMB_COUNT = Math.max(1, Number(config.thumbsPerVideo) || 6);
  const skipDelay = config.skipIntroDelaySecs !== undefined ? config.skipIntroDelaySecs : 3;

  await fs.mkdir(videoThumbDir, { recursive: true });
  let duration = video.durationSecs;
  let creationTime = video.metadataDate ?? null;
  let videoCodec = video.videoCodec ?? null;
  let audioCodec = video.audioCodec ?? null;
  let videoBitrate = video.videoBitrate ?? null;
  let audioBitrate = video.audioBitrate ?? null;
  let totalBitrate = video.totalBitrate ?? null;
  let containerFormat = video.containerFormat ?? null;
  let width = video.width ?? null;
  let height = video.height ?? null;
  let fps = video.fps ?? null;
  let metadataProbeSucceeded = false;

  try {
    const existing = await fs.readdir(videoThumbDir);
    if (!options.forceRegenerate) {
      const expectedCount = expectedThumbnailCount(duration, THUMB_COUNT, skipDelay, resolveSingleThumbnailCutoff(config.singleThumbnailBelowSecs));
      const reusablePaths = await getReusableThumbnailPaths(existing, videoThumbDir, expectedCount);
      if (reusablePaths && await thumbnailsMatchSource(video, videoThumbDir, reusablePaths)) {
        await fs.writeFile(path.join(videoThumbDir, THUMB_SOURCE_MARKER), `${video.sizeBytes}:${video.date}`).catch(() => {});
        return {
          thumbnails: reusablePaths,
          durationSecs: duration,
          creationTime,
          videoCodec,
          audioCodec,
          videoBitrate,
          audioBitrate,
          totalBitrate,
          containerFormat,
          width,
          height,
          fps,
        };
      }
    }
    // Incomplete or explicitly requested regeneration: clean up and rebuild.
    for (const f of existing) {
      try { await fs.unlink(path.join(videoThumbDir, f)); } catch { /* ignore */ }
    }
  } catch {
    // Directory doesn't exist yet
  }

  if (options.forceRegenerate) {
    // A forced rebuild also refreshes the probed metadata (and so the frame timestamps); an
    // unreadable file keeps what it had and still gets its thumbnails attempted.
    const meta = await mediaProbeOrNull(video.path, token);
    if (meta) {
      metadataProbeSucceeded = true;
      duration = meta.duration || duration;
      ({ creationTime, videoCodec, audioCodec, videoBitrate, audioBitrate, totalBitrate, containerFormat, width, height, fps } = meta);
    }
  }

  const timestamps = calculateTimestamps(duration, THUMB_COUNT, skipDelay, resolveSingleThumbnailCutoff(config.singleThumbnailBelowSecs));
  const thumbnails = [];
  const budget = createExtractionBudget();
  // Candidates for a dark frame stay inside its slot, so the set still covers the whole video.
  const slotWidth = timestamps.length > 1 ? timestamps[1] - timestamps[0] : (duration > 0 ? duration * 0.6 : 0);
  const darkSearch = createDarkSearch();

  // Extract frames sequentially within each video. Overall parallelism is handled
  // by processVideos(), so maxConcurrent now maps to active FFmpeg commands.
  for (let i = 0; i < timestamps.length; i++) {
    const timestamp = timestamps[i];
    if (token.cancelled) throw new Error('Cancelled');
    const outputPath = path.join(videoThumbDir, `thumb_${String(i + 1).padStart(2, '0')}.jpg`);
    try {
      const frame = await runProcessingActivity(token, () => extractFrame(video.path, timestamp, outputPath, config, token, budget));
      if (await isNonemptyFile(outputPath)) {
        const brighterAt = await pickBrighterFrame({
          videoPath: video.path, timestamp: frame.seekSecs, slotWidth, outputPath, config, token, search: darkSearch, measure: options.measureDarkRatio,
        });
        thumbnails.push({ index: i, path: outputPath, seekSecs: brighterAt ?? frame.seekSecs });
      }
    } catch {
      if (token.cancelled) throw new Error('Cancelled');
      // Frame extraction failed — continue with remaining frames
    }
  }
  
  if (token.cancelled) throw new Error('Cancelled');

  // Keep output order stable even if a future extraction strategy changes ordering.
  thumbnails.sort((a, b) => a.index - b.index);
  const finalPaths = thumbnails.map(t => t.path);
  const thumbSeekSecs = thumbnails.map(t => t.seekSecs);

  // If we got zero thumbnails, try one last desperate attempt at timestamp 0
  if (finalPaths.length === 0) {
    const fallbackPath = path.join(videoThumbDir, 'thumb_01.jpg');
    try {
      const frame = await runProcessingActivity(token, () => extractFrame(video.path, 0, fallbackPath, config, token, budget));
      if (await isNonemptyFile(fallbackPath)) {
        finalPaths.push(fallbackPath);
        thumbSeekSecs.push(frame.seekSecs);
      }
    } catch { /* truly can't generate thumbnails for this video */ }
  }

  if (token.cancelled) throw new Error('Cancelled');

  await fs.writeFile(path.join(videoThumbDir, THUMB_SOURCE_MARKER), `${video.sizeBytes}:${video.date}`).catch(() => {});
  return { thumbnails: finalPaths, thumbSeekSecs, thumbGeneration: THUMB_GENERATION, durationSecs: duration, creationTime, videoCodec, audioCodec, videoBitrate, audioBitrate, totalBitrate, containerFormat, width, height, fps, metadataProbeSucceeded };
}

async function readMetadataForVideo(video, token) {
  const meta = await getVideoMetadata(video.path, token);

  return {
    thumbnails: video.thumbnails ?? [],
    durationSecs: meta.duration,
    creationTime: meta.creationTime,
    videoCodec: meta.videoCodec,
    audioCodec: meta.audioCodec,
    videoBitrate: meta.videoBitrate,
    audioBitrate: meta.audioBitrate,
    totalBitrate: meta.totalBitrate,
    containerFormat: meta.containerFormat,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    metadataVersion: meta.metadataVersion,
    metadataCheckedAt: meta.metadataCheckedAt,
  };
}

/**
 * Process a batch of videos with limited concurrency.
 */
function getConcurrentLimit(config = {}) {
  if (config.maxConcurrent === 'auto') {
    const cpuCount = os.cpus().length || 4;
    if (process.platform === 'darwin') {
      const halfCoreLimit = Math.max(1, Math.trunc(cpuCount / 2));
      const memoryLimit = os.totalmem() / (1024 ** 3) >= 16 ? 4 : 2;
      return Math.min(halfCoreLimit, memoryLimit);
    }
    const freeMemGb = os.freemem() / (1024 ** 3);
    const cpuBased = config.cpuThreadsLimited === false
      ? Math.max(1, Math.floor(cpuCount / 2))
      : Math.max(2, Math.ceil(cpuCount * 1.25));
    const memBased = Math.max(1, Math.floor((freeMemGb - 1.5) / 0.25));
    return Math.max(1, Math.min(24, Math.min(cpuBased, memBased)));
  }
  if (config.maxConcurrent > 0) {
    return Math.max(1, Math.min(32, config.maxConcurrent));
  }
  return 3;
}

async function processVideos(videos, thumbDir, config, onProgress, onVideoReady, options = {}) {
  const token = createRunToken();
  thumbToken = token;
  const files = thumbFiles = createRunFiles();
  const total = videos.length;
  let current = 0;
  const concurrentLimit = getConcurrentLimit(config);
  const cooldownMs = getGpuCooldownMs(config);
  const cooldownBatchSize = getGpuCooldownBatchSize(config, concurrentLimit);
  const reportOne = () => {
    current++;
    if (onProgress) onProgress({ current, total });
  };

  /** @param {any} video */
  const processOne = async (video) => {
    if (token.cancelled) return;
    if (files.isSkipped(video.path)) {
      reportOne();
      return;
    }
    const endFile = files.begin(video.path);
    try {
      const videoThumbRoot = typeof thumbDir === 'function' ? thumbDir(video) : thumbDir;
      const result = await generateThumbnailsForVideo(video, videoThumbRoot, config, token, options);
      reportOne();
      if (onVideoReady) {
        await onVideoReady(
          video.id,
          result.thumbnails,
          result.durationSecs,
          result.creationTime,
          result.videoCodec,
          result.audioCodec,
          result.videoBitrate,
          result.audioBitrate,
          result.totalBitrate,
          result.containerFormat,
          result.width,
          result.height,
          result.fps,
          result.metadataProbeSucceeded,
          { thumbSeekSecs: result.thumbSeekSecs, thumbGeneration: result.thumbGeneration, replacedDir: result.replacedDir }
        );
      }
    } catch (err) {
      if (err.message !== 'Cancelled') reportOne();
    } finally {
      endFile();
    }
  };

  for (let batchStart = 0; batchStart < videos.length && !token.cancelled; batchStart += cooldownBatchSize || videos.length) {
    const batchEnd = cooldownBatchSize
      ? Math.min(batchStart + cooldownBatchSize, videos.length)
      : videos.length;
    await processingScheduler.runQueue(videos.slice(batchStart, batchEnd), {
      getPath: (video) => video.path,
      isCancelled: () => token.cancelled,
      cap: concurrentLimit,
      work: processOne,
    });
    if (cooldownMs > 0 && batchEnd < videos.length && !token.cancelled) {
      await sleep(cooldownMs);
      if (token.cancelled) break;
      await waitForProcessing(token);
    }
  }
}

async function processMetadata(videos, config, onProgress, onVideoReady, onVideoFailed) {
  const token = createRunToken();
  metadataToken = token;
  const files = metadataFiles = createRunFiles();
  const total = videos.length;
  let current = 0;
  const reportOne = () => {
    current++;
    if (onProgress) onProgress({ current, total });
  };

  await processingScheduler.runQueue(videos, {
    getPath: (video) => video.path,
    isCancelled: () => token.cancelled,
    cap: getConcurrentLimit(config),
    work: async (video) => {
      if (token.cancelled) return;
      if (files.isSkipped(video.path)) {
        reportOne();
        return;
      }
      const endFile = files.begin(video.path);
      try {
        const result = await runProcessingActivity(token, () => readMetadataForVideo(video, token));
        if (token.cancelled) return;
        reportOne();
        if (onVideoReady) {
          await onVideoReady(video.id, result);
        }
      } catch (err) {
        if (token.cancelled || err.message === 'Cancelled') return;
        reportOne();
        if (onVideoFailed) {
          await onVideoFailed(video.id, err);
        }
      } finally {
        endFile();
      }
    },
  });
}

function cancelThumbnails() {
  cancelRun(thumbToken);
  processingPause.wake();
  processingScheduler.wake();
}

function cancelMetadata() {
  cancelRun(metadataToken);
  processingPause.wake();
  processingScheduler.wake();
}

/** Leave these files alone for the rest of the current run. */
const skipThumbnailFiles = (paths) => thumbFiles.skip(paths);
const skipMetadataFiles = (paths) => metadataFiles.skip(paths);
const isThumbnailFileActive = (filePath) => thumbFiles.isActive(filePath);
const isMetadataFileActive = (filePath) => metadataFiles.isActive(filePath);

/** Cancel all pipelines — used on quit and full rescan. */
function cancelProcessing() {
  cancelThumbnails();
  cancelMetadata();
  processingPause.resume();
}

module.exports = {
  processVideos,
  processMetadata,
  cancelProcessing,
  cancelThumbnails,
  cancelMetadata,
  skipThumbnailFiles,
  skipMetadataFiles,
  isThumbnailFileActive,
  isMetadataFileActive,
  getConcurrentLimit,
  expectedThumbnailCount,
  resolveSingleThumbnailCutoff,
  thumbnailSetIncomplete,
  METADATA_SCHEMA_VERSION,
  __test: {
    thumbnailsMatchSource,
    createRunFiles,
    toFfmpegInputPath,
    getVideoMetadata,
    buildFrameArgs,
    createExtractionBudget,
    createDarkSearch,
    extractFrame,
    pickBrighterFrame,
    measureThumbDarkRatio,
    parseFpsRational,
    parseBitrate,
    calculateTimestamps,
    expectedThumbnailCount,
    getGpuCooldownMs,
    getGpuCooldownBatchSize,
    getReusableThumbnailPaths,
    isNonemptyFile,
    getThumbToken: () => thumbToken,
  },
};
