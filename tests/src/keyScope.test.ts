// @vitest-environment jsdom

import { StrictMode, createElement } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  hasBlockingKeyScope,
  isTopKeyScope,
  popKeyScope,
  pushKeyScope,
  resetKeyScopes,
  useHasBlockingKeyScope,
  useKeyScope,
} from '../../src/keyScope';

function ScopeProbe({ id, active }: { id: string; active: boolean }) {
  useKeyScope(id, active);
  const blocking = useHasBlockingKeyScope();
  return createElement('span', { 'data-testid': 'blocking' }, String(blocking));
}

describe('keyScope stack', () => {
  afterEach(() => {
    resetKeyScopes();
  });

  test('tracks LIFO ordering, ref-counts duplicate scopeIds, and checks topmost layer', () => {
    expect(hasBlockingKeyScope()).toBe(false);
    expect(isTopKeyScope('settings')).toBe(false);

    pushKeyScope('settings');
    expect(hasBlockingKeyScope()).toBe(true);
    expect(isTopKeyScope('settings')).toBe(true);

    // Pushing a second instance with the same scopeId keeps the scope active after the first pops.
    pushKeyScope('settings');
    pushKeyScope('confirm');
    expect(isTopKeyScope('confirm')).toBe(true);
    expect(isTopKeyScope('settings')).toBe(false);

    popKeyScope('confirm');
    expect(isTopKeyScope('settings')).toBe(true);

    popKeyScope('settings');
    expect(hasBlockingKeyScope()).toBe(true);

    popKeyScope('settings');
    expect(hasBlockingKeyScope()).toBe(false);

    // Popping unknown or already popped ids is a safe no-op.
    popKeyScope('settings');
    expect(hasBlockingKeyScope()).toBe(false);
  });

  test('useKeyScope and useHasBlockingKeyScope clean up under StrictMode and unmount', () => {
    const renderProbe = (active: boolean) =>
      createElement(StrictMode, null, createElement(ScopeProbe, { id: 'modal-a', active }));

    const { rerender, unmount } = render(renderProbe(true));

    expect(hasBlockingKeyScope()).toBe(true);
    expect(screen.getByTestId('blocking').textContent).toBe('true');

    rerender(renderProbe(false));
    expect(hasBlockingKeyScope()).toBe(false);
    expect(screen.getByTestId('blocking').textContent).toBe('false');

    rerender(renderProbe(true));
    expect(hasBlockingKeyScope()).toBe(true);
    unmount();
    expect(hasBlockingKeyScope()).toBe(false);
  });

  test('resetKeyScopes clears all active scopes', () => {
    pushKeyScope('a');
    pushKeyScope('b');
    resetKeyScopes();
    expect(hasBlockingKeyScope()).toBe(false);
  });
});
