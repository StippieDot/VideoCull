import { useGridPaint } from './useGridPaint';
import {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useLayoutEffect,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type UIEvent as ReactUIEvent,
} from 'react';
import { List } from 'react-window';
import type { ListImperativeAPI, RowComponentProps } from 'react-window';
import type { FolderSortField, GridViewMode, Video } from '../types';
import useStore, { hasActiveFilters, hasNonSearchFilters, runWithUndoAction } from '../store';
import useActiveValue from '../hooks/useActiveValue';
import {
  LIST_COLUMNS,
  LIST_SCROLLBAR_GUTTER,
  clampColumnWidth,
  getAvailableSortOptions,
  getDefaultListColumnState,
  getDefaultSortOrder,
  getSortFieldLabel,
  isColumnAvailableForFeatures,
  loadListColumnState,
  resolveRenderedColumns,
  saveListColumnState,
  type ListColumnState,
  type RenderedListColumn,
} from '../listColumns';
import VideoCard from './VideoCard';
import VideoListRow from './VideoListRow';
import AppMenu, { type AppMenuItem } from './AppMenu';
import { getRangeTrackStyle } from './RangeSlider';
import { formatSize, getFolderLabel, getFolderPath, isFolderInside, isPlayableInReview } from '../utils';
import { resolveGridDragVideos, startVideoFileDrag } from '../fileDrag';
import { matchesKeybind } from '../keybinds';
import { tagForKey } from '../tags';
import TagBar from './TagBar';
import { hasBlockingKeyScope } from '../keyScope';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  Columns2,
  Eraser,
  FolderOpen,
  Grid3X3,
  List as ListIcon,
  Maximize2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import ContextMenu, { copyTextToClipboard } from './ContextMenu';
import {
  buildCopyPathSuccessDetail,
  buildFolderHeaderMenu,
  buildLibraryGridVideoMenu,
  buildTagMenu,
  RESET_EVERYTHING_HINT,
} from './contextMenuBuilders';
import './GridMode.css';
import { opensExternally, openVideoExternally, playsExternally, revealInExplorer } from '../appCommands';
import { formatNumber, useI18n, useT, type Locale, type MessageKey } from '../i18n';

const BASE_CARD_WIDTH = 450;
const BASE_CARD_HEIGHT = 360;
const FOLDER_SORT_LABEL_KEYS: Record<FolderSortField, MessageKey> = {
  name: 'grid.folderSortName',
  size: 'grid.folderSortSize',
  unreviewed: 'grid.folderSortUnreviewed',
};
const GAP = 12;
const HEADER_HEIGHT = 44;
const LIST_ROW_HEIGHT = 48;
const LIST_COLUMNS_BAR_HEIGHT = 32;

let persistedGridScroll = { directory: null as string | null, viewMode: null as GridViewMode | null, offset: 0 };

interface HeaderRow {
  type: 'header';
  label: string;
  folderPath: string;
  count: number;
  videoIds: string[];
}

interface CardsRow {
  type: 'cards';
  videoIds: string[];
}

type RowItem = HeaderRow | CardsRow;

interface GridModeProps {
  onReviewFolder: (folderPath: string) => void;
  onRegenerateThumbnails: (videos: Video[]) => Promise<void>;
  onCompareVideos?: (videoIds: [string, string]) => void;
}

interface GridRowData {
  rows: RowItem[];
  videosById: Map<string, Video>;
  folderSizeByPath: Map<string, number>;
  filteredFolderSizeByPath: Map<string, number>;
  viewMode: GridViewMode;
  groupByFolder: boolean;
  directories: string[];
  hasHeaders: boolean;
  listColumns: RenderedListColumn[];
  listTableWidth: number;
  viewportWidth: number;
  columnWidth: number;
  cardHeight: number;
  selectedIds: Set<string>;
  focusedVideoId: string | null;
  isSelectionMode: boolean;
  handleCardClick: (video: Video, event: ReactMouseEvent) => void;
  handleCardPlay: (video: Video, event: ReactMouseEvent) => void;
  handleCardContextMenu: (video: Video, event: ReactMouseEvent) => void;
  handleCardDragStart: (video: Video, event: React.DragEvent<HTMLDivElement>) => void;
  onReviewFolder: (folderPath: string) => void;
  onHeaderContextMenu: (item: HeaderRow, event: ReactMouseEvent) => void;
  persistCurrentScroll: () => void;
  toggleSelection: (video: Video, event: ReactMouseEvent) => void;
}

interface GridRowRenderSignals {
  locale: Locale;
  viewMode: GridViewMode;
  cardHeight: number;
  columnWidth: number;
  listColumnsVersion: number;
  listTableWidth: number;
  viewportWidth: number;
  focusedVideoId: string | null;
  rowContentVersion: number;
  selectionVersion: number;
}

interface GridRowsResult {
  rows: RowItem[];
  headerIndexes: number[];
  filteredVideoIds: string[];
}

interface CachedGridRows extends GridRowsResult {
  viewMode: GridViewMode;
  columnCount: number;
  directoriesKey: string;
  groupByFolder: boolean;
  /** Rows hold the folder label, whose "Root" is translated. */
  locale: Locale;
}

interface GridScrollAnchor {
  videoId: string;
  viewportOffset: number;
}

let gridRowRuntime: GridRowData | null = null;
let gridRowRuntimeOwner: symbol | null = null;

function formatFolderSize(bytes: number): string {
  return formatSize(bytes).replace(/\.0\s/, ' ').replace(/\s/g, '');
}

function sameVideoIdOrder(videos: Video[], ids: string[]) {
  if (videos.length !== ids.length) return false;
  for (let i = 0; i < videos.length; i += 1) {
    if (videos[i]?.id !== ids[i]) return false;
  }
  return true;
}

function buildGridRows(
  filteredVideos: Video[],
  columnCount: number,
  groupByFolder: boolean,
  directories: string[]
): GridRowsResult {
  const filteredVideoIds = filteredVideos.map((video) => video.id);

  if (!groupByFolder) {
    const rows: RowItem[] = [];
    for (let i = 0; i < filteredVideoIds.length; i += columnCount) {
      rows.push({ type: 'cards', videoIds: filteredVideoIds.slice(i, i + columnCount) });
    }
    return { rows, headerIndexes: [], filteredVideoIds };
  }

  const groups: Array<{ label: string; folderPath: string; videoIds: string[] }> = [];
  let currentLabel: string | null = null;
  let currentFolderPath: string | null = null;
  let currentGroupIds: string[] = [];

  for (const video of filteredVideos) {
    const label = getFolderLabel(video, directories);
    const folderPath = getFolderPath(video);
    if (label !== currentLabel) {
      if (currentLabel !== null && currentFolderPath !== null && currentGroupIds.length > 0) {
        groups.push({ label: currentLabel, folderPath: currentFolderPath, videoIds: currentGroupIds });
      }
      currentLabel = label;
      currentFolderPath = folderPath;
      currentGroupIds = [];
    }
    currentGroupIds.push(video.id);
  }

  if (currentLabel !== null && currentFolderPath !== null && currentGroupIds.length > 0) {
    groups.push({ label: currentLabel, folderPath: currentFolderPath, videoIds: currentGroupIds });
  }

  const rows: RowItem[] = [];
  const headerIndexes: number[] = [];
  for (const group of groups) {
    if (groups.length > 1) {
      headerIndexes.push(rows.length);
      rows.push({
        type: 'header',
        label: group.label,
        folderPath: group.folderPath,
        count: group.videoIds.length,
        videoIds: group.videoIds,
      });
    }
    for (let i = 0; i < group.videoIds.length; i += columnCount) {
      rows.push({ type: 'cards', videoIds: group.videoIds.slice(i, i + columnCount) });
    }
  }

  return { rows, headerIndexes, filteredVideoIds };
}

function getLastSelectedIdInOrder(ids: Set<string>, indexById: Map<string, number>): string | null {
  let lastSelectedId: string | null = null;
  let lastSelectedIndex = -1;

  for (const id of ids) {
    const index = indexById.get(id);
    if (index === undefined || index < lastSelectedIndex) continue;
    lastSelectedIndex = index;
    lastSelectedId = id;
  }

  return lastSelectedId;
}

function getRangeAnchorIdForSelection(
  ids: Set<string>,
  targetIndex: number,
  indexById: Map<string, number>
): string | null {
  let firstSelectedId: string | null = null;
  let firstSelectedIndex = Number.POSITIVE_INFINITY;
  let nearestBeforeId: string | null = null;
  let nearestBeforeIndex = -1;
  let nearestAtOrBeforeId: string | null = null;
  let nearestAtOrBeforeIndex = -1;
  let hasAfter = false;

  for (const id of ids) {
    const index = indexById.get(id);
    if (index === undefined) continue;

    if (index < firstSelectedIndex) {
      firstSelectedIndex = index;
      firstSelectedId = id;
    }

    if (index < targetIndex && index > nearestBeforeIndex) {
      nearestBeforeIndex = index;
      nearestBeforeId = id;
    }

    if (index <= targetIndex && index > nearestAtOrBeforeIndex) {
      nearestAtOrBeforeIndex = index;
      nearestAtOrBeforeId = id;
    }

    if (index > targetIndex) {
      hasAfter = true;
    }
  }

  if (!firstSelectedId) return null;
  if (nearestBeforeId && hasAfter) return nearestBeforeId;
  if (nearestAtOrBeforeId) return nearestAtOrBeforeId;
  return firstSelectedId;
}

export type FocusDirection = 'left' | 'right' | 'up' | 'down' | 'home' | 'end';

