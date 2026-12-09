const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveValidDragPaths, resolveDragIcon, startFileDrag } = require('../../electron/file-drag');
const { createLibraryRegistry } = require('../../electron/library-registry');

const tempDirs = [];

function makeTempDir(prefix = 'vc-file-drag-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeNativeImageDouble({ emptyPath = false } = {}) {
  const resized = { kind: 'resized-thumb', isEmpty: () => false };
  const fromPathImg = {
    isEmpty: () => emptyPath,
    resize: vi.fn(() => resized),
  };
  return {
    resized,
    fromPathImg,
    nativeImage: {
      createFromPath: vi.fn(() => fromPathImg),
      createFromBitmap: vi.fn((buffer, opts) => ({
        kind: 'fallback-bitmap',
        buffer,
        opts,
        isEmpty: () => false,
      })),
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('resolveValidDragPaths', () => {
  test('returns validated existing files inside loaded roots and deduplicates duplicates', () => {
    const root = makeTempDir();
    const a = path.join(root, 'alpha.mp4');
    const b = path.join(root, 'beta.mp4');
    fs.writeFileSync(a, 'a');
    fs.writeFileSync(b, 'b');

    const registry = createLibraryRegistry();
    registry.addRoot(root);
    registry.recordScanned(
      [
        { path: a, id: 'id-a' },
        { path: b, id: 'id-b' },
      ],
      new Map(),
    );

    expect(resolveValidDragPaths([a, a, b], { libraryRegistry: registry })).toEqual([a, b]);
  });

  test('rejects unknown, missing/offline, non-array, directory, and out-of-root paths', () => {
    const root = makeTempDir();
    const outside = makeTempDir('vc-outside-');
    const knownFile = path.join(root, 'known.mp4');
    const missingFile = path.join(root, 'missing.mp4');
    const subDir = path.join(root, 'subdir');
    const unknownFile = path.join(root, 'unknown.mp4');
    const outsideFile = path.join(outside, 'escape.mp4');

    fs.writeFileSync(knownFile, 'ok');
    fs.mkdirSync(subDir);
    fs.writeFileSync(unknownFile, 'unscanned');
    fs.writeFileSync(outsideFile, 'outside');

    const registry = createLibraryRegistry();
    expect(resolveValidDragPaths([knownFile], { libraryRegistry: registry })).toEqual([]);

    registry.addRoot(root);
    registry.recordScanned(
      [
        { path: knownFile, id: 'id-known' },
        { path: missingFile, id: 'id-missing' },
        { path: subDir, id: 'id-dir' },
        { path: outsideFile, id: 'id-outside' },
      ],
      new Map(),
    );

    expect(resolveValidDragPaths(null, { libraryRegistry: registry })).toEqual([]);
    expect(
      resolveValidDragPaths(
        ['', unknownFile, missingFile, subDir, outsideFile, knownFile],
        { libraryRegistry: registry },
      ),
    ).toEqual([knownFile]);
  });

  test('accepts scanned files under folders or filenames starting with ".." while rejecting parent traversal', () => {
    const parent = makeTempDir('vc-dotdot-');
    const root = path.join(parent, 'library');
    const dotDotDir = path.join(root, '..archive');
    const nestedFile = path.join(dotDotDir, 'clip.mp4');
    const dotDotFile = path.join(root, '..clip.mp4');
    const siblingDir = path.join(parent, 'sibling');
    const siblingFile = path.join(siblingDir, 'outside.mp4');

    fs.mkdirSync(dotDotDir, { recursive: true });
    fs.mkdirSync(siblingDir, { recursive: true });
    fs.writeFileSync(nestedFile, 'nested');
    fs.writeFileSync(dotDotFile, 'dotdot');
    fs.writeFileSync(siblingFile, 'outside');

    const registry = createLibraryRegistry();
    registry.addRoot(root);
    registry.recordScanned(
      [
        { path: nestedFile, id: 'id-nested' },
        { path: dotDotFile, id: 'id-dotdot' },
        { path: siblingFile, id: 'id-outside' },
      ],
      new Map(),
    );

    expect(
      resolveValidDragPaths(
        [nestedFile, dotDotFile, siblingFile, path.join(root, '..', 'sibling', 'outside.mp4')],
        { libraryRegistry: registry },
      ),
    ).toEqual([nestedFile, dotDotFile]);
  });

  test('accepts a valid followed link and rejects a post-scan symlink target swap', () => {
    const root = makeTempDir();
    const targetDir = makeTempDir('vc-link-target-');
    const otherDir = makeTempDir('vc-other-target-');
    const linkPath = path.join(root, 'linked');
    const shownFile = path.join(linkPath, 'clip.mp4');
    const realFile = path.join(targetDir, 'clip.mp4');
    const swappedFile = path.join(otherDir, 'evil.mp4');

    fs.writeFileSync(realFile, 'real');
    fs.writeFileSync(swappedFile, 'swapped');

    const registry = createLibraryRegistry();
    registry.addRoot(root);
    registry.recordFollowedLinks([{ link: linkPath, target: targetDir }]);
    registry.recordScanned(
      [{ path: shownFile, id: 'id-link' }],
      new Map([[shownFile, realFile]]),
    );

    let currentReal = realFile;
    const fakeFs = {
      realpathSync: (candidate) => {
        if (candidate === root) return root;
        if (candidate === shownFile) return currentReal;
        throw new Error('ENOENT');
      },
      statSync: () => ({ isFile: () => true }),
    };

    expect(resolveValidDragPaths([shownFile], { libraryRegistry: registry, fs: fakeFs })).toEqual([shownFile]);

    currentReal = swappedFile;
    expect(resolveValidDragPaths([shownFile], { libraryRegistry: registry, fs: fakeFs })).toEqual([]);
  });
});

describe('resolveDragIcon', () => {
  test('loads and resizes a validated cached jpg thumbnail', () => {
    const cacheRoot = makeTempDir('vc-cache-');
    const thumbPath = path.join(cacheRoot, 'thumbs', 'thumb_01.jpg');
    fs.mkdirSync(path.dirname(thumbPath), { recursive: true });
    fs.writeFileSync(thumbPath, 'jpg');

    const { nativeImage, resized, fromPathImg } = makeNativeImageDouble();
    const icon = resolveDragIcon(thumbPath, {
      activeCacheRoots: new Set([cacheRoot]),
      nativeImage,
    });

    expect(nativeImage.createFromPath).toHaveBeenCalledWith(fs.realpathSync(thumbPath));
    expect(fromPathImg.resize).toHaveBeenCalledWith({ width: 96 });
    expect(icon).toBe(resized);
  });

  test('falls back to a non-empty 32x32 opaque monochrome bitmap when thumbnail is missing, outside cache, non-jpg, or empty', () => {
    const cacheRoot = makeTempDir('vc-cache-');
    const outsideDir = makeTempDir('vc-outside-cache-');
    const outsideThumb = path.join(outsideDir, 'thumb_01.jpg');
    const nonJpg = path.join(cacheRoot, 'thumb_01.png');
    const emptyJpg = path.join(cacheRoot, 'empty.jpg');
    fs.writeFileSync(outsideThumb, 'jpg');
    fs.writeFileSync(nonJpg, 'png');
    fs.writeFileSync(emptyJpg, 'jpg');

    for (const candidate of [null, outsideThumb, nonJpg, path.join(cacheRoot, 'missing.jpg')]) {
      const { nativeImage } = makeNativeImageDouble();
      const icon = resolveDragIcon(candidate, {
        activeCacheRoots: new Set([cacheRoot]),
        nativeImage,
      });
      expect(nativeImage.createFromPath).not.toHaveBeenCalled();
      expect(nativeImage.createFromBitmap).toHaveBeenCalledTimes(1);
      expect(icon.opts).toEqual({ width: 32, height: 32 });
      expect(icon.buffer.length).toBe(32 * 32 * 4);
      // Verify opaque monochrome pixels so RGBA and BGRA byte layouts match.
      for (let i = 0; i < icon.buffer.length; i += 4) {
        expect(icon.buffer[i]).toBe(icon.buffer[i + 1]);
        expect(icon.buffer[i + 1]).toBe(icon.buffer[i + 2]);
        expect(icon.buffer[i + 3]).toBe(255);
      }
    }

    const { nativeImage } = makeNativeImageDouble({ emptyPath: true });
    const fallback = resolveDragIcon(emptyJpg, {
      activeCacheRoots: new Set([cacheRoot]),
      nativeImage,
    });
    expect(nativeImage.createFromPath).toHaveBeenCalledTimes(1);
    expect(nativeImage.createFromBitmap).toHaveBeenCalledTimes(1);
    expect(fallback.kind).toBe('fallback-bitmap');
  });
});

describe('startFileDrag', () => {
  test('calls sender.startDrag with validated paths and resolved icon', () => {
    const root = makeTempDir();
    const cacheRoot = makeTempDir('vc-cache-');
    const videoA = path.join(root, 'a.mp4');
    const videoB = path.join(root, 'b.mp4');
    const thumb = path.join(cacheRoot, 'thumb_01.jpg');
    fs.writeFileSync(videoA, 'a');
    fs.writeFileSync(videoB, 'b');
    fs.writeFileSync(thumb, 'jpg');

    const registry = createLibraryRegistry();
    registry.addRoot(root);
    registry.recordScanned(
      [
        { path: videoA, id: 'a' },
        { path: videoB, id: 'b' },
      ],
      new Map(),
    );

    const { nativeImage, resized } = makeNativeImageDouble();
    const sender = {
      isDestroyed: () => false,
      startDrag: vi.fn(),
    };

    const ok = startFileDrag(
      sender,
      { filePaths: [videoA, videoB], thumbnailPath: thumb },
      { libraryRegistry: registry, activeCacheRoots: new Set([cacheRoot]), nativeImage },
    );

    expect(ok).toBe(true);
    expect(sender.startDrag).toHaveBeenCalledWith({
      file: videoA,
      files: [videoA, videoB],
      icon: resized,
    });
  });

  test('skips destroyed senders or empty valid path lists and handles startDrag errors safely', () => {
    const root = makeTempDir();
    const videoA = path.join(root, 'a.mp4');
    fs.writeFileSync(videoA, 'a');

    const registry = createLibraryRegistry();
    registry.addRoot(root);
    registry.recordScanned([{ path: videoA, id: 'a' }], new Map());

    const { nativeImage } = makeNativeImageDouble();
    const destroyedSender = { isDestroyed: () => true, startDrag: vi.fn() };
    expect(
      startFileDrag(destroyedSender, { filePaths: [videoA] }, { libraryRegistry: registry, activeCacheRoots: new Set(), nativeImage }),
    ).toBe(false);
    expect(destroyedSender.startDrag).not.toHaveBeenCalled();

    const activeSender = {
      isDestroyed: () => false,
      startDrag: vi.fn(() => {
        throw new Error('drag failed');
      }),
    };
    const warn = vi.fn();
    expect(
      startFileDrag(
        activeSender,
        { filePaths: [path.join(root, 'unknown.mp4')] },
        { libraryRegistry: registry, activeCacheRoots: new Set(), nativeImage, log: { warn } },
      ),
    ).toBe(false);
    expect(activeSender.startDrag).not.toHaveBeenCalled();

    expect(
      startFileDrag(
        activeSender,
        { filePaths: [videoA] },
        { libraryRegistry: registry, activeCacheRoots: new Set(), nativeImage, log: { warn } },
      ),
    ).toBe(false);
    expect(activeSender.startDrag).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
