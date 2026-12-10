const assert = require('node:assert/strict');
const path = require('node:path');
const { createLibraryRegistry } = require('../../electron/library-registry');

const root = path.resolve('/lib/a');
const other = path.resolve('/lib/b');
const video = (dir, name, id) => ({ path: path.join(dir, name), id, fileIdentity: { size: id.length } });

test('recordScanned remembers ids, identities and link targets', () => {
  const registry = createLibraryRegistry();
  const linked = video(root, 'x.mp4', 'id1');
  const real = path.resolve('/elsewhere/x.mp4');
  const kept = registry.recordScanned([linked], new Map([[linked.path, real]]));
  assert.deepEqual(kept, [linked]);
  assert.equal(registry.isKnownPath(linked.path), true);
  assert.equal(registry.idFor(linked.path), 'id1');
  assert.deepEqual(registry.identityFor(linked.path), linked.fileIdentity);
  assert.equal(registry.scannedRealPathFor(linked.path), real);
});

test('a file reached by two paths is listed once', () => {
  const registry = createLibraryRegistry();
  const real = path.resolve('/elsewhere/x.mp4');
  const first = video(root, 'x.mp4', 'id1');
  const second = video(other, 'x.mp4', 'id2');
  registry.recordScanned([first], new Map([[first.path, real]]));
  assert.deepEqual(registry.recordScanned([second], new Map([[second.path, real]])), []);
  assert.equal(registry.isKnownPath(second.path), false);
});

test('forget releases the real path so another path can own it', () => {
  const registry = createLibraryRegistry();
  const real = path.resolve('/elsewhere/x.mp4');
  const first = video(root, 'x.mp4', 'id1');
  const second = video(other, 'x.mp4', 'id2');
  registry.recordScanned([first], new Map([[first.path, real]]));
  registry.forget(first.path);
  assert.equal(registry.idFor(first.path), undefined);
  assert.equal(registry.scannedRealPathFor(first.path), undefined);
  assert.equal(registry.recordScanned([second], new Map([[second.path, real]])).length, 1);
});

test('removeRoot drops that folder and its videos only', () => {
  const registry = createLibraryRegistry();
  const a = video(root, 'a.mp4', 'ida');
  const nested = video(path.join(root, 'sub'), 'n.mp4', 'idn');
  const b = video(other, 'b.mp4', 'idb');
  registry.addRoot(root);
  registry.addRoot(other);
  registry.recordScanned([a, nested, b], new Map());
  registry.removeRoot(root);
  assert.equal(registry.isLoadedRoot(root), false);
  assert.equal(registry.isKnownPath(a.path), false);
  assert.equal(registry.isKnownPath(nested.path), false);
  assert.equal(registry.isKnownPath(b.path), true);
  assert.equal(registry.rootCount(), 1);
});

test('forgetUnlisted drops videos under the walked folder that the walk did not list', () => {
  const registry = createLibraryRegistry();
  const kept = video(root, 'a.mp4', 'ida');
  const gone = video(root, 'gone.mp4', 'idg');
  const nested = video(path.join(root, 'sub'), 'n.mp4', 'idn');
  const elsewhere = video(other, 'b.mp4', 'idb');
  registry.recordScanned([kept, gone, nested, elsewhere], new Map());
  registry.forgetUnlisted(root, false, new Set([kept.path]));
  assert.deepEqual([kept, gone, nested, elsewhere].map((v) => registry.isKnownPath(v.path)), [true, false, true, true]);
  registry.forgetUnlisted(root, true, new Set([kept.path]));
  assert.equal(registry.isKnownPath(nested.path), false);
  assert.equal(registry.isKnownPath(elsewhere.path), true);
});

test('forgetUnlisted keeps the unlisted videos of a folder with unreadable files, but not of its subfolders', () => {
  const registry = createLibraryRegistry();
  const unread = video(path.join(root, 'Cloud'), 'a.mp4', 'idu');
  const nested = video(path.join(root, 'Cloud', 'Sub'), 'n.mp4', 'idn');
  registry.recordScanned([unread, nested], new Map());
  registry.forgetUnlisted(root, true, new Set(), [], [path.join(root, 'Cloud')]);
  assert.deepEqual([unread, nested].map((v) => registry.isKnownPath(v.path)), [true, false]);
});

test('forgetUnlisted keeps videos under offlineFolders', () => {
  const registry = createLibraryRegistry();
  const kept = video(root, 'a.mp4', 'ida');
  const gone = video(root, 'gone.mp4', 'idg');
  const offlineTop = video(path.join(root, 'Share'), 'top.mp4', 'ido1');
  const offlineNested = video(path.join(root, 'Share', 'Deep'), 'deep.mp4', 'ido2');
  registry.recordScanned([kept, gone, offlineTop, offlineNested], new Map());
  registry.forgetUnlisted(root, true, new Set([kept.path]), [path.join(root, 'Share')]);
  assert.deepEqual(
    [kept, gone, offlineTop, offlineNested].map((v) => registry.isKnownPath(v.path)),
    [true, false, true, true],
  );
});

