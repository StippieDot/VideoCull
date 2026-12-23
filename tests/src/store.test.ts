import useStore, { __test__, hasActiveFilters } from '../../src/store';
import type { VideoStore } from '../../src/types';
import { getResolutionBucket } from '../../src/utils';
import { makeDuplicateGroup as makeGroup, makeVideo } from '../helpers/videoFactory';

type FilterState = Pick<VideoStore,
  'videos' | 'searchQuery' | 'statusFilter' | 'minSizeFilter' | 'maxSizeFilter' | 'minDurationFilter' | 'maxDurationFilter' |
  'folderFilter' | 'minRatingFilter' | 'favoritesFilter' | 'tagFilter' | 'incompatibleFilter' | 'duplicateFilter' | 'resolutionFilter' |
  'sortBy' | 'sortOrder' | 'groupByFolder' | 'folderSortBy' | 'folderSortOrder'
>;

function makeFilterState(overrides: Partial<FilterState> = {}): FilterState {
  return {
    videos: [],
    searchQuery: '',
    statusFilter: 'all',
    minSizeFilter: 0,
    maxSizeFilter: null,
    minDurationFilter: 0,
    maxDurationFilter: null,
    folderFilter: null,
    minRatingFilter: 0,
    favoritesFilter: false,
    tagFilter: [],
    incompatibleFilter: false,
    duplicateFilter: false,
    resolutionFilter: [],
    sortBy: 'name',
    sortOrder: 'asc',
    groupByFolder: false,
    folderSortBy: 'name',
    folderSortOrder: 'asc',
    ...overrides,
  };
}

