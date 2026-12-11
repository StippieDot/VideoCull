const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPictureCheckStore } = require('../../electron/picture-check-store');
const { flipGrayBytes } = require('../../electron/duplicate-utils');
const { WORDS_PER_SECOND, wordsToBuffer } = require('../../electron/audio-fingerprint');

const FRAME_BYTES = 64 * 96;
const modulePaths = ['duplicates', 'media-process', 'partial-clips'].map((name) => require.resolve(`../../electron/${name}`));

// A picture per seed: a 32×32 primary and a 64×64 analysis frame without dark edges.
function picture(seed) {
  const primary = Buffer.alloc(1024);
  for (let row = 0; row < 32; row++) {
    for (let col = 0; col < 32; col++) primary[row * 32 + col] = 40 + ((row * 7 * seed + col * 13 + seed * 31) % 200);
  }
  const analysis = Buffer.alloc(64 * 64);
  for (let i = 0; i < analysis.length; i++) analysis[i] = primary[(Math.floor(i / 128) * 32) + Math.floor((i % 64) / 2)];
  return { primary, analysis };
}

const check = (shortSeed, otherSeed) => ({ frame: picture(shortSeed), burst: [picture(otherSeed + 100), picture(otherSeed)] });

function loadModules(onSpawn) {
  const realSpawn = childProcess.spawn;
  childProcess.spawn = (_command, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => setImmediate(() => child.emit('close', null, 'SIGKILL'));
    setImmediate(() => onSpawn(child, args));
    return child;
  };
  for (const modulePath of modulePaths) delete require.cache[modulePath];
  try {
    return { duplicates: require('../../electron/duplicates'), partialClips: require('../../electron/partial-clips') };
  } finally {
    childProcess.spawn = realSpawn;
    for (const modulePath of modulePaths) delete require.cache[modulePath];
  }
}

describe('picture check of shared sound', () => {
  const { partialClips } = loadModules(() => {});
  const { judgeSegmentPictures, skipPairKeysFor } = partialClips;

  test('matching pictures confirm the stretch, others do not', () => {
    expect(judgeSegmentPictures([check(1, 1), check(2, 2), check(3, 3)])).toMatchObject({ state: 'confirmed', pictureSimilarity: 100, checks: 3 });
    expect(judgeSegmentPictures([check(1, 4), check(2, 5), check(3, 6)]).state).toBe('differentPicture');
  });

  test('fewer than two usable checks leave the stretch unconfirmed', () => {
    const dark = { frame: { primary: Buffer.alloc(1024, 2), analysis: Buffer.alloc(4096, 2) }, burst: [picture(1)] };
    const failed = { frame: null, burst: [] };
    expect(judgeSegmentPictures([check(1, 1), dark, failed])).toMatchObject({ state: 'unconfirmed', pictureSimilarity: null, checks: 1 });
    expect(judgeSegmentPictures([]).state).toBe('unconfirmed');
  });

  test('a still picture proves nothing either way', () => {
    expect(judgeSegmentPictures([check(1, 1), check(1, 1), check(1, 1)])).toMatchObject({ state: 'unconfirmed', still: true });
  });

  test('a mirrored copy is confirmed only with mirrored comparison on', () => {
    const mirrored = (seed) => {
      const { primary, analysis } = picture(seed);
      return { frame: { primary: flipGrayBytes(primary), analysis }, burst: [picture(seed)] };
    };
    const checks = [mirrored(1), mirrored(2), mirrored(3)];
    expect(judgeSegmentPictures(checks).state).toBe('differentPicture');
    expect(judgeSegmentPictures(checks, { compareFlipped: true }).state).toBe('confirmed');
  });

  test('a letterboxed copy is confirmed only with black bars matched', () => {
    // The other video's picture with 8 of 64 lines of black above and below it.
    const letterboxed = (seed) => {
      const { primary: inner } = picture(seed);
      const analysis = Buffer.alloc(64 * 64);
      for (let y = 8; y < 56; y++) {
        for (let x = 0; x < 64; x++) analysis[y * 64 + x] = inner[Math.floor(((y - 8) * 32) / 48) * 32 + Math.floor(x / 2)];
      }
      const primary = Buffer.alloc(1024);
      for (let i = 0; i < 1024; i++) primary[i] = analysis[Math.floor(i / 32) * 2 * 64 + (i % 32) * 2];
      return { frame: { primary, analysis }, burst: [picture(seed)] };
    };
    const checks = [letterboxed(1), letterboxed(2), letterboxed(3)];
    expect(judgeSegmentPictures(checks).state).toBe('confirmed');
    expect(judgeSegmentPictures(checks, { matchBlackBars: false }).state).toBe('differentPicture');
  });

  test('pairs inside duplicate groups and pairs marked as not a match are skipped', () => {
    const keys = skipPairKeysFor([{ videoIds: ['c', 'a', 'b'] }], ['x|y']);
    expect([...keys].sort()).toEqual(['a|b', 'a|c', 'b|c', 'x|y']);
  });
});

