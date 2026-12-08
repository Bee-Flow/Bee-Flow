/**
 * The web sources of an answer on the phone: one row of small tiles under the answer, everything else in a sheet.
 * Everything is narrowed on the phone, a site's mark is its own letters, and only the member's own stored pictures
 * load, from this server with the session's headers.
 */

import { cleanup, fireEvent, screen, within } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';

import { setServerUrl } from '@/core/api/server';
import type { ChatMessage } from '@/features/chat/model/types';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';

import { WebSourcesStrip } from './WebSourcesStrip';

beforeEach(async () => { await setServerUrl('https://bee.example'); });
afterEach(async () => { await setServerUrl(null); });

const own = (name: string) => `/api/storage/file/users/u1/images/${name}.png`;
type Card = NonNullable<ChatMessage['webSearches']>[number];
const card = (n: number, over: Partial<Card> = {}): Card => ({
    query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: Array.from({ length: n }, (_, i) => ({
        url: `https://site${i % 2}.nl/p${i}`, title: `Result ${i}`, host: `site${i % 2}.nl`, snippet: `About topic ${i}`,
        ...(i === 0 ? { image: { url: own('a'), width: 640, height: 480 } } : {}),
        ...(i === 4 ? { kind: 'pdf' as const } : {}),
    })),
    ...over,
});
const message = (n: number, over: Partial<Card> = {}, more: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'a', role: 'assistant', content: 'Hier.', webSearches: [card(n, over)], ...more });
const photo = (i: number, over: Record<string, unknown> = {}) => ({ url: own(`p${i}`), title: `Photo ${i}`, host: 'shop.nl', pageUrl: `https://shop.nl/${i}`, width: 640, height: 480, ...over });
const tileTitles = () => screen.getAllByTestId('web-source-tile').map((tile) => tile.props.accessibilityLabel as string);

it('draws nothing without web sources', async () => {
    await renderWithProviders(<WebSourcesStrip message={{ id: 'a', role: 'assistant', content: '' }} />);
    expect(screen.queryByTestId('web-sources-strip')).toBeNull();
});

it('is one row: a few tiles with the site and the title, and "All sources" with the counts; no snippets or filters', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(8)} />);
    expect(tileTitles()).toEqual(['site0.nl, Result 0', 'site1.nl, Result 1', 'site0.nl, Result 2', 'site1.nl, Result 3', 'site0.nl, Result 4']);
    expect(screen.getByText('All sources')).toBeTruthy();
    expect(screen.getByText('8 sources · 1 photo')).toBeTruthy();
    expect(screen.queryByText('About topic 0')).toBeNull();
    expect(screen.queryByPlaceholderText('Filter sources')).toBeNull();
});

it('a site has a mark of its own letters; the one kept picture loads from this server with the session headers', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(3)} />);
    const marks = screen.getAllByTestId('web-source-mark', { includeHiddenElements: true });
    expect(marks).toHaveLength(2);
    expect(within(marks[0]!).getByText('Si', { includeHiddenElements: true })).toBeTruthy();
    const [image] = screen.getAllByTestId('web-source-tile-photo');
    expect(image?.props.source).toEqual([expect.objectContaining({ uri: `https://bee.example${own('a')}`, headers: expect.objectContaining({ 'X-Beeflow-Client': 'android' }) })]);
});

it('a site whose icon the search kept shows that stored copy, from this server with the session headers; its letters when the icon does not load', async () => {
    const icon = own('web-icon-1');
    const sources = card(3).sources.map((s, i) => (i === 1 ? { ...s, icon } : i === 2 ? { ...s, icon: 'https://site0.nl/favicon.ico' } : s));
    await renderWithProviders(<WebSourcesStrip message={message(3, { sources })} />);
    const icons = screen.getAllByTestId('web-source-icon', { includeHiddenElements: true });
    expect(icons).toHaveLength(1);
    expect(icons[0]!.props.source).toEqual([expect.objectContaining({ uri: `https://bee.example${icon}`, headers: expect.objectContaining({ 'X-Beeflow-Client': 'android' }) })]);
    // An address that is not this server's stored copy is never loaded: that site keeps its letters.
    expect(screen.getAllByTestId('web-source-mark', { includeHiddenElements: true })).toHaveLength(1);
    await fireEvent(icons[0]!, 'error', { nativeEvent: { error: 'not found' } });
    expect(screen.queryByTestId('web-source-icon', { includeHiddenElements: true })).toBeNull();
    expect(screen.getAllByTestId('web-source-mark', { includeHiddenElements: true })).toHaveLength(2);
});

it('a tile opens the source in the browser', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderWithProviders(<WebSourcesStrip message={message(2)} />);
    await fireEvent.press(screen.getByText('Result 1'));
    expect(open).toHaveBeenCalledWith('https://site1.nl/p1');
    open.mockRestore();
});

it('once the finished answer links to sources, the row shows only those, marked cited; not while the answer is written', async () => {
    const linked = { content: 'Zie [dit](https://www.site1.nl/p3).' };
    await renderWithProviders(<WebSourcesStrip message={message(4, {}, linked)} />);
    expect(tileTitles()).toEqual(['site1.nl · Cited, Result 3']);
    expect(screen.getByText('4 sources · 1 photo')).toBeTruthy();
    await cleanup();
    await renderWithProviders(<WebSourcesStrip message={message(4, {}, { ...linked, streaming: true })} />);
    expect(tileTitles()).toEqual(['site0.nl, Result 0', 'site1.nl, Result 1', 'site0.nl, Result 2', 'site1.nl, Result 3']);
});

