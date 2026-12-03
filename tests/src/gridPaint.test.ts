import { describe, expect, it } from 'vitest';
import { paintedSelection, startPaint } from '../../src/gridPaint';

function setup(initial: string[]) {
  let selection = new Set(initial);
  const session = (startId: string) => startPaint(startId, () => selection, (next) => { selection = next; });
  return { session, get: () => [...selection].sort() };
}

describe('paintedSelection', () => {
  it('adds or removes without touching the base', () => {
    const base = new Set(['a', 'b']);
    expect([...paintedSelection(base, ['c'], 'add')].sort()).toEqual(['a', 'b', 'c']);
    expect([...paintedSelection(base, ['a', 'z'], 'remove')]).toEqual(['b']);
    expect([...base]).toEqual(['a', 'b']);
  });
});

describe('startPaint', () => {
  it('starting on an unselected card adds what it passes over', () => {
    const s = setup(['x']);
    const paint = s.session('a');
    paint.over('b');
    paint.over('b');
    expect(s.get()).toEqual(['a', 'b', 'x']);
  });

  it('starting on a selected card removes what it passes over', () => {
    const s = setup(['a', 'b', 'c']);
    const paint = s.session('a');
    paint.over('b');
    paint.over('zzz');
    expect(s.get()).toEqual(['c']);
  });

  it('pointerup then lostpointercapture keeps the commit', () => {
    const s = setup([]);
    const paint = s.session('a');
    paint.over('b');
    paint.commit();
    paint.lostCapture();
    expect(s.get()).toEqual(['a', 'b']);
  });

  it('Escape restores the selection from before the paint, and nothing paints afterwards', () => {
    const s = setup(['x']);
    const paint = s.session('a');
    paint.over('b');
    paint.cancel();
    expect(s.get()).toEqual(['x']);
    paint.over('c');
    expect(s.get()).toEqual(['x']);
  });

  it('losing the pointer before pointerup restores', () => {
    const s = setup(['x']);
    const paint = s.session('a');
    paint.over('b');
    paint.lostCapture();
    expect(s.get()).toEqual(['x']);
  });
});

describe('startPaint with the grid order', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];

  it('covers the cards between two cards the pointer jumped across', () => {
    let selection = new Set<string>();
    const paint = startPaint('b', () => selection, (next) => { selection = next; }, order);
    paint.over('e');
    expect([...selection].sort()).toEqual(['b', 'c', 'd', 'e']);
  });

  it('works backwards, and Escape still restores everything', () => {
    let selection = new Set(['a']);
    const paint = startPaint('e', () => selection, (next) => { selection = next; }, order);
    paint.over('c');
    expect([...selection].sort()).toEqual(['a', 'c', 'd', 'e']);
    paint.cancel();
    expect([...selection]).toEqual(['a']);
  });

  it('unselects the range when started on a selected card', () => {
    let selection = new Set(['a', 'b', 'c', 'd', 'e']);
    const paint = startPaint('b', () => selection, (next) => { selection = next; }, order);
    paint.over('d');
    expect([...selection].sort()).toEqual(['a', 'e']);
  });
});
