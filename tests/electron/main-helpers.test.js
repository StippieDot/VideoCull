const assert = require('node:assert/strict');

// These cases use Windows drive paths, which only parse as such on Windows.
const windowsPaths = { skip: process.platform !== 'win32' };

const {
  buildComparableVideosRejectionError,
  canRevealInExplorerPath,
  canServeThumbPath,
  canServeVideoPath,
  filterLoadedDeletionPaths,
  filterValidCacheSaveVideos,
  isKnownLoadedFilePath,
  isPathWithinDir,
  selectComparableVideos,
  cacheRelevantSettingsChanged,
  detectCompatibility,
  escapeHtml,
  foldersLeavingWithRoot,
  formatBytes,
  formatDuration,
  getDriveKeyForPath,
  getFilePathFromProtocolRequest,
  getRangeDetails,
  isFolderInsideSync,
  isAllowedExternalUrl,
  isSameFolderSync,
  isServableVideoPath,
  isSqliteCorruptionError,
  listExistingMigrationTargets,
  listMissingDescendantCacheFolders,
  matchesFileIdentityAtPath,
  mergeScannedVideoWithCache,
  normalizeReportRoots,
  normalizeReviewStateChanges,
  removeEmptyDeletedVideoFolders,
  resolveRealPath,
  resolveRealPathViaLinks,
  selectFollowedLinksForFolder,
  shouldRememberMediaProbeFailure,
  summarizeMediaProbeError,
  thumbAbsolute,
  thumbRelative,
  updateFollowedLinksForScan,
  videoForDb,
} = require('../../electron/main-helpers');

test('only the folders that leave with a removed root are returned', () => {
  const path = require('node:path');
  const at = (...parts) => path.resolve('/media', ...parts);
  const known = [at('a'), at('a', 'sub'), at('a', 'shared', 'deep'), at('ab'), at('b'), at('b', 'sub'), at('never-open')];
  assert.deepEqual(foldersLeavingWithRoot(at('a'), known, new Set([at('b'), at('ab')])), [at('a'), at('a', 'sub'), at('a', 'shared', 'deep')]);
  // A folder that is also loaded on its own stays, with everything in it.
  assert.deepEqual(foldersLeavingWithRoot(at('a'), known, new Set([at('a', 'shared')])), [at('a'), at('a', 'sub')]);
  // Removing a folder inside another loaded one takes nothing away.
  assert.deepEqual(foldersLeavingWithRoot(at('a', 'sub'), known, new Set([at('a')])), []);
  assert.deepEqual(foldersLeavingWithRoot(at('new'), known, new Set([at('b')])), [at('new')]);
});

test('changed file identity does not inherit cached review or media state', () => {
  const video = {
    id: '0123456789abcdef',
    filename: 'clip.mp4',
    path: 'D:\\Media\\clip.mp4',
    sizeBytes: 100,
    date: 200,
    durationSecs: null,
    duplicateHash: 'fresh-hash',
  };
  const cached = {
    ...video,
    date: 100,
    status: 'delete',
    durationSecs: 60,
    thumbnails: ['old-thumb.jpg'],
    duplicateHash: 'old-hash',
    metadataDate: 99,
    bookmarks: [12],
    rating: 5,
    favorite: true,
    videoCodec: 'h264',
    audioCodec: 'aac',
    videoBitrate: 1_000,
    audioBitrate: 128,
    totalBitrate: 1_128,
    metadataCheckedAt: 99,
    metadataVersion: 1,
    metadataFailedAt: null,
    metadataFailureReason: null,
    containerFormat: 'mp4',
    width: 1920,
    height: 1080,
    fps: 30,
  };

  const merged = mergeScannedVideoWithCache(video, cached);

  assert.equal(merged.status, 'pending');
  assert.deepEqual(merged.thumbnails, []);
  assert.deepEqual(merged.bookmarks, []);
  assert.equal(merged.rating, 0);
  assert.equal(merged.favorite, false);
  assert.equal(merged.durationSecs, null);
  assert.equal(merged.duplicateHash, 'fresh-hash');
  assert.equal(merged.videoCodec, null);
  assert.equal(merged.width, null);
});

test('scan merge keeps review state for cache rows without a recorded size or date', () => {
  const video = {
    id: 'abcdef0123456789',
    path: 'C:\\Videos\\clip.mp4',
    sizeBytes: 200,
    date: 20,
    duplicateHash: 'fresh-hash',
  };
  // Legacy JSON imports and pre-column databases store neither size nor date.
  const cached = {
    id: video.id,
    sizeBytes: 0,
    date: null,
    status: 'delete',
    bookmarks: [12],
    thumbnails: [],
  };

  const merged = mergeScannedVideoWithCache(video, cached);

  assert.equal(merged.status, 'delete');
  assert.deepEqual(merged.bookmarks, [12]);
});

test('deletion identity check rejects changed and missing files', async () => {
  const expectedIdentity = {
    sizeBytes: 100,
    mtimeMs: 200,
    birthtimeMs: 50,
    dev: 1,
    ino: 9,
  };

  assert.equal(await matchesFileIdentityAtPath({
    filePath: 'D:\\Media\\clip.mp4',
    expectedIdentity,
    statPath: async () => ({ size: 100, mtimeMs: 200, birthtimeMs: 50, dev: 1, ino: 9 }),
  }), true);

  assert.equal(await matchesFileIdentityAtPath({
    filePath: 'D:\\Media\\clip.mp4',
    expectedIdentity,
    statPath: async () => ({ size: 100, mtimeMs: 201, birthtimeMs: 50, dev: 1, ino: 9 }),
  }), false);

  assert.equal(await matchesFileIdentityAtPath({
    filePath: 'D:\\Media\\clip.mp4',
    expectedIdentity,
    statPath: async () => ({ size: 100, mtimeMs: 200, birthtimeMs: 50, dev: 1, ino: 10 }),
  }), false);

  assert.equal(await matchesFileIdentityAtPath({
    filePath: 'D:\\Media\\clip.mp4',
    expectedIdentity,
    statPath: async () => {
      const error = new Error('missing');
      error.code = 'ENOENT';
      throw error;
    },
  }), false);
});

