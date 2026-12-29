import type { DuplicateGroup, TagDefinition, Video } from '../types';
import { countTags, quickTags } from '../tags';
import type { ContextMenuItem } from './ContextMenu';
import { fileManagerName } from '../utils';
import { t } from '../i18n';

type Action = () => void;

/**
 * What "Reset everything" does, for its tooltip wherever it is offered. Importers
 * outside this module use it as a plain `title` string, so it stays a string in
 * shape while its text follows the current language whenever it is read.
 */
export const RESET_EVERYTHING_HINT: string = new Proxy(new String(''), {
  get(_target, prop) {
    const text = t('menu.resetEverythingHint');
    if (prop === Symbol.toPrimitive || prop === 'toString' || prop === 'valueOf') return () => text;
    if (prop === 'length') return text.length;
    const value = (text as unknown as Record<string | symbol, unknown>)[prop];
    return typeof value === 'function' ? value.bind(text) : value;
  },
}) as unknown as string;

function separator(key: string): ContextMenuItem {
  return { type: 'separator', key };
}

/** The tags with a key and the video's own, ticked when it carries them. */
export function buildTagMenu(video: Video, vocabulary: TagDefinition[], actions: {
  onToggle: (tagId: string) => void;
  onFind: Action;
  onManage: Action;
}): ContextMenuItem[] {
  const own = countTags([video]);
  return [
    ...quickTags(vocabulary, own).map((tag) => ({
      key: tag.id, label: tag.name, checked: own.has(tag.id), onSelect: () => actions.onToggle(tag.id),
    })),
    separator('sep-tag-actions'),
    { key: 'find-tag', label: t('menu.findOrCreateTag'), onSelect: actions.onFind },
    { key: 'manage-tags', label: t('menu.manageTags'), onSelect: actions.onManage },
  ];
}

export function buildLibraryGridVideoMenu(actions: {
  /** Left out when Play would open the external player, which has its own item. */
  onPlay?: Action;
  onOpenExternal: Action;
  onReveal: Action;
  onResetPending: Action;
  onResetEverything: Action;
  onRegenerateThumbnails: Action;
  onCopyPath: Action;
  /** Left out while tags are turned off. */
  tagMenu?: ContextMenuItem[];
}): ContextMenuItem[] {
  return [
    ...(actions.onPlay ? [{ key: 'play', label: t('menu.play'), onSelect: actions.onPlay }] : []),
    { key: 'external', label: t('menu.openExternalPlayer'), onSelect: actions.onOpenExternal },
    { key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), onSelect: actions.onReveal },
    separator('sep-top'),
    ...(actions.tagMenu ? [{ key: 'tags', label: t('tags.title'), submenu: actions.tagMenu }, separator('sep-tags')] : []),
    { key: 'reset', label: t('menu.resetStatus'), title: t('menu.setsStatusPending'), onSelect: actions.onResetPending, tone: 'secondary' },
    { key: 'reset-everything', label: t('menu.resetEverything'), title: RESET_EVERYTHING_HINT, onSelect: actions.onResetEverything, tone: 'danger' },
    { key: 'thumbs', label: t('menu.regenerateThumbnails'), onSelect: actions.onRegenerateThumbnails },
    separator('sep-bottom'),
    { key: 'copy', label: t('menu.copyFullPath'), onSelect: actions.onCopyPath, tone: 'secondary' },
  ];
}

export function buildDuplicateVideoMenu(actions: {
  /** Left out when Play would open the external player, which has its own item. */
  onPlay?: Action;
  onOpenInReview: Action;
  onOpenExternal: Action;
  onReveal: Action;
  onMarkDelete: Action;
  onMarkKeep: Action;
  onResetPending: Action;
  /** Group actions; a partial clip row has no group and leaves them out. */
  onExcludeFromGroup?: Action;
  onSetSelectedKeeper?: Action;
  onCopyPath: Action;
}): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    ...(actions.onPlay ? [{ key: 'play', label: t('menu.play'), onSelect: actions.onPlay }] : []),
    { key: 'review', label: t('menu.openInReview'), onSelect: actions.onOpenInReview },
    { key: 'external', label: t('menu.openExternalPlayer'), onSelect: actions.onOpenExternal },
    { key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), onSelect: actions.onReveal },
    separator('sep-top'),
    { key: 'delete', label: t('menu.markDelete'), onSelect: actions.onMarkDelete, tone: 'danger' },
    { key: 'keep', label: t('menu.markKeep'), onSelect: actions.onMarkKeep },
    { key: 'reset', label: t('menu.resetPending'), onSelect: actions.onResetPending, tone: 'secondary' },
  ];
  if (actions.onExcludeFromGroup) items.push({ key: 'exclude', label: t('menu.excludeFromGroup'), onSelect: actions.onExcludeFromGroup, tone: 'secondary' });
  if (actions.onSetSelectedKeeper) items.push({ key: 'keeper', label: t('menu.markSelectedKeeper'), onSelect: actions.onSetSelectedKeeper });
  items.push(separator('sep-bottom'), { key: 'copy', label: t('menu.copyFullPath'), onSelect: actions.onCopyPath, tone: 'secondary' });
  return items;
}

