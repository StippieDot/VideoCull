import { useEffect, type RefObject } from 'react';
import { PAINT_THRESHOLD_PX, startPaint, type PaintSession } from '../gridPaint';
import useStore from '../store';

const AUTOSCROLL_EDGE_PX = 48;
const AUTOSCROLL_MAX_STEP_PX = 24;
const AUTOSCROLL_TICK_MS = 16;
// Controls that act on one card; a press on them is never the start of a paint.
const NON_PAINT_CONTROLS = '.card-select-toggle, .card-favorite-btn, .card-action-btn, .card-actions, .card-stars, .card-menu-btn';

function paintableCardId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const cell = target.closest<HTMLElement>('[data-video-id]');
  if (!cell || !target.closest('.card-thumb-area') || target.closest(NON_PAINT_CONTROLS)) return null;
  return cell.dataset.videoId ?? null;
}

function cardIdAt(x: number, y: number): string | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-video-id]')?.dataset.videoId ?? null;
}

/**
 * Drag over grid cards to select them. Pointer-up commits; Escape and pointercancel restore. Works on the
 * virtualized list by asking which card is under the pointer, so recycled rows need no bookkeeping.
 */
export function useGridPaint(
  containerRef: RefObject<HTMLElement | null>,
  getScroller: () => HTMLElement | null | undefined,
  getOrder: () => readonly string[],
  enabled: boolean,
): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return;

    let pending: { id: string; x: number; y: number; pointerId: number } | null = null;
    let session: PaintSession | null = null;
    let pointer = { x: 0, y: 0 };
    let scrollTimer: number | null = null;
    let swallowClick = false;

    const store = useStore.getState;
    const setSelection = (selection: Set<string>) => store().setGridSelectionIds(selection);

    const stopScrolling = () => {
      if (scrollTimer !== null) window.clearInterval(scrollTimer);
      scrollTimer = null;
    };

    const finish = () => {
      stopScrolling();
      pending = null;
      session = null;
      window.removeEventListener('keydown', onKeyDown, true);
    };

    const paintAt = (x: number, y: number) => {
      const id = cardIdAt(x, y);
      if (id) {
        session?.over(id);
        store().setGridSelectionAnchorId(id);
      }
    };

    // Scrolls while the pointer rests near an edge, and repaints what ends up under it.
    const autoScroll = () => {
      const scroller = getScroller();
      if (!scroller || !session) return;
      const rect = scroller.getBoundingClientRect();
      const fromTop = pointer.y - rect.top;
      const fromBottom = rect.bottom - pointer.y;
      let step = 0;
      if (fromTop < AUTOSCROLL_EDGE_PX) step = -Math.min(AUTOSCROLL_MAX_STEP_PX, (AUTOSCROLL_EDGE_PX - fromTop) / 2);
      else if (fromBottom < AUTOSCROLL_EDGE_PX) step = Math.min(AUTOSCROLL_MAX_STEP_PX, (AUTOSCROLL_EDGE_PX - fromBottom) / 2);
      if (step === 0) return;
      scroller.scrollTop += step;
      paintAt(pointer.x, pointer.y);
    };

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !session) return;
      event.preventDefault();
      event.stopPropagation();
      session.cancel();
      swallowClick = true;
      finish();
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      const id = paintableCardId(event.target);
      if (!id) return;
      pending = { id, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    };

    const onPointerMove = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!session) {
        if (!pending || event.pointerId !== pending.pointerId || (event.buttons & 1) === 0) return;
        if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < PAINT_THRESHOLD_PX) return;
        container.setPointerCapture(event.pointerId);
        session = startPaint(pending.id, () => store().gridSelectionIds, setSelection, getOrder());
        store().setGridSelectionAnchorId(pending.id);
        window.addEventListener('keydown', onKeyDown, true);
        scrollTimer = window.setInterval(autoScroll, AUTOSCROLL_TICK_MS);
      }
      // Fast moves can skip cards, so every sample the browser coalesced is checked.
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length > 0 ? samples : [event]) paintAt(sample.clientX, sample.clientY);
    };

    const onPointerUp = () => {
      if (session) {
        session.commit();
        swallowClick = true;
      }
      finish();
    };

    const onPointerCancel = () => {
      session?.cancel();
      finish();
    };

    // The browser clicks after a drag ends; that click must not also open Review.
    const onClickCapture = (event: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      event.stopPropagation();
      event.preventDefault();
    };

    const onLostPointerCapture = () => {
      session?.lostCapture();
      finish();
    };

    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointercancel', onPointerCancel);
    container.addEventListener('lostpointercapture', onLostPointerCapture);
    container.addEventListener('click', onClickCapture, true);
    return () => {
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointercancel', onPointerCancel);
      container.removeEventListener('lostpointercapture', onLostPointerCapture);
      container.removeEventListener('click', onClickCapture, true);
      session?.cancel();
      finish();
    };
  }, [containerRef, getScroller, getOrder, enabled]);
}
