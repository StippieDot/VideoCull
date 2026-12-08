// @ts-check

/**
 * Which drives a video is being read from right now, so a background folder check can give way to
 * playback on slow drives (roadmap L.3). A drive counts as busy while video data was read from it in the
 * last `quietMs`; a paused video stops reading, so the check resumes without a pause signal.
 * @param {{ now?: () => number, sleep?: (ms: number) => Promise<void>, quietMs?: number, pollMs?: number }} [options]
 */
function createPlaybackActivity({
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  // shortcut: one 5 MB stream chunk can take a few seconds on a slow mount; a smaller chunk would let this shrink.
  quietMs = 5000,
  pollMs = 250,
} = {}) {
  /** @type {Map<string, number>} */
  const lastReadAt = new Map();
  /** @param {string} driveKey */
  const isBusy = (driveKey) => now() - (lastReadAt.get(driveKey) ?? -Infinity) < quietMs;

  return {
    /** @param {string} driveKey */
    noteRead(driveKey) {
      lastReadAt.set(driveKey, now());
    },
    isBusy,
    /**
     * Resolves once nothing has been played from the drive for `quietMs`.
     * @param {string} driveKey
     * @param {() => void} [assertNotCancelled] throws to stop waiting
     */
    async waitUntilQuiet(driveKey, assertNotCancelled = () => {}) {
      while (isBusy(driveKey)) {
        assertNotCancelled();
        await sleep(pollMs);
      }
    },
  };
}

module.exports = { createPlaybackActivity };
