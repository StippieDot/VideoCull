import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { List, type RowComponentProps } from 'react-window';
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  FileVideo,
  Folder,
  FolderOpen,
  Folders,
  FolderTree as FolderTreeIcon,
  Search,
  X,
} from 'lucide-react';
import {
  buildFolderTree,
  findAncestorKeys,
  flattenVisibleFolderRows,
  hasFolderHierarchy,
  type FolderTreeNode,
  type VisibleFolderRow,
} from '../folderTree';
import useStore from '../store';
import type { Video } from '../types';
import { formatSize, getFolderPath, isFolderInside, normalizeFolder } from '../utils';
import ContextMenu, { copyTextToClipboard } from './ContextMenu';
import { buildCopyPathSuccessDetail, buildFolderHeaderMenu } from './contextMenuBuilders';
import { revealInExplorer } from '../appCommands';
import { formatNumber, useI18n, useT } from '../i18n';
import './FolderTree.css';

interface FolderTreeProps {
  tree?: FolderTreeNode[];
  onClose?: () => void;
  onReviewFolder?: (folderPath: string, includeSubfolders?: boolean) => void;
  onRegenerateThumbnails?: (videos: Video[]) => void;
}

interface FolderRowData {
  rows: VisibleFolderRow[];
  activeKey: string | null;
  includeSubfolders: boolean;
  totalCount: number;
  pendingCount: number;
  onSelectAll: () => void;
  onSelectRootFiles: (node: FolderTreeNode, isActive: boolean) => void;
  onSelectFolder: (node: FolderTreeNode, isActive: boolean) => void;
  onToggleExpand: (key: string, event: MouseEvent) => void;
  onRowContextMenu: (x: number, y: number, path: string, directOnly: boolean) => void;
  onRowKeyDown: (event: KeyboardEvent<HTMLElement>, path: string, directOnly: boolean) => void;
}

