// @vitest-environment jsdom

import { StrictMode, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import ModalDialog from '../../../src/components/ModalDialog';
import { hasBlockingKeyScope, resetKeyScopes } from '../../../src/keyScope';

describe('ModalDialog', () => {
  beforeEach(() => {
    resetKeyScopes();
    document.body.removeAttribute('data-capturing-keybind');
  });

  afterEach(() => {
    resetKeyScopes();
    document.body.removeAttribute('data-capturing-keybind');
    vi.restoreAllMocks();
  });

  test('restores focus back to opener even when a child uses autoFocus', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <StrictMode>
          <div>
            <button type="button" onClick={() => setOpen(true)}>Launch modal</button>
            <ModalDialog open={open} onClose={() => setOpen(false)} ariaLabel="Autofocus modal">
              <button type="button">Before</button>
              <input aria-label="Primary field" autoFocus />
              <button type="button" onClick={() => setOpen(false)}>Close modal</button>
            </ModalDialog>
          </div>
        </StrictMode>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Launch modal' });
    trigger.focus();

    await userEvent.click(trigger);
    const input = screen.getByLabelText('Primary field');
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Autofocus modal' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test('stacked dialogs close only the topmost dialog on Escape even when sharing a scopeId', () => {
    function StackedHarness() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      return (
        <div>
          <ModalDialog open={outer} onClose={() => setOuter(false)} ariaLabel="Outer dialog" scopeId="shared">
            <button type="button">Outer action</button>
          </ModalDialog>
          <ModalDialog open={inner} onClose={() => setInner(false)} ariaLabel="Inner dialog" scopeId="shared">
            <button type="button">Inner action</button>
          </ModalDialog>
        </div>
      );
    }

    render(<StackedHarness />);
    expect(screen.getByRole('dialog', { name: 'Outer dialog' })).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Inner dialog' })).toBeTruthy();
    expect(hasBlockingKeyScope()).toBe(true);

    // First Escape closes only the topmost (Inner) dialog; Outer remains open and scope stays active.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Inner dialog' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Outer dialog' })).toBeTruthy();
    expect(hasBlockingKeyScope()).toBe(true);

    // Second Escape closes Outer dialog and releases key scope.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Outer dialog' })).toBeNull();
    expect(hasBlockingKeyScope()).toBe(false);
  });

  test('traps Tab and Shift+Tab including from container focus, respects closeOnEscape=false and data-capturing-keybind', async () => {
    const onClose = vi.fn();
    render(
      <ModalDialog open onClose={onClose} ariaLabel="Trap test" closeOnEscape={false}>
        <button type="button">First</button>
        <button type="button">Last</button>
      </ModalDialog>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Trap test' });
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    // Shift+Tab while dialog surface container itself is focused wraps to last element.
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  test('ignores Escape when capturing keybinds and honors closeOnBackdrop', () => {
    const onClose = vi.fn();
    const { container, rerender } = render(
      <ModalDialog open onClose={onClose} ariaLabel="Backdrop test" closeOnBackdrop={false}>
        <button type="button">Inside</button>
      </ModalDialog>,
    );

    document.body.setAttribute('data-capturing-keybind', 'true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    document.body.removeAttribute('data-capturing-keybind');

    const backdrop = container.querySelector('.modal-dialog-backdrop')!;
    fireEvent.mouseDown(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <ModalDialog open onClose={onClose} ariaLabel="Backdrop test" closeOnBackdrop>
        <button type="button">Inside</button>
      </ModalDialog>,
    );
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
