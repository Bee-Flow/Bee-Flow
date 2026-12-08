/** The web results cards a stored answer carries (`webSearches`), read through the same reader the web uses. */

import { mergeSearches } from '@/features/chat/mirror/webResultsModel';

import { readMessage } from './messageReader';

const card = {
    query: 'e-bike', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: [
        { url: 'https://a.nl/', title: 'A', host: 'a.nl', image: { url: '/api/storage/file/users/u1/images/a.png', width: 10, height: 10 } },
        { url: 'https://b.nl/', title: 'B', host: 'b.nl', image: { url: 'https://cdn.example/b.png' } },
    ],
};

it('keeps the cards, without a picture that is not an own stored file', () => {
    const message = readMessage({ id: 'm1', role: 'assistant', content: 'Hier.', webSearches: [card, { junk: true }] });
    expect(message.webSearches).toHaveLength(1);
    expect(message.webSearches?.[0]?.sources.map((s) => s.image?.url)).toEqual(['/api/storage/file/users/u1/images/a.png', undefined]);
});

it('an answer without web results has no field', () => {
    expect(readMessage({ id: 'm1', role: 'assistant', content: '' }).webSearches).toBeUndefined();
    expect(readMessage({ id: 'm1', role: 'assistant', content: '', webSearches: [] }).webSearches).toBeUndefined();
});

it('the same page under two spellings in two searches is one source on the phone too; the page both found leads', () => {
    const other = {
        query: 'e-bike prijs', mode: 'web', searchedAt: '2026-12-07T10:01:00.000Z',
        sources: [{ url: 'http://www.b.nl/?utm_source=x#top', title: 'B again', host: 'b.nl' }, { url: 'https://c.nl/', title: 'C', host: 'c.nl' }],
    };
    const message = readMessage({ id: 'm1', role: 'assistant', content: 'Hier.', webSearches: [card, other] });
    const merged = mergeSearches(message.webSearches ?? []);
    expect(merged.map((s) => s.url)).toEqual(['https://b.nl/', 'https://a.nl/', 'https://c.nl/']);
    expect(merged[0]?.queries).toEqual(['e-bike', 'e-bike prijs']);
});