function moveGridFocus(
  rows: RowItem[],
  currentId: string | null,
  direction: FocusDirection,
  fallbackStartRowIndex = 0,
): { videoId: string; rowIndex: number } | null {
  const cardRows: Array<{ rowIndex: number; videoIds: string[] }> = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row?.type === 'cards' && row.videoIds.length > 0) {
      cardRows.push({ rowIndex: i, videoIds: row.videoIds });
    }
  }
  if (cardRows.length === 0) return null;

  if (direction === 'home') {
    const first = cardRows[0]!;
    return { videoId: first.videoIds[0]!, rowIndex: first.rowIndex };
  }
  if (direction === 'end') {
    const last = cardRows[cardRows.length - 1]!;
    return { videoId: last.videoIds[last.videoIds.length - 1]!, rowIndex: last.rowIndex };
  }

  let currentCardRowIdx = -1;
  let currentColIdx = -1;
  if (currentId !== null) {
    for (let i = 0; i < cardRows.length; i += 1) {
      const col = cardRows[i]!.videoIds.indexOf(currentId);
      if (col >= 0) {
        currentCardRowIdx = i;
        currentColIdx = col;
        break;
      }
    }
  }

  if (currentCardRowIdx < 0) {
    const visible = cardRows.find((entry) => entry.rowIndex >= fallbackStartRowIndex) ?? cardRows[0]!;
    return { videoId: visible.videoIds[0]!, rowIndex: visible.rowIndex };
  }

  if (direction === 'left') {
    if (currentColIdx > 0) {
      const row = cardRows[currentCardRowIdx]!;
      return { videoId: row.videoIds[currentColIdx - 1]!, rowIndex: row.rowIndex };
    }
    if (currentCardRowIdx > 0) {
      const prev = cardRows[currentCardRowIdx - 1]!;
      return { videoId: prev.videoIds[prev.videoIds.length - 1]!, rowIndex: prev.rowIndex };
    }
    const cur = cardRows[currentCardRowIdx]!;
    return { videoId: cur.videoIds[currentColIdx]!, rowIndex: cur.rowIndex };
  }

  if (direction === 'right') {
    const cur = cardRows[currentCardRowIdx]!;
    if (currentColIdx + 1 < cur.videoIds.length) {
      return { videoId: cur.videoIds[currentColIdx + 1]!, rowIndex: cur.rowIndex };
    }
    if (currentCardRowIdx + 1 < cardRows.length) {
      const next = cardRows[currentCardRowIdx + 1]!;
      return { videoId: next.videoIds[0]!, rowIndex: next.rowIndex };
    }
    return { videoId: cur.videoIds[currentColIdx]!, rowIndex: cur.rowIndex };
  }

  const targetCardRowIdx = direction === 'up'
    ? Math.max(0, currentCardRowIdx - 1)
    : Math.min(cardRows.length - 1, currentCardRowIdx + 1);
  const targetRow = cardRows[targetCardRowIdx]!;
  const clampedCol = Math.min(currentColIdx, targetRow.videoIds.length - 1);
  return { videoId: targetRow.videoIds[clampedCol]!, rowIndex: targetRow.rowIndex };
}

function Row({ index, style, ariaAttributes }: RowComponentProps<GridRowRenderSignals>) {
  const t = useT();
  const data = gridRowRuntime;
  if (!data) return null;

  const {
    rows,
    videosById,
    folderSizeByPath,
    filteredFolderSizeByPath,
    viewMode,
    directories,
    listColumns,
    listTableWidth,
    viewportWidth,
    columnWidth,
    cardHeight,
    selectedIds,
    focusedVideoId,
    isSelectionMode,
    handleCardClick,
    handleCardPlay,
    handleCardContextMenu,
    handleCardDragStart,
    onReviewFolder,
    onHeaderContextMenu,
    persistCurrentScroll,
    toggleSelection,
  } = data;

  const item = rows[index];
  if (!item) return null;

  if (item.type === 'header') {
    const filteredSize = filteredFolderSizeByPath.get(item.folderPath) ?? 0;
    const totalSize = folderSizeByPath.get(item.folderPath) ?? filteredSize;
    const isList = viewMode === 'list';
    return (
      <div
        style={isList ? { ...style, minWidth: Math.max(listTableWidth, viewportWidth - 8) } : style}
        className={`grid-group-header${isList ? ' grid-group-header-list' : ''}`}
        onContextMenu={(event) => onHeaderContextMenu(item, event)}
        {...ariaAttributes}
      >
        <div
          className="grid-group-header-inner"
          style={isList ? { maxWidth: Math.max(240, viewportWidth - 16) } : undefined}
        >
          <span className="grid-group-label">{item.label}</span>
          <span className="grid-group-meta">
            <span className="grid-group-count">{item.count}</span>
            <span
              className="grid-group-size"
              title={filteredSize !== totalSize
                ? t('grid.folderSizeFilteredTitle', { filtered: formatSize(filteredSize), total: formatSize(totalSize) })
                : formatSize(totalSize)}
            >
              {filteredSize !== totalSize
                ? `${formatFolderSize(filteredSize)}/${formatFolderSize(totalSize)}`
                : formatFolderSize(totalSize)}
            </span>
            <button
              className="grid-group-review-btn"
              onClick={() => {
                persistCurrentScroll();
                onReviewFolder(item.folderPath);
              }}
              title={t('grid.reviewFolderTitle', { folder: item.label })}
            >
              <Play size={11} />
              {t('grid.review')}
            </button>
          </span>
        </div>
      </div>
    );
  }

  const rowVideos = item.videoIds
    .map((videoId) => videosById.get(videoId))
    .filter((video): video is Video => Boolean(video));

  if (viewMode === 'list') {
    const video = rowVideos[0];
    if (!video) return null;
    const folderLabel = getFolderLabel(video, directories);
    return (
      <div style={{ ...style, minWidth: Math.max(listTableWidth, viewportWidth - LIST_SCROLLBAR_GUTTER) }} className="grid-list-row-wrap" {...ariaAttributes}>
        <VideoListRow
          video={video}
          columns={listColumns}
          totalWidth={listTableWidth}
          rowIndex={index}
          isSelected={selectedIds.has(video.id)}
          isFocused={focusedVideoId === video.id}
          showSelectionControls={isSelectionMode}
          folderLabel={folderLabel}
          onClick={handleCardClick}
          onPlay={handleCardPlay}
          onToggleSelect={toggleSelection}
          onContextMenu={handleCardContextMenu}
          onDragStart={handleCardDragStart}
        />
      </div>
    );
  }

  return (
    <div style={style} className="grid-card-row" {...ariaAttributes}>
      {rowVideos.map((video, colIdx) => (
        <div
          key={video.id}
          id={`grid-item-${video.id}`}
          data-video-id={video.id}
          aria-selected={selectedIds.has(video.id)}
          className="grid-card-cell"
          style={{
            width: columnWidth,
            height: cardHeight,
            marginLeft: colIdx === 0 ? GAP : GAP / 2,
            marginRight: colIdx === rowVideos.length - 1 ? GAP : GAP / 2,
            paddingTop: GAP / 2,
          }}
        >
          <VideoCard
            video={video}
            isSelected={selectedIds.has(video.id)}
            isFocused={focusedVideoId === video.id}
            showSelectionControls={isSelectionMode}
            onClick={handleCardClick}
            onPlay={handleCardPlay}
            onToggleSelect={toggleSelection}
            onContextMenu={handleCardContextMenu}
            onDragStart={handleCardDragStart}
          />
        </div>
      ))}
    </div>
  );
}

