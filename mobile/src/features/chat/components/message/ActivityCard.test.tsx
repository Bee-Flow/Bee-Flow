/** The activity card: one line (what is going on, then what was done) with the steps behind it. */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import type { ChatMessage, ToolActivity } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ActivityCard } from './ActivityCard';

const crop = (id: string, status: ToolActivity['status'] = 'done'): ToolActivity => ({ id, name: 'crop_image', status, args: { image: `img-${id}.png` }, result: { filename: `crop-${id}.png` } });
const read = (id: string): ToolActivity => ({ id, name: 'office_inspect', status: 'done', args: { file: { name: 'Budget.xlsx' }, view: 'cells' } });
const edit = (id: string, extra: Partial<ToolActivity> = {}): ToolActivity => ({ id, name: 'office_edit', status: 'done', args: { file: { name: 'Budget.xlsx' }, operations: [{ op: 'set_cells' }] }, ...extra });
const search = (id: string, extra: Partial<ToolActivity> = {}): ToolActivity => ({ id, name: 'agent_search', status: 'done', args: { query: 'q' }, effect: 'reads', ...extra });

const card = (tools: ToolActivity[], streaming = false): ChatMessage => ({ id: 'a', role: 'assistant', content: '', tools, streaming });

it('after the turn says what was done in a sentence, with the steps folded behind it', async () => {
    const sources = [{ title: 'One', url: 'https://one.example/a' }, { title: 'Two', url: 'https://two.example/b' }];
    await renderScreen(<ActivityCard message={card([search('1', { sources }), read('2'), read('3'), edit('4')])} />);
    expect(screen.getByText('Searched the web · 2 sources · read Budget.xlsx · changed Budget.xlsx')).toBeTruthy();
    expect(screen.queryByText('Searched the internet')).toBeNull();
    await fireEvent.press(screen.getByText('Searched the web · 2 sources · read Budget.xlsx · changed Budget.xlsx'));
    expect(screen.getByText('Searched the internet')).toBeTruthy();
    expect(screen.getByText('Read Budget.xlsx · 2 times')).toBeTruthy();
});

it('while the turn runs says which step is going on, also one the model is still writing', async () => {
    const writing: ToolActivity = { id: '2', name: 'create_word_document', status: 'running', preparing: true };
    await renderScreen(<ActivityCard message={card([search('1'), writing], true)} />);
    expect(screen.getByText('Making a Word document')).toBeTruthy();
    expect(screen.getByText('step 2')).toBeTruthy();
});

it('a call that was announced and never ran leaves no step when the turn has ended', async () => {
    const writing: ToolActivity = { id: '2', name: 'create_word_document', status: 'running', preparing: true };
    await renderScreen(<ActivityCard message={card([search('1'), read('3'), writing])} />);
    expect(screen.getByText('Searched the web · read Budget.xlsx')).toBeTruthy();
});

it('a failed look-up the answer did not need is no warning', async () => {
    const failedSearch = search('1', { failed: true, resultPreview: '{"error":"timeout"}' });
    await renderScreen(<ActivityCard message={card([failedSearch, read('3')])} />);
    expect(screen.queryByText(/not made|did not work|failed/)).toBeNull();
    expect(screen.getByText('Could not search the internet')).toBeTruthy();
});

it('a change that was not made is the warning, with which file', async () => {
    const failedEdit = edit('2', { args: { file: { name: 'Plan.xlsx' }, operations: [{ op: 'set_cells' }] }, failed: true, resultPreview: '{"error":"Say which sheet"}' });
    await renderScreen(<ActivityCard message={card([read('3'), failedEdit])} />);
    expect(screen.getByText('1 change not made · Could not change Plan.xlsx')).toBeTruthy();
});

it('folds nine finished crops into one line and opens to the steps', async () => {
    await renderScreen(<ActivityCard message={card(Array.from({ length: 9 }, (_, i) => crop(String(i))))} />);
    await fireEvent.press(screen.getByText('9 steps'));
    expect(screen.getByText('Cropped 9 images')).toBeTruthy();
    expect(screen.queryByText('Cropped an image')).toBeNull();
    await fireEvent.press(screen.getByText('Cropped 9 images'));
    expect(screen.getAllByText('Cropped an image')).toHaveLength(9);
});

it('keeps its own line for a step that did not finish', async () => {
    await renderScreen(<ActivityCard message={card([crop('1'), crop('2'), crop('3', 'error')])} />);
    await fireEvent.press(screen.getByText('2 steps'));
    expect(screen.getByText('Cropped 2 images')).toBeTruthy();
    expect(screen.getByText('Cropped an image')).toBeTruthy();
});

it('a step in a connected app says the app and what was done there', async () => {
    const list: ToolActivity = { id: '1', name: 'nextcloud_calendar_list_events', status: 'done', effect: 'reads' };
    const add: ToolActivity = { id: '2', name: 'nextcloud_deck_create_card', status: 'done', effect: 'writes' };
    await renderScreen(<ActivityCard message={card([list, add])} />);
    await fireEvent.press(screen.getByText('Looked in Nextcloud Calendar · worked in Nextcloud Deck'));
    expect(screen.getByText('Looked in Nextcloud Calendar')).toBeTruthy();
    expect(screen.getByText('Added to Nextcloud Deck')).toBeTruthy();
});
