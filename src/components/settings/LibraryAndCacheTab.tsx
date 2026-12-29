import { Copy, Database, FolderOpen, RotateCcw } from 'lucide-react';
import type { AppSettings, CacheLocationInfo } from '../../types';
import { SettingRow, SwitchRow } from '../SettingRow';

interface LibraryAndCacheTabProps {
  localSettings: AppSettings;
  globalSettings: AppSettings;
  isWindows: boolean;
  currentDriveKey: string | null | undefined;
  activeCacheLocations: CacheLocationInfo['locations'];
  cacheMessage: string;
  onChange: (key: keyof AppSettings, value: unknown) => void;
  onCacheLocationChange: (value: string) => void;
  onChooseCacheFolder: (setting: 'centralCachePath' | 'perDriveCachePaths') => void;
  onUseDefaultCentralCache: () => void;
  onOpenCache: (path: string) => void;
  onCopyCachePath: (path: string) => void;
}

function cacheLocationDescription(item: CacheLocationInfo['locations'][number]): string {
  const description = item.ownership === 'package'
    ? 'Managed by Microsoft Store and removed when the app is reset or uninstalled'
    : item.ownership === 'external'
      ? 'User-selected folder; kept when VideoCull is uninstalled'
      : 'Managed in the VideoCull application profile';
  return item.available ? description : `${description} · Currently unavailable`;
}

