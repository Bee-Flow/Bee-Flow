import { describe, expect, it } from 'vitest';
import { askedLines, readableResult } from './toolDetailText';

/** What a step was asked and what came back, in words. */
const t = (_key: string, fallback?: string | Record<string, unknown>) => (typeof fallback === 'string' ? fallback : '');

describe('what a step was asked', () => {
    it('names the arguments in words and leaves the model-facing ones out', () => {
        expect(askedLines({ query: 'vat rate', max_results: 5, _trace: 'x', includeArchived: false, empty: '' }, t)).toEqual([
            { label: 'Search terms', value: 'vat rate' },
            { label: 'Number of results', value: '5' },
            { label: 'Include archived', value: 'false' },
        ]);
    });

    it('is nothing for a call without arguments', () => {
        expect(askedLines(null, t)).toEqual([]);
        expect(askedLines('text', t)).toEqual([]);
    });
});

describe('what came back', () => {
    it('is the text of the result, whichever field holds it', () => {
        expect(readableResult({ name: 'a.pdf', totalPages: 2, text: 'Dear Daisy' }).text).toBe('Dear Daisy');
        expect(readableResult('# Search results').text).toBe('# Search results');
        expect(readableResult('{"content":"Hello"}').text).toBe('Hello');
    });

    it('is the names of what it listed, the first five and how many there were', () => {
        const results = Array.from({ length: 7 }, (_, n) => ({ title: `Page ${n}`, url: `https://example.org/${n}` }));
        expect(readableResult({ results }).items).toEqual({ names: ['Page 0', 'Page 1', 'Page 2', 'Page 3', 'Page 4'], total: 7 });
        expect(readableResult(['a.txt', 'b.txt']).items).toEqual({ names: ['a.txt', 'b.txt'], total: 2 });
    });

    it('reads the words out of a stored result that was cut in the middle of its JSON', () => {
        const cut = '{"name":"Letter.pdf","unit":"page","totalPages":11,"pages":"1-11","text":"[Page 1]\\nTom wrote: \\"Fw: help\\" 2 mess';
        expect(readableResult(cut).text).toBe('[Page 1]\nTom wrote: "Fw: help" 2 mess…');
    });

    it('says there is nothing to read when the result holds neither words nor names', () => {
        expect(readableResult({ ok: true, count: 3 }).empty).toBe(true);
        expect(readableResult('{"ok":tru').empty).toBe(true);
        expect(readableResult(null).empty).toBe(true);
    });
});
