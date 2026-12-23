const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const mediaProcess = require('../../electron/media-process');

const { processVideos, processMetadata, cancelMetadata, cancelThumbnails, getConcurrentLimit, __test } = require('../../electron/processor');
const { processingPause } = require('../../electron/processing-pause');

test('auto concurrency on macOS ignores free memory and scales with installed memory', () => {
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const { cpus, freemem, totalmem } = os;
  const GiB = 1024 ** 3;
  const limitOn = ({ platform, cores, free, total }) => {
    Object.defineProperty(process, 'platform', { ...realPlatform, value: platform });
    os.cpus = () => new Array(cores).fill({});
    os.freemem = () => free * GiB;
    os.totalmem = () => total * GiB;
    return getConcurrentLimit({ maxConcurrent: 'auto' });
  };

  try {
    assert.equal(limitOn({ platform: 'darwin', cores: 10, free: 0.2, total: 16 }), 4);
    assert.equal(limitOn({ platform: 'darwin', cores: 8, free: 0.2, total: 8 }), 2);
    assert.equal(limitOn({ platform: 'darwin', cores: 4, free: 12, total: 32 }), 2);
    assert.equal(limitOn({ platform: 'darwin', cores: 1, free: 12, total: 32 }), 1);
    // Windows still lets low free memory limit the job count.
    assert.equal(limitOn({ platform: 'win32', cores: 10, free: 0.2, total: 16 }), 1);
  } finally {
    Object.defineProperty(process, 'platform', realPlatform);
    Object.assign(os, { cpus, freemem, totalmem });
  }
});