test('review state validation accepts only bounded allowlisted fields', () => {
  assert.deepEqual(normalizeReviewStateChanges({ status: 'keep', rating: 5, favorite: true, bookmarks: [1.2] }), {
    status: 'keep',
    rating: 5,
    favorite: true,
    bookmarks: [1.2],
  });
  assert.equal(normalizeReviewStateChanges({ status: 'invalid' }), null);
  assert.equal(normalizeReviewStateChanges({ status: 'keep', path: 'C:\\other.mp4' }), null);
  assert.equal(normalizeReviewStateChanges({ bookmarks: [-1] }), null);
});

test('review state validation accepts well-formed tag definitions only', () => {
  const red = { id: 'tag-1', name: ' Red ', color: '#ff0000' };
  assert.deepEqual(normalizeReviewStateChanges({ tags: [red, red] }), { tags: [{ id: 'tag-1', name: 'Red', color: '#ff0000' }] });
  assert.deepEqual(normalizeReviewStateChanges({ tags: [] }), { tags: [] });
  assert.equal(normalizeReviewStateChanges({ tags: 'Red' }), null);
  assert.equal(normalizeReviewStateChanges({ tags: [{ ...red, id: 'bad id' }] }), null);
  assert.equal(normalizeReviewStateChanges({ tags: [{ ...red, id: undefined }] }), null);
  assert.equal(normalizeReviewStateChanges({ tags: [{ ...red, color: ['#ff0000'] }] }), null);
  assert.equal(normalizeReviewStateChanges({ tags: [{ ...red, name: '   ' }] }), null);
  assert.equal(normalizeReviewStateChanges({ tags: [{ ...red, color: 'red' }] }), null);
  assert.equal(normalizeReviewStateChanges({ tags: Array.from({ length: 201 }, (_, i) => ({ ...red, id: `t${i}` })) }), null);
});

describe('external URL allowlist', () => {
  const exactUrls = new Set(['https://github.com/StippieDot/VideoCull']);
  const allowedHttpsHosts = new Set(['docs.videocull.app']);

  test('allows exact product URLs and documentation pages', () => {
    assert.equal(isAllowedExternalUrl('https://github.com/StippieDot/VideoCull', exactUrls, allowedHttpsHosts), true);
    assert.equal(isAllowedExternalUrl('https://docs.videocull.app/guides/duplicates', exactUrls, allowedHttpsHosts), true);
  });

  test('rejects non-HTTPS and lookalike documentation URLs', () => {
    assert.equal(isAllowedExternalUrl('http://docs.videocull.app/guides/duplicates', exactUrls, allowedHttpsHosts), false);
    assert.equal(isAllowedExternalUrl('https://docs.videocull.app.evil.test/guides/duplicates', exactUrls, allowedHttpsHosts), false);
    assert.equal(isAllowedExternalUrl('https://user@docs.videocull.app/guides/duplicates', exactUrls, allowedHttpsHosts), false);
  });
});

describe('compatibility detection', () => {
  test('allows formats the renderer can play directly', () => {
    assert.equal(detectCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'D:\\clip.mp4'), true);
    assert.equal(detectCompatibility('', '', 'D:\\clip.webm'), true);
    assert.equal(detectCompatibility('ogg', 'vp9', 'D:\\clip.ogg'), true);
    assert.equal(detectCompatibility('ogg', 'vp9', 'D:\\clip.ogv'), true);
  });

  test('rejects unsupported containers and codecs before the app tries to play them', () => {
    assert.equal(detectCompatibility('asf', 'h264', 'D:\\clip.wmv'), false);
    assert.equal(detectCompatibility('matroska,webm', 'prores', 'D:\\clip.mkv'), false);
    assert.equal(detectCompatibility('avi', 'vp9', 'D:\\clip.avi'), false);
    assert.equal(detectCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'D:\\clip.3gp'), false);
    assert.equal(detectCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'D:\\clip.3g2'), false);
    assert.equal(detectCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'mpeg4', 'D:\\clip.mp4'), false);
    assert.equal(detectCompatibility('mov,mp4,m4a,3gp,3g2,mj2', 'mp4v', 'D:\\clip.mp4'), false);
    assert.equal(detectCompatibility('mxf', 'mpeg4', 'D:\\clip.mxf'), false);
    assert.equal(detectCompatibility('dv', 'dvvideo', 'D:\\clip.dv'), false);
  });
});

describe('HTTP range parsing', () => {
  test('serves the full file when no range header is present', () => {
    assert.deepEqual(getRangeDetails(null, 100), {
      hasRange: false,
      start: 0,
      end: 99,
      chunkSize: 100,
      valid: true,
    });
  });

  test('supports suffix byte ranges used by media players', () => {
    assert.deepEqual(getRangeDetails('bytes=-25', 100), {
      hasRange: true,
      start: 75,
      end: 99,
      chunkSize: 25,
      valid: true,
    });
  });

  test('clamps oversized explicit ranges to the end of the file', () => {
    assert.deepEqual(getRangeDetails('bytes=10-500', 100), {
      hasRange: true,
      start: 10,
      end: 99,
      chunkSize: 90,
      valid: true,
    });
  });

  test('rejects malformed or impossible ranges', () => {
    assert.equal(getRangeDetails('bytes=-0', 100).valid, false);
    assert.equal(getRangeDetails('bytes=100-101', 100).valid, false);
    assert.equal(getRangeDetails('nope', 100).error, 'Malformed Range header.');
  });
});

