import type { ToastInput, ToastKind, Video, VideoReviewChanges, VideoReviewUpdate } from './types';
import { isFolderInside } from './utils';
import { t } from './i18n';

const SAVE_RETRY_DELAY_MS = 750;
const MAX_SAVE_RETRY_ATTEMPTS = 3;

export type ReviewStateField = keyof VideoReviewChanges;

type RetryQueueEntry = {
  update: VideoReviewUpdate;
  field: ReviewStateField;
  token: number;
};

type RetryState = {
  attempts: number;
  queueByField: Map<string, RetryQueueEntry>;
  timer: ReturnType<typeof setTimeout> | null;
  flushInFlight: boolean;
};

export type NotifyFn = (toast: ToastInput | string, kind?: ToastKind) => void;
let notifyHandler: NotifyFn | null = null;

export function setReviewPersistenceNotifier(fn: NotifyFn): void {
  notifyHandler = fn;
}

function notify(toast: ToastInput | string, kind?: ToastKind) {
  notifyHandler?.(toast, kind);
}

export function isPathInsideRoot(filePath: string, rootPath: string): boolean {
  return isFolderInside(filePath, rootPath);
}

export function findRootForVideo(video: Video, directories: string[], fallback: string | null): string | null {
  const root = directories.find((dir) => isPathInsideRoot(video.path, dir));
  return root ?? fallback;
}