export default function LibraryAndCacheTab({
  localSettings,
  globalSettings,
  isWindows,
  currentDriveKey,
  activeCacheLocations,
  cacheMessage,
  onChange,
  onCacheLocationChange,
  onChooseCacheFolder,
  onUseDefaultCentralCache,
  onOpenCache,
  onCopyCachePath,
}: LibraryAndCacheTabProps) {
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">Scanning</h3>
        <div className="settings-card">
          <SwitchRow
            label={`Follow symbolic links${isWindows ? ' and junctions' : ''} (Experimental)`}
            help={`Also scans folders and videos that ${isWindows ? 'links and junctions' : 'symbolic links'} point to, even outside the opened folder. Each video is listed once. Applies from the next scan.`}
            checked={localSettings.followLinks}
            onChange={(checked) => onChange('followLinks', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Cache</h3>
        <div className="settings-card">
          <SettingRow
            label="Cache storage"
            help="Centralised keeps it in the app's data folder, Per-drive on the same drive as the videos, and Distributed in a hidden .videocull folder inside each loaded folder."
          >
            {(id) => (
              <select id={id} value={localSettings.cacheLocation} onChange={(e) => void onCacheLocationChange(e.target.value)}>
                <option value="centralised">Centralised</option>
                <option value="per-drive">Per-drive</option>
                <option value="distributed">Distributed</option>
              </select>
            )}
          </SettingRow>

          {localSettings.cacheLocation === 'centralised' && (
            <div className="form-group">
              <label>Central Cache Location</label>
              <div className="cache-location-panel">
                {activeCacheLocations[0] ? (
                  <>
                    <div className="cache-location-details">
                      <span className="cache-location-label">
                        {globalSettings.centralCachePath ? 'Active custom folder' : 'Active default folder'}
                      </span>
                      <span className="cache-location-path" title={activeCacheLocations[0].path}>{activeCacheLocations[0].path}</span>
                    </div>
                    <div className="cache-location-actions">
                      <button type="button" onClick={() => void onOpenCache(activeCacheLocations[0].path)} disabled={!activeCacheLocations[0].available} title="Open cache folder"><FolderOpen size={14} /> Open</button>
                      <button type="button" onClick={() => void onCopyCachePath(activeCacheLocations[0].path)} title="Copy cache path"><Copy size={14} /> Copy path</button>
                    </div>
                  </>
                ) : (
                  <span className="help-text">Save this cache mode to resolve its active folder.</span>
                )}
              </div>
              {activeCacheLocations[0] && (
                <span className="help-text">{cacheLocationDescription(activeCacheLocations[0])}</span>
              )}
              <div className="cache-location-controls">
                <button className="btn-check-updates" type="button" onClick={() => void onChooseCacheFolder('centralCachePath')}>
                  <Database size={14} />
                  Choose Folder
                </button>
                {localSettings.centralCachePath && (
                  <button className="btn-check-updates" type="button" onClick={onUseDefaultCentralCache}>
                    <RotateCcw size={14} />
                    Use Default
                  </button>
                )}
              </div>
            </div>
          )}

          {localSettings.cacheLocation === 'per-drive' && (
            <div className="form-group">
              <label>Per-drive Cache Locations</label>
              {activeCacheLocations.length ? activeCacheLocations.map((item) => (
                <div className="cache-location-panel" key={item.path}>
                  <div className="cache-location-details">
                    <span className="cache-location-label">{item.label}</span>
                    <span className="cache-location-path" title={item.path}>{item.path}</span>
                    <span className="help-text">{cacheLocationDescription(item)}</span>
                  </div>
                  <div className="cache-location-actions">
                    <button type="button" onClick={() => void onOpenCache(item.path)} disabled={!item.available} title="Open cache folder"><FolderOpen size={14} /> Open</button>
                    <button type="button" onClick={() => void onCopyCachePath(item.path)} title="Copy cache path"><Copy size={14} /> Copy path</button>
                  </div>
                </div>
              )) : (
                <span className="help-text">Open a folder to resolve its drive cache.</span>
              )}
              <div className="cache-location-controls">
                <button
                  className="btn-check-updates"
                  type="button"
                  onClick={() => void onChooseCacheFolder('perDriveCachePaths')}
                  disabled={!currentDriveKey}
                >
                  <Database size={14} />
                  Choose Folder
                </button>
              </div>
              <span className="help-text">
                {currentDriveKey
                  ? (localSettings.perDriveCachePaths[currentDriveKey] || `Using the default location for ${currentDriveKey}`)
                  : 'Open a folder to configure its drive.'}
              </span>
            </div>
          )}

          {localSettings.cacheLocation === 'distributed' && (
            <div className="form-group">
              <label>Distributed Cache Locations</label>
              {activeCacheLocations.length ? activeCacheLocations.map((item) => (
                <div className="cache-location-panel" key={item.path}>
                  <div className="cache-location-details">
                    <span className="cache-location-label">{item.label}</span>
                    <span className="cache-location-path" title={item.path}>{item.path}</span>
                    <span className="help-text">{cacheLocationDescription(item)}</span>
                  </div>
                  <div className="cache-location-actions">
                    <button type="button" onClick={() => void onOpenCache(item.path)} disabled={!item.available} title="Open cache folder"><FolderOpen size={14} /> Open</button>
                    <button type="button" onClick={() => void onCopyCachePath(item.path)} title="Copy cache path"><Copy size={14} /> Copy path</button>
                  </div>
                </div>
              )) : (
                <span className="help-text">Open a folder to resolve its distributed cache.</span>
              )}
            </div>
          )}

          {cacheMessage && <span className="help-text cache-location-message">{cacheMessage}</span>}
          <SwitchRow
            label="Auto-clean stale cache after scans"
            help="After each scan, removes cached data and thumbnails for files and folders that no longer exist."
            checked={localSettings.autoPruneMissingSubfolderCache}
            onChange={(checked) => onChange('autoPruneMissingSubfolderCache', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">After deleting</h3>
        <div className="settings-card">
          <SwitchRow
            label="Remove empty source folders after delete"
            help={`Removes folders a delete leaves empty. Folders outside the loaded folders, unavailable ones and ${isWindows ? 'links and junctions' : 'symbolic links'} are never removed.`}
            checked={localSettings.removeEmptyFoldersAfterDelete}
            onChange={(checked) => onChange('removeEmptyFoldersAfterDelete', checked)}
          />
          <SwitchRow
            label="Rescan in the background after delete"
            help="Checks all loaded folders for videos that were added, moved or removed outside VideoCull. You can keep working meanwhile. This can take long on cloud drives and hard disks."
            checked={localSettings.rescanAfterDelete}
            onChange={(checked) => onChange('rescanAfterDelete', checked)}
          />
        </div>
      </section>
    </div>
  );
}
