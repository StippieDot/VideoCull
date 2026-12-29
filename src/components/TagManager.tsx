import { useEffect, useMemo, useRef, useState } from 'react';
import { GripVertical, Merge, Plus, Trash2, X } from 'lucide-react';
import useStore from '../store';
import { countTags, findTagByName, MAX_TAG_NAME_LENGTH, TAG_SLOT_COUNT } from '../tags';
import type { TagDefinition } from '../types';
import ModalDialog from './ModalDialog';
import './Dialog.css';
import { formatNumber, useT } from '../i18n';
import './TagManager.css';

/** Create, rename, recolour, order, merge and delete tags. Every change is saved at once. */
export default function TagManager() {
  const t = useT();
  const open = useStore((s) => s.tagManagerOpen);
  const setOpen = useStore((s) => s.setTagManagerOpen);
  const close = () => setOpen(false);

  return (
    <ModalDialog open={open} onClose={close} ariaLabelledBy="tag-manager-title" className="dialog-window tag-manager" scopeId="tag-manager">
      <div className="dialog-header">
        <h2 id="tag-manager-title">{t('tags.manageTags')}</h2>
        <button type="button" className="dialog-close-btn" onClick={close} title={t('tags.closeWithEsc')} aria-label={t('tags.close')}>
          <X size={16} />
        </button>
      </div>
      <TagManagerBody />
    </ModalDialog>
  );
}

function TagManagerBody() {
  const t = useT();
  const tags = useStore((s) => s.settings.tags);
  const videos = useStore((s) => s.videos);
  const moveTag = useStore((s) => s.moveTag);
  const counts = useMemo(() => countTags(videos), [videos]);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

  const endDrag = () => {
    setDraggedId(null);
    setDropIndex(null);
  };

  return (
    <div className="tag-manager-body">
      <NewTagForm />
      {tags.length === 0 ? (
        <p className="tag-manager-hint">{t('tags.noTagsYet')}</p>
      ) : (
        <>
          <ul className="tag-manager-list">
            {tags.map((tag, index) => (
              <li
                key={tag.id}
                className={`tag-manager-row${draggedId === tag.id ? ' dragging' : ''}${draggedId && draggedId !== tag.id && dropIndex === index ? ' drop-target' : ''}`}
                onDragOver={(event) => {
                  if (!draggedId) return;
                  event.preventDefault();
                  setDropIndex(index);
                }}
                onDrop={(event) => {
                  if (!draggedId) return;
                  event.preventDefault();
                  if (draggedId !== tag.id) void moveTag(draggedId, index);
                  endDrag();
                }}
              >
                <button
                  type="button"
                  className="tag-manager-grip"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', tag.name);
                    setDraggedId(tag.id);
                  }}
                  onDragEnd={endDrag}
                  onKeyDown={(event) => {
                    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
                    const next = index + step;
                    if (step === 0) return;
                    event.preventDefault();
                    if (next >= 0 && next < tags.length) void moveTag(tag.id, next);
                  }}
                  title={t('tags.dragToReorder')}
                  aria-label={t('tags.moveTag', { name: tag.name, place: index + 1, total: tags.length })}
                >
                  <GripVertical size={14} />
                </button>
                <span className="tag-manager-slot" title={index < TAG_SLOT_COUNT ? t('tags.shiftSlotHint', { slot: index + 1 }) : undefined}>
                  {index < TAG_SLOT_COUNT && <kbd>{index + 1}</kbd>}
                </span>
                <TagRow tag={tag} count={counts.get(tag.id) ?? 0} />
              </li>
            ))}
          </ul>
          <p className="tag-manager-hint">
            {t('tags.firstNineHint')}
          </p>
        </>
      )}
    </div>
  );
}

function NewTagForm() {
  const t = useT();
  const vocabulary = useStore((s) => s.settings.tags);
  const createTag = useStore((s) => s.createTag);
  const [name, setName] = useState('');
  const exists = Boolean(name.trim() && findTagByName(vocabulary, name));

  return (
    <form
      className="tag-manager-new"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || exists) return;
        void createTag(name).then((tag) => { if (tag) setName(''); });
      }}
    >
      <input
        type="text"
        className="tag-manager-name"
        value={name}
        maxLength={MAX_TAG_NAME_LENGTH}
        placeholder={t('tags.newTag')}
        aria-label={t('tags.newTagName')}
        data-autofocus
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="btn btn-accent tag-manager-btn" disabled={!name.trim() || exists}>
        <Plus size={14} /> {t('tags.create')}
      </button>
      {exists && <span className="tag-manager-error" role="status">{t('tags.alreadyExists')}</span>}
    </form>
  );
}

