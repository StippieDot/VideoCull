import type { FeatureSettings, SortField, SortOrder } from './types';
import { t, type MessageKey } from './i18n';

export type ListColumnId =
  | 'name'
  | 'folder'
  | 'status'
  | 'date'
  | 'duration'
  | 'size'
  | 'resolution'
  | 'codec'
  | 'fps'
  | 'bitrate'
  | 'type'
  | 'favorite'
  | 'rating'
  | 'actions';

export interface ListColumnDef {
  id: ListColumnId;
  labelKey: MessageKey;
  defaultVisible: boolean;
  locked?: boolean;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  align?: 'left' | 'center' | 'right';
  sortField?: SortField;
  defaultSortOrder?: SortOrder;
  requires?: 'ratings' | 'favorites' | 'codecBadges';
}

export interface ListColumnState {
  visible: Record<ListColumnId, boolean>;
  widths: Record<ListColumnId, number>;
}

export interface RenderedListColumn extends ListColumnDef {
  width: number;
}

export const LIST_COLUMNS: readonly ListColumnDef[] = [
  { id: 'name', labelKey: 'list.columnName', defaultVisible: true, locked: true, defaultWidth: 260, minWidth: 150, maxWidth: 2400, sortField: 'name', defaultSortOrder: 'asc' },
  { id: 'folder', labelKey: 'list.columnFolder', defaultVisible: false, defaultWidth: 160, minWidth: 90, maxWidth: 420, sortField: 'folder', defaultSortOrder: 'asc' },
  { id: 'status', labelKey: 'list.columnStatus', defaultVisible: true, defaultWidth: 86, minWidth: 68, maxWidth: 140, sortField: 'status', defaultSortOrder: 'asc' },
  { id: 'date', labelKey: 'list.columnDate', defaultVisible: false, defaultWidth: 102, minWidth: 84, maxWidth: 180, sortField: 'date', defaultSortOrder: 'desc' },
  { id: 'duration', labelKey: 'list.columnDuration', defaultVisible: true, defaultWidth: 92, minWidth: 74, maxWidth: 130, align: 'right', sortField: 'duration', defaultSortOrder: 'desc' },
  { id: 'size', labelKey: 'list.columnSize', defaultVisible: true, defaultWidth: 86, minWidth: 66, maxWidth: 140, align: 'right', sortField: 'size', defaultSortOrder: 'desc' },
  { id: 'resolution', labelKey: 'list.columnResolution', defaultVisible: true, defaultWidth: 106, minWidth: 86, maxWidth: 150, align: 'right', sortField: 'resolution', defaultSortOrder: 'desc', requires: 'codecBadges' },
  { id: 'codec', labelKey: 'list.columnCodec', defaultVisible: true, defaultWidth: 76, minWidth: 60, maxWidth: 140, sortField: 'codec', defaultSortOrder: 'asc', requires: 'codecBadges' },
  { id: 'fps', labelKey: 'list.columnFps', defaultVisible: true, defaultWidth: 62, minWidth: 50, maxWidth: 110, align: 'right', sortField: 'fps', defaultSortOrder: 'desc', requires: 'codecBadges' },
  { id: 'bitrate', labelKey: 'list.columnBitrate', defaultVisible: false, defaultWidth: 90, minWidth: 70, maxWidth: 150, align: 'right', sortField: 'bitrate', defaultSortOrder: 'desc', requires: 'codecBadges' },
  { id: 'type', labelKey: 'list.columnType', defaultVisible: false, defaultWidth: 66, minWidth: 54, maxWidth: 120, sortField: 'type', defaultSortOrder: 'asc' },
  { id: 'favorite', labelKey: 'list.columnFavorite', defaultVisible: true, defaultWidth: 52, minWidth: 44, maxWidth: 80, align: 'center', requires: 'favorites' },
  { id: 'rating', labelKey: 'list.columnRating', defaultVisible: true, defaultWidth: 78, minWidth: 64, maxWidth: 130, align: 'right', sortField: 'rating', defaultSortOrder: 'desc', requires: 'ratings' },
  { id: 'actions', labelKey: 'list.columnActions', defaultVisible: true, defaultWidth: 96, minWidth: 86, maxWidth: 130, align: 'right' },
];

const COLUMNS_BY_ID = new Map<ListColumnId, ListColumnDef>(LIST_COLUMNS.map((col) => [col.id, col]));

export const LIST_COLUMNS_STORAGE_KEY = 'videocull:list.columns.v3';

