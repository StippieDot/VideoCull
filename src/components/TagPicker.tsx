import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus } from 'lucide-react';
import useStore from '../store';
import { useKeyScope } from '../keyScope';
import { countTags, findTagByName, MAX_TAG_NAME_LENGTH, searchTags, tagStateOf } from '../tags';
import { formatNumber, useT } from '../i18n';
import './TagPicker.css';

const VIEWPORT_GUTTER = 8;
const ANCHOR_GAP = 6;

/** Finds or creates a tag for the videos the store names, in a small list next to where it was opened. */
export default function TagPicker() {
  const videoIds = useStore((s) => s.tagPickerVideoIds);
  const videosById = useStore((s) => s.videosById);
  const closeTagPicker = useStore((s) => s.closeTagPicker);
  const targets = useMemo(() => (videoIds ?? []).filter((id) => videosById[id]), [videoIds, videosById]);
  const isStale = videoIds !== null && targets.length === 0;

  // The videos can go away while it is open; left open but unseen, it would keep the shortcuts blocked.
  useEffect(() => {
    if (isStale) closeTagPicker();
  }, [closeTagPicker, isStale]);

  return targets.length > 0 ? <TagPickerPanel key={videoIds?.join()} targets={targets} /> : null;
}

function TagPickerPanel({ targets }: { targets: string[] }) {
  const t = useT();
  const anchor = useStore((s) => s.tagPickerAnchor);
  const vocabulary = useStore((s) => s.settings.tags);
  const videosById = useStore((s) => s.videosById);
  const close = useStore((s) => s.closeTagPicker);
  const toggleTag = useStore((s) => s.toggleTag);
  const setTagOnVideos = useStore((s) => s.setTagOnVideos);
  const createTag = useStore((s) => s.createTag);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  // -1: nothing chosen, so Enter on an empty field closes instead of adding whichever tag is first.
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useKeyScope('tag-picker', true);

  const counts = useMemo(() => countTags(targets.flatMap((id) => videosById[id] ?? [])), [targets, videosById]);
  const trimmed = query.trim();
  const shown = searchTags(vocabulary, trimmed);
  const canCreate = trimmed.length > 0 && !findTagByName(vocabulary, trimmed);
  const optionCount = shown.length + (canCreate ? 1 : 0);

  useLayoutEffect(() => {
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left = anchor?.left ?? (window.innerWidth - rect.width) / 2;
    const below = anchor ? anchor.bottom + ANCHOR_GAP : (window.innerHeight - rect.height) / 2;
    const fitsBelow = below + rect.height + VIEWPORT_GUTTER <= window.innerHeight;
    const top = anchor && !fitsBelow ? anchor.top - ANCHOR_GAP - rect.height : below;
    setPosition({
      left: Math.max(VIEWPORT_GUTTER, Math.min(left, window.innerWidth - rect.width - VIEWPORT_GUTTER)),
      top: Math.max(VIEWPORT_GUTTER, top),
    });
  }, [anchor, optionCount]);

  useEffect(() => {
    const opener = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      // The button that opened it closes it itself.
      if (target && (panelRef.current?.contains(target) || target.closest('[data-tag-add]'))) return;
      close();
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('resize', close);
    };
  }, [close]);

  const search = (value: string) => {
    setQuery(value);
    setActive(value.trim() ? 0 : -1);
  };

  const choose = async (index: number) => {
    const tag = shown[index];
    if (tag) {
      toggleTag(targets, tag.id);
    } else {
      const created = await createTag(trimmed);
      if (!created) return;
      setTagOnVideos(targets, created.id, true);
    }
    search('');
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab' || (event.key === 'Enter' && active < 0)) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active < optionCount) void choose(active);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && optionCount > 0) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? active + 1 : active < 0 ? optionCount - 1 : active - 1;
      const wrapped = (next + optionCount) % optionCount;
      setActive(wrapped);
      document.getElementById(`tag-option-${wrapped}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const optionProps = (index: number) => ({
    id: `tag-option-${index}`,
    role: 'option',
    'aria-selected': index === active,
    className: `tag-picker-row${index === active ? ' active' : ''}`,
    // Focus stays in the field.
    onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
    onMouseMove: () => setActive(index),
    onClick: () => void choose(index),
  });

  return createPortal(
    <div
      ref={panelRef}
      className="tag-picker"
      // Transparent until placed, not `visibility: hidden`: a hidden field cannot take focus.
      style={position ?? { left: 0, top: 0, opacity: 0 }}
      role="dialog"
      aria-label={targets.length === 1
        ? t('tags.forVideo', { filename: videosById[targets[0]]?.filename ?? '' })
        : t('tags.forVideos', { count: formatNumber(targets.length) })}
      onKeyDown={handleKeyDown}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        ref={inputRef}
        className="tag-picker-input"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="tag-picker-list"
        aria-activedescendant={active >= 0 ? `tag-option-${active}` : undefined}
        aria-label={t('tags.findOrCreate')}
        value={query}
        maxLength={MAX_TAG_NAME_LENGTH}
        placeholder={vocabulary.length === 0 ? t('tags.nameFirstTag') : t('tags.findOrCreate')}
        onChange={(event) => search(event.target.value)}
      />
      <div id="tag-picker-list" className="tag-picker-list" role="listbox" aria-label={t('tags.title')} aria-multiselectable="true">
        {shown.map((tag, index) => {
          const state = tagStateOf(counts.get(tag.id), targets.length);
          return (
            <div key={tag.id} {...optionProps(index)} aria-checked={state === 'some' ? 'mixed' : state === 'all'}>
              <span className={`tag-picker-check tag-picker-check-${state}`} aria-hidden="true">
                {state === 'all' && <Check size={12} />}
                {state === 'some' && <Minus size={12} />}
              </span>
              <span className="tag-dot" style={{ background: tag.color }} aria-hidden="true" />
              <span className="tag-picker-name">{tag.name}</span>
            </div>
          );
        })}
        {canCreate && (
          <div {...optionProps(shown.length)}>
            <Plus size={14} aria-hidden="true" />
            <span className="tag-picker-name">{t('tags.createNamed', { name: trimmed })}</span>
          </div>
        )}
      </div>
    </div>,
    // While the player is fullscreen, only what is inside it is drawn.
    document.fullscreenElement ?? document.body,
  );
}
