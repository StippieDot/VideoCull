// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { findPartialClipSync } from '../../../src/compareSync';
import CompareView, {
  computeSyncedTimeB,
  resolveCompareWinners,
  shouldCorrectDrift,
} from '../../../src/components/CompareView';
import DuplicateGroupsView from '../../../src/components/DuplicateGroupsView';
import PartialClipsView from '../../../src/components/PartialClipsView';
import { resetKeyScopes } from '../../../src/keyScope';
import { DEFAULT_PARTIAL_CLIP_KINDS } from '../../../src/store';
import useStore from '../../../src/store';
import type { PartialClip } from '../../../src/types';
import { makeDuplicateGroup, makeVideo } from '../../helpers/videoFactory';

vi.mock('react-window', () => ({
  List: ({ rowCount, rowComponent: Row, rowProps }: {
    rowCount: number;
    rowComponent: ComponentType<Record<string, unknown>>;
    rowProps: Record<string, unknown>;
  }) => (
    <div>
      {Array.from({ length: rowCount }, (_, index) => (
        <Row key={index} index={index} style={{}} ariaAttributes={{}} {...rowProps} />
      ))}
    </div>
  ),
}));

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

class ResizeObserverStub {
  private readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe() {
    this.callback([{ contentRect: { width: 1000, height: 700 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }
  disconnect() {}
}

describe('CompareView and Sync Play helpers', () => {
  const playSpy = vi.fn().mockResolvedValue(undefined);
  const pauseSpy = vi.fn();

  beforeEach(() => {
    resetKeyScopes();
    playSpy.mockClear();
    pauseSpy.mockClear();
    Object.assign(globalThis, { ResizeObserver: ResizeObserverStub });
    Object.defineProperty(HTMLMediaElement.prototype, 'play', {
      configurable: true,
      writable: true,
      value: playSpy,
    });
    Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
      configurable: true,
      writable: true,
      value: pauseSpy,
    });

    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    resetKeyScopes();
  });

  test('pure Sync Play and quality comparison helpers compute expected winners, offsets, and drift', () => {
    const high = makeVideo('a', { width: 3840, height: 2160, videoBitrate: 12_000_000, fps: 60 });
    const low = makeVideo('b', { width: 1920, height: 1080, videoBitrate: 4_000_000, fps: 30 });
    expect(resolveCompareWinners(high, low)).toEqual({ resolution: 'a', bitrate: 'a', fps: 'a' });
    expect(resolveCompareWinners(high, { ...high, id: 'c' })).toEqual({ resolution: 'tie', bitrate: 'tie', fps: 'tie' });

    expect(computeSyncedTimeB(30, -25, 40)).toEqual({ targetTime: 5, inRange: true });
    expect(computeSyncedTimeB(10, -25, 40)).toEqual({ targetTime: 0, inRange: false });
    expect(computeSyncedTimeB(70, -25, 40)).toEqual({ targetTime: 40, inRange: false });

    expect(shouldCorrectDrift(10.05, 10.0)).toBe(false);
    expect(shouldCorrectDrift(10.25, 10.0)).toBe(true);

    const sampleClip: PartialClip = {
      aId: 'm',
      bId: 'p',
      relation: 'partial',
      state: 'confirmed',
      shorterId: 'p',
      segments: [
        { startA: 10, startB: 0, lengthSecs: 8, soundSimilarity: 90, pictureState: 'unconfirmed', pictureSimilarity: null },
        { startA: 50, startB: 12, lengthSecs: 15, soundSimilarity: 98, pictureState: 'confirmed', pictureSimilarity: 99 },
      ],
      coverage: 0.6,
      soundSimilarity: 95,
      pictureSimilarity: 99,
    };
    expect(findPartialClipSync('m', 'p', [sampleClip])).toMatchObject({
      initialTimeSecs: 50,
      initialOffsetBSecs: -38,
    });
    expect(findPartialClipSync('p', 'm', [sampleClip])).toMatchObject({
      initialTimeSecs: 12,
      initialOffsetBSecs: 38,
    });
    expect(findPartialClipSync('m', 'c', [], {
      m: { offsetSecs: 0, anchorMasterSecs: 0 },
      c: { offsetSecs: -22.5, anchorMasterSecs: 30 },
    })).toEqual({
      initialTimeSecs: 30,
      initialOffsetBSecs: -22.5,
      segments: [],
    });
    expect(findPartialClipSync('m', 'z', [], {
      m: { offsetSecs: 10, anchorMasterSecs: 30 },
      z: { offsetSecs: 4, anchorMasterSecs: 0 },
    })).toEqual({
      initialTimeSecs: 10,
      initialOffsetBSecs: -6,
      segments: [],
    });
    expect(findPartialClipSync('m', 'missing', [sampleClip])).toBeNull();
  });

  test('renders panes, highlights quality winners, swaps sides, controls playback/rate/offset/audio, and applies undoable decisions', async () => {
    const videoA = makeVideo('vid-a', {
      filename: 'Master_4K.mp4',
      path: 'D:\\Media\\Master_4K.mp4',
      width: 3840,
      height: 2160,
      videoBitrate: 15_000_000,
      fps: 60,
      durationSecs: 120,
      sizeBytes: 90_000_000,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
    const videoB = makeVideo('vid-b', {
      filename: 'Copy_1080.mp4',
      path: 'D:\\Media\\Copy_1080.mp4',
      width: 1920,
      height: 1080,
      videoBitrate: 5_000_000,
      fps: 30,
      durationSecs: 60,
      sizeBytes: 30_000_000,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });

    useStore.getState().setVideos([videoA, videoB]);
    useStore.getState().openCompare('vid-a', 'vid-b', {
      suggestedKeeperId: 'vid-a',
      initialTimeSecs: 30,
      initialOffsetBSecs: -20,
    });

    const { container } = render(<CompareView />);

    const paneA = screen.getByRole('region', { name: 'Compare video A' });
    const paneB = screen.getByRole('region', { name: 'Compare video B' });
    expect(within(paneA).getByText('Master_4K.mp4')).toBeTruthy();
    expect(within(paneB).getByText('Copy_1080.mp4')).toBeTruthy();
    expect(within(paneA).getByText('Keeper')).toBeTruthy();
    expect(paneA.querySelectorAll('.compare-spec.winner')).toHaveLength(3);
    expect(paneB.querySelectorAll('.compare-spec.winner')).toHaveLength(0);
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('-20.0s');

    // Swap sides flips panes and negates offset (-20s -> +20s).
    await userEvent.click(screen.getByRole('button', { name: 'Swap sides' }));
    expect(within(screen.getByRole('region', { name: 'Compare video A' })).getByText('Copy_1080.mp4')).toBeTruthy();
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('+20.0s');
    await userEvent.click(screen.getByRole('button', { name: 'Swap sides' }));
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('-20.0s');

    // Offset adjustment and reset inside popover.
    await userEvent.click(screen.getByRole('button', { name: 'Video B sync offset' }));
    await userEvent.click(screen.getByRole('button', { name: '+1s' }));
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('-19.0s');
    await userEvent.click(screen.getByRole('button', { name: 'Reset B offset' }));
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('+0.0s');

    // Escape closes the open offset popover before closing CompareView.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().compareSession).not.toBeNull();

    // Sync Play mounts both videos, changes rate, steps frame, switches audio, and pauses.
    await userEvent.click(screen.getByRole('button', { name: 'Sync play' }));
    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(2);
    expect(videos[0]?.muted).toBe(false);
    expect(videos[1]?.muted).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Audio B' }));
    expect(videos[0]?.muted).toBe(true);
    expect(videos[1]?.muted).toBe(false);

    await userEvent.click(screen.getByRole('button', { name: 'Mute both' }));
    expect(videos[0]?.muted).toBe(true);
    expect(videos[1]?.muted).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Playback speed' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: '0.5x' }));
    expect(videos[0]?.playbackRate).toBe(0.5);
    expect(videos[1]?.playbackRate).toBe(0.5);

    await userEvent.click(screen.getByRole('button', { name: 'Step forward 1 frame' }));
    expect(screen.getByRole('button', { name: 'Sync play' })).toBeTruthy();

    // Pressing Space while range scrubber has focus still toggles Sync Play instead of being swallowed.
    const scrub = screen.getByRole('slider', { name: 'Synchronized seek' });
    scrub.focus();
    fireEvent.keyDown(scrub, { key: ' ' });
    expect(screen.getByRole('button', { name: 'Pause both' })).toBeTruthy();
    fireEvent.keyDown(scrub, { key: '.' });
    expect(screen.getByRole('button', { name: 'Sync play' })).toBeTruthy();

    // Global mute forces both muted even with Audio A active.
    await userEvent.click(screen.getByRole('button', { name: 'Audio A' }));
    act(() => {
      useStore.setState({
        settings: {
          ...useStore.getState().settings,
          globalMute: true,
        },
      });
    });
    expect(videos[0]?.muted).toBe(true);

    // Decision Keep A / Delete B closes CompareView and can be undone atomically.
    await userEvent.click(screen.getByRole('button', { name: /Keep A/ }));
    expect(useStore.getState().compareSession).toBeNull();
    expect(useStore.getState().videos.find((v) => v.id === 'vid-a')?.status).toBe('keep');
    expect(useStore.getState().videos.find((v) => v.id === 'vid-b')?.status).toBe('delete');

    act(() => {
      useStore.getState().undo();
    });
    expect(useStore.getState().videos.find((v) => v.id === 'vid-a')?.status).toBe('pending');
    expect(useStore.getState().videos.find((v) => v.id === 'vid-b')?.status).toBe('pending');
  });

  test('supports 3+ candidate switching, single playable fallback, Escape closing, and delete cleanup', async () => {
    const a = makeVideo('cand-a', { filename: 'ClipA.mp4', videoCodec: 'h264', compatible: true, durationSecs: 20 });
    const b = makeVideo('cand-b', { filename: 'ClipB.avi', path: 'D:\\Media\\ClipB.avi', videoCodec: 'mpeg4', compatible: false, durationSecs: 20 });
    const c = makeVideo('cand-c', { filename: 'ClipC.mp4', videoCodec: 'h264', compatible: true, durationSecs: 25 });

    const openVideo = vi.fn().mockResolvedValue(true);
    Object.assign(window, { electronAPI: { openVideo } });

    useStore.getState().setVideos([a, b, c]);
    useStore.getState().openCompare('cand-a', 'cand-b', { candidateIds: ['cand-a', 'cand-b', 'cand-c'] });

    const { container } = render(<CompareView />);
    expect(screen.getByText('Comparing 2 of 3 videos side by side')).toBeTruthy();
    expect(screen.getByText('Unsupported codec for built-in playback')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    expect(openVideo).toHaveBeenCalledWith(b.path);

    // Sync Play still works with only one web-playable side.
    await userEvent.click(screen.getByRole('button', { name: 'Sync play' }));
    expect(container.querySelectorAll('video')).toHaveLength(1);

    // Switching pane B candidate via dropdown replaces it with ClipC.
    await userEvent.selectOptions(screen.getByLabelText('Select video B'), 'cand-c');
    expect(screen.queryByText('Unsupported codec for built-in playback')).toBeNull();

    // Deleting active video closes active compareSession cleanly.
    act(() => {
      useStore.getState().removeDeletedVideos([c.path]);
    });
    expect(useStore.getState().compareSession).toBeNull();

    // Re-open with remaining a and b, and test Escape closing.
    act(() => {
      useStore.getState().openCompare('cand-a', 'cand-b');
    });
    expect(useStore.getState().compareSession).not.toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useStore.getState().compareSession).toBeNull();
  });

  test('launches CompareView from DuplicateGroupsView and PartialClipsView with group context and match alignment', async () => {
    const master = makeVideo('00000000000000aa', { filename: 'master.mp4', durationSecs: 180, width: 1920, height: 1080 });
    const dup = makeVideo('00000000000000cc', { filename: 'dup.mp4', durationSecs: 180, width: 1280, height: 720 });
    const clip = makeVideo('00000000000000bb', { filename: 'clip.mp4', durationSecs: 25, width: 1920, height: 1080 });
    const partial: PartialClip = {
      aId: master.id,
      bId: clip.id,
      relation: 'partial',
      state: 'confirmed',
      shorterId: clip.id,
      segments: [{ startA: 45, startB: 5, lengthSecs: 20, soundSimilarity: 97, pictureState: 'confirmed', pictureSimilarity: 99 }],
      coverage: 0.8,
      soundSimilarity: 97,
      pictureSimilarity: 99,
    };

    useStore.setState({
      videos: [master, dup, clip],
      filteredVideos: [master, dup, clip],
      duplicateGroups: [makeDuplicateGroup({ id: 'grp-1', videoIds: [dup.id, master.id], suggestedKeeperId: master.id })],
      duplicateGroupsMode: true,
      partialClips: [partial],
      partialClipsKinds: DEFAULT_PARTIAL_CLIP_KINDS,
    } as Partial<ReturnType<typeof useStore.getState>>);

    const { rerender } = render(
      <DuplicateGroupsView
        onFindDuplicates={vi.fn()}
        onSwitchDuplicateMethod={vi.fn()}
        onOpenDuplicateSettings={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(useStore.getState().compareSession).toEqual({
      aId: master.id,
      bId: dup.id,
      candidateIds: [dup.id, master.id],
      suggestedKeeperId: master.id,
      title: 'Compare duplicate group',
    });

    useStore.getState().closeCompare();
    rerender(<PartialClipsView />);
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));
    expect(useStore.getState().compareSession).toMatchObject({
      aId: master.id,
      bId: clip.id,
      candidateIds: [master.id, clip.id],
      initialTimeSecs: 45,
      initialOffsetBSecs: -40,
      suggestedKeeperId: master.id,
      title: 'Compare matching clips',
    });

    // Library Compare automatically applies Partial Clips sync alignment when a partial clip match exists.
    useStore.getState().closeCompare();
    useStore.getState().openCompare(master.id, clip.id);
    expect(useStore.getState().compareSession).toMatchObject({
      aId: master.id,
      bId: clip.id,
      initialTimeSecs: 45,
      initialOffsetBSecs: -40,
    });
  });

  test('auto-syncs when switching Partial Clips candidates and protects against stray seek timeupdates', async () => {
    const master = makeVideo('m-1', { filename: 'master.mp4', durationSecs: 200 });
    const clipA = makeVideo('c-1', { filename: 'clipA.mp4', durationSecs: 20 });
    const clipB = makeVideo('c-2', { filename: 'clipB.mp4', durationSecs: 30 });

    const clips: PartialClip[] = [
      {
        aId: master.id,
        bId: clipA.id,
        relation: 'partial',
        state: 'confirmed',
        shorterId: clipA.id,
        segments: [{ startA: 20, startB: 2, lengthSecs: 10, soundSimilarity: 95, pictureState: 'confirmed', pictureSimilarity: 98 }],
        coverage: 0.5,
        soundSimilarity: 95,
        pictureSimilarity: 98,
      },
      {
        aId: master.id,
        bId: clipB.id,
        relation: 'partial',
        state: 'confirmed',
        shorterId: clipB.id,
        segments: [{ startA: 85, startB: 5, lengthSecs: 18, soundSimilarity: 96, pictureState: 'confirmed', pictureSimilarity: 99 }],
        coverage: 0.6,
        soundSimilarity: 96,
        pictureSimilarity: 99,
      },
    ];

    useStore.setState({
      videos: [master, clipA, clipB],
      filteredVideos: [master, clipA, clipB],
      partialClips: clips,
    });

    useStore.getState().openCompare(master.id, clipA.id, {
      candidateIds: [master.id, clipA.id, clipB.id],
      title: 'Compare matching clips',
    });

    const { container } = render(<CompareView />);
    const currentTimeLabel = () => container.querySelector('.compare-scrub-row .compare-time-label')?.textContent;
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('-18.0s');
    expect(currentTimeLabel()).toBe('0:20');

    // Switching candidate B to clipB immediately re-computes offset (-80.0s) and jumps to 1:25.
    await userEvent.selectOptions(screen.getByLabelText('Select video B'), clipB.id);
    expect(screen.getByTestId('compare-offset-value').textContent).toBe('-80.0s');
    expect(currentTimeLabel()).toBe('1:25');

    // Start Sync Play and simulate Chromium async seeking=true emitting a 0s timeupdate before seeked.
    await userEvent.click(screen.getByRole('button', { name: 'Sync play' }));
    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(2);
    const vidA = videos[0]!;
    Object.defineProperty(vidA, 'duration', { configurable: true, value: 200 });
    Object.defineProperty(vidA, 'seeking', { configurable: true, writable: true, value: true });
    fireEvent.loadedMetadata(vidA);
    Object.defineProperty(vidA, 'currentTime', { configurable: true, writable: true, value: 0 });
    fireEvent.timeUpdate(vidA);
    expect(currentTimeLabel()).toBe('1:25');

    // Once seeked fires at 85s, sharedTime unlocks cleanly.
    Object.defineProperty(vidA, 'seeking', { configurable: true, writable: true, value: false });
    Object.defineProperty(vidA, 'currentTime', { configurable: true, writable: true, value: 85 });
    fireEvent.seeked(vidA);
    fireEvent.timeUpdate(vidA);
    expect(currentTimeLabel()).toBe('1:25');
  });
});
