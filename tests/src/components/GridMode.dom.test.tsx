// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, useState } from 'react';
import type { ComponentType, UIEventHandler } from 'react';
import { vi } from 'vitest';
import GridMode, { __test__ } from '../../../src/components/GridMode';
import CommandPalette from '../../../src/components/CommandPalette';
import { finishOutboundFileDrag } from '../../../src/fileDrag';
import { LIST_COLUMNS_STORAGE_KEY } from '../../../src/listColumns';
import useStore from '../../../src/store';
import { applyLanguageSetting } from '../../../src/i18n';
import { makeVideo } from '../../helpers/videoFactory';

const virtualListState = vi.hoisted(() => ({
  element: { scrollTop: 0 },
  visibleRows: { startIndex: 0, stopIndex: 0 },
  scrollToRow: vi.fn(),
}));

vi.mock('react-window', () => ({
  List: ({
    rowCount,
    rowComponent: RowComponent,
    listRef,
    onRowsRendered,
    onScroll,
  }: {
    rowCount: number;
    rowComponent: ComponentType<{ index: number; style: Record<string, unknown>; ariaAttributes: Record<string, unknown> }>;
    listRef?: { current: unknown };
    onScroll?: UIEventHandler<HTMLDivElement>;
    onRowsRendered?: (
      visibleRows: { startIndex: number; stopIndex: number },
      allRows: { startIndex: number; stopIndex: number }
    ) => void;
  }) => {
    if (listRef) listRef.current = { element: virtualListState.element, scrollToRow: virtualListState.scrollToRow };
    useEffect(() => {
      onRowsRendered?.(virtualListState.visibleRows, virtualListState.visibleRows);
    }, [onRowsRendered]);
    return (
      <div data-testid="virtual-list" onScroll={onScroll}>
        {Array.from({ length: rowCount }, (_, index) => (
          <div key={index} data-row-index={index}>
            <RowComponent index={index} style={{}} ariaAttributes={{}} />
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock('../../../src/components/VideoCard', () => ({
  default: ({
    video,
    onDragStart,
  }: {
    video: { id: string; filename: string; offline?: boolean };
    onDragStart?: (video: { id: string; filename: string; offline?: boolean }, event: React.DragEvent<HTMLDivElement>) => void;
  }) => (
    <div>
      <span>{video.filename}</span>
      <div
        className="card-info"
        data-video-id={video.id}
        draggable={!video.offline}
        onDragStart={(event) => onDragStart?.(video, event)}
      />
    </div>
  ),
}));

vi.mock('../../../src/components/ContextMenu', () => ({
  default: () => null,
  copyTextToClipboard: vi.fn().mockResolvedValue(undefined),
}));

class ResizeObserverStub {
  callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe() {
    this.callback([{ contentRect: { width: 800, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
  }

  disconnect() {}
}

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

function renderGrid() {
  return render(<GridMode onReviewFolder={vi.fn()} onRegenerateThumbnails={vi.fn().mockResolvedValue(undefined)} />);
}

describe('GridMode search', () => {
  beforeEach(() => {
    virtualListState.element.scrollTop = 0;
    virtualListState.visibleRows = { startIndex: 0, stopIndex: 0 };
    virtualListState.scrollToRow.mockReset();
    virtualListState.scrollToRow.mockImplementation(({ index }: { index: number }) => {
      virtualListState.element.scrollTop = index * 256;
    });
    Object.assign(globalThis, { ResizeObserver: ResizeObserverStub });
    Object.assign(window, {
      electronAPI: {
        saveConfig: vi.fn().mockResolvedValue(true),
        saveCacheAtomic: vi.fn().mockResolvedValue(true),
        saveReviewState: vi.fn().mockResolvedValue(true),
        openVideo: vi.fn().mockResolvedValue(true),
        openInExplorer: vi.fn().mockResolvedValue(true),
        startFileDrag: vi.fn(),
        getCommands: vi.fn().mockResolvedValue([]),
      },
    });
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([
      makeVideo('trip', { filename: 'Trip.mp4', path: 'D:\\Media\\Trip.mp4' }),
      makeVideo('meeting', { filename: 'Meeting.mp4', path: 'D:\\Media\\Meeting.mp4' }),
    ]);
  });

  afterEach(() => {
    finishOutboundFileDrag();
    vi.restoreAllMocks();
  });

  test('retitles the root folder header when the language changes', () => {
    useStore.getState().setVideos([
      makeVideo('root', { path: 'D:\\Media\\Root.mp4' }),
      makeVideo('nested', { path: 'D:\\Media\\Trips\\Nested.mp4' }),
    ]);
    useStore.setState({ groupByFolder: true });
    applyLanguageSetting('en');
    try {
      renderGrid();
      expect(screen.getByText('Root')).toBeTruthy();
      act(() => applyLanguageSetting('ja'));
      expect(screen.getByText('ルート')).toBeTruthy();
    } finally {
      act(() => applyLanguageSetting('auto'));
    }
  });

  test('keeps search outside the virtual list and reports matching videos', async () => {
    renderGrid();

    const searchbox = screen.getByRole('searchbox', { name: /search videos/i });
    expect(screen.getByTestId('virtual-list').contains(searchbox)).toBe(false);

    await userEvent.type(searchbox, 'trip');

    expect(await screen.findByText('1 of 2 videos')).toBeTruthy();
    expect(screen.getByText('Trip.mp4')).toBeTruthy();
    expect(screen.queryByText('Meeting.mp4')).toBeNull();
  });

  test('focuses search with Ctrl+F and clears it before clearing grid selection', async () => {
    useStore.getState().setGridSelectionIds(new Set(['trip']));
    renderGrid();

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    const searchbox = screen.getByRole('searchbox', { name: /search videos/i });
    expect(document.activeElement).toBe(searchbox);

    await userEvent.type(searchbox, 'trip');
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(useStore.getState().searchQuery).toBe('');
    expect(Array.from(useStore.getState().gridSelectionIds)).toEqual(['trip']);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(Array.from(useStore.getState().gridSelectionIds)).toEqual([]);
  });

  test('focuses search with the configured shortcut instead of hardcoded Ctrl+F', () => {
    useStore.getState().updateSettings({
      keySearch: { key: 'g', ctrl: true, shift: false, alt: false },
    });
    renderGrid();

    const searchbox = screen.getByRole('searchbox', { name: /search videos/i });

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    expect(document.activeElement).not.toBe(searchbox);

    fireEvent.keyDown(window, { key: 'g', ctrlKey: true });
    expect(document.activeElement).toBe(searchbox);
  });

  test('keeps native text selection and clipboard shortcuts inside the search field', () => {
    useStore.getState().updateSettings({
      keySearch: { key: 'c', ctrl: true, shift: false, alt: false },
    });
    useStore.getState().setSearchQuery('trip meeting');
    renderGrid();

    const searchbox = screen.getByRole('searchbox', { name: /search videos/i }) as HTMLInputElement;
    searchbox.focus();
    searchbox.setSelectionRange(0, 4);
    const copyEvent = new KeyboardEvent('keydown', {
      key: 'c',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });

    searchbox.dispatchEvent(copyEvent);

    expect(copyEvent.defaultPrevented).toBe(false);
    expect(searchbox.selectionStart).toBe(0);
    expect(searchbox.selectionEnd).toBe(4);
  });

  test('offers a clear action when search has no matches', async () => {
    renderGrid();

    await userEvent.type(screen.getByRole('searchbox', { name: /search videos/i }), 'missing');
    expect(await screen.findByText('No videos match your search.')).toBeTruthy();

    await userEvent.click(screen.getByText('Clear search'));

    await waitFor(() => expect(useStore.getState().searchQuery).toBe(''));
  });

  test('does not activate grid search while review mode is open', () => {
    useStore.setState({ reviewMode: true, searchQuery: 'trip' });
    renderGrid();

    const searchbox = screen.getByRole('searchbox', { name: /search videos/i });
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });

    expect(document.activeElement).not.toBe(searchbox);
    expect(useStore.getState().searchQuery).toBe('trip');
  });

  test('releases virtual row data when the grid unmounts', () => {
    const view = renderGrid();
    expect(__test__.hasActiveRowRuntime()).toBe(true);

    view.unmount();

    expect(__test__.hasActiveRowRuntime()).toBe(false);
  });

  test.each(['trip', ''])('closing the palette preserves grid search %j and selection', async (query) => {
    Element.prototype.scrollIntoView = vi.fn();
    useStore.getState().setSearchQuery(query);
    useStore.getState().setGridSelectionIds(new Set(['trip']));
    function GridWithPalette() {
      const [open, setOpen] = useState(true);
      return <>
        <GridMode onReviewFolder={vi.fn()} onRegenerateThumbnails={vi.fn().mockResolvedValue(undefined)} />
        {open && <CommandPalette onClose={() => setOpen(false)} />}
      </>;
    }
    render(<GridWithPalette />);
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog', { name: 'Quick open' })).toBeNull();
    expect(useStore.getState().searchQuery).toBe(query);
    expect(Array.from(useStore.getState().gridSelectionIds)).toEqual(['trip']);
  });

  test.each(['folder', 'video'] as const)('does not replay a consumed %s jump on remount and accepts another jump to the same target', (kind) => {
    useStore.getState().setGroupByFolder(false);
    const jump = () => {
      if (kind === 'folder') useStore.getState().requestGridFolderJump('D:\\Media');
      else useStore.getState().requestGridVideoJump('trip');
    };
    const view = renderGrid();
    act(jump);
    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(1);
    fireEvent.scroll(screen.getByTestId('virtual-list'), { target: { scrollTop: 640 } });
    view.unmount();
    virtualListState.element.scrollTop = 0;

    renderGrid();

    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(1);
    expect(virtualListState.element.scrollTop).toBe(640);
    act(jump);
    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(2);
  });

  test.each(['folder', 'video'] as const)('handles a new %s jump requested before the grid mounts', (kind) => {
    if (kind === 'folder') useStore.getState().requestGridFolderJump('D:\\Media');
    else useStore.getState().requestGridVideoJump('trip');

    renderGrid();

    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(1);
    expect(virtualListState.scrollToRow).toHaveBeenCalledWith(expect.objectContaining({ align: kind === 'folder' ? 'start' : 'center' }));
  });

  test.each(['folder', 'video'] as const)('keeps an unmatched %s jump pending until its target appears', (kind) => {
    if (kind === 'folder') useStore.getState().requestGridFolderJump('D:\\Media\\Other');
    else useStore.getState().requestGridVideoJump('other');
    renderGrid();
    expect(virtualListState.scrollToRow).not.toHaveBeenCalled();

    act(() => useStore.getState().setVideos([
      ...useStore.getState().videos,
      makeVideo('other', {}, 'D:\\Media\\Other'),
    ]));

    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(1);
  });

  test.each(['folder', 'video'] as const)('consumes a pending %s jump once under StrictMode', (kind) => {
    if (kind === 'folder') useStore.getState().requestGridFolderJump('D:\\Media');
    else useStore.getState().requestGridVideoJump('trip');

    render(<StrictMode><GridMode onReviewFolder={vi.fn()} onRegenerateThumbnails={vi.fn().mockResolvedValue(undefined)} /></StrictMode>);

    expect(virtualListState.scrollToRow).toHaveBeenCalledTimes(1);
  });

  test('defers hidden grid data updates until review closes', async () => {
    renderGrid();
    expect(await screen.findByText('Trip.mp4')).toBeTruthy();

    act(() => useStore.getState().setReviewMode(true));
    const updatedVideos = [
      makeVideo('trip', { filename: 'Updated trip.mp4', path: 'D:\\Media\\Trip.mp4' }),
      makeVideo('meeting', { filename: 'Meeting.mp4', path: 'D:\\Media\\Meeting.mp4' }),
    ];
    act(() => useStore.setState({ videos: updatedVideos, filteredVideos: updatedVideos }));

    expect(screen.getByText('Trip.mp4')).toBeTruthy();
    expect(screen.queryByText('Updated trip.mp4')).toBeNull();

    act(() => useStore.getState().setReviewMode(false));
    expect(await screen.findByText('Updated trip.mp4')).toBeTruthy();
  });

  test('keeps the videos in view where they are when a folder above them leaves the session', async () => {
    const old = Array.from({ length: 12 }, (_, index) => makeVideo(`old${index}`, { filename: `a${index}.mp4`, path: `C:\\Old\\a${index}.mp4` }));
    const kept = Array.from({ length: 6 }, (_, index) => makeVideo(`kept${index}`, { filename: `b${index}.mp4`, path: `D:\\Media\\b${index}.mp4` }));
    useStore.setState({ directory: 'C:\\Old', directories: ['C:\\Old', 'D:\\Media'] });
    useStore.getState().setVideos([...old, ...kept]);
    useStore.getState().setGroupByFolder(false);
    const rowOf = (name: string) => Number(screen.getByText(name).closest('[data-row-index]')?.getAttribute('data-row-index'));
    const first = renderGrid();
    await waitFor(() => expect(screen.getByText('b0.mp4')).toBeTruthy());
    const keptRow = rowOf('b0.mp4');
    expect(keptRow).toBeGreaterThan(0);
    first.unmount();
    // The kept folder's first row is at the top of the view, scrolled 40px past its top.
    virtualListState.visibleRows = { startIndex: keptRow, stopIndex: keptRow + 1 };
    renderGrid();
    await waitFor(() => expect(screen.getByText('b0.mp4')).toBeTruthy());
    // One card per row at this width: a row is the card height plus the gap.
    const rowHeight = 372;
    virtualListState.element.scrollTop = keptRow * rowHeight + 40;
    Object.assign(window.electronAPI, { unloadDirectory: vi.fn().mockResolvedValue(true) });

    await act(async () => { await useStore.getState().removeDirectory('C:\\Old'); });

    await waitFor(() => expect(rowOf('b0.mp4')).toBe(0));
    expect(virtualListState.element.scrollTop).toBe(40);
  });

  test('Reset everything on a selection is one undoable edit, offered from its notice', async () => {
    useStore.getState().setVideos([
      makeVideo('trip', { filename: 'Trip.mp4', status: 'keep', rating: 3, favorite: true, bookmarks: [4] }),
      makeVideo('meeting', { filename: 'Meeting.mp4', status: 'delete' }),
    ]);
    useStore.getState().setGridSelectionIds(new Set(['trip', 'meeting']));
    renderGrid();

    await userEvent.click(screen.getByRole('button', { name: /^Reset everything$/ }));

    expect(useStore.getState().videos.map(({ status, rating, favorite, bookmarks }) => ({ status, rating, favorite, bookmarks: bookmarks ?? [] }))).toEqual([
      { status: 'pending', rating: 0, favorite: false, bookmarks: [] },
      { status: 'pending', rating: 0, favorite: false, bookmarks: [] },
    ]);
    const notice = useStore.getState().toasts.find((toast) => toast.title === 'Reset everything');
    expect(notice?.actionLabel).toBe('Undo');

    act(() => notice?.action?.());
    expect(useStore.getState().videos.map((video) => video.status)).toEqual(['keep', 'delete']);
    expect(useStore.getState().videos[0]).toMatchObject({ rating: 3, favorite: true, bookmarks: [4] });
  });

  test('preserves the next surviving video offset when the visible pending batch disappears', async () => {
    useStore.getState().setVideos([
      makeVideo('a', { filename: 'a.mp4' }),
      makeVideo('b', { filename: 'b.mp4' }),
      makeVideo('c', { filename: 'c.mp4' }),
      makeVideo('d', { filename: 'd.mp4' }),
      makeVideo('e', { filename: 'e.mp4' }),
      makeVideo('f', { filename: 'f.mp4' }),
    ]);
    useStore.getState().setStatusFilter('pending');
    useStore.getState().setGroupByFolder(false);
    useStore.getState().setGridSelectionIds(new Set(['d', 'e']));
    virtualListState.visibleRows = { startIndex: 3, stopIndex: 4 };
    renderGrid();
    await waitFor(() => expect(screen.getByText('f.mp4')).toBeTruthy());
    virtualListState.element.scrollTop = 1000;

    await userEvent.click(screen.getByRole('button', { name: /^Delete$/ }));

    await waitFor(() => expect(virtualListState.element.scrollTop).toBe(256));
    expect(screen.getByText('f.mp4')).toBeTruthy();
  });

  test('preserves a surviving visible video offset when grouped pending rows rebuild', async () => {
    useStore.getState().setVideos([
      makeVideo('a0', { filename: 'a0.mp4', path: 'D:\\Media\\Folder A\\a0.mp4' }),
      makeVideo('a1', { filename: 'a1.mp4', path: 'D:\\Media\\Folder A\\a1.mp4' }),
      makeVideo('a2', { filename: 'a2.mp4', path: 'D:\\Media\\Folder A\\a2.mp4' }),
      makeVideo('a3', { filename: 'a3.mp4', path: 'D:\\Media\\Folder A\\a3.mp4' }),
      makeVideo('b0', { filename: 'b0.mp4', path: 'D:\\Media\\Folder B\\b0.mp4' }),
      makeVideo('b1', { filename: 'b1.mp4', path: 'D:\\Media\\Folder B\\b1.mp4' }),
    ]);
    useStore.getState().setStatusFilter('pending');
    useStore.getState().setGroupByFolder(true);
    useStore.getState().setGridSelectionIds(new Set(['a1', 'a2']));
    virtualListState.visibleRows = { startIndex: 6, stopIndex: 7 };
    renderGrid();
    await waitFor(() => expect(screen.getByText('b0.mp4')).toBeTruthy());
    virtualListState.element.scrollTop = 1500;

    await userEvent.click(screen.getByRole('button', { name: /^Delete$/ }));

    await waitFor(() => expect(virtualListState.element.scrollTop).toBe(756));
    expect(screen.getByText('b0.mp4')).toBeTruthy();
  });

  test('drags all selected online videos when dragging a selected card, or only the dragged unselected card', () => {
    const startFileDrag = vi.mocked(window.electronAPI!.startFileDrag);
    const alpha = makeVideo('alpha', { filename: 'Alpha.mp4', path: 'D:\\Media\\Alpha.mp4', thumbnails: ['C:\\Cache\\a.jpg'] });
    const beta = makeVideo('beta', { filename: 'Beta.mp4', path: 'D:\\Media\\Beta.mp4', offline: true });
    const gamma = makeVideo('gamma', { filename: 'Gamma.mp4', path: 'D:\\Media\\Gamma.mp4', thumbnails: ['C:\\Cache\\g.jpg'] });
    const delta = makeVideo('delta', { filename: 'Delta.mp4', path: 'D:\\Media\\Delta.mp4', thumbnails: ['C:\\Cache\\d.jpg'] });

    useStore.getState().setVideos([alpha, beta, gamma, delta]);
    useStore.getState().setGridSelectionIds(new Set(['alpha', 'beta', 'gamma']));
    renderGrid();

    const alphaInfo = document.querySelector('.card-info[data-video-id="alpha"]')!;
    fireEvent.dragStart(alphaInfo);
    expect(startFileDrag).toHaveBeenCalledWith({
      filePaths: ['D:\\Media\\Alpha.mp4', 'D:\\Media\\Gamma.mp4'],
      thumbnailPath: 'C:\\Cache\\a.jpg',
    });

    startFileDrag.mockClear();
    const deltaInfo = document.querySelector('.card-info[data-video-id="delta"]')!;
    fireEvent.dragStart(deltaInfo);
    expect(startFileDrag).toHaveBeenCalledWith({
      filePaths: ['D:\\Media\\Delta.mp4'],
      thumbnailPath: 'C:\\Cache\\d.jpg',
    });
  });

  test('renders docked header bar, switches between Grid and List view, and supports Compare 2', async () => {
    const onCompareVideos = vi.fn();
    useStore.getState().setVideos([
      makeVideo('trip', { filename: 'Trip.mp4', path: 'D:\\Media\\Trip.mp4' }),
      makeVideo('meeting', { filename: 'Meeting.mp4', path: 'D:\\Media\\Meeting.mp4' }),
    ]);

    render(
      <GridMode
        onReviewFolder={vi.fn()}
        onRegenerateThumbnails={vi.fn().mockResolvedValue(undefined)}
        onCompareVideos={onCompareVideos}
      />,
    );

    expect(document.querySelector('.grid-header-bar')).toBeTruthy();
    const gridBtn = screen.getByRole('button', { name: 'Grid view' });
    const listBtn = screen.getByRole('button', { name: 'List view' });
    expect(useStore.getState().gridViewMode).toBe('grid');
    expect(gridBtn.getAttribute('aria-pressed')).toBe('true');
    expect(listBtn.getAttribute('aria-pressed')).toBe('false');

    await userEvent.click(listBtn);
    expect(listBtn.getAttribute('aria-pressed')).toBe('true');
    expect(useStore.getState().gridViewMode).toBe('list');
    expect(document.querySelector('.grid-list-columns')).toBeTruthy();
    expect(document.querySelectorAll('.video-list-row')).toHaveLength(2);

    useStore.getState().setGridSelectionIds(new Set(['trip', 'meeting']));
    const compareBtn = await screen.findByRole('button', { name: 'Compare 2' });
    await userEvent.click(compareBtn);
    expect(onCompareVideos).toHaveBeenCalledWith(['meeting', 'trip']);

    await userEvent.click(gridBtn);
    expect(useStore.getState().gridViewMode).toBe('grid');
    expect(document.querySelector('.grid-list-columns')).toBeNull();
  });

  test('supports keyboard navigation, triage, rating, undo, and Review launch across Grid and List views', async () => {
    useStore.getState().setVideos([
      makeVideo('a', { filename: 'A.mp4', status: 'pending' }),
      makeVideo('b', { filename: 'B.mp4', status: 'pending' }),
      makeVideo('c', { filename: 'C.mp4', status: 'pending' }),
    ]);
    useStore.getState().setStatusFilter('pending');

    renderGrid();

    fireEvent.keyDown(window, { key: 'ArrowRight' });

    // Mark focused 'a' as Keep -> leaves pending filter and advances focus to 'b'.
    fireEvent.keyDown(window, { key: 'k' });
    expect(useStore.getState().videos.find((v) => v.id === 'a')?.status).toBe('keep');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['b', 'c']);

    // Rate focused 'b' 4 stars and favorite it.
    fireEvent.keyDown(window, { key: '4' });
    fireEvent.keyDown(window, { key: 'v' });
    expect(useStore.getState().videos.find((v) => v.id === 'b')).toMatchObject({ rating: 4, favorite: true });

    // Undo restores favorite, then rating, then Keep on 'a'.
    fireEvent.keyDown(window, { key: 'z' });
    expect(useStore.getState().videos.find((v) => v.id === 'b')?.favorite).toBe(false);
    fireEvent.keyDown(window, { key: 'z' });
    expect(useStore.getState().videos.find((v) => v.id === 'b')?.rating).toBe(0);

    // Move focus to 'c' with End, mark Delete, and verify Escape clears focus when nothing else is active.
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: 'd' });
    expect(useStore.getState().videos.find((v) => v.id === 'c')?.status).toBe('delete');

    // Enter on remaining focused 'b' enters Review Mode.
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(useStore.getState().reviewMode).toBe(true);
    act(() => useStore.getState().setReviewMode(false));

    // Escape clears active focus when search and selection are empty.
    expect(document.querySelector('.grid-mode')?.getAttribute('aria-activedescendant')).toBe('grid-item-b');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('.grid-mode')?.getAttribute('aria-activedescendant')).toBeNull();

    // When focus is on search input, triage keys do not trigger grid actions.
    const searchbox = screen.getByRole('searchbox', { name: /search videos/i });
    searchbox.focus();
    fireEvent.keyDown(searchbox, { key: 'd' });
    expect(useStore.getState().videos.find((v) => v.id === 'b')?.status).toBe('pending');
  });

  test('moveGridFocus clamps across grouped partial rows and skips headers', () => {
    const videos = [
      makeVideo('a0', { path: 'D:\\Media\\GroupA\\a0.mp4' }),
      makeVideo('a1', { path: 'D:\\Media\\GroupA\\a1.mp4' }),
      makeVideo('a2', { path: 'D:\\Media\\GroupA\\a2.mp4' }),
      makeVideo('b0', { path: 'D:\\Media\\GroupB\\b0.mp4' }),
      makeVideo('b1', { path: 'D:\\Media\\GroupB\\b1.mp4' }),
    ];
    const { rows } = __test__.buildGridRows(videos, 2, true, ['D:\\Media']);
    expect(__test__.moveGridFocus(rows, 'a1', 'down')).toEqual({ videoId: 'a2', rowIndex: 2 });
    expect(__test__.moveGridFocus(rows, 'a2', 'down')).toEqual({ videoId: 'b0', rowIndex: 4 });
    expect(__test__.moveGridFocus(rows, 'b1', 'up')).toEqual({ videoId: 'a2', rowIndex: 2 });
    expect(__test__.moveGridFocus(rows, 'a2', 'right')).toEqual({ videoId: 'b0', rowIndex: 4 });
    expect(__test__.moveGridFocus(rows, 'b0', 'left')).toEqual({ videoId: 'a2', rowIndex: 2 });
    expect(__test__.moveGridFocus(rows, null, 'down', 3)).toEqual({ videoId: 'b0', rowIndex: 4 });
  });

  test('supports clickable column sorting, persisted column picker, and column resize in Details view', async () => {
    window.localStorage.removeItem(LIST_COLUMNS_STORAGE_KEY);
    useStore.getState().setGridViewMode('list');
    useStore.getState().setVideos([
      makeVideo('small', { filename: 'small.mkv', sizeBytes: 100, videoCodec: 'hevc', totalBitrate: 1_000_000, status: 'delete' }),
      makeVideo('large', { filename: 'large.mp4', sizeBytes: 5000, videoCodec: 'av1', totalBitrate: 8_000_000, status: 'keep' }),
    ]);

    renderGrid();

    // Folder, Date, Bitrate, and Type start hidden by default.
    expect(screen.queryByRole('columnheader', { name: 'Folder' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Date' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Bitrate' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Type' })).toBeNull();

    // Header Group by folder button toggles folder grouping directly from List view.
    const groupBtn = screen.getByRole('button', { name: 'Group by folder' });
    const initialGrouped = useStore.getState().groupByFolder;
    expect(groupBtn.getAttribute('aria-pressed')).toBe(String(initialGrouped));
    await userEvent.click(groupBtn);
    expect(useStore.getState().groupByFolder).toBe(!initialGrouped);
    expect(groupBtn.getAttribute('aria-pressed')).toBe(String(!initialGrouped));
    await userEvent.click(groupBtn);
    expect(useStore.getState().groupByFolder).toBe(initialGrouped);

    // Sort by Size descending on first click, ascending on second click.
    await userEvent.click(screen.getByRole('button', { name: 'Size' }));
    expect(useStore.getState().sortBy).toBe('size');
    expect(useStore.getState().sortOrder).toBe('desc');
    expect(screen.getByRole('columnheader', { name: 'Size' }).getAttribute('aria-sort')).toBe('descending');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['large', 'small']);

    await userEvent.click(screen.getByRole('button', { name: 'Size' }));
    expect(useStore.getState().sortOrder).toBe('asc');
    expect(screen.getByRole('columnheader', { name: 'Size' }).getAttribute('aria-sort')).toBe('ascending');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['small', 'large']);

    // Sort by Codec and Status (visible by default).
    await userEvent.click(screen.getByRole('button', { name: 'Codec' }));
    expect(useStore.getState().sortBy).toBe('codec');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['large', 'small']);

    await userEvent.click(screen.getByRole('button', { name: 'Status' }));
    expect(useStore.getState().sortBy).toBe('status');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['large', 'small']);

    // Toggle Folder, Bitrate, Type on and FPS off via Choose columns menu (persisted).
    await userEvent.click(screen.getByRole('button', { name: 'Choose columns' }));
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Folder' }));
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Bitrate' }));
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Type' }));
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'FPS' }));
    expect(screen.getByRole('columnheader', { name: 'Folder' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Bitrate' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Type' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'FPS' })).toBeNull();
    const saved = JSON.parse(window.localStorage.getItem(LIST_COLUMNS_STORAGE_KEY)!);
    expect(saved.visible.folder).toBe(true);
    expect(saved.visible.bitrate).toBe(true);
    expect(saved.visible.type).toBe(true);
    expect(saved.visible.fps).toBe(false);

    // Sort by newly enabled Bitrate and Type headers.
    await userEvent.click(screen.getByRole('button', { name: 'Bitrate' }));
    expect(useStore.getState().sortBy).toBe('bitrate');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['large', 'small']);

    await userEvent.click(screen.getByRole('button', { name: 'Type' }));
    expect(useStore.getState().sortBy).toBe('type');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['small', 'large']);

    await userEvent.click(screen.getByRole('button', { name: 'Choose columns' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reset columns' }));
    expect(screen.queryByRole('columnheader', { name: 'Folder' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Bitrate' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Type' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Date' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'FPS' })).toBeTruthy();

    // Dragging Size column resizer updates width and persists; double-clicking resets to 86px.
    const sizeHeader = screen.getByRole('columnheader', { name: 'Size' });
    const sizeResizer = screen.getByRole('separator', { name: 'Resize Size column' });
    fireEvent.pointerDown(sizeResizer, { clientX: 100 });
    fireEvent(window, Object.assign(new Event('pointermove'), { clientX: 130 }));
    fireEvent(window, new Event('pointerup'));
    expect((sizeHeader as HTMLElement).style.width).toBe('116px');
    expect(JSON.parse(window.localStorage.getItem(LIST_COLUMNS_STORAGE_KEY)!).widths.size).toBe(116);

    fireEvent.doubleClick(sizeResizer);
    expect((sizeHeader as HTMLElement).style.width).toBe('86px');

    window.localStorage.removeItem(LIST_COLUMNS_STORAGE_KEY);
  });

  test('hosts Sort, Group by folder, and view-specific Card size / Columns in top bar, and sorts folders on Folder column click when grouped', async () => {
    window.localStorage.removeItem(LIST_COLUMNS_STORAGE_KEY);
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      gridViewMode: 'grid',
      groupByFolder: true,
      sortBy: 'name',
      sortOrder: 'asc',
      folderSortBy: 'name',
      folderSortOrder: 'asc',
      filteredVideos: [],
    });
    useStore.getState().setVideos([
      makeVideo('alpha', { filename: 'alpha.mp4', sizeBytes: 100, width: 1920, height: 1080 }, 'D:\\Media\\Beta'),
      makeVideo('zeta', { filename: 'zeta.mp4', sizeBytes: 5000, width: 3840, height: 2160 }, 'D:\\Media\\Alpha'),
    ]);

    renderGrid();

    // Grid view exposes Card size slider, Sort menu, and Group by folder in the top bar (no Columns button).
    expect(screen.getByRole('slider', { name: 'Card size' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose columns' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Group by folder' })).toBeTruthy();

    // Folder sort split pill appears directly beside Group by folder when grouped and toggles open/closed via second click.
    const folderSortBtn = screen.getByRole('button', { name: /^Sort folders/i });
    await userEvent.click(folderSortBtn);
    expect(await screen.findByRole('menuitemradio', { name: 'Folder size' })).toBeTruthy();
    await userEvent.click(folderSortBtn);
    expect(screen.queryByRole('menuitemradio', { name: 'Folder size' })).toBeNull();

    await userEvent.click(folderSortBtn);
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Folder size' }));
    expect(useStore.getState().folderSortBy).toBe('size');
    expect(useStore.getState().folderSortOrder).toBe('desc');
    await userEvent.click(screen.getByRole('button', { name: 'Folder sort direction: descending' }));
    expect(useStore.getState().folderSortOrder).toBe('asc');

    await userEvent.click(screen.getByRole('button', { name: /^Sort folders/i }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Unreviewed count' }));
    expect(useStore.getState().folderSortBy).toBe('unreviewed');
    expect(useStore.getState().folderSortOrder).toBe('desc');
    expect(screen.getByRole('button', { name: 'Sort folders, currently Unreviewed' })).toBeTruthy();

    // Video sort menu applies smart default descending order when picking Size.
    await userEvent.click(screen.getByRole('button', { name: /^Sort videos/i }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Size' }));
    expect(useStore.getState().sortBy).toBe('size');
    expect(useStore.getState().sortOrder).toBe('desc');

    // Reset folder sort back to Name ascending before testing Folder column header click below.
    await userEvent.click(screen.getByRole('button', { name: /^Sort folders/i }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Folder name' }));
    expect(useStore.getState().folderSortBy).toBe('name');
    expect(useStore.getState().folderSortOrder).toBe('asc');

    // Non-search filter updates header count to X of Y, shows Clear button, and empty state renders Clear all filters.
    await act(async () => {
      useStore.getState().toggleResolutionFilter('4k+');
    });
    expect(screen.getByText('1 of 2 videos')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear all filters' })).toBeTruthy();

    await act(async () => {
      useStore.getState().setStatusFilter('delete');
    });
    await userEvent.click(screen.getAllByRole('button', { name: 'Clear all filters' })[0]!);
    expect(screen.getByText('2 videos')).toBeTruthy();

    // Switching to List view swaps Card size slider for Columns button and hides redundant Video sort pill;
    // clicking Folder header while grouped flips folder order independently of Grid view.
    await userEvent.click(screen.getByRole('button', { name: 'List view' }));
    expect(screen.queryByRole('slider', { name: 'Card size' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sort videos/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Choose columns' }));
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Folder' }));

    await userEvent.click(screen.getByRole('button', { name: 'Folder' }));
    expect(useStore.getState().groupByFolder).toBe(true);
    expect(useStore.getState().sortBy).not.toBe('folder');
    expect(useStore.getState().folderSortOrder).toBe('desc');

    // Toggling Group by folder off keeps focus on the toggle button, hides Folder sort controls, and shows compact Group button.
    const groupToggle = screen.getByRole('button', { name: 'Group by folder' });
    await userEvent.click(groupToggle);
    expect(useStore.getState().groupByFolder).toBe(false);
    expect(document.activeElement).toBe(groupToggle);
    expect(screen.queryByRole('button', { name: /^Sort folders/i })).toBeNull();

    // Switching back to Grid view restores Grid's independent sortBy ('size' desc, grouped by folder).
    await userEvent.click(screen.getByRole('button', { name: 'Grid view' }));
    expect(screen.getByRole('button', { name: /^Sort videos/i })).toBeTruthy();
    expect(useStore.getState().sortBy).toBe('size');
    expect(useStore.getState().sortOrder).toBe('desc');
    expect(useStore.getState().groupByFolder).toBe(true);

    window.localStorage.removeItem(LIST_COLUMNS_STORAGE_KEY);
  });
});