describe('store filtering and grouping behavior', () => {
  test('sorts numbered filenames in natural numeric order', () => {
    const videos = [
      makeVideo('ten', { filename: 'file 10.mp4' }),
      makeVideo('two', { filename: 'file 2.mp4' }),
      makeVideo('one', { filename: 'file 1.mp4' }),
    ];

    const filtered = __test__.computeFiltered(makeFilterState({ videos }));

    expect(filtered.map((video) => video.filename)).toEqual([
      'file 1.mp4',
      'file 2.mp4',
      'file 10.mp4',
    ]);
  });

  test('keeps only videos that satisfy the active review filters', () => {
    const videos = [
      makeVideo('a', { sizeBytes: 500, durationSecs: 30, rating: 4, favorite: true, duplicateGroupId: 'g1' }),
      makeVideo('b', { sizeBytes: 300, durationSecs: 20, rating: 2, favorite: false, compatible: false }),
      makeVideo('c', { sizeBytes: 700, durationSecs: 40, rating: 5, favorite: true, duplicateGroupId: 'g2' }),
    ];

    const filtered = __test__.computeFiltered(
      makeFilterState({
        videos,
        minSizeFilter: 400,
        minDurationFilter: 25,
        minRatingFilter: 4,
        favoritesFilter: true,
        duplicateFilter: true,
        sortBy: 'size',
        sortOrder: 'desc',
      })
    );

    expect(filtered.map((video) => video.id)).toEqual(['c', 'a']);
  });

  test('orders grouped results by total folder size before applying item sorting inside each folder', () => {
    const videos = [
      makeVideo('a', { path: 'C:\\one\\a.mp4', sizeBytes: 50 }),
      makeVideo('b', { path: 'C:\\two\\b.mp4', sizeBytes: 500 }),
      makeVideo('c', { path: 'C:\\two\\c.mp4', sizeBytes: 10 }),
    ];

    const filtered = __test__.computeFiltered(
      makeFilterState({
        videos,
        groupByFolder: true,
        folderSortBy: 'size',
        folderSortOrder: 'desc',
        sortBy: 'name',
        sortOrder: 'asc',
      })
    );

    expect(filtered.map((video) => video.id)).toEqual(['b', 'c', 'a']);
  });

  test('orders grouped results by unreviewed (pending) count with A-to-Z tie-breaker', () => {
    const videos = [
      makeVideo('a1', { path: 'C:\\alpha\\a1.mp4', status: 'pending' }),
      makeVideo('a2', { path: 'C:\\alpha\\a2.mp4', status: 'keep' }),
      makeVideo('b1', { path: 'C:\\beta\\b1.mp4', status: 'pending' }),
      makeVideo('b2', { path: 'C:\\beta\\b2.mp4', status: 'pending' }),
      makeVideo('c1', { path: 'C:\\gamma\\c1.mp4', status: 'keep' }),
      makeVideo('d1', { path: 'C:\\delta\\d1.mp4', status: 'skipped' }),
    ];

    const desc = __test__.computeFiltered(
      makeFilterState({
        videos,
        groupByFolder: true,
        folderSortBy: 'unreviewed',
        folderSortOrder: 'desc',
        sortBy: 'name',
        sortOrder: 'asc',
      })
    );
    // beta (2), alpha (1), then delta & gamma tied at 0 ordered A-to-Z.
    expect(desc.map((video) => video.id)).toEqual(['b1', 'b2', 'a1', 'a2', 'd1', 'c1']);

    const asc = __test__.computeFiltered(
      makeFilterState({
        videos,
        groupByFolder: true,
        folderSortBy: 'unreviewed',
        folderSortOrder: 'asc',
        sortBy: 'name',
        sortOrder: 'asc',
      })
    );
    expect(asc.map((video) => video.id)).toEqual(['d1', 'c1', 'a1', 'a2', 'b1', 'b2']);
  });

  test('orders resolution sort by actual pixel count regardless of orientation', () => {
    const videos = [
      makeVideo('sd', { width: 854, height: 480, path: 'C:\\one\\sd.mp4' }),
      makeVideo('portrait-hd', { width: 1080, height: 1920, path: 'C:\\one\\portrait.mp4' }),
      makeVideo('wide-hd', { width: 1920, height: 1080, path: 'C:\\one\\wide.mp4' }),
      makeVideo('uhd', { width: 3840, height: 2160, path: 'C:\\one\\uhd.mp4' }),
    ];

    const filtered = __test__.computeFiltered(
      makeFilterState({
        videos,
        sortBy: 'resolution',
        sortOrder: 'desc',
      })
    );

    expect(filtered.map((video) => video.id)).toEqual(['uhd', 'portrait-hd', 'wide-hd', 'sd']);
  });

  test('orders resolution sort by the displayed resolution tier instead of rewarding wider low-height files', () => {
    const videos = [
      makeVideo('400p-wide', { width: 640, height: 400, path: 'C:\\one\\400p-wide.mp4' }),
      makeVideo('352p-extra-wide', { width: 720, height: 352, path: 'C:\\one\\352p-extra-wide.mp4' }),
      makeVideo('432p-classic', { width: 576, height: 432, path: 'C:\\one\\432p-classic.mp4' }),
    ];

    const filtered = __test__.computeFiltered(
      makeFilterState({
        videos,
        sortBy: 'resolution',
        sortOrder: 'desc',
      })
    );

    expect(filtered.map((video) => video.id)).toEqual(['432p-classic', '400p-wide', '352p-extra-wide']);
  });
});

describe('duplicate pair normalization', () => {
  test('stores a valid duplicate pair key in stable lowercase order', () => {
    expect(__test__.normalizeDuplicatePairKey('ABCDEFABCDEFABCD|0011223344556677')).toBe('0011223344556677|abcdefabcdefabcd');
  });

  test('rejects malformed duplicate pair keys', () => {
    expect(__test__.normalizeDuplicatePairKey('bad')).toBeNull();
  });

  test('rejects duplicate pair keys that point to the same video twice', () => {
    expect(__test__.normalizeDuplicatePairKey('0011223344556677|0011223344556677')).toBeNull();
  });
});

