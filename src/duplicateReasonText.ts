// The duplicate engine (electron/duplicates.js and its renderer mirror in
// src/keeperRanking.ts) reports match and keeper reasons as fixed English
// phrases, and stored results keep those phrases. Rather than change the
// stored format, the known phrases are translated here at display time;
// anything unrecognised (for example an error message) is shown as it is.

import { t } from './i18n';

/** A duplicate group's match reason, in the current language. */
export function translateDuplicateReason(reason: string): string {
  if (reason === 'Identical files') return t('reason.identicalFiles');
  const identical = /^Identical files and same content at (\d+) of (\d+) sampled moments$/.exec(reason);
  if (identical) {
    return t('reason.identicalAndSameContent', { matched: identical[1], total: identical[2] });
  }
  const same = /^Same content at (\d+) of (\d+) sampled moments$/.exec(reason);
  if (same) return t('reason.sameContent', { matched: same[1], total: same[2] });
  return reason;
}

const KEEPER_REASON_KEYS: Record<string, Parameters<typeof t>[0]> = {
  'has no audio track': 'reason.keeper.noAudio',
  'smaller picture inside black bars': 'reason.keeper.smallerPicture',
  'lower resolution': 'reason.keeper.lowerResolution',
  'lower bitrate': 'reason.keeper.lowerBitrate',
  'unknown frame rate': 'reason.keeper.unknownFrameRate',
  'smaller file': 'reason.keeper.smallerFile',
  'less preferred codec': 'reason.keeper.lessPreferredCodec',
  'no difference found; chosen by file name': 'reason.keeper.noDifference',
};

/** Why a copy was not the suggested keeper, in the current language. */
export function translateKeeperReason(reason: string): string {
  const key = KEEPER_REASON_KEYS[reason];
  if (key) return t(key);
  const unreadable = /^could not be read at (.+)$/.exec(reason);
  if (unreadable) {
    const positions = unreadable[1]
      .replace(/sample (\d+)/g, (_match, index: string) => t('reason.keeper.sample', { index }))
      .replace(/, /g, t('reason.keeper.positionSeparator'))
      .replace(' and ', t('reason.keeper.lastPositionSeparator'));
    return t('reason.keeper.unreadableAt', { positions });
  }
  const shorter = /^shorter by ([\d.]+) s$/.exec(reason);
  if (shorter) return t('reason.keeper.shorterBy', { seconds: shorter[1] });
  const fps = /^([\d.]+) fps instead of ([\d.]+)$/.exec(reason);
  if (fps) return t('reason.keeper.fpsInstead', { fps: fps[1], best: fps[2] });
  return reason;
}
