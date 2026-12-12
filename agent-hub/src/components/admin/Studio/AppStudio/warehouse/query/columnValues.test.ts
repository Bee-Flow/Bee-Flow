import { describe, expect, it } from 'vitest';
import { columnChoices, selectionFilter } from './columnValues';
import { draftOf, stepOf } from './stepModel';

describe('values in a column menu', () => {
    const profile = { key: 'name', type: 'text', rows: 5 };
    const rows = [{ name: 'West' }, { name: null }, { name: 'West' }, { name: '' }, {}];
    it('never copies unprofiled, missing or personal data into a filter', () => {
        expect(columnChoices({ key: 'name', type: 'text' }, rows)).toEqual([]);
        expect(columnChoices({ ...profile, personal: 'unchecked' }, rows)).toEqual([]);
        expect(columnChoices({ ...profile, personal: 'email' }, rows)).toEqual([]);
        expect(columnChoices(profile, rows)).toEqual([{ value: 'West', count: 2 }, { value: null, count: 1 }]);
    });
    it('round trips the usual condition editor, including null and whitespace', () => {
        const draft = selectionFilter('name', [' West ', null]);
        const step = stepOf(draft, []);
        expect(step).toEqual({ filter: { match: 'any', filters: [{ field: 'name', op: 'eq', value: ' West ' }, { field: 'name', op: 'isNull' }] } });
        expect(draftOf(step)).toEqual(draft);
    });
    it('keeps 0 distinct from null and avoids precision loss', () => {
        const amounts = ['12.3000', 0, '9007199254740993', null, '1.99999999999999999999'].map((name) => ({ name }));
        expect(columnChoices({ ...profile, type: 'number' }, amounts).map((c) => c.value)).toEqual(['12.3', '0', null]);
    });
});