export default function GridMode({ onReviewFolder, onRegenerateThumbnails, onCompareVideos }: GridModeProps) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const filteredVideos = useStore((s) => s.filteredVideos);
  const videos = useStore((s) => s.videos);
  const searchQuery = useStore((s) => s.searchQuery);
  const setSearchQuery = useStore((s) => s.setSearchQuery);
  const statusFilter = useStore((s) => s.statusFilter);
  const keySearch = useStore((s) => s.settings.keySearch);
  const selectionGesture = useStore((s) => s.settings.selectionGesture ?? 'shift');
  const reviewMode = useStore((s) => s.reviewMode);
  const duplicateGroupsMode = useStore((s) => s.duplicateGroupsMode);
  const setVideoStatusesBatch = useStore((s) => s.setVideoStatusesBatch);
  const pushToast = useStore((s) => s.pushToast);
  const setFolderFilter = useStore((s) => s.setFolderFilter);
  const selectedIds = useStore((s) => s.gridSelectionIds);
  const selectionAnchorId = useStore((s) => s.gridSelectionAnchorId);
  const setGridSelectionIds = useStore((s) => s.setGridSelectionIds);
  const setGridSelectionAnchorId = useStore((s) => s.setGridSelectionAnchorId);
  const clearGridSelection = useStore((s) => s.clearGridSelection);
  const gridViewMode = useStore((s) => s.gridViewMode);
  const setGridViewMode = useStore((s) => s.setGridViewMode);
  const sortBy = useStore((s) => s.sortBy);
  const setSortBy = useStore((s) => s.setSortBy);
  const sortOrder = useStore((s) => s.sortOrder);
  const setSortOrder = useStore((s) => s.setSortOrder);
  const cardScale = useStore((s) => s.cardScale);
  const setCardScale = useStore((s) => s.setCardScale);
  const groupByFolder = useStore((s) => s.groupByFolder);
  const setGroupByFolder = useStore((s) => s.setGroupByFolder);
  const folderSortBy = useStore((s) => s.folderSortBy);
  const setFolderSortBy = useStore((s) => s.setFolderSortBy);
  const folderSortOrder = useStore((s) => s.folderSortOrder);
  const setFolderSortOrder = useStore((s) => s.setFolderSortOrder);
  const filtersActive = useStore(hasActiveFilters);
  const nonSearchFiltersActive = useStore(hasNonSearchFilters);
  const clearFilters = useStore((s) => s.clearFilters);
  const directory = useStore((s) => s.directory);
  const directories = useStore((s) => s.directories);
  const features = useStore((s) => s.settings.features);
  const tagsEnabled = features.tags;
  const tagVocabulary = useStore((s) => s.settings.tags);
  const compatibilityCheckEnabled = features.compatibilityCheck;
  const isScanning = useStore((s) => s.isScanning);
  const isGenerating = useStore((s) => s.isGenerating);
  const containerRef = useRef<HTMLDivElement>(null);
  const listShellRef = useRef<HTMLDivElement>(null);
  const listHeaderRef = useRef<HTMLDivElement>(null);
  const columnsBtnRef = useRef<HTMLButtonElement>(null);
  const sortBtnRef = useRef<HTMLButtonElement>(null);
  const folderSortBtnRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<ListImperativeAPI | null>(null);
  const restoredScrollRef = useRef(false);
  const visibleRowsRef = useRef({ startIndex: 0, stopIndex: 0 });
  const pendingScrollAnchorRef = useRef<GridScrollAnchor | null>(null);
  const lastRowsRef = useRef<RowItem[] | null>(null);
  const lastVideosRef = useRef<Video[] | null>(null);
  const rowStructureCacheRef = useRef<CachedGridRows | null>(null);
  const rowContentVersionRef = useRef(0);
  const lastSelectedIdsRef = useRef(selectedIds);
  const selectionVersionRef = useRef(0);
  const lastColumnsRef = useRef<RenderedListColumn[] | null>(null);
  const listColumnsVersionRef = useRef(0);
  const runtimeOwnerRef = useRef(Symbol('grid-row-runtime'));
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [focusedVideoId, setFocusedVideoId] = useState<string | null>(null);
  const [columnState, setColumnState] = useState<ListColumnState>(() => loadListColumnState());
  const latestColumnStateRef = useRef(columnState);
  latestColumnStateRef.current = columnState;
  const [resizingColId, setResizingColId] = useState<string | null>(null);
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number } | null>(null);
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null);
  const [folderSortMenu, setFolderSortMenu] = useState<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    kind: 'video' | 'folder';
    x: number;
    y: number;
    videoId?: string;
    folderPath?: string;
  } | null>(null);
  const isSelectionMode = selectedIds.size > 0;
  const getListScroller = useCallback(() => listRef.current?.element, []);
  const gridActive = !reviewMode && !duplicateGroupsMode;
  const activeVideos = useActiveValue(videos, gridActive);
  const activeFilteredVideos = useActiveValue(filteredVideos, gridActive);
  const videosById = useMemo(
    () => new Map(activeVideos.map((video) => [video.id, video])),
    [activeVideos]
  );
  const directoriesKey = useMemo(() => directories.join('\0'), [directories]);

  const initialScrollOffset = useMemo(() => {
    if (persistedGridScroll.directory !== directory || persistedGridScroll.viewMode !== gridViewMode) return 0;
    return persistedGridScroll.offset;
  }, [directory, gridViewMode]);

  useEffect(() => {
    if (persistedGridScroll.directory !== directory || persistedGridScroll.viewMode !== gridViewMode) {
      persistedGridScroll = { directory, viewMode: gridViewMode, offset: 0 };
      restoredScrollRef.current = false;
    }
  }, [directory, gridViewMode]);

  const cardWidth = Math.round(BASE_CARD_WIDTH * cardScale);
  const cardHeight = Math.round(BASE_CARD_HEIGHT * cardScale);

  useEffect(() => {
    const el = listShellRef.current ?? containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDimensions({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const columnCount = Math.max(1, Math.floor((dimensions.width + GAP) / (cardWidth + GAP)));
  const effectiveColumnCount = gridViewMode === 'list' ? 1 : columnCount;
  const itemRowHeight = gridViewMode === 'list' ? LIST_ROW_HEIGHT : cardHeight + GAP;

  const folderSizeByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const video of activeVideos) {
      const folderPath = getFolderPath(video);
      map.set(folderPath, (map.get(folderPath) ?? 0) + video.sizeBytes);
    }
    return map;
  }, [activeVideos]);

  const filteredFolderSizeByPath = useMemo(() => {
    const map = new Map<string, number>();
    for (const video of activeFilteredVideos) {
      const folderPath = getFolderPath(video);
      map.set(folderPath, (map.get(folderPath) ?? 0) + video.sizeBytes);
    }
    return map;
  }, [activeFilteredVideos]);

  const { rows, headerIndexes, filteredVideoIds } = useMemo(() => {
    const cached = rowStructureCacheRef.current;
    if (
      cached &&
      cached.viewMode === gridViewMode &&
      cached.columnCount === effectiveColumnCount &&
      cached.groupByFolder === groupByFolder &&
      cached.directoriesKey === directoriesKey &&
      cached.locale === locale &&
      sameVideoIdOrder(activeFilteredVideos, cached.filteredVideoIds)
    ) {
      return cached;
    }

    const nextRows = buildGridRows(activeFilteredVideos, effectiveColumnCount, groupByFolder, directories);
    const nextCache: CachedGridRows = {
      ...nextRows,
      viewMode: gridViewMode,
      columnCount: effectiveColumnCount,
      directoriesKey,
      groupByFolder,
      locale,
    };
    rowStructureCacheRef.current = nextCache;
    return nextCache;
  }, [activeFilteredVideos, directories, directoriesKey, effectiveColumnCount, gridViewMode, groupByFolder, locale]);

  const getPaintOrder = useCallback(() => filteredVideoIds, [filteredVideoIds]);
  useGridPaint(containerRef, getListScroller, getPaintOrder, gridViewMode === 'grid' && selectionGesture !== 'shift');
  const filteredIdSet = useMemo(() => new Set(filteredVideoIds), [filteredVideoIds]);
  const filteredIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < filteredVideoIds.length; i += 1) {
      map.set(filteredVideoIds[i], i);
    }
    return map;
  }, [filteredVideoIds]);

  useEffect(() => {
    if (selectedIds.size > 0) {
      const next = new Set(Array.from(selectedIds).filter((id) => filteredIdSet.has(id)));
      if (next.size !== selectedIds.size) setGridSelectionIds(next);
    }

    if (selectionAnchorId && !filteredIdSet.has(selectionAnchorId)) {
      setGridSelectionAnchorId(null);
    }

    if (focusedVideoId && !filteredIdSet.has(focusedVideoId)) {
      setFocusedVideoId(null);
    }
  }, [filteredIdSet, focusedVideoId, selectedIds, selectionAnchorId, setGridSelectionIds, setGridSelectionAnchorId]);

  const getRowTop = useCallback((rowIndex: number) => {
    let top = 0;
    for (let i = 0; i < rowIndex; i += 1) {
      top += rows[i]?.type === 'header' ? HEADER_HEIGHT : itemRowHeight;
    }
    return top;
  }, [itemRowHeight, rows]);

  const persistCurrentScroll = useCallback(() => {
    const element = listRef.current?.element;
    if (!element) return;
    persistedGridScroll = { directory, viewMode: gridViewMode, offset: element.scrollTop };
  }, [directory, gridViewMode]);

  useLayoutEffect(() => {
    if (restoredScrollRef.current || pendingScrollAnchorRef.current) return;
    const element = listRef.current?.element;
    if (!element) return;
    element.scrollTop = initialScrollOffset;
    restoredScrollRef.current = true;
  }, [dimensions.height, initialScrollOffset, rows.length]);

  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    if (!anchor) return;

    const anchorRowIndex = rows.findIndex(
      (row) => row.type === 'cards' && row.videoIds.includes(anchor.videoId)
    );
    if (anchorRowIndex < 0) {
      pendingScrollAnchorRef.current = null;
      return;
    }

    const element = listRef.current?.element;
    if (!element) return;

    element.scrollTop = Math.max(0, getRowTop(anchorRowIndex) - anchor.viewportOffset);
    persistedGridScroll = { directory, viewMode: gridViewMode, offset: element.scrollTop };
    pendingScrollAnchorRef.current = null;
  }, [directory, getRowTop, gridViewMode, rows]);

  const getItemSize = useCallback(
    (index: number) => (rows[index].type === 'header' ? HEADER_HEIGHT : itemRowHeight),
    [itemRowHeight, rows]
  );

  const handleChangeViewMode = useCallback((nextMode: GridViewMode) => {
    if (nextMode === gridViewMode) return;
    const startIdx = Math.max(0, visibleRowsRef.current.startIndex);
    const startRow = rows[startIdx];
    const firstVisibleId = startRow?.type === 'cards'
      ? startRow.videoIds[0] ?? null
      : rows.slice(startIdx).find((row): row is CardsRow => row.type === 'cards')?.videoIds[0] ?? null;
    const anchorId = focusedVideoId ?? firstVisibleId;
    pendingScrollAnchorRef.current = anchorId ? { videoId: anchorId, viewportOffset: 0 } : null;
    setGridViewMode(nextMode);
  }, [focusedVideoId, gridViewMode, rows, setGridViewMode]);

  const getLastSelectedInList = useCallback((ids: Set<string>): string | null => (
    getLastSelectedIdInOrder(ids, filteredIndexById)
  ), [filteredIndexById]);

  const getRangeAnchorId = useCallback((ids: Set<string>, targetIndex: number): string | null => (
    getRangeAnchorIdForSelection(ids, targetIndex, filteredIndexById)
  ), [filteredIndexById]);

  const applyRangeSelection = useCallback((targetId: string) => {
    const targetIndex = filteredIndexById.get(targetId);
    if (targetIndex === undefined) return;

    setGridSelectionIds((prev) => {
      const currentAnchorId = getRangeAnchorId(prev, targetIndex)
        ?? (selectionAnchorId && prev.has(selectionAnchorId) ? selectionAnchorId : getLastSelectedInList(prev));

      if (!currentAnchorId) {
        const next = new Set(prev);
        next.add(targetId);
        return next;
      }

      const anchorIndex = filteredIndexById.get(currentAnchorId);
      if (anchorIndex === undefined) {
        const next = new Set(prev);
        next.add(targetId);
        return next;
      }

      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);
      const next = new Set(prev);
      for (let i = start; i <= end; i += 1) {
        const id = filteredVideoIds[i];
        if (id) next.add(id);
      }
      return next;
    });
    setGridSelectionAnchorId(targetId);
  }, [filteredIndexById, filteredVideoIds, getLastSelectedInList, getRangeAnchorId, selectionAnchorId, setGridSelectionAnchorId, setGridSelectionIds]);

  const toggleSelection = useCallback((video: Video, event: ReactMouseEvent) => {
    setFocusedVideoId(video.id);
    if (event.shiftKey && selectionGesture !== 'drag') {
      applyRangeSelection(video.id);
      return;
    }

    let nextAnchorId: string | null = selectionAnchorId;
    setGridSelectionIds((prev) => {
      const next = new Set(prev);
      if (next.has(video.id)) {
        next.delete(video.id);
        if (nextAnchorId === video.id) {
          nextAnchorId = getLastSelectedInList(next);
        }
      } else {
        next.add(video.id);
        nextAnchorId = video.id;
      }
      return next;
    });
    setGridSelectionAnchorId(nextAnchorId);
  }, [applyRangeSelection, getLastSelectedInList, selectionAnchorId, selectionGesture, setGridSelectionAnchorId, setGridSelectionIds]);

  const handleCardClick = useCallback((video: Video, event: ReactMouseEvent) => {
    setFocusedVideoId(video.id);
    if (isSelectionMode || event.shiftKey) {
      toggleSelection(video, event);
      return;
    }

    const idx = filteredIndexById.get(video.id);
    if (idx === undefined) return;

    persistCurrentScroll();
    const state = useStore.getState();
    state.setReviewIndex(idx);
    state.setReviewMode(true);
  }, [filteredIndexById, isSelectionMode, persistCurrentScroll, toggleSelection]);

  const handleCardPlay = useCallback((video: Video, event: ReactMouseEvent, startAt?: number) => {
    setFocusedVideoId(video.id);
    persistCurrentScroll();
    const canPlayInReview = isPlayableInReview(video, compatibilityCheckEnabled);
    // A start time means a frame was Ctrl/Cmd+clicked: play it here rather than in the external player.
    if (canPlayInReview && (startAt !== undefined || !playsExternally(event))) {
      useStore.getState().enterReviewAndPlay(video.id, undefined, { startAt });
    } else if (window.electronAPI) {
      openVideoExternally(video.path);
    }
  }, [compatibilityCheckEnabled, persistCurrentScroll]);

  const notifyCopiedPath = useCallback((pathValue: string) => {
    pushToast({
      title: t('grid.pathCopied'),
      detail: buildCopyPathSuccessDetail(pathValue),
      kind: 'success',
    });
  }, [pushToast]);

  const notifyCopyFailed = useCallback(() => {
    pushToast({
      title: t('grid.copyFailed'),
      detail: t('grid.copyFailedDetail'),
      kind: 'error',
    });
  }, [pushToast]);

  const handleCopyPath = useCallback(async (pathValue: string) => {
    try {
      await copyTextToClipboard(pathValue);
      notifyCopiedPath(pathValue);
    } catch (error) {
      console.error('Failed to copy path:', error);
      notifyCopyFailed();
    }
  }, [notifyCopiedPath, notifyCopyFailed]);

  const handleCardContextMenu = useCallback((video: Video, event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setFocusedVideoId(video.id);
    setContextMenu({
      kind: 'video',
      x: event.clientX,
      y: event.clientY,
      videoId: video.id,
    });
  }, []);

  const handleCardDragStart = useCallback((video: Video, event: React.DragEvent<HTMLDivElement>) => {
    const dragVideos = resolveGridDragVideos(video, selectedIds, activeFilteredVideos);
    if (dragVideos.length === 0) return;
    event.preventDefault();
    startVideoFileDrag(dragVideos.map((item) => item.path), video.thumbnails[0] ?? null);
  }, [activeFilteredVideos, selectedIds]);

  const handleHeaderContextMenu = useCallback((item: HeaderRow, event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      kind: 'folder',
      x: event.clientX,
      y: event.clientY,
      folderPath: item.folderPath,
    });
  }, []);

  const captureBatchScrollAnchor = useCallback((idsLeavingView: Set<string>) => {
    pendingScrollAnchorRef.current = null;
    const element = listRef.current?.element;
    if (!element) return;

    const startIndex = Math.max(0, visibleRowsRef.current.startIndex);
    const stopIndex = Math.min(rows.length - 1, visibleRowsRef.current.stopIndex);
    const captureFromRange = (from: number, to: number, step: 1 | -1) => {
      for (let rowIndex = from; step > 0 ? rowIndex <= to : rowIndex >= to; rowIndex += step) {
        const row = rows[rowIndex];
        if (row?.type !== 'cards') continue;
        const videoId = row.videoIds.find((id) => !idsLeavingView.has(id));
        if (!videoId) continue;

        pendingScrollAnchorRef.current = {
          videoId,
          viewportOffset: getRowTop(rowIndex) - element.scrollTop,
        };
        return true;
      }
      return false;
    };

    if (captureFromRange(startIndex, stopIndex, 1)) return;
    if (captureFromRange(stopIndex + 1, rows.length - 1, 1)) return;
    captureFromRange(startIndex - 1, 0, -1);
  }, [getRowTop, rows]);

  const captureBatchScrollAnchorRef = useRef(captureBatchScrollAnchor);
  captureBatchScrollAnchorRef.current = captureBatchScrollAnchor;

  // Remove from Session drops a folder's videos in place. Store updates arrive before the grid
  // re-renders, so the rows here are still the old ones: anchor on a video that stays, or the rows
  // above it shrinking away would scroll the view by the removed folder's height. Deleted videos are
  // still inside a loaded folder, so this leaves deleting alone.
  useEffect(() => useStore.subscribe((state, previous) => {
    if (state.videos.length >= previous.videos.length) return;
    const leaving = previous.videos.filter((video) => (
      !state.directories.some((root) => isFolderInside(getFolderPath(video), root))
    ));
    if (leaving.length > 0) captureBatchScrollAnchorRef.current(new Set(leaving.map((video) => video.id)));
  }), []);

  // 'everything' resets the status and clears the rating, favourite and bookmarks.
  const handleBatchStatus = useCallback((status: 'keep' | 'delete' | 'skipped' | 'pending' | 'everything') => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const nextStatus = status === 'everything' ? 'pending' : status;
    if (statusFilter !== 'all' && statusFilter !== nextStatus) {
      captureBatchScrollAnchor(new Set(ids));
    } else {
      pendingScrollAnchorRef.current = null;
    }
    const undo = runWithUndoAction(() => {
      if (status === 'everything') useStore.getState().resetVideoDecisions(ids);
      else setVideoStatusesBatch(ids, status);
    });
    clearGridSelection();
    const statusLabel = status === 'skipped'
      ? t('grid.skipped')
      : status === 'pending' || status === 'everything'
        ? t('grid.pending')
        : t(status === 'keep' ? 'grid.keep' : 'grid.delete');
    pushToast({
      title: status === 'everything' ? t('grid.resetEverything') : status === 'pending' ? t('grid.statusReset') : t('grid.batchUpdated'),
      detail: status === 'everything'
        ? t(ids.length === 1 ? 'grid.resetEverythingDetailOne' : 'grid.resetEverythingDetailOther', { count: ids.length })
        : t(ids.length === 1 ? 'grid.batchMarkedDetailOne' : 'grid.batchMarkedDetailOther', { count: ids.length, status: statusLabel }),
      kind: 'success',
      dedupeKey: `batch-status:${status}:${ids.join('|')}`,
      ...undo,
    });
  }, [captureBatchScrollAnchor, clearGridSelection, pushToast, selectedIds, setVideoStatusesBatch, statusFilter]);

  // For the right-click menus; the batch bar has its own notice and selection handling.
  const resetEverything = useCallback((videoIds: string[]) => {
    if (videoIds.length === 0) return;
    const undo = runWithUndoAction(() => useStore.getState().resetVideoDecisions(videoIds));
    pushToast({
      title: t('grid.resetEverything'),
      detail: t(videoIds.length === 1 ? 'grid.resetEverythingDetailOne' : 'grid.resetEverythingDetailOther', { count: videoIds.length }),
      kind: 'success',
      ...undo,
    });
  }, [pushToast]);

  const handleBatchRegenerateThumbnails = useCallback(async () => {
    const ids = new Set(selectedIds);
    if (ids.size === 0 || isScanning) return;

    const selectedVideos = Array.from(ids)
      .map((id) => videosById.get(id))
      .filter((video): video is Video => Boolean(video));
    if (selectedVideos.length === 0) return;

    await onRegenerateThumbnails(selectedVideos);
    clearGridSelection();
  }, [clearGridSelection, isScanning, onRegenerateThumbnails, selectedIds, videosById]);

  const handleClearSelection = useCallback(() => {
    clearGridSelection();
  }, [clearGridSelection]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!gridActive) return;
      const store = useStore.getState();
      if (store.isSettingsModalOpen || hasBlockingKeyScope() || document.body.hasAttribute('data-capturing-keybind')) return;
      const targetIsEditable = (
        event.target instanceof HTMLInputElement
        || event.target instanceof HTMLSelectElement
        || event.target instanceof HTMLTextAreaElement
        || (event.target instanceof HTMLElement && event.target.isContentEditable)
      );
      if (targetIsEditable && event.key !== 'Escape') return;

      const settings = store.settings;
      if (matchesKeybind(event, settings.keySearch ?? keySearch)) {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === 'Escape') {
        if (searchQuery || document.activeElement === searchInputRef.current) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (searchQuery) setSearchQuery('');
          searchInputRef.current?.blur();
          containerRef.current?.focus();
          return;
        }
        if (isSelectionMode) {
          event.preventDefault();
          clearGridSelection();
          return;
        }
        if (focusedVideoId) {
          event.preventDefault();
          setFocusedVideoId(null);
        }
        return;
      }

      const activeEl = document.activeElement;
      const focusInGridOrBody = (
        !activeEl
        || activeEl === document.body
        || activeEl === document.documentElement
        || Boolean(containerRef.current?.contains(activeEl))
      );
      if (!focusInGridOrBody) return;

      const targetIsInteractiveButton = event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement;
      if (targetIsInteractiveButton && (event.key === 'Enter' || event.key === ' ')) return;
      if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'separator') return;

      const directionMap: Record<string, FocusDirection | undefined> = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down',
        Home: 'home',
        End: 'end',
      };
      const direction = !event.ctrlKey && !event.metaKey && !event.altKey ? directionMap[event.key] : undefined;
      if (direction) {
        const next = moveGridFocus(rows, focusedVideoId, direction, visibleRowsRef.current.startIndex);
        if (next && next.videoId !== focusedVideoId) {
          event.preventDefault();
          setFocusedVideoId(next.videoId);
          listRef.current?.scrollToRow({ index: next.rowIndex, align: 'smart' });
        }
        return;
      }

      if (matchesKeybind(event, settings.keyUndo)) {
        event.preventDefault();
        store.undo();
        return;
      }

      if (focusedVideoId && matchesKeybind(event, settings.keyExternalPlayer)) {
        const focusedVideo = videosById.get(focusedVideoId);
        if (focusedVideo && window.electronAPI) {
          event.preventDefault();
          openVideoExternally(focusedVideo.path);
        }
        return;
      }

      if (focusedVideoId && !event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'Enter' || matchesKeybind(event, settings.keyEnterPlay))) {
        const idx = filteredIndexById.get(focusedVideoId);
        if (idx !== undefined) {
          event.preventDefault();
          persistCurrentScroll();
          store.setReviewIndex(idx);
          store.setReviewMode(true);
        }
        return;
      }

      if (focusedVideoId && matchesKeybind(event, settings.keyPlay)) {
        const focusedVideo = videosById.get(focusedVideoId);
        if (focusedVideo) {
          event.preventDefault();
          handleCardPlay(focusedVideo, event as unknown as ReactMouseEvent);
        }
        return;
      }

      const triageStatus = matchesKeybind(event, settings.keyKeep)
        ? 'keep'
        : matchesKeybind(event, settings.keyDelete)
          ? 'delete'
          : matchesKeybind(event, settings.keySkip)
            ? 'skipped'
            : matchesKeybind(event, settings.keyReset)
              ? 'pending'
              : null;

      if (triageStatus) {
        if (selectedIds.size > 0) {
          event.preventDefault();
          handleBatchStatus(triageStatus);
          return;
        }
        if (focusedVideoId) {
          const focusedVideo = videosById.get(focusedVideoId);
          if (!focusedVideo) return;
          event.preventDefault();
          const resolvedStatus = triageStatus === 'pending'
            ? 'pending'
            : (focusedVideo.status === triageStatus ? 'pending' : triageStatus);
          if ((statusFilter !== 'all' && resolvedStatus !== statusFilter) || sortBy === 'status') {
            captureBatchScrollAnchor(new Set([focusedVideoId]));
            const idx = filteredIndexById.get(focusedVideoId);
            const nextFocus = idx !== undefined
              ? (filteredVideoIds[idx + 1] ?? (idx > 0 ? filteredVideoIds[idx - 1] : null) ?? null)
              : null;
            setFocusedVideoId(nextFocus);
          }
          store.setVideoStatus(focusedVideoId, resolvedStatus);
        }
        return;
      }

      if (settings.features.favorites && matchesKeybind(event, settings.keyFavorite)) {
        if (selectedIds.size > 0) {
          event.preventDefault();
          for (const id of selectedIds) store.toggleFavorite(id);
          return;
        }
        if (focusedVideoId) {
          event.preventDefault();
          store.toggleFavorite(focusedVideoId);
        }
        return;
      }

      if (settings.features.tags && matchesKeybind(event, settings.keyTag)) {
        const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : focusedVideoId ? [focusedVideoId] : [];
        if (targetIds.length > 0) {
          event.preventDefault();
          // Next to the selection's tag buttons, or the focused video.
          store.openTagPicker(targetIds, selectedIds.size > 0
            ? containerRef.current?.querySelector('.grid-batch-bar [data-tag-add]')
            : document.getElementById(`grid-item-${focusedVideoId}`));
        }
        return;
      }

      const keyedTag = settings.features.tags ? tagForKey(event, settings.tags) : undefined;
      if (keyedTag) {
        const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : focusedVideoId ? [focusedVideoId] : [];
        if (targetIds.length > 0) {
          event.preventDefault();
          store.toggleTag(targetIds, keyedTag.id);
        }
        return;
      }

      if (settings.features.ratings) {
        const isDigitRating = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && /^[1-5]$/.test(event.key);
        const ratingStep = matchesKeybind(event, settings.keyRatingUp) ? 1 : matchesKeybind(event, settings.keyRatingDown) ? -1 : 0;
        if (!isDigitRating && ratingStep === 0) return;

        const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : focusedVideoId ? [focusedVideoId] : [];
        if (targetIds.length === 0) return;
        event.preventDefault();
        for (const id of targetIds) {
          const video = videosById.get(id);
          if (!video) continue;
          if (isDigitRating) {
            const targetRating = Number(event.key) as 1 | 2 | 3 | 4 | 5;
            store.setVideoRating(id, video.rating === targetRating ? 0 : targetRating);
          } else {
            const nextRating = Math.max(0, Math.min(5, video.rating + ratingStep)) as 0 | 1 | 2 | 3 | 4 | 5;
            store.setVideoRating(id, nextRating);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    captureBatchScrollAnchor,
    clearGridSelection,
    filteredIndexById,
    filteredVideoIds,
    focusedVideoId,
    gridActive,
    handleBatchStatus,
    handleCardPlay,
    isSelectionMode,
    keySearch,
    persistCurrentScroll,
    rows,
    searchQuery,
    selectedIds,
    setSearchQuery,
    sortBy,
    statusFilter,
    videosById,
  ]);

  const columnWidth = (dimensions.width - GAP * (columnCount + 1)) / columnCount;

  const { columns: renderedColumns, totalWidth: totalTableWidth } = useMemo(
    () => resolveRenderedColumns(columnState, features, dimensions.width),
    [columnState, dimensions.width, features],
  );

  useEffect(() => () => resizeCleanupRef.current?.(), []);

  useEffect(() => {
    if (gridViewMode !== 'list') setColumnMenu(null);
    if (gridViewMode !== 'grid') setSortMenu(null);
  }, [gridViewMode]);

  useEffect(() => {
    if (!groupByFolder) setFolderSortMenu(null);
  }, [groupByFolder]);

  const handleColumnSort = useCallback((col: RenderedListColumn) => {
    if (!col.sortField) return;
    if (col.sortField === 'folder' && groupByFolder) {
      if (folderSortBy !== 'name') {
        setFolderSortBy('name');
        setFolderSortOrder('asc');
      } else {
        setFolderSortOrder(folderSortOrder === 'asc' ? 'desc' : 'asc');
      }
      return;
    }
    if (sortBy === col.sortField) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(col.sortField, col.defaultSortOrder ?? getDefaultSortOrder(col.sortField));
    }
  }, [folderSortBy, folderSortOrder, groupByFolder, setFolderSortBy, setFolderSortOrder, setSortBy, setSortOrder, sortBy, sortOrder]);

  const handleColumnResizeStart = useCallback((col: RenderedListColumn, event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    resizeCleanupRef.current?.();
    const startX = event.clientX;
    const startWidth = col.width;
    const storedWidth = latestColumnStateRef.current.widths[col.id] ?? col.defaultWidth;
    const injectedSpare = Math.max(0, startWidth - storedWidth);
    setResizingColId(col.id);

    const onMove = (moveEvent: PointerEvent) => {
      const rawTarget = startWidth + (moveEvent.clientX - startX);
      // Do not persist auto-filled viewport spare back into stored Name width when shrinking inside the viewport.
      const baseTarget = injectedSpare > 0 && rawTarget <= startWidth ? storedWidth : rawTarget;
      const nextWidth = clampColumnWidth(col.id, baseTarget);
      setColumnState((prev) => {
        if (prev.widths[col.id] === nextWidth) return prev;
        const next: ListColumnState = {
          ...prev,
          widths: { ...prev.widths, [col.id]: nextWidth },
        };
        latestColumnStateRef.current = next;
        return next;
      });
    };

    const stopResize = () => {
      resizeCleanupRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
      setResizingColId(null);
      saveListColumnState(latestColumnStateRef.current);
    };

    resizeCleanupRef.current = stopResize;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
  }, []);

  const handleColumnResizeReset = useCallback((col: RenderedListColumn, event: ReactMouseEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const prev = latestColumnStateRef.current;
    const next: ListColumnState = {
      ...prev,
      widths: { ...prev.widths, [col.id]: col.defaultWidth },
    };
    latestColumnStateRef.current = next;
    saveListColumnState(next);
    setColumnState(next);
  }, []);

  const handleColumnResizeKeyDown = useCallback((col: RenderedListColumn, event: ReactKeyboardEvent<HTMLSpanElement>) => {
    let targetWidth: number | null = null;
    if (event.key === 'ArrowLeft') targetWidth = col.width - 16;
    else if (event.key === 'ArrowRight') targetWidth = col.width + 16;
    else if (event.key === 'Home' || event.key === 'Enter') targetWidth = col.defaultWidth;
    if (targetWidth === null) return;

    event.preventDefault();
    event.stopPropagation();
    const clamped = clampColumnWidth(col.id, targetWidth);
    const prev = latestColumnStateRef.current;
    if (prev.widths[col.id] === clamped && col.width === clamped) return;
    const next: ListColumnState = {
      ...prev,
      widths: { ...prev.widths, [col.id]: clamped },
    };
    latestColumnStateRef.current = next;
    saveListColumnState(next);
    setColumnState(next);
  }, []);

  const toggleColumnMenuFromButton = useCallback(() => {
    const rect = columnsBtnRef.current?.getBoundingClientRect();
    setSortMenu(null);
    setFolderSortMenu(null);
    setColumnMenu((open) => (open || !rect ? null : { x: rect.right, y: rect.bottom + 4 }));
  }, []);

  const toggleSortMenu = useCallback(() => {
    const rect = sortBtnRef.current?.getBoundingClientRect();
    setColumnMenu(null);
    setFolderSortMenu(null);
    setSortMenu((open) => (open || !rect ? null : { x: rect.right, y: rect.bottom + 4 }));
  }, []);

  const toggleFolderSortMenu = useCallback(() => {
    const rect = folderSortBtnRef.current?.getBoundingClientRect();
    setColumnMenu(null);
    setSortMenu(null);
    setFolderSortMenu((open) => (open || !rect ? null : { x: rect.right, y: rect.bottom + 4 }));
  }, []);

  const sortMenuItems = useMemo<AppMenuItem[]>(() => [
    { type: 'heading', key: 'sort-videos-heading', label: t('grid.sortVideosBy') },
    ...getAvailableSortOptions(features, groupByFolder).map((field) => ({
      type: 'item' as const,
      key: `sort:${field}`,
      label: getSortFieldLabel(field),
      checked: sortBy === field,
      radio: true,
      onSelect: () => setSortBy(field, sortBy === field ? undefined : getDefaultSortOrder(field)),
    })),
    { type: 'separator', key: 'sep-sort-order' },
    { type: 'item', key: 'sort-order:asc', label: t('grid.ascending'), checked: sortOrder === 'asc', radio: true, onSelect: () => setSortOrder('asc') },
    { type: 'item', key: 'sort-order:desc', label: t('grid.descending'), checked: sortOrder === 'desc', radio: true, onSelect: () => setSortOrder('desc') },
  ], [features, groupByFolder, locale, setSortBy, setSortOrder, sortBy, sortOrder, t]);

  const folderSortMenuItems = useMemo<AppMenuItem[]>(() => [
    { type: 'heading', key: 'sort-folders-heading', label: t('grid.sortFoldersBy') },
    {
      type: 'item',
      key: 'folder-sort:name',
      label: t('grid.folderName'),
      checked: folderSortBy === 'name',
      radio: true,
      onSelect: () => {
        const switched = folderSortBy !== 'name';
        setFolderSortBy('name');
        if (switched) setFolderSortOrder('asc');
      },
    },
    {
      type: 'item',
      key: 'folder-sort:size',
      label: t('grid.folderSize'),
      checked: folderSortBy === 'size',
      radio: true,
      onSelect: () => {
        const switched = folderSortBy !== 'size';
        setFolderSortBy('size');
        if (switched) setFolderSortOrder('desc');
      },
    },
    {
      type: 'item',
      key: 'folder-sort:unreviewed',
      label: t('grid.unreviewedCount'),
      checked: folderSortBy === 'unreviewed',
      radio: true,
      onSelect: () => {
        const switched = folderSortBy !== 'unreviewed';
        setFolderSortBy('unreviewed');
        if (switched) setFolderSortOrder('desc');
      },
    },
    { type: 'separator', key: 'sep-folder-order' },
    { type: 'item', key: 'folder-order:asc', label: t('grid.ascending'), checked: folderSortOrder === 'asc', radio: true, onSelect: () => setFolderSortOrder('asc') },
    { type: 'item', key: 'folder-order:desc', label: t('grid.descending'), checked: folderSortOrder === 'desc', radio: true, onSelect: () => setFolderSortOrder('desc') },
  ], [folderSortBy, folderSortOrder, locale, setFolderSortBy, setFolderSortOrder, t]);

  const columnMenuItems = useMemo<AppMenuItem[]>(() => {
    const toggleItems: AppMenuItem[] = LIST_COLUMNS
      .filter((col) => isColumnAvailableForFeatures(col, features))
      .map((col) => ({
        type: 'item',
        key: `col:${col.id}`,
        label: t(col.labelKey),
        checked: col.locked || columnState.visible[col.id],
        radio: false,
        disabled: col.locked,
        keepOpen: true,
        onSelect: () => {
          if (col.locked) return;
          const prev = latestColumnStateRef.current;
          const next: ListColumnState = {
            ...prev,
            visible: { ...prev.visible, [col.id]: !prev.visible[col.id] },
          };
          latestColumnStateRef.current = next;
          saveListColumnState(next);
          setColumnState(next);
        },
      }));

    return [
      ...toggleItems,
      { type: 'separator', key: 'sep-reset-cols' },
      {
        type: 'item',
        key: 'reset-cols',
        label: t('grid.resetColumns'),
        radio: false,
        onSelect: () => {
          const defaults = getDefaultListColumnState();
          latestColumnStateRef.current = defaults;
          saveListColumnState(defaults);
          setColumnState(defaults);
        },
      },
    ];
  }, [columnState.visible, features, locale, t]);

  const handleScroll = useCallback((event: ReactUIEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    persistedGridScroll = { directory, viewMode: gridViewMode, offset: scroller.scrollTop };
    if (gridViewMode === 'list' && listHeaderRef.current) {
      listHeaderRef.current.scrollLeft = scroller.scrollLeft;
    }
  }, [directory, gridViewMode]);

  const handleRowsRendered = useCallback((visibleRows: { startIndex: number; stopIndex: number }) => {
    visibleRowsRef.current = visibleRows;
    let topHeader: HeaderRow | null = null;
    for (const index of headerIndexes) {
      if (index > visibleRows.startIndex) break;
      topHeader = rows[index] as HeaderRow;
    }
    useStore.getState().setGridTopFolder(topHeader?.folderPath ?? null);
  }, [headerIndexes, rows]);

  useEffect(() => {
    if (headerIndexes.length === 0) useStore.getState().setGridTopFolder(null);
  }, [headerIndexes]);

  // Go to Folder (Ctrl+G): scroll to the first header (or, ungrouped, the first video) in the
  // folder or below it, so a folder without videos of its own lands on its first subfolder.
  // Clear consumed jumps so a remount cannot replay them; keep unmatched targets pending.
  const gridFolderJump = useStore((s) => s.gridFolderJump);
  useEffect(() => {
    if (!gridFolderJump || !gridActive || useStore.getState().gridFolderJump !== gridFolderJump) return;
    const target = gridFolderJump.folderPath;
    const rowIndex = rows.findIndex((row) => (
      row.type === 'header'
        ? isFolderInside(row.folderPath, target)
        : headerIndexes.length === 0 && row.videoIds.some((id) => {
          const video = videosById.get(id);
          return video !== undefined && isFolderInside(getFolderPath(video), target);
        })
    ));
    if (rowIndex < 0 || !listRef.current) return;
    listRef.current.scrollToRow({ index: rowIndex, align: 'start' });
    persistedGridScroll = { directory, viewMode: gridViewMode, offset: getRowTop(rowIndex) };
    useStore.setState({ gridFolderJump: null });
  }, [directory, getRowTop, gridActive, gridFolderJump, gridViewMode, headerIndexes, rows, videosById]);

  const gridVideoJump = useStore((s) => s.gridVideoJump);
  useEffect(() => {
    if (!gridVideoJump || !gridActive || useStore.getState().gridVideoJump !== gridVideoJump) return;
    const rowIndex = rows.findIndex((row) => row.type !== 'header' && row.videoIds.includes(gridVideoJump.videoId));
    if (rowIndex < 0 || !listRef.current) return;
    listRef.current.scrollToRow({ index: rowIndex, align: 'center' });
    useStore.setState({ gridVideoJump: null });
  }, [gridActive, gridVideoJump, rows]);

  const handleNextFolder = useCallback(() => {
    if (headerIndexes.length === 0) return;
    const currentStart = visibleRowsRef.current.startIndex;
    const nextHeaderIndex = headerIndexes.find((index) => index > currentStart) ?? headerIndexes[0];
    listRef.current?.scrollToRow({ index: nextHeaderIndex, align: 'start', behavior: 'smooth' });
    persistedGridScroll = { directory, viewMode: gridViewMode, offset: getRowTop(nextHeaderIndex) };
  }, [directory, getRowTop, gridViewMode, headerIndexes]);

  const itemData = useMemo<GridRowData>(() => ({
    rows,
    videosById,
    folderSizeByPath,
    filteredFolderSizeByPath,
    viewMode: gridViewMode,
    groupByFolder,
    directories,
    hasHeaders: headerIndexes.length > 0,
    listColumns: renderedColumns,
    listTableWidth: totalTableWidth,
    viewportWidth: dimensions.width,
    columnWidth,
    cardHeight,
    selectedIds,
    focusedVideoId,
    isSelectionMode,
    handleCardClick,
    handleCardPlay,
    handleCardContextMenu,
    handleCardDragStart,
    onReviewFolder,
    onHeaderContextMenu: handleHeaderContextMenu,
    persistCurrentScroll,
    toggleSelection,
  }), [
    rows,
    videosById,
    folderSizeByPath,
    filteredFolderSizeByPath,
    gridViewMode,
    groupByFolder,
    directories,
    headerIndexes.length,
    renderedColumns,
    totalTableWidth,
    dimensions.width,
    columnWidth,
    cardHeight,
    selectedIds,
    focusedVideoId,
    isSelectionMode,
    handleCardClick,
    handleCardPlay,
    handleCardContextMenu,
    handleCardDragStart,
    onReviewFolder,
    handleHeaderContextMenu,
    persistCurrentScroll,
    toggleSelection,
  ]);

  if (lastRowsRef.current !== rows) {
    lastRowsRef.current = rows;
    rowContentVersionRef.current += 1;
  }

  if (lastVideosRef.current !== activeVideos) {
    lastVideosRef.current = activeVideos;
    rowContentVersionRef.current += 1;
  }

  if (lastSelectedIdsRef.current !== selectedIds) {
    lastSelectedIdsRef.current = selectedIds;
    selectionVersionRef.current += 1;
  }

  if (lastColumnsRef.current !== renderedColumns) {
    lastColumnsRef.current = renderedColumns;
    listColumnsVersionRef.current += 1;
  }

  gridRowRuntimeOwner = runtimeOwnerRef.current;
  gridRowRuntime = itemData;

  useLayoutEffect(() => {
    gridRowRuntimeOwner = runtimeOwnerRef.current;
    gridRowRuntime = itemData;
    return () => {
      if (gridRowRuntimeOwner !== runtimeOwnerRef.current) return;
      gridRowRuntimeOwner = null;
      gridRowRuntime = null;
    };
  }, [itemData]);

  const rowRenderSignals = useMemo<GridRowRenderSignals>(() => ({
    locale,
    viewMode: gridViewMode,
    cardHeight,
    columnWidth,
    listColumnsVersion: listColumnsVersionRef.current,
    listTableWidth: totalTableWidth,
    viewportWidth: dimensions.width,
    focusedVideoId,
    rowContentVersion: rowContentVersionRef.current,
    selectionVersion: selectionVersionRef.current,
  }), [activeVideos, cardHeight, columnWidth, dimensions.width, focusedVideoId, gridViewMode, locale, renderedColumns, rows, selectedIds, totalTableWidth]);

  const contextMenuVideo = contextMenu?.kind === 'video' && contextMenu.videoId
    ? videosById.get(contextMenu.videoId) ?? null
    : null;
  const contextMenuFolder = contextMenu?.kind === 'folder' && contextMenu.folderPath
    ? rows.find((item): item is HeaderRow => item.type === 'header' && item.folderPath === contextMenu.folderPath) ?? null
    : null;

  const folderContextMenuItems = useMemo(() => {
    if (!contextMenuFolder) return [];

    const folderVideos = contextMenuFolder.videoIds
      .map((videoId) => videosById.get(videoId))
      .filter((video): video is Video => Boolean(video));
    const folderVideoIds = folderVideos.map((video) => video.id);

    return buildFolderHeaderMenu({
      onReviewFolder: () => {
        persistCurrentScroll();
        onReviewFolder(contextMenuFolder.folderPath);
      },
      onFilterToFolder: () => setFolderFilter({ path: contextMenuFolder.folderPath, includeSubfolders: false }),
      onRevealFolder: () => {
        revealInExplorer(contextMenuFolder.folderPath);
      },
      onCopyFolderPath: () => {
        void handleCopyPath(contextMenuFolder.folderPath);
      },
      onMarkKeep: () => setVideoStatusesBatch(folderVideoIds, 'keep'),
      onMarkDelete: () => setVideoStatusesBatch(folderVideoIds, 'delete'),
      onResetPending: () => setVideoStatusesBatch(folderVideoIds, 'pending'),
      onResetEverything: () => resetEverything(folderVideoIds),
      onRegenerateThumbnails: () => {
        void onRegenerateThumbnails(folderVideos);
      },
    });
  }, [contextMenuFolder, handleCopyPath, locale, onRegenerateThumbnails, onReviewFolder, persistCurrentScroll, resetEverything, setFolderFilter, setVideoStatusesBatch, videosById]);

  const videoContextMenuItems = useMemo(() => {
    if (!contextMenuVideo) return [];
    return buildLibraryGridVideoMenu({
      onPlay: opensExternally(contextMenuVideo) ? undefined : () => {
        const syntheticEvent = { ctrlKey: false, metaKey: false } as ReactMouseEvent;
        handleCardPlay(contextMenuVideo, syntheticEvent);
      },
      onOpenExternal: () => {
        openVideoExternally(contextMenuVideo.path);
      },
      onReveal: () => {
        revealInExplorer(contextMenuVideo.path);
      },
      onResetPending: () => setVideoStatusesBatch([contextMenuVideo.id], 'pending'),
      onResetEverything: () => resetEverything([contextMenuVideo.id]),
      onRegenerateThumbnails: () => {
        void onRegenerateThumbnails([contextMenuVideo]);
      },
      onCopyPath: () => {
        void handleCopyPath(contextMenuVideo.path);
      },
      tagMenu: tagsEnabled ? buildTagMenu(contextMenuVideo, tagVocabulary, {
        onToggle: (tagId) => useStore.getState().toggleTag([contextMenuVideo.id], tagId),
        onFind: () => useStore.getState().openTagPicker([contextMenuVideo.id], document.getElementById(`grid-item-${contextMenuVideo.id}`)),
        onManage: () => useStore.getState().setTagManagerOpen(true),
      }) : undefined,
    });
  }, [contextMenuVideo, handleCardPlay, handleCopyPath, locale, onRegenerateThumbnails, resetEverything, setVideoStatusesBatch, tagVocabulary, tagsEnabled]);

  const selectedInOrder = useMemo(() => filteredVideoIds.filter((id) => selectedIds.has(id)), [filteredVideoIds, selectedIds]);

  const listHeight = Math.max(
    0,
    dimensions.height - (gridViewMode === 'list' && activeFilteredVideos.length > 0 ? LIST_COLUMNS_BAR_HEIGHT : 0),
  );

  return (
    <div
      className="grid-mode"
      ref={containerRef}
      tabIndex={-1}
      aria-activedescendant={focusedVideoId ? `grid-item-${focusedVideoId}` : undefined}
    >
      <div className="grid-header-bar">
        <div className="grid-header-left">
          <label className="grid-search-field">
            <Search size={14} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              aria-label={t('grid.searchVideos')}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t('grid.searchPlaceholder')}
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} title={t('grid.clearSearch')} aria-label={t('grid.clearSearch')}>
                <X size={14} />
              </button>
            )}
          </label>
          <span className="grid-result-count">
            {filtersActive
              ? t('grid.resultCountFiltered', { filtered: formatNumber(activeFilteredVideos.length), total: formatNumber(activeVideos.length) })
              : t(activeFilteredVideos.length === 1 ? 'grid.resultCountOne' : 'grid.resultCountOther', { count: formatNumber(activeFilteredVideos.length) })}
          </span>
          {filtersActive && (
            <button
              type="button"
              className="grid-clear-filters-btn"
              onClick={clearFilters}
              title={t('grid.clearAllFiltersTitle')}
              aria-label={t('grid.clearAllFilters')}
            >
              <X size={12} aria-hidden="true" />
              <span>{t('grid.clear')}</span>
            </button>
          )}
        </div>
        <div className="grid-header-controls">
          <div
            className={groupByFolder ? 'grid-folder-group' : 'grid-folder-group-collapsed'}
            role={groupByFolder ? 'group' : undefined}
            aria-label={groupByFolder ? t('grid.folderGroupingAndSort') : undefined}
          >
            <button
              type="button"
              className={groupByFolder ? 'grid-folder-toggle' : 'grid-columns-btn grid-group-btn'}
              onClick={() => setGroupByFolder(!groupByFolder)}
              aria-label={t('grid.groupByFolder')}
              aria-pressed={groupByFolder}
              title={t(groupByFolder ? 'grid.groupedByFolderTitle' : 'grid.groupByFolder')}
            >
              <FolderOpen size={14} aria-hidden="true" />
              {!groupByFolder && <span>{t('grid.group')}</span>}
            </button>
            {groupByFolder && (
              <>
                <button
                  ref={folderSortBtnRef}
                  type="button"
                  className={`grid-sort-trigger grid-folder-sort-trigger${folderSortMenu ? ' active' : ''}`}
                  onClick={toggleFolderSortMenu}
                  aria-label={t('grid.sortFoldersCurrently', { field: t(FOLDER_SORT_LABEL_KEYS[folderSortBy]) })}
                  aria-haspopup="menu"
                  aria-expanded={folderSortMenu !== null}
                  title={t('grid.foldersSortedBy', { field: t(FOLDER_SORT_LABEL_KEYS[folderSortBy]), order: t(folderSortOrder === 'asc' ? 'grid.ascending' : 'grid.descending').toLowerCase() })}
                >
                  <span className="grid-folder-sort-prefix">{t('grid.foldersPrefix')}</span>
                  <span>{t(FOLDER_SORT_LABEL_KEYS[folderSortBy])}</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="grid-sort-dir-btn"
                  onClick={() => setFolderSortOrder(folderSortOrder === 'asc' ? 'desc' : 'asc')}
                  title={t(folderSortOrder === 'asc' ? 'grid.foldersAscendingTitle' : 'grid.foldersDescendingTitle')}
                  aria-label={t('grid.folderSortDirection', { order: t(folderSortOrder === 'asc' ? 'grid.ascending' : 'grid.descending').toLowerCase() })}
                >
                  {folderSortOrder === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
                </button>
              </>
            )}
          </div>
          {gridViewMode === 'grid' && (
            <div className="grid-sort-group" role="group" aria-label={t('grid.videoSortControls')}>
              <button
                ref={sortBtnRef}
                type="button"
                className={`grid-sort-trigger grid-video-sort-trigger${sortMenu ? ' active' : ''}`}
                onClick={toggleSortMenu}
                aria-label={t('grid.sortVideosCurrently', { field: getSortFieldLabel(sortBy) })}
                aria-haspopup="menu"
                aria-expanded={sortMenu !== null}
                title={t('grid.videosSortedBy', { field: getSortFieldLabel(sortBy), order: t(sortOrder === 'asc' ? 'grid.ascending' : 'grid.descending').toLowerCase() })}
              >
                <ArrowUpDown size={13} aria-hidden="true" />
                <span>{getSortFieldLabel(sortBy)}</span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="grid-sort-dir-btn"
                onClick={() => setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')}
                title={t(sortOrder === 'asc' ? 'grid.ascendingTitle' : 'grid.descendingTitle')}
                aria-label={t('grid.sortDirection', { order: t(sortOrder === 'asc' ? 'grid.ascending' : 'grid.descending').toLowerCase() })}
              >
                {sortOrder === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
              </button>
            </div>
          )}
          {gridViewMode === 'grid' ? (
            <div className="grid-card-size" title={t('grid.cardSizeTitle', { percent: Math.round(cardScale * 100) })}>
              <Maximize2 size={13} aria-hidden="true" className="grid-card-size-icon" />
              <div
                className="range-slider grid-card-size-shell"
                style={getRangeTrackStyle(0.6, 2, 0.6, cardScale)}
              >
                <input
                  type="range"
                  aria-label={t('grid.cardSize')}
                  aria-valuetext={`${Math.round(cardScale * 100)}%`}
                  className="range-input"
                  min={0.6}
                  max={2}
                  step={0.1}
                  value={cardScale}
                  onChange={(event) => setCardScale(Number(event.target.value))}
                />
              </div>
              <span className="grid-card-size-value">{Math.round(cardScale * 100)}%</span>
            </div>
          ) : (
            <button
              ref={columnsBtnRef}
              type="button"
              className={`grid-columns-btn${columnMenu ? ' active' : ''}`}
              onClick={toggleColumnMenuFromButton}
              aria-label={t('grid.chooseColumns')}
              aria-haspopup="menu"
              aria-expanded={columnMenu !== null}
              title={t('grid.chooseColumns')}
            >
              <SlidersHorizontal size={14} />
              <span>{t('grid.columns')}</span>
            </button>
          )}
          <div role="group" className="grid-view-toggle" aria-label={t('grid.viewMode')}>
            <button
              type="button"
              className={`grid-view-btn${gridViewMode === 'grid' ? ' active' : ''}`}
              onClick={() => handleChangeViewMode('grid')}
              aria-label={t('grid.gridView')}
              aria-pressed={gridViewMode === 'grid'}
              title={t('grid.gridView')}
            >
              <Grid3X3 size={14} />
            </button>
            <button
              type="button"
              className={`grid-view-btn${gridViewMode === 'list' ? ' active' : ''}`}
              onClick={() => handleChangeViewMode('list')}
              aria-label={t('grid.listView')}
              aria-pressed={gridViewMode === 'list'}
              title={t('grid.listView')}
            >
              <ListIcon size={14} />
            </button>
          </div>
        </div>
      </div>
      <div className="grid-list-shell" ref={listShellRef}>
        {activeFilteredVideos.length === 0 ? (
          <div className="grid-empty">
            <p>{t(searchQuery.trim() && !nonSearchFiltersActive ? 'grid.noVideosMatchSearch' : 'grid.noVideosMatchFilters')}</p>
            {searchQuery.trim() && !nonSearchFiltersActive ? (
              <button type="button" className="btn btn-outline" onClick={() => setSearchQuery('')}>{t('grid.clearSearch')}</button>
            ) : (
              filtersActive && <button type="button" className="btn btn-outline" onClick={clearFilters}>{t('grid.clearAllFilters')}</button>
            )}
          </div>
        ) : (
          <>
            {gridViewMode === 'list' && (
              <div
                ref={listHeaderRef}
                className="grid-list-columns"
                role="table"
                aria-label={t('grid.videoListColumns')}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setColumnMenu({ x: event.clientX, y: event.clientY });
                }}
              >
                <div
                  role="row"
                  className="grid-list-columns-inner"
                  style={{ width: totalTableWidth + LIST_SCROLLBAR_GUTTER, minWidth: '100%' }}
                >
                  {renderedColumns.map((col) => {
                    const isFolderGroupSort = col.sortField === 'folder' && groupByFolder;
                    const isSorted = isFolderGroupSort
                      ? folderSortBy === 'name'
                      : Boolean(col.sortField && sortBy === col.sortField);
                    const activeOrder = isFolderGroupSort ? folderSortOrder : sortOrder;
                    const ariaSort = col.sortField
                      ? (isSorted ? (activeOrder === 'asc' ? 'ascending' : 'descending') : 'none')
                      : undefined;
                    return (
                      <div
                        key={col.id}
                        role="columnheader"
                        aria-label={t(col.labelKey)}
                        aria-sort={ariaSort}
                        className={`list-col-header${col.align === 'right' ? ' list-col-right' : col.align === 'center' ? ' list-col-center' : ''}${isSorted ? ' list-col-sorted' : ''}${resizingColId === col.id ? ' list-col-resizing' : ''}`}
                        style={{ width: col.width, flex: '0 0 auto' }}
                      >
                        {col.sortField ? (
                          <button
                            type="button"
                            className="list-col-sort-btn"
                            onClick={() => handleColumnSort(col)}
                            title={t(isFolderGroupSort ? 'grid.sortFoldersByColumn' : 'grid.sortByColumn', { column: t(col.labelKey) })}
                          >
                            <span className="list-col-label">{t(col.labelKey)}</span>
                            {isSorted && (
                              activeOrder === 'asc'
                                ? <ArrowUp size={11} className="list-col-sort-icon" aria-hidden="true" />
                                : <ArrowDown size={11} className="list-col-sort-icon" aria-hidden="true" />
                            )}
                          </button>
                        ) : (
                          <span className="list-col-static-label">{t(col.labelKey)}</span>
                        )}
                        <span
                          role="separator"
                          tabIndex={0}
                          aria-orientation="vertical"
                          aria-label={t('grid.resizeColumn', { column: t(col.labelKey) })}
                          aria-valuemin={col.minWidth}
                          aria-valuemax={col.maxWidth}
                          aria-valuenow={col.width}
                          className="list-col-resizer"
                          onPointerDown={(event) => handleColumnResizeStart(col, event)}
                          onKeyDown={(event) => handleColumnResizeKeyDown(col, event)}
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => handleColumnResizeReset(col, event)}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <List
              key={gridViewMode}
              listRef={listRef}
              className={gridViewMode === 'list' ? 'grid-list grid-list-mode' : 'grid-list'}
              rowCount={rows.length}
              rowComponent={Row}
              rowHeight={getItemSize}
              rowProps={rowRenderSignals}
              overscanCount={gridViewMode === 'list' ? 8 : 2}
              onRowsRendered={handleRowsRendered}
              onScroll={handleScroll}
              style={{ height: listHeight, width: dimensions.width }}
            />
          </>
        )}
      </div>

      {headerIndexes.length > 1 && (
        <button className="grid-next-folder-btn" onClick={handleNextFolder} title={t('grid.goToNextFolder')} aria-label={t('grid.goToNextFolder')}>
          <ChevronDown size={15} />
        </button>
      )}

      {selectedIds.size > 0 && (
        <div className="grid-batch-bar">
          {tagsEnabled && <TagBar videoIds={selectedInOrder} className="grid-batch-tags" />}
          <div className="grid-batch-count">{t('grid.selectedCount', { count: selectedIds.size })}</div>
          <div className="grid-batch-actions">
            {selectedIds.size === 2 && onCompareVideos && (
              <button
                type="button"
                className="btn btn-ghost grid-batch-btn grid-batch-compare"
                onClick={() => {
                  const pair = filteredVideoIds.filter((id) => selectedIds.has(id));
                  if (pair.length === 2) onCompareVideos([pair[0]!, pair[1]!]);
                }}
                title={t('grid.compareTwoTitle')}
              >
                <Columns2 size={14} />
                {t('grid.compareTwo')}
              </button>
            )}
            <button className="btn btn-ghost grid-batch-btn grid-batch-keep" onClick={() => handleBatchStatus('keep')}>
              <Check size={14} />
              {t('grid.keep')}
            </button>
            <button className="btn btn-ghost grid-batch-btn grid-batch-delete" onClick={() => handleBatchStatus('delete')}>
              <Trash2 size={14} />
              {t('grid.delete')}
            </button>
            <button className="btn btn-ghost grid-batch-btn grid-batch-skip" onClick={() => handleBatchStatus('skipped')}>
              <SkipForward size={14} />
              {t('grid.skip')}
            </button>
            <button className="btn btn-ghost grid-batch-btn grid-batch-reset" onClick={() => handleBatchStatus('pending')} title={t('grid.setsStatusToPendingTitle')}>
              <RotateCcw size={14} />
              {t('grid.resetStatus')}
            </button>
            <button className="btn btn-ghost grid-batch-btn grid-batch-reset" onClick={() => handleBatchStatus('everything')} title={RESET_EVERYTHING_HINT}>
              <Eraser size={14} />
              {t('grid.resetEverything')}
            </button>
            <button
              className="btn btn-ghost grid-batch-btn grid-batch-regenerate"
              onClick={handleBatchRegenerateThumbnails}
              disabled={isScanning}
              title={t('grid.regenerateTitle')}
            >
              <RefreshCw size={14} />
              {t('grid.thumbs')}
            </button>
            <button className="btn btn-ghost grid-batch-btn grid-batch-clear" onClick={handleClearSelection}>
              <X size={14} />
              {t('grid.clear')}
            </button>
          </div>
        </div>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.kind === 'video' ? videoContextMenuItems : folderContextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}

      {columnMenu && (
        <AppMenu
          x={columnMenu.x}
          y={columnMenu.y}
          label={t('grid.listColumnsMenuLabel')}
          items={columnMenuItems}
          keepOpenWithin=".grid-columns-btn"
          onClose={(refocus) => {
            setColumnMenu(null);
            if (refocus) columnsBtnRef.current?.focus();
          }}
        />
      )}

      {sortMenu && (
        <AppMenu
          x={sortMenu.x}
          y={sortMenu.y}
          label={t('grid.sortVideosMenuLabel')}
          items={sortMenuItems}
          keepOpenWithin=".grid-video-sort-trigger"
          onClose={(refocus) => {
            setSortMenu(null);
            if (refocus) sortBtnRef.current?.focus();
          }}
        />
      )}

      {folderSortMenu && (
        <AppMenu
          x={folderSortMenu.x}
          y={folderSortMenu.y}
          label={t('grid.sortFoldersMenuLabel')}
          items={folderSortMenuItems}
          keepOpenWithin=".grid-folder-sort-trigger"
          onClose={(refocus) => {
            setFolderSortMenu(null);
            if (refocus) folderSortBtnRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

export const __test__ = {
  sameVideoIdOrder,
  buildGridRows,
  moveGridFocus,
  getLastSelectedIdInOrder,
  getRangeAnchorIdForSelection,
  hasActiveRowRuntime: () => gridRowRuntime !== null,
};
