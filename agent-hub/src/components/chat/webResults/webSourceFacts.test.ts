// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mergeSearches } from './webResultsModel';
import { firstCard as first, secondCard as second } from './webResults.fixture';
import { citedFirst, citedUrls, rowSources, samePage, siteMark, siteName, snippetOf } from './webSourceFacts';

describe('what a web source shows as, and what the answer cites', () => {
    it('siteName and siteMark: the site as people know it, and two letters of its domain', () => {
        expect(siteName({ site: 'A Magazine', host: 'a.nl' })).toBe('A Magazine');
        expect(siteName({ host: 'nos.nl' })).toBe('nos.nl');
        expect(siteMark('nos.nl')).toBe('No');
        expect(siteMark('www.techcrunch.com')).toBe('Te');
        expect(siteMark('news.bbc.co.uk')).toBe('Bb');
        expect(siteMark('x.com')).toBe('X');
        expect(siteMark('localhost')).toBe('Lo');
        expect(siteMark('')).toBe('');
    });

    it('snippetOf: the snippet without the date the row already shows', () => {
        const base = { url: 'https://a.nl/1', title: 'T', host: 'a.nl' };
        expect(snippetOf({ ...base, snippet: '7 dec 2026 — OpenAI kondigt een nieuw model aan' })).toBe('OpenAI kondigt een nieuw model aan');
        expect(snippetOf({ ...base, snippet: 'Dec 7, 2026 ... A new model was announced' })).toBe('A new model was announced');
        expect(snippetOf({ ...base, snippet: '3 days ago · Fresh news' })).toBe('Fresh news');
        expect(snippetOf({ ...base, snippet: '2 uur geleden - Vers nieuws' })).toBe('Vers nieuws');
        expect(snippetOf({ ...base, dateText: 'gisteren', snippet: 'Gisteren — Het kabinet besloot' })).toBe('Het kabinet besloot');
        expect(snippetOf({ ...base, snippet: '2026-12-07 | Release notes' })).toBe('Release notes');
        // A sentence that starts with a date keeps it: only a date set apart by a mark is the engine's own.
        expect(snippetOf({ ...base, snippet: '7 december 2026 was een bijzondere dag' })).toBe('7 december 2026 was een bijzondere dag');
        expect(snippetOf({ ...base, snippet: '7 dec 2026 —' })).toBe('');
        expect(snippetOf(base)).toBe('');
    });

    it('citedUrls: the sources the answer links to, whatever the protocol, www, a trailing slash or a tracking query', () => {
        const sources = mergeSearches([first, second]);
        const answer = 'Zie [de test](https://www.a.nl/1?utm_source=chat) en het rapport (http://b.nl/rapport.pdf). Niet: https://a.nl/20 of https://shop.a.nl/2.';
        expect(citedUrls(sources, answer)).toEqual(['https://a.nl/1', 'https://b.nl/rapport.pdf']);
        expect(citedUrls(sources, '')).toEqual([]);
        expect(citedUrls(sources, 'De bron is https://a.nl/1')).toEqual(['https://a.nl/1']); // an address that closes the text
        expect(citedUrls(mergeSearches([{ ...second, sources: [{ url: 'https://c.nl/', title: 'Home', host: 'c.nl' }] }]), 'Bron: https://c.nl.')).toEqual(['https://c.nl/']);
    });

    it('citedFirst: what the answer used leads, each part in its own order', () => {
        const sources = mergeSearches([first, second]);
        expect(citedFirst(sources, ['https://c.nl/p', 'https://a.nl/2']).map((s) => s.url)).toEqual(['https://c.nl/p', 'https://a.nl/2', 'https://a.nl/1', 'https://b.nl/rapport.pdf']);
        expect(citedFirst(sources, [])).toEqual(sources);
    });

    it('samePage: scheme, www, fragment, tracking parameters and a closing slash are the same page; other parameters are not', () => {
        expect(samePage('https://www.Reviews.example/place/1/?utm_source=x&fbclid=y#top')).toBe('reviews.example/place/1');
        expect(samePage('http://reviews.example/place/1')).toBe('reviews.example/place/1');
        expect(samePage('https://forum.example/t?id=3&utm_medium=m')).toBe('forum.example/t?id=3');
        expect(samePage('https://forum.example/t?id=4')).not.toBe(samePage('https://forum.example/t?id=3'));
        expect(samePage('https://a.example/')).toBe(samePage('https://a.example'));
    });

    const many = (hosts: string[]) => hosts.map((host, i) => ({ url: `https://${host}/p${i}`, title: `T${i}`, host }));

    it('rowSources: at most three tiles of one site, then the next sites, up to the number of tiles', () => {
        const sources = many(['r.example', 'r.example', 'r.example', 'r.example', 'n.example', 'c.example', 'd.example']);
        expect(rowSources(sources, [], 5).map((s) => s.url)).toEqual([0, 1, 2, 4, 5].map((i) => sources[i]!.url));
    });

    it('rowSources: once the answer cites a source, only the cited ones; else all of them', () => {
        const sources = many(['a.example', 'b.example', 'c.example', 'd.example', 'e.example', 'f.example']);
        expect(rowSources(sources, [sources[4]!.url, sources[1]!.url], 5).map((s) => s.url)).toEqual([sources[1]!.url, sources[4]!.url]);
        expect(rowSources(sources, [], 5)).toHaveLength(5);
    });
});
