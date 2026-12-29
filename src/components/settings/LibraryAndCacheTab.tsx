import { Copy, Database, FolderOpen, RotateCcw } from 'lucide-react';
import type { AppSettings, CacheLocationInfo } from '../../types';
import { t, useT } from '../../i18n';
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
    ? t('settings.library.ownershipPackage')
    : item.ownership === 'external'
      ? t('settings.library.ownershipExternal')
      : t('settings.library.ownershipProfile');
  return item.available ? description : t('settings.library.currentlyUnavailable', { description });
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
  const t = useT();
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">{t('settings.library.scanning')}</h3>
        <div className="settings-card">
          <SwitchRow
            label={t(isWindows ? 'settings.library.followLinksWindows' : 'settings.library.followLinks')}
            help={t(isWindows ? 'settings.library.followLinksHelpWindows' : 'settings.library.followLinksHelp')}
            checked={localSettings.followLinks}
            onChange={(checked) => onChange('followLinks', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.library.cache')}</h3>
        <div className="settings-card">
          <SettingRow
            label={t('settings.library.cacheStorage')}
            help={t('settings.library.cacheStorageHelp')}
          >
            {(id) => (
              <select id={id} value={localSettings.cacheLocation} onChange={(e) => void onCacheLocationChange(e.target.value)}>
                <option value="centralised">{t('settings.library.cacheCentralised')}</option>
                <option value="per-drive">{t('settings.library.cachePerDrive')}</option>
                <option value="distributed">{t('settings.library.cacheDistributed')}</option>
              </select>
            )}
          </SettingRow>

          {localSettings.cacheLocation === 'centralised' && (
            <div className="form-group">
              <label>{t('settings.library.centralCacheLocation')}</label>
              <div className="cache-location-panel">
                {activeCacheLocations[0] ? (
                  <>
                    <div className="cache-location-details">
                      <span className="cache-location-label">
                        {t(globalSettings.centralCachePath ? 'settings.library.activeCustomFolder' : 'settings.library.activeDefaultFolder')}
                      </span>
                      <span className="cache-location-path" title={activeCacheLocations[0].path}>{activeCacheLocations[0].path}</span>
                    </div>
                    <div className="cache-location-actions">
                      <button type="button" onClick={() => void onOpenCache(activeCacheLocations[0].path)} disabled={!activeCacheLocations[0].available} title={t('settings.library.openCacheFolderTitle')}><FolderOpen size={14} /> {t('settings.library.openButton')}</button>
                      <button type="button" onClick={() => void onCopyCachePath(activeCacheLocations[0].path)} title={t('settings.library.copyCachePathTitle')}><Copy size={14} /> {t('settings.library.copyPathButton')}</button>
                    </div>
                  </>
                ) : (
                  <span className="help-text">{t('settings.library.saveCacheModeToResolve')}</span>
                )}
              </div>
              {activeCacheLocations[0] && (
                <span className="help-text">{cacheLocationDescription(activeCacheLocations[0])}</span>
              )}
              <div className="cache-location-controls">
                <button className="btn-check-updates" type="button" onClick={() => void onChooseCacheFolder('centralCachePath')}>
                  <Database size={14} />
                  {t('settings.library.chooseFolder')}
                </button>
                {localSettings.centralCachePath && (
                  <button className="btn-check-updates" type="button" onClick={onUseDefaultCentralCache}>
                    <RotateCcw size={14} />
                    {t('settings.library.useDefault')}
                  </button>
                )}
              </div>
            </div>
          )}

          {localSettings.cacheLocation === 'per-drive' && (
            <div className="form-group">
              <label>{t('settings.library.perDriveCacheLocations')}</label>
              {activeCacheLocations.length ? activeCacheLocations.map((item) => (
                <div className="cache-location-panel" key={item.path}>
                  <div className="cache-location-details">
                    <span className="cache-location-label">{item.label}</span>
                    <span className="cache-location-path" title={item.path}>{item.path}</span>
                    <span className="help-text">{cacheLocationDescription(item)}</span>
                  </div>
                  <div className="cache-location-actions">
                    <button type="button" onClick={() => void onOpenCache(item.path)} disabled={!item.available} title={t('settings.library.openCacheFolderTitle')}><FolderOpen size={14} /> {t('settings.library.openButton')}</button>
                    <button type="button" onClick={() => void onCopyCachePath(item.path)} title={t('settings.library.copyCachePathTitle')}><Copy size={14} /> {t('settings.library.copyPathButton')}</button>
                  </div>
                </div>
              )) : (
                <span className="help-text">{t('settings.library.openFolderToResolveDriveCache')}</span>
              )}
              <div className="cache-location-controls">
                <button
                  className="btn-check-updates"
                  type="button"
                  onClick={() => void onChooseCacheFolder('perDriveCachePaths')}
                  disabled={!currentDriveKey}
                >
                  <Database size={14} />
                  {t('settings.library.chooseFolder')}
                </button>
              </div>
              <span className="help-text">
                {currentDriveKey
                  ? (localSettings.perDriveCachePaths[currentDriveKey] || t('settings.library.usingDefaultForDrive', { drive: currentDriveKey }))
                  : t('settings.library.openFolderToConfigureDrive')}
              </span>
            </div>
          )}

          {localSettings.cacheLocation === 'distributed' && (
            <div className="form-group">
              <label>{t('settings.library.distributedCacheLocations')}</label>
              {activeCacheLocations.length ? activeCacheLocations.map((item) => (
                <div className="cache-location-panel" key={item.path}>
                  <div className="cache-location-details">
                    <span className="cache-location-label">{item.label}</span>
                    <span className="cache-location-path" title={item.path}>{item.path}</span>
                    <span className="help-text">{cacheLocationDescription(item)}</span>
                  </div>
                  <div className="cache-location-actions">
                    <button type="button" onClick={() => void onOpenCache(item.path)} disabled={!item.available} title={t('settings.library.openCacheFolderTitle')}><FolderOpen size={14} /> {t('settings.library.openButton')}</button>
                    <button type="button" onClick={() => void onCopyCachePath(item.path)} title={t('settings.library.copyCachePathTitle')}><Copy size={14} /> {t('settings.library.copyPathButton')}</button>
                  </div>
                </div>
              )) : (
                <span className="help-text">{t('settings.library.openFolderToResolveDistributed')}</span>
              )}
            </div>
          )}

          {cacheMessage && <span className="help-text cache-location-message">{cacheMessage}</span>}
          <SwitchRow
            label={t('settings.library.autoCleanCache')}
            help={t('settings.library.autoCleanCacheHelp')}
            checked={localSettings.autoPruneMissingSubfolderCache}
            onChange={(checked) => onChange('autoPruneMissingSubfolderCache', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.library.afterDeleting')}</h3>
        <div className="settings-card">
          <SwitchRow
            label={t('settings.library.removeEmptyFolders')}
            help={t(isWindows ? 'settings.library.removeEmptyFoldersHelpWindows' : 'settings.library.removeEmptyFoldersHelp')}
            checked={localSettings.removeEmptyFoldersAfterDelete}
            onChange={(checked) => onChange('removeEmptyFoldersAfterDelete', checked)}
          />
          <SwitchRow
            label={t('settings.library.rescanAfterDelete')}
            help={t('settings.library.rescanAfterDeleteHelp')}
            checked={localSettings.rescanAfterDelete}
            onChange={(checked) => onChange('rescanAfterDelete', checked)}
          />
        </div>
      </section>
    </div>
  );
}
