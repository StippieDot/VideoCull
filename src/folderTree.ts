import type { Video } from './types';
import { getFolderPath, isFolderInside, normalizeFolder } from './utils';

export interface FolderTreeNode {
  path: string;
  key: string;
  name: string;
  depth: number;
  directCount: number;
  directPendingCount: number;
  totalCount: number;
  pendingCount: number;
  deleteCount: number;
  totalBytes: number;
  deleteBytes: number;
  children: FolderTreeNode[];
}

export type VisibleFolderRow =
  | { kind: 'all'; key: '__all__' }
  | { kind: 'root-files'; key: '__root_files__'; node: FolderTreeNode }
  | {
      kind: 'folder';
      key: string;
      node: FolderTreeNode;
      visualDepth: number;
      hasChildren: boolean;
      isExpanded: boolean;
    };

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function stripTrailingSlashes(value: string): string {
  if (/^[A-Za-z]:[\\/]?$/.test(value)) return value.slice(0, 2) + '\\';
  if (value === '/' || value === '\\') return value;
  return value.replace(/[\\/]+$/, '');
}

function splitPathParts(value: string): { prefix: string; parts: string[]; sep: string } {
  const sep = value.includes('\\') ? '\\' : '/';
  const cleaned = stripTrailingSlashes(value);
  const driveMatch = /^([A-Za-z]:)(?:[\\/](.*))?$/.exec(cleaned);
  if (driveMatch) {
    const rest = driveMatch[2] ? driveMatch[2].split(/[\\/]+/).filter(Boolean) : [];
    return { prefix: `${driveMatch[1]}${sep}`, parts: rest, sep };
  }
  if (cleaned.startsWith('\\\\') || cleaned.startsWith('//')) {
    const parts = cleaned.slice(2).split(/[\\/]+/).filter(Boolean);
    return { prefix: `${sep}${sep}`, parts, sep };
  }
  if (cleaned.startsWith('/')) {
    return { prefix: '/', parts: cleaned.slice(1).split(/[\\/]+/).filter(Boolean), sep: '/' };
  }
  return { prefix: '', parts: cleaned.split(/[\\/]+/).filter(Boolean), sep };
}

function folderBaseName(folderPath: string): string {
  const cleaned = stripTrailingSlashes(folderPath);
  if (/^[A-Za-z]:[\\/]?$/.test(cleaned)) return cleaned.slice(0, 2);
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}

function relativeSubpathParts(rootPath: string, folderPath: string): string[] | null {
  if (!isFolderInside(folderPath, rootPath)) return null;
  const rootParts = splitPathParts(rootPath).parts;
  const folderInfo = splitPathParts(folderPath);
  return folderInfo.parts.slice(rootParts.length);
}

