const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { liveThumbDir, genThumbDir, removeVideoThumbDirs, removeUnreferencedGenDirs } = require('../../electron/thumb-dirs');

test('liveThumbDir follows the frames a video already has and ignores foreign paths', () => {
  const root = path.join(os.tmpdir(), 'thumbs');
  assert.equal(liveThumbDir(root, { id: 'a', thumbnails: [] }), path.join(root, 'a'));
  const rebuilt = genThumbDir(root, 'a', 'x1');
  assert.equal(liveThumbDir(root, { id: 'a', thumbnails: [path.join(rebuilt, 'thumb_01.jpg')] }), rebuilt);
  assert.equal(liveThumbDir(root, { id: 'a', thumbnails: [path.join(root, 'b', 'thumb_01.jpg')] }), path.join(root, 'a'));
  assert.equal(liveThumbDir(root, { id: 'a', thumbnails: [path.join(root, '..', 'elsewhere', 'a', 'x.jpg')] }), path.join(root, 'a'));
});

test('removeVideoThumbDirs removes every folder of the given videos only', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-dirs-'));
  try {
    for (const name of ['a', 'a.gen-1', 'ab', 'ab.gen-2', 'b']) await fs.mkdir(path.join(root, name));
    await removeVideoThumbDirs(root, ['a', 'b']);
    assert.deepEqual((await fs.readdir(root)).sort(), ['ab', 'ab.gen-2']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('removeUnreferencedGenDirs keeps live and ordinary folders', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'videocull-thumb-orphans-'));
  try {
    for (const name of ['a', 'a.gen-live', 'a.gen-dead', 'b.gen-dead']) await fs.mkdir(path.join(root, name));
    await removeUnreferencedGenDirs(root, new Set(['a.gen-live']));
    assert.deepEqual((await fs.readdir(root)).sort(), ['a', 'a.gen-live']);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
