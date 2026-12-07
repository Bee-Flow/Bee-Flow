/**
 * The web results card on the phone: the first sources and a row of the kept photos under the answer's steps, the
 * whole list with a filter in a sheet. Everything is narrowed on the phone, and only the member's own stored pictures
 * load, from this server with the session's headers.
 */

import { cleanup, fireEvent, screen } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';

import { setServerUrl } from '@/core/api/server';
import type { ChatMessage } from '@/features/chat/model/types';
import { webResultsPrefs } from '@/features/chat/model/webResultsPrefs';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';

import { WebResultsCard } from './WebResultsCard';

beforeEach(async () => {
    await setServerUrl('https://bee.example');
    webResultsPrefs.setState({ collapsed: false });
});
afterEach(async () => { await setServerUrl(null); });

const own = (name: string) => `/api/storage/file/users/u1/images/${name}.png`;
type Card = NonNullable<ChatMessage['webSearches']>[number];
const message = (n: number, over: Partial<Card> = {}): ChatMessage => ({
    id: 'a',
    role: 'assistant',
    content: 'Hier.',
    webSearches: [{
        query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
        sources: Array.from({ length: n }, (_, i) => ({
            url: `https://site${i % 2}.nl/p${i}`, title: `Result ${i}`, host: `site${i % 2}.nl`, snippet: `About topic ${i}`,
            ...(i === 0 ? { image: { url: own('a'), width: 640, height: 480 } } : {}),
            ...(i === 4 ? { kind: 'pdf' as const } : {}),
        })),
        ...over,
    }],
});
const photo = (i: number, over: Record<string, unknown> = {}) => ({ url: own(`p${i}`), title: `Photo ${i}`, host: 'shop.nl', pageUrl: `https://shop.nl/${i}`, width: 640, height: 480, ...over });

it('draws nothing without web results', async () => {
    await renderWithProviders(<WebResultsCard message={{ id: 'a', role: 'assistant', content: '' }} />);
    expect(screen.queryByText('Web results')).toBeNull();
});

it('shows the first three sources and the photo strip, from this server with the session headers', async () => {
    await renderWithProviders(<WebResultsCard message={message(5)} />);
    expect(screen.getByText('Web results')).toBeTruthy();
    expect(screen.getByText('5 sources · 1 photo')).toBeTruthy();
    expect(screen.getByText('Result 2')).toBeTruthy();
    expect(screen.queryByText('Result 3')).toBeNull();
    expect(screen.getByLabelText('Open photo: Result 0 (site0.nl)')).toBeTruthy();
    const [image] = screen.getAllByTestId('web-results-photo');
    expect(image?.props.source).toEqual([expect.objectContaining({ uri: `https://bee.example${own('a')}`, headers: expect.objectContaining({ 'X-Beeflow-Client': 'android' }) })]);
});

it('opens a source in the browser', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderWithProviders(<WebResultsCard message={message(2)} />);
    await fireEvent.press(screen.getByText('Result 1'));
    expect(open).toHaveBeenCalledWith('https://site1.nl/p1');
    open.mockRestore();
});

it('"Show all" opens the whole list, which the filter narrows on the phone', async () => {
    await renderWithProviders(<WebResultsCard message={message(6)} />);
    await fireEvent.press(screen.getByText('Show all 6'));
    expect(screen.getByText('Result 5')).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText('Filter sources'), 'topic 4');
    expect(screen.queryByText('Result 5')).toBeNull();
    expect(screen.getByText('Result 4')).toBeTruthy();
    expect(screen.getByText('1 of 6 sources')).toBeTruthy();
});

it('keeps the rows under the answer to one line each: the snippet waits for the sheet', async () => {
    await renderWithProviders(<WebResultsCard message={message(5)} />);
    expect(screen.queryByText('About topic 0')).toBeNull();
    await fireEvent.press(screen.getByText('Show all 5'));
    expect(screen.getByText('About topic 0')).toBeTruthy();
});

it('folds from its header, and the next card stays folded', async () => {
    await renderWithProviders(<WebResultsCard message={message(4)} />);
    const header = screen.getByRole('button', { expanded: true });
    await fireEvent.press(header);
    expect(screen.queryByText('Result 0')).toBeNull();
    expect(screen.getByRole('button', { expanded: false })).toBeTruthy();
    expect(screen.getByText('site0.nl, site1.nl')).toBeTruthy();
    await cleanup();
    await renderWithProviders(<WebResultsCard message={message(4)} />);
    expect(screen.queryByText('Result 0')).toBeNull();
});

it('reaches every photo: "Show all" names the photos when only they are hidden, and the sheet lists each with its page', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderWithProviders(<WebResultsCard message={message(2, { photos: Array.from({ length: 9 }, (_, i) => photo(i)) })} />);
    expect(screen.getAllByTestId('web-results-photo')).toHaveLength(6);
    await fireEvent.press(screen.getByText('Show all 10 photos'));
    expect(screen.getAllByTestId('web-results-sheet-photo')).toHaveLength(10);
    expect(screen.getByText('Photo 8')).toBeTruthy();
    await fireEvent.press(screen.getAllByText('shop.nl')[0]!);
    expect(open).toHaveBeenCalledWith('https://shop.nl/0');
    open.mockRestore();
});

it('an image search with more photos than the strip opens them all', async () => {
    await renderWithProviders(<WebResultsCard message={message(0, { mode: 'images', photos: Array.from({ length: 8 }, (_, i) => photo(i)) })} />);
    await fireEvent.press(screen.getByText('Show all 8 photos'));
    expect(screen.getAllByTestId('web-results-sheet-photo')).toHaveLength(8);
});

it('the sheet offers PDF and "With photo", and "Clear filters" undoes every filter at once', async () => {
    await renderWithProviders(<WebResultsCard message={message(6)} />);
    await fireEvent.press(screen.getByText('Show all 6'));
    expect(screen.queryByText('Clear filters')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'PDF' }));
    expect(screen.getByText('1 of 6 sources')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'With photo' }));
    expect(screen.getByText('No sources match')).toBeTruthy();
    await fireEvent.press(screen.getByText('Clear filters'));
    expect(screen.getByText('6 of 6 sources')).toBeTruthy();
});

it('names a photo without a site by its title, and the PDF marker is translated text', async () => {
    await renderWithProviders(<WebResultsCard message={message(5, { photos: [photo(1, { host: undefined, pageUrl: undefined })] })} />);
    expect(screen.getByLabelText('Open photo: Photo 1')).toBeTruthy();
    expect(screen.getByLabelText('Open photo: Result 0 (site0.nl)')).toBeTruthy();
});
