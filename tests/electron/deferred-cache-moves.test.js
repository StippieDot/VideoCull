const assert = require('node:assert/strict');
const path = require('node:path');
const { createDeferredCacheMoves } = require('../../electron/deferred-cache-moves');

const from = { cacheLocation: 'centralised', centralCachePath: null, perDriveCachePaths: {} };
const entry = (name) => ({ folderPath: path.resolve('/videos', name), from });

function setup(names, { available = names, failing = [] } = {}) {
  const has = (list, folderPath) => list.includes(path.basename(folderPath));
  let stored = names.map(entry);
  const moved = [];
  const errors = [];
  const moves = createDeferredCacheMoves({
    read: async () => stored,
    write: async (entries) => { stored = entries; },
    move: async ({ folderPath }) => {
      if (has(failing, folderPath)) throw new Error('disk full');
      moved.push(path.basename(folderPath));
    },
    onError: (error, { folderPath }) => errors.push([error.message, path.basename(folderPath)]),
    isAvailable: async (folderPath) => has(available, folderPath),
  });
  return { moves, moved, errors, waiting: () => stored.map(({ folderPath }) => path.basename(folderPath)) };
}

test('only the wanted folders that are available again move, and the others keep waiting', async () => {
  const { moves, moved, waiting } = setup(['back', 'gone', 'other'], { available: ['back', 'other'] });
  await moves.resume((folderPath) => path.basename(folderPath) !== 'other');
  assert.deepEqual(moved, ['back']);
  assert.deepEqual(waiting(), ['gone', 'other']);
});

test('a cache that cannot be moved keeps waiting without holding up the next one', async () => {
  const { moves, moved, errors, waiting } = setup(['broken', 'fine'], { failing: ['broken'] });
  await moves.resume(() => true);
  assert.deepEqual(moved, ['fine']);
  assert.deepEqual(errors, [['disk full', 'broken']]);
  assert.deepEqual(waiting(), ['broken']);
});

test('two scans at the same time move a cache once', async () => {
  const { moves, moved, waiting } = setup(['back']);
  await Promise.all([moves.resume(() => true), moves.resume(() => true)]);
  assert.deepEqual(moved, ['back']);
  assert.deepEqual(waiting(), []);
});