describe('custom protocol paths', () => {
  test('decodes the local-host protocol form into a filesystem path', () => {
    assert.equal(
      getFilePathFromProtocolRequest({ url: 'videocull://local/D:/Media/clip%201.mp4' }, 'videocull'),
      'D:/Media/clip 1.mp4'
    );
  });

  test('decodes the legacy triple-slash protocol form into a filesystem path', () => {
    assert.equal(
      getFilePathFromProtocolRequest({ url: 'videocull:///D:/Media/clip%201.mp4' }, 'videocull'),
      'D:/Media/clip 1.mp4'
    );
  });

  test('only serves thumbnails from active cache roots with jpg extensions', async () => {
    assert.equal(await canServeThumbPath({
      filePath: 'D:\\cache\\thumbs\\clip.jpg',
      activeCacheRoots: new Set(['D:\\cache']),
      isPathWithinAnyDir: async (target, dirs) => {
        for (const dir of dirs) {
          if (target.startsWith(`${dir}\\`)) return true;
        }
        return false;
      },
    }), true);

    assert.equal(await canServeThumbPath({
      filePath: 'D:\\cache\\thumbs\\clip.png',
      activeCacheRoots: new Set(['D:\\cache']),
      isPathWithinAnyDir: async () => true,
    }), false);

    assert.equal(await canServeThumbPath({
      filePath: 'D:\\other\\thumbs\\clip.jpg',
      activeCacheRoots: new Set(['D:\\cache']),
      isPathWithinAnyDir: async () => false,
    }), false);
  });

  test('only serves video protocol requests for known servable files', () => {
    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\clip.mp4',
      knownVideoPaths: new Set(['D:\\media\\clip.mp4']),
      isServableVideoPath,
    }), true);

    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\clip.ogg',
      knownVideoPaths: new Set(['D:\\media\\clip.ogg']),
      isServableVideoPath,
    }), true);

    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\clip.ogv',
      knownVideoPaths: new Set(['D:\\media\\clip.ogv']),
      isServableVideoPath,
    }), true);

    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\clip.txt',
      knownVideoPaths: new Set(['D:\\media\\clip.txt']),
      isServableVideoPath,
    }), false);

    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\unknown.mp4',
      knownVideoPaths: new Set(['D:\\media\\clip.mp4']),
      isServableVideoPath,
    }), false);

    assert.equal(canServeVideoPath({
      filePath: 'D:\\media\\legacy.avi',
      knownVideoPaths: new Set(['D:\\media\\legacy.avi']),
      isServableVideoPath,
    }), false);
  });
});

describe('cache path helpers', () => {
  test('normalizes drive and folder identity comparisons', windowsPaths, () => {
    assert.equal(getDriveKeyForPath('d:\\media\\clip.mp4'), 'D:');
    assert.equal(isFolderInsideSync('D:\\media\\clips', 'D:\\media'), true);
    assert.equal(isFolderInsideSync('D:\\media', 'D:\\media'), false);
    assert.equal(isFolderInsideSync('D:\\media\\clips', 'D:\\'), true);
    assert.equal(isFolderInsideSync('D:\\', 'D:\\'), false);
    assert.equal(isFolderInsideSync('E:\\media', 'D:\\'), false);
    assert.equal(isSameFolderSync('D:\\media\\', 'd:/media'), true);
  });

  test('stores thumbnails relative to the cache root whenever possible', windowsPaths, () => {
    const cacheRoot = 'D:\\cache';
    const absoluteThumb = thumbAbsolute('thumbs\\a\\thumb_01.jpg', cacheRoot);
    assert.equal(absoluteThumb, 'D:\\cache\\thumbs\\a\\thumb_01.jpg');
    assert.equal(thumbRelative(absoluteThumb, cacheRoot), 'thumbs\\a\\thumb_01.jpg');
    assert.equal(thumbRelative('D:\\other\\thumb.jpg', cacheRoot), 'D:\\other\\thumb.jpg');

    const dbVideo = videoForDb({
      id: 'a',
      thumbnails: [absoluteThumb, 'thumbs\\a\\thumb_02.jpg'],
    }, cacheRoot);
    assert.deepEqual(dbVideo.thumbnails, ['thumbs\\a\\thumb_01.jpg', 'thumbs\\a\\thumb_02.jpg']);
  });
});

