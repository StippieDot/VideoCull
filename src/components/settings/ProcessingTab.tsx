import type { AppSettings } from '../../types';
import { useT } from '../../i18n';
import { SettingRow, SwitchRow } from '../SettingRow';

interface ProcessingTabProps {
  localSettings: AppSettings;
  autoConcurrency: number | null;
  onChange: (key: keyof AppSettings, value: unknown) => void;
}

export default function ProcessingTab({
  localSettings,
  autoConcurrency,
  onChange,
}: ProcessingTabProps) {
  const t = useT();
  return (
    <div className="settings-form">
      <span className="help-text">{t('settings.processing.note')}</span>

      <section className="settings-subsection">
        <h3 className="settings-subsection-title">{t('settings.processing.thumbnails')}</h3>
        <div className="settings-card settings-card-grid">
          <SettingRow
            label={t('settings.processing.thumbsPerVideo')}
            help={t('settings.processing.thumbsPerVideoHelp')}
          >
            {(id) => (
              <select id={id} value={localSettings.thumbsPerVideo} onChange={(e) => onChange('thumbsPerVideo', Number(e.target.value))}>
                <option value={1}>{t('settings.processing.frameCountOne', { count: 1 })}</option>
                <option value={2}>{t('settings.processing.frameCountOther', { count: 2 })}</option>
                <option value={4}>{t('settings.processing.frameCountOther', { count: 4 })}</option>
                <option value={6}>{t('settings.processing.frameCountOther', { count: 6 })}</option>
                <option value={9}>{t('settings.processing.frameCountOther', { count: 9 })}</option>
              </select>
            )}
          </SettingRow>
          <SettingRow
            label={t('settings.processing.skipIntro')}
            help={t('settings.processing.skipIntroHelp')}
          >
            {(id) => (
              <div className="flex-row">
                <input id={id} type="number" min="0" max="60" value={localSettings.skipIntroDelaySecs} onChange={(e) => onChange('skipIntroDelaySecs', Number(e.target.value))} className="number-input" />
                <span>{t('settings.unit.seconds')}</span>
              </div>
            )}
          </SettingRow>
          <SettingRow
            label={t('settings.processing.singleThumbnail')}
            help={t('settings.processing.singleThumbnailHelp')}
          >
            {(id) => (
              <div className="flex-row">
                <input id={id} type="number" min="0" max="600" value={localSettings.singleThumbnailBelowSecs} onChange={(e) => onChange('singleThumbnailBelowSecs', Math.max(0, Number(e.target.value) || 0))} className="number-input" />
                <span>{t('settings.unit.seconds')}</span>
              </div>
            )}
          </SettingRow>
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.processing.ffmpeg')}</h3>
        <div className="settings-card">
          <SettingRow
            label={t('settings.processing.parallelProcesses')}
            help={localSettings.maxConcurrent === 'auto' && autoConcurrency
              ? t('settings.processing.parallelHelpAuto', { count: autoConcurrency })
              : t('settings.processing.parallelHelp')}
          >
            {(id) => (
              <select
                id={id}
                value={localSettings.maxConcurrent === 'auto' ? 'auto' : localSettings.maxConcurrent}
                onChange={(e) => onChange('maxConcurrent', e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
              >
                <option value="auto">
                  {autoConcurrency
                    ? t(autoConcurrency === 1 ? 'settings.processing.autoOptionOne' : 'settings.processing.autoOptionOther', { count: autoConcurrency })
                    : t('settings.processing.autoOptionUnknown')}
                </option>
                <option value={1}>{t('settings.processing.processOptionOne', { count: 1 })}</option>
                <option value={2}>{t('settings.processing.processOptionOther', { count: 2 })}</option>
                <option value={3}>{t('settings.processing.processOptionOther', { count: 3 })}</option>
                <option value={4}>{t('settings.processing.processOptionOther', { count: 4 })}</option>
                <option value={6}>{t('settings.processing.processOptionOther', { count: 6 })}</option>
                <option value={8}>{t('settings.processing.processOptionOther', { count: 8 })}</option>
                <option value={12}>{t('settings.processing.processOptionOther', { count: 12 })}</option>
                <option value={16}>{t('settings.processing.processOptionOther', { count: 16 })}</option>
                <option value={24}>{t('settings.processing.processOptionOther', { count: 24 })}</option>
                <option value={32}>{t('settings.processing.processOptionOther', { count: 32 })}</option>
              </select>
            )}
          </SettingRow>
        </div>
        <div className="settings-card settings-card-grid">
          <SwitchRow
            label={t('settings.processing.limitCpuThreads')}
            help={t('settings.processing.limitCpuThreadsHelp')}
            checked={localSettings.cpuThreadsLimited}
            onChange={(checked) => onChange('cpuThreadsLimited', checked)}
          />
          <SwitchRow
            label={t('settings.processing.hardwareAccel')}
            help={t('settings.processing.hardwareAccelHelp')}
            checked={localSettings.hardwareAccel}
            onChange={(checked) => onChange('hardwareAccel', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.processing.power')}</h3>
        <div className="settings-card">
          <SwitchRow
            label={t('settings.processing.keepAwake')}
            help={t('settings.processing.keepAwakeHelp')}
            checked={localSettings.keepAwakeWhileProcessing}
            onChange={(checked) => onChange('keepAwakeWhileProcessing', checked)}
          />
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">{t('settings.processing.whenFinished')}</span>
              <span className="help-text">{t('settings.processing.whenFinishedHelp')}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
