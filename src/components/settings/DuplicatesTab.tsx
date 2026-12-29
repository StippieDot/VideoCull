import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import type { AppSettings } from '../../types';
import { DEFAULT_DUPLICATE_SETTINGS, KEEPER_RULE_LABELS } from '../../keybind-defaults';
import { useT, type MessageKey } from '../../i18n';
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
  const t = useT();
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
      .map(([mode]) => t(mode === 'visual' ? 'settings.duplicates.similarityWarningVisual' : 'settings.duplicates.similarityWarningPhash'));
    return parts.length > 0
      ? t('settings.duplicates.similarityWarning', { parts: parts.join(t('settings.duplicates.similarityWarningJoiner')) })
      : null;
  })();

  // SYNC NOTE: the conditions of nearMissVerificationEnabled in electron/pair-verifier.js.
  const nearMissUnavailableReason = localSettings.duplicates.sampleCount < 2
    ? t('settings.duplicates.nearMissNeedsSamples')
    : localSettings.duplicates.comparisonMode === 'phash' && localSettings.duplicates.phashFirstSampleOnly
      ? t('settings.duplicates.nearMissFirstSample')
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
          label={t('settings.duplicates.enable')}
          help={t('settings.duplicates.enableHelp')}
          checked={localSettings.duplicates.enabled}
          onChange={(checked) => onDuplicateChange('enabled', checked)}
        />
      </div>

      {localSettings.duplicates.enabled && (
        <>
          <DuplicateSection title={t('settings.duplicates.searching')}>
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label={t('settings.duplicates.runAfterScan')}
                help={t('settings.duplicates.runAfterScanHelp')}
                checked={localSettings.duplicates.runAfterScan}
                onChange={(checked) => onDuplicateChange('runAfterScan', checked)}
              />
              <SettingRow label={t('settings.duplicates.videosToSearch')} help={t('settings.duplicates.videosToSearchHelp')}>
                {(id) => (
                  <select id={id} value={localSettings.duplicates.defaultScope} onChange={(e) => onDuplicateChange('defaultScope', e.target.value)}>
                    <option value="all">{t('settings.duplicates.scopeAll')}</option>
                    <option value="filtered">{t('settings.duplicates.scopeFiltered')}</option>
                  </select>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection title={t('settings.duplicates.matching')} note={t('settings.duplicates.matchingNote')}>
            <div className="settings-card settings-card-grid">
              <SettingRow
                wide
                label={t('settings.duplicates.comparisonMethod')}
                help={t('settings.duplicates.comparisonMethodHelp')}
              >
                {(id) => (
                  <select id={id} value={localSettings.duplicates.comparisonMode} onChange={(e) => onDuplicateChange('comparisonMode', e.target.value)}>
                    <option value="phash">{t('settings.duplicates.methodPhash')}</option>
                    <option value="visual">{t('settings.duplicates.methodVisual')}</option>
                  </select>
                )}
              </SettingRow>
              <SettingRow
                label={t('settings.duplicates.similarity')}
                help={t('settings.duplicates.similarityHelp')}
                details={similarityWarning && (
                  <span className="help-text duplicates-similarity-warning" id="duplicate-similarity-warning">{similarityWarning}</span>
                )}
              >
                {() => (
                  <>
                    {localSettings.duplicates.separateSimilarityThresholds ? (
                      <div className="duplicates-similarity-pair">
                        <span>{t('settings.duplicates.methodPhash')}</span>
                        {renderSimilarityInput('phashSimilarityThreshold', 'phash', t('settings.duplicates.phashSimilarityLabel'))}
                        <span>%</span>
                        <span>{t('settings.duplicates.visualShort')}</span>
                        {renderSimilarityInput('visualSimilarityThreshold', 'visual', t('settings.duplicates.methodVisual'))}
                        <span>%</span>
                      </div>
                    ) : (
                      <div className="flex-row duplicates-inline-value">
                        {renderSimilarityInput('finalSimilarityThreshold', localSettings.duplicates.comparisonMode, t('settings.duplicates.similarity'))}
                        <span>%</span>
                      </div>
                    )}
                    <label className="settings-inline-check">
                      <input type="checkbox" checked={localSettings.duplicates.separateSimilarityThresholds} onChange={(e) => onDuplicateChange('separateSimilarityThresholds', e.target.checked)} />
                      {t('settings.duplicates.separatePerMethod')}
                    </label>
                  </>
                )}
              </SettingRow>
              <SettingRow
                label={t('settings.duplicates.outlineCheck')}
                help={t(!outlineCheckApplies
                  ? 'settings.duplicates.outlineCheckHelpPhash'
                  : 'settings.duplicates.outlineCheckHelp')}
                details={outlineCheckApplies && outlineCheckOff && (
                  <span className="help-text duplicates-similarity-warning duplicates-outline-warning">
                    {t('settings.duplicates.outlineCheckWarning')}
                    <button className="btn-check-updates" type="button" onClick={() => onDuplicateChange('visualOutlineCheck', 75)}>
                      {t('settings.duplicates.useRecommended75')}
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
                    <option value="off">{t('settings.duplicates.off')}</option>
                    {[70, 75, 80, 85, 90].map((limit) => (
                      <option key={limit} value={limit}>{t(limit === 75 ? 'settings.duplicates.atLeastPercentRecommended' : 'settings.duplicates.atLeastPercent', { percent: limit })}</option>
                    ))}
                  </select>
                )}
              </SettingRow>
              <SettingRow
                label={t('settings.duplicates.samplesPerVideo')}
                help={<>
                  {sampleScoring === 'weakest' && t('settings.duplicates.sampleScoringHelpWeakest')}
                  {sampleScoring === 'average' && t('settings.duplicates.sampleScoringHelpAverage')}
                  {sampleScoring === 'first' && t('settings.duplicates.sampleScoringHelpFirst')}
                </>}
              >
                {(id) => (
                  <>
                    <select id={id} value={localSettings.duplicates.sampleCount} onChange={(e) => onDuplicateChange('sampleCount', Number(e.target.value))}>
                      <option value={1}>{t('settings.duplicates.sampleCountOne', { count: 1 })}</option>
                      <option value={2}>{t('settings.duplicates.sampleCountOther', { count: 2 })}</option>
                      <option value={3}>{t('settings.duplicates.sampleCountOther', { count: 3 })}</option>
                      <option value={4}>{t('settings.duplicates.sampleCountOther', { count: 4 })}</option>
                      <option value={5}>{t('settings.duplicates.sampleCountOther', { count: 5 })}</option>
                      <option value={7}>{t('settings.duplicates.sampleCountOther', { count: 7 })}</option>
                      <option value={9}>{t('settings.duplicates.sampleCountOther', { count: 9 })}</option>
                    </select>
                    <select
                      aria-label={t('settings.duplicates.sampleScoring')}
                      value={sampleScoring}
                      disabled={localSettings.duplicates.sampleCount === 1}
                      onChange={(e) => handleSampleScoringChange(e.target.value)}
                    >
                      <option value="average">{t('settings.duplicates.scoringAverage')}</option>
                      <option value="weakest">{t('settings.duplicates.scoringWeakest')}</option>
                      <option value="first">{t('settings.duplicates.scoringFirst')}</option>
                    </select>
                  </>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection title={t('settings.duplicates.copiesThatDiffer')} note={t('settings.duplicates.copiesThatDifferNote')}>
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label={t('settings.duplicates.ignoreBlackBars')}
                help={t('settings.duplicates.ignoreBlackBarsHelp')}
                checked={localSettings.duplicates.matchBlackBars}
                onChange={(checked) => onDuplicateChange('matchBlackBars', checked)}
              />
              <SwitchRow
                label={t('settings.duplicates.compareFlipped')}
                help={t('settings.duplicates.compareFlippedHelp')}
                checked={localSettings.duplicates.compareFlipped}
                onChange={(checked) => onDuplicateChange('compareFlipped', checked)}
              />
              <SwitchRow
                label={t('settings.duplicates.matchPartlyUnreadable')}
                help={t('settings.duplicates.matchPartlyUnreadableHelp')}
                checked={localSettings.duplicates.matchPartlyUnreadable}
                onChange={(checked) => onDuplicateChange('matchPartlyUnreadable', checked)}
              />
              <SettingRow
                label={t('settings.duplicates.doubleCheckNearMisses')}
                help={nearMissUnavailableReason ?? t('settings.duplicates.doubleCheckNearMissesHelp')}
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
                    <option value="off">{t('settings.duplicates.off')}</option>
                    {[5, 10, 15, 20, 25, 30].map((range) => (
                      <option key={range} value={range}>{t('settings.duplicates.upToPointsBelow', { count: range })}</option>
                    ))}
                  </select>
                )}
              </SettingRow>
            </div>
          </DuplicateSection>

          <DuplicateSection
            title={t('settings.duplicates.partialClips')}
            note={t('settings.duplicates.partialClipsNote')}
          >
            <div className="settings-card settings-card-grid">
              <SettingRow
                label={t('settings.duplicates.findPartialClips')}
                help={t('settings.duplicates.findPartialClipsHelp')}
              >
                {(id) => (
                  <select
                    id={id}
                    value={localSettings.duplicates.partialClips}
                    onChange={(e) => onDuplicateChange('partialClips', e.target.value === 'sound' ? 'sound' : 'off')}
                  >
                    <option value="off">{t('settings.duplicates.off')}</option>
                    <option value="sound">{t('settings.duplicates.bySound')}</option>
                  </select>
                )}
              </SettingRow>
              {localSettings.duplicates.partialClips === 'sound' && (
                <>
                  <SettingRow label={t('settings.duplicates.minimumSharedPart')} help={t('settings.duplicates.minimumSharedPartHelp')}>
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="0" max="100" step="5" value={localSettings.duplicates.partialClipMinShare} onChange={(e) => onDuplicateChange('partialClipMinShare', Number(e.target.value))} className="number-input" />
                        <span>{t('settings.duplicates.percentOfShorterVideo')}</span>
                      </div>
                    )}
                  </SettingRow>
                  <SettingRow label={t('settings.duplicates.commonSoundLimit')} help={t('settings.duplicates.commonSoundLimitHelp')}>
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="2" max="1000" value={localSettings.duplicates.partialClipCommonLimit} onChange={(e) => onDuplicateChange('partialClipCommonLimit', Number(e.target.value))} className="number-input" />
                        <span>{t('settings.unit.videos')}</span>
                      </div>
                    )}
                  </SettingRow>
                  <SettingRow label={t('settings.duplicates.introsAndOutros')} help={t('settings.duplicates.introsAndOutrosHelp')}>
                    {(id) => (
                      <div className="flex-row duplicates-inline-value">
                        <input id={id} type="number" min="0" max="120" value={localSettings.duplicates.partialClipEdgeSecs} onChange={(e) => onDuplicateChange('partialClipEdgeSecs', Number(e.target.value))} className="number-input" />
                        <span>{t('settings.unit.seconds')}</span>
                      </div>
                    )}
                  </SettingRow>
                  <SwitchRow
                    label={t('settings.duplicates.suggestKeeperExperimental')}
                    help={t('settings.duplicates.suggestKeeperHelp')}
                    checked={localSettings.duplicates.partialClipKeeper}
                    onChange={(checked) => onDuplicateChange('partialClipKeeper', checked)}
                  />
                </>
              )}
            </div>
          </DuplicateSection>

          <DuplicateSection title={t('settings.duplicates.keepingAndDeleting')} note={t('settings.duplicates.keepingAndDeletingNote')}>
            <div className="settings-card settings-card-grid">
              <SwitchRow
                label={t('settings.duplicates.protectKeep')}
                help={t('settings.duplicates.protectKeepHelp')}
                checked={localSettings.duplicates.protectKeep}
                onChange={(checked) => onDuplicateChange('protectKeep', checked)}
              />
              <SwitchRow
                label={t('settings.duplicates.protectSkipped')}
                help={t('settings.duplicates.protectSkippedHelp')}
                checked={localSettings.duplicates.protectSkipped}
                onChange={(checked) => onDuplicateChange('protectSkipped', checked)}
              />
            </div>
            <div className="duplicates-keeper-order">
              <div className="duplicates-keeper-heading">
                <div>
                  <h4>{t('settings.duplicates.keeperPriority')}</h4>
                  <span className="help-text">{t('settings.duplicates.keeperPriorityHelp')}</span>
                </div>
                <button type="button" className="duplicates-clear-btn" onClick={resetKeeperOrder}>
                  {t('settings.duplicates.reset')}
                </button>
              </div>
              <div className="duplicates-keeper-list">
                {localSettings.duplicates.keeperOrder.map((rule, index) => {
                  const label = KEEPER_RULE_LABELS[rule] ?? { title: rule, description: t('settings.duplicates.customRule') };
                  return (
                    <div className="duplicates-keeper-item" key={rule}>
                      <div className="duplicates-keeper-row">
                        <span className="duplicates-keeper-rank">{index + 1}</span>
                        <span className="duplicates-keeper-copy">
                          <strong>{label.title}</strong>
                          <span>{label.description}</span>
                        </span>
                        <span className="duplicates-keeper-actions">
                          <button type="button" onClick={() => moveInOrder('keeperOrder', index, -1)} disabled={index === 0} aria-label={t('settings.duplicates.moveUp', { title: label.title })}>
                            <ArrowUp size={14} />
                          </button>
                          <button type="button" onClick={() => moveInOrder('keeperOrder', index, 1)} disabled={index === localSettings.duplicates.keeperOrder.length - 1} aria-label={t('settings.duplicates.moveDown', { title: label.title })}>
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
                            {t('settings.duplicates.codecPreference')}
                          </button>
                          {codecListOpen && (
                            <>
                              {codecOutranked && (
                                <div className="duplicates-keeper-hint" role="note">
                                  <span>{t('settings.duplicates.codecOutrankedHint')}</span>
                                  <button type="button" className="duplicates-clear-btn" onClick={moveCodecAboveBitrateAndSize}>
                                    {t('settings.duplicates.moveCodecAbove')}
                                  </button>
                                </div>
                              )}
                              <span className="help-text">
                                {t('settings.duplicates.codecPreferenceHelp')}
                              </span>
                              <div className="duplicates-keeper-list">
                                {localSettings.duplicates.codecOrder.map((family, codecIndex) => {
                                  const info: { title: string; descriptionKey?: MessageKey } = CODEC_FAMILY_INFO[family] ?? { title: family };
                                  return (
                                    <div className="duplicates-keeper-row" key={family}>
                                      <span className="duplicates-keeper-rank">{codecIndex + 1}</span>
                                      <span className="duplicates-keeper-copy">
                                        <strong>{info.title}</strong>
                                        <span>{info.descriptionKey ? t(info.descriptionKey) : ''}</span>
                                      </span>
                                      <span className="duplicates-keeper-actions">
                                        <button type="button" onClick={() => moveInOrder('codecOrder', codecIndex, -1)} disabled={codecIndex === 0} aria-label={t('settings.duplicates.moveUp', { title: info.title })}>
                                          <ArrowUp size={14} />
                                        </button>
                                        <button type="button" onClick={() => moveInOrder('codecOrder', codecIndex, 1)} disabled={codecIndex === localSettings.duplicates.codecOrder.length - 1} aria-label={t('settings.duplicates.moveDown', { title: info.title })}>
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
                label={t('settings.duplicates.ignoredMatches')}
                help={t(ignoredDuplicatePairCount === 1 ? 'settings.duplicates.ignoredMatchesHelpOne' : 'settings.duplicates.ignoredMatchesHelpOther', { count: ignoredDuplicatePairCount })}
              >
                {(id) => (
                  <button
                    id={id}
                    type="button"
                    className="duplicates-clear-btn"
                    disabled={ignoredDuplicatePairCount === 0}
                    onClick={() => onDuplicateChange('ignoredDuplicatePairs', [])}
                  >
                    {t('settings.duplicates.clearIgnoredMatches')}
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
                {t('settings.duplicates.advanced')}
              </button>
            </h3>
            <span className="help-text">
              {t('settings.duplicates.advancedNote')}
            </span>
            {duplicateAdvancedOpen && (
              <div className="settings-card settings-card-grid">
                <SettingRow label={t('settings.duplicates.samplingWindow')} help={t('settings.duplicates.samplingWindowHelp')}>
                  {(id) => (
                    <select id={id} value={localSettings.duplicates.samplingWindow} onChange={(e) => onDuplicateChange('samplingWindow', e.target.value)}>
                      <option value="even">{t('settings.duplicates.samplingEven')}</option>
                      <option value="25-75">{t('settings.duplicates.samplingCenter', { range: '25-75' })}</option>
                      <option value="20-80">{t('settings.duplicates.samplingCenter', { range: '20-80' })}</option>
                      <option value="15-85">{t('settings.duplicates.samplingCenter', { range: '15-85' })}</option>
                      <option value="custom">{t('settings.duplicates.samplingCustom')}</option>
                    </select>
                  )}
                </SettingRow>
                <SettingRow label={t('settings.duplicates.lengthDifference')} help={t('settings.duplicates.lengthDifferenceHelp')}>
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="100" value={localSettings.duplicates.durationTolerancePercent} onChange={(e) => onDuplicateChange('durationTolerancePercent', Number(e.target.value))} className="number-input" />
                      <span>%</span>
                    </div>
                  )}
                </SettingRow>
                <SettingRow label={t('settings.duplicates.maxSamplingDuration')} help={t('settings.duplicates.maxSamplingDurationHelp')}>
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="86400" value={localSettings.duplicates.maxSamplingDuration} onChange={(e) => onDuplicateChange('maxSamplingDuration', Number(e.target.value))} className="number-input" />
                      <span>{t('settings.unit.seconds')}</span>
                    </div>
                  )}
                </SettingRow>
                {localSettings.duplicates.samplingWindow === 'custom' && (
                  <SettingRow wide label={t('settings.duplicates.customSamplingWindow')} help={t('settings.duplicates.customSamplingWindowHelp')}>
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
                        <span>{t('settings.duplicates.percentStart')}</span>
                        <input
                          aria-label={t('settings.duplicates.customSamplingWindowEnd')}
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
                        <span>{t('settings.duplicates.percentEnd')}</span>
                      </div>
                    )}
                  </SettingRow>
                )}
                <SwitchRow
                  label={t('settings.duplicates.skipBlankFrames')}
                  help={t('settings.duplicates.skipBlankFramesHelp')}
                  checked={localSettings.duplicates.skipBlankFrames}
                  onChange={(checked) => onDuplicateChange('skipBlankFrames', checked)}
                />
                <SettingRow
                  label={t('settings.duplicates.samplesNeeded')}
                  help={t(localSettings.duplicates.phashFirstSampleOnly && localSettings.duplicates.comparisonMode === 'phash'
                    ? 'settings.duplicates.samplesNeededHelpFirst'
                    : 'settings.duplicates.samplesNeededHelp')}
                >
                  {(id) => (
                    <select
                      id={id}
                      value={String(localSettings.duplicates.minComparedSamples)}
                      disabled={localSettings.duplicates.phashFirstSampleOnly && localSettings.duplicates.comparisonMode === 'phash'}
                      onChange={(e) => onDuplicateChange('minComparedSamples', e.target.value === 'auto' ? 'auto' : Number(e.target.value))}
                    >
                      <option value="auto">{t('settings.duplicates.automatic')}</option>
                      {[1, 2, 3].filter((count) => count <= localSettings.duplicates.sampleCount).map((count) => (
                        <option key={count} value={count}>{t(count === 1 ? 'settings.duplicates.sampleCountOne' : 'settings.duplicates.sampleCountOther', { count })}</option>
                      ))}
                    </select>
                  )}
                </SettingRow>
                <SwitchRow
                  label={t('settings.duplicates.retryFailed')}
                  help={t('settings.duplicates.retryFailedHelp')}
                  checked={localSettings.duplicates.retryFailedFingerprintExtraction}
                  onChange={(checked) => onDuplicateChange('retryFailedFingerprintExtraction', checked)}
                />
                <SettingRow label={t('settings.duplicates.checkpointInterval')} help={t('settings.duplicates.checkpointIntervalHelp')}>
                  {(id) => (
                    <div className="flex-row duplicates-inline-value">
                      <input id={id} type="number" min="0" max="60" value={localSettings.duplicates.checkpointIntervalMinutes} onChange={(e) => onDuplicateChange('checkpointIntervalMinutes', Number(e.target.value))} className="number-input" />
                      <span>{t('settings.unit.minutes')}</span>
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
