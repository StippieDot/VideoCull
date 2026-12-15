import { beforeEach, describe, expect, test } from 'vitest';
import useStore from '../../src/store';
import { makeDuplicateGroup, makeVideo } from '../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('store videosById index synchronization', () => {
  beforeEach(() => {
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  test('stays synchronized across setVideos, review edits, batch media updates, deletions, and undo/redo', () => {
    const a = makeVideo('a', { path: 'D:\\Media\\a.mp4' });
    const b = makeVideo('b', { path: 'D:\\Media\\b.mp4' });

    useStore.getState().setVideos([a, b]);
    expect(Object.keys(useStore.getState().videosById)).toEqual(['a', 'b']);
    expect(useStore.getState().videosById.a?.status).toBe('pending');

    useStore.getState().setVideoStatus('a', 'keep');
    expect(useStore.getState().videosById.a?.status).toBe('keep');

    useStore.getState().setVideoRating('b', 4);
    expect(useStore.getState().videosById.b?.rating).toBe(4);

    useStore.getState().toggleFavorite('b');
    expect(useStore.getState().videosById.b?.favorite).toBe(true);

    useStore.getState().addBookmark('a', 12.34);
    expect(useStore.getState().videosById.a?.bookmarks).toEqual([12.3]);

    useStore.getState().updateVideoThumbnailsBatch([{ videoId: 'a', thumbnails: ['thumb_1.jpg'], durationSecs: 42 }]);
    expect(useStore.getState().videosById.a?.thumbnails).toEqual(['thumb_1.jpg']);
    expect(useStore.getState().videosById.a?.durationSecs).toBe(42);

    useStore.getState().undo();
    expect(useStore.getState().videosById.a?.bookmarks).toEqual([]);
    useStore.getState().redo();
    expect(useStore.getState().videosById.a?.bookmarks).toEqual([12.3]);

    useStore.getState().removeDeletedVideos([b.path]);
    expect(useStore.getState().videos).toHaveLength(1);
    expect(useStore.getState().videosById.b).toBeUndefined();
    expect(useStore.getState().videosById.a?.id).toBe('a');
  });

  test('stays synchronized across applyDuplicateResult, setManualDuplicateKeeper, and keeper-order updateSettings', () => {
    const a = makeVideo('a', { path: 'D:\\Media\\a.mp4', width: 1920, height: 1080, sizeBytes: 5000 });
    const b = makeVideo('b', { path: 'D:\\Media\\b.mp4', width: 1280, height: 720, sizeBytes: 10000 });
    useStore.getState().setVideos([a, b]);

    const group = makeDuplicateGroup({ id: 'g1', videoIds: ['a', 'b'], suggestedKeeperId: 'a' });
    useStore.getState().applyDuplicateResult({ status: 'ok', groups: [group] }, { videos: [a, b], scope: 'all' });

    expect(useStore.getState().videosById.a?.duplicateGroupId).toBe('g1');
    expect(useStore.getState().videosById.a?.duplicateSuggestedKeeper).toBe(true);
    expect(useStore.getState().videosById.b?.duplicateSuggestedKeeper).toBe(false);

    useStore.getState().setManualDuplicateKeeper('g1', 'b');
    expect(useStore.getState().videosById.a?.duplicateSuggestedKeeper).toBe(false);
    expect(useStore.getState().videosById.b?.duplicateSuggestedKeeper).toBe(true);

    // Clear manual override and promote 'size' above 'resolution' so b becomes the suggested keeper automatically.
    useStore.getState().setManualDuplicateKeeper('g1', null);
    expect(useStore.getState().videosById.a?.duplicateSuggestedKeeper).toBe(true);

    const currentSettings = useStore.getState().settings;
    useStore.getState().updateSettings({
      duplicates: {
        ...currentSettings.duplicates,
        keeperOrder: ['health', 'size', 'resolution', 'videoBitrate', 'duration', 'fps', 'codec', 'audio'],
      },
    });
    expect(useStore.getState().videosById.b?.duplicateSuggestedKeeper).toBe(true);
    expect(useStore.getState().videosById.a?.duplicateSuggestedKeeper).toBe(false);
  });
});
