/** The web results cards a stored answer carries (`webSearches`), read through the same reader the web uses. */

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
