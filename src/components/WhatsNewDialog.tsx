import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Columns2,
  ExternalLink,
  FolderOutput,
  Image,
  ListFilter,
  MousePointerClick,
  PanelLeft,
  Play,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SquareStack,
  Sun,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import useStore from '../store';
import { WHEEL_SEEK_SENSITIVITY_MAX, WHEEL_SEEK_SENSITIVITY_MIN } from '../keybind-defaults';
import { PRODUCT } from '../product';
import { altKeyName, modKeyName } from '../utils';
import ModalDialog from './ModalDialog';
import { SwitchRow } from './SettingRow';
import type { AppSettings, ColorTheme } from '../types';
import type { SettingsTab } from './SettingsModal';
import type { WhatsNewIcon, WhatsNewMedia, WhatsNewRelease, WhatsNewSetting } from '../whats-new';
import './SettingsModal.css';
import { useT, type MessageKey } from '../i18n';
import './WhatsNewDialog.css';

const ICONS: Record<WhatsNewIcon, typeof Play> = {
  compare: Columns2,
  'list-explorer': PanelLeft,
  'delete-staging': Trash2,
  'wheel-scrub': SlidersHorizontal,
  theme: Sun,
  'fast-queue': Zap,
  'file-manager': FolderOutput,
  filter: ListFilter,
  search: Search,
  'partial-clips': SquareStack,
  play: Play,
  'drag-select': MousePointerClick,
  image: Image,
  'delete-safety': ShieldCheck,
};

const SELECTION_OPTIONS: ReadonlyArray<{ value: AppSettings['selectionGesture']; labelKey: MessageKey }> = [
  { value: 'shift', labelKey: 'dialogs.selectionShiftClick' },
  { value: 'drag', labelKey: 'dialogs.selectionDrag' },
  { value: 'both', labelKey: 'dialogs.selectionBoth' },
];

