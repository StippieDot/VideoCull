const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { clearDuplicateSessionCache, DuplicateCancelledError, __test__ } = require('../../electron/duplicates');
const { normalizeDuplicateSettings } = require('../../electron/duplicate-utils');
const { processingScheduler } = require('../../electron/processing-scheduler');

function video(id) {
  return {
    id,
    filename: `${id}.mp4`,
    path: `P:\\${id}.mp4`,
    width: 1920,
    height: 1080,
    videoBitrate: 2000000,
    durationSecs: 100,
    fps: 30,
    sizeBytes: 1000,
  };
}

test('main-thread yield gives the event loop a turn only once its time budget is used', async () => {
  let clock = 0;
  const yieldMainThread = __test__.createMainThreadYield(8, () => clock);
  let turned = false;
  setImmediate(() => { turned = true; });
  clock = 7;
  await yieldMainThread();
  assert.equal(turned, false, 'within budget: no turn');
  clock = 8;
  await yieldMainThread();
  assert.equal(turned, true, 'budget used: the event loop ran');
});

test('duplicate cache state is reused within the library session', async () => {
  const videos = [video('a')];
  const settings = normalizeDuplicateSettings({ comparisonMode: 'phash', sampleCount: 1 });
  let opens = 0;
  const cacheAccess = {
    loadDuplicateFolderState: async () => {
      opens++;
      return {
        videoIds: ['a'],
        signatureRows: [{ id: 'a', file_signature_quick: 'quick' }],
        completeEntries: [['a', true]],
        failedIds: [],
        mode: 'phash',
        comparisonRows: [{ video_id: 'a', sample_index: 0, phash_hex: 'abc' }],
      };
    },
  };

  try {
    clearDuplicateSessionCache();
    await __test__.loadDuplicateCacheState(videos, settings, { cancelled: false }, cacheAccess, {});
    await __test__.loadDuplicateCacheState(videos, settings, { cancelled: false }, cacheAccess, {});
    assert.equal(opens, 1);
  } finally {
    clearDuplicateSessionCache();
  }
});

test('enabling flipped comparison reuses duplicate session data', async () => {
  const videos = [video('a')];
  const baseSettings = normalizeDuplicateSettings({
    comparisonMode: 'phash',
    sampleCount: 1,
    compareFlipped: false,
  });
  let opens = 0;
  const cacheAccess = {
    loadDuplicateFolderState: async () => {
      opens++;
      return {
        videoIds: ['a'],
        signatureRows: [{ id: 'a' }],
        completeEntries: [['a', true]],
        failedIds: [],
        mode: 'phash',
        comparisonRows: [{
          video_id: 'a',
          sample_index: 0,
          phash_hex: 'abc',
          flipped_phash_hex: 'def',
        }],
      };
    },
  };

  try {
    clearDuplicateSessionCache();
    await __test__.loadDuplicateCacheState(videos, baseSettings, { cancelled: false }, cacheAccess, {});
    const flippedSettings = { ...baseSettings, compareFlipped: true };
    await __test__.loadDuplicateCacheState(videos, flippedSettings, { cancelled: false }, cacheAccess, {});
    await __test__.loadDuplicateCacheState(videos, flippedSettings, { cancelled: false }, cacheAccess, {});
    // The mirrored hash is always stored, so the setting is not part of the cached data's identity.
    assert.equal(opens, 1);
  } finally {
    clearDuplicateSessionCache();
  }
});

test('daisy-chain validation splits weak connected duplicate groups', () => {
  const videos = ['a', 'b', 'c', 'd', 'e'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const chainPairs = [
    { aId: 'a', bId: 'b', similarity: 96, matchType: 'phash' },
    { aId: 'b', bId: 'c', similarity: 96, matchType: 'phash' },
    { aId: 'c', bId: 'd', similarity: 96, matchType: 'phash' },
    { aId: 'd', bId: 'e', similarity: 96, matchType: 'phash' },
    { aId: 'b', bId: 'd', similarity: 96, matchType: 'phash' },
  ];

  const groups = __test__.buildGroups([], chainPairs, videosById, settings);
  const groupedIds = groups.map((group) => group.videoIds.toSorted());

  assert.equal(groups.length, 2);
  assert.deepEqual(groupedIds, [['a', 'b'], ['c', 'd']]);
});

test('daisy-chain cleanup can drop weak members after similarity is recomputed', () => {
  const videos = ['a', 'b', 'c'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const matchedPairs = [
    { aId: 'a', bId: 'b', similarity: 96, matchType: 'phash' },
    { aId: 'a', bId: 'c', similarity: 96, matchType: 'phash' },
    { aId: 'b', bId: 'c', similarity: 96, matchType: 'phash' },
  ];

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings, {
    revalidateSimilarity(aId, bId) {
      const key = [aId, bId].toSorted().join('|');
      if (key === 'a|b') return 96;
      return 80;
    },
  });

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].videoIds.toSorted(), ['a', 'b']);
});

