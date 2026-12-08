import { mergeVerifiedScan } from '../../src/verifiedScan';
import { makeVideo } from '../helpers/videoFactory';

describe('mergeVerifiedScan', () => {
  test('keeps unchanged videos as the store has them, drops removed ones and adds new ones', () => {
    const kept = makeVideo('kept', { status: 'keep' });
    const gone = makeVideo('gone');
    const result = mergeVerifiedScan(
      [kept, gone],
      [makeVideo('kept', { status: 'pending' }), makeVideo('new')],
      ['D:\\Media'],
    );
    expect(result.videos.map((video) => video.id)).toEqual(['kept', 'new']);
    expect(result.videos[0]).toBe(kept);
    expect(result.fresh.map((video) => video.id)).toEqual(['new']);
    expect(result.removedCount).toBe(1);
  });

  test('takes the walk row for a video whose modified time changed, and processes it again', () => {
    const changed = makeVideo('changed', { date: 2, status: 'pending' });
    const result = mergeVerifiedScan([makeVideo('changed', { date: 1, status: 'keep' })], [changed], ['D:\\Media']);
    expect(result.videos).toEqual([changed]);
    expect(result.fresh).toEqual([changed]);
  });

  test('keeps a video the walk could not read in a folder it listed, without counting it as removed', () => {
    const unread = makeVideo('unread', { status: 'keep' }, 'D:\\Media\\Cloud');
    const nested = makeVideo('nested', {}, 'D:\\Media\\Cloud\\Sub');
    const result = mergeVerifiedScan([unread, nested], [], ['D:\\Media'], [], ['D:\\Media\\Cloud']);
    // Only the folder itself was incomplete; its walked subfolder decides for its own videos.
    expect(result.videos).toEqual([unread]);
    expect(result.removedCount).toBe(1);
  });

  test('keeps the videos of a folder the walk could not reach, marked offline, and clears the mark once reachable', () => {
    const offline = makeVideo('away', { status: 'keep' }, 'D:\\Media\\Share');
    const first = mergeVerifiedScan([offline, makeVideo('gone')], [], ['D:\\Media'], ['D:\\Media\\Share']);
    expect(first.videos).toEqual([{ ...offline, offline: true }]);
    expect(first.offlineCount).toBe(1);
    expect(first.removedCount).toBe(1);
    const back = mergeVerifiedScan(first.videos, [makeVideo('away', {}, 'D:\\Media\\Share')], ['D:\\Media']);
    expect(back.videos[0].offline).toBeUndefined();
    expect(back.videos[0].status).toBe('keep');
  });

  test('leaves videos of other loaded folders alone, also at a drive root', () => {
    const other = makeVideo('other', {}, 'E:\\Clips');
    const result = mergeVerifiedScan([other, makeVideo('gone', {}, 'D:')], [], ['D:\\']);
    expect(result.videos).toEqual([other]);
    expect(result.removedCount).toBe(1);
  });
});
