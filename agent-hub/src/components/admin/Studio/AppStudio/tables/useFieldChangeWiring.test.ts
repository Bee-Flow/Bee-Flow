import { describe, expect, it } from 'vitest';

import { changedInPlace, changesLiveInPlace, routeTypeOf } from './useFieldChangeWiring';
import { deleteTableText } from './restorePointText';
import { keptText } from './fieldChangeText';
import type { ModelTable } from './tablesManagerModel';

const saved: ModelTable = { id: 'tbl_o', key: 'orders', fields: [{ id: 'fld_a', key: 'amount', type: 'text' }, { id: 'fld_c', key: 'code', type: 'text' }] };
const withField = (patch: Record<string, unknown>): ModelTable => ({ ...saved, fields: [{ ...saved.fields![0], ...patch }, saved.fields![1]] });

describe('changedInPlace', () => {
    it('sees a saved field whose type, required, unique or stored rule changes in place', () => {
        expect(changedInPlace(withField({ type: 'number' }), saved)).toBe(true);
        expect(changedInPlace(withField({ required: true }), saved)).toBe(true);
        expect(changedInPlace(withField({ unique: true }), saved)).toBe(true);
        expect(changedInPlace(withField({ type: 'computed', computed: { expr: 'code', stored: true } }), saved)).toBe(true);
    });

    it('ignores a rename, a new field and a table that is not saved yet', () => {
        expect(changedInPlace(withField({ name: 'Total' }), saved)).toBe(false);
        expect(changedInPlace({ ...saved, fields: [...saved.fields!, { id: 'fld_n', key: 'note', type: 'text' }] }, saved)).toBe(false);
        expect(changedInPlace(withField({ type: 'number' }), null)).toBe(false);
    });
});

describe('a save of a live app under off', () => {
    it('asks first only for a live app under off whose draft changes a saved field in place', () => {
        const draft = [withField({ type: 'number' })];
        expect(changesLiveInPlace({ live: true, policy: 'off' }, draft, [saved])).toBe(true);
        expect(changesLiveInPlace({ live: true, policy: 'warn' }, draft, [saved])).toBe(false);
        expect(changesLiveInPlace({ live: false, policy: 'off' }, draft, [saved])).toBe(false);
        expect(changesLiveInPlace({ live: true, policy: 'off' }, [withField({ name: 'Total' })], [saved])).toBe(false);
    });

    it('the safe route starts a whole number as a number field', () => {
        expect(routeTypeOf('integer')).toBe('number');
        expect(routeTypeOf('date')).toBe('date');
    });
});

describe('what deleting a table keeps', () => {
    const t = (_key: string, english: string) => english;
    it('a linked table keeps its rows where they are; a server without restore points says the rows are gone', () => {
        expect(deleteTableText(t, { saved: true, linked: true }, 'kept')).toMatch(/Its rows stay in the data table it is linked to/);
        expect(deleteTableText(t, { saved: false, linked: false }, 'kept')).toMatch(/never saved/);
        expect(deleteTableText(t, { saved: true, linked: false }, keptText(t, false, 'en'))).toBe('The table goes when you save, with its rows. This server keeps no restore point of them: they are gone for good.');
    });
});
