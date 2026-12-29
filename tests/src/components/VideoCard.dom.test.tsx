// @vitest-environment jsdom

import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import VideoCard from '../../../src/components/VideoCard';
import useStore from '../../../src/store';
import { finishOutboundFileDrag } from '../../../src/fileDrag';
import { makeVideo } from '../../helpers/videoFactory';

class IntersectionObserverStub {
  observe() {}
  disconnect() {}
  unobserve() {}
}

describe('VideoCard offline state', () => {
  beforeAll(() => {
    Object.assign(globalThis, { IntersectionObserver: IntersectionObserverStub });
  });

  afterEach(() => {
    finishOutboundFileDrag();
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  test('Play follows the external player setting, and Ctrl+click picks the other player', () => {
    const openVideo = vi.fn().mockResolvedValue(true);
    Object.assign(window, { electronAPI: { openVideo } });
    const enterReviewAndPlay = vi.fn();
    const before = useStore.getState();
    useStore.setState({ enterReviewAndPlay });
    const video = makeVideo('clip');
    const { container } = render(<VideoCard video={video} />);
    const play = container.querySelector('.card-play-btn')!;

    fireEvent.click(play);
    expect(enterReviewAndPlay).toHaveBeenCalledTimes(1);
    fireEvent.click(play, { ctrlKey: true });
    expect(openVideo).toHaveBeenCalledTimes(1);

    act(() => useStore.setState({ settings: { ...before.settings, alwaysPlayExternally: true } }));
    expect(play.getAttribute('title')).toMatch(/^Open in external player/);
    fireEvent.click(play);
    expect(openVideo).toHaveBeenCalledTimes(2);
    expect(openVideo).toHaveBeenLastCalledWith(video.path);
    fireEvent.click(play, { ctrlKey: true });
    expect(enterReviewAndPlay).toHaveBeenCalledTimes(2);

    useStore.setState(before, true);
  });

  test('dims offline cards and labels their filename tooltip as offline', () => {
    const away = makeVideo('away', { offline: true });
    const online = makeVideo('online');

    const { container, rerender } = render(<VideoCard video={away} />);
    expect(container.querySelector('.video-card')?.classList.contains('card-offline')).toBe(true);
    expect(container.querySelector('.card-filename')?.getAttribute('title')).toBe('away.mp4 (offline)');

    rerender(<VideoCard video={online} />);
    expect(container.querySelector('.video-card')?.classList.contains('card-offline')).toBe(false);
    expect(container.querySelector('.card-filename')?.getAttribute('title')).toBe('online.mp4');
  });

  test('makes card-info draggable only for online videos and starts file drag on dragstart', () => {
    const startFileDrag = vi.fn();
    Object.assign(window, { electronAPI: { platform: 'win32', startFileDrag } });

    const online = makeVideo('online', { thumbnails: ['C:\\Cache\\thumb_01.jpg'] });
    const offline = makeVideo('offline', { offline: true });

    const { container, rerender } = render(<VideoCard video={online} />);
    const info = container.querySelector('.card-info')!;
    const thumbArea = container.querySelector('.card-thumb-area')!;

    expect(info.getAttribute('draggable')).toBe('true');
    expect(thumbArea.getAttribute('draggable')).toBeNull();

    const dragEvent = new Event('dragstart', { bubbles: true, cancelable: true });
    info.dispatchEvent(dragEvent);
    expect(dragEvent.defaultPrevented).toBe(true);
    expect(startFileDrag).toHaveBeenCalledWith({
      filePaths: [online.path],
      thumbnailPath: 'C:\\Cache\\thumb_01.jpg',
    });

    startFileDrag.mockClear();
    rerender(<VideoCard video={offline} />);
    const offlineInfo = container.querySelector('.card-info')!;
    expect(offlineInfo.getAttribute('draggable')).toBe('false');
    fireEvent.dragStart(offlineInfo);
    expect(startFileDrag).not.toHaveBeenCalled();
  });

  test('renders top-right corner status badge only for skipped videos', () => {
    const keep = makeVideo('keep-v', { status: 'keep' });
    const del = makeVideo('del-v', { status: 'delete' });
    const skipped = makeVideo('skip-v', { status: 'skipped' });

    const { container, rerender } = render(<VideoCard video={keep} />);
    expect(container.querySelector('.card-status-badge')).toBeNull();

    rerender(<VideoCard video={del} />);
    expect(container.querySelector('.card-status-badge')).toBeNull();

    rerender(<VideoCard video={skipped} />);
    expect(container.querySelector('.card-status-badge.badge-skipped')).toBeTruthy();
  });
});
