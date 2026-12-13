import { DEFAULT_DUPLICATE_SETTINGS } from './keybind-defaults';
import type { DuplicateGroup, Video } from './types';
import { resolutionTier } from './utils';

export function finiteNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function resolutionDisplayTier(video: Pick<Video, 'width' | 'height'>): number {
  return resolutionTier(video.width, video.height);
}

export function resolutionSortValue(video: Video) {
  const width = finiteNumber(video.width);
  const height = finiteNumber(video.height);
  return {
    tier: resolutionDisplayTier(video),
    pixels: width * height,
    longestEdge: Math.max(width, height),
    shortestEdge: Math.min(width, height),
  };
}

// The renderer copy of the keeper ranking exists for instant re-computation when settings change.
// ffprobe names other than the family keys in codecOrder. SYNC NOTE: mirrors electron/duplicate-utils.js.
const CODEC_ALIASES: Record<string, string> = { h265: 'hevc', wmv1: 'vc1', wmv2: 'vc1', wmv3: 'vc1' };

function codecPreferenceScore(video: Video, codecOrder: string[]): number {
  const name = (video.videoCodec ?? '').toLowerCase();
  const index = codecOrder.indexOf(CODEC_ALIASES[name] ?? name);
  return index === -1 ? 0 : codecOrder.length - index;
}

export type UnreadableSamples = Record<string, Array<{ index: number; percent: number | null }>>;
export type PictureSizes = Record<string, { width: number; height: number }>;

function hasProbedMetadata(video: Video): boolean {
  return video.metadataVersion != null && !video.metadataFailedAt;
}

function confirmedUnreadablePositions(videos: Video[], unreadableSamples: UnreadableSamples = {}) {
  const result = new Map<string, Array<{ index: number; percent: number | null }>>();
  for (const video of videos) {
    const own = unreadableSamples[video.id];
    if (!own) continue;
    const confirmed = own.filter((sample) => videos.some((other) => {
      const otherUnreadable = unreadableSamples[other.id];
      return other.id !== video.id && otherUnreadable && !otherUnreadable.some((item) => item.index === sample.index);
    }));
    if (confirmed.length > 0) result.set(video.id, confirmed);
  }
  return result;
}

function formatPositions(samples: Array<{ index: number; percent: number | null }>): string {
  const labels = samples.map((sample) => (sample.percent == null ? `sample ${sample.index + 1}` : `${sample.percent} %`));
  return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0] ?? '';
}

export type KeeperRanking = { keeper: Video; rule: string; tieBreak: boolean; reasons: Record<string, string> };

// Higher is better for every rule.
function keeperRuleScore(video: Video, rule: string, codecOrder: string[], health: Map<string, unknown[]>, pictureSizes: PictureSizes = {}): number {
  if (rule === 'health') return -(health.get(video.id)?.length ?? 0);
  // Unknown metadata ties with the best, so an unprobed video is never demoted for missing sound.
  if (rule === 'audio') return !hasProbedMetadata(video) || video.audioCodec ? 1 : 0;
  // Extra black around a picture is not more picture: a member with bars counts with the picture inside them.
  if (rule === 'resolution') return resolutionDisplayTier({ ...video, ...pictureSizes[video.id] });
  if (rule === 'videoBitrate') return finiteNumber(video.videoBitrate ?? video.totalBitrate);
  if (rule === 'duration') return finiteNumber(video.durationSecs);
  if (rule === 'fps') return finiteNumber(video.fps);
  if (rule === 'size') return finiteNumber(video.sizeBytes);
  if (rule === 'codec') return codecPreferenceScore(video, codecOrder);
  return 0;
}

const KEEPER_DURATION_MARGIN_SECS = 2;
const KEEPER_DURATION_MARGIN_SHARE = 0.01;

// SYNC NOTE: KEEPER_RESOLUTION_MARGIN_SHARE in electron/duplicate-utils.js.
export const KEEPER_RESOLUTION_MARGIN_SHARE = 0.04;

function keeperRuleMargin(rule: string, videos: Video[], best = 0): number {
  if (rule === 'resolution') return best * KEEPER_RESOLUTION_MARGIN_SHARE;
  if (rule !== 'duration') return 0;
  const longest = Math.max(0, ...videos.map((video) => finiteNumber(video.durationSecs)));
  return Math.max(KEEPER_DURATION_MARGIN_SECS, longest * KEEPER_DURATION_MARGIN_SHARE);
}

