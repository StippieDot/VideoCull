import useStore, { flushPendingReviewSaves, persistSettings } from '../../src/store';
import type { TagDefinition, VideoStore } from '../../src/types';
import { makeVideo } from '../helpers/videoFactory';

const tag = (id: string, name: string, color = '#46a758'): TagDefinition => ({ id, name, color });

function installElectronApiMock() {
  const electronAPI = {
    saveConfig: vi.fn().mockResolvedValue(true),
    saveCache: vi.fn().mockResolvedValue(true),
    saveCacheAtomic: vi.fn().mockResolvedValue(true),
    saveReviewState: vi.fn().mockResolvedValue(true),
    getConfig: vi.fn().mockResolvedValue(null),
  };
  (globalThis as { window?: unknown }).window = { electronAPI };
  return electronAPI;
}

function seed(vocabulary: TagDefinition[], videoTags: Record<string, TagDefinition[]> = {}) {
  const store = useStore as typeof useStore & { getInitialState: () => VideoStore };
  store.setState(store.getInitialState(), true);
  useStore.setState({ settings: { ...useStore.getState().settings, tags: vocabulary } });
  useStore.getState().setDirectory('D:\\Media');
  useStore.getState().setVideos(['a', 'b', 'c'].map((id) => makeVideo(id, { tags: videoTags[id] ?? [] })));
}

const tagNamesOf = (id: string) => useStore.getState().videosById[id]?.tags?.map((item) => item.name);

