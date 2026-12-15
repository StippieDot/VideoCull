import { describe, expect, test } from 'vitest';
import {
  buildFolderTree,
  countTreeFolders,
  filterFolderTree,
  findAncestorKeys,
  flattenVisibleFolderRows,
  hasFolderHierarchy,
  hasSubfoldersOrMultipleRoots,
} from '../../src/folderTree';
import { makeVideo } from '../helpers/videoFactory';

describe('folderTree helper', () => {
  test('reports no hierarchy for a single flat directory and detects nested subfolders', () => {
    const flatTree = buildFolderTree(
      [makeVideo('v1', {}, 'D:\\Media')],
      ['D:\\Media'],
    );
    expect(hasFolderHierarchy(flatTree)).toBe(false);
    expect(countTreeFolders(flatTree)).toBe(0);

    const nestedTree = buildFolderTree(
      [
        makeVideo('v1', { status: 'pending', sizeBytes: 100 }, 'D:\\Media'),
        makeVideo('v2', { status: 'delete', sizeBytes: 250 }, 'D:\\Media\\Trip\\Day2'),
        makeVideo('v3', { status: 'keep', sizeBytes: 50 }, 'D:\\Media\\Trip'),
      ],
      ['D:\\Media'],
    );

    expect(hasFolderHierarchy(nestedTree)).toBe(true);
    expect(countTreeFolders(nestedTree)).toBe(2);

    const root = nestedTree[0]!;
    expect(root.directCount).toBe(1);
    expect(root.directPendingCount).toBe(1);
    expect(root.totalCount).toBe(3);
    expect(root.pendingCount).toBe(1);
    expect(root.deleteCount).toBe(1);
    expect(root.totalBytes).toBe(400);
    expect(root.deleteBytes).toBe(250);

    const trip = root.children[0]!;
    expect(trip.name).toBe('Trip');
    expect(trip.totalCount).toBe(2);
    expect(trip.children[0]?.name).toBe('Day2');
    expect(findAncestorKeys(nestedTree, 'D:\\Media\\Trip\\Day2')).toEqual([root.key, trip.key]);
  });

  test('detects multi-root sessions as hierarchical and sorts naturally', () => {
    const tree = buildFolderTree(
      [
        makeVideo('a', {}, 'E:\\Clip10'),
        makeVideo('b', {}, 'D:\\Clip2'),
      ],
      ['E:\\Clip10', 'D:\\Clip2'],
    );

    expect(hasFolderHierarchy(tree)).toBe(true);
    expect(countTreeFolders(tree)).toBe(2);
    expect(tree.map((node) => node.name)).toEqual(['Clip2', 'Clip10']);
  });

  test('dedupes overlapping roots, tolerates trailing slashes and POSIX paths, and skips out-of-scope videos', () => {
    const overlapping = buildFolderTree(
      [
        makeVideo('v1', {}, 'D:\\Media\\Trip'),
        makeVideo('out', {}, 'Z:\\Outside'),
      ],
      ['D:\\Media\\', 'D:\\Media\\Trip'],
    );

    expect(overlapping).toHaveLength(1);
    expect(overlapping[0]!.name).toBe('Media');
    expect(overlapping[0]!.totalCount).toBe(1);
    expect(overlapping[0]!.children.map((c) => c.name)).toEqual(['Trip']);

    const posixTree = buildFolderTree(
      [makeVideo('p1', { path: '/mnt/videos/sub/p1.mp4' })],
      ['/mnt/videos/'],
    );
    expect(hasFolderHierarchy(posixTree)).toBe(true);
    expect(posixTree[0]!.children[0]?.name).toBe('sub');

    const flatOverlappingVideos = [makeVideo('root1', {}, 'D:\\Media')];
    expect(hasSubfoldersOrMultipleRoots(flatOverlappingVideos, ['D:\\Media', 'D:\\Media\\Trip'])).toBe(false);
    expect(hasFolderHierarchy(buildFolderTree(flatOverlappingVideos, ['D:\\Media', 'D:\\Media\\Trip']))).toBe(false);
  });

  test('filters by folder name, relative path with / or \\, and pendingOnly status', () => {
    const tree = buildFolderTree(
      [
        makeVideo('r1', { status: 'keep' }, 'D:\\Media'),
        makeVideo('t1', { status: 'keep' }, 'D:\\Media\\Trip'),
        makeVideo('d1', { status: 'pending' }, 'D:\\Media\\Trip\\Day2'),
        makeVideo('w1', { status: 'keep' }, 'D:\\Media\\Work'),
      ],
      ['D:\\Media'],
    );

    const byName = filterFolderTree(tree[0]!.children, 'day2', false, tree[0]!.path);
    expect(byName.map((n) => n.name)).toEqual(['Trip']);
    expect(byName[0]!.children.map((n) => n.name)).toEqual(['Day2']);

    const byForwardPath = filterFolderTree(tree[0]!.children, 'trip/day2', false, tree[0]!.path);
    expect(byForwardPath[0]!.children.map((n) => n.name)).toEqual(['Day2']);

    const byBackslashPath = filterFolderTree(tree[0]!.children, 'Trip\\Day2', false, tree[0]!.path);
    expect(byBackslashPath[0]!.children.map((n) => n.name)).toEqual(['Day2']);

    const pendingOnly = filterFolderTree(tree[0]!.children, '', true, tree[0]!.path);
    expect(pendingOnly.map((n) => n.name)).toEqual(['Trip']);
    expect(pendingOnly[0]!.children.map((n) => n.name)).toEqual(['Day2']);
  });

  test('flattens visible rows, auto-expands search matches without mutating expandedKeys, and hides reviewed folders in pendingOnly', () => {
    const tree = buildFolderTree(
      [
        makeVideo('r1', { status: 'pending' }, 'D:\\Media'),
        makeVideo('t1', { status: 'keep' }, 'D:\\Media\\Trip'),
        makeVideo('d1', { status: 'pending' }, 'D:\\Media\\Trip\\Day2'),
        makeVideo('w1', { status: 'keep' }, 'D:\\Media\\Work'),
      ],
      ['D:\\Media'],
    );

    const expandedKeys = new Set<string>();
    const defaultView = flattenVisibleFolderRows(tree, expandedKeys);
    expect(defaultView.totalFolderCount).toBe(3);
    expect(defaultView.matchingFolderCount).toBe(3);
    expect(defaultView.rows.map((r) => r.kind === 'folder' ? `${r.visualDepth}:${r.node.name}` : r.kind)).toEqual([
      'all',
      'root-files',
      '0:Trip',
      '0:Work',
    ]);

    const searchView = flattenVisibleFolderRows(tree, expandedKeys, { query: 'day2' });
    expect(searchView.matchingFolderCount).toBe(2);
    expect(searchView.rows.map((r) => r.kind === 'folder' ? `${r.visualDepth}:${r.node.name}` : r.kind)).toEqual([
      '0:Trip',
      '1:Day2',
    ]);
    expect(expandedKeys.size).toBe(0);

    const pendingView = flattenVisibleFolderRows(tree, expandedKeys, { pendingOnly: true });
    expect(pendingView.matchingFolderCount).toBe(2);
    expect(pendingView.rows.map((r) => r.kind === 'folder' ? `${r.visualDepth}:${r.node.name}` : r.kind)).toEqual([
      'all',
      'root-files',
      '0:Trip',
    ]);

    const doneTree = buildFolderTree(
      [
        makeVideo('t1', { status: 'keep' }, 'D:\\Media\\Trip'),
        makeVideo('w1', { status: 'keep' }, 'D:\\Media\\Work'),
      ],
      ['D:\\Media'],
    );
    const donePendingView = flattenVisibleFolderRows(doneTree, expandedKeys, { pendingOnly: true });
    expect(donePendingView.rows).toEqual([]);
  });
});