describe('duplicate group annotations', () => {
  test('marks videos inside a duplicate group with their group metadata', () => {
    const videos = [
      makeVideo('a', { duplicateGroupId: 'old', duplicateSuggestedKeeper: true }),
      makeVideo('b'),
      makeVideo('c', { duplicateGroupId: 'stale' }),
    ];
    const groups = [makeGroup({ videoIds: ['a', 'b'], suggestedKeeperId: 'b', exactVideoIds: ['a'] })];

    const next = __test__.applyDuplicateGroupsToVideos(videos, groups);

    expect(next[0]).toMatchObject({
      duplicateGroupId: 'group-1',
      duplicateSuggestedKeeper: false,
      duplicateExact: true,
      duplicateGroupSize: 2,
    });
    expect(next[1]).toMatchObject({
      duplicateGroupId: 'group-1',
      duplicateSuggestedKeeper: true,
      duplicateMatchType: 'visual',
    });
  });

  test('clears stale duplicate metadata from videos that no longer belong to a group', () => {
    const videos = [
      makeVideo('a', { duplicateGroupId: 'old' }),
      makeVideo('b', { duplicateGroupId: 'stale', duplicateSuggestedKeeper: true }),
    ];

    const next = __test__.applyDuplicateGroupsToVideos(videos, []);

    expect(next[0]).toMatchObject({
      duplicateGroupId: null,
      duplicateSuggestedKeeper: false,
      duplicateGroupSize: 0,
    });
    expect(next[1]).toMatchObject({
      duplicateGroupId: null,
      duplicateSuggestedKeeper: false,
      duplicateGroupSize: 0,
    });
  });
});

describe('keeper suggestions', () => {
  test('picks the highest-ranked video when no manual override exists', () => {
    const videos = [
      makeVideo('a', { path: 'C:\\z.mp4', width: 1280, height: 720, videoBitrate: 2000, durationSecs: 30, fps: 30, sizeBytes: 100 }),
      makeVideo('b', { path: 'C:\\a.mp4', width: 1920, height: 1080, videoBitrate: 4000, durationSecs: 60, fps: 60, sizeBytes: 150 }),
    ];

    const groups = __test__.applyKeeperOrderToGroups([makeGroup({ videoIds: ['a', 'b'] })], videos, ['resolution', 'size']);
    expect(groups[0]?.suggestedKeeperId).toBe('b');
  });

  test('uses bitrate when displayed resolution tiers match', () => {
    const videos = [
      makeVideo('more-pixels', { path: 'C:\\more-pixels.mp4', width: 1920, height: 1080, videoBitrate: 3586000 }),
      makeVideo('higher-bitrate', { path: 'C:\\higher-bitrate.mp4', width: 1920, height: 800, videoBitrate: 6008000 }),
      makeVideo('lower-tier', { path: 'C:\\lower-tier.mp4', width: 1280, height: 720, videoBitrate: 12000000 }),
    ];

    const groups = __test__.applyKeeperOrderToGroups(
      [makeGroup({ videoIds: ['more-pixels', 'higher-bitrate', 'lower-tier'] })],
      videos,
      ['resolution', 'videoBitrate']
    );

    expect(groups[0]?.suggestedKeeperId).toBe('higher-bitrate');
  });

  test('prefers the higher-ranked codec only when the codec rule comes first', () => {
    const videos = [
      makeVideo('h264', { path: 'C:\\h264.mp4', videoCodec: 'h264', videoBitrate: 10000000 }),
      makeVideo('hevc', { path: 'C:\\hevc.mp4', videoCodec: 'hevc', videoBitrate: 6000000 }),
    ];
    const group = [makeGroup({ videoIds: ['h264', 'hevc'] })];
    const codecOrder = ['av1', 'hevc', 'vp9', 'h264'];

    expect(__test__.applyKeeperOrderToGroups(group, videos, ['codec', 'videoBitrate'], codecOrder)[0]?.suggestedKeeperId).toBe('hevc');
    expect(__test__.applyKeeperOrderToGroups(group, videos, ['videoBitrate', 'codec'], codecOrder)[0]?.suggestedKeeperId).toBe('h264');
  });

  test('counts alternative ffprobe codec names as their family', () => {
    const videos = [
      makeVideo('wmv', { path: 'C:\\wmv.wmv', videoCodec: 'wmv3' }),
      makeVideo('mpeg4', { path: 'C:\\mpeg4.avi', videoCodec: 'mpeg4' }),
      makeVideo('h265', { path: 'C:\\h265.mkv', videoCodec: 'h265' }),
    ];
    const codecOrder = ['av1', 'hevc', 'vp9', 'h264', 'vp8', 'mpeg4', 'mpeg2video', 'vc1'];
    const keeper = (ids: string[]) => __test__.applyKeeperOrderToGroups([makeGroup({ videoIds: ids })], videos, ['codec'], codecOrder)[0]?.suggestedKeeperId;

    expect(keeper(['wmv', 'mpeg4'])).toBe('mpeg4');
    expect(keeper(['mpeg4', 'h265'])).toBe('h265');
  });

  test('does not assign a resolution tier to incomplete metadata', () => {
    const videos = [
      makeVideo('incomplete', { path: 'C:\\incomplete.mp4', width: 1920, height: null, videoBitrate: 6008000 }),
      makeVideo('complete', { path: 'C:\\complete.mp4', width: 1280, height: 720, videoBitrate: 3586000 }),
    ];

    const groups = __test__.applyKeeperOrderToGroups(
      [makeGroup({ videoIds: ['incomplete', 'complete'] })],
      videos,
      ['resolution', 'videoBitrate']
    );

    expect(groups[0]?.suggestedKeeperId).toBe('complete');
  });

  test('keeps a valid manual keeper override instead of replacing it with the automatic ranking', () => {
    const videos = [
      makeVideo('a', { path: 'C:\\z.mp4', width: 1280, height: 720, videoBitrate: 2000, durationSecs: 30, fps: 30, sizeBytes: 100 }),
      makeVideo('b', { path: 'C:\\a.mp4', width: 1920, height: 1080, videoBitrate: 4000, durationSecs: 60, fps: 60, sizeBytes: 150 }),
      makeVideo('c', { path: 'C:\\c.mp4', width: 640, height: 480, videoBitrate: 1000, durationSecs: 20, fps: 24, sizeBytes: 80 }),
    ];

    const groups = __test__.applyKeeperOrderToGroups(
      [makeGroup({ videoIds: ['a', 'b'], manualSuggestedKeeperId: 'a', suggestedKeeperId: 'b' }), makeGroup({ id: 'group-2', videoIds: ['b', 'c'], suggestedKeeperId: 'b', reason: 'Other' })],
      videos,
      ['resolution', 'size']
    );

    expect(groups[0]?.suggestedKeeperId).toBe('a');
    expect(groups[0]?.manualSuggestedKeeperId).toBe('a');
    expect(groups[1]?.suggestedKeeperId).toBe('b');
  });
});

