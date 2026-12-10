// @ts-check
const path = require('node:path');
const { pathKey } = require('./path-key');
const { isFolderInsideSync, isSameFolderSync } = require('./main-helpers');

/** @param {string} filePath */
function normalizePathKey(filePath) {
  return typeof filePath === 'string' && filePath.length > 0 ? pathKey(filePath) : '';
}

/**
 * Main's record of what the current session has loaded: the opened folders and every video a scan
 * listed, with its ID, file identity and (for videos reached through a link) the file itself.
 * Every IPC handler that takes a file path validates against it, so identity checks happen only
 * in main. `reset()` is the only way to throw the whole session away.
 */
function createLibraryRegistry() {
  /** @type {Map<string, string>} */
  let roots = new Map();
  /** @type {Map<string, string>} */
  const knownPaths = new Map();
  /** @type {Map<string, string>} */
  const idsByPath = new Map();
  /** @type {Map<string, any>} */
  const identitiesByPath = new Map();
  // Videos reached through a link or junction: path key -> the file itself, which delete acts on.
  /** @type {Map<string, string>} */
  const realPathsByPath = new Map();
  // Real path key -> the owning path key, so folders that reach one file list it once.
  /** @type {Map<string, string>} */
  const realPathOwners = new Map();
  // Links and junctions the scans followed (path as shown -> real target); containment trusts paths
  // through these besides the loaded folders.
  /** @type {Map<string, string>} */
  const followedLinks = new Map();

  /** @param {string} link @param {string} target */
  function setFollowedLink(link, target) {
    const linkKey = normalizePathKey(link);
    if (!linkKey) return;
    for (const existing of [...followedLinks.keys()]) {
      if (pathKey(existing) === linkKey && existing !== link) followedLinks.delete(existing);
    }
    followedLinks.set(link, target);
  }

  /** @param {string} filePath */
  function forget(filePath) {
    const key = normalizePathKey(filePath);
    if (!key) return;
    const previousReal = realPathsByPath.get(key);
    const ownedRealKey = previousReal ? pathKey(previousReal) : key;
    if (realPathOwners.get(ownedRealKey) === key) {
      realPathOwners.delete(ownedRealKey);
    }
    knownPaths.delete(key);
    idsByPath.delete(key);
    identitiesByPath.delete(key);
    realPathsByPath.delete(key);
  }

  return {
    reset() {
      roots = new Map();
      knownPaths.clear();
      idsByPath.clear();
      identitiesByPath.clear();
      realPathsByPath.clear();
      realPathOwners.clear();
      followedLinks.clear();
    },
    /** A copy, so callers cannot add or remove folders behind the registry's back. */
    loadedRoots: () => new Set(roots.values()),
    rootCount: () => roots.size,
    /** @param {string} dirPath */
    isLoadedRoot: (dirPath) => {
      const key = normalizePathKey(dirPath);
      return key !== '' && roots.has(key);
    },
    /** @param {string} dirPath */
    addRoot(dirPath) {
      const key = normalizePathKey(dirPath);
      if (key) roots.set(key, dirPath);
    },
    /**
     * Drops one folder and the videos listed under it.
     * @param {string} dirPath
     */
    removeRoot(dirPath) {
      const key = normalizePathKey(dirPath);
      if (!key) return;
      roots.delete(key);
      for (const videoPath of [...knownPaths.values()]) {
        const folder = path.dirname(videoPath);
        if (isSameFolderSync(folder, dirPath) || isFolderInsideSync(folder, dirPath)) forget(videoPath);
      }
    },
    /**
     * Links a scan followed, so containment checks trust paths through them.
     * @param {Array<{ link: string, target: string }> | undefined} links
     */
    recordFollowedLinks(links) {
      for (const { link, target } of links ?? []) setFollowedLink(link, target);
    },
    /**
     * Replaces the followed links recorded under `dirPath` after a walk, keeping links in
     * folders the walk could not list (`offlineFolders`).
     * @param {string} dirPath
     * @param {boolean} includeSubfolders
     * @param {Array<{ link: string, target: string }> | undefined} links
     * @param {string[]} [offlineFolders]
     */
    replaceFollowedLinks(dirPath, includeSubfolders, links, offlineFolders = []) {
      for (const link of [...followedLinks.keys()]) {
        const inScope = isSameFolderSync(path.dirname(link), dirPath) || (includeSubfolders && isFolderInsideSync(link, dirPath));
        const isOffline = offlineFolders.some((offline) => isSameFolderSync(link, offline) || isFolderInsideSync(link, offline));
        if (inScope && !isOffline) followedLinks.delete(link);
      }
      for (const { link, target } of links ?? []) setFollowedLink(link, target);
    },
    hasFollowedLinks: () => followedLinks.size > 0,
    followedLinks: () => followedLinks,
    /**
     * Records a scan's videos and returns those that are new to the session. A file another loaded
     * folder already reaches (through a link) is listed once; a second entry would be paired with
     * itself as a duplicate, and deleting "the copy" deletes the only one.
     * @template {{ path: string, id: string, fileIdentity?: any }} T
     * @param {T[]} videos
     * @param {Map<string, string>} scannedRealPaths shown path -> real path, for the scanned videos
     * @returns {T[]}
     */
    recordScanned(videos, scannedRealPaths) {
      /** @type {Map<string, string> | null} */
      let realByKey = null;
      if (scannedRealPaths && scannedRealPaths.size > 0) {
        realByKey = new Map();
        for (const [shown, real] of scannedRealPaths) {
          const key = normalizePathKey(shown);
          if (key) realByKey.set(key, real);
        }
      }
      const kept = videos.filter((video) => {
        const key = pathKey(video.path);
        const nextReal = realByKey?.get(key);
        const realKey = pathKey(nextReal ?? video.path);
        const ownerKey = realPathOwners.get(realKey);
        if (ownerKey && ownerKey !== key) return false;
        realPathOwners.set(realKey, key);
        return true;
      });
      for (const video of kept) {
        const key = pathKey(video.path);
        knownPaths.set(key, video.path);
        idsByPath.set(key, video.id);
        identitiesByPath.set(key, video.fileIdentity);
        const previousReal = realPathsByPath.get(key);
        const nextReal = realByKey?.get(key);
        const previousRealKey = previousReal ? pathKey(previousReal) : key;
        const nextRealKey = pathKey(nextReal ?? video.path);
        if (previousRealKey !== nextRealKey && realPathOwners.get(previousRealKey) === key) {
          realPathOwners.delete(previousRealKey);
        }
        if (nextReal && nextRealKey !== key) realPathsByPath.set(key, nextReal);
        else realPathsByPath.delete(key);
      }
      return kept;
    },
    forget,
    /**
     * After a walk of `dirPath`: forgets the videos under it the walk did not list, such as cached
     * rows shown before the walk (ADR-0008) whose files are gone.
     * @param {string} dirPath
     * @param {boolean} includeSubfolders
     * @param {Set<string>} listedPaths
     * @param {string[]} [offlineFolders] folders the walk could not list: their videos stay known
     * @param {string[]} [incompleteFolders] folders listed with files that could not be read: their own
     *   videos stay known, since an unread file is not a missing one
     */
    forgetUnlisted(dirPath, includeSubfolders, listedPaths, offlineFolders = [], incompleteFolders = []) {
      /** @type {Set<string>} */
      const listedKeys = new Set();
      for (const listedPath of listedPaths) {
        const key = normalizePathKey(listedPath);
        if (key) listedKeys.add(key);
      }
      for (const [key, videoPath] of [...knownPaths.entries()]) {
        if (listedKeys.has(key)) continue;
        const folder = path.dirname(videoPath);
        if (offlineFolders.some((offline) => isSameFolderSync(folder, offline) || isFolderInsideSync(folder, offline))) continue;
        if (incompleteFolders.some((incomplete) => isSameFolderSync(folder, incomplete))) continue;
        if (isSameFolderSync(folder, dirPath) || (includeSubfolders && isFolderInsideSync(folder, dirPath))) forget(videoPath);
      }
    },
    /** @param {string} filePath */
    isKnownPath: (filePath) => {
      const key = normalizePathKey(filePath);
      return key !== '' && knownPaths.has(key);
    },
    knownPathCount: () => knownPaths.size,
    /** @param {string} filePath */
    idFor: (filePath) => {
      const key = normalizePathKey(filePath);
      return key ? idsByPath.get(key) : undefined;
    },
    /** @param {string} filePath */
    identityFor: (filePath) => {
      const key = normalizePathKey(filePath);
      return key ? identitiesByPath.get(key) : undefined;
    },
    /**
     * The file itself for a video reached through a link, else undefined.
     * @param {string} filePath
     */
    scannedRealPathFor: (filePath) => {
      const key = normalizePathKey(filePath);
      return key ? realPathsByPath.get(key) : undefined;
    },
  };
}

module.exports = { createLibraryRegistry };
