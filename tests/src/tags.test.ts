import {
  countTags,
  findTagByName,
  matchesTagFilter,
  moveTagTo,
  normalizeTagMerges,
  normalizeTagTombstones,
  normalizeTagVocabulary,
  reconcileFolderTags,
  quickTags,
  restoreFoundTags,
  searchTags,
  tagForKey,
  UNTAGGED_FILTER,
  withTag,
} from '../../src/tags';
import type { TagDefinition } from '../../src/types';
import { makeVideo } from '../helpers/videoFactory';

const tag = (id: string, name: string, color = '#46a758'): TagDefinition => ({ id, name, color });
const byId = (tags: TagDefinition[]) => new Map(tags.map((item) => [item.id, item]));

describe('tag rules', () => {
  test('the vocabulary from disk drops malformed and deleted tags', () => {
    const raw = [
      tag('a', ' Beach '),
      tag('b', 'Gone'),
      { id: 'bad id!', name: 'X', color: '#000000' },
      { id: 'c', name: '', color: '#000000' },
      { id: 'd', name: 'Bad colour', color: 'red' },
      'junk',
    ];
    expect(normalizeTagVocabulary(raw, ['b'])).toEqual([tag('a', 'Beach')]);
    expect(normalizeTagVocabulary('nope', [])).toEqual([]);
    expect(normalizeTagTombstones(['a', 'a', 3, 'bad id!'])).toEqual(['a']);
  });

  test('names match without regard to case', () => {
    expect(findTagByName([tag('a', 'Beach')], ' beach ')?.id).toBe('a');
    expect(findTagByName([tag('a', 'Beach')], 'Beaches')).toBeUndefined();
  });

  test('adding or removing one tag keeps the others, including ones not offered back yet', () => {
    const vocabulary = [tag('a', 'Beach'), tag('b', 'Alps', '#0090ff')];
    const video = makeVideo('v', { tags: [tag('b', 'Old name'), tag('x', 'From elsewhere')] });
    expect(withTag(video, vocabulary[0], true, byId(vocabulary)).map((item) => item.name)).toEqual(['Alps', 'Beach', 'From elsewhere']);
    expect(withTag(video, vocabulary[1], false, byId(vocabulary))).toEqual([tag('x', 'From elsewhere')]);
  });

  test('loading folders finds unknown tags once and the videos that still carry deleted ones', () => {
    const videos = [
      makeVideo('v1', { tags: [tag('a', 'Beach'), tag('x', 'Found')] }),
      makeVideo('v2', { tags: [tag('x', 'Found'), tag('dead', 'Deleted')] }),
      makeVideo('v3'),
    ];
    const result = reconcileFolderTags(videos, [tag('a', 'Beach')], ['dead']);
    expect(result.unknown).toEqual([tag('x', 'Found')]);
    expect(result.withDeletedTags).toEqual([{ videoId: 'v2', tags: [tag('x', 'Found')] }]);
  });

  test('a found tag whose name is taken is restored under a new name and reported', () => {
    const existing = tag('a', 'Beach');
    const result = restoreFoundTags([existing, tag('b', 'Beach (2)')], [tag('x', 'beach'), tag('y', 'Alps'), existing]);
    expect(result.vocabulary.map((item) => item.name)).toEqual(['Beach', 'Beach (2)', 'beach (3)', 'Alps']);
    expect(result.renamed).toEqual([{ found: tag('x', 'beach (3)'), existing }]);
  });

  test('the filter needs every chosen tag', () => {
    const video = makeVideo('v', { tags: [tag('a', 'A'), tag('b', 'B')] });
    expect(matchesTagFilter(video, [])).toBe(true);
    expect(matchesTagFilter(video, ['a', 'b'])).toBe(true);
    expect(matchesTagFilter(video, ['a', 'c'])).toBe(false);
    expect(matchesTagFilter(makeVideo('v'), ['a'])).toBe(false);
  });

  test('the untagged filter keeps only videos without tags', () => {
    expect(matchesTagFilter(makeVideo('v'), [UNTAGGED_FILTER])).toBe(true);
    expect(matchesTagFilter(makeVideo('v', { tags: [tag('a', 'A')] }), [UNTAGGED_FILTER])).toBe(false);
  });

  test('a merged tag found in a folder is replaced, once, and a deleted one is removed', () => {
    const videos = [
      makeVideo('v1', { tags: [tag('old', 'Seaside'), tag('dead', 'Gone')] }),
      makeVideo('v2', { tags: [tag('a', 'Beach'), tag('old', 'Seaside')] }),
    ];
    const result = reconcileFolderTags(videos, [tag('a', 'Beach')], ['old', 'dead'], { old: 'a' });
    expect(result.withDeletedTags).toEqual([
      { videoId: 'v1', tags: [tag('a', 'Beach')] },
      { videoId: 'v2', tags: [tag('a', 'Beach')] },
    ]);
  });

  test('merges from disk are kept only for deleted tags', () => {
    expect(normalizeTagMerges({ old: 'a', alive: 'a', bad: 3 }, ['old', 'bad'])).toEqual({ old: 'a' });
    expect(normalizeTagMerges(['x'], ['x'])).toEqual({});
  });

  test('searching puts tags that start with the text first', () => {
    const vocabulary = [tag('a', 'Strandvakantie'), tag('b', 'Vakantie'), tag('c', 'Oma')];
    expect(searchTags(vocabulary, 'vak').map((item) => item.id)).toEqual(['b', 'a']);
    expect(searchTags(vocabulary, '').map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  test('tags move to the place given, in both directions', () => {
    const vocabulary = ['a', 'b', 'c'].map((id) => tag(id, id));
    expect(moveTagTo(vocabulary, 'a', 2).map((item) => item.id)).toEqual(['b', 'c', 'a']);
    expect(moveTagTo(vocabulary, 'c', 0).map((item) => item.id)).toEqual(['c', 'a', 'b']);
  });

  test('Shift and a number pick a tag by place, whatever character the layout types', () => {
    const vocabulary = [tag('a', 'A'), tag('b', 'B')];
    const press = (init: Partial<KeyboardEvent>) => tagForKey({ shiftKey: true, code: 'Digit2', key: '@', ...init } as KeyboardEvent, vocabulary)?.id;
    expect(press({})).toBe('b');
    expect(press({ shiftKey: false })).toBeUndefined();
    expect(press({ ctrlKey: true })).toBeUndefined();
    expect(press({ code: 'Digit3' })).toBeUndefined();
  });

  test('beyond the ninth, only tags the videos carry are offered', () => {
    const vocabulary = Array.from({ length: 12 }, (_, index) => tag(`t${index}`, `T${index}`));
    const counts = countTags([makeVideo('v', { tags: [vocabulary[11]] })]);
    expect(quickTags(vocabulary, counts).map((item) => item.id)).toEqual([...vocabulary.slice(0, 9).map((item) => item.id), 't11']);
  });
});
