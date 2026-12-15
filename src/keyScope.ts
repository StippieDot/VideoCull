import { useEffect, useSyncExternalStore } from 'react';

// Ordered stack with duplicate entries so multiple modals sharing a logical scopeId ref-count safely
// and only the topmost open layer intercepts Escape.
const activeScopeStack: string[] = [];
const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) listener();
}

export function pushKeyScope(id: string): void {
  activeScopeStack.push(id);
  emitChange();
}

export function popKeyScope(id: string): void {
  const index = activeScopeStack.lastIndexOf(id);
  if (index === -1) return;
  activeScopeStack.splice(index, 1);
  emitChange();
}

export function isTopKeyScope(id: string): boolean {
  return activeScopeStack.length > 0 && activeScopeStack[activeScopeStack.length - 1] === id;
}

export function hasBlockingKeyScope(): boolean {
  return activeScopeStack.length > 0;
}

export function resetKeyScopes(): void {
  if (activeScopeStack.length === 0) return;
  activeScopeStack.length = 0;
  emitChange();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return activeScopeStack.length > 0;
}

export function useHasBlockingKeyScope(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useKeyScope(id: string, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    pushKeyScope(id);
    return () => {
      popKeyScope(id);
    };
  }, [id, active]);
}