function TagColorInput({ tag }: { tag: TagDefinition }) {
  const t = useT();
  const updateTag = useStore((s) => s.updateTag);
  const [color, setColor] = useState(tag.color);
  const inputRef = useRef<HTMLInputElement>(null);

  // React's onChange fires for every step while dragging in the colour picker. The native change event
  // comes once, when the picker closes, so only the chosen colour is saved.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const save = async () => {
      if (input.value !== tag.color && !await updateTag(tag.id, { color: input.value })) setColor(tag.color);
    };
    const onCommit = () => void save();
    input.addEventListener('change', onCommit);
    return () => input.removeEventListener('change', onCommit);
  }, [tag.id, tag.color, updateTag]);

  return (
    <input
      ref={inputRef}
      type="color"
      className="tag-manager-color"
      value={color}
      aria-label={t('tags.colourOf', { name: tag.name })}
      onChange={(event) => setColor(event.target.value)}
    />
  );
}

function TagRow({ tag, count }: { tag: TagDefinition; count: number }) {
  const t = useT();
  const tags = useStore((s) => s.settings.tags);
  const updateTag = useStore((s) => s.updateTag);
  const deleteTag = useStore((s) => s.deleteTag);
  const mergeTag = useStore((s) => s.mergeTag);
  const [name, setName] = useState(tag.name);
  const [step, setStep] = useState<'edit' | 'delete' | 'merge'>('edit');
  const [intoId, setIntoId] = useState('');

  const commitName = async () => {
    const trimmed = name.trim();
    if (trimmed === tag.name) return;
    if (!trimmed || !await updateTag(tag.id, { name: trimmed })) setName(tag.name);
  };
  const cancel = (
    <button type="button" className="btn btn-ghost tag-manager-btn" onClick={() => setStep('edit')}>{t('tags.cancel')}</button>
  );

  if (step === 'delete') {
    return (
      <>
        <span className="tag-manager-question">{t('tags.deleteTagQuestion', { name: tag.name })}</span>
        <button type="button" className="btn btn-danger tag-manager-btn" onClick={() => void deleteTag(tag.id)}>{t('tags.delete')}</button>
        {cancel}
      </>
    );
  }
  if (step === 'merge') {
    return (
      <>
        <label className="tag-manager-question tag-manager-merge">
          <span>{t('tags.replaceTagBy', { name: tag.name })}</span>
          <select value={intoId} onChange={(event) => setIntoId(event.target.value)}>
            <option value="" disabled>{t('tags.chooseTag')}</option>
            {tags.filter((other) => other.id !== tag.id).map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-accent tag-manager-btn"
          disabled={!intoId}
          onClick={() => void mergeTag(tag.id, intoId)}
          title={t('tags.cannotUndo')}
        >
          {t('tags.merge')}
        </button>
        {cancel}
      </>
    );
  }
  return (
    <>
      <TagColorInput tag={tag} />
      <input
        type="text"
        className="tag-manager-name"
        value={name}
        maxLength={MAX_TAG_NAME_LENGTH}
        aria-label={t('tags.nameOf', { name: tag.name })}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void commitName()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span
        className="tag-manager-count"
        title={t(count === 1 ? 'tags.countInOpenFoldersOne' : 'tags.countInOpenFoldersOther', { count: formatNumber(count) })}
      >
        {formatNumber(count)}
      </span>
      <button
        type="button"
        className="tag-manager-icon-btn"
        onClick={() => setStep('merge')}
        disabled={tags.length < 2}
        title={t('tags.mergeIntoAnother')}
        aria-label={t('tags.mergeNamedIntoAnother', { name: tag.name })}
      >
        <Merge size={14} />
      </button>
      <button
        type="button"
        className="tag-manager-icon-btn"
        onClick={() => setStep('delete')}
        title={t('tags.deleteThisTag')}
        aria-label={t('tags.deleteNamed', { name: tag.name })}
      >
        <Trash2 size={14} />
      </button>
    </>
  );
}