export function buildFolderTree(videos: Video[], directories: string[]): FolderTreeNode[] {
  if (directories.length === 0) return [];

  const nodesByKey = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  const ensureNode = (folderPath: string, depth: number, parent: FolderTreeNode | null): FolderTreeNode => {
    const cleanPath = stripTrailingSlashes(folderPath);
    const key = normalizeFolder(cleanPath);
    let node = nodesByKey.get(key);
    if (!node) {
      node = {
        path: cleanPath,
        key,
        name: folderBaseName(cleanPath),
        depth,
        directCount: 0,
        directPendingCount: 0,
        totalCount: 0,
        pendingCount: 0,
        deleteCount: 0,
        totalBytes: 0,
        deleteBytes: 0,
        children: [],
      };
      nodesByKey.set(key, node);
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return node;
  };

  const topDirectories = resolveTopDirectories(directories);

  const rootNodes = topDirectories.map((dir) => ensureNode(dir, 0, null));
  const chainByFolder = new Map<string, FolderTreeNode[] | null>();

  for (const video of videos) {
    const videoFolder = getFolderPath(video);
    let chain = chainByFolder.get(videoFolder);
    if (chain === undefined) {
      const rootIndex = topDirectories.findIndex((dir) => isFolderInside(videoFolder, dir));
      if (rootIndex < 0) {
        chain = null;
      } else {
        const rootPath = topDirectories[rootIndex]!;
        const rootNode = rootNodes[rootIndex]!;
        const relParts = relativeSubpathParts(rootPath, videoFolder) ?? [];
        const sep = rootPath.includes('\\') ? '\\' : '/';

        let current = rootNode;
        let runningPath = stripTrailingSlashes(rootPath);
        const built: FolderTreeNode[] = [rootNode];

        for (let i = 0; i < relParts.length; i += 1) {
          const part = relParts[i]!;
          runningPath = runningPath.endsWith(sep) ? `${runningPath}${part}` : `${runningPath}${sep}${part}`;
          current = ensureNode(runningPath, i + 1, current);
          built.push(current);
        }
        chain = built;
      }
      chainByFolder.set(videoFolder, chain);
    }
    if (!chain) continue;

    const current = chain[chain.length - 1]!;
    current.directCount += 1;
    if (video.status === 'pending') current.directPendingCount += 1;
    const size = Number.isFinite(video.sizeBytes) ? video.sizeBytes : 0;
    for (const ancestor of chain) {
      ancestor.totalCount += 1;
      ancestor.totalBytes += size;
      if (video.status === 'pending') ancestor.pendingCount += 1;
      if (video.status === 'delete') {
        ancestor.deleteCount += 1;
        ancestor.deleteBytes += size;
      }
    }
  }

  const sortTree = (nodes: FolderTreeNode[]) => {
    nodes.sort((a, b) => NAME_COLLATOR.compare(a.name, b.name));
    for (const node of nodes) sortTree(node.children);
  };
  sortTree(roots);
  return roots;
}

export function hasFolderHierarchy(tree: FolderTreeNode[]): boolean {
  return tree.length > 1 || tree.some((root) => root.children.length > 0);
}

function resolveTopDirectories(directories: string[]): string[] {
  const uniqueDirs: string[] = [];
  const seenKeys = new Set<string>();
  for (const dir of directories) {
    const key = normalizeFolder(stripTrailingSlashes(dir));
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueDirs.push(dir);
  }
  return uniqueDirs.filter((dir, index) => (
    !uniqueDirs.some((other, otherIndex) => otherIndex !== index && isFolderInside(dir, other))
  ));
}

const folderHierarchyCache = new WeakMap<Video[], Map<string, boolean>>();

/** Fast check used while the explorer is closed so unrelated store updates avoid full tree construction. */
export function hasSubfoldersOrMultipleRoots(videos: Video[], directories: string[]): boolean {
  if (directories.length === 0) return false;
  const dirKey = directories.join('\0');
  let byDirs = folderHierarchyCache.get(videos);
  const cached = byDirs?.get(dirKey);
  if (cached !== undefined) return cached;

  const topDirectories = resolveTopDirectories(directories);
  let result = false;
  if (topDirectories.length > 1) {
    result = true;
  } else if (topDirectories.length === 1) {
    const rootPath = topDirectories[0]!;
    const rootKey = normalizeFolder(stripTrailingSlashes(rootPath));
    result = videos.some((video) => {
      const folder = stripTrailingSlashes(getFolderPath(video));
      return normalizeFolder(folder) !== rootKey && isFolderInside(folder, rootPath);
    });
  }

  if (!byDirs) {
    byDirs = new Map<string, boolean>();
    folderHierarchyCache.set(videos, byDirs);
  }
  byDirs.set(dirKey, result);
  return result;
}

function countSubtreeNodes(nodes: FolderTreeNode[]): number {
  let count = 0;
  for (const node of nodes) {
    count += 1 + countSubtreeNodes(node.children);
  }
  return count;
}

export function countTreeFolders(tree: FolderTreeNode[]): number {
  if (tree.length === 0) return 0;
  if (tree.length === 1) return countSubtreeNodes(tree[0].children);
  return countSubtreeNodes(tree);
}

export function findAncestorKeys(tree: FolderTreeNode[], folderPath: string): string[] {
  const targetKey = normalizeFolder(stripTrailingSlashes(folderPath));
  const keys: string[] = [];
  const visit = (nodes: FolderTreeNode[]) => {
    for (const node of nodes) {
      if (node.key !== targetKey && isFolderInside(folderPath, node.path)) {
        keys.push(node.key);
        visit(node.children);
      }
    }
  };
  visit(tree);
  return keys;
}

function relativeSearchPath(nodePath: string, rootPrefix?: string): string {
  const normPath = stripTrailingSlashes(nodePath).replace(/\\/g, '/').toLowerCase();
  if (!rootPrefix) return normPath;
  const normPrefix = stripTrailingSlashes(rootPrefix).replace(/\\/g, '/').toLowerCase();
  if (normPrefix.endsWith('/')) {
    return normPath.startsWith(normPrefix) ? normPath.slice(normPrefix.length) : normPath;
  }
  if (normPath === normPrefix) return '';
  return normPath.startsWith(`${normPrefix}/`) ? normPath.slice(normPrefix.length + 1) : normPath;
}

export function filterFolderTree(
  nodes: FolderTreeNode[],
  query: string,
  pendingOnly: boolean,
  rootPrefix?: string,
): FolderTreeNode[] {
  const trimmedQuery = query.trim().toLowerCase();
  if (!trimmedQuery && !pendingOnly) return nodes;

  const isPathQuery = trimmedQuery.includes('/') || trimmedQuery.includes('\\');
  const normalizedQuery = isPathQuery ? trimmedQuery.replace(/\\/g, '/') : trimmedQuery;
  const filtered: FolderTreeNode[] = [];

  for (const node of nodes) {
    const childPrefix = rootPrefix ?? node.path;
    const filteredChildren = filterFolderTree(node.children, query, pendingOnly, childPrefix);
    const passesPending = !pendingOnly || node.pendingCount > 0;
    const matchesQuery = !normalizedQuery || (
      isPathQuery
        ? relativeSearchPath(node.path, rootPrefix).includes(normalizedQuery)
        : node.name.toLowerCase().includes(normalizedQuery)
    );

    if ((passesPending && matchesQuery) || filteredChildren.length > 0) {
      filtered.push(
        filteredChildren === node.children
          ? node
          : { ...node, children: filteredChildren },
      );
    }
  }

  return filtered;
}

export function flattenVisibleFolderRows(
  tree: FolderTreeNode[],
  expandedKeys: ReadonlySet<string>,
  options?: { query?: string; pendingOnly?: boolean },
): { rows: VisibleFolderRow[]; matchingFolderCount: number; totalFolderCount: number } {
  const singleRoot = tree.length === 1 ? tree[0] : null;
  const baseNodes = singleRoot ? singleRoot.children : tree;
  const totalFolderCount = countTreeFolders(tree);
  const trimmedQuery = (options?.query ?? '').trim();
  const pendingOnly = Boolean(options?.pendingOnly);
  const filteredNodes = filterFolderTree(
    baseNodes,
    trimmedQuery,
    pendingOnly,
    singleRoot ? singleRoot.path : undefined,
  );
  const matchingFolderCount = countSubtreeNodes(filteredNodes);
  const expandAll = trimmedQuery.length > 0;
  const rows: VisibleFolderRow[] = [];

  if (!trimmedQuery) {
    const hasRootPending = Boolean(singleRoot && singleRoot.directPendingCount > 0);
    if (!pendingOnly || filteredNodes.length > 0 || hasRootPending) {
      rows.push({ kind: 'all', key: '__all__' });
    }
    if (singleRoot && singleRoot.directCount > 0 && (!pendingOnly || hasRootPending)) {
      rows.push({ kind: 'root-files', key: '__root_files__', node: singleRoot });
    }
  }

  const walk = (nodes: FolderTreeNode[], visualDepth: number) => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && (expandAll || expandedKeys.has(node.key));
      rows.push({ kind: 'folder', key: node.key, node, visualDepth, hasChildren, isExpanded });
      if (isExpanded) walk(node.children, visualDepth + 1);
    }
  };
  walk(filteredNodes, 0);

  return { rows, matchingFolderCount, totalFolderCount };
}
