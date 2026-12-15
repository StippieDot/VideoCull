import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import type { AppSettings } from '../../types';
import { DEFAULT_DUPLICATE_SETTINGS, KEEPER_RULE_LABELS } from '../../keybind-defaults';
import { SettingRow, SwitchRow } from '../SettingRow';
import { CODEC_FAMILY_INFO, DuplicateSection } from './shared';

interface DuplicatesTabProps {
  localSettings: AppSettings;
  codecListOpen: boolean;
  setCodecListOpen: React.Dispatch<React.SetStateAction<boolean>>;
  duplicateAdvancedOpen: boolean;
  setDuplicateAdvancedOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onDuplicateChange: (key: keyof AppSettings['duplicates'], val: unknown) => void;
  onDuplicatesPatch: (updater: (prev: AppSettings['duplicates']) => AppSettings['duplicates']) => void;
}

const isLowSimilarity = (mode: AppSettings['duplicates']['comparisonMode'], value: number) => (
  mode === 'visual' ? value < 90 : value < 80
);

type SimilarityThresholdKey = 'finalSimilarityThreshold' | 'phashSimilarityThreshold' | 'visualSimilarityThreshold';

const clampInt = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));

export default function DuplicatesTab({
  localSettings,
  codecListOpen,
  setCodecListOpen,
  duplicateAdvancedOpen,
  setDuplicateAdvancedOpen,
  onDuplicateChange,
  onDuplicatesPatch,
}: DuplicatesTabProps) {
  const ignoredDuplicatePairCount = localSettings.duplicates.ignoredDuplicatePairs?.length ?? 0;
  const [draftSimilarity, setDraftSimilarity] = useState<Partial<Record<SimilarityThresholdKey, string>>>({});
  const [draftWindow, setDraftWindow] = useState<Partial<Record<'customStartPercent' | 'customEndPercent', string>>>({});

  const renderSimilarityInput = (
    key: SimilarityThresholdKey,
    mode: AppSettings['duplicates']['comparisonMode'],
    label?: string,
  ) => {
    const value = localSettings.duplicates[key];
    const draft = draftSimilarity[key];
    const low = isLowSimilarity(mode, value);
    return (
      <input
        type="number"
        min="0"
        max="100"
        value={draft ?? String(value)}
        aria-label={label}
        aria-describedby={low ? 'duplicate-similarity-warning' : undefined}
        onChange={(e) => {
          const raw = e.target.value;
          setDraftSimilarity((prev) => ({ ...prev, [key]: raw }));
          if (raw.trim() === '') return;
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            onDuplicateChange(key, clampInt(parsed, 0, 100));
          }
        }}
        onBlur={() => {
          setDraftSimilarity((prev) => {
            if (!(key in prev)) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
        }}
        className={low ? 'number-input is-low' : 'number-input'}
      />
    );
  };

  const similarityWarning = (() => {
    const d = localSettings.duplicates;
    const checks: Array<[AppSettings['duplicates']['comparisonMode'], number]> = d.separateSimilarityThresholds
      ? [['phash', d.phashSimilarityThreshold], ['visual', d.visualSimilarityThreshold]]
      : [[d.comparisonMode, d.finalSimilarityThreshold]];
    const parts = checks
      .filter(([mode, value]) => isLowSimilarity(mode, value))
      .map(([mode]) => (mode === 'visual' ? 'visual below 90%' : 'pHash below 80%'));
    return parts.length > 0 ? `Unrelated videos start to match with ${parts.join(' and ')}.` : null;
  })();

  // SYNC NOTE: the conditions of nearMissVerificationEnabled in electron/pair-verifier.js.
  const nearMissUnavailableReason = localSettings.duplicates.sampleCount < 2
    ? 'Needs at least 2 samples.'
    : localSettings.duplicates.comparisonMode === 'phash' && localSettings.duplicates.phashFirstSampleOnly
      ? 'Not available with First sample scoring.'
      : null;

  const outlineCheckApplies = localSettings.duplicates.comparisonMode === 'visual';
  const outlineCheckOff = localSettings.duplicates.visualOutlineCheck === 'off';

  const sampleScoring = localSettings.duplicates.phashFirstSampleOnly
    ? 'first'
    : localSettings.duplicates.requireEverySample ? 'weakest' : 'average';

  const handleSampleScoringChange = (value: string) => {
    onDuplicatesPatch((prev) => ({
      ...prev,
      requireEverySample: value === 'weakest',
      phashFirstSampleOnly: value === 'first',
    }));
  };

  const moveInOrder = (field: 'keeperOrder' | 'codecOrder', index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    const currentOrder = localSettings.duplicates[field];
    if (nextIndex < 0 || nextIndex >= currentOrder.length) return;
    const nextOrder = [...currentOrder];
    [nextOrder[index], nextOrder[nextIndex]] = [nextOrder[nextIndex], nextOrder[index]];
    onDuplicateChange(field, nextOrder);
  };

  const rulesAboveCodec = localSettings.duplicates.keeperOrder.slice(0, localSettings.duplicates.keeperOrder.indexOf('codec'));
  const codecOutranked = rulesAboveCodec.some((rule) => rule === 'videoBitrate' || rule === 'size');

  const moveCodecAboveBitrateAndSize = () => {
    const rest = localSettings.duplicates.keeperOrder.filter((rule) => rule !== 'codec');
    const target = rest.findIndex((rule) => rule === 'videoBitrate' || rule === 'size');
    onDuplicateChange('keeperOrder', [...rest.slice(0, target), 'codec', ...rest.slice(target)]);
  };

  const resetKeeperOrder = () => {
    onDuplicateChange('keeperOrder', [...DEFAULT_DUPLICATE_SETTINGS.keeperOrder]);
    onDuplicateChange('codecOrder', [...DEFAULT_DUPLICATE_SETTINGS.codecOrder]);
  };

  return (
    <div className="settings-form duplicates-settings">
      <div className="settings-card">
        <SwitchRow
          label="Enable duplicate detection"
          help="Finds copies of the same video and suggests which one to keep. Nothing is deleted until you confirm it."
          checked={localSettings.duplicates.enabled}
          onChange={(checked) => onDuplicateChange('enabled', checked)}
        />
      </div>

      {localSettings.duplicates.enabled && (
        <>
          <DuplicateSection title="Searching">
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label="Run after each scan"
                help="Starts a duplicate search when a folder scan finishes."
                checked={localSettings.duplicates.runAfterScan}
                onChange={(checked) => onDuplicateChange('runAfterScan', checked)}
              />
              <SettingRow label="Videos to search" help="Every loaded video, or only the ones the current filters show.">
                {(id) => (
                  <select id={id} value={localSettings.duplicates.defaultScope} onChange={(e) => onDuplicateChange('defaultScope', e.target.value)}>
                    <option value="all">All loaded videos</option>
                    <option value="filtered">Current filtered view</option>
                  </select>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection title="Matching" note="How two videos are compared. Changes apply to the next search.">
            <div className="settings-card settings-card-grid">
              <SettingRow
                wide
                label="Comparison method"
                help="pHash is strict and rarely matches the wrong videos. Visual similarity is broader and also finds copies pHash misses."
              >
                {(id) => (
                  <select id={id} value={localSettings.duplicates.comparisonMode} onChange={(e) => onDuplicateChange('comparisonMode', e.target.value)}>
                    <option value="phash">pHash</option>
                    <option value="visual">Visual similarity</option>
                  </select>
                )}
              </SettingRow>
              <SettingRow
                label="Similarity"
                help="The lowest score two videos need to count as a match."
                details={similarityWarning && (
                  <span className="help-text duplicates-similarity-warning" id="duplicate-similarity-warning">{similarityWarning}</span>
                )}
              >
                {() => (
                  <>
                    {localSettings.duplicates.separateSimilarityThresholds ? (
                      <div className="duplicates-similarity-pair">
                        <span>pHash</span>
                        {renderSimilarityInput('phashSimilarityThreshold', 'phash', 'pHash similarity')}
                        <span>%</span>
                        <span>Visual</span>
                        {renderSimilarityInput('visualSimilarityThreshold', 'visual', 'Visual similarity')}
                        <span>%</span>
                      </div>
                    ) : (
                      <div className="flex-row duplicates-inline-value">
                        {renderSimilarityInput('finalSimilarityThreshold', localSettings.duplicates.comparisonMode, 'Similarity')}
                        <span>%</span>
                      </div>
                    )}
                    <label className="settings-inline-check">
                      <input type="checkbox" checked={localSettings.duplicates.separateSimilarityThresholds} onChange={(e) => onDuplicateChange('separateSimilarityThresholds', e.target.checked)} />
                      Separate value per method
                    </label>
                  </>
                )}
              </SettingRow>
              <SettingRow
                label="Outline check"
                help={!outlineCheckApplies
                  ? 'Used by Visual similarity. pHash already compares outlines.'
                  : 'Also compares the outlines in each frame, so clips filmed in the same place a moment earlier or later are not reported as copies.'}
                details={outlineCheckApplies && outlineCheckOff && (
                  <span className="help-text duplicates-similarity-warning duplicates-outline-warning">
                    Clips of the same scene at another moment can show up as duplicates.
                    <button className="btn-check-updates" type="button" onClick={() => onDuplicateChange('visualOutlineCheck', 75)}>
                      Use 75% (recommended)
                    </button>
                  </span>
                )}
              >
                {(id) => (
                  <select
                    id={id}
                    value={String(localSettings.duplicates.visualOutlineCheck)}
                    disabled={!outlineCheckApplies}
                    onChange={(e) => onDuplicateChange('visualOutlineCheck', e.target.value === 'off' ? 'off' : Number(e.target.value))}
                  >
                    <option value="off">Off</option>
                    {[70, 75, 80, 85, 90].map((limit) => (
                      <option key={limit} value={limit}>At least {limit}%{limit === 75 ? ' (recommended)' : ''}</option>
                    ))}
                  </select>
                )}
              </SettingRow>
              <SettingRow
                label="Samples per video"
                help={<>
                  {sampleScoring === 'weakest' && 'Strictest: a match is scored by its weakest sample.'}
                  {sampleScoring === 'average' && 'One differing frame, such as a trimmed intro, does not hide a match.'}
                  {sampleScoring === 'first' && 'Finds the most pHash matches, with more false positives. Visual similarity uses the average.'}
                </>}
              >
                {(id) => (
                  <>
                    <select id={id} value={localSettings.duplicates.sampleCount} onChange={(e) => onDuplicateChange('sampleCount', Number(e.target.value))}>
                      <option value={1}>1 sample</option>
                      <option value={2}>2 samples</option>
                      <option value={3}>3 samples</option>
                      <option value={4}>4 samples</option>
                      <option value={5}>5 samples</option>
                      <option value={7}>7 samples</option>
                      <option value={9}>9 samples</option>
                    </select>
                    <select
                      aria-label="Sample scoring"
                      value={sampleScoring}
                      disabled={localSettings.duplicates.sampleCount === 1}
                      onChange={(e) => handleSampleScoringChange(e.target.value)}
                    >
                      <option value="average">Average score</option>
                      <option value="weakest">Weakest sample</option>
                      <option value="first">First sample (pHash)</option>
                    </select>
                  </>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection title="Copies that differ" note="Also finds copies that were changed a little. Each of these can add matches; none removes one.">
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label="Ignore black bars"
                help="Matches copies, and the pictures of partial clips, that only differ by black bars above, below or beside the picture."
                checked={localSettings.duplicates.matchBlackBars}
                onChange={(checked) => onDuplicateChange('matchBlackBars', checked)}
              />
              <SwitchRow
                label="Compare flipped videos"
                help="Matches mirrored copies."
                checked={localSettings.duplicates.compareFlipped}
                onChange={(checked) => onDuplicateChange('compareFlipped', checked)}
              />
              <SwitchRow
                label="Match partly unreadable videos"
                help="Compares a damaged or cut-off copy on the samples that could be read, so it still matches the good file."
                checked={localSettings.duplicates.matchPartlyUnreadable}
                onChange={(checked) => onDuplicateChange('matchPartlyUnreadable', checked)}
              />
              <SettingRow
                label="Double-check near misses"
                help={nearMissUnavailableReason ?? 'Finds copies that start a moment earlier or later: pairs just below your similarity value are compared again with frames around each sample. A wider range finds more and reads more frames. Visual similarity uses at most 10 points.'}
              >
                {(id) => (
                  <select
                    id={id}
                    value={localSettings.duplicates.verifyNearMatches === 'off' ? 'off' : String(localSettings.duplicates.nearMissRange)}
                    disabled={nearMissUnavailableReason !== null}
                    onChange={(e) => onDuplicatesPatch((prev) => (
                      e.target.value === 'off'
                        ? { ...prev, verifyNearMatches: 'off' }
                        : { ...prev, verifyNearMatches: 'auto', nearMissRange: Number(e.target.value) as AppSettings['duplicates']['nearMissRange'] }
                    ))}
                  >
                    <option value="off">Off</option>
                    {[5, 10, 15, 20, 25, 30].map((range) => (
                      <option key={range} value={range}>Up to {range} points below</option>
                    ))}
                  </select>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection
            title="Partial clips"
            note="A separate search for videos that contain part of another video, such as an excerpt or a compilation. Start it with Find Partial Clips in the sidebar."
          >
            <div className="settings-card settings-card-grid">
              <SettingRow
                label="Find partial clips"
                help="Reads the sound of every video once, which takes about as long as reading the files, and keeps it for later searches."
              >
                {(id) => (
                  <select
                    id={id}
                    value={localSettings.duplicates.partialClips}
                    onChange={(e) => onDuplicateChange('partialClips', e.target.value === 'sound' ? 'sound' : 'off')}
                  >
                    <option value="off">Off</option>
                    <option value="sound">By sound</option>
                  </select>
                )}
              </SettingRow>
              {localSettings.duplicates.partialClips === 'sound' && (
                <>
                  <SettingRow label="Minimum shared part" help="Videos that only share an intro or outro are left out: the shared sound must cover at least this much of the shorter video, or five minutes. Lower finds shorter shared parts and checks more pairs.">
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="0" max="100" step="5" value={localSettings.duplicates.partialClipMinShare} onChange={(e) => onDuplicateChange('partialClipMinShare', Number(e.target.value))} className="number-input" />
                        <span>% of shorter video</span>
                      </div>
                    )}
                  </SettingRow>
                  <SettingRow label="Common sound limit" help="Sound found in more than this many videos, such as a channel jingle or a popular song, is not searched. Higher finds clips reused in many videos and checks more pairs.">
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="2" max="1000" value={localSettings.duplicates.partialClipCommonLimit} onChange={(e) => onDuplicateChange('partialClipCommonLimit', Number(e.target.value))} className="number-input" />
                        <span>videos</span>
                      </div>
                    )}
                  </SettingRow>
                  <SettingRow label="Intros and outros" help="Footage at the start or end of a video that the other video lacks, up to this long, is not reported as missing and does not stop a video counting as fully inside. It is never more than a tenth of the video, so short clips stay strict. Gaps of up to three seconds anywhere are always ignored: the search places matches that close to the real cut. Only changes how results are labelled, not what is found.">
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="0" max="120" value={localSettings.duplicates.partialClipEdgeSecs} onChange={(e) => onDuplicateChange('partialClipEdgeSecs', Number(e.target.value))} className="number-input" />
                        <span>seconds</span>
                      </div>
                    )}
                  </SettingRow>
                  <SwitchRow
                    label="Suggest a keeper (experimental)"
                    help="Each entry suggests a video to keep and selects for deletion the copies and the videos whose footage all lies inside it. Off shows the matches only."
                    checked={localSettings.duplicates.partialClipKeeper}
                    onChange={(checked) => onDuplicateChange('partialClipKeeper', checked)}
                  />
                </>
              )}
            </div>
          </DuplicateSection>

          <DuplicateSection title="Keeping and deleting" note="Which copy is suggested to keep. Changes update the current results right away.">
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label="Protect marked keep videos"
                help="Videos marked Keep are never suggested for deletion."
                checked={localSettings.duplicates.protectKeep}
                onChange={(checked) => onDuplicateChange('protectKeep', checked)}
              />
              <SwitchRow
                label="Protect skipped videos"
                help="Skipped videos are never suggested for deletion."
                checked={localSettings.duplicates.protectSkipped}
                onChange={(checked) => onDuplicateChange('protectSkipped', checked)}
              />
            </div>
            <div className="duplicates-keeper-order">
              <div className="duplicates-keeper-heading">
                <div>
                  <h4>Suggested keeper priority</h4>
                  <span className="help-text">Higher items decide first when choosing which duplicate to keep.</span>
                </div>
                <button type="button" className="duplicates-clear-btn" onClick={resetKeeperOrder}>
                  Reset
                </button>
              </div>
              <div className="duplicates-keeper-list">
                {localSettings.duplicates.keeperOrder.map((rule, index) => {
                  const label = KEEPER_RULE_LABELS[rule] ?? { title: rule, description: 'Custom rule.' };
                  return (
                    <div className="duplicates-keeper-item" key={rule}>
                      <div className="duplicates-keeper-row">
                        <span className="duplicates-keeper-rank">{index + 1}</span>
                        <span className="duplicates-keeper-copy">
                          <strong>{label.title}</strong>
                          <span>{label.description}</span>
                        </span>
                        <span className="duplicates-keeper-actions">
                          <button type="button" onClick={() => moveInOrder('keeperOrder', index, -1)} disabled={index === 0} aria-label={`Move ${label.title} up`}>
                            <ArrowUp size={14} />
                          </button>
                          <button type="button" onClick={() => moveInOrder('keeperOrder', index, 1)} disabled={index === localSettings.duplicates.keeperOrder.length - 1} aria-label={`Move ${label.title} down`}>
                            <ArrowDown size={14} />
                          </button>
                        </span>
                      </div>
                      {rule === 'codec' && (
                        <div className="duplicates-codec-panel">
                          <button
                            type="button"
                            className="duplicates-codec-toggle"
                            aria-expanded={codecListOpen}
                            onClick={() => setCodecListOpen((open) => !open)}
                          >
                            {codecListOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            Codec preference
                          </button>
                          {codecListOpen && (
                            <>
                              {codecOutranked && (
                                <div className="duplicates-keeper-hint" role="note">
                                  <span>Video bitrate or File size is ranked above Codec and nearly always differs between copies, so Codec rarely decides.</span>
                                  <button type="button" className="duplicates-clear-btn" onClick={moveCodecAboveBitrateAndSize}>
                                    Move Codec above them
                                  </button>
                                </div>
                              )}
                              <span className="help-text">
                                Higher decides first. Videos with the same codec, or one not listed here, tie and the next rule decides.
                              </span>
                              <div className="duplicates-keeper-list">
                                {localSettings.duplicates.codecOrder.map((family, codecIndex) => {
                                  const info = CODEC_FAMILY_INFO[family] ?? { title: family, description: '' };
                                  return (
                                    <div className="duplicates-keeper-row" key={family}>
                                      <span className="duplicates-keeper-rank">{codecIndex + 1}</span>
                                      <span className="duplicates-keeper-copy">
                                        <strong>{info.title}</strong>
                                        <span>{info.description}</span>
                                      </span>
                                      <span className="duplicates-keeper-actions">
                                        <button type="button" onClick={() => moveInOrder('codecOrder', codecIndex, -1)} disabled={codecIndex === 0} aria-label={`Move ${info.title} up`}>
                                          <ArrowUp size={14} />
                                        </button>
                                        <button type="button" onClick={() => moveInOrder('codecOrder', codecIndex, 1)} disabled={codecIndex === localSettings.duplicates.codecOrder.length - 1} aria-label={`Move ${info.title} down`}>
                                          <ArrowDown size={14} />
                                        </button>
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="settings-card">
              <SettingRow
                label="Ignored matches"
                help={`${ignoredDuplicatePairCount} ${ignoredDuplicatePairCount === 1 ? 'pair' : 'pairs'} marked Not a match ${ignoredDuplicatePairCount === 1 ? 'stays' : 'stay'} apart in later duplicate and partial clip searches.`}
              >
                {(id) => (
                  <button
                    id={id}
                    type="button"
                    className="duplicates-clear-btn"
                    disabled={ignoredDuplicatePairCount === 0}
                    onClick={() => onDuplicateChange('ignoredDuplicatePairs', [])}
                  >
                    Clear ignored matches
                  </button>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <section className="duplicates-section">
            <h3 className="settings-subsection-title">
              <button
                type="button"
                className="duplicates-advanced-toggle"
                aria-expanded={duplicateAdvancedOpen}
                onClick={() => setDuplicateAdvancedOpen((open) => !open)}
              >
                {duplicateAdvancedOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                Advanced
              </button>
            </h3>
            <span className="help-text">
              Sampling window, length differences, blank frames, retries and checkpoints. The defaults suit most libraries.
            </span>
            {duplicateAdvancedOpen && (
              <div className="settings-card settings-card-grid">
                <SettingRow label="Sampling window" help="Which part of each video is sampled. Move inward when repeated intros, outros or watermarks cause wrong matches.">
                  {(id) => (
                    <select id={id} value={localSettings.duplicates.samplingWindow} onChange={(e) => onDuplicateChange('samplingWindow', e.target.value)}>
                      <option value="even">Evenly spaced</option>
                      <option value="25-75">25-75% center</option>
                      <option value="20-80">20-80% center</option>
                      <option value="15-85">15-85% center</option>
                      <option value="custom">Custom window</option>
                    </select>
                  )}
                </SettingRow>
                <SettingRow label="Length difference" help="How much two videos may differ in length and still be compared.">
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="100" value={localSettings.duplicates.durationTolerancePercent} onChange={(e) => onDuplicateChange('durationTolerancePercent', Number(e.target.value))} className="number-input" />
                      <span>%</span>
                    </div>
                  )}
                </SettingRow>
                <SettingRow label="Max sampling duration" help="Samples only the first this many seconds of each video. 0 samples the whole video.">
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="86400" value={localSettings.duplicates.maxSamplingDuration} onChange={(e) => onDuplicateChange('maxSamplingDuration', Number(e.target.value))} className="number-input" />
                      <span>seconds</span>
                    </div>
                  )}
                </SettingRow>
                {localSettings.duplicates.samplingWindow === 'custom' && (
                  <SettingRow wide label="Custom sampling window" help="Skips repeated intros, outros or watermarks.">
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input
                          id={id}
                          type="number"
                          min="0"
                          max="95"
                          value={draftWindow.customStartPercent ?? String(localSettings.duplicates.customStartPercent)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setDraftWindow((prev) => {
                              const next = { ...prev, customStartPercent: raw };
                              delete next.customEndPercent;
                              return next;
                            });
                            if (raw.trim() === '') return;
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed)) return;
                            const nextStart = clampInt(parsed, 0, 95);
                            onDuplicatesPatch((prev) => ({
                              ...prev,
                              customStartPercent: nextStart,
                              customEndPercent: Math.max(prev.customEndPercent, nextStart + 5),
                            }));
                          }}
                          onBlur={() => {
                            setDraftWindow((prev) => {
                              if (!('customStartPercent' in prev)) return prev;
                              const next = { ...prev };
                              delete next.customStartPercent;
                              return next;
                            });
                          }}
                          className="number-input"
                        />
                        <span>% start</span>
                        <input
                          aria-label="Custom sampling window end"
                          type="number"
                          min="5"
                          max="100"
                          value={draftWindow.customEndPercent ?? String(localSettings.duplicates.customEndPercent)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setDraftWindow((prev) => ({ ...prev, customEndPercent: raw }));
                            if (raw.trim() === '') return;
                            const parsed = Number(raw);
                            if (!Number.isFinite(parsed)) return;
                            const nextEnd = clampInt(parsed, 5, 100);
                            onDuplicateChange('customEndPercent', nextEnd);
                          }}
                          onBlur={() => {
                            setDraftWindow((prev) => {
                              if (!('customEndPercent' in prev) && !('customStartPercent' in prev)) return prev;
                              return {};
                            });
                            onDuplicatesPatch((prev) => {
                              const nextEnd = clampInt(prev.customEndPercent, 5, 100);
                              const nextStart = Math.min(prev.customStartPercent, nextEnd - 5);
                              if (nextEnd === prev.customEndPercent && nextStart === prev.customStartPercent) {
                                return prev;
                              }
                              return {
                                ...prev,
                                customEndPercent: nextEnd,
                                customStartPercent: nextStart,
                              };
                            });
                          }}
                          className="number-input"
                        />
                        <span>% end</span>
                      </div>
                    )}
                  </SettingRow>
                )}
                <SwitchRow
                  label="Skip blank frames"
                  help="Ignores frames that are a single flat colour, such as a black screen or a fade, which would match any other blank frame."
                  checked={localSettings.duplicates.skipBlankFrames}
                  onChange={(checked) => onDuplicateChange('skipBlankFrames', checked)}
                />
                <SettingRow
                  label="Samples needed for a match"
                  help={localSettings.duplicates.phashFirstSampleOnly && localSettings.duplicates.comparisonMode === 'phash'
                    ? 'First sample scoring always decides on one sample.'
                    : 'How many samples must be compared before two videos can match. Fewer finds more and is less certain.'}
                >
                  {(id) => (
                    <select
                      id={id}
                      value={String(localSettings.duplicates.minComparedSamples)}
                      disabled={localSettings.duplicates.phashFirstSampleOnly && localSettings.duplicates.comparisonMode === 'phash'}
                      onChange={(e) => onDuplicateChange('minComparedSamples', e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
                    >
                      <option value="auto">Automatic</option>
                      {[1, 2, 3].filter((count) => count <= localSettings.duplicates.sampleCount).map((count) => (
                        <option key={count} value={count}>{count === 1 ? '1 sample' : `${count} samples`}</option>
                      ))}
                    </select>
                  )}
                </SettingRow>
                <SwitchRow
                  label="Retry failed fingerprints"
                  help="Reads videos that could not be read in an earlier search again."
                  checked={localSettings.duplicates.retryFailedFingerprintExtraction}
                  onChange={(checked) => onDuplicateChange('retryFailedFingerprintExtraction', checked)}
                />
                <SettingRow label="Checkpoint interval" help="How often a long search saves its progress, so a cancel or crash keeps it. 0 saves only at the end.">
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="60" value={localSettings.duplicates.checkpointIntervalMinutes} onChange={(e) => onDuplicateChange('checkpointIntervalMinutes', Number(e.target.value))} className="number-input" />
                      <span>minutes</span>
                    </div>
                  )}
                </SettingRow>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
