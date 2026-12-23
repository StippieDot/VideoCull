// @ts-check
const path = require('path');
const { processingPause } = require('./processing-pause');

/**
 * One scheduler for every per-file processing step (thumbnails, metadata, fingerprints, bursts, sound,
 * full hashing). It holds the caps, and hands a free slot to the first queued item that can run: one
 * whose storage device has room and is not being played from. A queued item on a busy hard disk never
 * holds a slot, so work on other drives goes ahead.
 *
 * @typedef {{ key: string, cap: number }} DeviceSlot
 * @typedef {{
 *   pending: any[],
 *   running: number,
 *   getPath: (item: any) => string,
 *   isCancelled: () => boolean,
 *   work: (item: any) => Promise<unknown>,
 *   error: unknown,
 *   resolve: () => void,
 *   reject: (error: unknown) => void,
 * }} SchedulerRun
 */

const DEFAULT_AGGREGATE_CAP = 3;

/** @param {string} filePath */
function rootOf(filePath) {
  return path.parse(path.resolve(filePath)).root.toUpperCase();
}

/**
 * @param {{
 *   deviceOf?: (filePath: string) => DeviceSlot,
 *   isHeld?: (filePath: string) => boolean,
 *   isPaused?: () => boolean,
 *   holdRecheckMs?: number,
 * }} [options]
 */