test('an empty file fails the probe step without starting ffprobe', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-empty-'));
  const realProbe = mediaProcess.probe;
  let probed = false;
  mediaProcess.probe = async () => { probed = true; return { format: {}, streams: [] }; };

  try {
    const videoPath = path.join(tempDir, 'empty.mp4');
    await fs.writeFile(videoPath, '');
    const failures = [];

    await processMetadata([{ id: 'a', path: videoPath, filename: 'empty.mp4' }], {}, null, null, (id, err) => failures.push([id, err.message]));

    assert.deepEqual(failures, [['a', 'Empty video file (0 bytes)']]);
    assert.equal(probed, false);
  } finally {
    mediaProcess.probe = realProbe;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('videos under 10 seconds only expect one thumbnail', () => {
  assert.equal(__test.expectedThumbnailCount(9.99, 6, 3), 1);
  assert.equal(__test.expectedThumbnailCount(10, 6, 3), 6);
});

test('videos under the cut-off generate the single thumbnail they are expected to have', () => {
  assert.deepEqual(__test.calculateTimestamps(9, 6, 3), [4.5]);
  assert.equal(__test.calculateTimestamps(10, 6, 3).length, 6);
});

test('videos shorter than the intro skip still generate one midpoint timestamp', () => {
  assert.deepEqual(__test.calculateTimestamps(2, 6, 3), [1]);
});

test('thumbnail cancellation marks the active thumbnail run token', async () => {
  await processVideos([], 'D:\\thumbs', {}, null, null);
  const token = __test.getThumbToken();

  assert.equal(token?.cancelled, false);
  cancelThumbnails();
  assert.equal(token?.cancelled, true);
});

test('thumbnail reuse requires the exact expected filenames and nonempty files', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-reuse-'));

  try {
    await fs.writeFile(path.join(tempDir, 'thumb_01.jpg'), 'one');
    await fs.writeFile(path.join(tempDir, 'thumb_02.jpg'), 'two');
    assert.deepEqual(
      await __test.getReusableThumbnailPaths(['thumb_02.jpg', 'thumb_01.jpg'], tempDir, 2),
      [path.join(tempDir, 'thumb_01.jpg'), path.join(tempDir, 'thumb_02.jpg')]
    );

    await fs.writeFile(path.join(tempDir, 'thumb_02.jpg'), '');
    assert.equal(await __test.getReusableThumbnailPaths(['thumb_01.jpg', 'thumb_02.jpg'], tempDir, 2), null);

    await fs.writeFile(path.join(tempDir, 'thumb_02.jpg'), 'two');
    assert.equal(
      await __test.getReusableThumbnailPaths(['thumb_01.jpg', 'thumb_02.jpg', 'stale.jpg'], tempDir, 2),
      null
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('thumbnails are reused only when they match the current source file', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-source-'));

  try {
    const thumb = path.join(tempDir, 'thumb_01.jpg');
    await fs.writeFile(thumb, 'one');
    const thumbMtime = (await fs.stat(thumb)).mtimeMs;

    // Legacy folder (no marker): thumbnails older than the video's mtime are stale.
    assert.equal(await __test.thumbnailsMatchSource({ sizeBytes: 3, date: thumbMtime - 1000 }, tempDir, [thumb]), true);
    assert.equal(await __test.thumbnailsMatchSource({ sizeBytes: 3, date: thumbMtime + 60_000 }, tempDir, [thumb]), false);

    // With a marker, only the exact size:mtime it was generated from matches.
    await fs.writeFile(path.join(tempDir, '.source'), '3:1000');
    assert.equal(await __test.thumbnailsMatchSource({ sizeBytes: 3, date: 1000 }, tempDir, [thumb]), true);
    assert.equal(await __test.thumbnailsMatchSource({ sizeBytes: 3, date: 2000 }, tempDir, [thumb]), false);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('cancelling metadata during a running probe cancels that probe and suppresses its callbacks', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-metadata-cancel-'));
  const videoPath = path.join(tempDir, 'clip.mp4');
  await fs.writeFile(videoPath, 'not a real video');
  const originalProbe = mediaProcess.probe;

  try {
    let probeToken = null;
    let finishProbe;
    let signalProbeStarted;
    const probeStarted = new Promise((resolve) => { signalProbeStarted = resolve; });
    mediaProcess.probe = (_filePath, token) => {
      probeToken = token;
      signalProbeStarted();
      return new Promise((resolve) => { finishProbe = resolve; });
    };

    let progressCount = 0;
    let readyCount = 0;
    let failedCount = 0;
    const run = processMetadata([
      { id: 'a', path: videoPath, filename: 'clip.mp4', thumbnails: [], durationSecs: null },
    ], {}, () => {
      progressCount += 1;
    }, () => {
      readyCount += 1;
    }, () => {
      failedCount += 1;
    });
    await probeStarted;
    assert.equal(probeToken.cancelled, false);

    cancelMetadata();
    assert.equal(probeToken.cancelled, true, 'the running probe receives the cancellation');

    // A probe that still completes after cancellation must not be reported.
    finishProbe({ format: { duration: 12, tags: {} }, streams: [] });
    await run;

    assert.equal(progressCount, 0);
    assert.equal(readyCount, 0);
    assert.equal(failedCount, 0);
  } finally {
    mediaProcess.probe = originalProbe;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('metadata pause blocks new probes and resumes the queue once', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-metadata-pause-'));
  const videoPath = path.join(tempDir, 'clip.mp4');
  await fs.writeFile(videoPath, 'not a real video');
  const originalProbe = mediaProcess.probe;
  let probeCount = 0;

  try {
    mediaProcess.probe = async () => {
      probeCount += 1;
      return { format: { duration: 12, tags: {} }, streams: [] };
    };
    processingPause.pause();
    const run = processMetadata([
      { id: 'a', path: videoPath, filename: 'clip.mp4', thumbnails: [], durationSecs: null },
    ], {}, null, () => {});
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(probeCount, 0);
    assert.deepEqual(processingPause.getState(), { status: 'paused' });

    processingPause.resume();
    await run;
    assert.equal(probeCount, 1);
  } finally {
    processingPause.resume();
    mediaProcess.probe = originalProbe;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('metadata probe failures are reported so the retry backoff can be recorded', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-metadata-failure-'));
  const videoPath = path.join(tempDir, 'broken.mp4');
  await fs.writeFile(videoPath, 'not a real video');
  const originalProbe = mediaProcess.probe;

  try {
    mediaProcess.probe = async () => { throw new Error('ffprobe failed'); };

    const readyIds = [];
    const failed = [];
    await processMetadata([
      { id: 'broken', path: videoPath, filename: 'broken.mp4', thumbnails: [], durationSecs: null },
    ], {}, null, (videoId) => {
      readyIds.push(videoId);
    }, (videoId, error) => {
      failed.push({ videoId, message: error.message });
    });

    assert.deepEqual(readyIds, []);
    assert.deepEqual(failed, [{ videoId: 'broken', message: 'ffprobe failed' }]);
  } finally {
    mediaProcess.probe = originalProbe;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('a timed-out frame stops every further extraction attempt for that video', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-timeout-'));
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  const timeouts = [];

  try {
    mediaProcess.runFfmpeg = async (_args, _token, options) => {
      timeouts.push(options.timeoutMs);
      throw Object.assign(new Error('ffmpeg.exe timed out'), { code: 'ETIMEDOUT' });
    };
    const ready = [];
    const progress = [];

    await processVideos(
      [{ id: 'hung', path: path.join(tempDir, 'hung.mp4'), filename: 'hung.mp4', thumbnails: [], durationSecs: 120 }],
      tempDir,
      { thumbsPerVideo: 6, maxConcurrent: 1 },
      (data) => progress.push(data),
      (id, thumbnails) => ready.push({ id, thumbnails }),
    );

    // One attempt only: no offset retries, no remaining slots, no t=0 fallback.
    assert.equal(timeouts.length, 1);
    assert.ok(timeouts[0] > 0 && timeouts[0] <= 120_000);
    // The video still completes (without thumbnails) so the run moves on.
    assert.deepEqual(ready, [{ id: 'hung', thumbnails: [] }]);
    assert.deepEqual(progress, [{ current: 1, total: 1 }]);
  } finally {
    mediaProcess.runFfmpeg = originalRunFfmpeg;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('GPU cooldown still pauses between batches when work goes through the shared scheduler', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-cooldown-'));
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  const starts = [];
  try {
    mediaProcess.runFfmpeg = async (args) => {
      starts.push(Date.now());
      await fs.writeFile(args[args.length - 1], 'frame');
    };
    const videos = ['a', 'b'].map((id) => ({ id, path: path.join(tempDir, `${id}.mp4`), filename: `${id}.mp4`, thumbnails: [], durationSecs: 120 }));
    await processVideos(
      videos,
      tempDir,
      { thumbsPerVideo: 1, maxConcurrent: 1, hardwareAccel: true, gpuCooldownBatchSize: 1, gpuCooldownMs: 150 },
      null,
      null,
      { measureDarkRatio: () => 0 },
    );
    assert.equal(starts.length, 2);
    assert.ok(starts[1] - starts[0] >= 140, `second batch started ${starts[1] - starts[0]} ms after the first`);
  } finally {
    mediaProcess.runFfmpeg = originalRunFfmpeg;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('a forced regeneration reads the metadata again and keeps the old values when the probe fails', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-force-'));
  const originalProbe = mediaProcess.probe;
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  try {
    const filePath = path.join(tempDir, 'a.mp4');
    await fs.writeFile(filePath, 'x');
    mediaProcess.runFfmpeg = async () => { throw new Error('no frames'); };
    const video = { id: 'a', path: filePath, filename: 'a.mp4', thumbnails: [], durationSecs: 5, videoCodec: 'old', width: 10, height: 10 };
    const run = async (options) => {
      const ready = [];
      await processVideos([video], tempDir, { thumbsPerVideo: 1, maxConcurrent: 1 }, null,
        (id, _thumbs, durationSecs, _created, videoCodec, _a, _vb, _ab, _tb, _container, width, _height, _fps, metadataProbeSucceeded) => ready.push({ durationSecs, videoCodec, width, metadataProbeSucceeded }),
        options);
      return ready;
    };

    mediaProcess.probe = async () => ({ format: { duration: 40 }, streams: [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }] });
    assert.deepEqual(await run({ forceRegenerate: true }), [{ durationSecs: 40, videoCodec: 'h264', width: 640, metadataProbeSucceeded: true }]);
    assert.deepEqual(await run({}), [{ durationSecs: 5, videoCodec: 'old', width: 10, metadataProbeSucceeded: false }]);

    mediaProcess.probe = async () => { throw new Error('ffprobe failed'); };
    assert.deepEqual(await run({ forceRegenerate: true }), [{ durationSecs: 5, videoCodec: 'old', width: 10, metadataProbeSucceeded: false }]);
  } finally {
    mediaProcess.probe = originalProbe;
    mediaProcess.runFfmpeg = originalRunFfmpeg;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('the extraction budget counts only time spent extracting, not pauses between frames', async () => {
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  const originalNow = Date.now;
  let now = 1_000_000;
  const timeouts = [];
  try {
    Date.now = () => now;
    const budget = __test.createExtractionBudget();
    // Ten minutes paused before the next frame.
    now += 10 * 60_000;
    mediaProcess.runFfmpeg = async (_args, _token, options) => {
      timeouts.push(options.timeoutMs);
      now += 200_000;
      if (timeouts.length === 1) throw new Error('decode error');
    };
    const token = { cancelled: false };
    assert.deepEqual(await __test.extractFrame('a.mp4', 10, 'out.jpg', {}, token, budget), { path: 'out.jpg', seekSecs: 10.25 });
    // Full per-frame limit first, then what is left of the 5 minutes after one 200 s attempt.
    assert.deepEqual(timeouts, [120_000, 100_000]);
    assert.equal(budget.remainingMs, 300_000 - 400_000);
  } finally {
    Date.now = originalNow;
    mediaProcess.runFfmpeg = originalRunFfmpeg;
  }
});

test('an epoch-zero creation date is treated as no camera date', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-metadata-epoch-'));
  const videoPath = path.join(tempDir, 'old.wmv');
  await fs.writeFile(videoPath, 'not a real video');
  const originalProbe = mediaProcess.probe;
  try {
    const probeWithDate = (creation_time) => async () => ({ format: { duration: 5, tags: { creation_time } }, streams: [] });

    mediaProcess.probe = probeWithDate('1970-01-01T00:00:00.000000Z');
    assert.equal((await __test.getVideoMetadata(videoPath)).creationTime, null);

    mediaProcess.probe = probeWithDate('2024-01-02T03:04:05.000000Z');
    assert.equal((await __test.getVideoMetadata(videoPath)).creationTime, Date.parse('2024-01-02T03:04:05Z'));

    mediaProcess.probe = probeWithDate('1965-06-01T12:00:00.000000Z');
    assert.equal((await __test.getVideoMetadata(videoPath)).creationTime, Date.parse('1965-06-01T12:00:00Z'));
  } finally {
    mediaProcess.probe = originalProbe;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

async function runThumbnailBuild({ video, thumbRoot, options, runFfmpeg }) {
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  const originalProbe = mediaProcess.probe;
  const ready = [];
  try {
    mediaProcess.runFfmpeg = runFfmpeg;
    mediaProcess.probe = async () => ({ format: { duration: 60, tags: {} }, streams: [] });
    await processVideos([video], thumbRoot, { thumbsPerVideo: 2, skipIntroDelaySecs: 0 }, null, (id, thumbnails, _d, ..._rest) => {
      ready.push({ id, thumbnails, frameInfo: _rest[_rest.length - 1] });
    }, options);
  } finally {
    mediaProcess.runFfmpeg = originalRunFfmpeg;
    mediaProcess.probe = originalProbe;
  }
  return ready;
}

const writeFrame = (args) => fs.writeFile(args[args.length - 1], 'jpg');

test('a rebuild goes to its own folder, records frame times and hands back the old folder', async () => {
  const thumbRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-rebuild-'));
  try {
    const oldDir = path.join(thumbRoot, 'a');
    await fs.mkdir(oldDir);
    await fs.writeFile(path.join(oldDir, 'thumb_01.jpg'), 'old');
    const video = { id: 'a', path: path.join(thumbRoot, 'a.mp4'), filename: 'a.mp4', sizeBytes: 1, date: 1, thumbnails: [path.join(oldDir, 'thumb_01.jpg')], durationSecs: 60 };

    const [result] = await runThumbnailBuild({ video, thumbRoot, options: { forceRegenerate: true }, runFfmpeg: async (args) => writeFrame(args) });

    const { thumbSeekSecs, thumbGeneration, replacedDir } = result.frameInfo;
    assert.equal(replacedDir, oldDir);
    assert.equal(thumbGeneration, 'v3-smart');
    assert.deepEqual(thumbSeekSecs, [14.55, 43.65]);
    assert.ok(result.thumbnails.every((file) => path.basename(path.dirname(file)).startsWith('a.gen-')));
    assert.equal(await fs.readFile(path.join(oldDir, 'thumb_01.jpg'), 'utf8'), 'old', 'the old folder is only removed by the caller');
  } finally {
    await fs.rm(thumbRoot, { recursive: true, force: true });
  }
});

test('a rebuild that extracts nothing keeps the existing frames and leaves no folder behind', async () => {
  const thumbRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-rebuild-fail-'));
  try {
    const oldDir = path.join(thumbRoot, 'a');
    await fs.mkdir(oldDir);
    await fs.writeFile(path.join(oldDir, 'thumb_01.jpg'), 'old');
    const video = { id: 'a', path: path.join(thumbRoot, 'a.mp4'), filename: 'a.mp4', sizeBytes: 1, date: 1, thumbnails: [], durationSecs: 60 };

    const [result] = await runThumbnailBuild({ video, thumbRoot, options: { forceRegenerate: true }, runFfmpeg: async () => { throw new Error('decode error'); } });

    assert.deepEqual(result.thumbnails, [path.join(oldDir, 'thumb_01.jpg')]);
    assert.equal(result.frameInfo.replacedDir, undefined);
    assert.deepEqual((await fs.readdir(thumbRoot)).sort(), ['a']);
  } finally {
    await fs.rm(thumbRoot, { recursive: true, force: true });
  }
});

test('a video whose thumbnails live in a rebuilt folder is reused from there', async () => {
  const thumbRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-rebuild-live-'));
  try {
    const liveDir = path.join(thumbRoot, 'a.gen-1234abcd');
    await fs.mkdir(liveDir);
    const frames = [1, 2].map((n) => path.join(liveDir, `thumb_0${n}.jpg`));
    await Promise.all(frames.map((file) => fs.writeFile(file, 'jpg')));
    await fs.writeFile(path.join(liveDir, '.source'), '1:1');
    const video = { id: 'a', path: path.join(thumbRoot, 'a.mp4'), filename: 'a.mp4', sizeBytes: 1, date: 1, thumbnails: frames, durationSecs: 60 };

    let extractions = 0;
    const [result] = await runThumbnailBuild({ video, thumbRoot, options: {}, runFfmpeg: async (args) => { extractions += 1; await writeFrame(args); } });

    assert.equal(extractions, 0);
    assert.deepEqual(result.thumbnails, frames);
    assert.equal(result.frameInfo.thumbSeekSecs, undefined, 'reused legacy frames carry no times');
  } finally {
    await fs.rm(thumbRoot, { recursive: true, force: true });
  }
});

test('the single-thumbnail cut-off is one setting: timestamps and expected count always agree', () => {
  const { calculateTimestamps, expectedThumbnailCount } = __test;
  const { resolveSingleThumbnailCutoff, thumbnailSetIncomplete } = require('../../electron/processor');
  for (const cutoff of [0, 10, 30]) {
    for (const duration of [5, 9.99, 10, 25, 60]) {
      assert.equal(
        calculateTimestamps(duration, 6, 0, cutoff).length,
        expectedThumbnailCount(duration, 6, 0, cutoff),
        `duration ${duration}, cut-off ${cutoff}`,
      );
    }
  }
  // Default unchanged, exactly at the cut-off is not short, 0 gives the full set.
  assert.equal(expectedThumbnailCount(9.99, 6, 0), 1);
  assert.equal(expectedThumbnailCount(10, 6, 0), 6);
  assert.equal(expectedThumbnailCount(5, 6, 0, 0), 6);
  assert.equal(expectedThumbnailCount(25, 6, 0, 30), 1);

  assert.equal(resolveSingleThumbnailCutoff(undefined), 10);
  assert.equal(resolveSingleThumbnailCutoff(null), 10);
  assert.equal(resolveSingleThumbnailCutoff(-1), 10);
  assert.equal(resolveSingleThumbnailCutoff(0), 0);
  assert.equal(resolveSingleThumbnailCutoff('30'), 30);

  // Changing the cut-off never rebuilds stored thumbnails by itself.
  assert.equal(thumbnailSetIncomplete(1, 6), false);
  assert.equal(thumbnailSetIncomplete(6, 1), false);
  assert.equal(thumbnailSetIncomplete(0, 1), true);
  assert.equal(thumbnailSetIncomplete(3, 6), true);
});

test('a rebuild that only makes some of the expected frames keeps the existing full set', async () => {
  const thumbRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-rebuild-partial-'));
  try {
    const oldDir = path.join(thumbRoot, 'a');
    await fs.mkdir(oldDir);
    const old = [1, 2].map((n) => path.join(oldDir, `thumb_0${n}.jpg`));
    await Promise.all(old.map((file) => fs.writeFile(file, 'old')));
    const video = { id: 'a', path: path.join(thumbRoot, 'a.mp4'), filename: 'a.mp4', sizeBytes: 1, date: 1, thumbnails: old, durationSecs: 60 };

    // Two frames are expected; only the first extraction works.
    let calls = 0;
    const [result] = await runThumbnailBuild({
      video, thumbRoot, options: { forceRegenerate: true },
      runFfmpeg: async (args) => { calls += 1; if (calls > 1) throw new Error('decode error'); await writeFrame(args); },
    });

    assert.deepEqual(result.thumbnails, old);
    assert.equal(result.frameInfo.replacedDir, undefined);
    assert.deepEqual((await fs.readdir(thumbRoot)).sort(), ['a']);
  } finally {
    await fs.rm(thumbRoot, { recursive: true, force: true });
  }
});

describe('dark thumbnail replacement', () => {
  const fsSync = require('node:fs');
  const originalRunFfmpeg = mediaProcess.runFfmpeg;
  // Each fake frame file holds its own dark ratio, so `measure` can read it back.
  const measure = (filePath) => Number(fsSync.readFileSync(filePath, 'utf8'));
  let dir;

  /** @param {(time: number) => number | Error} ratioAt */
  const fakeFfmpeg = (ratioAt, calls = []) => async (args) => {
    const time = Number(args[args.indexOf('-ss') + 1]);
    calls.push(time);
    const ratio = ratioAt(time);
    if (ratio instanceof Error) throw ratio;
    fsSync.writeFileSync(args[args.length - 1], String(ratio));
  };
  const pick = (overrides = {}) => __test.pickBrighterFrame({
    videoPath: 'v.mp4', timestamp: 10, slotWidth: 10, outputPath: path.join(dir, 'thumb_01.jpg'),
    config: {}, token: { cancelled: false, children: new Set() }, search: __test.createDarkSearch(), measure, ...overrides,
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-dark-'));
  });

  afterEach(async () => {
    mediaProcess.runFfmpeg = originalRunFfmpeg;
    await fs.rm(dir, { recursive: true, force: true });
  });

  test('a frame that is not dark is kept without trying candidates', async () => {
    await fs.writeFile(path.join(dir, 'thumb_01.jpg'), '0.2');
    const calls = [];
    mediaProcess.runFfmpeg = fakeFfmpeg(() => 0, calls);
    assert.equal(await pick(), null);
    assert.deepEqual(calls, []);
  });

  test('when every candidate is dark too, the original frame stays and no candidate is left behind', async () => {
    await fs.writeFile(path.join(dir, 'thumb_01.jpg'), '0.95');
    const calls = [];
    mediaProcess.runFfmpeg = fakeFfmpeg(() => 0.9, calls);
    assert.equal(await pick(), null);
    assert.equal(await fs.readFile(path.join(dir, 'thumb_01.jpg'), 'utf8'), '0.95');
    // Inside the slot: 10 ± 3.5 and 10 ± 1.5.
    assert.deepEqual(calls, [13.5, 6.5, 11.5, 8.5]);
    assert.deepEqual(await fs.readdir(dir), ['thumb_01.jpg']);
  });

  test('after a search finds nothing, later dark slots of the same video are not searched again', async () => {
    await fs.writeFile(path.join(dir, 'thumb_01.jpg'), '0.95');
    const calls = [];
    mediaProcess.runFfmpeg = fakeFfmpeg(() => 0.9, calls);
    const search = __test.createDarkSearch();
    assert.equal(await pick({ search }), null);
    assert.equal(search.exhausted, true);
    calls.length = 0;
    assert.equal(await pick({ search }), null);
    assert.deepEqual(calls, []);
  });

  test('a failing candidate is skipped and a clearly brighter one takes the slot', async () => {
    await fs.writeFile(path.join(dir, 'thumb_01.jpg'), '0.95');
    mediaProcess.runFfmpeg = fakeFfmpeg((time) => (time === 13.5 ? new Error('decode error') : 0.3));
    assert.equal(await pick(), 6.5);
    assert.equal(await fs.readFile(path.join(dir, 'thumb_01.jpg'), 'utf8'), '0.3');
    assert.deepEqual(await fs.readdir(dir), ['thumb_01.jpg']);
  });

  test('a candidate that times out ends the search but not the remaining frames of the video', async () => {
    const video = { id: 'a', path: path.join(dir, 'a.mp4'), filename: 'a.mp4', sizeBytes: 1, date: 1, thumbnails: [], durationSecs: 60 };
    let candidates = 0;
    const [result] = await runThumbnailBuild({
      video, thumbRoot: dir, options: { measureDarkRatio: () => 0.95 },
      runFfmpeg: async (args) => {
        if (path.basename(args[args.length - 1]).startsWith('candidate_')) {
          candidates += 1;
          throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
        }
        await writeFrame(args);
      },
    });
    assert.equal(result.thumbnails.length, 2);
    assert.equal(candidates, 1);
  });

  test('cancelling during the search keeps the original frame', async () => {
    await fs.writeFile(path.join(dir, 'thumb_01.jpg'), '0.95');
    const token = { cancelled: false, children: new Set() };
    mediaProcess.runFfmpeg = async (args) => {
      fsSync.writeFileSync(args[args.length - 1], '0.1');
      token.cancelled = true;
      throw new Error('Cancelled');
    };
    await assert.rejects(pick({ token }), /Cancelled/);
    assert.equal(await fs.readFile(path.join(dir, 'thumb_01.jpg'), 'utf8'), '0.95');
    assert.deepEqual(await fs.readdir(dir), ['thumb_01.jpg']);
  });
});
