import { describe, expect, test } from 'vitest';
import {
  createQueuedAction,
  describeActiveProcessing,
  describeQueuedAction,
  isPartialClipsRunning,
  pruneDuplicateResultToActiveVideos,
  queuedActionKey,
  SMALL_REGENERATE_PARALLEL_LIMIT,
} from '../../src/actionQueue';
import type { DuplicateResult } from '../../src/types';

describe('actionQueue helpers', () => {
  test('identifies partial clip stages accurately', () => {
    expect(isPartialClipsRunning(false, 'Reading sound')).toBe(false);
    expect(isPartialClipsRunning(true, 'Comparing pHashes')).toBe(false);
    expect(isPartialClipsRunning(true, 'Reading sound')).toBe(true);
    expect(isPartialClipsRunning(true, 'Searching partial clips')).toBe(true);
    expect(isPartialClipsRunning(true, 'Checking pictures')).toBe(true);
  });

  test('describes active processing in priority order', () => {
    expect(describeActiveProcessing({ isGenerating: false, isFindingDuplicates: false })).toBeNull();
    expect(describeActiveProcessing({ isGenerating: false, isFindingDuplicates: false, isVerifying: true })).toBe('Checking folders for changes');
    expect(describeActiveProcessing({ isGenerating: true, genPhase: 'metadata', isFindingDuplicates: false, isVerifying: true })).toBe('Reading video info');
    expect(describeActiveProcessing({ isGenerating: true, genPhase: 'thumbnails', isFindingDuplicates: false, isVerifying: true })).toBe('Generating thumbnails');
    expect(describeActiveProcessing({ isGenerating: false, isFindingDuplicates: true, duplicateStage: 'Reading sound', isVerifying: true })).toBe('Finding partial clips');
    expect(describeActiveProcessing({ isGenerating: false, isFindingDuplicates: true, duplicateStage: 'Preparing', isVerifying: true })).toBe('Finding duplicates');
  });

  test('prunes duplicate results to active videos without discarding surviving groups', () => {
    const result: DuplicateResult = {
      status: 'ok',
      settingsKey: 'k1',
      groups: [
        {
          id: 'g1',
          videoIds: ['a', 'b', 'gone'],
          similarity: 100,
          matchType: 'exact',
          suggestedKeeperId: 'gone',
          manualSuggestedKeeperId: 'gone',
          reason: 'Exact file match',
          exactVideoIds: ['a', 'b', 'gone'],
          pairs: [
            { aId: 'a', bId: 'b', similarity: 100, matchType: 'exact' },
            { aId: 'a', bId: 'gone', similarity: 100, matchType: 'exact' },
          ],
        },
        {
          id: 'g2',
          videoIds: ['c', 'gone'],
          similarity: 95,
          matchType: 'phash',
          suggestedKeeperId: 'c',
          reason: '95% visual match',
        },
      ],
      videos: [
        { id: 'a', duplicateGroupId: 'g1', duplicateSimilarity: 100, duplicateMatchType: 'exact', duplicateSuggestedKeeper: false, duplicateExact: true, duplicateGroupSize: 3, duplicateMatchReason: 'Exact file match' },
        { id: 'b', duplicateGroupId: 'g1', duplicateSimilarity: 100, duplicateMatchType: 'exact', duplicateSuggestedKeeper: false, duplicateExact: true, duplicateGroupSize: 3, duplicateMatchReason: 'Exact file match' },
        { id: 'gone', duplicateGroupId: 'g1', duplicateSimilarity: 100, duplicateMatchType: 'exact', duplicateSuggestedKeeper: true, duplicateExact: true, duplicateGroupSize: 3, duplicateMatchReason: 'Exact file match' },
        { id: 'c', duplicateGroupId: 'g2', duplicateSimilarity: 95, duplicateMatchType: 'phash', duplicateSuggestedKeeper: true, duplicateExact: false, duplicateGroupSize: 2, duplicateMatchReason: '95% visual match' },
      ],
      stats: {
        groupCount: 2,
        duplicateVideoCount: 4,
        exactGroupCount: 1,
        similarityGroupCount: 1,
        verification: { candidates: 2, accepted: 1, rejected: 1, unverifiable: 0, pending: 0, unlisted: 0, complete: true, manyNearMisses: false },
      },
    };

    const pruned = pruneDuplicateResultToActiveVideos(result, new Set(['a', 'b', 'c']));
    expect(pruned.groups).toHaveLength(1);
    expect(pruned.groups?.[0].videoIds).toEqual(['a', 'b']);
    expect(pruned.groups?.[0].exactVideoIds).toEqual(['a', 'b']);
    expect(pruned.groups?.[0].pairs).toEqual([{ aId: 'a', bId: 'b', similarity: 100, matchType: 'exact' }]);
    expect(pruned.groups?.[0].manualSuggestedKeeperId).toBeNull();
    expect(pruned.groups?.[0].suggestedKeeperId).toBe('a');
    expect(pruned.videos?.map((v) => v.id)).toEqual(['a', 'b']);
    expect(pruned.stats).toEqual({
      groupCount: 1,
      duplicateVideoCount: 2,
      exactGroupCount: 1,
      similarityGroupCount: 0,
      verification: result.stats?.verification,
    });
  });

  test('drops disconnected survivors when a bridge video is removed during pruning', () => {
    const result: DuplicateResult = {
      status: 'ok',
      settingsKey: 'k2',
      groups: [
        {
          id: 'g-chain',
          videoIds: ['a', 'b', 'c', 'd'],
          similarity: 95,
          matchType: 'phash',
          suggestedKeeperId: 'b',
          reason: 'Same content at 3 of 3 sampled moments',
          pairs: [
            { aId: 'a', bId: 'b', similarity: 95, matchType: 'phash' },
            { aId: 'b', bId: 'c', similarity: 96, matchType: 'phash' },
            { aId: 'c', bId: 'd', similarity: 97, matchType: 'phash' },
          ],
        },
      ],
      videos: [
        { id: 'a', duplicateGroupId: 'g-chain', duplicateSimilarity: 95, duplicateMatchType: 'phash', duplicateSuggestedKeeper: false, duplicateExact: false, duplicateGroupSize: 4, duplicateMatchReason: 'Same content' },
        { id: 'b', duplicateGroupId: 'g-chain', duplicateSimilarity: 95, duplicateMatchType: 'phash', duplicateSuggestedKeeper: true, duplicateExact: false, duplicateGroupSize: 4, duplicateMatchReason: 'Same content' },
        { id: 'c', duplicateGroupId: 'g-chain', duplicateSimilarity: 95, duplicateMatchType: 'phash', duplicateSuggestedKeeper: false, duplicateExact: false, duplicateGroupSize: 4, duplicateMatchReason: 'Same content' },
        { id: 'd', duplicateGroupId: 'g-chain', duplicateSimilarity: 95, duplicateMatchType: 'phash', duplicateSuggestedKeeper: false, duplicateExact: false, duplicateGroupSize: 4, duplicateMatchReason: 'Same content' },
      ],
      stats: { groupCount: 1, duplicateVideoCount: 4, exactGroupCount: 0, similarityGroupCount: 1 },
    };

    const pruned = pruneDuplicateResultToActiveVideos(result, new Set(['a', 'c', 'd']));
    expect(pruned.groups).toHaveLength(1);
    expect(pruned.groups?.[0].videoIds).toEqual(['c', 'd']);
    expect(pruned.groups?.[0].pairs).toEqual([{ aId: 'c', bId: 'd', similarity: 97, matchType: 'phash' }]);
    expect(pruned.groups?.[0].suggestedKeeperId).toBe('c');
    expect(pruned.videos?.map((video) => video.id)).toEqual(['c', 'd']);
    expect(pruned.stats).toMatchObject({ groupCount: 1, duplicateVideoCount: 2 });
  });

  test('builds stable deduplication keys and user-facing labels', () => {
    expect(queuedActionKey({ kind: 'find-duplicates' })).toBe('find-duplicates');
    expect(queuedActionKey({ kind: 'find-duplicates', checkAllNearMisses: true })).toBe('find-duplicates:near-misses');
    expect(queuedActionKey({ kind: 'switch-duplicate-method', comparisonMode: 'visual' })).toBe('switch-duplicate-method:visual');
    expect(queuedActionKey({ kind: 'find-partial-clips' })).toBe('find-partial-clips');
    expect(queuedActionKey({ kind: 'regenerate-thumbnails', videoIds: ['b', 'a'] })).toBe('regenerate-thumbnails:a,b');

    expect(describeQueuedAction({ kind: 'find-duplicates' })).toBe('Find Duplicates');
    expect(describeQueuedAction({ kind: 'find-duplicates', checkAllNearMisses: true })).toBe('Check remaining near misses');
    expect(describeQueuedAction({ kind: 'switch-duplicate-method', comparisonMode: 'phash' })).toBe('Find Duplicates with pHash');
    expect(describeQueuedAction({ kind: 'switch-duplicate-method', comparisonMode: 'visual' })).toBe('Find Duplicates with Visual Similarity');
    expect(describeQueuedAction({ kind: 'find-partial-clips' })).toBe('Find Partial Clips');
    expect(describeQueuedAction({ kind: 'regenerate-thumbnails', videoIds: ['a'] })).toBe('Regenerate thumbnails (1 video)');
    expect(describeQueuedAction({ kind: 'regenerate-thumbnails', videoIds: ['a', 'b'] })).toBe('Regenerate thumbnails (2 videos)');
    expect(SMALL_REGENERATE_PARALLEL_LIMIT).toBe(10);

    const first = createQueuedAction({ kind: 'find-partial-clips' });
    const second = createQueuedAction({ kind: 'find-partial-clips' });
    expect(first.id).not.toBe(second.id);

    const regenIds = ['b', 'a'];
    const queuedRegen = createQueuedAction({ kind: 'regenerate-thumbnails', videoIds: regenIds, waitForVerify: true });
    regenIds.push('c');
    expect(queuedRegen).toMatchObject({ kind: 'regenerate-thumbnails', videoIds: ['b', 'a'], waitForVerify: true });
  });
});