export function clampColumnWidth(id: ListColumnId, width: number): number {
  const def = COLUMNS_BY_ID.get(id);
  if (!def) return Math.round(width);
  if (!Number.isFinite(width)) return def.defaultWidth;
  return Math.max(def.minWidth, Math.min(def.maxWidth, Math.round(width)));
}

export function getDefaultListColumnState(): ListColumnState {
  const visible = {} as Record<ListColumnId, boolean>;
  const widths = {} as Record<ListColumnId, number>;
  for (const col of LIST_COLUMNS) {
    visible[col.id] = col.defaultVisible;
    widths[col.id] = col.defaultWidth;
  }
  return { visible, widths };
}

export function loadListColumnState(): ListColumnState {
  const defaults = getDefaultListColumnState();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(LIST_COLUMNS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as { visible?: Record<string, unknown>; widths?: Record<string, unknown> };
    const visible = { ...defaults.visible };
    const widths = { ...defaults.widths };
    for (const col of LIST_COLUMNS) {
      if (!col.locked && typeof parsed?.visible?.[col.id] === 'boolean') {
        visible[col.id] = parsed.visible[col.id] as boolean;
      }
      const rawWidth = parsed?.widths?.[col.id];
      if (typeof rawWidth === 'number' && Number.isFinite(rawWidth)) {
        widths[col.id] = clampColumnWidth(col.id, rawWidth);
      }
    }
    return { visible, widths };
  } catch {
    return defaults;
  }
}

export function saveListColumnState(state: ListColumnState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIST_COLUMNS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable; in-memory column choices stay for the active session.
  }
}

export function isColumnAvailableForFeatures(col: ListColumnDef, features: Pick<FeatureSettings, 'ratings' | 'favorites' | 'codecBadges'>): boolean {
  if (col.requires === 'codecBadges') return features.codecBadges;
  if (col.requires === 'ratings') return features.ratings;
  if (col.requires === 'favorites') return features.favorites;
  return true;
}

export const LIST_SCROLLBAR_GUTTER = 8;

export function resolveRenderedColumns(
  state: ListColumnState,
  features: Pick<FeatureSettings, 'ratings' | 'favorites' | 'codecBadges'>,
  containerWidth: number,
  scrollbarWidth = LIST_SCROLLBAR_GUTTER,
): { columns: RenderedListColumn[]; totalWidth: number } {
  const columns: RenderedListColumn[] = [];
  let baseWidth = 0;

  for (const col of LIST_COLUMNS) {
    if (!isColumnAvailableForFeatures(col, features)) continue;
    if (!col.locked && !state.visible[col.id]) continue;
    const width = clampColumnWidth(col.id, state.widths[col.id] ?? col.defaultWidth);
    columns.push({ ...col, width });
    baseWidth += width;
  }

  const availableWidth = Math.max(0, Math.floor(containerWidth - scrollbarWidth));
  if (availableWidth > baseWidth) {
    // Expand Name to soak up spare viewport width so right-aligned columns stay flush at the edge.
    const nameIndex = columns.findIndex((col) => col.id === 'name');
    if (nameIndex >= 0) {
      const nameCol = columns[nameIndex]!;
      columns[nameIndex] = { ...nameCol, width: nameCol.width + (availableWidth - baseWidth) };
    }
  }
  return { columns, totalWidth: Math.max(baseWidth, availableWidth) };
}

const SORT_FIELD_COLUMN_MAP = new Map<SortField, ListColumnDef>(
  LIST_COLUMNS.filter((col): col is ListColumnDef & { sortField: SortField } => Boolean(col.sortField))
    .map((col) => [col.sortField, col]),
);

export function getDefaultSortOrder(field: SortField): SortOrder {
  return SORT_FIELD_COLUMN_MAP.get(field)?.defaultSortOrder ?? 'asc';
}

export function getSortFieldLabel(field: SortField): string {
  const col = SORT_FIELD_COLUMN_MAP.get(field);
  return col ? t(col.labelKey) : field;
}

export function getAvailableSortOptions(
  features: Pick<FeatureSettings, 'ratings' | 'codecBadges'>,
  groupByFolder: boolean,
): SortField[] {
  return [
    'name',
    ...(!groupByFolder ? ['folder' as const] : []),
    'status',
    'size',
    'duration',
    'date',
    'type',
    ...(features.ratings ? ['rating' as const] : []),
    ...(features.codecBadges ? ['resolution' as const, 'codec' as const, 'fps' as const, 'bitrate' as const] : []),
  ];
}
