// @ts-check
const fs = require('node:fs/promises');
const { pathKey } = require('./path-key');

/**
 * Caches that could not be moved to a new cache location because their video folder was not available
 * then (an unplugged drive, a renamed or deleted folder). They stay where they are, and move when the
 * folder is opened again, so its review decisions are not lost.
 *
 * @typedef {{ cacheLocation: string, centralCachePath: string | null, perDriveCachePaths: Record<string, string> }} CacheLocation
 * @typedef {{ folderPath: string, from: CacheLocation }} DeferredMove `from` is the location the cache is still in.
 */

/** @param {string} folderPath */
async function isFolderAvailable(folderPath) {
  return fs.stat(folderPath).then((stats) => stats.isDirectory(), () => false);
}

/**
 * @param {{
 *   read: () => Promise<DeferredMove[]>,
 *   write: (entries: DeferredMove[]) => Promise<unknown>,
 *   move: (entry: DeferredMove) => Promise<unknown>,
 *   onError?: (error: unknown, entry: DeferredMove) => void,
 *   isAvailable?: (folderPath: string) => Promise<boolean>,
 * }} deps
 */
function createDeferredCacheMoves({ read, write, move, onError = () => {}, isAvailable = isFolderAvailable }) {
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  return {
    list: read,
    replace: write,
    /**
     * Moves the waiting caches of the folders `isWanted` accepts, one call at a time. A cache that
     * cannot be moved keeps waiting, and the folder opens without it.
     * @param {(folderPath: string) => boolean} isWanted
     */
    resume(isWanted) {
      const run = queue.then(async () => {
        const entries = await read();
        const moved = new Set();
        for (const entry of entries) {
          if (!isWanted(entry.folderPath) || !await isAvailable(entry.folderPath)) continue;
          try {
            await move(entry);
            moved.add(pathKey(entry.folderPath));
          } catch (error) {
            onError(error, entry);
          }
        }
        if (moved.size > 0) await write(entries.filter((entry) => !moved.has(pathKey(entry.folderPath))));
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}

module.exports = { createDeferredCacheMoves, isFolderAvailable };
