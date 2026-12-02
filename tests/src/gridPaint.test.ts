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