function FolderPaneRow({
  index,
  style,
  ariaAttributes,
  rows,
  activeKey,
  includeSubfolders,
  totalCount,
  pendingCount,
  onSelectAll,
  onSelectRootFiles,
  onSelectFolder,
  onToggleExpand,
  onRowContextMenu,
  onRowKeyDown,
}: RowComponentProps<FolderRowData>) {
  const t = useT();
  const row = rows[index];
  if (!row) return null;

  if (row.kind === 'all') {
    const isActive = activeKey === null;
    const allTitle = pendingCount > 0
      ? t(totalCount === 1 ? 'folder.allTitlePendingOne' : 'folder.allTitlePendingOther', { pending: formatNumber(pendingCount), total: formatNumber(totalCount) })
      : t(totalCount === 1 ? 'folder.videoCountOne' : 'folder.videoCountOther', { count: formatNumber(totalCount) });

    return (
      <div style={style} {...ariaAttributes} className="folder-pane-row-wrap">
        <button
          type="button"
          className={`folder-tree-row folder-tree-all${isActive ? ' active' : ''}`}
          onClick={onSelectAll}
          aria-pressed={isActive}
          title={allTitle}
        >
          <Folders size={14} className="folder-tree-icon" />
          <span className="folder-tree-name">{t('folder.allFolders')}</span>
          <span className="folder-tree-meta">
            <span className={pendingCount > 0 ? 'folder-tree-pending' : 'folder-tree-total'}>
              {formatNumber(pendingCount > 0 ? pendingCount : totalCount)}
            </span>
          </span>
        </button>
      </div>
    );
  }

  if (row.kind === 'root-files') {
    const { node } = row;
    const isActive = activeKey === node.key && !includeSubfolders;

    return (
      <div style={style} {...ariaAttributes} className="folder-pane-row-wrap">
        <button
          type="button"
          className={`folder-tree-row folder-tree-all${isActive ? ' active' : ''}`}
          onClick={() => onSelectRootFiles(node, isActive)}
          onContextMenu={(event) => {
            event.preventDefault();
            onRowContextMenu(event.clientX, event.clientY, node.path, true);
          }}
          onKeyDown={(event) => onRowKeyDown(event, node.path, true)}
          aria-pressed={isActive}
          title={t(node.directCount === 1 ? 'folder.rootFilesTitleOne' : 'folder.rootFilesTitleOther', { path: node.path, count: formatNumber(node.directCount) })}
        >
          <FileVideo size={14} className="folder-tree-icon" />
          <span className="folder-tree-name">{t('folder.rootFiles')}</span>
          <span className="folder-tree-meta">
            <span className="folder-tree-total">{formatNumber(node.directCount)}</span>
          </span>
        </button>
      </div>
    );
  }

  const { node, visualDepth, hasChildren, isExpanded } = row;
  const isActive = activeKey === node.key && (includeSubfolders || !hasChildren);

  return (
    <div style={style} {...ariaAttributes} className="folder-pane-row-wrap">
      <div
        className={`folder-tree-row${isActive ? ' active' : ''}`}
        style={{ paddingLeft: `${8 + visualDepth * 14}px` }}
        onContextMenu={(event) => {
          event.preventDefault();
          onRowContextMenu(event.clientX, event.clientY, node.path, false);
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            className="folder-tree-chevron"
            onClick={(event) => onToggleExpand(node.key, event)}
            aria-label={t(isExpanded ? 'folder.collapseNamed' : 'folder.expandNamed', { name: node.name })}
            aria-expanded={isExpanded}
          >
            {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>
        ) : (
          <span className="folder-tree-chevron-spacer" aria-hidden="true" />
        )}
        <button
          type="button"
          className="folder-tree-select"
          onClick={() => onSelectFolder(node, isActive)}
          onKeyDown={(event) => onRowKeyDown(event, node.path, false)}
          aria-pressed={isActive}
          title={t(node.totalCount === 1 ? 'folder.rowTitleOne' : 'folder.rowTitleOther', { path: node.path, count: formatNumber(node.totalCount), size: formatSize(node.totalBytes) })}
        >
          {isActive ? <FolderOpen size={14} className="folder-tree-icon" /> : <Folder size={14} className="folder-tree-icon" />}
          <span className="folder-tree-name">{node.name}</span>
          <span className="folder-tree-meta">
            {node.pendingCount > 0 ? (
              <span className="folder-tree-pending" title={t('folder.pendingCount', { count: formatNumber(node.pendingCount) })}>
                {formatNumber(node.pendingCount)}
              </span>
            ) : (
              <span
                className="folder-tree-total"
                title={t(node.totalCount === 1 ? 'folder.videoCountOne' : 'folder.videoCountOther', { count: formatNumber(node.totalCount) })}
              >
                {formatNumber(node.totalCount)}
              </span>
            )}
          </span>
        </button>
      </div>
    </div>
  );
}

export default function FolderTree({
  tree: treeProp,
  onClose,
  onReviewFolder,
  onRegenerateThumbnails,
}: FolderTreeProps) {
  const t = useT();
  const locale = useI18n((s) => s.locale);
  const videos = useStore((s) => s.videos);
  const directories = useStore((s) => s.directories);
  const folderFilter = useStore((s) => s.folderFilter);
  const setFolderFilter = useStore((s) => s.setFolderFilter);
  const setVideoStatusesBatch = useStore((s) => s.setVideoStatusesBatch);
  const resetVideoDecisions = useStore((s) => s.resetVideoDecisions);
  const pushToast = useStore((s) => s.pushToast);
  const totalCount = useStore((s) => s.stats.total);
  const pendingCount = useStore((s) => s.stats.pending);

  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    path: string;
    directOnly: boolean;
  } | null>(null);

  const storeTree = useMemo(
    () => (treeProp ? null : buildFolderTree(videos, directories)),
    [directories, treeProp, videos],
  );
  const effectiveTree = treeProp ?? storeTree ?? [];

  const lastAutoExpandedFilterRef = useRef<string | null>(null);
  const filterPath = folderFilter?.path ?? null;
  useEffect(() => {
    if (!filterPath) {
      lastAutoExpandedFilterRef.current = null;
      return;
    }
    if (lastAutoExpandedFilterRef.current === filterPath) return;
    const ancestors = findAncestorKeys(effectiveTree, filterPath);
    if (ancestors.length === 0) return;
    lastAutoExpandedFilterRef.current = filterPath;
    setExpandedKeys((prev) => {
      if (ancestors.every((key) => prev.has(key))) return prev;
      const next = new Set(prev);
      for (const key of ancestors) next.add(key);
      return next;
    });
  }, [effectiveTree, filterPath]);

  const contextMenuItems = useMemo(() => {
    if (!contextMenu) return [];
    const targetPath = contextMenu.path;
    const targetKey = normalizeFolder(targetPath);
    const includeSubfolders = !contextMenu.directOnly;
    const allVideos = useStore.getState().videos;
    const folderVideos = allVideos.filter((video) => {
      const folder = getFolderPath(video);
      return includeSubfolders
        ? isFolderInside(folder, targetPath)
        : normalizeFolder(folder) === targetKey;
    });
    const folderVideoIds = folderVideos.map((v) => v.id);

    return buildFolderHeaderMenu({
      onReviewFolder: () => {
        if (onReviewFolder) onReviewFolder(targetPath, includeSubfolders);
        else {
          setFolderFilter({ path: targetPath, includeSubfolders });
          useStore.getState().setReviewScopeIds(folderVideoIds);
          useStore.getState().setReviewIndex(0);
          useStore.getState().setReviewMode(true);
        }
      },
      onFilterToFolder: () => setFolderFilter({ path: targetPath, includeSubfolders: false }),
      onRevealFolder: () => revealInExplorer(targetPath),
      onCopyFolderPath: () => {
        void copyTextToClipboard(targetPath).then(() => {
          pushToast({
            title: t('menu.folderPathCopied'),
            detail: buildCopyPathSuccessDetail(targetPath),
            kind: 'success',
          });
        }).catch(() => {
          pushToast({ title: t('menu.copyFailed'), detail: t('folder.copyFolderPathFailed'), kind: 'error' });
        });
      },
      onMarkKeep: () => setVideoStatusesBatch(folderVideoIds, 'keep'),
      onMarkDelete: () => setVideoStatusesBatch(folderVideoIds, 'delete'),
      onResetPending: () => setVideoStatusesBatch(folderVideoIds, 'pending'),
      onResetEverything: () => resetVideoDecisions(folderVideoIds),
      onRegenerateThumbnails: () => {
        if (onRegenerateThumbnails && folderVideos.length > 0) {
          onRegenerateThumbnails(folderVideos);
        }
      },
    });
  }, [contextMenu, locale, onRegenerateThumbnails, onReviewFolder, pushToast, resetVideoDecisions, setFolderFilter, setVideoStatusesBatch, t]);

  const hasHierarchy = hasFolderHierarchy(effectiveTree);
  const { rows, matchingFolderCount, totalFolderCount } = useMemo(
    () => (
      hasHierarchy
        ? flattenVisibleFolderRows(effectiveTree, expandedKeys, { query: searchQuery, pendingOnly })
        : { rows: [], matchingFolderCount: 0, totalFolderCount: 0 }
    ),
    [effectiveTree, expandedKeys, hasHierarchy, pendingOnly, searchQuery],
  );

  const handleSelectAll = useCallback(() => {
    setFolderFilter(null);
  }, [setFolderFilter]);

  const handleSelectRootFiles = useCallback((node: FolderTreeNode, isActive: boolean) => {
    if (isActive) setFolderFilter(null);
    else setFolderFilter({ path: node.path, includeSubfolders: false });
  }, [setFolderFilter]);

  const handleSelectFolder = useCallback((node: FolderTreeNode, isActive: boolean) => {
    if (isActive) setFolderFilter(null);
    else setFolderFilter({ path: node.path, includeSubfolders: true });
  }, [setFolderFilter]);

  const handleToggleExpand = useCallback((key: string, event: MouseEvent) => {
    event.stopPropagation();
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleRowContextMenu = useCallback((x: number, y: number, path: string, directOnly: boolean) => {
    setContextMenu({ x, y, path, directOnly });
  }, []);

  const handleRowKeyDown = useCallback((event: KeyboardEvent<HTMLElement>, path: string, directOnly: boolean) => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    setContextMenu({
      x: Math.round(rect.left + 20),
      y: Math.round(rect.bottom + 4),
      path,
      directOnly,
    });
  }, []);

  const activeKey = folderFilter ? normalizeFolder(folderFilter.path) : null;
  const includeSubfolders = folderFilter?.includeSubfolders !== false;

  const rowProps = useMemo<FolderRowData>(() => ({
    rows,
    activeKey,
    includeSubfolders,
    totalCount,
    pendingCount,
    onSelectAll: handleSelectAll,
    onSelectRootFiles: handleSelectRootFiles,
    onSelectFolder: handleSelectFolder,
    onToggleExpand: handleToggleExpand,
    onRowContextMenu: handleRowContextMenu,
    onRowKeyDown: handleRowKeyDown,
  }), [
    rows,
    activeKey,
    includeSubfolders,
    totalCount,
    pendingCount,
    handleSelectAll,
    handleSelectRootFiles,
    handleSelectFolder,
    handleToggleExpand,
    handleRowContextMenu,
    handleRowKeyDown,
  ]);

  if (!hasHierarchy) return null;

  const trimmedSearch = searchQuery.trim();
  const isSearching = trimmedSearch.length > 0;
  const showFilteredCount = (isSearching || pendingOnly) && matchingFolderCount !== totalFolderCount;
  const countLabel = showFilteredCount
    ? `${formatNumber(matchingFolderCount)} / ${formatNumber(totalFolderCount)}`
    : formatNumber(totalFolderCount);

  return (
    <aside className="folder-pane" aria-label={t('folder.explorer')}>
      <div className="folder-pane-header">
        <div className="folder-pane-title">
          <FolderTreeIcon size={16} aria-hidden="true" />
          <span>{t('folder.folders')}</span>
          <span className="folder-pane-count">{countLabel}</span>
        </div>
        <div className="folder-pane-actions">
          <button
            type="button"
            className="folder-pane-icon-btn"
            onClick={() => setExpandedKeys(new Set())}
            disabled={expandedKeys.size === 0 || isSearching}
            title={t('folder.collapseAll')}
            aria-label={t('folder.collapseAll')}
          >
            <ChevronsDownUp size={14} />
          </button>
          {onClose && (
            <button
              type="button"
              className="folder-pane-icon-btn"
              onClick={onClose}
              title={t('folder.closeExplorer')}
              aria-label={t('folder.closeExplorer')}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="folder-pane-toolbar">
        <div className="folder-pane-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && searchQuery) {
                event.stopPropagation();
                setSearchQuery('');
              }
            }}
            placeholder={t('folder.filterFolders')}
            aria-label={t('folder.filterFolders')}
          />
          {searchQuery && (
            <button
              type="button"
              className="folder-pane-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label={t('folder.clearSearch')}
            >
              <X size={12} />
            </button>
          )}
        </div>
        <div className="folder-pane-filters">
          <button
            type="button"
            className={`folder-pane-chip${pendingOnly ? ' active' : ''}`}
            onClick={() => setPendingOnly((v) => !v)}
            aria-pressed={pendingOnly}
          >
            {t('folder.pendingOnly')}
          </button>
          {folderFilter !== null && (
            <button
              type="button"
              className="folder-pane-clear"
              onClick={() => setFolderFilter(null)}
            >
              {t('folder.clearFilter')}
            </button>
          )}
        </div>
      </div>

      <div className="folder-pane-body">
        {rows.length === 0 ? (
          <div className="folder-pane-empty">
            <p>{isSearching ? t('folder.noMatch', { query: trimmedSearch }) : t('folder.allReviewed')}</p>
            <button
              type="button"
              className="folder-pane-empty-reset"
              onClick={() => {
                setSearchQuery('');
                setPendingOnly(false);
              }}
            >
              {t('folder.reset')}
            </button>
          </div>
        ) : (
          <List
            className="folder-pane-list"
            rowCount={rows.length}
            rowHeight={32}
            defaultHeight={480}
            overscanCount={10}
            rowComponent={FolderPaneRow}
            rowProps={rowProps}
          />
        )}
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenuItems}
          onClose={() => setContextMenu(null)}
        />
      )}
    </aside>
  );
}
