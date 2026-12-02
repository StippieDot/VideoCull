export type PaintMode = 'add' | 'remove';

/** Pointer travel before a press on a card becomes a paint instead of a click. */
export const PAINT_THRESHOLD_PX = 5;

/** The selection with every painted card added or removed. */
export function paintedSelection(base: ReadonlySet<string>, painted: Iterable<string>, mode: PaintMode): Set<string> {
  const next = new Set(base);
  for (const id of painted) {
    if (mode === 'add') next.add(id);
    else next.delete(id);
  }
  return next;
}

export interface PaintSession {
  /** Paint the card the pointer is over. */
  over: (id: string) => void;
  /** Pointer up: the painted selection stays. */
  commit: () => void;
  /** Escape or pointercancel: back to the selection before the paint. */
  cancel: () => void;
  /** lostpointercapture: only a paint that was not already committed is undone. */
  lostCapture: () => void;
  isFinished: () => boolean;
}

/**
 * One drag. Starting on an unselected card adds the cards it passes over, starting on a selected one
 * removes them. `lostpointercapture` follows `pointerup` in browsers, so it must not undo a commit.
 */
export function startPaint(
  startId: string,
  getSelection: () => ReadonlySet<string>,
  setSelection: (selection: Set<string>) => void,
): PaintSession {
  const base = new Set(getSelection());
  const mode: PaintMode = base.has(startId) ? 'remove' : 'add';
  const painted = new Set<string>();
  let finished = false;

  const over = (id: string) => {
    if (finished || painted.has(id)) return;
    painted.add(id);
    setSelection(paintedSelection(base, painted, mode));
  };
  over(startId);

  const restore = () => {
    if (finished) return;
    finished = true;
    setSelection(base);
  };

  return {
    over,
    commit: () => { finished = true; },
    cancel: restore,
    lostCapture: restore,
    isFinished: () => finished,
  };
}
