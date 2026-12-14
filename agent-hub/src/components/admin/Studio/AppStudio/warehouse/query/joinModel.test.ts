import { describe, expect, it } from 'vitest';
import { LIST, TABLE } from '../models/modelTables.testkit';
import { joinWith, startJoin } from './joinModel';
import { draftReady, stepOf } from './stepModel';

const { columns } = TABLE();
const inputs = LIST().rawTables;

describe('merging two inputs', () => {
    it('prefers a different table, finds a key and pins only additional fields', () => {
        const draft = startJoin(columns, inputs);
        expect(stepOf(draft, columns)).toEqual({ join: {
            table: 'tbl_raw002', on: [['email', 'email']], cardinality: 'n:1', fields: ['city'],
        } });
        expect(draftReady(draft, columns)).toBe(true);
        expect(draftReady({ ...draft, fields: ['email'] }, columns)).toBe(false);
    });

    it('can match a cleaned key from its lineage without changing it back to the original', () => {
        const withClean = [...columns, { key: 'email_clean', type: 'text', how: 'derived', reads: [{ table: 'tbl_raw001', field: 'email' }] }];
        const draft = startJoin(withClean, inputs, 'email_clean');
        expect(draft.on).toEqual([['email_clean', 'email']]);
        expect(draft.fields).toEqual(['city']);
    });

    it('does not silently match keys of different types or keep stale pairs when changing tables', () => {
        const mismatch = { ...inputs[1], fields: [{ key: 'email', name: 'Number', type: 'number' }] };
        const draft = joinWith(startJoin(columns, inputs), columns, mismatch);
        expect(draft.on).toEqual([['email', '']]);
        expect(draftReady(draft, columns)).toBe(false);
    });

    it('can retain just unmatched rows without importing columns and refuses duplicate pairs', () => {
        const draft = { ...startJoin(columns, inputs), rows: 'unmatched', fields: [] };
        expect(draftReady(draft, columns)).toBe(true);
        expect(stepOf(draft, columns)).toMatchObject({ join: { rows: 'unmatched', fields: [] } });
        expect(draftReady({ ...draft, on: [...draft.on, ...draft.on] }, columns)).toBe(false);
    });
});
