import { afterEach, expect, test } from 'vitest';
import { summariseDuplicateGroup } from '../../src/duplicateGroupRebuild';
import { translateDuplicateReason, translateKeeperReason } from '../../src/duplicateReasonText';
import { applyLanguageSetting } from '../../src/i18n';
import { rankKeeperCandidates, type PictureSizes, type UnreadableSamples } from '../../src/keeperRanking';
import type { DuplicateGroupPair, Video } from '../../src/types';
import { makeDuplicateGroup, makeVideo } from '../helpers/videoFactory';

// The reasons come from the ranking and grouping code itself, so rewording one there without
// updating duplicateReasonText.ts fails here instead of silently showing English.

afterEach(() => applyLanguageSetting('auto'));

function keeperReason(rule: string, better: Partial<Video>, worse: Partial<Video>, unreadable: UnreadableSamples = {}, pictures: PictureSizes = {}): string {
  const probed = { metadataVersion: 2, audioCodec: 'aac', width: 1920, height: 1080 };
  const ranking = rankKeeperCandidates(
    [makeVideo('a', { ...probed, ...better }), makeVideo('b', { ...probed, ...worse })],
    [rule], ['hevc', 'h264'], unreadable, pictures,
  );
  return ranking!.reasons.b;
}

const unreadable = (samples: Array<{ index: number; percent: number | null }>): UnreadableSamples => ({ a: [], b: samples });

const KEEPER_REASONS: Array<[string, string]> = [
  ['no audio', keeperReason('audio', {}, { audioCodec: null })],
  ['resolution', keeperReason('resolution', {}, { width: 1280, height: 720 })],
  ['black bars', keeperReason('resolution', {}, {}, {}, { b: { width: 1280, height: 720 } })],
  ['bitrate', keeperReason('videoBitrate', { videoBitrate: 2000 }, { videoBitrate: 1000 })],
  ['duration', keeperReason('duration', { durationSecs: 60 }, { durationSecs: 52.5 })],
  ['frame rate', keeperReason('fps', { fps: 59.94 }, { fps: 29.97 })],
  ['unknown frame rate', keeperReason('fps', { fps: 30 }, { fps: null })],
  ['size', keeperReason('size', { sizeBytes: 200 }, { sizeBytes: 100 })],
  ['codec', keeperReason('codec', { videoCodec: 'hevc' }, { videoCodec: 'h264' })],
  ['file name', keeperReason('size', {}, {})],
  ['unreadable position', keeperReason('health', {}, {}, unreadable([{ index: 0, percent: 20 }]))],
  ['unreadable positions', keeperReason('health', {}, {}, unreadable([{ index: 0, percent: 20 }, { index: 1, percent: null }, { index: 2, percent: 60 }]))],
];

const pair = (matchType: DuplicateGroupPair['matchType']) => ({ aId: 'a', bId: 'b', similarity: 98, matchType, comparedSamples: 4 }) as DuplicateGroupPair;
const matchReason = (...pairs: DuplicateGroupPair[]) => summariseDuplicateGroup(['a', 'b'], pairs, makeDuplicateGroup({ sampleCount: 5 }), new Map()).reason;

const MATCH_REASONS: Array<[string, string]> = [
  ['exact', matchReason(pair('exact'))],
  ['visual', matchReason(pair('visual'))],
  ['mixed', matchReason(pair('exact'), pair('visual'))],
];

test.each([
  ...KEEPER_REASONS.map(([name, reason]) => [`keeper: ${name}`, reason, translateKeeperReason] as const),
  ...MATCH_REASONS.map(([name, reason]) => [`match: ${name}`, reason, translateDuplicateReason] as const),
])('%s', (_name, reason, translate) => {
  expect(reason).toBeTruthy();
  applyLanguageSetting('en');
  expect(translate(reason)).toBe(reason);
  applyLanguageSetting('ja');
  // "fps" is the only Latin word the Japanese texts keep.
  expect(translate(reason).replace(/fps/g, '')).not.toMatch(/[A-Za-z]/);
});

test('an unrecognised reason is shown as it is', () => {
  applyLanguageSetting('ja');
  expect(translateKeeperReason('something new')).toBe('something new');
  expect(translateDuplicateReason('something new')).toBe('something new');
});