describe('review scope behavior', () => {
  const videos = [makeVideo('a'), makeVideo('b'), makeVideo('c')];
  const filteredVideos = [videos[1]!, videos[2]!];

  test('honors an explicit review scope when the current video is still inside it', () => {
    expect(__test__.getReviewScopeIdsForVideo('b', ['b', 'a', 'b'], videos, filteredVideos)).toEqual(['b', 'a']);
  });

  test('falls back to the filtered view when the explicit scope no longer contains the current video', () => {
    expect(__test__.getReviewScopeIdsForVideo('c', ['a'], videos, filteredVideos)).toEqual(['b', 'c']);
  });

  test('falls back to all loaded videos when neither the explicit nor filtered scope contains the current video', () => {
    expect(__test__.getReviewScopeIdsForVideo('a', ['x'], videos, filteredVideos)).toEqual(['a', 'b', 'c']);
  });
});

describe('directory identity', () => {
  test('keeps only the first occurrence of each normalized directory path', () => {
    expect(__test__.uniqueDirectories([
      'C:\\Media',
      'c:/media/',
      'D:\\Clips',
      'D:\\Clips\\',
    ])).toEqual(['C:\\Media', 'D:\\Clips']);
  });

  test('keeps folders that differ only in letter case apart on Linux', () => {
    vi.stubGlobal('window', { electronAPI: { platform: 'linux' } });
    try {
      expect(__test__.uniqueDirectories(['/media/LinuxCase/Project', '/media/LinuxCase/project']))
        .toEqual(['/media/LinuxCase/Project', '/media/LinuxCase/project']);
      expect(__test__.isPathInsideRoot('/media/LinuxCase/project/a.mp4', '/media/LinuxCase/Project')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

test('the title bar path filter keeps a folder and everything below it, not folders that only start alike', () => {
  const videos = [
    makeVideo('top', {}, 'P:\\AI'),
    makeVideo('deep', {}, 'P:\\AI\\Traingon\\Holiday'),
    makeVideo('alike', {}, 'P:\\AI Extra'),
    makeVideo('other', {}, 'P:\\Downloads'),
  ];
  const filtered = __test__.computeFiltered(makeFilterState({ videos, folderFilter: { path: 'P:\\AI', includeSubfolders: true } }));
  expect(filtered.map((video) => video.id).sort()).toEqual(['deep', 'top']);
  // A drive root is written with its separator.
  expect(__test__.computeFiltered(makeFilterState({ videos, folderFilter: { path: 'P:\\', includeSubfolders: true } }))).toHaveLength(4);
  // Without subfolders, only the folder's own videos.
  const exact = __test__.computeFiltered(makeFilterState({ videos, folderFilter: { path: 'P:\\AI', includeSubfolders: false } }));
  expect(exact.map((video) => video.id)).toEqual(['top']);
  // Letter case and a drive root's trailing separator do not matter either.
  expect(__test__.computeFiltered(makeFilterState({ videos, folderFilter: { path: 'p:\\ai', includeSubfolders: false } }))
    .map((video) => video.id)).toEqual(['top']);
  const onRoot = [makeVideo('root', {}, 'P:'), ...videos];
  expect(__test__.computeFiltered(makeFilterState({ videos: onRoot, folderFilter: { path: 'P:\\', includeSubfolders: false } }))
    .map((video) => video.id)).toEqual(['root']);
});

describe('keeper ranking matches the backend copy', () => {
  test('keeper, deciding rule and reasons agree on shared groups', async () => {
    const backend = (await import('../../electron/duplicate-utils.js')).default;
    const order = ['health', 'resolution', 'videoBitrate', 'duration', 'fps', 'size', 'codec', 'audio'];
    const codecOrder = ['av1', 'hevc', 'vp9', 'h264', 'vp8', 'mpeg4', 'mpeg2video', 'vc1'];
    const base = { width: 1920, height: 1080, videoBitrate: 3000, durationSecs: 600, fps: 30, sizeBytes: 50, videoCodec: 'hevc' };
    const groups = [
      [{ id: 'a', path: 'a.mp4', ...base }, { id: 'b', path: 'b.mp4', ...base, width: 1280, height: 720 }],
      [{ id: 'a', path: 'a.mp4', ...base, durationSecs: 595 }, { id: 'b', path: 'b.mp4', ...base, videoBitrate: 4000 }],
      [{ id: 'a', path: 'a.mp4', ...base, durationSecs: 580 }, { id: 'b', path: 'b.mp4', ...base, videoBitrate: 4000 }],
      [{ id: 'a', path: 'b.mp4', ...base }, { id: 'b', path: 'a.mp4', ...base }, { id: 'c', path: 'c.mp4', ...base, videoCodec: 'mpeg4' }],
      [{ id: 'a', path: 'a.mp4', ...base, audioCodec: null, metadataVersion: 2 }, { id: 'b', path: 'b.mp4', ...base, width: 1280, height: 720, audioCodec: 'aac', metadataVersion: 2 }],
    ];
    const unreadable = { a: [{ index: 1, percent: 50 }], b: [] };
    // a's frame holds a 1280 x 720 picture inside black bars.
    const pictureSizes = { a: { width: 1280, height: 720 } };
    for (const members of groups) {
      const videos = members.map((member) => ({ ...makeVideo(member.id), ...member }));
      for (const [samples, sizes] of [[{}, {}], [unreadable, {}], [{}, pictureSizes]] as const) {
      const expected = backend.rankKeeperCandidates(videos, order, codecOrder, samples, sizes)!;
      const actual = __test__.rankKeeperCandidates(videos, order, codecOrder, samples, sizes);
      expect({ keeper: actual?.keeper.id, rule: actual?.rule, tieBreak: actual?.tieBreak, reasons: actual?.reasons })
        .toEqual({ keeper: expected.keeper.id, rule: expected.rule, tieBreak: expected.tieBreak, reasons: expected.reasons });
      }
    }
  });
});

describe('unified resolution filter, clearFilters, selection pruning, and group sort normalization', () => {
  beforeEach(() => {
    useStore.getState().clearFilters();
    useStore.setState({
      videos: [],
      filteredVideos: [],
      gridSelectionIds: new Set(),
      gridSelectionAnchorId: null,
      sortBy: 'name',
      sortOrder: 'asc',
      groupByFolder: false,
    });
  });

  test('maps video dimensions into resolution buckets and multi-select filters cleanly', () => {
    expect(getResolutionBucket(3840, 2160)).toBe('4k+');
    expect(getResolutionBucket(2560, 1440)).toBe('1440p');
    expect(getResolutionBucket(1920, 1080)).toBe('1080p');
    expect(getResolutionBucket(1280, 720)).toBe('720p');
    expect(getResolutionBucket(640, 480)).toBe('sd');
    expect(getResolutionBucket(null, null)).toBeNull();

    const uhd = makeVideo('uhd', { width: 3840, height: 2160 });
    const hd = makeVideo('hd', { width: 1920, height: 1080 });
    const sd = makeVideo('sd', { width: 640, height: 480 });
    useStore.getState().setVideos([uhd, hd, sd]);

    useStore.getState().toggleResolutionFilter('4k+');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['uhd']);

    useStore.getState().toggleResolutionFilter('sd');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['sd', 'uhd']);
  });

  test('hasActiveFilters includes searchQuery and resolutionFilter, clearFilters resets all filters, and hidden selection prunes', () => {
    const keepVid = makeVideo('keep-vid', { status: 'keep', width: 1920, height: 1080 });
    const delVid = makeVideo('del-vid', { status: 'delete', width: 3840, height: 2160 });
    useStore.getState().setVideos([keepVid, delVid]);
    useStore.setState({ gridSelectionIds: new Set(['keep-vid', 'del-vid']), gridSelectionAnchorId: 'del-vid' });

    useStore.getState().setSearchQuery('keep');
    expect(hasActiveFilters(useStore.getState())).toBe(true);
    expect([...useStore.getState().gridSelectionIds]).toEqual(['keep-vid']);
    expect(useStore.getState().gridSelectionAnchorId).toBeNull();

    useStore.getState().setSearchQuery('');
    useStore.getState().setStatusFilter('keep');
    useStore.getState().toggleResolutionFilter('4k+');
    useStore.getState().setFolderFilter({ path: 'D:\\Media', includeSubfolders: true });
    useStore.getState().setSearchQuery('foo');
    expect(hasActiveFilters(useStore.getState())).toBe(true);

    useStore.getState().clearFilters();
    const after = useStore.getState();
    expect(hasActiveFilters(after)).toBe(false);
    expect(after.searchQuery).toBe('');
    expect(after.resolutionFilter).toEqual([]);
    expect(after.statusFilter).toBe('all');
    expect(after.folderFilter).toBeNull();
  });

  test('enabling groupByFolder or loading grouped folder defaults normalizes sortBy from folder to name', () => {
    useStore.getState().setGroupByFolder(false);
    useStore.getState().setSortBy('folder', 'desc');
    expect(useStore.getState().sortBy).toBe('folder');

    useStore.getState().setGroupByFolder(true);
    expect(useStore.getState().sortBy).toBe('name');

    useStore.getState().updateSettings({ defaultGroupByFolder: true, defaultSortBy: 'folder' });
    expect(useStore.getState().groupByFolder).toBe(true);
    expect(useStore.getState().sortBy).toBe('name');
  });
});
