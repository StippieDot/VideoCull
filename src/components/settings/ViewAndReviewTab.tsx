import type { AppSettings } from '../../types';
import {
  SEEK_STEP_PRESETS,
  WHEEL_SEEK_SENSITIVITY_MAX,
  WHEEL_SEEK_SENSITIVITY_MIN,
} from '../../keybind-defaults';
import { altKeyName, modKeyName } from '../../utils';
import { useT } from '../../i18n';
import { SettingRow, SwitchRow } from '../SettingRow';
import { FEATURE_TOGGLES } from './shared';

interface ViewAndReviewTabProps {
  localSettings: AppSettings;
  onChange: (key: keyof AppSettings, value: unknown) => void;
  onFeatureChange: (key: keyof AppSettings['features'], value: boolean) => void;
}

export default function ViewAndReviewTab({
  localSettings,
  onChange,
  onFeatureChange,
}: ViewAndReviewTabProps) {
  const t = useT();
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">{t('settings.view.gridDefaults')}</h3>
        <div className="settings-card settings-card-grid">
          <SettingRow label={t('settings.view.defaultCardScale')}>
            {(id) => (
              <div className="flex-row">
                <input
                  id={id}
                  type="range"
                  min="0.5"
                  max="2.0"
                  step="0.1"
                  value={localSettings.defaultCardScale}
                  onChange={(e) => onChange('defaultCardScale', Number(e.target.value))}
                />
                <span className="settings-range-value">{localSettings.defaultCardScale.toFixed(1)}x</span>
              </div>
            )}
          </SettingRow>
          <SettingRow label={t('settings.view.defaultSorting')}>
            {(id) => (
              <div className="flex-row">
                <select id={id} value={localSettings.defaultSortBy} onChange={(e) => onChange('defaultSortBy', e.target.value)}>
                  <option value="name">{t('settings.view.sortName')}</option>
                  <option value="size">{t('settings.view.sortSize')}</option>
                  <option value="date">{t('settings.view.sortDate')}</option>
                  <option value="duration">{t('settings.view.sortDuration')}</option>
                  {localSettings.features.ratings && <option value="rating">{t('settings.view.sortRating')}</option>}
                  {localSettings.features.codecBadges && <option value="resolution">{t('settings.view.sortResolution')}</option>}
                  {localSettings.features.codecBadges && <option value="fps">{t('settings.view.sortFps')}</option>}
                </select>
                <select aria-label={t('settings.view.sortOrder')} value={localSettings.defaultSortOrder} onChange={(e) => onChange('defaultSortOrder', e.target.value)}>
                  <option value="asc">{t('settings.view.sortAscending')}</option>
                  <option value="desc">{t('settings.view.sortDescending')}</option>
                </select>
              </div>
            )}
          </SettingRow>
          <SettingRow
            label={t('settings.view.selectingSeveral')}
            help={t('settings.view.selectingSeveralHelp')}
          >
            {(id) => (
              <select id={id} value={localSettings.selectionGesture ?? 'shift'} onChange={(e) => onChange('selectionGesture', e.target.value)}>
                <option value="shift">{t('settings.view.selectionShift')}</option>
                <option value="drag">{t('settings.view.selectionDrag')}</option>
                <option value="both">{t('settings.view.selectionBoth')}</option>
              </select>
            )}
          </SettingRow>
          <SwitchRow
            wide
            label={t('settings.view.groupByFolder')}
            checked={localSettings.defaultGroupByFolder}
            onChange={(checked) => onChange('defaultGroupByFolder', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.view.reviewMode')}</h3>
        <div className="settings-card">
          <SwitchRow
            label={t('settings.view.alwaysPlayExternally')}
            help={t('settings.view.alwaysPlayExternallyHelp', { mod: modKeyName() })}
            checked={localSettings.alwaysPlayExternally}
            onChange={(checked) => onChange('alwaysPlayExternally', checked)}
          />
          <SwitchRow
            label={t('settings.view.keepControlsVisible')}
            help={t('settings.view.keepControlsVisibleHelp')}
            checked={localSettings.keepReviewControlsVisible}
            onChange={(checked) => onChange('keepReviewControlsVisible', checked)}
          />
          <SettingRow label={t('settings.view.skipLength')} help={t('settings.view.skipLengthHelp')}>
            {(id) => (
              <select id={id} value={localSettings.seekStepSecs} onChange={(e) => onChange('seekStepSecs', Number(e.target.value))}>
                {SEEK_STEP_PRESETS.map((secs) => <option key={secs} value={secs}>{t('settings.view.secondsOption', { count: secs })}</option>)}
              </select>
            )}
          </SettingRow>
          <SwitchRow
            label={t('settings.view.wheelScrub')}
            help={t('settings.view.wheelScrubHelp', { altKey: altKeyName() })}
            checked={localSettings.wheelSeek}
            onChange={(checked) => onChange('wheelSeek', checked)}
          />
          <SettingRow label={t('settings.view.wheelSensitivity')} help={t('settings.view.wheelSensitivityHelp')}>
            {(id) => (
              <div className="flex-row">
                <input
                  id={id}
                  type="range"
                  min={WHEEL_SEEK_SENSITIVITY_MIN}
                  max={WHEEL_SEEK_SENSITIVITY_MAX}
                  step="0.25"
                  disabled={!localSettings.wheelSeek}
                  value={localSettings.wheelSeekSensitivity}
                  onChange={(e) => onChange('wheelSeekSensitivity', Number(e.target.value))}
                />
                <span className="settings-range-value">{localSettings.wheelSeekSensitivity.toFixed(2)}x</span>
              </div>
            )}
          </SettingRow>
          <SwitchRow
            label={t('settings.view.wheelReverse')}
            help={t('settings.view.wheelReverseHelp')}
            checked={localSettings.wheelSeekReversed}
            disabled={!localSettings.wheelSeek}
            onChange={(checked) => onChange('wheelSeekReversed', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">{t('settings.view.optionalFeatures')}</h3>
        <div className="settings-card">
          {FEATURE_TOGGLES.map((feature) => (
            <SwitchRow
              key={feature.key}
              label={t(feature.labelKey)}
              help={t(feature.descriptionKey)}
              checked={localSettings.features[feature.key]}
              onChange={(checked) => onFeatureChange(feature.key, checked)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
