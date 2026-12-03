// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WhatsNewDialog from '../../../src/components/WhatsNewDialog';
import useStore from '../../../src/store';
import { PRODUCT } from '../../../src/product';
import { RELEASES, type WhatsNewRelease } from '../../../src/whats-new';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('WhatsNewDialog', () => {
  const saveConfig = vi.fn().mockResolvedValue(true);
  const openExternalUrl = vi.fn().mockResolvedValue(true);

  beforeEach(() => {
    cleanup();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
    saveConfig.mockClear();
    openExternalUrl.mockClear();
    Object.assign(window, {
      electronAPI: { saveConfig, openExternalUrl },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test('saves a choice as soon as it is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<WhatsNewDialog releases={RELEASES} onClose={onClose} onOpenSettings={vi.fn()} />);

    expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy();
    expect(screen.getByText('Version 2.7.0')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Shift-click' }));
    await user.click(screen.getByRole('radio', { name: '30 s' }));
    expect((await screen.findByText('Saved')).textContent).toContain('Saved');
    await user.click(screen.getByRole('checkbox', { name: 'Suggest a keeper (experimental)' }));
    expect(useStore.getState().settings.duplicates.partialClipKeeper).toBe(false);
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({
      duplicates: expect.objectContaining({ partialClipKeeper: false }),
    }));

    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ selectionGesture: 'shift', singleThumbnailBelowSecs: 30 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  test('shows a cut-off set elsewhere as its own choice', () => {
    useStore.getState().updateSettings({ singleThumbnailBelowSecs: 45 });
    render(<WhatsNewDialog releases={RELEASES} onClose={vi.fn()} onOpenSettings={vi.fn()} />);

    expect(screen.getByRole('radio', { name: '45 s' }).getAttribute('aria-checked')).toBe('true');
  });

  test('Escape closes without reaching listeners behind the window', () => {
    const onClose = vi.fn();
    const behindEscape = vi.fn();
    window.addEventListener('keydown', behindEscape);
    try {
      render(<WhatsNewDialog releases={RELEASES} onClose={onClose} onOpenSettings={vi.fn()} />);
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(behindEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', behindEscape);
    }
  });

  test('a settings link leaves the window open for the way back, and release notes open externally', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenSettings = vi.fn();
    render(<WhatsNewDialog releases={RELEASES} onClose={onClose} onOpenSettings={onOpenSettings} />);

    await user.click(screen.getByRole('button', { name: 'Full release notes' }));
    expect(openExternalUrl).toHaveBeenCalledWith(`${PRODUCT.repository.url}/releases`);

    await user.click(screen.getByRole('button', { name: 'Duplicate settings' }));
    expect(onOpenSettings).toHaveBeenCalledWith('duplicates');
    expect(onClose).not.toHaveBeenCalled();
  });

  test('says nothing about saving when a release has no settings', () => {
    const minimal: WhatsNewRelease[] = [{
      version: '2.8.0',
      highlights: [{ icon: 'play', title: 'New feature', text: 'Details' }],
    }];
    render(<WhatsNewDialog releases={minimal} onClose={vi.fn()} onOpenSettings={vi.fn()} />);

    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });
});
