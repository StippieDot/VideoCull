import type { CompareSession, PartialClip, PartialClipSegment } from './types';

export interface CompareMatchSegment {
  timeA: number;
  timeB: number;
  lengthSecs: number;
  offsetBSecs: number;
  pictureState: PartialClipSegment['pictureState'];
}

export interface CompareSyncAlignment {
  initialTimeSecs: number;
  initialOffsetBSecs: number;
  segments: CompareMatchSegment[];
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Finds the best shared playback starting time and B offset between two videos from
 * detected Partial Clips pairs or multi-hop card offsets.
 */
export function findPartialClipSync(
  aId: string,
  bId: string,
  partialClips: PartialClip[] | null | undefined,
  syncOffsetsById?: CompareSession['syncOffsetsById'],
): CompareSyncAlignment | null {
  if (!aId || !bId || aId === bId) return null;

  const matches = (partialClips ?? []).filter(
    (clip) => (clip.aId === aId && clip.bId === bId) || (clip.aId === bId && clip.bId === aId),
  );

  if (matches.length > 0) {
    const segments: CompareMatchSegment[] = matches.flatMap((clip) => {
      const forward = clip.aId === aId;
      return clip.segments.map((seg) => {
        const timeA = roundTenth(forward ? seg.startA : seg.startB);
        const timeB = roundTenth(forward ? seg.startB : seg.startA);
        return {
          timeA,
          timeB,
          lengthSecs: seg.lengthSecs,
          offsetBSecs: roundTenth(timeB - timeA),
          pictureState: seg.pictureState,
        };
      });
    });

    segments.sort(
      (x, y) =>
        Number(y.pictureState === 'confirmed') - Number(x.pictureState === 'confirmed')
        || y.lengthSecs - x.lengthSecs,
    );

    const anchor = segments[0];
    if (anchor) {
      return {
        initialTimeSecs: Math.max(0, anchor.timeA),
        initialOffsetBSecs: anchor.offsetBSecs,
        segments,
      };
    }
  }

  const laneA = syncOffsetsById?.[aId];
  const laneB = syncOffsetsById?.[bId];
  if (laneA && laneB) {
    const offsetBSecs = roundTenth(laneB.offsetSecs - laneA.offsetSecs);
    const initialMaster = laneB.anchorMasterSecs ?? laneA.anchorMasterSecs;
    const initialTimeSecs = Math.max(0, roundTenth(initialMaster + laneA.offsetSecs));
    return {
      initialTimeSecs,
      initialOffsetBSecs: offsetBSecs,
      segments: [],
    };
  }

  return null;
}
