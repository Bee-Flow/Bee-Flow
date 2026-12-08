// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
    controlsOf, EMPTY_FILTER, filterSources, isFiltered, mergeSearches, photoSite, photosOf, readWebSearches, searchesKey, siteCounts, sortSources, summaryOf,
    type WebSearchCard,
} from './webResultsModel';
import { firstCard as first, own, secondCard as second } from './webResults.fixture';

const NOW = Date.parse('2026-12-07T10:00:00Z');
const pictures: WebSearchCard = {
    query: 'e-bike foto', mode: 'images', searchedAt: '2026-12-07T09:02:00.000Z', sources: [],
    photos: [{ url: own('p1'), title: 'Gazelle', pageUrl: 'https://shop.nl/g', host: 'shop.nl', width: 800, height: 600 }],
};

describe('readWebSearches', () => {
    it('keeps the cards as stored', () => {
        expect(readWebSearches([first, second, pictures])).toEqual([first, second, pictures]);
    });

    it('drops entries without url or title, unknown fields, and any picture that is not an own stored file', () => {
        const raw = [{
            query: 'q', mode: 'web', searchedAt: 'x', extra: 'nope',
            sources: [
                { url: 'https://ok.nl/', title: 'Ok', host: 'ok.nl', score: 0.9, image: { url: 'https://cdn.example/x.png', width: 1, height: 1 } },
                { url: 'javascript:alert(1)', title: 'Bad', host: 'x' },
                { url: 'https://no-title.nl/', title: '', host: 'no-title.nl' },
                { url: 'https://dots.nl/', title: 'Dots', host: 'dots.nl', image: { url: '/api/storage/file/../secret', width: 1, height: 1 } },
                'junk',
            ],
            photos: [{ url: 'http://evil.example/p.png', title: 'Evil' }, { url: own('ok'), title: 'Fine' }],
            answer: { text: '' },
        }];
        const [card] = readWebSearches(raw);
        expect(card.sources).toEqual([{ url: 'https://ok.nl/', title: 'Ok', host: 'ok.nl' }, { url: 'https://dots.nl/', title: 'Dots', host: 'dots.nl' }]);
        expect(card.photos).toEqual([{ url: own('ok'), title: 'Fine', width: null, height: null }]);
        expect(card.answer).toBeUndefined();
        expect(JSON.stringify(card)).not.toMatch(/cdn\.example|evil\.example|score|extra/);
    });

    it('keeps the icon of a source\'s site only as an own stored file', () => {
        const [card] = readWebSearches([{
            query: 'q', mode: 'web', searchedAt: 'x',
            sources: [
                { url: 'https://a.nl/', title: 'A', host: 'a.nl', icon: own('web-icon-a') },
                { url: 'https://b.nl/', title: 'B', host: 'b.nl', icon: 'https://b.nl/favicon.ico' },
                { url: 'https://c.nl/', title: 'C', host: 'c.nl', icon: '/api/storage/file/../c.ico' },
                { url: 'https://d.nl/', title: 'D', host: 'd.nl', icon: { url: own('d') } },
                { url: 'https://e.nl/', title: 'E', host: 'e.nl', icon: `//e.nl${own('e')}` },
            ],
        }]);
        expect(card.sources.map((s) => s.icon)).toEqual([own('web-icon-a'), undefined, undefined, undefined, undefined]);
        expect(JSON.stringify(card)).not.toContain('favicon');
    });

    it('reads anything else as no cards', () => {
        expect(readWebSearches(undefined)).toEqual([]);
        expect(readWebSearches({})).toEqual([]);
        expect(readWebSearches([null, 3, { sources: 'x' }])).toEqual([]);
    });
});

describe('the icon of a site in the merged list', () => {
    const site = (query: string, pages: string[], icon?: string): WebSearchCard => ({
        query, mode: 'web', searchedAt: '2026-12-07T09:00:00.000Z',
        sources: pages.map((page) => ({ url: `https://a.nl/${page}`, title: page, host: 'a.nl', ...(icon ? { icon } : {}) })).concat({ url: `https://b.nl/${query}`, title: 'B', host: 'b.nl' }),
    });

    it('every source of a site shows the icon one search kept of it; a site without one has none', () => {
        const merged = mergeSearches([site('one', ['1', '2']), site('two', ['2', '3'], own('web-icon-a'))]);
        expect(merged.filter((s) => s.host === 'a.nl').map((s) => s.icon)).toEqual([own('web-icon-a'), own('web-icon-a'), own('web-icon-a')]);
        for (const s of merged.filter((x) => x.host === 'b.nl')) expect(s).not.toHaveProperty('icon');
    });
});

