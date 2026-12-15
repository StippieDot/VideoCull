import type { AppSettings } from '../../types';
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
  return (
    <div className="settings-form">
      <span className="help-text">Changes apply to the next run. Existing thumbnails stay until you rescan or regenerate them.</span>

      <section className="settings-subsection">
        <h3 className="settings-subsection-title">Thumbnails</h3>
        <div className="settings-card settings-card-grid">
          <SettingRow
            label="Thumbnails per video"
            help="Raising this rebuilds the thumbnails of videos that need more frames. Lowering it keeps the extra frames, so raising it again reuses them."
          >
            {(id) => (
              <select id={id} value={localSettings.thumbsPerVideo} onChange={(e) => onChange('thumbsPerVideo', Number(e.target.value))}>
                <option value={1}>1 Frame</option>
                <option value={2}>2 Frames</option>
                <option value={4}>4 Frames</option>
                <option value={6}>6 Frames</option>
                <option value={9}>9 Frames</option>
              </select>
            )}
          </SettingRow>
          <SettingRow
            label="Skip intro blackframes (delay)"
            help="Takes the first thumbnail later, to skip black fade-ins."
          >
            {(id) => (
              <div className="flex-row">
                <input id={id} type="number" min="0" max="60" value={localSettings.skipIntroDelaySecs} onChange={(e) => onChange('skipIntroDelaySecs', Number(e.target.value))} className="number-input" />
                <span>seconds</span>
              </div>
            )}
          </SettingRow>
          <SettingRow
            label="Single thumbnail for short videos"
            help="Videos shorter than this get one thumbnail. Set 0 to give every video the full set. Existing thumbnails keep their frames; use Regenerate Thumbnails to rebuild them."
          >
            {(id) => (
              <div className="flex-row">
                <input id={id} type="number" min="0" max="600" value={localSettings.singleThumbnailBelowSecs} onChange={(e) => onChange('singleThumbnailBelowSecs', Math.max(0, Number(e.target.value) || 0))} className="number-input" />
                <span>seconds</span>
              </div>
            )}
          </SettingRow>
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">FFmpeg</h3>
        <div className="settings-card">
          <SettingRow
            label="Parallel FFmpeg processes"
            help={localSettings.maxConcurrent === 'auto' && autoConcurrency
              ? `Auto runs up to ${autoConcurrency} at once on this PC.`
              : 'How many FFmpeg processes run at once.'}
          >
            {(id) => (
              <select
                id={id}
                value={localSettings.maxConcurrent === 'auto' ? 'auto' : localSettings.maxConcurrent}
                onChange={(e) => onChange('maxConcurrent', e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
              >
                <option value="auto">
                  {autoConcurrency
                    ? `Auto (${autoConcurrency} process${autoConcurrency === 1 ? '' : 'es'}, CPU + RAM aware)`
                    : 'Auto (CPU + RAM aware)'}
                </option>
                <option value={1}>1 Process (Slower, stable)</option>
                <option value={2}>2 Processes</option>
                <option value={3}>3 Processes</option>
                <option value={4}>4 Processes</option>
                <option value={6}>6 Processes</option>
                <option value={8}>8 Processes</option>
                <option value={12}>12 Processes</option>
                <option value={16}>16 Processes</option>
                <option value={24}>24 Processes</option>
                <option value={32}>32 Processes</option>
              </select>
            )}
          </SettingRow>
        </div>
        <div className="settings-card settings-card-grid">
          <SwitchRow
            label="Limit each FFmpeg process to 1 CPU thread (Recommended)"
            help="Runs more single-threaded processes instead of fewer multi-threaded ones, which is usually faster for thumbnails."
            checked={localSettings.cpuThreadsLimited}
            onChange={(checked) => onChange('cpuThreadsLimited', checked)}
          />
          <SwitchRow
            label="Enable Hardware Acceleration (Beta)"
            help="Decodes with the GPU instead of the CPU. Can fail on older formats."
            checked={localSettings.hardwareAccel}
            onChange={(checked) => onChange('hardwareAccel', checked)}
          />
        </div>
      </section>

      <section className="settings-subsection settings-section-divider">
        <h3 className="settings-subsection-title">Power</h3>
        <div className="settings-card">
          <SwitchRow
            label="Keep the PC awake while processing"
            help="Stops the PC from going to sleep on its own while processing runs, so long runs finish unattended. The screen can still turn off, and choosing Sleep yourself still works."
            checked={localSettings.keepAwakeWhileProcessing}
            onChange={(checked) => onChange('keepAwakeWhileProcessing', checked)}
          />
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label">When processing finishes</span>
              <span className="help-text">To sleep or shut down after a long run, choose Actions &gt; When Processing Finishes or select the processing status in the title bar while processing runs. It applies to that run only.</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