test('daisy-chain cleanup uses recomputed similarity for retained group scores', () => {
  const videos = ['a', 'b', 'c'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const matchedPairs = [
    { aId: 'a', bId: 'b', similarity: 96, matchType: 'phash' },
    { aId: 'a', bId: 'c', similarity: 96, matchType: 'phash' },
    { aId: 'b', bId: 'c', similarity: 96, matchType: 'phash' },
  ];
  const revalidateSimilarity = (aId, bId) => {
    const key = [aId, bId].toSorted().join('|');
    return key === 'b|c' ? null : 96;
  };
  revalidateSimilarity.score = (aId, bId) => {
    const key = [aId, bId].toSorted().join('|');
    return key === 'b|c' ? 94 : 96;
  };

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings, { revalidateSimilarity });

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].videoIds.toSorted(), ['a', 'b', 'c']);
  assert.equal(groups[0].similarity, 94);
  assert.equal(groups[0].averageSimilarity, 95.3);
});

test('a video that matches most of a group joins it even when it misses the group representative', () => {
  const videos = ['r', 'a', 'b', 'c', 'x', 'y'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const pair = (aId, bId, similarity) => ({ aId, bId, similarity, matchType: 'phash' });
  const matchedPairs = [
    // 'r' is in the strongest pair and becomes the representative.
    pair('r', 'a', 99), pair('r', 'b', 98), pair('r', 'c', 98),
    pair('a', 'b', 97), pair('a', 'c', 97), pair('b', 'c', 97),
    // 'x' matches three of the four members, 'y' only one.
    pair('x', 'a', 96), pair('x', 'b', 96), pair('x', 'c', 96),
    pair('y', 'a', 96),
  ];

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings);

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].videoIds.toSorted(), ['a', 'b', 'c', 'r', 'x']);
});

test('a smaller group that matches most of a larger one joins it despite the representative', () => {
  const videos = ['r', 'a', 'b', 'c', 'x', 'y'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const pair = (aId, bId, similarity) => ({ aId, bId, similarity, matchType: 'phash' });
  const matchedPairs = [
    pair('r', 'a', 99), pair('r', 'b', 99), pair('r', 'c', 99),
    pair('a', 'b', 99), pair('a', 'c', 99), pair('b', 'c', 99),
    // 'x' and 'y' pair up first (98) and then cannot merge: neither matches the representative 'r'.
    pair('x', 'y', 98),
    pair('x', 'a', 96), pair('x', 'b', 96), pair('x', 'c', 96),
    pair('y', 'a', 96), pair('y', 'b', 96),
  ];

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings);

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].videoIds.toSorted(), ['a', 'b', 'c', 'r', 'x', 'y']);
});

test('a group does not join a larger one when one of its videos matches too few members', () => {
  const videos = ['r', 'a', 'b', 'c', 'x', 'y'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const pair = (aId, bId, similarity) => ({ aId, bId, similarity, matchType: 'phash' });
  const matchedPairs = [
    pair('r', 'a', 99), pair('r', 'b', 99), pair('r', 'c', 99),
    pair('a', 'b', 99), pair('a', 'c', 99), pair('b', 'c', 99),
    pair('x', 'y', 98),
    pair('x', 'a', 96), pair('x', 'b', 96), pair('x', 'c', 96),
    pair('y', 'a', 96),
  ];

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings);

  assert.deepEqual(groups.map((group) => group.videoIds.toSorted()).toSorted(), [['a', 'b', 'c', 'r'], ['x', 'y']]);
});

