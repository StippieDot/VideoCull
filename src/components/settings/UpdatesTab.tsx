import { RefreshCw } from 'lucide-react';
import type { AppSettings, DistributionInfo, UpdateInfo } from '../../types';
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
  const isStore = distributionInfo?.channel === 'microsoft-store';
  // macOS builds are not signed yet, which self-updating requires (see updatesEnabled in electron/main.js).
  if (isStore || window.electronAPI?.platform === 'darwin') {
    return (
      <div className="settings-form">
        <div className="form-group">
          <label>Current Version</label>
          <span className="version-display">v{appVersionLabel}</span>
        </div>
        <div className="form-group">
          <label>{isStore ? 'Microsoft Store edition' : 'Updates'}</label>
          <span className="help-text">{isStore ? 'Updates are managed and installed by Microsoft Store.' : 'This version does not update itself yet. Download new versions from GitHub Releases.'}</span>
        </div>
      </div>
    );
  }

  const statusLabel: Record<string, string> = {
    idle: 'Not checked yet',
    checking: 'Checking for updates…',
    available: `Update available: v${updateInfo.version}`,
    downloading: `Downloading… ${updateInfo.percent ?? 0}%`,
    ready: `v${updateInfo.version} ready to install`,
    scheduled: `v${updateInfo.version} will install when VideoCull exits`,
    deferred: `v${updateInfo.version} postponed until the next launch`,
    'up-to-date': "You're up to date",
    error: `Error: ${updateInfo.message ?? 'unknown'}`,
  };
  const hasDownloadedUpdate = updateInfo.status === 'ready' || updateInfo.status === 'scheduled' || updateInfo.status === 'deferred';
  const isBusy = updateInfo.status === 'checking' || updateInfo.status === 'downloading' || updateInfo.status === 'available';

  return (
    <div className="settings-form">
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">Version <span className="version-display">v{appVersionLabel}</span></span>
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
                {updateInfo.status === 'checking' ? 'Checking…' : 'Check for updates'}
              </button>
            )}
            {hasDownloadedUpdate && (
              <>
                <button
                  className="btn-install-update"
                  onClick={() => void window.electronAPI?.installUpdate()}
                >
                  Update now to v{updateInfo.version}
                </button>
                {updateInfo.status !== 'scheduled' && (
                  <button
                    className="btn-check-updates"
                    onClick={() => void window.electronAPI?.scheduleUpdateOnExit()}
                  >
                    Install on exit
                  </button>
                )}
                {updateInfo.status !== 'deferred' && (
                  <button
                    className="btn-check-updates"
                    onClick={() => void window.electronAPI?.deferUpdate()}
                  >
                    Ask me later
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <SwitchRow
          label="Automatically check for updates on startup"
          help="Downloads updates in the background. Nothing installs until you choose Update now or Install on exit. Takes effect after a restart."
          checked={localSettings.autoUpdates}
          onChange={(checked) => onChange('autoUpdates', checked)}
        />
      </div>
    </div>
  );
}