describe('mergeSearches', () => {
    it('lists a page once across searches, with every query that found it, ranked by searches, then place, then first seen', () => {
        const merged = mergeSearches([first, second]);
        expect(merged.map((s) => s.url)).toEqual(['https://a.nl/1', 'https://b.nl/rapport.pdf', 'https://c.nl/p', 'https://a.nl/2']);
        expect(merged.map((s) => s.order)).toEqual([0, 1, 2, 3]);
        expect(merged[0].queries).toEqual(['e-bike test', 'e-bike prijs']);
        expect(merged[0].image?.url).toBe(own('a'));
        expect(merged[2].queries).toEqual(['e-bike prijs']);
    });

    const card = (query: string, urls: string[]): WebSearchCard => ({
        query, mode: 'web', searchedAt: '2026-12-07T09:00:00.000Z',
        sources: urls.map((url, i) => ({ url, title: `${query} ${i}`, host: new URL(url).hostname.replace(/^www\./, '') })),
    });

    it('the same page under two spellings in two searches is one source, at the first spelling, with both queries', () => {
        const merged = mergeSearches([
            card('one', ['https://www.reviews.example/place/1/?utm_source=x', 'https://news.example/a']),
            card('two', ['http://reviews.example/place/1#top', 'https://forum.example/t?id=3', 'https://forum.example/t?id=4']),
        ]);
        expect(merged.map((s) => s.url)).toEqual([
            'https://www.reviews.example/place/1/?utm_source=x', 'https://news.example/a', 'https://forum.example/t?id=3', 'https://forum.example/t?id=4',
        ]);
        expect(merged[0]!.queries).toEqual(['one', 'two']);
    });

    it('a source found by two searches leads, even when the first search to finish put another page first', () => {
        const merged = mergeSearches([
            card('first', ['https://only-here.example/a', 'https://shared.example/b']),
            card('second', ['https://other.example/c', 'https://shared.example/b']),
        ]);
        expect(merged.map((s) => s.url)).toEqual(['https://shared.example/b', 'https://only-here.example/a', 'https://other.example/c']);
    });

    it('pages read without a search (a card without a query) come after every searched page', () => {
        const read: WebSearchCard = { ...card('', ['https://docs.example/guide']), query: '' };
        const merged = mergeSearches([card('q', ['https://a.example/1', 'https://b.example/2']), read]);
        expect(merged.map((s) => s.url)).toEqual(['https://a.example/1', 'https://b.example/2', 'https://docs.example/guide']);
    });
});

describe('filters', () => {
    const merged = mergeSearches([first, second]);
    const titles = (list: { title: string }[]) => list.map((s) => s.title);

    it('nothing set keeps everything', () => {
        expect(isFiltered(EMPTY_FILTER)).toBe(false);
        expect(filterSources(merged, EMPTY_FILTER, NOW)).toHaveLength(4);
    });

    it('text over title, site and snippet, case-insensitive', () => {
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, text: 'LEVENSDUUR' }, NOW))).toEqual(['Rapport accu']);
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, text: 'magazine' }, NOW))).toEqual(['Beste e-bikes 2026']);
    });

    it('by site, by query, with a photo, PDF only', () => {
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, hosts: ['a.nl', 'c.nl'] }, NOW))).toEqual(['Beste e-bikes 2026', 'Prijzen', 'Fietsen vergeleken']);
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, queries: ['e-bike prijs'] }, NOW))).toEqual(['Beste e-bikes 2026', 'Prijzen']);
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, withPhoto: true }, NOW))).toEqual(['Beste e-bikes 2026']);
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, pdfOnly: true }, NOW))).toEqual(['Rapport accu']);
    });

    it('a period keeps the dated sources inside it', () => {
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, period: 'week' }, NOW))).toEqual(['Beste e-bikes 2026']);
        expect(titles(filterSources(merged, { ...EMPTY_FILTER, period: 'year' }, NOW))).toEqual(['Beste e-bikes 2026', 'Rapport accu']);
    });

    it('site counts, most first', () => {
        expect(siteCounts(merged)).toEqual([{ host: 'a.nl', count: 2 }, { host: 'b.nl', count: 1 }, { host: 'c.nl', count: 1 }]);
    });
});

