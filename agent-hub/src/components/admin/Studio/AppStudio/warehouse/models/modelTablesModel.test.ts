import { describe, expect, it } from 'vitest';
import { accessText, columnNameOf, deriveStep, filterStep, stepText, stepsOf } from './modelTablesModel';

const t = (_key: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));
const rawName = (id: string) => (id === 'tbl_raw001' ? 'Contacts (raw)' : id);

describe('modelTablesModel', () => {
    it('says every step as a sentence, without an id', () => {
        expect(stepText({ from: 'tbl_raw001' }, rawName, t)).toBe('Start with Contacts (raw)');
        expect(stepText({ filter: { match: 'any', filters: [{ field: 'amount', op: 'gte', value: 3 }, { field: 'email', op: 'isNull' }] } }, rawName, t))
            .toBe('Keep the rows where amount is at least 3 or email is empty');
        expect(stepText({ derive: { twice: 'amount * 2' } }, rawName, t)).toBe('New column twice = amount * 2');
        expect(stepText({ group: { by: ['a'], aggregates: {} } }, rawName, t)).toBe('Group by a');
        expect(stepText({ group: { by: ['a', 'b'], aggregates: { total: 'sum(amount)', n: 'count()' } } }, rawName, t)).toBe('Group by a, b: total of amount as total; number of rows as n');
        expect(stepText({ join: { table: 'tbl_raw001', on: [['a', 'b']], cardinality: 'n:1' } }, rawName, t)).toBe('Add the columns of Contacts (raw), matching a with b');
        expect(stepText({ union: { table: 'tbl_raw001' } }, rawName, t)).toBe('Add the rows of Contacts (raw)');
        expect(stepText({ dedupe: { by: ['a'], latest: 'b' } }, rawName, t)).toBe('Keep one row per a: the one with the latest b');
        expect(stepText({ nonsense: 1 }, rawName, t)).toBe('A step this screen cannot show');
    });

    it('builds the steps a person adds as the recipe language spells them', () => {
        expect(filterStep('amount', 'gte', '3', true)).toEqual({ filter: { filters: [{ field: 'amount', op: 'gte', value: 3 }] } });
        expect(filterStep('email', 'eq', '007', false)).toEqual({ filter: { filters: [{ field: 'email', op: 'eq', value: '007' }] } });
        expect(filterStep('email', 'isNull', 'x', false)).toEqual({ filter: { filters: [{ field: 'email', op: 'isNull' }] } });
        expect(deriveStep('twice', 'amount * 2')).toEqual({ derive: { twice: 'amount * 2' } });
        expect(columnNameOf('Total price €')).toBe('total_price');
        expect(columnNameOf('2nd')).toBe('c_2nd');
        expect(stepsOf({ steps: [{ kind: 'from', body: 'tbl_raw001' }] })).toEqual([{ from: 'tbl_raw001' }]);
    });

    it('says who reads a table by the names of its roles', () => {
        const roles = [{ key: 'staff', name: 'Staff' }];
        expect(accessText({ access: { roles: [], rowRules: [], rowFilters: {} } }, roles, t)).toBe('Only you');
        expect(accessText({ access: { roles: ['staff'], rowRules: [], rowFilters: {} } }, roles, t)).toBe('Read by Staff');
    });
});
