import type { AppSettings } from '../../types';
import {
  SEEK_STEP_PRESETS,
  WHEEL_SEEK_SENSITIVITY_MAX,
  WHEEL_SEEK_SENSITIVITY_MIN,
} from '../../keybind-defaults';
import { altKeyName, modKeyName } from '../../utils';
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
  return (
    <div className="settings-form">
      <section className="settings-subsection">
        <h3 className="settings-subsection-title">Grid defaults</h3>
        <div className="settings-card settings-card-grid">
          <SettingRow label="Default card scale">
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
          <SettingRow label="Default sorting">
            {(id) => (
              <div className="flex-row">
                <select id={id} value={localSettings.defaultSortBy} onChange={(e) => onChange('defaultSortBy', e.target.value)}>
                  <option value="name">Name</option>
                  <option value="size">Size</option>
                  <option value="date">Date</option>
                  <option value="duration">Duration</option>
                  {localSettings.features.ratings && <option value="rating">Rating</option>}
                  {localSettings.features.codecBadges && <option value="resolution">Resolution</option>}
                  {localSettings.features.codecBadges && <option value="fps">FPS</option>}
                </select>
                <select aria-label="Sort order" value={localSettings.defaultSortOrder} onChange={(e) => onChange('defaultSortOrder', e.target.value)}>
                  <option value="asc">Ascending</option>
                  <option value="desc">Descending</option>
                </select>
              </div>
            )}
          </SettingRow>
          <SettingRow
            label="Selecting several videos"
            help="Shift-click selects a range. Drag selects every card you pass over, starting from a thumbnail; starting on a selected card unselects instead, and Escape undoes the drag."
          >
            {(id) => (
              <select id={id} value={localSettings.selectionGesture ?? 'shift'} onChange={(e) => onChange('selectionGesture', e.target.value)}>
                <option value="shift">Shift-click range</option>
                <option value="drag">Drag to select</option>
                <option value="both">Both</option>
              </select>
            )}
          </SettingRow>
          <SwitchRow
            wide
            label="Group videos by folder"
            checked={localSettings.defaultGroupByFolder}
            onChange={(checked) => onChange('defaultGroupByFolder', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Review mode</h3>
        <div className="settings-card">
          <SwitchRow
            label="Always open videos in external player"
            help={`Play opens the video in your system's default player. ${modKeyName()}+Click Play to use the built-in player. Compare always plays inside VideoCull.`}
            checked={localSettings.alwaysPlayExternally}
            onChange={(checked) => onChange('alwaysPlayExternally', checked)}
          />
          <SwitchRow
            label="Keep playback controls visible in Review"
            help="Stops the timeline and playback controls from hiding while a video plays."
            checked={localSettings.keepReviewControlsVisible}
            onChange={(checked) => onChange('keepReviewControlsVisible', checked)}
          />
          <SettingRow label="Skip length" help="How far the rewind and forward keys jump while a video plays, including the player's J and L keys.">
            {(id) => (
              <select id={id} value={localSettings.seekStepSecs} onChange={(e) => onChange('seekStepSecs', Number(e.target.value))}>
                {SEEK_STEP_PRESETS.map((secs) => <option key={secs} value={secs}>{secs} seconds</option>)}
              </select>
            )}
          </SettingRow>
          <SwitchRow
            label="Scrub video with mouse wheel"
            help={`Scroll over the playing video in Review with a mouse wheel or trackpad to move through the timeline. Hold ${altKeyName()} to scrub 4x faster, or Shift for 0.1x fine scrubbing.`}
            checked={localSettings.wheelSeek}
            onChange={(checked) => onChange('wheelSeek', checked)}
          />
          <SettingRow label="Wheel scrubbing sensitivity" help="How far scrolling over the video moves through the timeline. Default is about 1 minute per full wheel turn; modifier speeds scale from this setting.">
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
            label="Reverse wheel scrubbing direction"
            help="Swap which way scrolling up and down moves through the video. Swiping left and right on a trackpad stays the same."
            checked={localSettings.wheelSeekReversed}
            disabled={!localSettings.wheelSeek}
            onChange={(checked) => onChange('wheelSeekReversed', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Optional features</h3>
        <div className="settings-card">
          {FEATURE_TOGGLES.map((feature) => (
            <SwitchRow
              key={feature.key}
              label={feature.label}
              help={feature.description}
              checked={localSettings.features[feature.key]}
              onChange={(checked) => onFeatureChange(feature.key, checked)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