describe('sortSources', () => {
    const merged = mergeSearches([first, second]);
    const urls = (list: { url: string }[]) => list.map((s) => s.url.replace('https://', ''));

    it('relevance keeps the search order', () => {
        expect(urls(sortSources(merged, 'relevance'))).toEqual(['a.nl/1', 'b.nl/rapport.pdf', 'c.nl/p', 'a.nl/2']);
    });

    it('newest and oldest put undated sources last', () => {
        expect(urls(sortSources(merged, 'newest'))).toEqual(['a.nl/1', 'b.nl/rapport.pdf', 'c.nl/p', 'a.nl/2']);
        expect(urls(sortSources(merged, 'oldest'))).toEqual(['c.nl/p', 'b.nl/rapport.pdf', 'a.nl/1', 'a.nl/2']);
    });

    it('site A-Z, search order within a site', () => {
        expect(urls(sortSources(merged, 'site'))).toEqual(['a.nl/1', 'a.nl/2', 'b.nl/rapport.pdf', 'c.nl/p']);
    });
});

describe('photos and the summary', () => {
    it('the photos of the sources and of the image searches, each once', () => {
        expect(photosOf([first, pictures, { ...pictures }])).toEqual([
            { url: own('a'), title: 'Beste e-bikes 2026', host: 'a.nl', pageUrl: 'https://a.nl/1', width: 640, height: 480 },
            { url: own('p1'), title: 'Gazelle', host: 'shop.nl', pageUrl: 'https://shop.nl/g', width: 800, height: 600 },
        ]);
    });

    it('counts, the first sites, the queries and what the filters can offer', () => {
        expect(summaryOf([first, second, pictures])).toEqual({
            sources: 4, photos: 2, hosts: ['a.nl', 'b.nl', 'c.nl'], queries: ['e-bike test', 'e-bike prijs', 'e-bike foto'],
            hasDates: true, hasPdf: true, hasSourcePhotos: true, answer: first.answer,
        });
        expect(summaryOf([pictures])).toMatchObject({ sources: 0, photos: 1, hasDates: false, hasPdf: false, answer: null });
    });

    it('photoSite: the photo\'s host, else its page\'s without www, else nothing', () => {
        const photo = { url: own('p'), title: 'P', width: null, height: null };
        expect(photoSite({ ...photo, host: 'shop.nl', pageUrl: 'https://other.nl/' })).toBe('shop.nl');
        expect(photoSite({ ...photo, pageUrl: 'https://www.shop.nl/x' })).toBe('shop.nl');
        expect(photoSite({ ...photo, pageUrl: 'not a url' })).toBe('');
        expect(photoSite(photo)).toBe('');
    });

    it('controlsOf: only the controls that can change the list', () => {
        const all = controlsOf(mergeSearches([first, second]), NOW);
        expect(all.queries).toEqual([{ query: 'e-bike test', count: 3 }, { query: 'e-bike prijs', count: 2 }]);
        expect(all.sites).toEqual([{ host: 'a.nl', count: 2 }, { host: 'b.nl', count: 1 }, { host: 'c.nl', count: 1 }]);
        expect(all.periods).toEqual(['all', 'week', 'year']);
        expect(all.sorts).toEqual(['relevance', 'newest', 'oldest', 'site']);
        expect(all).toMatchObject({ text: false, withPhoto: true, pdf: true });

        // One search, every site once, one dated source: nothing to choose.
        const plain = controlsOf(mergeSearches([{ ...second, sources: [second.sources[1]!, { url: 'https://d.nl/x', title: 'D', host: 'd.nl' }] }]), NOW);
        expect(plain).toEqual({ text: false, queries: [], sites: [], periods: [], sorts: [], withPhoto: false, pdf: false });

        // Dated sources on the same day: no order by date; a period that keeps all of them is no choice either.
        const sameDay = controlsOf(mergeSearches([{ ...second, sources: [
            { url: 'https://d.nl/1', title: 'D1', host: 'd.nl', date: '2026-12-06' }, { url: 'https://e.nl/1', title: 'E1', host: 'e.nl', date: '2026-12-06' },
        ] }]), NOW);
        expect(sameDay.periods).toEqual([]);
        expect(sameDay.sorts).toEqual([]);

        const many = controlsOf(mergeSearches([{ ...second, sources: Array.from({ length: 7 }, (_, i) => ({ url: `https://s${i}.nl/`, title: `S${i}`, host: `s${i}.nl` })) }]), NOW);
        expect(many.text).toBe(true);
    });

    it('searchesKey: the same for the same searches, another for another answer', () => {
        expect(searchesKey([first, second])).toBe(searchesKey([first]));
        expect(searchesKey([second])).not.toBe(searchesKey([first]));
        expect(searchesKey([])).toBe('');
    });
});