export function buildDuplicateGroupHeaderMenu(args: {
  group: DuplicateGroup;
  canPlaySelectedKeeper: boolean;
  onDismissGroup: Action;
  onSelectSuggestedDeletions: Action;
  onClearManualKeeperOverride: Action;
  onPlaySelectedKeeper: Action;
}): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { key: 'dismiss', label: t('menu.dismissGroup'), onSelect: args.onDismissGroup, tone: 'danger' },
    { key: 'select', label: t('menu.selectSuggestedDeletions'), onSelect: args.onSelectSuggestedDeletions },
    separator('sep-main'),
  ];
  if (args.group.manualSuggestedKeeperId) {
    items.push({
      key: 'clear-keeper',
      label: t('menu.clearManualKeeper'),
      onSelect: args.onClearManualKeeperOverride,
      tone: 'secondary',
    });
  }
  items.push({
    key: 'play-keeper',
    label: t('menu.playSelectedKeeper'),
    onSelect: args.onPlaySelectedKeeper,
    disabled: !args.canPlaySelectedKeeper,
  });
  return items;
}

export function buildReviewVideoMenu(actions: {
  onOpenExternal: Action;
  onReveal: Action;
  onCopyPath: Action;
  onResetEverything: Action;
}): ContextMenuItem[] {
  return [
    { key: 'external', label: t('menu.openExternalPlayer'), onSelect: actions.onOpenExternal },
    { key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), onSelect: actions.onReveal },
    separator('sep-main'),
    { key: 'reset-everything', label: t('menu.resetEverything'), title: RESET_EVERYTHING_HINT, onSelect: actions.onResetEverything, tone: 'danger' },
    { key: 'copy', label: t('menu.copyFullPath'), onSelect: actions.onCopyPath, tone: 'secondary' },
  ];
}

export function buildFolderHeaderMenu(actions: {
  onReviewFolder: Action;
  onFilterToFolder: Action;
  onRevealFolder: Action;
  onCopyFolderPath: Action;
  onMarkKeep: Action;
  onMarkDelete: Action;
  onResetPending: Action;
  onResetEverything: Action;
  onRegenerateThumbnails: Action;
}): ContextMenuItem[] {
  return [
    { key: 'review', label: t('menu.reviewThisFolder'), onSelect: actions.onReviewFolder },
    { key: 'filter', label: t('menu.filterToThisFolder'), onSelect: actions.onFilterToFolder },
    { key: 'reveal', label: t('menu.revealFolderIn', { fileManager: fileManagerName() }), onSelect: actions.onRevealFolder },
    { key: 'copy', label: t('menu.copyFolderPath'), onSelect: actions.onCopyFolderPath, tone: 'secondary' },
    separator('sep-main'),
    { key: 'keep', label: t('menu.markAllKeep'), onSelect: actions.onMarkKeep },
    { key: 'delete', label: t('menu.markAllDelete'), onSelect: actions.onMarkDelete, tone: 'danger' },
    { key: 'reset', label: t('menu.resetStatusAllInFolder'), title: t('menu.setsStatusPending'), onSelect: actions.onResetPending, tone: 'secondary' },
    { key: 'reset-everything', label: t('menu.resetEverythingAllInFolder'), title: RESET_EVERYTHING_HINT, onSelect: actions.onResetEverything, tone: 'danger' },
    { key: 'thumbs', label: t('menu.regenerateThumbnailsFolder'), onSelect: actions.onRegenerateThumbnails },
  ];
}

export function buildRecentFolderMenu(args: {
  /** The recent session's folders. */
  folders: string[];
  loadedDirectories: string[];
  onOpen: Action;
  onAddToSession: Action;
  onReveal: Action;
  onCopyPath: Action;
  onRemove?: Action;
}): ContextMenuItem[] {
  const loaded = new Set(args.loadedDirectories.map(normalizePath));
  const alreadyLoaded = args.folders.every((folder) => loaded.has(normalizePath(folder)));
  return [
    { key: 'open', label: t('menu.open'), onSelect: args.onOpen },
    { key: 'add', label: t('menu.addToSession'), onSelect: args.onAddToSession, disabled: alreadyLoaded },
    separator('sep-main'),
    { key: 'reveal', label: t('location.revealIn', { fileManager: fileManagerName() }), onSelect: args.onReveal },
    { key: 'copy', label: t('menu.copyPath'), onSelect: args.onCopyPath, tone: 'secondary' },
    ...(args.onRemove ? [
      separator('sep-remove'),
      { key: 'remove', label: t('menu.removeFromRecent'), onSelect: args.onRemove, tone: 'secondary' as const },
    ] : []),
  ];
}

export function normalizePath(value: string): string {
  return value.replace(/[\\/]+/g, '\\').toLowerCase();
}

export function buildCopyPathSuccessDetail(pathValue: string): string {
  const trimmed = pathValue.trim();
  return trimmed.length > 80
    ? t('menu.copiedPathTruncated', { path: trimmed.slice(0, 77) })
    : t('menu.copiedPath', { path: trimmed });
}

export function canPlayDuplicateGroupKeeper(group: DuplicateGroup, videosById: Map<string, Video>): boolean {
  return Boolean(group.suggestedKeeperId && videosById.get(group.suggestedKeeperId));
}
