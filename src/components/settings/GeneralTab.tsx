import { FileDown } from 'lucide-react';
import type { AppSettings } from '../../types';
import { SettingRow, SwitchRow } from '../SettingRow';

interface GeneralTabProps {
  localSettings: AppSettings;
  onChange: (key: keyof AppSettings, value: unknown) => void;
  onExportReport: () => void;
  exportMessage: string;
  canExport: boolean;
}

export default function GeneralTab({
  localSettings,
  onChange,
  onExportReport,
  exportMessage,
  canExport,
}: GeneralTabProps) {
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">Appearance</h3>
        <div className="settings-card">
          <SettingRow label="Theme">
            {(id) => (
              <select id={id} value={localSettings.theme} onChange={(e) => onChange('theme', e.target.value)}>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            )}
          </SettingRow>
          {window.electronAPI?.micaSupported && (
            <SwitchRow
              label="Tint the title bar with the desktop background"
              help="Lets the desktop background show through the title bar, as in Windows 11's own apps."
              checked={localSettings.micaTitleBar}
              onChange={(checked) => onChange('micaTitleBar', checked)}
            />
          )}
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Startup</h3>
        <div className="settings-card">
          <SwitchRow
            label="Reopen the last session at startup"
            help="Opens the folders that were loaded when VideoCull closed, unless you ended the session with Close Session."
            checked={localSettings.reopenLastSession}
            onChange={(checked) => onChange('reopenLastSession', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Export</h3>
        <div className="settings-card">
          <SettingRow
            label="Export report"
            help="Saves an HTML report of all loaded videos or only the filtered ones."
            details={exportMessage && <span className="help-text">{exportMessage}</span>}
          >
            {(id) => (
              <button
                id={id}
                className="btn-check-updates"
                onClick={onExportReport}
                disabled={!canExport}
              >
                <FileDown size={14} />
                Export Report...
              </button>
            )}
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
