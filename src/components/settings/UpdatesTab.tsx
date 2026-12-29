import { RefreshCw } from 'lucide-react';
import type { AppSettings, DistributionInfo, UpdateInfo } from '../../types';
import { useT } from '../../i18n';
import { SwitchRow } from '../SettingRow';

interface UpdatesTabProps {
  localSettings: AppSettings;
  appVersionLabel: string;
  distributionInfo: DistributionInfo | null;
  updateInfo: UpdateInfo;
  onChange: (key: keyof AppSettings, value: unknown) => void;
}

export default function UpdatesTab({
  localSettings,
  appVersionLabel,
  distributionInfo,
  updateInfo,
  onChange,
}: UpdatesTabProps) {
  const t = useT();
  const isStore = distributionInfo?.channel === 'microsoft-store';
  // macOS builds are not signed yet, which self-updating requires (see updatesEnabled in electron/main.js).
  if (isStore || window.electronAPI?.platform === 'darwin') {
    return (
      <div className="settings-form">
        <div className="form-group">
          <label>{t('settings.updates.currentVersion')}</label>
          <span className="version-display">v{appVersionLabel}</span>
        </div>
        <div className="form-group">
          <label>{t(isStore ? 'settings.updates.microsoftStoreEdition' : 'settings.tab.updates')}</label>
          <span className="help-text">{t(isStore ? 'settings.updates.storeManaged' : 'settings.updates.noSelfUpdate')}</span>
        </div>
      </div>
    );
  }

  const statusLabel: Record<string, string> = {
    idle: t('settings.updates.statusIdle'),
    checking: t('settings.updates.statusChecking'),
    available: t('settings.updates.statusAvailable', { version: updateInfo.version ?? '' }),
    downloading: t('settings.updates.statusDownloading', { percent: updateInfo.percent ?? 0 }),
    ready: t('settings.updates.statusReady', { version: updateInfo.version ?? '' }),
    scheduled: t('settings.updates.statusScheduled', { version: updateInfo.version ?? '' }),
    deferred: t('settings.updates.statusDeferred', { version: updateInfo.version ?? '' }),
    'up-to-date': t('settings.updates.statusUpToDate'),
    error: t('settings.updates.statusError', { message: updateInfo.message ?? t('settings.updates.unknownError') }),
  };
  const hasDownloadedUpdate = updateInfo.status === 'ready' || updateInfo.status === 'scheduled' || updateInfo.status === 'deferred';
  const isBusy = updateInfo.status === 'checking' || updateInfo.status === 'downloading' || updateInfo.status === 'available';

  return (
    <div className="settings-form">
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">{t('settings.updates.version')} <span className="version-display">v{appVersionLabel}</span></span>
            <span className={`update-status-label update-status-${updateInfo.status}`}>
              {statusLabel[updateInfo.status] ?? updateInfo.status}
            </span>
            {updateInfo.status === 'downloading' && (
              <div className="update-progress-bar">
                <div className="update-progress-fill" style={{ width: `${updateInfo.percent ?? 0}%` }} />
              </div>
            )}
          </div>
          <div className="settings-row-control update-actions">
            {!hasDownloadedUpdate && (
              <button
                className="btn-check-updates"
                onClick={() => window.electronAPI?.checkForUpdates()}
                disabled={isBusy}
              >
                <RefreshCw size={14} />
                {t(updateInfo.status === 'checking' ? 'settings.updates.checkingButton' : 'settings.updates.checkForUpdates')}
              </button>
            )}
            {hasDownloadedUpdate && (
              <>
                <button
                  className="btn-install-update"
                  onClick={() => void window.electronAPI?.installUpdate()}
                >
                  {t('settings.updates.updateNow', { version: updateInfo.version ?? '' })}
                </button>
                {updateInfo.status !== 'scheduled' && (
                  <button
                    className="btn-check-updates"
                    onClick={() => void window.electronAPI?.scheduleUpdateOnExit()}
                  >
                    {t('settings.updates.installOnExit')}
                  </button>
                )}
                {updateInfo.status !== 'deferred' && (
                  <button
                    className="btn-check-updates"
                    onClick={() => void window.electronAPI?.deferUpdate()}
                  >
                    {t('settings.updates.askMeLater')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <SwitchRow
          label={t('settings.updates.autoCheck')}
          help={t('settings.updates.autoCheckHelp')}
          checked={localSettings.autoUpdates}
          onChange={(checked) => onChange('autoUpdates', checked)}
        />
      </div>
    </div>
  );
}