export function folderLabel(pathValue: string | null | undefined): string {
  if (!pathValue) return t('reviewSave.folderFallback');
  const parts = pathValue.split(/[/\\]/).filter(Boolean);
  return parts.slice(-1)[0] || pathValue;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

const retryStatesByDirectory = new Map<string, RetryState>();
const reviewSavesByDirectory = new Map<string, Promise<boolean>>();
// Highest request token already saved per `${directory}\0${videoId}:${field}`; older retries must not overwrite it.
const savedTokenByDirectoryKey = new Map<string, number>();
// Whole request chains (save plus its failure handling), so a quit flush sees retries queued by late failures.
const pendingReviewRequests = new Set<Promise<unknown>>();
let retryTokenCounter = 0;
let finalReviewSave: Promise<number> | null = null;
// Videos whose latest change was given up on (retries ran out). Cleared by the next successful save of the video.
const droppedVideoIds = new Set<string>();

function markSaved(updates: VideoReviewUpdate[]) {
  for (const update of updates) droppedVideoIds.delete(update.id);
}

function markDropped(updates: VideoReviewUpdate[]) {
  for (const update of updates) droppedVideoIds.add(update.id);
}

export function hasPendingReviewSaves(): boolean {
  return Boolean(finalReviewSave || pendingReviewRequests.size > 0 || retryStatesByDirectory.size > 0 || reviewSavesByDirectory.size > 0);
}

function getElectronAPI() {
  return typeof window === 'undefined' ? undefined : window.electronAPI;
}

function saveReviewStateInOrder(directory: string, updates: VideoReviewUpdate[]): Promise<boolean> {
  const previous = reviewSavesByDirectory.get(directory);
  const write = () => getElectronAPI()?.saveReviewState(directory, updates) ?? Promise.resolve(false);
  // A slow retry must finish before a newer decision for the same folder can be written.
  const save = previous ? previous.catch(() => {}).then(write) : write();
  reviewSavesByDirectory.set(directory, save);
  const remove = () => {
    if (reviewSavesByDirectory.get(directory) === save) reviewSavesByDirectory.delete(directory);
  };
  void save.then(remove, remove);
  return save;
}

function nextRetryToken() {
  retryTokenCounter += 1;
  return retryTokenCounter;
}

function getRetryState(directory: string) {
  let state = retryStatesByDirectory.get(directory);
  if (!state) {
    state = {
      attempts: 0,
      queueByField: new Map<string, RetryQueueEntry>(),
      timer: null,
      flushInFlight: false,
    };
    retryStatesByDirectory.set(directory, state);
  }
  return state;
}

function resetRetryQueue(directory: string) {
  const state = retryStatesByDirectory.get(directory);
  if (state?.timer) clearTimeout(state.timer);
  retryStatesByDirectory.delete(directory);
}

function mergeQueuedUpdates(state: RetryState): VideoReviewUpdate[] {
  const updatesByVideoId = new Map<string, VideoReviewUpdate>();
  for (const { update } of state.queueByField.values()) {
    const existing = updatesByVideoId.get(update.id);
    updatesByVideoId.set(update.id, existing
      ? { ...existing, changes: { ...existing.changes, ...update.changes } }
      : update);
  }
  return Array.from(updatesByVideoId.values());
}

async function saveQueuedUpdatesOnce(directory: string, updates: VideoReviewUpdate[]): Promise<number> {
  let saved = false;
  try {
    saved = await saveReviewStateInOrder(directory, updates);
  } catch (err) {
    console.error('[store] Final saveReviewState before dropping the retry queue failed', err);
  }
  if (saved) {
    markSaved(updates);
    return 0;
  }
  markDropped(updates);
  notify({
    title: t('reviewSave.decisionsNotSavedTitle'),
    detail: t(updates.length === 1 ? 'reviewSave.decisionsNotSavedDetailOne' : 'reviewSave.decisionsNotSavedDetailOther', { count: updates.length, folder: folderLabel(directory) }),
    kind: 'error',
    dedupeKey: `save-exhausted:${directory}`,
  });
  return updates.length;
}

/**
 * Drops every retry queue, but only after one last save of what it still holds, so a folder switch
 * or a quit does not lose decisions silently. Resolves with the number of changes left unsaved.
 */
export function resetAllRetryQueues(): Promise<number> {
  if (finalReviewSave) return finalReviewSave;
  for (const state of retryStatesByDirectory.values()) {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
  }
  finalReviewSave = (async () => {
    let unsaved = 0;
    do {
      // Include initial writes (and their failure handling) and retries in flight before taking the final snapshot.
      while (reviewSavesByDirectory.size > 0 || pendingReviewRequests.size > 0) {
        await Promise.allSettled([...reviewSavesByDirectory.values(), ...pendingReviewRequests]);
      }
      const saves = Array.from(retryStatesByDirectory, ([directory, state]) => {
        const updates = mergeQueuedUpdates(state);
        resetRetryQueue(directory);
        return updates.length > 0 ? saveQueuedUpdatesOnce(directory, updates) : Promise.resolve(0);
      });
      const counts = await Promise.all(saves);
      unsaved += counts.reduce((sum, count) => sum + count, 0);
    } while (reviewSavesByDirectory.size > 0 || pendingReviewRequests.size > 0 || retryStatesByDirectory.size > 0);
    savedTokenByDirectoryKey.clear();
    return unsaved;
  })().finally(() => { finalReviewSave = null; });
  return finalReviewSave;
}

function retryKey(videoId: string, field: ReviewStateField) {
  return `${videoId}:${field}`;
}

function acknowledgeSavedTokens(directory: string, savedTokenByKey: Map<string, number>) {
  for (const [key, token] of savedTokenByKey) {
    const savedKey = `${directory}\0${key}`;
    if ((savedTokenByDirectoryKey.get(savedKey) ?? 0) < token) savedTokenByDirectoryKey.set(savedKey, token);
  }
  const state = retryStatesByDirectory.get(directory);
  if (!state || savedTokenByKey.size === 0 || state.queueByField.size === 0) return;

  const nextQueue = new Map(state.queueByField);
  for (const [key, savedToken] of savedTokenByKey) {
    const queued = nextQueue.get(key);
    if (!queued) continue;

    // Only clear the queue entry if the queued version is not newer.
    if (queued.token <= savedToken) {
      nextQueue.delete(key);
    }
  }
  state.queueByField = nextQueue;

  if (state.queueByField.size === 0 && !state.flushInFlight) {
    resetRetryQueue(directory);
  }
}

function scheduleRetryFlush(directory: string) {
  if (finalReviewSave) return;
  const state = retryStatesByDirectory.get(directory);
  if (!state || state.queueByField.size === 0 || state.timer || state.flushInFlight) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    flushRetryQueue(directory);
  }, SAVE_RETRY_DELAY_MS);
}

function enqueueRetryUpdates(directory: string, updates: VideoReviewUpdate[], token: number) {
  if (updates.length === 0) return;

  const state = getRetryState(directory);
  const nextQueue = new Map(state.queueByField);
  for (const update of updates) {
    for (const field of Object.keys(update.changes) as ReviewStateField[]) {
      const key = retryKey(update.id, field);
      if ((savedTokenByDirectoryKey.get(`${directory}\0${key}`) ?? 0) > token) continue;
      const existing = nextQueue.get(key);
      if (!existing || existing.token <= token) {
        nextQueue.set(key, {
          update: { id: update.id, path: update.path, changes: { [field]: update.changes[field] } },
          field,
          token,
        });
      }
    }
  }
  state.queueByField = nextQueue;
  scheduleRetryFlush(directory);
}

