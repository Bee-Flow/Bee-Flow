import { describe, expect, it } from 'vitest';
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { STEP_CHOICES, STEP_GROUPS, draftOf, draftReady, newDraft, stepOf } from './stepModel';
import { valuesInPreview } from './pivotStepModel';

const COLUMNS: RecipeColumn[] = [{ key: 'email', type: 'text', reads: [], how: 'pass' }, { key: 'amount', type: 'number', reads: [], how: 'pass' }];
const RAWS = [{ id: 'tbl_raw002', name: 'Cities', fields: [{ key: 'city', name: 'City', type: 'text' }] }];

describe('stepModel', () => {
    it('reads a step back into a draft and spells the draft as the same step, for every kind', () => {
        const steps: RecipeStep[] = [
            { filter: { match: 'any', filters: [{ field: 'amount', op: 'gte', value: 3 }, { field: 'email', op: 'isNull' }] } },
            { derive: { twice: 'amount * 2' } },
            { join: { table: 'tbl_raw002', on: [['email', 'city']], cardinality: '1:1', fields: ['city'] } },
            { group: { by: ['email'], aggregates: { total: 'sum(amount)', n: 'count()' } } },
            { union: { table: 'tbl_raw002' } },
            { dedupe: { by: ['email'], latest: 'amount' } },
        ];
        for (const step of steps) {
            const draft = draftOf(step);
            expect(draft, JSON.stringify(step)).not.toBeNull();
            expect(stepOf(draft!, COLUMNS)).toEqual(step);
        }
    });

    it('holds a step the form cannot show: a group of conditions, a kind it does not know, a body that is no object', () => {
        expect(draftOf({ filter: { filters: [{ any: [{ field: 'a', op: 'eq', value: 1 }] }] } })).toBeNull();
        expect(draftOf({ nonsense: {} })).toBeNull();
        expect(draftOf({ derive: 'amount' })).toBeNull();
    });

    it('is ready only with what the kind needs; the rest is the server\'s check, in words', () => {
        const fresh = (kind: Parameters<typeof newDraft>[0]) => newDraft(kind, COLUMNS, RAWS);
        expect(draftReady(fresh('filter'), COLUMNS)).toBe(false);
        expect(draftReady({ ...fresh('filter'), clauses: [{ field: 'amount', op: 'gte', value: '3' }] } as never, COLUMNS)).toBe(true);
        expect(draftReady({ ...fresh('filter'), clauses: [{ field: 'amount', op: 'isNull', value: '' }] } as never, COLUMNS)).toBe(true);
        expect(draftReady({ kind: 'derive', items: [{ name: 'Amount', formula: '1' }] }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'derive', items: [{ name: 'Half', formula: 'amount / 2' }] }, COLUMNS)).toBe(true);
        expect(draftReady(fresh('join'), COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'join', table: 'tbl_raw002', on: [['email', 'city']], cardinality: 'n:1', fields: null }, COLUMNS)).toBe(true);
        expect(draftReady(fresh('group'), COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'group', by: ['email'], aggregates: [{ name: 'n', fn: 'count', column: '' }] }, COLUMNS)).toBe(true);
        expect(draftReady({ kind: 'group', by: ['email'], aggregates: [{ name: 'total', fn: 'sum', column: '' }] }, COLUMNS)).toBe(false);
        expect(draftReady(fresh('union'), COLUMNS)).toBe(true);
        expect(draftReady(fresh('dedupe'), COLUMNS)).toBe(true);
    });

    it('puts every kind of step a person adds in exactly one of the six groups of the menu', () => {
        expect(STEP_GROUPS.map((g) => g.id)).toEqual(['rows', 'columns', 'combine', 'reshape', 'over_rows', 'model']);
        const listed = STEP_GROUPS.flatMap((g): readonly string[] => g.steps);
        expect([...listed].sort()).toEqual([...STEP_CHOICES].sort());
    });

    it('a step turning values into columns: read back and spelled the same, ready once it names its rows, column, value and values', () => {
        const step: RecipeStep = { pivot: { by: ['email'], column: 'city', value: 'amount', fn: 'max', columns: [{ value: 'Ede', name: 'ede' }, { value: 2026, name: 'y2026' }] } };
        const draft = draftOf(step);
        expect(draft).not.toBeNull();
        expect(stepOf(draft!, COLUMNS)).toEqual(step);
        expect(draftReady(draft!, COLUMNS)).toBe(true);
        expect(draftReady({ ...draft!, columns: [] } as typeof draft & object, COLUMNS)).toBe(false);
        expect(draftReady({ ...draft!, by: ['city'] } as typeof draft & object, COLUMNS)).toBe(false);
    });

    it('offers the different values of a column in the preview, in the order they show, at most the cap', () => {
        const rows = [{ q: 'Q2' }, { q: 'Q1' }, { q: 'Q2' }, { q: '' }, { q: null }, { q: 'Q3' }];
        expect(valuesInPreview(rows, 'q', 0)).toEqual(['Q2', 'Q1', 'Q3']);
        expect(valuesInPreview(rows, 'q', 2)).toEqual(['Q2', 'Q1']);
    });
});
