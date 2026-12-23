import { useMemo } from 'react';
import useStore from '../store';
import { visibleTags } from '../tags';
import type { TagDefinition, Video } from '../types';

const NO_TAGS: TagDefinition[] = [];

/** The tags to show for a video; none while tags are turned off. */
export default function useVideoTags(video: Video): TagDefinition[] {
  const enabled = useStore((s) => s.settings.features.tags);
  const vocabulary = useStore((s) => s.settings.tags);
  return useMemo(
    () => (enabled && video.tags?.length ? visibleTags(video, new Map(vocabulary.map((tag) => [tag.id, tag]))) : NO_TAGS),
    [enabled, video, vocabulary],
  );
}
