import { useMemo, useState } from 'react';
import { Plus, Settings2, Tag, X } from 'lucide-react';
import useStore from '../store';
import { countTags, MAX_TAG_NAME_LENGTH, UNTAGGED_FILTER } from '../tags';
import { formatNumber, useT } from '../i18n';
import './SidebarTags.css';

/** Tags in the sidebar: filter by them, create one, open the tag manager. Shown even before the first tag exists. */
export default function SidebarTags({ showFilter }: { showFilter: boolean }) {
  const t = useT();
  const vocabulary = useStore((s) => s.settings.tags);
  const setTagManagerOpen = useStore((s) => s.setTagManagerOpen);
  const [creating, setCreating] = useState(false);

  return (
    <section className="sidebar-section sidebar-tags" aria-label={t('tags.title')}>
      <div className="sidebar-tags-heading">
        <h3 className="sidebar-section-title"><Tag size={14} /> {t('tags.title')}</h3>
        <button
          type="button"
          className="filter-reset-btn"
          onClick={() => setCreating((value) => !value)}
          aria-expanded={creating}
          title={t('tags.createTag')}
          aria-label={t('tags.createTag')}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className="filter-reset-btn"
          onClick={() => setTagManagerOpen(true)}
          title={t('tags.manageTags')}
          aria-label={t('tags.manageTags')}
        >
          <Settings2 size={13} />
        </button>
      </div>
      {creating && <NewTagField onDone={() => setCreating(false)} />}
      {vocabulary.length === 0 && !creating && (
        <button type="button" className="sidebar-tags-first" onClick={() => setCreating(true)}>
          <Plus size={13} /> {t('tags.createFirstTag')}
        </button>
      )}
      {vocabulary.length > 0 && showFilter && <TagFilter />}
    </section>
  );
}

function NewTagField({ onDone }: { onDone: () => void }) {
  const t = useT();
  const createTag = useStore((s) => s.createTag);
  const [name, setName] = useState('');
  return (
    <input
      type="text"
      className="sidebar-tags-input"
      autoFocus
      value={name}
      maxLength={MAX_TAG_NAME_LENGTH}
      placeholder={t('tags.newTagPlaceholder')}
      aria-label={t('tags.newTagName')}
      onChange={(event) => setName(event.target.value)}
      onBlur={() => { if (!name.trim()) onDone(); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onDone();
        } else if (event.key === 'Enter' && name.trim()) {
          void createTag(name).then((tag) => { if (tag) onDone(); });
        }
      }}
    />
  );
}

function TagFilter() {
  const t = useT();
  const vocabulary = useStore((s) => s.settings.tags);
  const videos = useStore((s) => s.videos);
  const tagFilter = useStore((s) => s.tagFilter);
  const setTagFilter = useStore((s) => s.setTagFilter);
  const counts = useMemo(() => countTags(videos), [videos]);
  const untaggedCount = useMemo(() => videos.reduce((total, video) => total + (video.tags?.length ? 0 : 1), 0), [videos]);
  const untagged = tagFilter.includes(UNTAGGED_FILTER);

  const pill = (id: string, label: string, count: number, active: boolean, title: string, onClick: () => void, color?: string) => (
    <button key={id} type="button" className={`pill ${active ? 'pill-active' : ''}`} aria-pressed={active} onClick={onClick} title={title}>
      {color && <span className="tag-dot" style={{ background: color }} aria-hidden="true" />}
      <span className="pill-text">{label}</span>
      {active ? <X size={11} className="pill-clear-icon" /> : <span className="pill-count">{formatNumber(count)}</span>}
    </button>
  );

  return (
    <div className="filter-pills filter-pills-extra sidebar-tags-pills" role="group" aria-label={t('tags.filterGroupLabel')}>
      {vocabulary.map((tag) => {
        const active = tagFilter.includes(tag.id);
        return pill(
          tag.id, tag.name, counts.get(tag.id) ?? 0, active,
          active ? t('tags.stopFilteringByTag', { name: tag.name }) : t('tags.showOnlyTagged', { name: tag.name }),
          () => setTagFilter(active ? tagFilter.filter((id) => id !== tag.id) : [...tagFilter.filter((id) => id !== UNTAGGED_FILTER), tag.id]),
          tag.color,
        );
      })}
      {pill(
        UNTAGGED_FILTER, t('tags.untagged'), untaggedCount, untagged,
        untagged ? t('tags.stopFilteringUntagged') : t('tags.showOnlyUntagged'),
        () => setTagFilter(untagged ? [] : [UNTAGGED_FILTER]),
      )}
    </div>
  );
}
