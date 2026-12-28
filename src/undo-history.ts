import type { UndoEntry, Video, VideoReviewChanges, VideoStatus } from './types';
import { t } from './i18n';

export type ReviewEdit = { videoId: string; values: VideoReviewChanges };
type ReviewField = keyof VideoReviewChanges;

const REVIEW_FIELDS: ReviewField[] = ['status', 'rating', 'favorite', 'bookmarks', 'tags'];

// Getters so the labels follow the current language.
export const STATUS_LABELS: Record<VideoStatus, string> = {
  get keep() { return t('logic.statusKeep'); },
  get delete() { return t('logic.statusDelete'); },
  get skipped() { return t('logic.statusSkip'); },
  get pending() { return t('logic.statusResetToPending'); },
};

export function reviewFieldsOf(values: VideoReviewChanges): ReviewField[] {
  return REVIEW_FIELDS.filter((field) => field in values);
}

/** The video's current value; a video without bookmarks or tags has an empty list, so undo restores one. */
function currentValue(video: Video, field: ReviewField) {
  if (field === 'bookmarks') return video.bookmarks ?? [];
  if (field === 'tags') return video.tags ?? [];
  return video[field];
}

// Tags compare by ID: the same tags under a newer name or colour are no change.
const comparable = (item: unknown) => (item && typeof item === 'object' && 'id' in item ? (item as { id: unknown }).id : item);

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, index) => comparable(item) === comparable(b[index]));
  return a === b;
}

function pick(source: Partial<Record<ReviewField, unknown>>, fields: ReviewField[]): VideoReviewChanges {
  return Object.fromEntries(fields.map((field) => [field, source[field]])) as VideoReviewChanges;
}

/**
 * The edit as one history entry labelled "<action> · <filename or count>", leaving out videos it
 * would not change; null when it changes nothing, so no-op clicks never fill the history.
 */
export function buildUndoEntry(videos: Video[], action: string, edits: ReviewEdit[]): UndoEntry | null {
  const videosById = new Map(videos.map((video) => [video.id, video]));
  const changes: UndoEntry['changes'] = [];
  for (const { videoId, values } of edits) {
    const video = videosById.get(videoId);
    if (!video) continue;
    const fields = reviewFieldsOf(values).filter((field) => !sameValue(currentValue(video, field), values[field]));
    if (fields.length === 0) continue;
    const before = Object.fromEntries(fields.map((field) => [field, currentValue(video, field)]));
    changes.push({ videoId, before: pick(before, fields), after: pick(values, fields) });
  }
  if (changes.length === 0) return null;
  const subject = changes.length === 1 ? videosById.get(changes[0].videoId)?.filename ?? t('logic.undoSubjectOne') : t('logic.undoSubjectOther', { count: changes.length });
  return { label: `${action} · ${subject}`, changes };
}

/** The edits that put every video of the entry back to its `before` (undo) or `after` (redo) values. */
export function editsFor(entry: UndoEntry, side: 'before' | 'after'): ReviewEdit[] {
  return entry.changes.map((change) => ({ videoId: change.videoId, values: change[side] }));
}
