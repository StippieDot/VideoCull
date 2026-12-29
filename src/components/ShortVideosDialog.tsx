import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import useStore, { runWithUndoAction } from '../store';
import { selectShortVideosForDelete } from '../short-videos';
import { formatSize } from '../utils';
import { SettingRow } from './SettingRow';
import './Dialog.css';
import './SettingsModal.css';
import './ShortVideosDialog.css';
import { formatNumber, t, useT } from '../i18n';
import type { MessageKey } from '../i18n';

const DEFAULT_THRESHOLD_SECS = '10';

const PRESETS: Array<{ labelKey: MessageKey; secs: number }> = [
  { labelKey: 'shortVideos.preset5s', secs: 5 },
  { labelKey: 'shortVideos.preset10s', secs: 10 },
  { labelKey: 'shortVideos.preset30s', secs: 30 },
  { labelKey: 'shortVideos.preset1min', secs: 60 },
  { labelKey: 'shortVideos.preset5min', secs: 300 },
];

/** A maximum-duration filter is the length the person was already looking at, so start from it. */
function initialThreshold(): string {
  const max = useStore.getState().maxDurationFilter;
  return max !== null && Number.isFinite(max) && max > 0 ? String(Math.round(max * 10) / 10) : DEFAULT_THRESHOLD_SECS;
}

const videos = (n: number) => t(n === 1 ? 'shortVideos.videosOne' : 'shortVideos.videosOther', { count: formatNumber(n) });

export default function ShortVideosDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const filteredVideos = useStore((s) => s.filteredVideos);
  const setVideoStatusesBatch = useStore((s) => s.setVideoStatusesBatch);
  const pushToast = useStore((s) => s.pushToast);
  const [text, setText] = useState(initialThreshold);
  const threshold = text.trim() === '' ? Number.NaN : Number(text);
  const thresholdValid = Number.isFinite(threshold) && threshold > 0;
  const selection = useMemo(() => selectShortVideosForDelete(filteredVideos, threshold), [filteredVideos, threshold]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.shiftKey) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const apply = () => {
    // The view can change while the dialog is open, so the choice is made again from what is shown now.
    const { eligible } = selectShortVideosForDelete(useStore.getState().filteredVideos, threshold);
    if (eligible.length === 0) return;
    const undo = runWithUndoAction(() => setVideoStatusesBatch(eligible.map((video) => video.id), 'delete'));
    pushToast({
      title: t('shortVideos.markedTitle'),
      detail: t('shortVideos.markedDetail', { videos: videos(eligible.length), threshold }),
      kind: 'success',
      dedupeKey: `short-videos:${threshold}:${eligible.length}`,
      ...undo,
    });
    onClose();
  };

  // Lets the person look at the videos first: the length becomes the Duration filter, and the sidebar
  // button reopens this dialog from that same length.
  const showFirst = () => {
    useStore.getState().setDurationFilterRange(0, threshold);
    onClose();
  };

  const { protectedCounts: left } = selection;
  const leftAlone = ([
    ['shortVideos.leftAlreadyDelete', left.alreadyDelete],
    ['shortVideos.leftKeep', left.keep],
    ['shortVideos.leftSkipped', left.skipped],
    ['shortVideos.leftRated', left.rated],
    ['shortVideos.leftFavorited', left.favorite],
    ['shortVideos.leftBookmarked', left.bookmarked],
    ['shortVideos.leftUnknownLength', selection.unknownDuration],
  ] as Array<[MessageKey, number]>)
    .filter(([, n]) => n > 0)
    .map(([labelKey, n]) => t('shortVideos.leftAloneItem', { count: formatNumber(n), label: t(labelKey) }));

  const hasVideos = thresholdValid && selection.eligible.length > 0;

  return (
    <div className="dialog-overlay short-videos-overlay" onClick={onClose}>
      <div
        className="dialog-window short-videos-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="short-videos-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog-header">
          <h2 id="short-videos-title">{t('shortVideos.title')}</h2>
          <button className="dialog-close-btn" onClick={onClose} title={t('shortVideos.closeTitle')} aria-label={t('shortVideos.close')}>
            <X size={20} />
          </button>
        </div>

        <div className="short-videos-body">
          <div className="settings-card">
            <SettingRow
              label={t('shortVideos.shorterThan')}
              help={t('shortVideos.shorterThanHelp')}
              details={
                <>
                  {!thresholdValid && <span className="help-text">{t('shortVideos.enterLength')}</span>}
                  <div className="short-videos-presets" role="group" aria-label={t('shortVideos.commonLengths')}>
                    {PRESETS.map(({ labelKey, secs }) => (
                      <button
                        key={secs}
                        type="button"
                        className="short-videos-preset"
                        aria-pressed={threshold === secs}
                        onClick={() => setText(String(secs))}
                      >
                        {t(labelKey)}
                      </button>
                    ))}
                  </div>
                </>
              }
            >
              {(id) => (
                <div className="flex-row">
                  <input
                    id={id}
                    type="number"
                    min="0"
                    step="any"
                    autoFocus
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') apply(); }}
                    aria-invalid={!thresholdValid}
                  />
                  <span>{t('shortVideos.seconds')}</span>
                </div>
              )}
            </SettingRow>

            <SettingRow
              label={t('shortVideos.willBeMarked')}
              help={t('shortVideos.willBeMarkedHelp')}
              details={hasVideos && (
                <button type="button" className="short-videos-link" onClick={showFirst}>{t('shortVideos.showFirst')}</button>
              )}
            >
              {() => (
                <span className="short-videos-value" aria-live="polite">
                  {hasVideos ? t('shortVideos.eligibleSummary', { videos: videos(selection.eligible.length), size: formatSize(selection.eligibleBytes) }) : t('shortVideos.none')}
                </span>
              )}
            </SettingRow>

            {thresholdValid && leftAlone.length > 0 && (
              <SettingRow label={t('shortVideos.leftAlone')} help={leftAlone.join(t('shortVideos.leftAloneSeparator'))}>
                {() => null}
              </SettingRow>
            )}
          </div>
        </div>

        <div className="settings-footer">
          <button className="btn-cancel" onClick={onClose}>{t('shortVideos.cancel')}</button>
          <button className="btn-save" disabled={selection.eligible.length === 0} onClick={apply}>
            {selection.eligible.length > 0 ? t('shortVideos.markVideosCount', { videos: videos(selection.eligible.length) }) : t('shortVideos.markVideos')}
          </button>
        </div>
      </div>
    </div>
  );
}
