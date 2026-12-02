const path = require('node:path');
const fs = require('node:fs/promises');
const { pathKey } = require('./path-key');

// A rebuild writes into `<id>.gen-<runId>` beside the live folder and only replaces it once the new rows
// are committed, so an interrupted rebuild never leaves a video without thumbnails. The DB rows decide
// which folder is live; `<id>` is only the default for videos that were never rebuilt.
const GEN_INFIX = '.gen-';

const ownsDir = (name, id) => name === id || name.startsWith(`${id}${GEN_INFIX}`);

/** The folder holding a video's current thumbnails, taken from the paths it already has. */
function liveThumbDir(thumbRoot, video) {
  const first = Array.isArray(video.thumbnails) ? video.thumbnails[0] : null;
  if (typeof first === 'string') {
    const dir = path.dirname(first);
    if (pathKey(path.dirname(dir)) === pathKey(thumbRoot) && ownsDir(path.basename(dir), video.id)) return dir;
  }
  return path.join(thumbRoot, video.id);
}

const genThumbDir = (thumbRoot, id, runId) => path.join(thumbRoot, `${id}${GEN_INFIX}${runId}`);

/** Removes every thumbnail folder of the given videos: the default one and all rebuild folders. */
async function removeVideoThumbDirs(thumbRoot, ids) {
  const wanted = new Set(ids);
  const names = await fs.readdir(thumbRoot).catch(() => []);
  const doomed = new Set(ids);
  for (const name of names) {
    const at = name.indexOf(GEN_INFIX);
    if (at > 0 && wanted.has(name.slice(0, at))) doomed.add(name);
  }
  await Promise.all([...doomed].map((name) => (
    fs.rm(path.join(thumbRoot, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
  )));
}

/**
 * Removes rebuild folders no row points at (a crash between generating and committing). Only call this for
 * a cache that opened successfully: with an unreadable DB every folder would look unreferenced.
 * @param {string} thumbRoot
 * @param {Set<string>} liveDirNames folder names the DB rows point at
 */
async function removeUnreferencedGenDirs(thumbRoot, liveDirNames) {
  const names = await fs.readdir(thumbRoot).catch(() => []);
  await Promise.all(names
    .filter((name) => name.includes(GEN_INFIX) && !liveDirNames.has(name))
    .map((name) => fs.rm(path.join(thumbRoot, name), { recursive: true, force: true }).catch(() => {})));
}

module.exports = { GEN_INFIX, liveThumbDir, genThumbDir, removeVideoThumbDirs, removeUnreferencedGenDirs };