function flushRetryQueue(directory: string) {
  const state = retryStatesByDirectory.get(directory);
  if (!state || state.queueByField.size === 0 || !getElectronAPI() || state.flushInFlight) return;
  const pendingSave = reviewSavesByDirectory.get(directory);
  if (pendingSave) {
    // Wait for acknowledgements before choosing which queued fields still need a retry.
    void pendingSave.then(() => scheduleRetryFlush(directory), () => scheduleRetryFlush(directory));
    return;
  }

  const retryEntries = Array.from(state.queueByField.entries());
  const updatesByVideoId = new Map<string, VideoReviewUpdate>();
  const sentTokenByKey = new Map<string, number>();
  for (const [key, entry] of retryEntries) {
    const existing = updatesByVideoId.get(entry.update.id);
    updatesByVideoId.set(entry.update.id, existing
      ? { ...existing, changes: { ...existing.changes, ...entry.update.changes } }
      : entry.update);
    sentTokenByKey.set(key, entry.token);
  }
  const retryPayload = Array.from(updatesByVideoId.values());
  state.flushInFlight = true;

  void saveReviewStateInOrder(directory, retryPayload)
    .then((ok) => {
      if (retryStatesByDirectory.get(directory) !== state) return;
      state.flushInFlight = false;

      if (state.queueByField.size === 0) {
        resetRetryQueue(directory);
        return;
      }

      if (ok) {
        state.attempts = 0;
        markSaved(retryPayload);
        acknowledgeSavedTokens(directory, sentTokenByKey);
        if (retryStatesByDirectory.get(directory)?.queueByField.size) {
          scheduleRetryFlush(directory);
        }
        return;
      }

      state.attempts += 1;
      if (state.attempts >= MAX_SAVE_RETRY_ATTEMPTS) {
        console.error('[store] saveReviewState retry exhausted', {
          attempts: state.attempts,
          count: retryPayload.length,
        });
        markDropped(retryPayload);
        notify({
          title: t('reviewSave.decisionsNotSavedTitle'),
          detail: t(retryPayload.length === 1 ? 'reviewSave.decisionsNotSavedDetailOne' : 'reviewSave.decisionsNotSavedDetailOther', { count: retryPayload.length, folder: folderLabel(directory) }),
          kind: 'error',
          dedupeKey: `save-exhausted:${directory}`,
        });
        resetRetryQueue(directory);
        return;
      }

      console.warn('[store] saveReviewState retry scheduled after false result', {
        attempt: state.attempts,
        count: retryPayload.length,
      });
      if (state.attempts === 1) {
        notify({
          title: t('reviewSave.savingDecisionsDelayedTitle'),
          detail: t(retryPayload.length === 1 ? 'reviewSave.retryingDecisionsDetailOne' : 'reviewSave.retryingDecisionsDetailOther', { count: retryPayload.length, folder: folderLabel(directory) }),
          kind: 'warning',
          dedupeKey: `save-delayed:${directory}`,
        });
      }
      scheduleRetryFlush(directory);
    })
    .catch((err) => {
      if (retryStatesByDirectory.get(directory) !== state) return;
      state.flushInFlight = false;

      if (state.queueByField.size === 0) {
        resetRetryQueue(directory);
        return;
      }

      state.attempts += 1;
      if (state.attempts >= MAX_SAVE_RETRY_ATTEMPTS) {
        console.error('[store] saveReviewState retry failed permanently', err);
        markDropped(retryPayload);
        notify({
          title: t('reviewSave.decisionsNotSavedTitle'),
          detail: t(retryPayload.length === 1 ? 'reviewSave.decisionsNotSavedDetailOne' : 'reviewSave.decisionsNotSavedDetailOther', { count: retryPayload.length, folder: folderLabel(directory) }),
          kind: 'error',
          dedupeKey: `save-exhausted:${directory}`,
        });
        resetRetryQueue(directory);
        return;
      }

      console.warn('[store] saveReviewState retry scheduled after error', {
        attempt: state.attempts,
        count: retryPayload.length,
      });
      if (state.attempts === 1) {
        notify({
          title: t('reviewSave.savingDecisionsDelayedTitle'),
          detail: t(retryPayload.length === 1 ? 'reviewSave.retryingDecisionsDetailOne' : 'reviewSave.retryingDecisionsDetailOther', { count: retryPayload.length, folder: folderLabel(directory) }),
          kind: 'warning',
          dedupeKey: `save-delayed:${directory}`,
        });
      }
      scheduleRetryFlush(directory);
    });
}