const THEME_OPTIONS: ReadonlyArray<{ value: ColorTheme; labelKey: MessageKey }> = [
  { value: 'dark', labelKey: 'dialogs.themeDark' },
  { value: 'light', labelKey: 'dialogs.themeLight' },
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
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (options.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (currentIndex + 1) % options.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (currentIndex - 1 + options.length) % options.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = options.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(options[nextIndex].value);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="whats-new-segmented" role="radiogroup" aria-label={label}>
      {options.map((option, optionIdx) => {
        const checked = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => { buttonRefs.current[optionIdx] = el; }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="whats-new-segment"
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, optionIdx)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function withKeyCaps(text: string) {
  return text.split('`').map((part, i) => {
    if (i % 2 === 0) return part;
    const label = part === 'Mod' ? modKeyName() : part === 'Alt' ? altKeyName() : part;
    return <kbd key={i}>{label}</kbd>;
  });
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

function HighlightMedia({ media }: { media: WhatsNewMedia }) {
  const theme = useStore((s) => s.settings.theme);
  const reducedMotion = usePrefersReducedMotion();
  const imageSrc = theme === 'light' ? media.lightImage : media.darkImage;
  const videoSrc = theme === 'light' ? media.lightVideo : media.darkVideo;
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    setVideoFailed(false);
  }, [videoSrc]);

  const showVideo = Boolean(videoSrc) && !reducedMotion && !videoFailed;

  return (
    <div className="whats-new-stage-media" style={media.aspectRatio ? { aspectRatio: media.aspectRatio } : undefined}>
      {showVideo ? (
        <video
          key={videoSrc}
          className="whats-new-media-el"
          src={videoSrc}
          poster={imageSrc}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          aria-label={media.alt}
          onError={() => setVideoFailed(true)}
        />
      ) : (
        <img className="whats-new-media-el" src={imageSrc} alt={media.alt} draggable={false} />
      )}
    </div>
  );
}

/** Applies and saves on click, so nothing is lost when the person leaves through a link. */
function InlineSetting({ setting, onSaved }: { setting: WhatsNewSetting; onSaved: () => void }) {
  const t = useT();
  const gesture = useStore((s) => s.settings.selectionGesture);
  const cutoff = useStore((s) => s.settings.singleThumbnailBelowSecs);
  const keeper = useStore((s) => s.settings.duplicates.partialClipKeeper);
  const wheelSeek = useStore((s) => s.settings.wheelSeek);
  const wheelSeekSensitivity = useStore((s) => s.settings.wheelSeekSensitivity);
  const theme = useStore((s) => s.settings.theme);

  const draggingRef = useRef(false);
  const dirtySensitivityRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);

  const persist = (notifySaved = true) => {
    const store = useStore.getState();
    return store.saveSettings().then(
      () => {
        if (notifySaved && mountedRef.current) onSaved();
      },
      (err) => {
        console.warn('[whats-new] Failed to save settings:', err);
        store.pushToast({ title: t('dialogs.whatsNewSettingNotSaved'), detail: t('dialogs.whatsNewSettingNotSavedDetail'), kind: 'warning', dedupeKey: 'whats-new-save' });
      },
    );
  };
  const persistRef = useRef(persist);
  persistRef.current = persist;

  const clearSensitivityTimer = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  const flushSensitivity = (notifySaved: boolean) => {
    clearSensitivityTimer();
    if (!dirtySensitivityRef.current) return;
    dirtySensitivityRef.current = false;
    void persist(notifySaved);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pointerCleanupRef.current?.();
      pointerCleanupRef.current = null;
      draggingRef.current = false;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (dirtySensitivityRef.current) {
        dirtySensitivityRef.current = false;
        void persistRef.current(false);
      }
    };
  }, []);

  const apply = (patch: Partial<AppSettings>) => {
    useStore.getState().updateSettings(patch);
    void persist(true);
  };

  if (setting === 'wheelSeek') {
    return (
      <div className="whats-new-switch">
        <SwitchRow
          label={t('dialogs.wheelScrubbing')}
          checked={wheelSeek}
          onChange={(checked) => apply({ wheelSeek: checked })}
        />
      </div>
    );
  }
  if (setting === 'wheelSeekSensitivity') {
    const handlePointerDown = () => {
      draggingRef.current = true;
      clearSensitivityTimer();
      pointerCleanupRef.current?.();
      const finishDrag = () => {
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
        pointerCleanupRef.current = null;
        draggingRef.current = false;
        flushSensitivity(true);
      };
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
      pointerCleanupRef.current = () => {
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
      };
    };

    return (
      <div className={`whats-new-range${wheelSeek ? '' : ' is-disabled'}`}>
        <label htmlFor="whats-new-wheel-sensitivity">{t('dialogs.sensitivity')}</label>
        <input
          id="whats-new-wheel-sensitivity"
          type="range"
          min={WHEEL_SEEK_SENSITIVITY_MIN}
          max={WHEEL_SEEK_SENSITIVITY_MAX}
          step={0.25}
          disabled={!wheelSeek}
          value={wheelSeekSensitivity}
          aria-valuetext={`${wheelSeekSensitivity.toFixed(2)}x`}
          onPointerDown={handlePointerDown}
          onBlur={() => flushSensitivity(true)}
          onChange={(e) => {
            useStore.getState().updateSettings({ wheelSeekSensitivity: Number(e.target.value) });
            dirtySensitivityRef.current = true;
            if (!draggingRef.current) {
              clearSensitivityTimer();
              debounceTimerRef.current = window.setTimeout(() => {
                debounceTimerRef.current = null;
                flushSensitivity(true);
              }, 200);
            }
          }}
        />
        <span className="whats-new-range-value">{wheelSeekSensitivity.toFixed(2)}x</span>
      </div>
    );
  }
  if (setting === 'theme') {
    return <Segmented label={t('dialogs.colorTheme')} options={THEME_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))} value={theme} onChange={(value) => apply({ theme: value })} />;
  }
  if (setting === 'partialClipKeeper') {
    return (
      <div className="whats-new-switch">
        <SwitchRow
          label={t('dialogs.suggestKeeper')}
          checked={keeper}
          onChange={(checked) => apply({ duplicates: { ...useStore.getState().settings.duplicates, partialClipKeeper: checked } })}
        />
      </div>
    );
  }
  if (setting === 'selectionGesture') {
    return <Segmented label={t('dialogs.selectingSeveral')} options={SELECTION_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))} value={gesture} onChange={(value) => apply({ selectionGesture: value })} />;
  }
  // A value typed in Settings stays visible as its own choice.
  const values = CUTOFF_PRESETS.includes(cutoff) ? CUTOFF_PRESETS : [...CUTOFF_PRESETS, cutoff].sort((a, b) => a - b);
  return (
    <Segmented
      label={t('dialogs.singleThumbnailShorterThan')}
      options={values.map((secs) => ({ value: secs, label: secs === 0 ? t('dialogs.off') : t('dialogs.secondsShort', { secs }) }))}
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
  const t = useT();
  const slides = useMemo(
    () => releases.flatMap((release) => release.highlights.map((highlight) => ({ ...highlight, version: release.version }))),
    [releases],
  );
  const [rawIndex, setIndex] = useState(0);
  const index = Math.min(rawIndex, Math.max(0, slides.length - 1));
  const activeSlide = slides[index];
  const hasMultiple = slides.length > 1;

  // A new object per save, so saving again restarts the confirmation.
  const [saved, setSaved] = useState<{ setting: WhatsNewSetting } | null>(null);

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(null), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  useEffect(() => {
    if (!hasMultiple) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('[role="radiogroup"], input, textarea, select')) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setIndex((i) => Math.min(slides.length - 1, i + 1));
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasMultiple, slides.length]);

  if (!activeSlide) return null;

  const Icon = ICONS[activeSlide.icon];
  const { action, items, media, setting, settings } = activeSlide;
  const activeSettings = settings ?? (setting ? [setting] : []);
  const justSaved = saved !== null && activeSettings.includes(saved.setting);
  const isLast = index >= slides.length - 1;

  return (
    <ModalDialog
      open={true}
      onClose={onClose}
      ariaLabelledBy="whats-new-title"
      className="whats-new-modal"
      closeOnBackdrop={true}
      closeOnEscape={true}
      scopeId="whats-new"
    >
      <header className="whats-new-header">
        <div className="whats-new-header-titles">
          <span className="whats-new-version">{t('dialogs.whatsNewVersion', { version: activeSlide.version })}</span>
          <h2 id="whats-new-title">{t('dialogs.whatsNewTitle')}</h2>
        </div>
        <div className="whats-new-header-right">
          {hasMultiple && <span className="whats-new-step">{index + 1} / {slides.length}</span>}
          <button type="button" className="whats-new-close" onClick={onClose} title={t('app.closeWithEsc')} aria-label={t('app.close')}>
            <X size={18} />
          </button>
        </div>
      </header>

      <div className="whats-new-body">
        <div
          key={`${activeSlide.version}-${index}`}
          className={`whats-new-slide${media || items?.length ? '' : ' whats-new-slide-text-only'}`}
        >
          {items?.length ? (
            <div className="whats-new-roundup">
              <div className="whats-new-roundup-header">
                <h3>{activeSlide.title}</h3>
                {activeSlide.text && <p>{withKeyCaps(activeSlide.text)}</p>}
              </div>
              <ul className="whats-new-roundup-list">
                {items.map((item, itemIdx) => {
                  const ItemIcon = ICONS[item.icon];
                  const itemSettings = item.settings ?? (item.setting ? [item.setting] : []);
                  const itemSaved = saved !== null && itemSettings.includes(saved.setting);
                  const hasControls = itemSettings.length > 0 || Boolean(item.action);
                  return (
                    <li
                      key={`${item.title}-${itemIdx}`}
                      className={`whats-new-roundup-item${hasControls ? ' whats-new-roundup-item-full' : ''}`}
                    >
                      <span className={`whats-new-icon whats-new-icon-sm${itemSaved ? ' whats-new-icon-saved' : ''}`} aria-hidden="true">
                        {itemSaved ? <Check size={16} strokeWidth={2.4} /> : <ItemIcon size={16} strokeWidth={1.8} />}
                      </span>
                      <div className="whats-new-roundup-content">
                        <h4>{item.title}</h4>
                        <span className="whats-new-sr-only" role="status">{itemSaved ? t('dialogs.whatsNewSaved') : ''}</span>
                        <p>{withKeyCaps(item.text)}</p>
                        {hasControls && (
                          <div className="whats-new-roundup-controls">
                            {itemSettings.length > 0 && (
                              <div className="whats-new-settings-group">
                                {itemSettings.map((s) => (
                                  <InlineSetting key={s} setting={s} onSaved={() => setSaved({ setting: s })} />
                                ))}
                              </div>
                            )}
                            {item.action && (
                              <button type="button" className="whats-new-link" onClick={() => onOpenSettings(item.action!.settingsTab)}>
                                {item.action.label}
                                <ArrowRight size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <>
              {media && <HighlightMedia media={media} />}
              <div className="whats-new-slide-content">
                <div className="whats-new-slide-header">
                  {/* The confirmation takes the icon's place, so nothing in the slide moves. */}
                  <span className={`whats-new-icon${justSaved ? ' whats-new-icon-saved' : ''}`} aria-hidden="true">
                    {justSaved ? <Check size={18} strokeWidth={2.4} /> : <Icon size={18} strokeWidth={1.8} />}
                  </span>
                  <div className="whats-new-text">
                    <h3>{activeSlide.title}</h3>
                    <span className="whats-new-sr-only" role="status">{justSaved ? t('dialogs.whatsNewSaved') : ''}</span>
                    <p>{withKeyCaps(activeSlide.text)}</p>
                  </div>
                </div>
                {(activeSettings.length > 0 || action) && (
                  <div className="whats-new-slide-controls">
                    {activeSettings.length > 0 && (
                      <div className="whats-new-settings-group">
                        {activeSettings.map((item) => (
                          <InlineSetting key={item} setting={item} onSaved={() => setSaved({ setting: item })} />
                        ))}
                      </div>
                    )}
                    {action && (
                      <button type="button" className="whats-new-link" onClick={() => onOpenSettings(action.settingsTab)}>
                        {action.label}
                        <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <footer className="whats-new-footer">
        <button
          type="button"
          className="whats-new-link whats-new-link-quiet"
          onClick={() => void window.electronAPI?.openExternalUrl(`${PRODUCT.repository.url}/releases`).catch((err) => console.error('[whats-new] Failed to open release notes:', err))}
        >
          {t('dialogs.whatsNewFullReleaseNotes')}
          <ExternalLink size={13} aria-hidden="true" />
        </button>

        {hasMultiple && (
          <nav className="whats-new-dots" aria-label={t('dialogs.whatsNewHighlights')}>
            {slides.map((slide, i) => (
              <button
                key={`${slide.version}-${slide.title}-${i}`}
                type="button"
                aria-current={i === index ? 'step' : undefined}
                aria-label={`${i + 1}. ${slide.title}`}
                className={`whats-new-dot${i === index ? ' active' : ''}`}
                onClick={() => setIndex(i)}
              />
            ))}
          </nav>
        )}

        <div className="whats-new-nav">
          {hasMultiple && (
            <button
              type="button"
              className="whats-new-back"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              {t('dialogs.whatsNewBack')}
            </button>
          )}
          {isLast ? (
            <button type="button" className="whats-new-done" data-autofocus onClick={onClose}>{t('dialogs.whatsNewDone')}</button>
          ) : (
            <button
              type="button"
              className="whats-new-done whats-new-next"
              data-autofocus
              onClick={() => setIndex((i) => Math.min(slides.length - 1, i + 1))}
            >
              {t('dialogs.whatsNewNext')}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </footer>
    </ModalDialog>
  );
}