function createProcessingScheduler(options = {}) {
  let deviceOf = options.deviceOf ?? ((filePath) => ({ key: rootOf(filePath), cap: Infinity }));
  let isHeld = options.isHeld ?? (() => false);
  const isPaused = options.isPaused ?? (() => false);
  const holdRecheckMs = options.holdRecheckMs ?? 250;
  let aggregateCap = DEFAULT_AGGREGATE_CAP;
  let active = 0;
  /** @type {Map<string, number>} */
  const activeByDevice = new Map();
  /** @type {SchedulerRun[]} */
  const runs = [];
  /** @type {ReturnType<typeof setTimeout> | null} */
  let recheckTimer = null;
  let pumping = false;
  // Where the next pass starts, so a freed slot goes to the next pipeline in turn.
  let nextRun = 0;
  let pumpAgain = false;

  /** @param {SchedulerRun} run */
  function settleIfDone(run) {
    if (run.pending.length > 0 || run.running > 0) return;
    const index = runs.indexOf(run);
    if (index < 0) return;
    runs.splice(index, 1);
    if (run.error !== undefined) run.reject(run.error);
    else run.resolve();
  }

  /**
   * @param {SchedulerRun} run
   * @param {any} item
   * @param {DeviceSlot} device
   */
  function start(run, item, device) {
    active += 1;
    activeByDevice.set(device.key, (activeByDevice.get(device.key) ?? 0) + 1);
    run.running += 1;
    // The slot is given back only when `work` settles, which for FFmpeg steps is after the process exits.
    Promise.resolve()
      .then(() => run.work(item))
      .catch((error) => {
        if (run.error === undefined) run.error = error;
      })
      .finally(() => {
        active -= 1;
        const left = (activeByDevice.get(device.key) ?? 1) - 1;
        if (left > 0) activeByDevice.set(device.key, left);
        else activeByDevice.delete(device.key);
        run.running -= 1;
        pump();
      });
  }

  /** @param {SchedulerRun} run */
  function takeRunnable(run) {
    let held = false;
    // Drive letters found unavailable in this pass: with thousands of files queued on one busy drive,
    // asking again for each of them would keep the main process busy during playback.
    /** @type {Set<string>} */
    const unavailable = new Set();
    for (let index = 0; index < run.pending.length; index += 1) {
      const filePath = run.getPath(run.pending[index]);
      const drive = /^[A-Za-z]:/.exec(filePath)?.[0];
      if (drive && unavailable.has(drive)) continue;
      if (isHeld(filePath)) {
        held = true;
      } else {
        const device = deviceOf(filePath);
        if ((activeByDevice.get(device.key) ?? 0) < device.cap) {
          return { item: run.pending.splice(index, 1)[0], device, held };
        }
      }
      if (drive) unavailable.add(drive);
    }
    return { item: undefined, device: null, held };
  }

  function pump() {
    if (pumping) {
      pumpAgain = true;
      return;
    }
    pumping = true;
    try {
      do {
        pumpAgain = false;
        // A cancelled or failed run drops what it has not started at once.
        for (const run of [...runs]) {
          if (run.error !== undefined || run.isCancelled()) run.pending = [];
          settleIfDone(run);
        }
        if (isPaused()) continue;
        let heldSomewhere = false;
        let started = true;
        // One item per run per pass, so a long queue does not starve one started after it.
        while (started && active < aggregateCap) {
          started = false;
          const count = runs.length;
          for (let offset = 0; offset < count && active < aggregateCap; offset += 1) {
            const index = (nextRun + offset) % count;
            const run = runs[index];
            const { item, device, held } = takeRunnable(run);
            heldSomewhere ||= held;
            if (device) {
              start(run, item, device);
              started = true;
              nextRun = index + 1;
            }
          }
        }
        // Playback holds end by time, not by an event, so look again shortly.
        if (heldSomewhere && !recheckTimer) {
          recheckTimer = setTimeout(() => {
            recheckTimer = null;
            pump();
          }, holdRecheckMs);
        }
      } while (pumpAgain);
    } finally {
      pumping = false;
    }
  }

  /**
   * Runs `work` once for every item, as slots allow. Resolves when all have finished; rejects with the
   * first error `work` throws, after dropping the items not started and waiting for those running.
   * `cap` sets the shared cap for every pipeline; omit it to keep the current one.
   * @template T
   * @param {T[]} items
   * @param {{ getPath: (item: T) => string, work: (item: T) => Promise<unknown>, isCancelled?: () => boolean, cap?: number }} runOptions
   * @returns {Promise<void>}
   */
  function runQueue(items, { getPath, work, isCancelled = () => false, cap }) {
    if (cap !== undefined && Number.isFinite(cap)) aggregateCap = Math.max(1, Math.floor(cap));
    return new Promise((resolve, reject) => {
      runs.push({ pending: [...items], running: 0, getPath, work, isCancelled, error: undefined, resolve, reject });
      pump();
    });
  }

  /**
   * One slot for a step that is not a queue, such as hashing one file. Resolves with a release function,
   * or null when cancelled before a slot was free.
   * @param {string} filePath
   * @param {() => boolean} [isCancelled]
   * @returns {Promise<(() => void) | null>}
   */
  function acquire(filePath, isCancelled = () => false) {
    return new Promise((resolveAcquire, rejectAcquire) => {
      let granted = false;
      runQueue([filePath], {
        getPath: (item) => item,
        isCancelled,
        work: () => new Promise((release) => {
          granted = true;
          let released = false;
          resolveAcquire(() => {
            if (released) return;
            released = true;
            release(undefined);
          });
        }),
      }).then(() => {
        if (!granted) resolveAcquire(null);
      }, rejectAcquire);
    });
  }

  return {
    runQueue,
    acquire,
    /** Look again at what can run: after a cancel, a resume or a change of caps. */
    wake: pump,
    /** @param {{ deviceOf?: (filePath: string) => DeviceSlot, isHeld?: (filePath: string) => boolean }} hooks */
    configure(hooks) {
      if (hooks.deviceOf) deviceOf = hooks.deviceOf;
      if (hooks.isHeld) isHeld = hooks.isHeld;
      pump();
    },
    stats: () => ({ active, aggregateCap, byDevice: Object.fromEntries(activeByDevice), queued: runs.reduce((sum, run) => sum + run.pending.length, 0) }),
  };
}

const processingScheduler = createProcessingScheduler({ isPaused: () => processingPause.pauseRequested });
processingPause.subscribe(() => processingScheduler.wake());

module.exports = { createProcessingScheduler, processingScheduler };
