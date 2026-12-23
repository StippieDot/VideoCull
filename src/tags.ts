import type { TagDefinition, Video } from './types';

// Tag rules shared by the store and the UI. The vocabulary (names and colours) lives in settings; each
// folder cache keeps a copy of the definitions its videos use, which may be stale or from another profile.

export const TAG_COLORS = ['#e5484d', '#f76b15', '#ffc53d', '#46a758', '#12a594', '#0090ff', '#8e4ec6', '#d6409f', '#8d8d8d'] as const;
const TAG_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TAG_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
export const MAX_TAG_NAME_LENGTH = 100;
/** In the tag filter, instead of tag IDs: videos without tags. Never a tag's ID, which start with `tag-`. */
export const UNTAGGED_FILTER = 'untagged';
/** The first tags in the list have a key (Shift+1 to Shift+9) and are always offered where videos are tagged. */
export const TAG_SLOT_COUNT = 9;

export function createTagId(): string {
  return `tag-${crypto.randomUUID()}`;
}

export function nextTagColor(vocabulary: readonly TagDefinition[]): string {
  return TAG_COLORS[vocabulary.length % TAG_COLORS.length];
}

function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
}

export function findTagByName(vocabulary: readonly TagDefinition[], name: string): TagDefinition | undefined {
  return vocabulary.find((tag) => sameName(tag.name, name.trim()));
}

/** Settings values from disk, dropping anything malformed and any tag that was deleted. */
export function normalizeTagVocabulary(raw: unknown, tombstones: readonly string[]): TagDefinition[] {
  if (!Array.isArray(raw)) return [];
  const deleted = new Set(tombstones);
  const byId = new Map<string, TagDefinition>();
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, name, color } = value as Record<string, unknown>;
    if (typeof id !== 'string' || !TAG_ID_PATTERN.test(id) || deleted.has(id)) continue;
    if (typeof name !== 'string' || !name.trim() || typeof color !== 'string' || !TAG_COLOR_PATTERN.test(color)) continue;
    byId.set(id, { id, name: name.trim().slice(0, MAX_TAG_NAME_LENGTH), color });
  }
  return Array.from(byId.values());
}

export function normalizeTagTombstones(raw: unknown): string[] {
  return Array.isArray(raw) ? Array.from(new Set(raw.filter((id): id is string => typeof id === 'string' && TAG_ID_PATTERN.test(id)))) : [];
}

/** Merged-away tag → the tag that replaced it. Only deleted tags can have been merged away. */
export function normalizeTagMerges(raw: unknown, tombstones: readonly string[]): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const deleted = new Set(tombstones);
  return Object.fromEntries(Object.entries(raw).filter(([from, into]) => (
    deleted.has(from) && typeof into === 'string' && TAG_ID_PATTERN.test(into)
  )));
}

/** The tag whose key (Shift+1 to Shift+9) was pressed. Reads the physical key, as Shift+1 types `!` or another character. */
export function tagForKey(event: KeyboardEvent, vocabulary: readonly TagDefinition[]): TagDefinition | undefined {
  if (!event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return undefined;
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  return digit ? vocabulary[Number(digit) - 1] : undefined;
}

export type TagState = 'all' | 'some' | 'none';

/** How many of the videos carry each tag. */
export function countTags(videos: Iterable<Pick<Video, 'tags'>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const video of videos) {
    for (const tag of video.tags ?? []) counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
  }
  return counts;
}

export function tagStateOf(count: number | undefined, total: number): TagState {
  return !count ? 'none' : count >= total ? 'all' : 'some';
}

/** The tags to offer for some videos without searching: the ones with a key, then any others the videos carry. */
export function quickTags(vocabulary: readonly TagDefinition[], counts: ReadonlyMap<string, number>): TagDefinition[] {
  return vocabulary.filter((tag, index) => index < TAG_SLOT_COUNT || counts.has(tag.id));
}

/** Tags containing the text, those starting with it first, otherwise in list order. */
export function searchTags(vocabulary: readonly TagDefinition[], query: string): TagDefinition[] {
  const text = query.trim().toLowerCase();
  const matches = vocabulary.filter((tag) => tag.name.toLowerCase().includes(text));
  const starts = (tag: TagDefinition) => tag.name.toLowerCase().startsWith(text);
  return [...matches.filter(starts), ...matches.filter((tag) => !starts(tag))];
}