it('a finished answer that cites two of six sources shows two tiles', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(6, {}, { content: 'Zie https://site1.nl/p1 en https://site0.nl/p4.' })} />);
    expect(tileTitles()).toEqual(['site1.nl · Cited, Result 1', 'site0.nl · Cited, Result 4']);
});

it('an answer that cites nothing shows at most three tiles of one site', async () => {
    const same = (i: number) => ({ url: `https://reviews.nl/p${i}`, title: `Review ${i}`, host: 'reviews.nl' });
    await renderWithProviders(<WebSourcesStrip message={message(5, { sources: [same(0), same(1), same(2), same(3), { url: 'https://news.nl/a', title: 'News', host: 'news.nl' }] })} />);
    expect(tileTitles()).toEqual(['reviews.nl, Review 0', 'reviews.nl, Review 1', 'reviews.nl, Review 2', 'news.nl, News']);
});

it('one result: that tile alone, nothing to open', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(2, { sources: [card(2).sources[1]!] })} />);
    expect(screen.getAllByTestId('web-source-tile')).toHaveLength(1);
    expect(screen.queryByTestId('web-sources-all')).toBeNull();
});

it('"All sources" opens the sheet: every source with its snippet, the cited one first, narrowed on the phone', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(8, {}, { content: 'Zie https://site1.nl/p5.' })} />);
    await fireEvent.press(screen.getByTestId('web-sources-all'));
    const rows = screen.getAllByTestId('web-source-row');
    expect(rows).toHaveLength(8);
    expect(within(rows[0]!).getByText('Result 5')).toBeTruthy();
    expect(within(rows[0]!).getByText('site1.nl · Cited')).toBeTruthy();
    expect(screen.getByText('About topic 7')).toBeTruthy();
    expect(screen.getByText('8 sources')).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText('Filter sources'), 'topic 4');
    expect(screen.getAllByTestId('web-source-row')).toHaveLength(1);
    expect(screen.getByText('1 of 8 sources')).toBeTruthy();
    await fireEvent.press(screen.getByText('Clear filters'));
    expect(screen.getAllByTestId('web-source-row')).toHaveLength(8);
});

it('the sheet shows only the controls that can change the list', async () => {
    const once = (i: number) => ({ url: `https://only${i}.nl/p`, title: `Only ${i}`, host: `only${i}.nl` });
    await renderWithProviders(<WebSourcesStrip message={message(3, { sources: [once(0), once(1), once(2)] })} />);
    await fireEvent.press(screen.getByTestId('web-sources-all'));
    expect(screen.getAllByTestId('web-source-row')).toHaveLength(3);
    expect(screen.queryByPlaceholderText('Filter sources')).toBeNull();
    for (const control of [/All sites/, /All searches/, /Relevance/, /Any time/, /PDF/, /With photo/]) expect(screen.queryByRole('button', { name: control })).toBeNull();
});

it('the sites are one row with their counts, and PDF and "With photo" narrow the list', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(6)} />);
    await fireEvent.press(screen.getByTestId('web-sources-all'));
    await fireEvent.press(screen.getByRole('button', { name: /site1\.nl/ }));
    expect(screen.getByText('3 of 6 sources')).toBeTruthy();
    await fireEvent.press(screen.getByText('Clear filters'));
    await fireEvent.press(screen.getByRole('button', { name: 'PDF' }));
    expect(screen.getByText('1 of 6 sources')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'With photo' }));
    expect(screen.getByText('No sources match')).toBeTruthy();
});

it('the searches of the answer are a row of their own in the sheet', async () => {
    const second = card(2, { query: 'bike prices', sources: [card(2).sources[1]!, { url: 'https://c.nl/x', title: 'Prices', host: 'c.nl' }] });
    await renderWithProviders(<WebSourcesStrip message={{ id: 'a', role: 'assistant', content: 'Hier.', webSearches: [card(3), second] }} />);
    await fireEvent.press(screen.getByTestId('web-sources-all'));
    expect(screen.getByRole('button', { name: /All searches/ })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: /bike prices/ }));
    expect(screen.getAllByTestId('web-source-row')).toHaveLength(2);
    expect(screen.getByText('2 of 4 sources')).toBeTruthy();
});

it('the sheet reaches every photo, each with its page', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderWithProviders(<WebSourcesStrip message={message(2, { photos: Array.from({ length: 9 }, (_, i) => photo(i)) })} />);
    expect(screen.getByText('2 sources · 10 photos')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('web-sources-all'));
    await fireEvent.press(screen.getByRole('button', { name: /Photos/ }));
    expect(screen.getAllByTestId('web-results-sheet-photo')).toHaveLength(10);
    await fireEvent.press(screen.getAllByText('shop.nl')[0]!);
    expect(open).toHaveBeenCalledWith('https://shop.nl/0');
    open.mockRestore();
});

it('an answer with photos only shows thumbnails and "All photos"', async () => {
    await renderWithProviders(<WebSourcesStrip message={message(0, { mode: 'images', photos: [photo(0), ...Array.from({ length: 7 }, (_, i) => photo(i + 1, i === 0 ? { host: undefined, pageUrl: undefined } : {}))] })} />);
    expect(screen.getAllByTestId('web-results-photo')).toHaveLength(6);
    expect(screen.getByLabelText('Open photo: Photo 0 (shop.nl)')).toBeTruthy();
    expect(screen.getByLabelText('Open photo: Photo 1')).toBeTruthy();
    await fireEvent.press(screen.getByText('All photos'));
    expect(screen.getAllByTestId('web-results-sheet-photo')).toHaveLength(8);
});