describe('tags in the store', () => {
  let electronAPI: ReturnType<typeof installElectronApiMock>;

  beforeEach(() => {
    electronAPI = installElectronApiMock();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('tagging several videos is one undo step, and is saved to their caches', async () => {
    seed([tag('t1', 'Beach')], { b: [tag('t1', 'Beach')] });

    useStore.getState().setTagOnVideos(['a', 'b'], 't1', true);
    expect(tagNamesOf('a')).toEqual(['Beach']);
    expect(tagNamesOf('b')).toEqual(['Beach']);
    expect(useStore.getState().undoStack.map((entry) => entry.label)).toEqual([expect.stringContaining('Tag "Beach"')]);

    await flushPendingReviewSaves();
    const saved = electronAPI.saveReviewState.mock.calls.map(([, updates]) => JSON.stringify(updates));
    expect(saved.join('')).toContain('"tags"');

    useStore.getState().undo();
    expect(tagNamesOf('a')).toEqual([]);
    expect(tagNamesOf('b')).toEqual(['Beach']);
  });

  test('a new tag is added only once settings are saved; a taken name returns the existing tag', async () => {
    seed([tag('t1', 'Beach')]);

    await expect(useStore.getState().createTag(' beach ')).resolves.toMatchObject({ id: 't1' });
    expect(useStore.getState().settings.tags).toHaveLength(1);

    const created = await useStore.getState().createTag('Alps');
    expect(created?.name).toBe('Alps');
    expect(useStore.getState().settings.tags.map((item) => item.name)).toEqual(['Beach', 'Alps']);

    await persistSettings();
    electronAPI.saveConfig.mockResolvedValueOnce(false);
    await expect(useStore.getState().createTag('Lake')).resolves.toBeNull();
    expect(useStore.getState().settings.tags.map((item) => item.name)).toEqual(['Beach', 'Alps']);
    expect(useStore.getState().toasts.some((toast) => toast.title === 'Tag not created')).toBe(true);
  });

  test('deleting a tag removes it from loaded videos and the filter, without an undo step', async () => {
    seed([tag('t1', 'Beach'), tag('t2', 'Alps')], { a: [tag('t1', 'Beach'), tag('t2', 'Alps')] });
    useStore.getState().setTagFilter(['t1']);
    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['a']);

    await expect(useStore.getState().deleteTag('t1')).resolves.toBe(true);

    expect(useStore.getState().settings.tagTombstones).toEqual(['t1']);
    expect(useStore.getState().settings.tags.map((item) => item.id)).toEqual(['t2']);
    expect(tagNamesOf('a')).toEqual(['Alps']);
    expect(useStore.getState().tagFilter).toEqual([]);
    expect(useStore.getState().undoStack).toEqual([]);
  });

  test('a delete whose settings save fails changes nothing', async () => {
    seed([tag('t1', 'Beach')], { a: [tag('t1', 'Beach')] });
    await persistSettings(); // the session save that opening the folder queued
    electronAPI.saveConfig.mockResolvedValueOnce(false);

    await expect(useStore.getState().deleteTag('t1')).resolves.toBe(false);

    expect(useStore.getState().settings.tags.map((item) => item.id)).toEqual(['t1']);
    expect(useStore.getState().settings.tagTombstones).toEqual([]);
    expect(tagNamesOf('a')).toEqual(['Beach']);
    expect(useStore.getState().toasts.some((toast) => toast.title === 'Tag not deleted')).toBe(true);
  });

  test('merging replaces the tag on videos and in the filter, and later merges follow on', async () => {
    seed([tag('t1', 'Beach'), tag('t2', 'Seaside'), tag('t3', 'Coast')], { a: [tag('t2', 'Seaside')], b: [tag('t1', 'Beach')] });
    useStore.getState().setTagFilter(['t2']);

    await expect(useStore.getState().mergeTag('t2', 't1')).resolves.toBe(true);
    expect(tagNamesOf('a')).toEqual(['Beach']);
    expect(useStore.getState().tagFilter).toEqual(['t1']);
    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['a', 'b']);

    await useStore.getState().mergeTag('t1', 't3');
    expect(useStore.getState().settings.tagMerges).toEqual({ t2: 't3', t1: 't3' });

    // A folder that was closed during both merges still carries the first tag.
    useStore.getState().setVideos([makeVideo('late', { tags: [tag('t2', 'Seaside')] })]);
    useStore.getState().reconcileLoadedTags();
    expect(tagNamesOf('late')).toEqual(['Coast']);
  });

  test('a merge whose settings save fails changes nothing', async () => {
    seed([tag('t1', 'Beach'), tag('t2', 'Seaside')], { a: [tag('t2', 'Seaside')] });
    await persistSettings();
    electronAPI.saveConfig.mockResolvedValueOnce(false);

    await expect(useStore.getState().mergeTag('t2', 't1')).resolves.toBe(false);

    expect(tagNamesOf('a')).toEqual(['Seaside']);
    expect(useStore.getState().settings).toMatchObject({ tagTombstones: [], tagMerges: {} });
    expect(useStore.getState().settings.tags).toHaveLength(2);
  });

  test('toggling adds the tag to all videos while only some carry it, then removes it', () => {
    seed([tag('t1', 'Beach')], { a: [tag('t1', 'Beach')] });
    useStore.getState().toggleTag(['a', 'b'], 't1');
    expect([tagNamesOf('a'), tagNamesOf('b')]).toEqual([['Beach'], ['Beach']]);
    useStore.getState().toggleTag(['a', 'b'], 't1');
    expect([tagNamesOf('a'), tagNamesOf('b')]).toEqual([[], []]);
  });

  test('tags found in a folder are offered back once, and restoring adds them to the vocabulary', async () => {
    seed([tag('t1', 'Beach')], { a: [tag('t9', 'Found elsewhere')] });

    useStore.getState().reconcileLoadedTags();
    useStore.getState().reconcileLoadedTags();
    const offers = useStore.getState().toasts.filter((toast) => toast.actionLabel === 'Restore');
    expect(offers).toHaveLength(1);

    offers[0].action?.();
    await vi.waitFor(() => expect(useStore.getState().settings.tags.map((item) => item.id)).toEqual(['t1', 't9']));
  });

  test('turning the feature off clears the tag filter', () => {
    seed([tag('t1', 'Beach')], { a: [tag('t1', 'Beach')] });
    useStore.getState().setTagFilter(['t1']);

    useStore.getState().updateSettings({ features: { ...useStore.getState().settings.features, tags: false } });

    expect(useStore.getState().tagFilter).toEqual([]);
    expect(useStore.getState().filteredVideos).toHaveLength(3);
  });
});
