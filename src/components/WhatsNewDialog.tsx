import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ExternalLink, Image, MousePointerClick, Play, ShieldCheck, SquareStack, X } from 'lucide-react';
import useStore from '../store';
import { PRODUCT } from '../product';
import { modKeyName } from '../utils';
import { SwitchRow } from './SettingRow';
import type { AppSettings } from '../types';
import type { SettingsTab } from './SettingsModal';
import type { WhatsNewIcon, WhatsNewRelease, WhatsNewSetting } from '../whats-new';
import './Dialog.css';
import './SettingsModal.css';
import './WhatsNewDialog.css';

const ICONS: Record<WhatsNewIcon, typeof Play> = {
  'partial-clips': SquareStack,
  play: Play,
  'drag-select': MousePointerClick,
  image: Image,
  'delete-safety': ShieldCheck,
};

const SELECTION_OPTIONS: ReadonlyArray<{ value: AppSettings['selectionGesture']; label: string }> = [
  { value: 'shift', label: 'Shift-click' },
  { value: 'drag', label: 'Drag' },
  { value: 'both', label: 'Both' },
];

const CUTOFF_PRESETS = [0, 5, 10, 30];
const SAVED_MS = 1600;

interface SegmentedProps<T> {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}

function Segmented<T extends string | number>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <div className="whats-new-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className="whats-new-segment"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function withKeyCaps(text: string) {
  return text.split('`').map((part, i) => (i % 2 ? <kbd key={i}>{part === 'Mod' ? modKeyName() : part}</kbd> : part));
}

/** Applies and saves on click, so nothing is lost when the person leaves through a link. */
function InlineSetting({ setting, onSaved }: { setting: WhatsNewSetting; onSaved: () => void }) {
  const gesture = useStore((s) => s.settings.selectionGesture);
  const cutoff = useStore((s) => s.settings.singleThumbnailBelowSecs);
  const keeper = useStore((s) => s.settings.duplicates.partialClipKeeper);
  const apply = (patch: Partial<AppSettings>) => {
    const store = useStore.getState();
    store.updateSettings(patch);
    void store.saveSettings().then(onSaved, (err) => {
      console.warn('[whats-new] Failed to save settings:', err);
      store.pushToast({ title: 'Setting not saved', detail: 'It applies until you close VideoCull.', kind: 'warning', dedupeKey: 'whats-new-save' });
    });
  };

  if (setting === 'partialClipKeeper') {
    return (
      <div className="whats-new-switch">
        <SwitchRow
          label="Suggest a keeper (experimental)"
          checked={keeper}
          onChange={(checked) => apply({ duplicates: { ...useStore.getState().settings.duplicates, partialClipKeeper: checked } })}
        />
      </div>
    );
  }
  if (setting === 'selectionGesture') {
    return <Segmented label="Selecting several videos" options={SELECTION_OPTIONS} value={gesture} onChange={(value) => apply({ selectionGesture: value })} />;
  }
  // A value typed in Settings stays visible as its own choice.
  const values = CUTOFF_PRESETS.includes(cutoff) ? CUTOFF_PRESETS : [...CUTOFF_PRESETS, cutoff].sort((a, b) => a - b);
  return (
    <Segmented
      label="Single thumbnail for videos shorter than"
      options={values.map((secs) => ({ value: secs, label: secs === 0 ? 'Off' : `${secs} s` }))}
      value={cutoff}
      onChange={(value) => apply({ singleThumbnailBelowSecs: value })}
    />
  );
}

interface WhatsNewDialogProps {
  releases: WhatsNewRelease[];
  onClose: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
}

export default function WhatsNewDialog({ releases, onClose, onOpenSettings }: WhatsNewDialogProps) {
  const highlights = releases.flatMap((r) => r.highlights);
  const version = releases[0]?.version;
  // A new object per save, so saving again restarts the confirmation.
  const [saved, setSaved] = useState<{ setting: WhatsNewSetting } | null>(null);

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(null), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Focus moves into the window without drawing a ring around any one button before a key is pressed.
  useEffect(() => dialogRef.current?.focus(), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div className="dialog-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="dialog-window whats-new-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="whats-new-header">
          <div>
            {version && <span className="whats-new-version">Version {version}</span>}
            <h2 id="whats-new-title">What&apos;s new in VideoCull</h2>
          </div>
          <button type="button" className="whats-new-close" onClick={onClose} title="Close (Esc)" aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="whats-new-body">
          <ul className="whats-new-grid">
            {highlights.map((highlight, index) => {
              const Icon = ICONS[highlight.icon];
              const { action, setting } = highlight;
              const justSaved = setting !== undefined && saved?.setting === setting;
              const controls = (
                <>
                  {setting && <InlineSetting setting={setting} onSaved={() => setSaved({ setting })} />}
                  {action && (
                    <button type="button" className="whats-new-link" onClick={() => onOpenSettings(action.settingsTab)}>
                      {action.label}
                      <ArrowRight size={13} aria-hidden="true" />
                    </button>
                  )}
                </>
              );
              return (
                <li
                  key={`${highlight.title}-${index}`}
                  className={`whats-new-card${highlight.wide ? ' whats-new-card-wide' : ''}${highlight.wide || highlight.setting || action ? '' : ' whats-new-card-slim'}`}
                >
                  {/* The confirmation takes the icon's place, so nothing in the card moves. */}
                  <span className={`whats-new-icon${justSaved ? ' whats-new-icon-saved' : ''}`} aria-hidden="true">
                    {justSaved ? <Check size={18} strokeWidth={2.4} /> : <Icon size={18} strokeWidth={1.8} />}
                  </span>
                  <div className="whats-new-text">
                    <h3>{highlight.title}</h3>
                    <span className="whats-new-sr-only" role="status">{justSaved ? 'Saved' : ''}</span>
                    <p>{withKeyCaps(highlight.text)}</p>
                    {highlight.wide ? <div className="whats-new-controls">{controls}</div> : controls}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <footer className="whats-new-footer">
          <button
            type="button"
            className="whats-new-link whats-new-link-quiet"
            onClick={() => void window.electronAPI?.openExternalUrl(`${PRODUCT.repository.url}/releases`).catch((err) => console.error('[whats-new] Failed to open release notes:', err))}
          >
            Full release notes
            <ExternalLink size={13} aria-hidden="true" />
          </button>
          <button type="button" className="whats-new-done" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
