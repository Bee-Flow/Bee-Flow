import { describe, expect, it } from 'vitest';
import { asPlainField, engineStateOf, moveProblemReason, problemsOf, problemTarget, withPlainField } from './engineMove';
import type { MoveProblem } from './engineMove';
import type { DataModel } from './tablesManagerModel';

const t = (_key: string, fallback: string) => fallback;

const PROBLEM: MoveProblem = {
    table: 'bikes', tableId: 'tbl_bikes01', field: 'size_code', fieldId: 'fld_odd001',
    reasonId: 'unknown_function', reason: 'The expression calls a function this database does not have.',
};

const MODEL = {
    modelVersion: 5, roles: [], roleMapping: { default: 'member', byGroup: {} },
    tables: [{
        id: 'tbl_bikes01', key: 'bikes',
        fields: [
            { id: 'fld_brand1', key: 'brand', type: 'text' },
            { id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'computed', computed: { type: 'integer', stored: true, expr: 'size_code_of(frame_size)' } },
        ],
    }],
} as DataModel;

describe('engineMove', () => {
    it('reads the engine state of GET /schema, and an answer without it as an app that needs no move', () => {
        expect(engineStateOf({ engine: 'sqlite', engineMoveOnSave: true, engineMigrationError: 'refused', engineMigrationProblems: [PROBLEM, { junk: 1 }] }))
            .toEqual({ engine: 'sqlite', moveOnSave: true, error: 'refused', problems: [PROBLEM] });
        expect(engineStateOf({ model: {} }).moveOnSave).toBe(false);
        expect(engineStateOf(null).moveOnSave).toBe(false);
        expect(problemsOf('not a list')).toEqual([]);
    });

    it('words a known reason itself and falls back to the server sentence for another', () => {
        expect(moveProblemReason(PROBLEM, t)).toBe('The expression calls a function the new database does not have.');
        expect(moveProblemReason({ ...PROBLEM, reasonId: 'computed_expr_too_long', reason: 'The expression is too long.' }, t)).toBe('The expression is too long.');
        expect(moveProblemReason({ ...PROBLEM, reasonId: 'something_new', reason: '' }, t)).toBe('The new database refused this field.');
    });

    it('makes a stored computed field the plain field of its result type, as the server does', () => {
        const computed = (type: string) => ({ id: 'f', key: 'k', type: 'computed', computed: { type, stored: true, expr: 'x' } });
        expect(asPlainField(computed('integer'))).toEqual({ id: 'f', key: 'k', type: 'number', subtype: 'integer' });
        expect(asPlainField(computed('number'))).toEqual({ id: 'f', key: 'k', type: 'number' });
        expect(asPlainField(computed('text'))).toEqual({ id: 'f', key: 'k', type: 'text' });
    });

    it('finds the field by id, else by key, and changes only that field in the draft', () => {
        expect(problemTarget(MODEL.tables, PROBLEM)?.field?.id).toBe('fld_odd001');
        expect(problemTarget(MODEL.tables, { ...PROBLEM, tableId: 'gone', fieldId: 'gone' })?.field?.id).toBe('fld_odd001');
        expect(problemTarget(MODEL.tables, { ...PROBLEM, table: 'nope', tableId: 'nope' })).toBeNull();

        const next = withPlainField(MODEL, PROBLEM);
        expect(next.tables[0].fields?.[1]).toEqual({ id: 'fld_odd001', key: 'size_code', name: 'Size code', type: 'number', subtype: 'integer' });
        expect(next.tables[0].fields?.[0]).toBe(MODEL.tables[0].fields?.[0]);
        expect(withPlainField(next, PROBLEM)).toBe(next);
    });
});