/** The vocabulary with one tag at another place. */
export function moveTagTo(vocabulary: readonly TagDefinition[], tagId: string, index: number): TagDefinition[] {
  const tag = vocabulary.find((item) => item.id === tagId);
  if (!tag) return [...vocabulary];
  const others = vocabulary.filter((item) => item.id !== tagId);
  return [...others.slice(0, index), tag, ...others.slice(index)];
}

/** The video's tags that are in the vocabulary, with the vocabulary's name and colour. */
export function visibleTags(video: Pick<Video, 'tags'>, vocabularyById: ReadonlyMap<string, TagDefinition>): TagDefinition[] {
  const result: TagDefinition[] = [];
  for (const tag of video.tags ?? []) {
    const known = vocabularyById.get(tag.id);
    if (known) result.push(known);
  }
  return result;
}

/**
 * The video's tags after adding or removing one. Tags found in the folder but not (yet) in the vocabulary are
 * kept as they are, so an edit never deletes a tag the person has not been offered back yet.
 */
export function withTag(video: Pick<Video, 'tags'>, tag: TagDefinition, add: boolean, vocabularyById: ReadonlyMap<string, TagDefinition>): TagDefinition[] {
  const others = (video.tags ?? [])
    .filter((existing) => existing.id !== tag.id)
    .map((existing) => vocabularyById.get(existing.id) ?? existing);
  return (add ? [...others, tag] : others).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export interface FolderTagReconciliation {
  /** Definitions found on videos that are neither in the vocabulary nor deleted: offered back, never added silently. */
  unknown: TagDefinition[];
  /** Videos still carrying a deleted tag, with the tags they should have: a merged tag is replaced, others are removed. */
  withDeletedTags: Array<{ videoId: string; tags: TagDefinition[] }>;
}

/** What loading folders means for the tag vocabulary. Pure: the caller applies and saves the result. */
export function reconcileFolderTags(
  videos: readonly Video[],
  vocabulary: readonly TagDefinition[],
  tombstones: readonly string[],
  merges: Readonly<Record<string, string>> = {},
): FolderTagReconciliation {
  const known = new Map(vocabulary.map((tag) => [tag.id, tag]));
  const deleted = new Set(tombstones);
  const unknown = new Map<string, TagDefinition>();
  const withDeletedTags: FolderTagReconciliation['withDeletedTags'] = [];
  for (const video of videos) {
    const tags = video.tags;
    if (!tags || tags.length === 0) continue;
    if (tags.some((tag) => deleted.has(tag.id))) {
      const kept = tags.filter((tag) => !deleted.has(tag.id));
      const replacements = tags.flatMap((tag) => (deleted.has(tag.id) ? known.get(merges[tag.id]) ?? [] : []));
      withDeletedTags.push({
        videoId: video.id,
        tags: replacements.reduce((result, tag) => withTag({ tags: result }, tag, true, known), kept),
      });
    }
    for (const tag of tags) {
      if (!known.has(tag.id) && !deleted.has(tag.id) && !unknown.has(tag.id)) unknown.set(tag.id, tag);
    }
  }
  return { unknown: Array.from(unknown.values()), withDeletedTags };
}

/**
 * Adds found tags to the vocabulary. A found tag whose name is taken by another tag is added as "name (2)";
 * `renamed` lists those so the person can choose to merge them instead.
 */
export function restoreFoundTags(vocabulary: readonly TagDefinition[], found: readonly TagDefinition[]): { vocabulary: TagDefinition[]; renamed: Array<{ found: TagDefinition; existing: TagDefinition }> } {
  const next = [...vocabulary];
  const renamed: Array<{ found: TagDefinition; existing: TagDefinition }> = [];
  for (const tag of found) {
    if (next.some((existing) => existing.id === tag.id)) continue;
    const existing = findTagByName(next, tag.name);
    if (!existing) {
      next.push(tag);
      continue;
    }
    let suffix = 2;
    while (findTagByName(next, `${tag.name} (${suffix})`)) suffix += 1;
    const restored = { ...tag, name: `${tag.name} (${suffix})` };
    next.push(restored);
    renamed.push({ found: restored, existing });
  }
  return { vocabulary: next, renamed };
}

/** Videos matching every chosen tag, or having none for the untagged filter; no chosen tag matches every video. */
export function matchesTagFilter(video: Pick<Video, 'tags'>, tagIds: readonly string[]): boolean {
  if (tagIds.length === 0) return true;
  if (tagIds.includes(UNTAGGED_FILTER)) return !video.tags?.length;
  const own = new Set((video.tags ?? []).map((tag) => tag.id));
  return tagIds.every((id) => own.has(id));
}
