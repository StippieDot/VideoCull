import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  MinusSquare,
  RotateCcw,
  Search,
  Square,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import ModalDialog from './ModalDialog';
import useStore from '../store';
import { deleteMarkedVideos, summarizeDeleteResults } from '../deletion';
import { formatRecentPath, formatSize, getFolderPath, trashName } from '../utils';
import type { DeleteResult, Video } from '../types';
import './Dialog.css';
import './DeleteStagingModal.css';
import { useT } from '../i18n';

interface FolderGroup {
  folder: string;
  videos: Video[];
  onlineVideos: Video[];
  includedCount: number;
  includedBytes: number;
  totalBytes: number;
}

export default function DeleteStagingModal({ onDeleted }: { onDeleted?: () => void }) {
  const t = useT();
  const open = useStore((s) => s.deleteStagingOpen);
  const setOpen = useStore((s) => s.setDeleteStagingOpen);
  const videos = useStore((s) => s.videos);
  const isScanning = useStore((s) => s.isScanning);
  const isDeleting = useStore((s) => s.isDeleting);
  const setIsDeleting = useStore((s) => s.setIsDeleting);
  const setVideoStatus = useStore((s) => s.setVideoStatus);
  const removeDeletedVideos = useStore((s) => s.removeDeletedVideos);
  const removeEmptyFoldersAfterDelete = useStore((s) => s.settings.removeEmptyFoldersAfterDelete);
  const pushToast = useStore((s) => s.pushToast);

  const markedVideos = useMemo(() => videos.filter((v) => v.status === 'delete'), [videos]);
  const onlineMarked = useMemo(() => markedVideos.filter((v) => !v.offline), [markedVideos]);
  const offlineMarked = useMemo(() => markedVideos.filter((v) => v.offline), [markedVideos]);

  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const [confirmStep, setConfirmStep] = useState<{ kind: 'permanent' | 'retry'; paths: string[] } | null>(null);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      resolverRef.current?.(false);
      resolverRef.current = null;
      setConfirmStep(null);
      setExcludedIds(new Set());
      setCollapsedFolders(new Set());
      setSearch('');
    }
  }, [open]);

  useEffect(() => () => {
    resolverRef.current?.(false);
    resolverRef.current = null;
  }, []);

  const filteredMarked = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return markedVideos;
    return markedVideos.filter((v) => (
      v.filename.toLowerCase().includes(q) || v.path.toLowerCase().includes(q)
    ));
  }, [markedVideos, search]);

  const folderGroups = useMemo<FolderGroup[]>(() => {
    const groups = new Map<string, FolderGroup>();
    for (const video of filteredMarked) {
      const folder = getFolderPath(video);
      let group = groups.get(folder);
      if (!group) {
        group = {
          folder,
          videos: [],
          onlineVideos: [],
          includedCount: 0,
          includedBytes: 0,
          totalBytes: 0,
        };
        groups.set(folder, group);
      }
      group.videos.push(video);
      group.totalBytes += video.sizeBytes;
      if (!video.offline) {
        group.onlineVideos.push(video);
        if (!excludedIds.has(video.id)) {
          group.includedCount += 1;
          group.includedBytes += video.sizeBytes;
        }
      }
    }
    return Array.from(groups.values()).sort(
      (a, b) => (b.totalBytes - a.totalBytes) || a.folder.localeCompare(b.folder),
    );
  }, [excludedIds, filteredMarked]);

  const filteredOnline = useMemo(
    () => filteredMarked.filter((v) => !v.offline),
    [filteredMarked],
  );
  const selectedOnline = useMemo(
    () => onlineMarked.filter((v) => !excludedIds.has(v.id)),
    [excludedIds, onlineMarked],
  );
  const selectedBytes = useMemo(
    () => selectedOnline.reduce((sum, v) => sum + v.sizeBytes, 0),
    [selectedOnline],
  );
  const filteredSelectedCount = useMemo(
    () => filteredOnline.filter((v) => !excludedIds.has(v.id)).length,
    [excludedIds, filteredOnline],
  );
  const hiddenSelectedCount = search.trim() ? Math.max(0, selectedOnline.length - filteredSelectedCount) : 0;
  const canIncludeShown = useMemo(
    () => filteredOnline.some((v) => excludedIds.has(v.id)),
    [excludedIds, filteredOnline],
  );
  const canUncheckShown = filteredSelectedCount > 0;

  const settleConfirm = (confirmed: boolean) => {
    resolverRef.current?.(confirmed);
    resolverRef.current = null;
    setConfirmStep(null);
  };

  const handleClose = () => {
    if (isDeleting && confirmStep) {
      settleConfirm(false);
      return;
    }
    if (!isDeleting) setOpen(false);
  };

  const toggleInclude = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderInclude = (group: FolderGroup) => {
    if (group.onlineVideos.length === 0 || isDeleting) return;
    const allIncluded = group.includedCount === group.onlineVideos.length;
    setExcludedIds((prev) => {
      const next = new Set(prev);
      for (const video of group.onlineVideos) {
        if (allIncluded) next.add(video.id);
        else next.delete(video.id);
      }
      return next;
    });
  };

  const toggleFolderCollapsed = (folder: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  const handleUnmark = (videoId: string) => {
    setVideoStatus(videoId, 'pending');
    setExcludedIds((prev) => {
      if (!prev.has(videoId)) return prev;
      const next = new Set(prev);
      next.delete(videoId);
      return next;
    });
  };

  const askInlineConfirm = (kind: 'permanent' | 'retry', paths: string[]) => new Promise<boolean>((resolve) => {
    resolverRef.current?.(false);
    resolverRef.current = resolve;
    setConfirmStep({ kind, paths });
  });

  const toggleFilteredInclude = (include: boolean) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      for (const video of filteredOnline) {
        if (include) next.delete(video.id);
        else next.add(video.id);
      }
      return next;
    });
  };

  const handleExecuteDelete = async () => {
    if (!window.electronAPI || isScanning || isDeleting || selectedOnline.length === 0) return;
    const { directory: startedDirectory, directories: startedDirectories } = useStore.getState();
    const startedSessionKey = startedDirectories.join('\0');
    setIsDeleting(true);
    let executionFailed = false;
    try {
      const results: DeleteResult[] = await deleteMarkedVideos({
        filePaths: selectedOnline.map((v) => v.path),
        moveToTrash: window.electronAPI.batchDelete,
        permanentlyDelete: window.electronAPI.permanentlyDelete,
        confirmPermanentDelete: (paths) => askInlineConfirm('permanent', paths),
        confirmRetry: (paths) => askInlineConfirm('retry', paths),
      });
      const currentState = useStore.getState();
      if (
        currentState.directory !== startedDirectory
        || currentState.directories.join('\0') !== startedSessionKey
      ) {
        return;
      }
      const succeededSet = new Set(results.filter((r) => r.success).map((r) => r.path));
      const freed = selectedOnline
        .filter((v) => succeededSet.has(v.path))
        .reduce((sum, v) => sum + v.sizeBytes, 0);
      removeDeletedVideos([...succeededSet]);
      pushToast(summarizeDeleteResults(results, { freedBytes: freed }));
      setOpen(false);
      onDeleted?.();
    } catch (err) {
      executionFailed = true;
      console.error('Delete staging execution failed:', err);
      pushToast({
        title: t('deleteStaging.deleteFailedTitle'),
        detail: t('deleteStaging.deleteFailedDetail'),
        kind: 'error',
      });
    } finally {
      setIsDeleting(false);
      if (executionFailed) {
        queueMicrotask(() => confirmButtonRef.current?.focus());
      }
    }
  };

  const destName = trashName();

  return (
    <ModalDialog
      open={open}
      onClose={handleClose}
      role={confirmStep ? 'alertdialog' : 'dialog'}
      ariaLabelledBy={confirmStep ? 'delete-staging-confirm-title' : 'delete-staging-title'}
      ariaDescribedBy={confirmStep ? 'delete-staging-confirm-desc' : undefined}
      className="dialog-window delete-staging-modal"
      closeOnBackdrop={!isDeleting}
      closeOnEscape={!isDeleting || confirmStep !== null}
      scopeId="delete-staging"
    >
      <div className="dialog-header">
        <div>
          <h2 id={confirmStep ? 'delete-staging-confirm-title' : 'delete-staging-title'}>
            {confirmStep
              ? (confirmStep.kind === 'retry' ? t('deleteStaging.filesInUse') : t('deleteStaging.destUnavailable', { dest: destName }))
              : t('deleteStaging.title')}
          </h2>
          {!confirmStep && (
            <p className="delete-staging-subtitle">
              {t('deleteStaging.subtitle', { selected: selectedOnline.length, total: markedVideos.length, size: formatSize(selectedBytes), dest: destName })}
              {hiddenSelectedCount > 0 ? t('deleteStaging.hiddenSelectedSuffix', { count: hiddenSelectedCount }) : ''}
              {removeEmptyFoldersAfterDelete ? t('deleteStaging.emptyFoldersSuffix') : ''}
            </p>
          )}
        </div>
        <button
          type="button"
          className="dialog-close-btn"
          onClick={handleClose}
          disabled={isDeleting && !confirmStep}
          aria-label={t('deleteStaging.close')}
        >
          <X size={16} />
        </button>
      </div>

      {confirmStep ? (
        <div className="delete-staging-body">
          <div className="delete-staging-warning-banner" id="delete-staging-confirm-desc">
            <AlertTriangle size={16} />
            <span>
              {confirmStep.kind === 'retry'
                ? t(confirmStep.paths.length === 1 ? 'deleteStaging.retryWarningOne' : 'deleteStaging.retryWarningOther', { count: confirmStep.paths.length })
                : t(confirmStep.paths.length === 1 ? 'deleteStaging.permanentWarningOne' : 'deleteStaging.permanentWarningOther', { count: confirmStep.paths.length, dest: destName })}
            </span>
          </div>
          <ul
            className="delete-staging-confirm-paths"
            aria-label={confirmStep.kind === 'permanent' ? t('deleteStaging.filesToPermanentlyDelete') : t('deleteStaging.filesInUse')}
          >
            {confirmStep.paths.map((filePath) => (
              <li key={filePath} title={filePath}>{filePath}</li>
            ))}
          </ul>
          <div className="delete-staging-footer">
            {confirmStep.kind === 'retry' ? (
              <>
                <button type="button" className="btn btn-ghost" onClick={() => settleConfirm(false)}>
                  {t('deleteStaging.skipBusyFiles')}
                </button>
                <button type="button" className="btn btn-primary" autoFocus onClick={() => settleConfirm(true)}>
                  {t('deleteStaging.retry')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-ghost" autoFocus onClick={() => settleConfirm(false)}>
                  {t('deleteStaging.cancel')}
                </button>
                <button type="button" className="btn btn-danger" onClick={() => settleConfirm(true)}>
                  {t('deleteStaging.deletePermanently')}
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="delete-staging-body">
          {offlineMarked.length > 0 && (
            <div className="delete-staging-warning-banner">
              <WifiOff size={15} />
              <span>
                {t(offlineMarked.length === 1 ? 'deleteStaging.offlineWarningOne' : 'deleteStaging.offlineWarningOther', { count: offlineMarked.length })}
              </span>
            </div>
          )}

          <div className="delete-staging-controls">
            <label className="delete-staging-search">
              <Search size={14} />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('deleteStaging.filterMarked')}
                aria-label={t('deleteStaging.filterMarked')}
              />
            </label>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => toggleFilteredInclude(true)}
              disabled={!canIncludeShown || isDeleting}
            >
              {t('deleteStaging.includeAll')}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => toggleFilteredInclude(false)}
              disabled={!canUncheckShown || isDeleting}
            >
              {t('deleteStaging.uncheckAll')}
            </button>
          </div>

          <div className="delete-staging-tree" role="group" aria-label={t('deleteStaging.videosMarkedAria')}>
            {folderGroups.length === 0 ? (
              <div className="delete-staging-empty">
                {markedVideos.length === 0 ? t('deleteStaging.emptyNone') : t('deleteStaging.emptyNoMatch')}
              </div>
            ) : folderGroups.map((group) => {
              const allOnlineIncluded = group.onlineVideos.length > 0 && group.includedCount === group.onlineVideos.length;
              const someOnlineIncluded = group.includedCount > 0 && !allOnlineIncluded;
              const isCollapsed = collapsedFolders.has(group.folder);
              const folderLabel = formatRecentPath(group.folder) || group.folder;
              return (
                <section key={group.folder} className="delete-staging-group">
                  <div className="delete-staging-group-header">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={allOnlineIncluded ? 'true' : someOnlineIncluded ? 'mixed' : 'false'}
                      aria-label={t('deleteStaging.includeFolderAria', { folder: folderLabel })}
                      className="delete-staging-check"
                      disabled={group.onlineVideos.length === 0 || isDeleting}
                      onClick={() => toggleFolderInclude(group)}
                    >
                      {allOnlineIncluded ? (
                        <CheckSquare size={15} />
                      ) : someOnlineIncluded ? (
                        <MinusSquare size={15} />
                      ) : (
                        <Square size={15} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="delete-staging-group-toggle"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleFolderCollapsed(group.folder)}
                      title={group.folder}
                    >
                      {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      <span className="delete-staging-folder-name">{folderLabel}</span>
                      <span className="delete-staging-group-meta">
                        {group.includedCount}/{group.videos.length} · {formatSize(group.includedBytes)}
                      </span>
                    </button>
                  </div>
                  {!isCollapsed && (
                    <ul className="delete-staging-list">
                      {group.videos.map((video) => {
                        const checked = !video.offline && !excludedIds.has(video.id);
                        return (
                          <li key={video.id} className={`delete-staging-row${video.offline ? ' offline' : ''}`}>
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              className="delete-staging-check"
                              disabled={Boolean(video.offline) || isDeleting}
                              onClick={() => toggleInclude(video.id)}
                              aria-label={t('deleteStaging.deleteVideoAria', { filename: video.filename })}
                            >
                              {checked ? <CheckSquare size={15} /> : <Square size={15} />}
                            </button>
                            <div className="delete-staging-info">
                              <span className="delete-staging-name" title={video.path}>{video.filename}</span>
                            </div>
                            <span className="delete-staging-size">{formatSize(video.sizeBytes)}</span>
                            {video.offline && <span className="delete-staging-offline-tag">{t('deleteStaging.offlineTag')}</span>}
                            <button
                              type="button"
                              className="delete-staging-unmark"
                              disabled={isDeleting}
                              onClick={() => handleUnmark(video.id)}
                              title={t('deleteStaging.unmarkTitle')}
                              aria-label={t('deleteStaging.unmarkAria', { filename: video.filename })}
                            >
                              <RotateCcw size={13} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>

          <div className="delete-staging-footer">
            <button type="button" className="btn btn-ghost" onClick={handleClose} disabled={isDeleting}>
              {t('deleteStaging.cancel')}
            </button>
            <button
              ref={confirmButtonRef}
              type="button"
              className="btn btn-danger"
              autoFocus
              disabled={isScanning || isDeleting || selectedOnline.length === 0}
              onClick={() => void handleExecuteDelete()}
            >
              <Trash2 size={14} />
              {isScanning
                ? t('deleteStaging.waitingForScan')
                : isDeleting
                  ? t('deleteStaging.deleting')
                  : t('deleteStaging.moveToDest', { count: selectedOnline.length, dest: destName, size: formatSize(selectedBytes) })}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
