// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import SidebarTags from '../../../src/components/SidebarTags';
import TagBar from '../../../src/components/TagBar';
import TagManager from '../../../src/components/TagManager';
import TagPicker from '../../../src/components/TagPicker';
import useStore from '../../../src/store';
import { resetKeyScopes } from '../../../src/keyScope';
import type { TagDefinition } from '../../../src/types';
import { makeVideo } from '../../helpers/videoFactory';

const holiday: TagDefinition = { id: 'tag-1', name: 'Holiday', color: '#46a758' };
const family: TagDefinition = { id: 'tag-2', name: 'Family', color: '#0090ff' };
const names = (id: string) => useStore.getState().videosById[id]?.tags?.map((tag) => tag.name) ?? [];

function seed(tags: TagDefinition[], videoTags: Record<string, TagDefinition[]> = {}) {
  useStore.setState(useStore.getInitialState(), true);
  useStore.setState({ settings: { ...useStore.getState().settings, tags } });
  useStore.getState().setVideos(['a', 'b'].map((id) => makeVideo(id, { tags: videoTags[id] ?? [] })));
}

describe('tag controls', () => {
  beforeEach(() => {
    resetKeyScopes();
    Object.assign(window, { electronAPI: {
      saveConfig: vi.fn().mockResolvedValue(true),
      saveReviewState: vi.fn().mockResolvedValue(true),
    } });
  });

  test('the bar shows which tags the videos carry and a click changes them', () => {
    seed([holiday, family], { a: [holiday] });
    render(<TagBar videoIds={['a', 'b']} />);
    const chip = screen.getByRole('button', { name: /Holiday/ });
    expect(chip.getAttribute('aria-pressed')).toBe('mixed');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(names('b')).toEqual(['Holiday']);
  });

  test('typing part of a name and Enter picks the existing tag instead of creating one', async () => {
    seed([family, holiday]);
    render(<><TagBar videoIds={['a']} /><TagPicker /></>);
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    const field = screen.getByRole('combobox');
    expect(document.activeElement).toBe(field);

    fireEvent.change(field, { target: { value: 'hol' } });
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
    expect(names('a')).toEqual(['Holiday']);
    expect(useStore.getState().settings.tags).toHaveLength(2);

    // An empty field has nothing chosen: Enter closes it.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(names('a')).toEqual(['Holiday']);
  });

  test('an unknown name is created and added', async () => {
    seed([holiday]);
    render(<TagPicker />);
    act(() => useStore.getState().openTagPicker(['a', 'b']));
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'Archive' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(names('b')).toEqual(['Archive']));
  });

  test('the picker closes when its videos go away, so shortcuts are not left blocked', () => {
    seed([holiday]);
    render(<TagPicker />);
    act(() => useStore.getState().openTagPicker(['a']));
    act(() => useStore.getState().setVideos([]));
    expect(useStore.getState().tagPickerVideoIds).toBeNull();
  });

  test('the sidebar offers creating and managing before any tag exists', async () => {
    seed([]);
    render(<SidebarTags showFilter />);
    fireEvent.click(screen.getByRole('button', { name: 'Create your first tag' }));
    const field = screen.getByRole('textbox', { name: 'Name of the new tag' });
    fireEvent.change(field, { target: { value: 'Holiday' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('button', { name: /Holiday/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
    expect(useStore.getState().tagManagerOpen).toBe(true);
  });

  test('untagged and tags exclude each other in the filter', () => {
    seed([holiday], { a: [holiday] });
    render(<SidebarTags showFilter />);
    fireEvent.click(screen.getByRole('button', { name: /Untagged/ }));
    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['b']);
    fireEvent.click(screen.getByRole('button', { name: /Holiday/ }));
    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['a']);
  });

  test('choosing a colour saves once, when the picker closes', async () => {
    seed([holiday]);
    render(<TagManager />);
    act(() => useStore.getState().setTagManagerOpen(true));
    const input = screen.getByLabelText<HTMLInputElement>('Colour of Holiday');

    fireEvent.input(input, { target: { value: '#111111' } });
    fireEvent.input(input, { target: { value: '#222222' } });
    expect(input.value).toBe('#222222');
    expect(useStore.getState().settings.tags[0].color).toBe(holiday.color);

    fireEvent(input, new Event('change', { bubbles: true }));
    await waitFor(() => expect(useStore.getState().settings.tags[0].color).toBe('#222222'));
    expect(window.electronAPI?.saveConfig).toHaveBeenCalledTimes(1);
  });

  test('the manager reorders with the keyboard, and merges and deletes only after a second step', async () => {
    seed([holiday, family], { a: [family] });
    render(<TagManager />);
    act(() => useStore.getState().setTagManagerOpen(true));

    fireEvent.keyDown(screen.getByRole('button', { name: /^Move Holiday/ }), { key: 'ArrowDown' });
    await waitFor(() => expect(useStore.getState().settings.tags.map((tag) => tag.name)).toEqual(['Family', 'Holiday']));

    fireEvent.click(screen.getByRole('button', { name: 'Merge Family into another tag' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Merge' }).disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: holiday.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(names('a')).toEqual(['Holiday']));

    fireEvent.click(screen.getByRole('button', { name: 'Delete Holiday' }));
    expect(useStore.getState().settings.tags).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(names('a')).toEqual([]));
  });
});
