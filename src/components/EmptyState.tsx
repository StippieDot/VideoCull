import { useState } from 'react';
import useStore from '../store';
import { CircleHelp, FolderOpen, Moon, Settings, Sun, X } from 'lucide-react';
import type { RecentSession, ToastInput, ToastKind } from '../types';
import { formatKeybind } from '../keybinds';
import { modKeyName } from '../utils';
import { DEFAULT_KEYBINDS } from '../keybind-defaults';
import ContextMenu from './ContextMenu';
import { PRODUCT } from '../product';
import videoCullIcon from '../assets/videocull-icon.png';
import './EmptyState.css';
import useRecentSessions from '../hooks/useRecentSessions';
import { sessionKey } from '../sessions';
import { useT } from '../i18n';

interface EmptyStateProps {
  onNotify: (toast: ToastInput | string, kind?: ToastKind) => void;
  onOpenDocumentation: () => void;
  onToggleTheme: () => void;
}

export default function EmptyState({ onNotify, onOpenDocumentation, onToggleTheme }: EmptyStateProps) {
  const t = useT();
  const setDirectory = useStore((s) => s.setDirectory);
  const includeSubfolders = useStore((s) => s.includeSubfolders);
  const setIncludeSubfolders = useStore((s) => s.setIncludeSubfolders);
  const settings = useStore((s) => s.settings);
  const recents = useRecentSessions(onNotify);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; recent: RecentSession } | null>(null);

  const handleSelect = async () => {
    if (!window.electronAPI) return;
    const dir = await window.electronAPI.selectDirectory();
    if (dir) setDirectory(dir);
  };

  return (
    <div className="empty-state">
      <div className="empty-state-actions">
        <button
          className="settings-icon-btn empty-state-settings-btn"
          onClick={onToggleTheme}
          title={settings.theme === 'dark'
            ? t('empty.switchToLightTitle', { key: formatKeybind(settings.keyToggleTheme ?? DEFAULT_KEYBINDS.keyToggleTheme) })
            : t('empty.switchToDarkTitle', { key: formatKeybind(settings.keyToggleTheme ?? DEFAULT_KEYBINDS.keyToggleTheme) })}
          aria-label={settings.theme === 'dark' ? t('empty.switchToLight') : t('empty.switchToDark')}
        >
          {settings.theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
        </button>
        <button className="settings-icon-btn empty-state-settings-btn" onClick={onOpenDocumentation} title={t('empty.openDocumentation')} aria-label={t('empty.openDocumentation')}>
          <CircleHelp size={20} />
        </button>
        <button className="settings-icon-btn empty-state-settings-btn" onClick={() => useStore.getState().setIsSettingsModalOpen(true)} title={t('empty.preferencesTitle', { mod: modKeyName() })} aria-label={t('empty.openPreferences')}>
          <Settings size={20} />
        </button>
      </div>
      <div className="empty-icon">
        <img src={videoCullIcon} alt="" aria-hidden="true" />
      </div>
      <h2 className="empty-title">{PRODUCT.displayName}</h2>
      <p className="empty-desc">
        {t('empty.descriptionLine1')}<br />
        {t('empty.descriptionLine2')}
      </p>
      <button className="empty-btn" onClick={handleSelect}>
        <FolderOpen size={20} strokeWidth={2.5} />
        {t('empty.openDirectory')}
      </button>

      <label className="empty-subfolders">
        <input 
          type="checkbox" 
          checked={includeSubfolders}
          onChange={(e) => setIncludeSubfolders(e.target.checked)}
        />
        {t('empty.includeSubfolders')}
      </label>

      {recents.recentSessions.length > 0 && (
        <div className="empty-recents">
          <div className="empty-recents-header">
            <p className="empty-recents-title">{t('empty.recentFolders')}</p>
            <button className="empty-recents-clear" onClick={recents.clearAll}>
              {t('empty.clearAll')}
            </button>
          </div>
          <ul className="empty-recents-list">
            {recents.recentSessions.slice(0, 5).map((recent) => (
              <li key={sessionKey(recent.folders)} className="empty-recent-row">
                <button
                  className="empty-recent-item"
                  title={recents.tooltip(recent)}
                  onClick={() => void recents.open(recent)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({ x: event.clientX, y: event.clientY, recent });
                  }}
                >
                  <span className="empty-recent-main">{recents.name(recent)}</span>
                  <span className="empty-recent-meta">{recents.meta(recent)}</span>
                </button>
                <button
                  className="empty-recent-remove"
                  title={t('empty.removeFromRecents', { name: recents.name(recent) })}
                  aria-label={t('empty.removeFromRecents', { name: recents.name(recent) })}
                  onClick={() => recents.remove(recent)}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="empty-shortcuts">
        <span><kbd>{formatKeybind(settings.keyKeep)}</kbd> {t('empty.keep')}</span>
        <span><kbd>{formatKeybind(settings.keyDelete)}</kbd> {t('empty.delete')}</span>
        <span><kbd>{formatKeybind(settings.keySkip)}</kbd> {t('empty.skip')}</span>
        <span><kbd>{formatKeybind(settings.keyUndo)}</kbd> {t('empty.undo')}</span>
      </div>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={recents.menuItems(contextMenu.recent, false)}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
