// @vitest-environment jsdom

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { NeutralVideoSkin, Video, VideoPlayer } from '@videojs/react/video';
import ReviewMode from '../../../src/components/ReviewMode';
import useStore from '../../../src/store';
import { makeVideo } from '../../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

// ReviewMode.dom.test.tsx mocks the player, so this renders the real skin to catch
// @videojs/react releases that rename the DOM ReviewMode.tsx and ReviewMode.css rely on.
describe('review player skin contract', () => {
  beforeEach(() => {
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
    Object.assign(window, {
      electronAPI: {
        saveConfig: vi.fn().mockResolvedValue(true),
        openVideo: vi.fn().mockResolvedValue(true),
        openInExplorer: vi.fn().mockResolvedValue(true),
        saveReviewState: vi.fn().mockResolvedValue(true),
        getCommands: vi.fn().mockResolvedValue([]),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderSkin() {
    const { container } = render(
      <VideoPlayer>
        <NeutralVideoSkin className="review-video-skin">
          <Video src="clip.mp4" />
        </NeutralVideoSkin>
      </VideoPlayer>,
    );
    return container.querySelector<HTMLElement>('.review-video-skin');
  }

  test('puts the app-owned class on the focusable skin root used for keyboard routing', () => {
    const root = renderSkin();
    expect(root).not.toBeNull();
    expect(root!.tabIndex).toBe(0);
    expect(root!.querySelector('video')).not.toBeNull();
  });

  test('exposes the controls structure targeted by the persistent-controls preference and loop button slot', () => {
    const root = renderSkin()!;
    expect(root.hasAttribute('data-controls-visible')).toBe(true);
    for (const selector of ['.video-controls-content', '.video-controls-backdrop']) {
      const element = root.querySelector(selector);
      expect(element, selector).not.toBeNull();
      expect(element!.hasAttribute('data-visible'), selector).toBe(true);
    }

    const controlsStart = root.querySelector('.video-controls-start');
    const playButton = controlsStart?.querySelector('.video-controls-play-button');
    const volumeButton = controlsStart?.querySelector('.video-controls-volume-button');
    expect(controlsStart).not.toBeNull();
    expect(playButton).not.toBeNull();
    expect(volumeButton).not.toBeNull();
    expect(Boolean(playButton!.compareDocumentPosition(volumeButton!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test('places loop button between play and volume and cycles through Off, This video only, and All videos', async () => {
    const alpha = makeVideo('alpha', { path: 'D:\\Media\\alpha.mp4' });
    const beta = makeVideo('beta', { path: 'D:\\Media\\beta.mp4' });
    useStore.setState({
      videos: [alpha, beta],
      filteredVideos: [alpha, beta],
      reviewMode: true,
      reviewIndex: 0,
      reviewScopeIds: ['alpha', 'beta'],
    });

    const { container } = render(<ReviewMode />);
    await userEvent.click(screen.getByRole('button', { name: /^Play/ }));

    const controlsStart = container.querySelector('.review-video-skin .video-controls-start')!;
    const playButton = controlsStart.querySelector('.video-controls-play-button')!;
    const volumeButton = controlsStart.querySelector('.video-controls-volume-button')!;
    const getLoopButton = () => screen.getByRole('button', { name: /loop playback/i });
    const getVideo = () => container.querySelector<HTMLVideoElement>('.review-video-skin video')!;

    expect(controlsStart.contains(getLoopButton())).toBe(true);
    expect(Boolean(playButton.compareDocumentPosition(getLoopButton()) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(getLoopButton().compareDocumentPosition(volumeButton) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('off');
    expect(getLoopButton().getAttribute('aria-pressed')).toBe('false');
    expect(getVideo().loop).toBe(false);
    expect(getVideo().draggable).toBe(true);

    // Click 1 -> On, for this video only (ephemeral, does not persist to config).
    await userEvent.click(getLoopButton());
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('current');
    expect(getLoopButton().getAttribute('aria-label')).toBe('Loop playback: This video only');
    expect(getLoopButton().getAttribute('aria-pressed')).toBe('true');
    expect(getVideo().loop).toBe(true);
    expect(useStore.getState().settings.loopPlayback).toBe(false);
    expect(window.electronAPI.saveConfig).not.toHaveBeenCalled();

    // Switching to beta resets single-video loop back to off, and returning to alpha stays off.
    await userEvent.keyboard('{Escape}');
    await userEvent.click(container.querySelector('.review-nav-right')!);
    expect(screen.getByText('beta.mp4')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Play/ }));
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('off');
    expect(getVideo().loop).toBe(false);

    await userEvent.keyboard('{Escape}');
    await userEvent.click(container.querySelector('.review-nav-left')!);
    expect(screen.getByText('alpha.mp4')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Play/ }));
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('off');
    expect(getVideo().loop).toBe(false);

    // Click 1 (current) -> Click 2 (all videos, persisted and survives video switch).
    await userEvent.click(getLoopButton());
    await userEvent.click(getLoopButton());
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('all');
    expect(getLoopButton().getAttribute('aria-label')).toBe('Loop playback: All videos');
    expect(getLoopButton().getAttribute('aria-pressed')).toBe('true');
    expect(getVideo().loop).toBe(true);
    expect(useStore.getState().settings.loopPlayback).toBe(true);
    await waitFor(() => {
      expect(window.electronAPI.saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({ loopPlayback: true }),
      );
    });

    await userEvent.keyboard('{Escape}');
    await userEvent.click(container.querySelector('.review-nav-right')!);
    expect(screen.getByText('beta.mp4')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Play/ }));
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('all');
    expect(getVideo().loop).toBe(true);

    // Click 3 -> Off.
    await userEvent.click(getLoopButton());
    expect(getLoopButton().getAttribute('data-loop-mode')).toBe('off');
    expect(getLoopButton().getAttribute('aria-pressed')).toBe('false');
    expect(getVideo().loop).toBe(false);
    expect(getVideo().draggable).toBe(true);
    expect(useStore.getState().settings.loopPlayback).toBe(false);
    await waitFor(() => {
      expect(window.electronAPI.saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({ loopPlayback: false }),
      );
    });
  });
});
