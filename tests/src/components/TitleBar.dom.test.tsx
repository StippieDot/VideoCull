// @vitest-environment jsdom

import { act, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import TitleBar from '../../../src/components/TitleBar';
import useStore from '../../../src/store';
import type { PowerState } from '../../../src/types';

const LOCATION_ACTIONS = { reviewFolder: vi.fn(), regenerateThumbnails: vi.fn(), findDuplicates: vi.fn(), openDuplicateSettings: vi.fn(), openFolderSearch: vi.fn(), openRecent: vi.fn(), switchDuplicateMethod: vi.fn() };

function installElectronApiMock(power: PowerState) {
  const electronAPI = {
    getPowerState: vi.fn().mockResolvedValue(power),
    onPowerState: vi.fn(() => () => {}),
    getProcessingPauseState: vi.fn().mockResolvedValue({ status: 'paused' }),
    onProcessingPauseState: vi.fn(() => () => {}),
    openAppMenu: vi.fn().mockResolvedValue(true),
    runCommand: vi.fn().mockResolvedValue(true),
    setTaskbarProgress: vi.fn(),
    setProcessingPaused: vi.fn().mockResolvedValue({ status: 'running' }),
  };
  (window as unknown as { electronAPI: typeof electronAPI }).electronAPI = electronAPI;
  return electronAPI;
}

describe('TitleBar', () => {
  beforeEach(() => {
    useStore.setState({
      directories: ['D:\\Videos'],
      isScanning: false,
      isGenerating: true,
      genProgress: { current: 250, total: 1000, phase: 'thumbnails' },
      isFindingDuplicates: false,
      reviewMode: false,
      duplicateGroupsMode: false,
    });
  });

  test('shows what is processing, how far it is and that it is paused', async () => {
    installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    const { container } = render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    expect(screen.getByRole('status').textContent).toBe(`Thumbnails250 / ${(1000).toLocaleString()}`);
    await screen.findByText('Paused');
    expect(container.querySelector<HTMLElement>('.title-bar-progress-fill')?.style.width).toBe('25%');
    // The folder stays in the centre while processing.
    expect(screen.getByRole('button', { name: 'Videos' })).toBeTruthy();
  });

  test('duplicate stages that compare pairs show a percentage instead of the pair count', () => {
    installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    useStore.setState({
      isGenerating: false,
      isFindingDuplicates: true,
      duplicateProgress: { stage: 'Comparing pHashes', current: 4_500_000, total: 8_525_176 },
    });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);
    expect(screen.getByRole('status').textContent).toBe('Comparing pHashes52%');
    expect(screen.getByRole('button', { name: 'Pause processing' })).toBeTruthy();
  });

  test('scan-only work has no pause controls or paused label, but keeps the finish actions', async () => {
    const api = installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    useStore.setState({ isGenerating: false, isScanning: true, scanProgress: { found: 40, currentFile: '' } });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    await waitFor(() => expect(api.getProcessingPauseState).toHaveBeenCalled());
    expect(screen.queryByText('Paused')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Pause|Resume) processing$/ })).toBeNull();
    act(() => screen.getByRole('button', { name: /Scanning/ }).click());
    const panel = screen.getByRole('menu', { name: 'Processing' });
    expect(panel.textContent).toContain('40 found');
    expect(panel.textContent).not.toContain('Paused');
    expect(screen.queryByRole('menuitem', { name: /^(Pause|Resume) Processing$/ })).toBeNull();
    expect(screen.getByRole('menuitemradio', { name: 'Sleep' })).toBeTruthy();
    expect(api.setProcessingPaused).not.toHaveBeenCalled();
  });

  test('offers resume while processing is paused', async () => {
    const api = installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    act(() => screen.getByRole('button', { name: 'Pause processing' }).click());
    expect(api.setProcessingPaused).toHaveBeenLastCalledWith(true);
    const resume = await screen.findByRole('button', { name: 'Resume processing' });
    act(() => resume.click());
    expect(api.setProcessingPaused).toHaveBeenLastCalledWith(false);
  });

  test('the status opens a panel with every running job, pause and what to do when finished', async () => {
    const api = installElectronApiMock({ processing: true, finishAction: 'sleep', countdown: null });
    useStore.setState({ isScanning: true, scanProgress: { found: 40, currentFile: '' } });
    const { container } = render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    const status = await screen.findByRole('button', { name: /Thumbnails/ });
    // Scanning runs too, and the chosen finish action shows on the status.
    expect(status.textContent).toContain('+1');
    await screen.findByLabelText('Then sleep');
    await waitFor(() => expect(api.setTaskbarProgress).toHaveBeenLastCalledWith({ mode: 'paused', fraction: 0.25 }));

    act(() => status.click());
    const panel = screen.getByRole('menu', { name: 'Processing' });
    expect([...container.ownerDocument.querySelectorAll('.processing-job-label')].map((label) => label.textContent))
      .toEqual(['Thumbnails', 'Scanning']);
    expect(panel.textContent).toContain('40 found');
    expect(screen.getByRole('menuitem', { name: 'Resume Processing' })).toBeTruthy();
    expect(panel.querySelector('[aria-checked="true"]')?.textContent).toBe('Sleep');
    act(() => screen.getByRole('menuitemradio', { name: 'Shut Down' }).click());
    expect(api.runCommand).toHaveBeenCalledWith('Actions > When Processing Finishes > Shut Down');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  test('the location in the centre opens its menu', async () => {
    installElectronApiMock({ processing: false, finishAction: 'none', countdown: null });
    useStore.setState({ isGenerating: false, videos: [], folderFilter: null });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    act(() => screen.getByRole('button', { name: 'Videos' }).click());
    expect(screen.getByRole('menu', { name: 'Videos' }).textContent).toContain('No videos in this session');
  });

  test('marked videos show with their size and start the delete flow', async () => {
    const api = installElectronApiMock({ processing: false, finishAction: 'none', countdown: null });
    useStore.setState({ isGenerating: false, stats: { ...useStore.getState().stats, delete: 0, deleteSize: 0 } });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);
    expect(screen.queryByRole('button', { name: /marked/ })).toBeNull();

    act(() => useStore.setState({ stats: { ...useStore.getState().stats, delete: 2, deleteSize: 2048 } }));
    const marked = screen.getByRole('button', { name: 'Delete 2 marked videos' });
    expect(marked.textContent).toBe('2 marked · 2 KB');
    act(() => marked.click());
    expect(api.runCommand).toHaveBeenCalledWith('Actions > Delete Marked Videos');
  });

  test('the delete button waits for a running scan', () => {
    const api = installElectronApiMock({ processing: false, finishAction: 'none', countdown: null });
    useStore.setState({ isScanning: true, stats: { ...useStore.getState().stats, delete: 2, deleteSize: 2048 } });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);
    const marked = screen.getByRole('button', { name: 'Delete 2 marked videos' }) as HTMLButtonElement;
    expect(marked.disabled).toBe(true);
    act(() => marked.click());
    expect(api.runCommand).not.toHaveBeenCalled();
    act(() => useStore.setState({ isScanning: false }));
    expect(marked.disabled).toBe(false);
  });

  test('the delete button cannot be pressed again while a delete runs', () => {
    const api = installElectronApiMock({ processing: false, finishAction: 'none', countdown: null });
    useStore.setState({ isScanning: false, isDeleting: true, stats: { ...useStore.getState().stats, delete: 2, deleteSize: 2048 } });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);
    const marked = screen.getByRole('button', { name: 'Delete 2 marked videos' }) as HTMLButtonElement;
    expect(marked.disabled).toBe(true);
    act(() => marked.click());
    expect(api.runCommand).not.toHaveBeenCalled();
    act(() => useStore.setState({ isDeleting: false }));
    expect(marked.disabled).toBe(false);
  });

  test('behind the privacy screen neither the folder nor the processing status is shown', async () => {
    installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    render(<TitleBar isPrivate onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('VideoCull')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /When processing finishes/ })).toBeNull();
  });

  test('lists queued actions in the status badge and Processing panel and allows removing or clearing them', () => {
    installElectronApiMock({ processing: true, finishAction: 'none', countdown: null });
    useStore.setState({
      queuedActions: [
        { id: 'q-1', kind: 'find-duplicates' },
        { id: 'q-2', kind: 'find-partial-clips' },
      ],
    });
    render(<TitleBar isPrivate={false} onOpenCommandPalette={() => {}} locationActions={LOCATION_ACTIONS} />);

    const status = screen.getByRole('button', { name: /Thumbnails/ });
    expect(status.textContent).toContain('+2');
    const badge = screen.getByRole('img', { name: '2 queued' });
    expect(badge.textContent).toBe('+2');
    act(() => status.click());

    const panel = screen.getByRole('menu', { name: 'Processing' });
    expect(panel.textContent).toContain('Queued next');
    expect(panel.textContent).toContain('1. Find Duplicates');
    expect(panel.textContent).toContain('2. Find Partial Clips');

    act(() => screen.getByRole('menuitem', { name: /1\. Find Duplicates/ }).click());
    expect(useStore.getState().queuedActions).toEqual([{ id: 'q-2', kind: 'find-partial-clips' }]);
    expect(screen.getByRole('menu', { name: 'Processing' })).toBeTruthy();

    act(() => useStore.getState().enqueueAction({ id: 'q-3', kind: 'regenerate-thumbnails', videoIds: ['a', 'b'] }));
    act(() => screen.getByRole('menuitem', { name: 'Clear Queue' }).click());
    expect(useStore.getState().queuedActions).toEqual([]);
  });
});