describe('finding partial clips', () => {
  function words(seconds, seed) {
    let state = seed;
    return Uint32Array.from({ length: Math.round(seconds * WORDS_PER_SECOND) }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state || 1;
    });
  }

  function storedSound(entries) {
    const saved = [];
    return {
      saved,
      loadAudioFingerprints: async (_folder, _options, ids) => ids.filter((id) => entries[id]).map((id) => ({
        video_id: id, state: 'ok', words: wordsToBuffer(entries[id]), word_count: entries[id].length,
      })),
      saveAudioFingerprint: async (...args) => { saved.push(args); },
    };
  }

  const video = (id, durationSecs) => ({ id, path: `P:\\${id}.mp4`, durationSecs });

  test('stored sound is reused, and a stretch with matching pictures is a partial clip', async () => {
    const spawns = [];
    const { duplicates, partialClips } = loadModules((child, args) => {
      spawns.push(args);
      // Each request returns a picture that depends on the requested second, as moving footage would.
      const count = Number(args[args.indexOf('-frames:v') + 1]) || 1;
      const seconds = Number(args[args.indexOf('-ss') + 1]);
      const stacked = Buffer.alloc(FRAME_BYTES, 128);
      const { primary } = picture(1 + (Math.round(seconds) % 7));
      for (let row = 0; row < 32; row++) primary.copy(stacked, row * 64, row * 32, row * 32 + 32);
      child.stdout.emit('data', Buffer.concat(Array.from({ length: count }, () => stacked)));
      child.emit('close', 0, null);
    });
    const source = words(120, 1);
    const cache = storedSound({ src: source, clip: source.slice(Math.round(40 * WORDS_PER_SECOND), Math.round(70 * WORDS_PER_SECOND)) });
    const result = await partialClips.findPartialClips({
      videos: [video('src', 120), video('clip', 30)],
      settings: { retryFailedFingerprintExtraction: false, compareFlipped: false },
      cacheAccess: cache,
      cacheOptions: {},
      run: duplicates.createDuplicateRun(),
    });
    // Sound came from the cache: only picture checks ran.
    expect(cache.saved).toEqual([]);
    expect(spawns.length).toBeGreaterThan(0);
    expect(spawns.every((args) => !args.includes('s16le'))).toBe(true);
    expect(result.stats).toMatchObject({ soundRead: 0, candidates: 1 });
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0]).toMatchObject({ aId: 'src', bId: 'clip', shorterId: 'clip' });
    expect(Math.round(result.clips[0].segments[0].startA)).toBe(40);
  });

  test('picture verdicts are kept, so a second run reads no frames until a file changes', async () => {
    const spawns = [];
    const { duplicates, partialClips } = loadModules((child, args) => {
      spawns.push(args);
      const count = Number(args[args.indexOf('-frames:v') + 1]) || 1;
      const seconds = Number(args[args.indexOf('-ss') + 1]);
      const stacked = Buffer.alloc(FRAME_BYTES, 128);
      const { primary } = picture(1 + (Math.round(seconds) % 7));
      for (let row = 0; row < 32; row++) primary.copy(stacked, row * 64, row * 32, row * 32 + 32);
      child.stdout.emit('data', Buffer.concat(Array.from({ length: count }, () => stacked)));
      child.emit('close', 0, null);
    });
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'picture-checks-'));
    const writeJsonFile = async (name, data, root) => fs.promises.writeFile(path.join(root, name), JSON.stringify(data));
    const source = words(120, 1);
    const cache = storedSound({ src: source, clip: source.slice(Math.round(40 * WORDS_PER_SECOND), Math.round(70 * WORDS_PER_SECOND)) });
    const find = (videos) => partialClips.findPartialClips({
      videos,
      settings: { compareFlipped: false },
      cacheAccess: cache,
      cacheOptions: {},
      // A new store each time reads what the run before saved.
      pictureChecks: createPictureCheckStore({ rootDir, writeJsonFile }),
      run: duplicates.createDuplicateRun(),
    });
    try {
      const first = await find([{ ...video('src', 120), date: 1 }, { ...video('clip', 30), date: 1 }]);
      const firstSpawns = spawns.length;
      expect(firstSpawns).toBeGreaterThan(0);
      const second = await find([{ ...video('src', 120), date: 1 }, { ...video('clip', 30), date: 1 }]);
      expect(spawns.length).toBe(firstSpawns);
      expect(second.clips).toEqual(first.clips);
      await find([{ ...video('src', 120), date: 1 }, { ...video('clip', 30), date: 2 }]);
      expect(spawns.length).toBeGreaterThan(firstSpawns);
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  test('the same sound throughout with other pictures in one stretch is still listed', async () => {
    // 'swap' holds the second half of 'src' and then its first half; its first-half pictures differ.
    const { duplicates, partialClips } = loadModules((child, args) => {
      const count = Number(args[args.indexOf('-frames:v') + 1]) || 1;
      const seconds = Number(args[args.indexOf('-ss') + 1]);
      const swapped = args.some((arg) => String(arg).includes('swap'));
      const sourceSeconds = swapped ? (seconds < 40 ? seconds + 40 : seconds - 40) : seconds;
      // A scene changes every 10 seconds, between check times, so a burst starting 0.4 s early still sees it.
      const scene = Math.floor((sourceSeconds + 5) / 10) + (swapped && seconds >= 40 ? 50 : 0);
      const stacked = Buffer.alloc(FRAME_BYTES, 128);
      const { primary } = picture(1 + scene);
      for (let row = 0; row < 32; row++) primary.copy(stacked, row * 64, row * 32, row * 32 + 32);
      child.stdout.emit('data', Buffer.concat(Array.from({ length: count }, () => stacked)));
      child.emit('close', 0, null);
    });
    const source = words(80, 7);
    const swap = Uint32Array.from([...source.subarray(Math.round(40 * WORDS_PER_SECOND)), ...source.subarray(0, Math.round(40 * WORDS_PER_SECOND))]);
    const result = await partialClips.findPartialClips({
      videos: [video('src', 80), video('swap', 80)],
      settings: { compareFlipped: false },
      cacheAccess: storedSound({ src: source, swap }),
      cacheOptions: {},
      run: duplicates.createDuplicateRun(),
    });
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0].segments.map((segment) => segment.pictureState)).toEqual(['differentPicture', 'confirmed']);
  });

  test('the same sound and pictures throughout are kept: a copy the duplicate run did not group', async () => {
    const { duplicates, partialClips } = loadModules((child, args) => {
      const count = Number(args[args.indexOf('-frames:v') + 1]) || 1;
      const seconds = Number(args[args.indexOf('-ss') + 1]);
      const stacked = Buffer.alloc(FRAME_BYTES, 128);
      // A scene per 5 seconds, so a burst starting 0.4 s before a check time shows the same scene.
      const { primary } = picture(1 + (Math.round(seconds / 5) % 7));
      for (let row = 0; row < 32; row++) primary.copy(stacked, row * 64, row * 32, row * 32 + 32);
      child.stdout.emit('data', Buffer.concat(Array.from({ length: count }, () => stacked)));
      child.emit('close', 0, null);
    });
    const source = words(60, 12);
    const result = await partialClips.findPartialClips({
      videos: [video('src', 60), video('copy', 60)],
      settings: { compareFlipped: false },
      cacheAccess: storedSound({ src: source, copy: source }),
      cacheOptions: {},
      run: duplicates.createDuplicateRun(),
    });
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0]).toMatchObject({ relation: 'partial', state: 'confirmed', coverage: 1 });
    expect(result.stats.commonSoundVideos).toBe(0);
  });

  test('pairs to skip are not searched, and a cancelled run stops', async () => {
    const { duplicates, partialClips } = loadModules((child) => child.emit('close', 0, null));
    const source = words(60, 2);
    const cache = storedSound({ a: source, b: source.slice(0, Math.round(20 * WORDS_PER_SECOND)) });
    const args = { videos: [video('a', 60), video('b', 20)], settings: {}, cacheAccess: cache, cacheOptions: {} };
    const skipped = await partialClips.findPartialClips({ ...args, skipPairKeys: new Set(['a|b']), run: duplicates.createDuplicateRun() });
    expect(skipped.clips).toEqual([]);
    expect(skipped.stats.candidates).toBe(0);

    const run = duplicates.createDuplicateRun();
    run.cancel();
    await expect(partialClips.findPartialClips({ ...args, run })).rejects.toBeInstanceOf(duplicates.DuplicateCancelledError);
  });

  test('batched audio cache reads load across folders and report Reading sound progress', async () => {
    const { duplicates, partialClips } = loadModules((child) => child.emit('close', 0, null));
    const batchCalls = [];
    const progressEvents = [];
    const videos = Array.from({ length: 18 }, (_, idx) => ({
      id: `v${idx}`,
      path: path.resolve('/library', `folder-${idx}`, `v${idx}.mp4`),
      durationSecs: 20,
    }));
    const result = await partialClips.findPartialClips({
      videos,
      settings: {},
      cacheAccess: {
        loadAudioFingerprintsBatch: async (entries) => {
          batchCalls.push(entries.map((entry) => entry.folderPath));
          return entries.map((entry) => ({
            folderPath: entry.folderPath,
            rows: entry.videoIds.map((id) => ({ video_id: id, state: 'noAudio', words: null })),
          }));
        },
      },
      cacheOptions: {},
      run: duplicates.createDuplicateRun(),
      sendProgress: (payload) => progressEvents.push(payload),
    });

    expect(batchCalls.map((batch) => batch.length)).toEqual([16, 2]);
    expect(result.stats.soundRead).toBe(0);
    expect(progressEvents.some((event) => event.stage === 'Reading sound' && event.current === 18 && event.total === 18)).toBe(true);
  });
});