const KEEPER_TIE_BREAK_RULES = new Set(['size', 'codec', 'path']);

function formatSeconds(seconds: number): string {
  return seconds >= 10 ? String(Math.round(seconds)) : String(Math.round(seconds * 10) / 10);
}

function keeperReason(rule: string, video: Video, best: number, codecOrder: string[], health: Map<string, Array<{ index: number; percent: number | null }>>, pictureSizes: PictureSizes = {}): string {
  const score = keeperRuleScore(video, rule, codecOrder, health, pictureSizes);
  if (rule === 'health') return `could not be read at ${formatPositions(health.get(video.id) ?? [])}`;
  if (rule === 'audio') return 'has no audio track';
  if (rule === 'resolution') return pictureSizes[video.id] ? 'smaller picture inside black bars' : 'lower resolution';
  if (rule === 'videoBitrate') return 'lower bitrate';
  if (rule === 'duration') return `shorter by ${formatSeconds(best - score)} s`;
  if (rule === 'fps') return score > 0 ? `${score} fps instead of ${best}` : 'unknown frame rate';
  if (rule === 'size') return 'smaller file';
  if (rule === 'codec') return 'less preferred codec';
  return 'no difference found; chosen by file name';
}

// SYNC NOTE: This function mirrors rankKeeperCandidates in electron/duplicate-utils.js; the parity
// test in tests/src/store.test.ts runs both on the same groups.
export function rankKeeperCandidates(videos: Video[], order: string[], codecOrder: string[], unreadableSamples: UnreadableSamples = {}, pictureSizes: PictureSizes = {}): KeeperRanking | null {
  if (videos.length === 0) return null;
  const health = confirmedUnreadablePositions(videos, unreadableSamples);
  let candidates = [...videos];
  const reasons: Record<string, string> = {};
  let rule = 'path';
  for (const current of order) {
    if (candidates.length < 2) break;
    const scores = new Map(candidates.map((video) => [video.id, keeperRuleScore(video, current, codecOrder, health, pictureSizes)]));
    const best = Math.max(...scores.values());
    const margin = keeperRuleMargin(current, videos, best);
    const kept = candidates.filter((video) => (scores.get(video.id) ?? 0) >= best - margin);
    for (const video of candidates) {
      if (!kept.includes(video)) reasons[video.id] = keeperReason(current, video, best, codecOrder, health, pictureSizes);
    }
    if (kept.length === 1) rule = current;
    candidates = kept;
  }
  candidates.sort((a, b) => String(a.path ?? '').localeCompare(String(b.path ?? '')));
  for (const video of candidates.slice(1)) reasons[video.id] = keeperReason('path', video, 0, codecOrder, health);
  return { keeper: candidates[0]!, rule, tieBreak: KEEPER_TIE_BREAK_RULES.has(rule), reasons };
}

export function chooseSuggestedKeeperId(
  videos: Video[],
  order: string[],
  codecOrder: string[] = DEFAULT_DUPLICATE_SETTINGS.codecOrder,
  unreadableSamples: UnreadableSamples = {},
  pictureSizes: PictureSizes = {},
): string | null {
  return rankKeeperCandidates(videos, order, codecOrder, unreadableSamples, pictureSizes)?.keeper.id ?? null;
}

export function applyKeeperOrderToGroups(groups: DuplicateGroup[], videos: Video[], order: string[], codecOrder: string[] = DEFAULT_DUPLICATE_SETTINGS.codecOrder): DuplicateGroup[] {
  if (groups.length === 0) return groups;
  const videosById = new Map(videos.map((video) => [video.id, video]));
  return groups.map((group) => {
    const groupVideos = group.videoIds
      .map((videoId) => videosById.get(videoId))
      .filter((video): video is Video => Boolean(video));
    const manualSuggestedKeeperId = group.manualSuggestedKeeperId && group.videoIds.includes(group.manualSuggestedKeeperId)
      ? group.manualSuggestedKeeperId
      : null;
    const ranking = rankKeeperCandidates(groupVideos, order, codecOrder, group.unreadableSamples, group.pictureSizes);
    return {
      ...group,
      manualSuggestedKeeperId,
      suggestedKeeperId: manualSuggestedKeeperId ?? ranking?.keeper.id ?? null,
      keeperRule: ranking?.rule,
      keeperTieBreak: ranking?.tieBreak,
      keeperReasons: ranking?.reasons,
    };
  });
}