export function persistReviewState(
  directory: string | null,
  directories: string[],
  videos: Video[],
  fields: ReviewStateField[],
): void {
  if (!getElectronAPI() || videos.length === 0) return;

  const updatesByRoot = new Map<string, VideoReviewUpdate[]>();
  for (const video of videos) {
    const root = findRootForVideo(video, directories, directory);
    if (!root) continue;
    const list = updatesByRoot.get(root) ?? [];
    list.push({
      id: video.id,
      path: video.path,
      changes: Object.fromEntries(fields.map((field) => [field, video[field]])) as VideoReviewChanges,
    });
    updatesByRoot.set(root, list);
  }

  for (const [root, rootUpdates] of updatesByRoot) {
    const requestToken = nextRetryToken();

    const request = saveReviewStateInOrder(root, rootUpdates)
      .then((ok) => {
        if (ok) {
          markSaved(rootUpdates);
          const retryState = retryStatesByDirectory.get(root);
          const queueSizeBeforeAck = retryState?.queueByField.size ?? 0;
          const savedTokenByKey = new Map<string, number>();
          for (const update of rootUpdates) {
            for (const field of Object.keys(update.changes) as ReviewStateField[]) {
              savedTokenByKey.set(retryKey(update.id, field), requestToken);
            }
          }
          acknowledgeSavedTokens(root, savedTokenByKey);
          const queueSizeAfterAck = retryStatesByDirectory.get(root)?.queueByField.size ?? 0;
          if (retryState && queueSizeAfterAck < queueSizeBeforeAck) {
            retryState.attempts = 0;
          }
          return;
        }

        console.warn('[store] saveReviewState returned false', { count: rootUpdates.length });
        notify({
          title: t('reviewSave.savingDecisionsDelayedTitle'),
          detail: t(rootUpdates.length === 1 ? 'reviewSave.retryingDecisionsDetailOne' : 'reviewSave.retryingDecisionsDetailOther', { count: rootUpdates.length, folder: folderLabel(root) }),
          kind: 'warning',
          dedupeKey: `save-delayed:${root}`,
        });
        enqueueRetryUpdates(root, rootUpdates, requestToken);
      })
      .catch((err) => {
        console.error('[store] saveReviewState failed', err);
        notify({
          title: t('reviewSave.savingDecisionsDelayedTitle'),
          detail: t(rootUpdates.length === 1 ? 'reviewSave.retryingDecisionsDetailOne' : 'reviewSave.retryingDecisionsDetailOther', { count: rootUpdates.length, folder: folderLabel(root) }),
          kind: 'warning',
          dedupeKey: `save-delayed:${root}`,
        });
        enqueueRetryUpdates(root, rootUpdates, requestToken);
      });
    pendingReviewRequests.add(request);
    const forget = () => pendingReviewRequests.delete(request);
    void request.then(forget, forget);
  }
}

function hasQueuedRetryFor(videoIds: ReadonlySet<string>): boolean {
  for (const state of retryStatesByDirectory.values()) {
    for (const entry of state.queueByField.values()) {
      if (videoIds.has(entry.update.id)) return true;
    }
  }
  return false;
}

/**
 * Waits until no save for these videos is in flight or queued for a retry. `ok` is false when the latest
 * change of any of them was given up on: an empty queue alone does not mean the change reached the cache.
 * Callers that rename, move or bulk-edit these videos must check it before they go on.
 */
export async function settleReviewSaves(videoIds: Iterable<string>): Promise<{ ok: boolean }> {
  const ids = new Set(videoIds);
  for (;;) {
    if (reviewSavesByDirectory.size > 0 || pendingReviewRequests.size > 0) {
      await Promise.allSettled([...reviewSavesByDirectory.values(), ...pendingReviewRequests]);
    } else if (finalReviewSave) {
      await finalReviewSave;
    } else if (hasQueuedRetryFor(ids)) {
      // shortcut: polls while a retry for these videos waits for its timer; switch to a settle event if this
      // ever runs often enough for the poll to matter.
      await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY_DELAY_MS / 5));
    } else {
      break;
    }
  }
  return { ok: ![...ids].some((id) => droppedVideoIds.has(id)) };
}

/**
 * Points queued retries and failure records at a video's new identity after a rename or move, so a retry
 * never writes to the old row. Call it after `settleReviewSaves` succeeded for the old IDs.
 */
export function remapVideoIds(remap: ReadonlyMap<string, { id: string; path: string }>): void {
  for (const state of retryStatesByDirectory.values()) {
    state.queueByField = new Map(Array.from(state.queueByField.values(), (entry) => {
      const target = remap.get(entry.update.id);
      const update = target ? { ...entry.update, id: target.id, path: target.path } : entry.update;
      return [retryKey(update.id, entry.field), { ...entry, update }];
    }));
  }
  for (const [key, token] of Array.from(savedTokenByDirectoryKey)) {
    const [directory, rest] = key.split('\0');
    const separator = rest.lastIndexOf(':');
    const target = remap.get(rest.slice(0, separator));
    if (!target) continue;
    savedTokenByDirectoryKey.delete(key);
    savedTokenByDirectoryKey.set(`${directory}\0${target.id}${rest.slice(separator)}`, token);
  }
  for (const [oldId, target] of remap) {
    if (droppedVideoIds.delete(oldId)) droppedVideoIds.add(target.id);
  }
}
