import { useMemo } from 'react';
import { Minus, Plus, Settings2 } from 'lucide-react';
import useStore from '../store';
import { formatKeybind } from '../keybinds';
import { countTags, quickTags, TAG_SLOT_COUNT, tagStateOf } from '../tags';
import { useT } from '../i18n';
import './TagBar.css';

// Clicking must not move focus here: a focused button takes Space and the letter keys away from Review and the grid.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

interface AddTagButtonProps {
  videoIds: string[];
  className?: string;
  label?: string;
}

/** Opens the tag picker next to itself, or closes it when it is open for the same videos. */
export function AddTagButton({ videoIds, className = '', label }: AddTagButtonProps) {
  const t = useT();
  const keyTag = useStore((s) => s.settings.keyTag);
  const title = t('tags.findOrCreateWithKeybind', { keybind: formatKeybind(keyTag) });
  return (
    <button
      type="button"
      className={className}
      data-tag-add
      onMouseDown={keepFocus}
      onClick={(event) => {
        event.stopPropagation();
        const { tagPickerVideoIds, openTagPicker, closeTagPicker } = useStore.getState();
        const isOpenHere = tagPickerVideoIds?.length === videoIds.length && tagPickerVideoIds.every((id, index) => id === videoIds[index]);
        if (isOpenHere) closeTagPicker();
        else openTagPicker(videoIds, event.currentTarget);
      }}
      title={title}
      aria-label={label ? undefined : t('tags.addTag')}
    >
      <Plus size={13} aria-hidden="true" />
      {label}
    </button>
  );
}

/** The tags of one or more videos as buttons: a click, or Shift and the tag's number, adds or removes a tag. */
export default function TagBar({ videoIds, className = '' }: { videoIds: string[]; className?: string }) {
  const t = useT();
  const vocabulary = useStore((s) => s.settings.tags);
  const videosById = useStore((s) => s.videosById);
  const toggleTag = useStore((s) => s.toggleTag);
  const setTagManagerOpen = useStore((s) => s.setTagManagerOpen);

  const counts = useMemo(() => countTags(videoIds.flatMap((id) => videosById[id] ?? [])), [videoIds, videosById]);
  const tags = quickTags(vocabulary, counts);

  return (
    <div className={`tag-bar ${className}`.trim()} role="group" aria-label={t('tags.title')}>
      {/* Only the tags scroll, so adding and managing stay in view. A mouse wheel scrolls down, not sideways, by itself. */}
      <div className="tag-bar-list" onWheel={(event) => { event.currentTarget.scrollLeft += event.deltaY; }}>
        {tags.map((tag) => {
          const state = tagStateOf(counts.get(tag.id), videoIds.length);
          const slot = vocabulary.indexOf(tag) + 1;
          const key = slot <= TAG_SLOT_COUNT ? t('tags.shiftSlotSuffix', { slot }) : '';
          return (
            <button
              key={tag.id}
              type="button"
              className={`tag-chip tag-chip-${state}`}
              style={{ '--tag-color': tag.color } as React.CSSProperties}
              aria-pressed={state === 'some' ? 'mixed' : state === 'all'}
              onMouseDown={keepFocus}
              onClick={() => toggleTag(videoIds, tag.id)}
              title={`${t(state === 'all' ? 'tags.removeTagTitle' : 'tags.addTagTitle', { name: tag.name })}${key}`}
            >
              {state === 'some'
                ? <Minus size={11} aria-hidden="true" />
                : <span className="tag-dot" style={{ background: tag.color }} aria-hidden="true" />}
              <span className="tag-chip-name">{tag.name}</span>
            </button>
          );
        })}
      </div>
      <AddTagButton videoIds={videoIds} className="tag-chip tag-chip-add" label={t('tags.tag')} />
      <button
        type="button"
        className="tag-bar-manage"
        onMouseDown={keepFocus}
        onClick={() => setTagManagerOpen(true)}
        title={t('tags.manageTags')}
        aria-label={t('tags.manageTags')}
      >
        <Settings2 size={14} />
      </button>
    </div>
  );
}