test('a group with a pair of static videos is marked static', () => {
  const videos = ['a', 'b', 'c', 'd'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const groups = __test__.buildGroups([], [
    { aId: 'a', bId: 'b', similarity: 100, matchType: 'phash', static: true },
    { aId: 'c', bId: 'd', similarity: 99, matchType: 'phash', static: false },
  ], videosById, settings);

  assert.deepEqual(groups.map((group) => [group.videoIds.toSorted().join(''), group.static]), [['ab', true], ['cd', false]]);
});

test('a single-sample match alone does not join a video to a group of three or more', () => {
  const videos = ['a', 'b', 'c', 'x'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const pair = (aId, bId, similarity, comparedSamples = 3) => ({
    aId, bId, similarity, matchType: 'phash', comparedSamples, confidence: comparedSamples === 1 ? 'low' : 'normal',
  });
  const core = [pair('a', 'b', 99), pair('a', 'c', 99), pair('b', 'c', 99)];

  // 'x' reaches two members, each on one sample only: nothing else links 'x', so it stays out.
  const weak = __test__.buildGroups([], [...core, pair('x', 'a', 100, 1), pair('x', 'b', 100, 1)], videosById, settings);
  assert.deepEqual(weak.map((group) => group.videoIds.toSorted()), [['a', 'b', 'c']]);
  assert.deepEqual([weak[0].comparedSamples, weak[0].confidence], [3, 'normal']);

  // With normal links as well, the single-sample link is supported and 'x' joins.
  const supported = __test__.buildGroups([], [...core, pair('x', 'a', 100, 1), pair('x', 'b', 97), pair('x', 'c', 97)], videosById, settings);
  assert.deepEqual(supported.map((group) => group.videoIds.toSorted()), [['a', 'b', 'c', 'x']]);
  assert.deepEqual([supported[0].comparedSamples, supported[0].confidence], [1, 'low']);
});

test('a two-video group may rest on one sample and is marked low confidence', () => {
  const videos = ['a', 'b'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const [group] = __test__.buildGroups([], [{ aId: 'a', bId: 'b', similarity: 100, matchType: 'phash', comparedSamples: 1, confidence: 'low' }], videosById, settings);
  assert.deepEqual([group.videoIds.toSorted(), group.comparedSamples, group.confidence], [['a', 'b'], 1, 'low']);
  const [exactOnly] = __test__.buildGroups([['a', 'b']], [], videosById, settings);
  assert.deepEqual([exactOnly.comparedSamples, exactOnly.confidence], [null, 'normal']);
});

test('groups state their relation, evidence and flags', () => {
  const videos = ['a', 'b', 'c', 'd', 'e'].map(video);
  videos[4].durationSecs = 130;
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash', sampleCount: 3 });
  const pair = (aId, bId, extra = {}) => ({
    aId, bId, similarity: 98, matchType: 'phash', comparedSamples: 3, confidence: 'normal', ...extra,
  });
  const groups = __test__.buildGroups([['a', 'b']], [
    pair('a', 'c', { comparedSamples: 2, borderAdjusted: true }),
    pair('b', 'c', { flipped: true }),
    pair('d', 'e', { partialFingerprint: true }),
  ], videosById, settings);
  const byMembers = Object.fromEntries(groups.map((group) => [group.videoIds.toSorted().join(''), group]));

  const mixed = byMembers.abc;
  assert.deepEqual(
    [mixed.relation, mixed.reason, mixed.comparedSamples, mixed.sampleCount, mixed.borderAdjusted, mixed.flipped, mixed.partialFingerprint, mixed.durationDifferenceSecs],
    ['sameSpan', 'Identical files and same content at 2 of 3 sampled moments', 2, 3, true, true, false, null],
  );
  const direct = byMembers.de;
  assert.deepEqual(
    [direct.relation, direct.reason, direct.partialFingerprint, direct.borderAdjusted, direct.durationDifferenceSecs],
    ['sameSpan', 'Same content at 3 of 3 sampled moments', true, false, 30],
  );

  const [exact] = __test__.buildGroups([['a', 'b']], [], videosById, settings);
  assert.deepEqual([exact.relation, exact.reason, exact.comparedSamples, exact.confidence], ['exact', 'Identical files', null, 'normal']);
});

test('groups carry each member\'s unreadable positions and the keeper avoids a damaged copy', () => {
  const videos = ['a', 'b'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const [group] = __test__.buildGroups([], [{ aId: 'a', bId: 'b', similarity: 98, matchType: 'phash', comparedSamples: 2 }], videosById, settings, {
    unreadableSamplesByVideo: new Map([['a', [{ index: 2, percent: 75 }]], ['b', []]]),
  });
  assert.deepEqual(group.unreadableSamples, { a: [{ index: 2, percent: 75 }], b: [] });
  assert.equal(group.suggestedKeeperId, 'b');
  assert.equal(group.keeperRule, 'health');
});

test('group score is the weakest matched pair so it never exceeds any member pair', () => {
  const videos = ['a', 'b', 'c'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 90, comparisonMode: 'phash' });
  const matchedPairs = [
    { aId: 'a', bId: 'b', similarity: 97, matchType: 'phash' },
    { aId: 'a', bId: 'c', similarity: 96, matchType: 'phash' },
    { aId: 'b', bId: 'c', similarity: 91.06, matchType: 'phash' },
  ];

  const groups = __test__.buildGroups([], matchedPairs, videosById, settings);

  assert.equal(groups.length, 1);
  // Rounded down so the displayed score stays a true lower bound.
  assert.equal(groups[0].similarity, 91);
  assert.equal(groups[0].averageSimilarity, 94.7);
});

test('multi-frame extraction args reuse one ffmpeg command for all timestamps', () => {
  const args = __test__.buildGrayFramesExtractionArgs('D:\\videos\\clip.mp4', [10, 25.5, 90]);

  assert.equal(args.filter((value) => value === '-i').length, 3);
  assert.equal(args.filter((value) => value === '-ss').length, 3);
  assert.ok(args.includes('-threads'));
  assert.ok(args.includes('1'));
  assert.ok(args.includes('-filter_complex'));
  assert.ok(args.includes('pipe:1'));
  assert.ok(args.some((value) => typeof value === 'string' && value.includes('setsar=1')));
  assert.ok(args.some((value) => typeof value === 'string' && value.includes('concat=n=3:v=1:a=0[out]')));
  // Without passthrough FFmpeg drops frames that share a timestamp and returns at most 3.
  assert.equal(args[args.indexOf('-fps_mode') + 1], 'passthrough');
});

test('multi-frame extraction args can disable ffmpeg thread limiting', () => {
  const args = __test__.buildGrayFramesExtractionArgs('D:\\videos\\clip.mp4', [10, 25.5, 90], {
    cpuThreadsLimited: false,
  });

  assert.equal(args.includes('-threads'), false);
});

test('fingerprint building always stores the mirrored hash', () => {
  const primary = Buffer.from(Array.from({ length: 32 * 32 }, (_, index) => (index % 32) * 8));
  const [fingerprint] = __test__.buildFingerprintsFromGrayFrames([{ primary, analysis: Buffer.alloc(64 * 64, 128) }], [12.5]);

  assert.match(fingerprint.flippedPHashHex, /^[0-9a-f]{16}$/);
  assert.notEqual(fingerprint.flippedPHashHex, fingerprint.phashHex);
});

test('fingerprints carry the luma range and, for a video with black bars, the picture inside them', () => {
  const letterboxed = (seed) => {
    const analysis = Buffer.alloc(64 * 64);
    for (let y = 8; y < 56; y++) {
      for (let x = 0; x < 64; x++) analysis[y * 64 + x] = 40 + ((x * 3 + y * 5 + seed) % 200);
    }
    return { primary: Buffer.from(Array.from({ length: 32 * 32 }, (_, index) => (index * seed) % 256)), analysis };
  };
  const plain = { primary: Buffer.alloc(32 * 32, 90), analysis: Buffer.alloc(64 * 64, 90) };

  const barred = __test__.buildFingerprintsFromGrayFrames([letterboxed(3), null, letterboxed(7)], [10, 20, 30]);
  assert.deepEqual(barred.map((fingerprint) => fingerprint.borderLtrb), ['0,8,0,8', undefined, '0,8,0,8']);
  assert.match(barred[0].cropPHashHex, /^[0-9a-f]{16}$/);
  assert.match(barred[0].cropFlippedPHashHex, /^[0-9a-f]{16}$/);
  assert.equal(barred[0].cropGrayBytes.length, 32 * 32);
  // The cropped frame holds picture only: nothing of the bars is left in it.
  assert.ok(barred[0].cropGrayBytes.every((value) => value >= 40));
  assert.equal(barred[0].lumaRange, 255);
  assert.equal(barred[1].sampleState, 'unreadable');

  const [unbarred] = __test__.buildFingerprintsFromGrayFrames([plain, plain], [10, 20]);
  assert.deepEqual(
    { border: unbarred.borderLtrb, hash: unbarred.cropPHashHex, bytes: unbarred.cropGrayBytes, range: unbarred.lumaRange },
    { border: null, hash: null, bytes: null, range: 0 },
  );

  // One frame is not enough to believe a border when the video has several samples.
  const [single] = __test__.buildFingerprintsFromGrayFrames([letterboxed(3), null], [10, 20]);
  assert.equal(single.borderLtrb, null);
});

test('single-frame fallback is enabled for incomplete-output and concat failures', () => {
  assert.equal(__test__.shouldFallbackToSingleFrameExtraction(new Error('FFmpeg returned 0')), true);
  assert.equal(__test__.shouldFallbackToSingleFrameExtraction(new Error('Failed to configure output pad on Parsed_concat_12')), true);
  assert.equal(__test__.shouldFallbackToSingleFrameExtraction(new Error('Permission denied')), false);
});

test('exact representative reduction keeps one representative per exact cluster', () => {
  const videos = ['a', 'b', 'c', 'd'].map(video);
  const settings = normalizeDuplicateSettings({ comparisonMode: 'phash' });

  const result = __test__.buildExactRepresentativeIndex([
    ['a', 'b'],
    ['c', 'd'],
  ], videos, settings);

  assert.deepEqual(result.representativeVideos.map((item) => item.id), ['a', 'c']);
  assert.deepEqual(result.membersByRepresentativeId.get('a'), ['a', 'b']);
  assert.deepEqual(result.membersByRepresentativeId.get('c'), ['c', 'd']);
  assert.equal(result.representativeByVideoId.get('b'), 'a');
  assert.equal(result.representativeByVideoId.get('d'), 'c');
});

test('exact representative reduction respects ignored exact pairs', () => {
  const ids = ['0000000000000001', '0000000000000002'];
  const videos = ids.map(video);
  const settings = normalizeDuplicateSettings({
    comparisonMode: 'phash',
    ignoredDuplicatePairs: ['0000000000000001|0000000000000002'],
  });

  const result = __test__.buildExactRepresentativeIndex([
    ids,
  ], videos, settings);

  assert.deepEqual(result.representativeVideos.map((item) => item.id), ids);
  assert.deepEqual(result.membersByRepresentativeId.get(ids[0]), [ids[0]]);
  assert.deepEqual(result.membersByRepresentativeId.get(ids[1]), [ids[1]]);
});

test('representative similarity pairs expand back to all exact-group members', () => {
  const expanded = __test__.expandRepresentativePairs([
    { aId: 'a', bId: 'c', similarity: 96, matchType: 'phash' },
  ], new Map([
    ['a', ['a', 'b']],
    ['c', ['c', 'd']],
  ]));

  assert.deepEqual(
    expanded.map((pair) => [pair.aId, pair.bId].toSorted()).toSorted((left, right) => left.join('|').localeCompare(right.join('|'))),
    [['a', 'c'], ['a', 'd'], ['b', 'c'], ['b', 'd']],
  );
});

test('expanded representative matches still build full mixed groups', () => {
  const videos = ['a', 'b', 'c', 'd'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const expandedPairs = __test__.expandRepresentativePairs([
    { aId: 'a', bId: 'c', similarity: 96, matchType: 'phash' },
  ], new Map([
    ['a', ['a', 'b']],
    ['c', ['c', 'd']],
  ]));

  const groups = __test__.buildGroups([
    ['a', 'b'],
    ['c', 'd'],
  ], expandedPairs, videosById, settings);

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].videoIds.toSorted(), ['a', 'b', 'c', 'd']);
  assert.equal(groups[0].matchType, 'mixed');
});

test('duplicate group IDs are stable when unrelated groups sort before them', () => {
  const videos = ['a', 'b', 'c', 'd'].map(video);
  const videosById = new Map(videos.map((item) => [item.id, item]));
  const settings = normalizeDuplicateSettings({ finalSimilarityThreshold: 95, comparisonMode: 'phash' });
  const baseGroups = __test__.buildGroups([], [
    { aId: 'a', bId: 'b', similarity: 96, matchType: 'phash' },
  ], videosById, settings);
  const expandedGroups = __test__.buildGroups([], [
    { aId: 'c', bId: 'd', similarity: 99, matchType: 'phash' },
    { aId: 'a', bId: 'b', similarity: 96, matchType: 'phash' },
  ], videosById, settings);

  const baseId = baseGroups.find((group) => group.videoIds.includes('a'))?.id;
  const expandedId = expandedGroups.find((group) => group.videoIds.includes('a'))?.id;

  assert.equal(expandedId, baseId);
});

test('exact duplicate pass skips hashing same-size videos outside duration tolerance', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-duplicates-'));
  const folder = path.join(tempRoot, 'videos');
  await fs.mkdir(folder, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(folder, 'a.mp4'), Buffer.alloc(4096, 1)),
    fs.writeFile(path.join(folder, 'b.mp4'), Buffer.alloc(4096, 2)),
  ]);

  const videos = [
    {
      id: 'a',
      filename: 'a.mp4',
      path: path.join(folder, 'a.mp4'),
      sizeBytes: 4096,
      durationSecs: 10,
    },
    {
      id: 'b',
      filename: 'b.mp4',
      path: path.join(folder, 'b.mp4'),
      sizeBytes: 4096,
      durationSecs: 100,
    },
  ];

  const settings = normalizeDuplicateSettings({ durationTolerancePercent: 20 });
  let readAttempts = 0;
  let writeAttempts = 0;
  vi.spyOn(fs, 'readFile').mockImplementation(async (...args) => {
    readAttempts++;
    return await vi.importActual('fs/promises').then((mod) => mod.readFile(...args));
  });
  const cacheAccess = { updateVideoSignatures: async () => { writeAttempts++; } };

  try {
    const exactGroups = await __test__.findExactGroups(
      videos,
      { signatureById: new Map() },
      settings,
      { cancelled: false },
      () => {},
      cacheAccess,
      {},
    );
    assert.deepEqual(exactGroups, []);
    assert.equal(readAttempts, 0);
    assert.equal(writeAttempts, 0);
  } finally {
    vi.restoreAllMocks();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('exact duplicate pass waits for a processing slot before reading quick signatures', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-duplicates-'));
  const videos = ['a', 'b'].map((id) => ({ ...video(id), path: path.join(tempRoot, `${id}.mp4`), sizeBytes: 4096 }));
  await Promise.all(videos.map((item, index) => fs.writeFile(item.path, Buffer.alloc(4096, index))));
  let signatures = 0;
  const cacheAccess = { updateVideoSignatures: async () => { signatures++; } };

  // Take every slot, as another processing step would.
  let freeSlot;
  const busy = processingScheduler.runQueue(['busy'], { getPath: () => tempRoot, cap: 1, work: () => new Promise((resolve) => { freeSlot = resolve; }) });
  try {
    const pass = __test__.findExactGroups(
      videos, { signatureById: new Map() }, normalizeDuplicateSettings({}), { cancelled: false }, () => {}, cacheAccess, {},
    );
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.equal(signatures, 0);
    freeSlot();
    assert.deepEqual(await pass, []);
    assert.equal(signatures, 2);
  } finally {
    freeSlot();
    await busy;
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('exact duplicate pass skips a video that cannot be read and still matches the others', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-duplicates-'));
  const videos = ['a', 'gone', 'b'].map((id) => ({ ...video(id), path: path.join(tempRoot, `${id}.mp4`), sizeBytes: 4096 }));
  await Promise.all(videos.filter((item) => item.id !== 'gone').map((item) => fs.writeFile(item.path, Buffer.alloc(4096, 7))));
  const readErrors = new Map();
  try {
    const run = (signatureById) => __test__.findExactGroups(
      videos, { signatureById, readErrors }, normalizeDuplicateSettings({}), { cancelled: false }, () => {}, { updateVideoSignatures: async () => {} }, {},
    );
    assert.deepEqual(await run(new Map()), [['a', 'b']]);
    assert.deepEqual([...readErrors.keys()], ['gone']);

    // Gone after its quick signature was stored: the whole-file hash is the read that fails.
    readErrors.clear();
    const quick = new Map(videos.map(({ id }) => [id, { file_signature_quick: 'same' }]));
    assert.deepEqual(await run(quick), [['a', 'b']]);
    assert.deepEqual([...readErrors.keys()], ['gone']);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('exact duplicate pass still fails when the cache cannot be written', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-duplicates-'));
  const videos = ['a', 'b'].map((id) => ({ ...video(id), path: path.join(tempRoot, `${id}.mp4`), sizeBytes: 4096 }));
  await Promise.all(videos.map((item) => fs.writeFile(item.path, Buffer.alloc(4096, 7))));
  try {
    await assert.rejects(__test__.findExactGroups(
      videos, { signatureById: new Map(), readErrors: new Map() }, normalizeDuplicateSettings({}), { cancelled: false }, () => {},
      { updateVideoSignatures: async () => { throw new Error('disk full'); } }, {},
    ), /disk full/);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('exact duplicate pass stops before cache writes after cancellation', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-duplicates-'));
  const folder = path.join(tempRoot, 'videos');
  const fileBytes = Buffer.alloc(4096, 7);
  await fs.mkdir(folder, { recursive: true });
  await Promise.all([
    fs.writeFile(path.join(folder, 'a.mp4'), fileBytes),
    fs.writeFile(path.join(folder, 'b.mp4'), fileBytes),
  ]);

  const videos = [
    {
      id: 'a',
      filename: 'a.mp4',
      path: path.join(folder, 'a.mp4'),
      sizeBytes: fileBytes.length,
      durationSecs: 10,
    },
    {
      id: 'b',
      filename: 'b.mp4',
      path: path.join(folder, 'b.mp4'),
      sizeBytes: fileBytes.length,
      durationSecs: 10,
    },
  ];

  let writeAttempts = 0;
  const cacheAccess = { updateVideoSignatures: async () => { writeAttempts++; } };

  const run = { cancelled: false };
  setImmediate(() => {
    run.cancelled = true;
  });

  try {
    await assert.rejects(
      __test__.findExactGroups(
        videos,
        { signatureById: new Map() },
        normalizeDuplicateSettings({}),
        run,
        () => {},
        cacheAccess,
        {},
      ),
      (err) => err instanceof DuplicateCancelledError,
    );
    assert.equal(writeAttempts, 0);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('loadDuplicateCacheState batches uncached folder reads and reports Preparing progress', async () => {
  const folderVideos = Array.from({ length: 18 }, (_, idx) => ({
    ...video(`v${idx}`),
    path: path.resolve('/library', `folder-${idx}`, `v${idx}.mp4`),
  }));
  const settings = normalizeDuplicateSettings({ comparisonMode: 'phash', sampleCount: 1 });
  const batchCalls = [];
  const progressEvents = [];
  const cacheAccess = {
    loadDuplicateFolderStateBatch: async (entries) => {
      batchCalls.push(entries.map((entry) => entry.folderPath));
      return entries.map((entry) => ({
        videoIds: entry.videoIds,
        signatureRows: entry.videoIds.map((id) => ({ id, file_signature_quick: `q-${id}` })),
        completeEntries: entry.videoIds.map((id) => [id, true]),
        failedIds: [],
        mode: 'phash',
        comparisonRows: entry.videoIds.map((id) => ({ video_id: id, sample_index: 0, phash_hex: 'abc' })),
      }));
    },
  };

  try {
    clearDuplicateSessionCache();
    const state = await __test__.loadDuplicateCacheState(
      folderVideos,
      settings,
      { cancelled: false },
      cacheAccess,
      {},
      (payload) => progressEvents.push(payload),
    );
    assert.deepEqual(batchCalls.map((b) => b.length), [16, 2]);
    assert.equal(state.signatureById.size, 18);
    assert.equal(state.comparisonRows.length, 18);
    assert.ok(progressEvents.length >= 1);
    assert.deepEqual(progressEvents.at(-1), { stage: 'Preparing', current: 18, total: 18 });
  } finally {
    clearDuplicateSessionCache();
  }
});