test('loadedRoots is a copy and reset clears everything', () => {
  const registry = createLibraryRegistry();
  registry.addRoot(root);
  registry.recordFollowedLinks([{ link: 'l', target: 't' }]);
  registry.recordScanned([video(root, 'a.mp4', 'ida')], new Map());
  registry.loadedRoots().add('hacked');
  assert.equal(registry.rootCount(), 1);
  assert.equal(registry.hasFollowedLinks(), true);
  registry.reset();
  assert.equal(registry.rootCount(), 0);
  assert.equal(registry.knownPathCount(), 0);
  assert.equal(registry.hasFollowedLinks(), false);
});

test('replaceFollowedLinks drops removed in-scope links and keeps out-of-scope or offline links', () => {
  const registry = createLibraryRegistry();
  const stale = path.join(root, 'stale');
  const offline = path.join(root, 'offline', 'link');
  const outside = path.join(other, 'ext');
  const fresh = path.join(root, 'fresh');
  registry.recordFollowedLinks([
    { link: stale, target: '/t1' },
    { link: offline, target: '/t2' },
    { link: outside, target: '/t3' },
  ]);
  registry.replaceFollowedLinks(
    root,
    true,
    [{ link: fresh, target: '/t4' }],
    [path.join(root, 'offline')],
  );
  assert.deepEqual(
    Array.from(registry.followedLinks().entries()),
    [[offline, '/t2'], [outside, '/t3'], [fresh, '/t4']],
  );
});

test('recordScanned releases old realPath ownership when a path target changes or becomes a regular file', () => {
  const registry = createLibraryRegistry();
  const linkPath = path.join(root, 'x.mp4');
  const real1 = path.resolve('/elsewhere/one.mp4');
  const real2 = path.resolve('/elsewhere/two.mp4');
  const second = video(other, 'other.mp4', 'id2');

  registry.recordScanned([video(root, 'x.mp4', 'id1')], new Map([[linkPath, real1]]));
  assert.equal(registry.scannedRealPathFor(linkPath), real1);

  // Target changed to real2: real1 is released.
  registry.recordScanned([video(root, 'x.mp4', 'id1')], new Map([[linkPath, real2]]));
  assert.equal(registry.scannedRealPathFor(linkPath), real2);
  assert.equal(registry.recordScanned([second], new Map([[second.path, real1]])).length, 1);

  // Replaced by a regular file at linkPath: real2 is released.
  registry.recordScanned([video(root, 'x.mp4', 'id1')], new Map());
  assert.equal(registry.scannedRealPathFor(linkPath), undefined);
  const third = video(other, 'third.mp4', 'id3');
  assert.equal(registry.recordScanned([third], new Map([[third.path, real2]])).length, 1);
});

test('Windows path-case differences stay consistent across roots, cached scans, walks, and forget', { skip: process.platform !== 'win32' }, () => {
  const registry = createLibraryRegistry();
  const cachedRoot = 'F:\\Library\\Needs Sorting';
  const walkRoot = 'f:\\library\\needs sorting';
  const cachedVideo = { path: 'F:\\Library\\Needs Sorting\\Clip.mp4', id: '0123456789abcdef', fileIdentity: null };
  const walkedVideo = { path: 'f:\\library\\needs sorting\\clip.mp4', id: '0123456789abcdef', fileIdentity: { sizeBytes: 100 } };

  registry.addRoot(cachedRoot);
  assert.equal(registry.isLoadedRoot(walkRoot), true);

  assert.equal(registry.recordScanned([cachedVideo], new Map()).length, 1);
  assert.equal(registry.isKnownPath(walkedVideo.path), true);
  assert.equal(registry.idFor(walkedVideo.path), '0123456789abcdef');

  // Re-recording the same file with a different casing from a walk must keep it and not treat it as a link.
  const keptWalk = registry.recordScanned([walkedVideo], new Map([[walkedVideo.path, walkedVideo.path]]));
  assert.equal(keptWalk.length, 1);
  assert.equal(registry.scannedRealPathFor(cachedVideo.path), undefined);
  assert.deepEqual(registry.identityFor(cachedVideo.path), { sizeBytes: 100 });

  registry.forgetUnlisted(cachedRoot, true, new Set([cachedVideo.path]));
  assert.equal(registry.isKnownPath(walkedVideo.path), true);

  registry.forget(cachedVideo.path);
  assert.equal(registry.isKnownPath(walkedVideo.path), false);
});
