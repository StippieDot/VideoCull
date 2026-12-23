import { useEffect, useMemo, useRef, useState } from 'react';
import { GripVertical, Merge, Plus, Trash2, X } from 'lucide-react';
import useStore from '../store';
import { countTags, findTagByName, MAX_TAG_NAME_LENGTH, TAG_SLOT_COUNT } from '../tags';
import type { TagDefinition } from '../types';
import ModalDialog from './ModalDialog';
import './Dialog.css';
import './TagManager.css';

/** Create, rename, recolour, order, merge and delete tags. Every change is saved at once. */
export default function TagManager() {
  const open = useStore((s) => s.tagManagerOpen);
  const setOpen = useStore((s) => s.setTagManagerOpen);
  const close = () => setOpen(false);

  return (
    <ModalDialog open={open} onClose={close} ariaLabelledBy="tag-manager-title" className="dialog-window tag-manager" scopeId="tag-manager">
      <div className="dialog-header">
        <h2 id="tag-manager-title">Manage tags</h2>
        <button type="button" className="dialog-close-btn" onClick={close} title="Close (Esc)" aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <TagManagerBody />
    </ModalDialog>
  );
}

function TagManagerBody() {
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
        <p className="tag-manager-hint">No tags yet. Name your first one above.</p>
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
                  title="Drag to reorder, or press the up and down arrow keys"
                  aria-label={`Move ${tag.name}, place ${index + 1} of ${tags.length}. Use the up and down arrow keys.`}
                >
                  <GripVertical size={14} />
                </button>
                <span className="tag-manager-slot" title={index < TAG_SLOT_COUNT ? `Shift+${index + 1} adds or removes this tag` : undefined}>
                  {index < TAG_SLOT_COUNT && <kbd>{index + 1}</kbd>}
                </span>
                <TagRow tag={tag} count={counts.get(tag.id) ?? 0} />
              </li>
            ))}
          </ul>
          <p className="tag-manager-hint">
            The first nine tags are always shown while tagging, and Shift+1 to Shift+9 add or remove them. Counts are for the open folders.
          </p>
        </>
      )}
    </div>
  );
}

function NewTagForm() {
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
        placeholder="New tag"
        aria-label="Name of the new tag"
        data-autofocus
        onChange={(event) => setName(event.target.value)}
      />
      <button type="submit" className="btn btn-accent tag-manager-btn" disabled={!name.trim() || exists}>
        <Plus size={14} /> Create
      </button>
      {exists && <span className="tag-manager-error" role="status">This tag already exists.</span>}
    </form>
  );
}

function TagColorInput({ tag }: { tag: TagDefinition }) {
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
      aria-label={`Colour of ${tag.name}`}
      onChange={(event) => setColor(event.target.value)}
    />
  );
}

function TagRow({ tag, count }: { tag: TagDefinition; count: number }) {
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
    <button type="button" className="btn btn-ghost tag-manager-btn" onClick={() => setStep('edit')}>Cancel</button>
  );

  if (step === 'delete') {
    return (
      <>
        <span className="tag-manager-question">Delete “{tag.name}” from all videos? This cannot be undone.</span>
        <button type="button" className="btn btn-danger tag-manager-btn" onClick={() => void deleteTag(tag.id)}>Delete</button>
        {cancel}
      </>
    );
  }
  if (step === 'merge') {
    return (
      <>
        <label className="tag-manager-question tag-manager-merge">
          <span>Replace “{tag.name}” by</span>
          <select value={intoId} onChange={(event) => setIntoId(event.target.value)}>
            <option value="" disabled>Choose a tag</option>
            {tags.filter((other) => other.id !== tag.id).map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-accent tag-manager-btn"
          disabled={!intoId}
          onClick={() => void mergeTag(tag.id, intoId)}
          title="Cannot be undone"
        >
          Merge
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
        aria-label={`Name of ${tag.name}`}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => void commitName()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <span className="tag-manager-count" title={`${count.toLocaleString()} ${count === 1 ? 'video' : 'videos'} in the open folders`}>
        {count.toLocaleString()}
      </span>
      <button
        type="button"
        className="tag-manager-icon-btn"
        onClick={() => setStep('merge')}
        disabled={tags.length < 2}
        title="Merge into another tag"
        aria-label={`Merge ${tag.name} into another tag`}
      >
        <Merge size={14} />
      </button>
      <button
        type="button"
        className="tag-manager-icon-btn"
        onClick={() => setStep('delete')}
        title="Delete this tag"
        aria-label={`Delete ${tag.name}`}
      >
        <Trash2 size={14} />
      </button>
    </>
  );
}
