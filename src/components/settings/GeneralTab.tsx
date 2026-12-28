import { FileDown } from 'lucide-react';
import type { AppSettings } from '../../types';
import { useT } from '../../i18n';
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
  const t = useT();
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">{t('settings.general.appearance')}</h3>
        <div className="settings-card">
          <SettingRow label={t('settings.general.theme')}>
            {(id) => (
              <select id={id} value={localSettings.theme} onChange={(e) => onChange('theme', e.target.value)}>
                <option value="dark">{t('settings.general.themeDark')}</option>
                <option value="light">{t('settings.general.themeLight')}</option>
              </select>
            )}
          </SettingRow>
          <SettingRow label={t('settings.language')}>
            {(id) => (
              <select id={id} value={localSettings.language} onChange={(e) => onChange('language', e.target.value)}>
                <option value="auto">{t('settings.languageAuto')}</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
              </select>
            )}
          </SettingRow>
          {window.electronAPI?.micaSupported && (
            <SwitchRow
              label={t('settings.general.micaTitleBar')}
              help={t('settings.general.micaTitleBarHelp')}
              checked={localSettings.micaTitleBar}
              onChange={(checked) => onChange('micaTitleBar', checked)}
            />
          )}
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.general.startup')}</h3>
        <div className="settings-card">
          <SwitchRow
            label={t('settings.general.reopenLastSession')}
            help={t('settings.general.reopenLastSessionHelp')}
            checked={localSettings.reopenLastSession}
            onChange={(checked) => onChange('reopenLastSession', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.general.exportSection')}</h3>
        <div className="settings-card">
          <SettingRow
            label={t('settings.general.exportReport')}
            help={t('settings.general.exportReportHelp')}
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
                {t('settings.general.exportReportButton')}
              </button>
            )}
          </SettingRow>
        </div>
      </section>
    </div>
  );
}