describe('cache safety checks', () => {
  test('detects when cache settings changed in a way that requires different storage paths', () => {
    assert.equal(
      cacheRelevantSettingsChanged(
        { cacheLocation: 'centralised', centralCachePath: null, perDriveCachePaths: {} },
        { cacheLocation: 'centralised', centralCachePath: null, perDriveCachePaths: {} }
      ),
      false
    );
    assert.equal(
      cacheRelevantSettingsChanged(
        { cacheLocation: 'centralised', centralCachePath: null, perDriveCachePaths: {} },
        { cacheLocation: 'per-drive', centralCachePath: null, perDriveCachePaths: {} }
      ),
      true
    );
  });

  test('recognizes SQLite corruption errors that should trigger recovery logic', () => {
    assert.equal(isSqliteCorruptionError({ code: 'SQLITE_CORRUPT' }), true);
    assert.equal(isSqliteCorruptionError(new Error('file is not a database')), true);
    assert.equal(isSqliteCorruptionError(new Error('network timeout')), false);
  });

  test('detects cache migration targets that would be overwritten', async () => {
    const conflicts = await listExistingMigrationTargets({
      moves: [
        { source: 'D:\\old\\cache.db', target: 'E:\\new\\cache.db', kind: 'db' },
        { source: 'D:\\old\\cache.db-wal', target: 'E:\\new\\cache.db-wal', kind: 'wal' },
        { source: 'D:\\old\\missing-shm', target: 'E:\\new\\cache.db-shm', kind: 'shm' },
      ],
      pathExists: async (target) => (
        target === 'D:\\old\\cache.db' ||
        target === 'D:\\old\\cache.db-wal' ||
        target === 'E:\\new\\cache.db'
      ),
    });

    assert.deepEqual(conflicts, [
      { source: 'D:\\old\\cache.db', target: 'E:\\new\\cache.db', kind: 'db' },
    ]);
  });

  test('finds only descendant cache folders that no longer exist on disk', windowsPaths, async () => {
    const missing = await listMissingDescendantCacheFolders({
      rootFolder: 'D:\\Media',
      knownCacheFolders: [
        'D:\\Media',
        'D:\\Media\\Keep',
        'D:\\Media\\Missing',
        'D:\\Media\\Deep\\MissingToo',
        'D:\\Other',
      ],
      statPath: async (target) => {
        if (target === 'D:\\Media\\Keep') {
          return { isDirectory: () => true };
        }
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
    });

    assert.deepEqual(missing, ['D:\\Media\\Missing', 'D:\\Media\\Deep\\MissingToo']);
  });

  test('does not treat inaccessible descendant cache folders as missing', windowsPaths, async () => {
    const missing = await listMissingDescendantCacheFolders({
      rootFolder: 'D:\\Media',
      knownCacheFolders: ['D:\\Media\\Missing', 'D:\\Media\\Inaccessible'],
      statPath: async (target) => {
        if (target === 'D:\\Media\\Missing') {
          throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        }
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    });

    assert.deepEqual(missing, ['D:\\Media\\Missing']);
  });

  test('skips offline folders and their descendants when pruning missing caches', windowsPaths, async () => {
    const missing = await listMissingDescendantCacheFolders({
      rootFolder: 'D:\\Media',
      knownCacheFolders: [
        'D:\\Media\\Offline',
        'D:\\Media\\Offline\\Sub',
        'D:\\Media\\Deleted',
      ],
      offlineFolders: ['D:\\Media\\Offline'],
      statPath: async () => {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      },
    });

    assert.deepEqual(missing, ['D:\\Media\\Deleted']);
  });

  test('skips cleanup candidates that still resolve to directories', windowsPaths, async () => {
    const missing = await listMissingDescendantCacheFolders({
      rootFolder: 'D:\\Media',
      knownCacheFolders: ['D:\\Media\\Keep', 'D:\\Media\\FileLike'],
      statPath: async (target) => ({
        isDirectory: () => target === 'D:\\Media\\Keep',
      }),
    });

    assert.deepEqual(missing, ['D:\\Media\\FileLike']);
  });

  test('allows file operations only for known videos that still belong to a loaded root', async () => {
    const loadedDirectories = new Set(['D:\\loaded']);
    const knownVideoPaths = new Set(['D:\\loaded\\clip.mp4', 'D:\\stale\\clip.mp4']);

    assert.equal(await isKnownLoadedFilePath({
      filePath: 'D:\\loaded\\clip.mp4',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async (target, dirs) => {
        for (const dir of dirs) {
          if (target.startsWith(`${dir}\\`)) return true;
        }
        return false;
      },
    }), true);

    assert.equal(await isKnownLoadedFilePath({
      filePath: 'D:\\loaded\\unknown.mp4',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async () => true,
    }), false);

    assert.equal(await isKnownLoadedFilePath({
      filePath: 'D:\\stale\\clip.mp4',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async () => false,
    }), false);
  });

  test('keeps only loaded-session paths for batch deletion and reports rejected paths', async () => {
    const rejections = [];
    const result = await filterLoadedDeletionPaths({
      filePaths: ['D:\\loaded\\keep.mp4', 'D:\\outside\\nope.mp4'],
      isValidLoadedPath: async (filePath) => filePath === 'D:\\loaded\\keep.mp4',
      onReject: (filePath) => rejections.push(filePath),
    });

    assert.deepEqual(result, ['D:\\loaded\\keep.mp4']);
    assert.deepEqual(rejections, ['D:\\outside\\nope.mp4']);
  });

  test('allows reveal-in-explorer only for paths in the loaded session scope', async () => {
    const loadedDirectories = new Set(['D:\\loaded']);
    const knownVideoPaths = new Set(['D:\\loaded\\clip.mp4']);

    assert.equal(await canRevealInExplorerPath({
      filePath: 'D:\\loaded\\clip.mp4',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async () => true,
      statPath: async () => ({ isFile: () => false, isDirectory: () => false }),
    }), true);

    assert.equal(await canRevealInExplorerPath({
      filePath: 'D:\\loaded\\folder',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async (target, dirs) => {
        for (const dir of dirs) {
          if (target.startsWith(`${dir}\\`)) return true;
        }
        return false;
      },
      statPath: async () => ({ isFile: () => false, isDirectory: () => false }),
    }), true);

    assert.equal(await canRevealInExplorerPath({
      filePath: 'D:\\recent\\folder',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async () => false,
      statPath: async () => ({ isFile: () => false, isDirectory: () => true }),
    }), false);

    assert.equal(await canRevealInExplorerPath({
      filePath: 'D:\\missing\\folder',
      knownVideoPaths,
      loadedDirectories,
      isPathWithinAnyDir: async () => false,
      statPath: async () => {
        throw new Error('missing');
      },
    }), false);

    assert.equal(await canRevealInExplorerPath({
      filePath: 'D:\\stale\\clip.mp4',
      knownVideoPaths: new Set(['D:\\stale\\clip.mp4']),
      loadedDirectories,
      isPathWithinAnyDir: async () => false,
      statPath: async () => ({ isFile: () => true, isDirectory: () => false }),
    }), false);
  });
});

describe('empty folder cleanup safety', () => {
  test('removes only immediate parent folders with an atomic empty-folder remove', windowsPaths, async () => {
    const removed = await removeEmptyDeletedVideoFolders({
      deletedFilePaths: [
        'D:\\Media\\Trip\\Day1\\clip.mp4',
        'D:\\Media\\Busy\\clip.mp4',
        'D:\\Other\\outside.mp4',
      ],
      loadedDirectories: new Set(['D:\\Media']),
      isPathWithinAnyDir: async (target, dirs) => {
        for (const dir of dirs) {
          if (target === dir || target.startsWith(`${dir}\\`)) return true;
        }
        return false;
      },
      removeDir: async (target) => {
        if (target === 'D:\\Media\\Trip\\Day1') return;
        throw Object.assign(new Error('not empty'), { code: 'ENOTEMPTY' });
      },
    });

    assert.deepEqual(Array.from(removed), ['D:\\Media\\Trip\\Day1']);
  });

  test('never removes a folder that is a junction or symbolic link', windowsPaths, async () => {
    const removeCalls = [];
    const removed = await removeEmptyDeletedVideoFolders({
      deletedFilePaths: ['D:\\Media\\Linked\\clip.mp4', 'D:\\Media\\Plain\\clip.mp4'],
      loadedDirectories: new Set(['D:\\Media']),
      isPathWithinAnyDir: async () => true,
      isLink: async (target) => target === 'D:\\Media\\Linked',
      removeDir: async (target) => {
        removeCalls.push(target);
      },
    });

    assert.deepEqual(removeCalls, ['D:\\Media\\Plain']);
    assert.deepEqual(Array.from(removed), ['D:\\Media\\Plain']);
  });

  test('does not walk upward and remove ancestor folders after child cleanup', windowsPaths, async () => {
    const removeCalls = [];
    await removeEmptyDeletedVideoFolders({
      deletedFilePaths: ['D:\\Media\\Trip\\Day1\\clip.mp4'],
      loadedDirectories: new Set(['D:\\Media']),
      isPathWithinAnyDir: async () => true,
      removeDir: async (target) => {
        removeCalls.push(target);
      },
    });

    assert.deepEqual(removeCalls, ['D:\\Media\\Trip\\Day1']);
  });

  test('quietly skips expected cleanup failures', windowsPaths, async () => {
    const warnings = [];
    const codes = ['ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM', 'EACCES', 'EBUSY'];
    const removed = await removeEmptyDeletedVideoFolders({
      deletedFilePaths: codes.map((code) => `D:\\Media\\${code}\\clip.mp4`),
      loadedDirectories: new Set(['D:\\Media']),
      isPathWithinAnyDir: async () => true,
      removeDir: async (target) => {
        const code = String(target).split(/[\\/]/).pop();
        throw Object.assign(new Error(code), { code });
      },
      onWarn: (message) => warnings.push(message),
    });

    assert.equal(removed.size, 0);
    assert.deepEqual(warnings, []);
  });
});

describe('cache save payload safety', () => {
  test('rejects cache writes for unloaded directories before touching any video records', async () => {
    const rejections = [];
    const result = await filterValidCacheSaveVideos({
      dirPath: 'D:\\missing',
      loadedDirectories: new Set(['D:\\loaded']),
      videos: [{ id: '0123456789abcdef', path: 'D:\\loaded\\clip.mp4' }],
      isKnownVideoRecord: () => true,
      isPathWithinDir: async () => true,
      onReject: (reason, detail) => rejections.push({ reason, detail }),
    });

    assert.deepEqual(result, []);
    assert.deepEqual(rejections, [{ reason: 'unloaded-directory', detail: 'D:\\missing' }]);
  });

  test('keeps only known video records with valid ids inside the loaded save root', async () => {
    const rejections = [];
    const videos = [
      { id: 'not-hex', path: 'D:\\loaded\\bad-id.mp4' },
      { id: '0123456789abcdef', path: 'D:\\loaded\\unknown.mp4' },
      { id: 'fedcba9876543210', path: 'D:\\other\\outside.mp4' },
      { id: '0011223344556677', path: 'D:\\loaded\\ok.mp4' },
    ];

    const result = await filterValidCacheSaveVideos({
      dirPath: 'D:\\loaded',
      loadedDirectories: new Set(['D:\\loaded']),
      videos,
      isKnownVideoRecord: (video) => video.path !== 'D:\\loaded\\unknown.mp4',
      isPathWithinDir: async (candidate, baseDir) => candidate.startsWith(`${baseDir}\\`),
      onReject: (reason, detail) => rejections.push({ reason, detail }),
    });

    assert.deepEqual(result, [{ id: '0011223344556677', path: 'D:\\loaded\\ok.mp4' }]);
    assert.deepEqual(rejections, [
      { reason: 'invalid-id', detail: 'not-hex' },
      { reason: 'unknown-record', detail: 'D:\\loaded\\unknown.mp4' },
      { reason: 'outside-root', detail: 'D:\\other\\outside.mp4' },
    ]);
  });
});

describe('display formatting', () => {
  test('escapes HTML before inserting user-visible report content', () => {
    assert.equal(escapeHtml('<video title="x">&</video>'), '&lt;video title=&quot;x&quot;&gt;&amp;&lt;/video&gt;');
  });

  test('formats byte counts and durations for review output', () => {
    assert.equal(formatBytes(0), '0 B');
    assert.equal(formatBytes(1536), '2 KB');
    assert.equal(formatDuration(null), '--:--');
    assert.equal(formatDuration(65), '1:05');
    assert.equal(formatDuration(3661), '1:01:01');
  });

  test('keeps only servable video paths and valid report roots', () => {
    assert.equal(isServableVideoPath('D:\\clip.MP4'), true);
    assert.equal(isServableVideoPath('D:\\clip.txt'), false);
    assert.deepEqual(
      normalizeReportRoots(['D:\\media', '', null, 'D:\\clips']),
      ['D:\\media', 'D:\\clips'].map((value) => require('path').resolve(value))
    );
  });
});

describe('ffprobe error summaries', () => {
  test('explains missing-file errors without the extended Windows path prefix', () => {
    assert.equal(
      summarizeMediaProbeError(new Error('ffprobe failed\n\\\\?\\D:\\missing.mp4: No such file or directory')),
      'File not available to ffprobe: D:\\missing.mp4: No such file or directory'
    );
  });

  test('does not remember a timed-out probe as a failure, so the next scan retries it', async () => {
    const reachable = async () => ({ isDirectory: () => true });
    const timeout = Object.assign(new Error('ffprobe.exe timed out after 120000 ms'), { code: 'ETIMEDOUT' });
    assert.equal(await shouldRememberMediaProbeFailure(timeout, 'D:\\media', reachable), false);
    assert.equal(await shouldRememberMediaProbeFailure(new Error('Invalid data found when processing input'), 'D:\\media', reachable), true);
  });

  test('does not remember a failed probe when the video\'s folder cannot be reached', async () => {
    const offline = async () => { throw Object.assign(new Error('no such folder'), { code: 'ENOENT' }); };
    const failure = new Error('File not available to ffprobe: D:\\media\\a.mp4');
    assert.equal(await shouldRememberMediaProbeFailure(failure, 'D:\\media', offline), false);
  });

  test('labels permission failures clearly', () => {
    assert.equal(
      summarizeMediaProbeError(new Error('Permission denied')),
      'Permission denied: Permission denied'
    );
  });

  test('labels invalid-media failures clearly', () => {
    assert.equal(
      summarizeMediaProbeError(new Error('Invalid data found when processing input')),
      'Invalid media data: Invalid data found when processing input'
    );
  });
});

describe('containment through links', () => {
  const fsp = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');

  test('a video reached through a junction is inside the loaded folder only when a scan followed that junction', async () => {
    const tempRoot = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'videocull-containment-')));
    try {
      const loaded = path.join(tempRoot, 'loaded');
      const outside = path.join(tempRoot, 'outside');
      await fsp.mkdir(loaded);
      await fsp.mkdir(outside);
      await fsp.writeFile(path.join(outside, 'clip.mp4'), 'x');
      await fsp.symlink(outside, path.join(loaded, 'linked'), 'junction');
      const throughLink = path.join(loaded, 'linked', 'clip.mp4');

      const followed = new Map([[path.join(loaded, 'linked'), outside]]);
      assert.equal(await isPathWithinDir(throughLink, loaded, followed), true);
      assert.equal(await isPathWithinDir(throughLink, loaded, new Map([[path.join(loaded, 'linked'), path.join(tempRoot, 'elsewhere')]])), false);
      assert.equal(await isPathWithinDir(throughLink, loaded), false);
      // The shown path must still be inside the loaded folder.
      assert.equal(await isPathWithinDir(path.join(outside, 'clip.mp4'), loaded, followed), false);
      // A file still to be written through the followed link, such as a thumbnail.
      assert.equal(await isPathWithinDir(path.join(loaded, 'linked', 'new-thumb.jpg'), loaded, followed), true);

      // A link made after the scan is not trusted, even to the same target.
      await fsp.symlink(outside, path.join(loaded, 'made-later'), 'junction');
      assert.equal(await isPathWithinDir(path.join(loaded, 'made-later', 'clip.mp4'), loaded, followed), false);
      assert.equal(await isPathWithinDir(path.join(loaded, 'made-later', 'new-thumb.jpg'), loaded, followed), false);
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true });
    }
  });

  test('a path is let through unchecked only when nothing exists there yet', async () => {
    const tempRoot = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'videocull-containment-missing-')));
    try {
      const gone = path.join(tempRoot, 'gone');
      await fsp.mkdir(gone);
      await fsp.symlink(gone, path.join(tempRoot, 'dangling'), 'junction');
      await fsp.rm(gone, { recursive: true });

      // A thumbnail that is still being generated.
      assert.equal(await isPathWithinDir(path.join(tempRoot, 'thumb.jpg'), tempRoot), true);
      // A link that points at nothing cannot prove where it leads, nor can anything below it.
      assert.equal(await isPathWithinDir(path.join(tempRoot, 'dangling'), tempRoot), false);
      assert.equal(await isPathWithinDir(path.join(tempRoot, 'dangling', 'thumb.jpg'), tempRoot), false);
      // A file still to come in a folder that does not exist yet either.
      assert.equal(await isPathWithinDir(path.join(tempRoot, 'new', 'deeper', 'thumb.jpg'), tempRoot), true);
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true });
    }
  });

  test('a path whose real location cannot be read is refused', async () => {
    const realpath = vi.spyOn(require('node:fs').promises, 'realpath')
      .mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
    const cbRealpath = vi.spyOn(require('node:fs'), 'realpath');
    try {
      assert.equal(await isPathWithinDir('D:\\Media\\clip.mp4', 'D:\\Media'), false);
      assert.equal(cbRealpath.mock.calls.length, 0);
    } finally {
      realpath.mockRestore();
      cbRealpath.mockRestore();
    }
  });

  test('falls back to fs.realpath on Windows virtual-drive ENOENT/EINVAL without allowing escapes or dangling links', async () => {
    const nodeFs = require('node:fs');
    const promisesRealpath = vi.spyOn(nodeFs.promises, 'realpath')
      .mockRejectedValue(Object.assign(new Error('virtual drive'), { code: 'ENOENT' }));
    const cbRealpath = vi.spyOn(nodeFs, 'realpath')
      .mockImplementation((target, cb) => cb(null, String(target)));
    try {
      assert.equal(await resolveRealPath('F:\\Needs Sorting\\clip.mp4', 'win32'), 'F:\\Needs Sorting\\clip.mp4');
      assert.equal(cbRealpath.mock.calls.length, 1);

      // Non-Windows platforms do not fall back on ENOENT.
      await assert.rejects(() => resolveRealPath('/mnt/drive/clip.mp4', 'linux'), { code: 'ENOENT' });
    } finally {
      promisesRealpath.mockRestore();
      cbRealpath.mockRestore();
    }
  });

  test('allows Windows virtual-drive paths in isPathWithinDir and canRevealInExplorerPath when fs.promises.realpath throws ENOENT', windowsPaths, async () => {
    const nodeFs = require('node:fs');
    const promisesRealpath = vi.spyOn(nodeFs.promises, 'realpath')
      .mockRejectedValue(Object.assign(new Error('virtual drive'), { code: 'EINVAL' }));
    const cbRealpath = vi.spyOn(nodeFs, 'realpath').mockImplementation((target, cb) => {
      const value = String(target);
      if (value === 'F:\\escape.mp4') return cb(null, 'C:\\Outside\\escape.mp4');
      if (value === 'F:\\dangling.mp4') return cb(Object.assign(new Error('missing'), { code: 'ENOENT' }));
      return cb(null, value);
    });
    const lstat = vi.spyOn(nodeFs.promises, 'lstat').mockResolvedValue({ isSymbolicLink: () => true });

    try {
      assert.equal(await isPathWithinDir('F:\\Needs Sorting\\clip.mp4', 'F:\\'), true);
      assert.equal(await canRevealInExplorerPath({
        filePath: 'F:\\Needs Sorting\\clip.mp4',
        knownVideoPaths: { has: () => true },
        loadedDirectories: new Set(['F:\\']),
        isPathWithinAnyDir: async (filePath, dirs) => {
          for (const dir of dirs) {
            if (await isPathWithinDir(filePath, dir)) return true;
          }
          return false;
        },
      }), true);

      // Escapes and dangling links stay rejected even when the fallback runs.
      assert.equal(await isPathWithinDir('F:\\escape.mp4', 'F:\\'), false);
      assert.equal(await isPathWithinDir('F:\\dangling.mp4', 'F:\\'), false);
    } finally {
      promisesRealpath.mockRestore();
      cbRealpath.mockRestore();
      lstat.mockRestore();
    }
  });

  test('accepts paths under folders or filenames starting with ".." while rejecting parent traversal', async () => {
    const tempRoot = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'videocull-dotdot-')));
    try {
      const root = path.join(tempRoot, 'library');
      const dotDotDir = path.join(root, '..archive');
      const nestedFile = path.join(dotDotDir, 'clip.mp4');
      const dotDotFile = path.join(root, '..clip.mp4');
      const siblingDir = path.join(tempRoot, 'sibling');
      const siblingFile = path.join(siblingDir, 'outside.mp4');

      await fsp.mkdir(dotDotDir, { recursive: true });
      await fsp.mkdir(siblingDir, { recursive: true });
      await fsp.writeFile(nestedFile, 'nested');
      await fsp.writeFile(dotDotFile, 'dotdot');
      await fsp.writeFile(siblingFile, 'outside');

      assert.equal(await isPathWithinDir(nestedFile, root), true);
      assert.equal(await isPathWithinDir(dotDotFile, root), true);
      assert.equal(await isPathWithinDir(siblingFile, root), false);
      assert.equal(await isPathWithinDir(path.join(root, '..'), root), false);
      assert.equal(await isPathWithinDir(path.join(root, '..', 'sibling', 'outside.mp4'), root), false);
    } finally {
      await fsp.rm(tempRoot, { recursive: true, force: true });
    }
  });

  test('resolves, selects, and updates stored followed links across scans', windowsPaths, () => {
    const links = [
      { link: 'D:\\Media\\linked', target: 'E:\\Shared' },
      { link: 'D:\\Media\\linked\\nested.mp4', target: 'F:\\Vault\\nested.mp4' },
      { link: 'D:\\Media\\clip.mp4', target: 'G:\\Clip\\clip.mp4' },
      { link: 'D:\\Media\\sub\\deep', target: 'H:\\Deep' },
      { link: 'C:\\Other\\ext', target: 'H:\\Ext' },
    ];

    assert.equal(resolveRealPathViaLinks('D:\\Media\\linked\\sub\\a.mp4', links), 'E:\\Shared\\sub\\a.mp4');
    assert.equal(resolveRealPathViaLinks('D:\\Media\\linked\\nested.mp4', links), 'F:\\Vault\\nested.mp4');
    assert.equal(resolveRealPathViaLinks('D:\\Media\\clip.mp4', links), 'G:\\Clip\\clip.mp4');
    assert.equal(resolveRealPathViaLinks('D:\\Media\\plain.mp4', links), 'D:\\Media\\plain.mp4');

    assert.deepEqual(
      selectFollowedLinksForFolder(links, 'D:\\Media', false).map((entry) => entry.link),
      ['D:\\Media\\linked', 'D:\\Media\\clip.mp4'],
    );
    assert.deepEqual(
      selectFollowedLinksForFolder(links, 'D:\\Media', true).map((entry) => entry.link),
      ['D:\\Media\\linked', 'D:\\Media\\linked\\nested.mp4', 'D:\\Media\\clip.mp4', 'D:\\Media\\sub\\deep'],
    );

    const same = updateFollowedLinksForScan(links, {
      dirPath: 'D:\\Media',
      includeSubfolders: true,
      scannedLinks: links.slice(0, 4),
    });
    assert.equal(same.changed, false);

    const updated = updateFollowedLinksForScan(links, {
      dirPath: 'D:\\Media',
      includeSubfolders: true,
      scannedLinks: [{ link: 'D:\\Media\\linked', target: 'E:\\Shared2' }],
      offlineFolders: ['D:\\Media\\sub'],
    });
    assert.equal(updated.changed, true);
    assert.deepEqual(
      updated.links,
      [
        { link: 'D:\\Media\\sub\\deep', target: 'H:\\Deep' },
        { link: 'C:\\Other\\ext', target: 'H:\\Ext' },
        { link: 'D:\\Media\\linked', target: 'E:\\Shared2' },
      ],
    );
  });

  test('selectComparableVideos skips per-video realpath on regular files, counts rejection gates, and builds actionable errors', windowsPaths, async () => {
    const nodeFs = require('node:fs');
    const promisesRealpath = vi.spyOn(nodeFs.promises, 'realpath');
    const cbRealpath = vi.spyOn(nodeFs, 'realpath');
    const loadedRoots = new Set(['F:\\Cloud', 'P:\\']);
    const known = new Map([
      ['f:\\cloud\\a.mp4', '0123456789abcdef'],
      ['p:\\b.mp4', 'fedcba9876543210'],
      ['f:\\cloud\\changed-link.mp4', '1111111111111111'],
      ['f:\\cloud\\dup-link.mp4', '2222222222222222'],
    ]);
    const linkedTargets = new Map([
      ['f:\\cloud\\changed-link.mp4', 'E:\\Elsewhere\\changed.mp4'],
      ['f:\\cloud\\dup-link.mp4', 'f:\\cloud\\a.mp4'],
    ]);

    try {
      const result = await selectComparableVideos({
        videos: [
          { id: 'bad-id', path: 'F:\\Cloud\\bad.mp4' },
          { id: 'aaaaaaaaaaaaaaaa', path: 'F:\\Cloud\\unknown.mp4' },
          { id: '0123456789abcdef', path: 'F:\\Cloud\\a.mp4' },
          { id: 'fedcba9876543210', path: 'P:\\b.mp4' },
          { id: '1111111111111111', path: 'F:\\Cloud\\changed-link.mp4' },
          { id: '2222222222222222', path: 'F:\\Cloud\\dup-link.mp4' },
        ],
        loadedRoots,
        isKnownVideoRecord: (v) => known.get(v.path.toLowerCase()) === v.id,
        scannedRealPathFor: (filePath) => linkedTargets.get(filePath.toLowerCase()),
        stillLeadsToScannedFile: async (filePath) => !filePath.toLowerCase().endsWith('changed-link.mp4'),
      });

      assert.equal(promisesRealpath.mock.calls.length, 0);
      assert.equal(cbRealpath.mock.calls.length, 0);
      assert.deepEqual(result.videos.map((v) => v.id), ['0123456789abcdef', 'fedcba9876543210']);
      assert.equal(result.inputCount, 6);
      assert.equal(result.rejectedCount, 3);
      assert.deepEqual(result.counts, {
        invalidId: 1,
        unknownRecord: 1,
        outsideLoadedRoots: 0,
        linkTargetChanged: 1,
        duplicateRealPath: 1,
      });
      assert.equal(result.samples.length, 3);

      const outsideResult = await selectComparableVideos({
        videos: [{ id: '0123456789abcdef', path: 'C:\\Outside\\clip.mp4' }],
        loadedRoots,
        isKnownVideoRecord: () => true,
        scannedRealPathFor: () => undefined,
        stillLeadsToScannedFile: async () => true,
      });
      assert.equal(outsideResult.counts.outsideLoadedRoots, 1);

      const dedupOnly = await selectComparableVideos({
        videos: [
          { id: '0123456789abcdef', path: 'F:\\Cloud\\a.mp4' },
          { id: '2222222222222222', path: 'F:\\Cloud\\dup-link.mp4' },
        ],
        loadedRoots,
        isKnownVideoRecord: (v) => known.get(v.path.toLowerCase()) === v.id,
        scannedRealPathFor: (filePath) => linkedTargets.get(filePath.toLowerCase()),
        stillLeadsToScannedFile: async () => true,
      });
      assert.equal(dedupOnly.videos.length, 1);
      assert.equal(dedupOnly.rejectedCount, 0);

      assert.match(
        buildComparableVideosRejectionError(5, 0, { invalidId: 0, unknownRecord: 0, outsideLoadedRoots: 0, linkTargetChanged: 5, duplicateRealPath: 0 }),
        /linked files no longer match/i,
      );
      assert.match(
        buildComparableVideosRejectionError(10, 1, { invalidId: 0, unknownRecord: 9, outsideLoadedRoots: 0, linkTargetChanged: 0, duplicateRealPath: 0 }),
        /9 of 10 videos did not pass session validation/,
      );
    } finally {
      promisesRealpath.mockRestore();
      cbRealpath.mockRestore();
    }
  });
});
