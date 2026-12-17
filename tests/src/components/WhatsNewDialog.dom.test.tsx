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

const RELEASE_280 = RELEASES.find((r) => r.version === '2.8.0')!;
const RELEASE_270 = RELEASES.find((r) => r.version === '2.7.0')!;
const TOTAL_280 = RELEASE_280.highlights.length;
const TOTAL_ALL = RELEASES.reduce((sum, r) => sum + r.highlights.length, 0);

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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('steps through 2.8.0 slides with Next, Back, dots, and keyboard arrows, and updates roundup settings & theme live', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onOpenSettings = vi.fn();
    const { container } = render(<WhatsNewDialog releases={[RELEASE_280]} onClose={onClose} onOpenSettings={onOpenSettings} />);

    expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy();
    expect(screen.getByText('Version 2.8.0')).toBeTruthy();
    expect(screen.getByText(`1 / ${TOTAL_280}`)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Compare two videos side by side' })).toBeTruthy();

    const backBtn = screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement;
    expect(backBtn.disabled).toBe(true);
    expect(screen.getByRole('button', { name: '1. Compare two videos side by side' }).getAttribute('aria-current')).toBe('step');

    // ArrowLeft on first slide clamps at 1
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText(`1 / ${TOTAL_280}`)).toBeTruthy();

    // Slide 1 renders the dark Compare video clip
    expect(container.querySelector('video')?.getAttribute('src')).toBe(RELEASE_280.highlights[0].media!.darkVideo);

    // Slide 2: List view & collapsed rail
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(`2 / ${TOTAL_280}`)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'List view, folder tree and workspace tabs' })).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RELEASE_280.highlights[1].media!.darkImage);
    expect(backBtn.disabled).toBe(false);

    // Back returns to Slide 1 cleanly
    await user.click(backBtn);
    expect(screen.getByText(`1 / ${TOTAL_280}`)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Slide 3: Delete staging
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText(`3 / ${TOTAL_280}`)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Review deletes before they happen' })).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RELEASE_280.highlights[2].media!.darkImage);

    // Slide 4: Instant cached startup & queued jobs
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(`4 / ${TOTAL_280}`)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Instant cached startup and queued jobs' })).toBeTruthy();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RELEASE_280.highlights[3].media!.darkImage);

    // Slide 5: Roundup page (no media, 6 focused items + inline controls)
    await user.click(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }));
    expect(screen.getByText(`${TOTAL_280} / ${TOTAL_280}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }).getAttribute('aria-current')).toBe('step');
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Wheel scrubbing and looping' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Upgraded light theme' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Drag videos out and Reveal' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Resolution filter and unreviewed sort' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Searchable settings' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Faster duplicate checks' })).toBeTruthy();

    // ArrowRight on last slide clamps at total
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText(`${TOTAL_280} / ${TOTAL_280}`)).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: 'Mouse wheel scrubbing' }));
    expect(useStore.getState().settings.wheelSeek).toBe(false);
    expect(await screen.findByText('Saved')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Mouse wheel scrubbing' }));
    expect(useStore.getState().settings.wheelSeek).toBe(true);

    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(useStore.getState().settings.theme).toBe('light');
    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'light' }));

    await user.click(screen.getByRole('button', { name: 'Grid & review' }));
    expect(onOpenSettings).toHaveBeenCalledWith('view');
    expect(onClose).not.toHaveBeenCalled();

    // Jump back to Slide 1 and verify Light video is now used
    await user.click(screen.getByRole('button', { name: '1. Compare two videos side by side' }));
    expect(container.querySelector('video')?.getAttribute('src')).toBe(RELEASE_280.highlights[0].media!.lightVideo);

    // Done on final slide closes the dialog
    await user.click(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('slider updates live during drag without flooding saves and commits once on pointer release or debounce', async () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<WhatsNewDialog releases={[RELEASE_280]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }));

      const slider = screen.getByLabelText('Sensitivity') as HTMLInputElement;
      expect(slider.getAttribute('aria-valuetext')).toBe('1.00x');

      // Dragging updates UI/store immediately but waits until pointer release to persist once
      fireEvent.pointerDown(slider);
      fireEvent.change(slider, { target: { value: '1.75' } });
      fireEvent.change(slider, { target: { value: '2.25' } });
      expect(useStore.getState().settings.wheelSeekSensitivity).toBe(2.25);
      expect(slider.getAttribute('aria-valuetext')).toBe('2.25x');
      expect(screen.getByText('2.25x')).toBeTruthy();
      expect(saveConfig).not.toHaveBeenCalled();

      // Dragging off the slider onto the backdrop and releasing does not close the dialog and saves once
      const backdrop = container.querySelector('.modal-dialog-backdrop')!;
      fireEvent.mouseUp(backdrop);
      fireEvent.click(backdrop);
      fireEvent.pointerUp(window);
      await vi.runAllTimersAsync();
      expect(saveConfig).toHaveBeenCalledTimes(1);
      expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ wheelSeekSensitivity: 2.25 }));

      // Keyboard changes without drag debounce to a single save after 200ms
      fireEvent.change(slider, { target: { value: '3.0' } });
      fireEvent.change(slider, { target: { value: '3.25' } });
      expect(saveConfig).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(200);
      expect(saveConfig).toHaveBeenCalledTimes(2);
      expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ wheelSeekSensitivity: 3.25 }));
    } finally {
      vi.useRealTimers();
    }
  });

  test('closing via backdrop mouseDown works, whereas dragging from inside dialog to backdrop does not close', () => {
    const onClose = vi.fn();
    const { container } = render(<WhatsNewDialog releases={[RELEASE_280]} onClose={onClose} onOpenSettings={vi.fn()} />);
    const backdrop = container.querySelector('.modal-dialog-backdrop')!;
    const dialog = screen.getByRole('dialog');

    fireEvent.mouseDown(dialog);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('Segmented supports roving tabIndex and Arrow/Home/End keyboard navigation without sliding the carousel', async () => {
    const user = userEvent.setup();
    render(<WhatsNewDialog releases={[RELEASE_280]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }));

    const darkRadio = screen.getByRole('radio', { name: 'Dark' });
    const lightRadio = screen.getByRole('radio', { name: 'Light' });
    expect(darkRadio.getAttribute('tabindex')).toBe('0');
    expect(lightRadio.getAttribute('tabindex')).toBe('-1');

    darkRadio.focus();
    fireEvent.keyDown(darkRadio, { key: 'ArrowRight' });
    expect(useStore.getState().settings.theme).toBe('light');
    expect(document.activeElement).toBe(lightRadio);
    expect(darkRadio.getAttribute('tabindex')).toBe('-1');
    expect(lightRadio.getAttribute('tabindex')).toBe('0');
    expect(screen.getByText(`${TOTAL_280} / ${TOTAL_280}`)).toBeTruthy();

    fireEvent.keyDown(lightRadio, { key: 'Home' });
    expect(useStore.getState().settings.theme).toBe('dark');
    expect(document.activeElement).toBe(darkRadio);

    fireEvent.keyDown(darkRadio, { key: 'End' });
    expect(useStore.getState().settings.theme).toBe('light');
    expect(document.activeElement).toBe(lightRadio);

    fireEvent.keyDown(lightRadio, { key: 'ArrowLeft' });
    expect(useStore.getState().settings.theme).toBe('dark');
    expect(document.activeElement).toBe(darkRadio);
  });

  test('pushes a warning toast when saving a setting fails', async () => {
    saveConfig.mockRejectedValueOnce(new Error('disk full'));
    const user = userEvent.setup();
    render(<WhatsNewDialog releases={[RELEASE_280]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: `${TOTAL_280}. Also new in 2.8.0` }));

    await user.click(screen.getByRole('checkbox', { name: 'Mouse wheel scrubbing' }));
    expect(useStore.getState().toasts).toContainEqual(expect.objectContaining({
      title: 'Setting not saved',
      kind: 'warning',
    }));
  });

  test('falls back to static poster images when reduced motion is preferred or video fails to load', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })));

    const { container, unmount } = render(<WhatsNewDialog releases={[RELEASE_280]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('img')?.getAttribute('src')).toBe(RELEASE_280.highlights[0].media!.darkImage);
    unmount();

    vi.unstubAllGlobals();
    const normal = render(<WhatsNewDialog releases={[RELEASE_280]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
    const video = normal.container.querySelector('video')!;
    expect(video).toBeTruthy();
    fireEvent.error(video);
    expect(normal.container.querySelector('video')).toBeNull();
    expect(normal.container.querySelector('img')?.getAttribute('src')).toBe(RELEASE_280.highlights[0].media!.darkImage);
  });

  test('updates the header version badge when stepping across multiple releases', async () => {
    const user = userEvent.setup();
    render(<WhatsNewDialog releases={RELEASES} onClose={vi.fn()} onOpenSettings={vi.fn()} />);
    expect(screen.getByText('Version 2.8.0')).toBeTruthy();
    expect(screen.getByText(`1 / ${TOTAL_ALL}`)).toBeTruthy();

    const first270Index = TOTAL_280 + 1;
    await user.click(screen.getByRole('button', { name: `${first270Index}. Partial clips on a timeline` }));
    expect(screen.getByText('Version 2.7.0')).toBeTruthy();
    expect(screen.getByText(`${first270Index} / ${TOTAL_ALL}`)).toBeTruthy();
  });

  test('saves 2.7.0 choices as soon as clicked across slides', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<WhatsNewDialog releases={[RELEASE_270]} onClose={onClose} onOpenSettings={vi.fn()} />);

    expect(screen.getByText('Version 2.7.0')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: 'Suggest a keeper (experimental)' }));
    expect(useStore.getState().settings.duplicates.partialClipKeeper).toBe(false);
    expect((await screen.findByText('Saved')).textContent).toContain('Saved');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: 'Shift-click' }));

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('radio', { name: '30 s' }));

    expect(saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ selectionGesture: 'shift', singleThumbnailBelowSecs: 30 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  test('shows a cut-off set elsewhere as its own choice', async () => {
    const user = userEvent.setup();
    useStore.getState().updateSettings({ singleThumbnailBelowSecs: 45 });
    render(<WhatsNewDialog releases={[RELEASE_270]} onClose={vi.fn()} onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: '3. One thumbnail for short clips' }));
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
    render(<WhatsNewDialog releases={[RELEASE_270]} onClose={onClose} onOpenSettings={onOpenSettings} />);

    await user.click(screen.getByRole('button', { name: 'Full release notes' }));
    expect(openExternalUrl).toHaveBeenCalledWith(`${PRODUCT.repository.url}/releases`);

    await user.click(screen.getByRole('button', { name: 'Duplicate settings' }));
    expect(onOpenSettings).toHaveBeenCalledWith('duplicates');
    expect(onClose).not.toHaveBeenCalled();
  });

  test('omits Back button and pagination dots when a release has a single highlight', () => {
    const minimal: WhatsNewRelease[] = [{
      version: '2.9.0',
      highlights: [{ icon: 'play', title: 'New feature', text: 'Details' }],
    }];
    render(<WhatsNewDialog releases={minimal} onClose={vi.fn()} onOpenSettings={vi.fn()} />);

    expect(screen.getByText('Details')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Highlights' })).toBeNull();
    expect(screen.queryByText('Saved')).toBeNull();
  });
});
