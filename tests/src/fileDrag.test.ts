// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  finishOutboundFileDrag,
  isOutboundDraggedFile,
  isOutboundFileDragActive,
  resolveGridDragVideos,
  startVideoFileDrag,
} from '../../src/fileDrag';
import { makeVideo } from '../helpers/videoFactory';

describe('fileDrag', () => {
  beforeEach(() => {
    finishOutboundFileDrag();
  });

  afterEach(() => {
    finishOutboundFileDrag();
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  test('resolveGridDragVideos drags all selected online videos in display order, or only the dragged unselected card', () => {
    const a = makeVideo('a');
    const b = makeVideo('b', { offline: true });
    const c = makeVideo('c');
    const d = makeVideo('d');
    const ordered = [a, b, c, d];

    expect(resolveGridDragVideos(a, new Set(['c', 'b', 'a']), ordered)).toEqual([a, c]);
    expect(resolveGridDragVideos(d, new Set(['a', 'c']), ordered)).toEqual([d]);
    expect(resolveGridDragVideos(b, new Set(['a', 'b', 'c']), ordered)).toEqual([]);
  });

  test('startVideoFileDrag deduplicates paths, calls electronAPI.startFileDrag, and tracks self-drop state', () => {
    const startFileDrag = vi.fn();
    Object.assign(window, {
      electronAPI: { platform: 'win32', startFileDrag },
    });

    expect(startVideoFileDrag([])).toBe(false);
    expect(startFileDrag).not.toHaveBeenCalled();

    const started = startVideoFileDrag(
      ['D:\\Media\\Clip.mp4', 'd:\\media\\clip.mp4', '', 'D:\\Media\\Second.mp4'],
      'D:\\Cache\\thumb_01.jpg',
    );
    expect(started).toBe(true);
    expect(startFileDrag).toHaveBeenCalledWith({
      filePaths: ['D:\\Media\\Clip.mp4', 'D:\\Media\\Second.mp4'],
      thumbnailPath: 'D:\\Cache\\thumb_01.jpg',
    });
    expect(isOutboundFileDragActive()).toBe(true);
    expect(isOutboundDraggedFile('d:\\media\\CLIP.mp4')).toBe(true);
    expect(isOutboundDraggedFile('D:\\Media\\Other.mp4')).toBe(false);

    // Blur clears the active flag (e.g. focus-follows-mouse) while keeping recent dragged paths until pointerdown.
    window.dispatchEvent(new Event('blur'));
    expect(isOutboundFileDragActive()).toBe(false);
    expect(isOutboundDraggedFile('d:\\media\\CLIP.mp4')).toBe(true);

    window.dispatchEvent(new Event('pointerdown'));
    expect(isOutboundDraggedFile('d:\\media\\CLIP.mp4')).toBe(false);
  });

  test('returns false when electronAPI.startFileDrag is unavailable and clears cleanly via finishOutboundFileDrag', () => {
    Object.assign(window, { electronAPI: { platform: 'darwin' } });
    expect(startVideoFileDrag(['/Users/test/a.mp4'])).toBe(false);

    const startFileDrag = vi.fn();
    Object.assign(window, { electronAPI: { platform: 'linux', startFileDrag } });
    expect(startVideoFileDrag(['/home/test/A.mp4'])).toBe(true);
    expect(isOutboundDraggedFile('/home/test/a.mp4')).toBe(false);
    expect(isOutboundDraggedFile('/home/test/A.mp4')).toBe(true);

    finishOutboundFileDrag();
    expect(isOutboundFileDragActive()).toBe(false);
    expect(isOutboundDraggedFile('/home/test/A.mp4')).toBe(false);
  });
});
