import { describe, expect, it } from 'vitest';

import { canIndex, canWordSearch, withFieldFlag, withIndexingForType } from './fieldIndexing';

describe('fieldIndexing', () => {
    it('offers an index on fields with a stored column only', () => {
        expect(canIndex({ type: 'text' })).toBe(true);
        expect(canIndex({ type: 'relation', relation: { table: 'tbl_a' } })).toBe(true);
        expect(canIndex({ type: 'computed', computed: { expr: 'a', stored: true } })).toBe(true);
        expect(canIndex({ type: 'computed', computed: { expr: 'a' } })).toBe(false);
        expect(canIndex({ type: 'relation', relation: { table: 'tbl_a', many: true } })).toBe(false);
        expect(canIndex({ type: 'lookup' })).toBe(false);
    });

    it('offers word search on text and rich text only', () => {
        expect(canWordSearch({ type: 'text' })).toBe(true);
        expect(canWordSearch({ type: 'richtext' })).toBe(true);
        expect(canWordSearch({ type: 'number' })).toBe(false);
        expect(canWordSearch({})).toBe(true);
    });

    it('writes true or removes the key, so an untouched field stays as stored', () => {
        const on = withFieldFlag({ id: 'f', type: 'text' }, 'indexed', true);
        expect(on).toEqual({ id: 'f', type: 'text', indexed: true });
        expect(withFieldFlag(on, 'indexed', false)).toEqual({ id: 'f', type: 'text' });
        expect('fulltext' in withFieldFlag({ type: 'text' }, 'fulltext', false)).toBe(false);
    });

    it('drops options a new type cannot carry', () => {
        expect(withIndexingForType({ type: 'number', indexed: true, fulltext: true })).toEqual({ type: 'number', indexed: true });
        expect(withIndexingForType({ type: 'lookup', indexed: true })).toEqual({ type: 'lookup' });
        const keep = { type: 'text', indexed: true, fulltext: true };
        expect(withIndexingForType(keep)).toBe(keep);
    });
});
