import { describe, expect, it } from 'vitest';
import { dataKindsOf, emptyForm, formOf, specOf, targetsOf } from './dataTestForm';
import type { DataInfo } from './testsApi';

const FIELDS = [{ key: 'ext_id', name: 'External id', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }];
const DATA: DataInfo = {
    sources: [{ id: 'conn_a', name: 'Sales feed', table: 'Sales (raw)', fields: FIELDS, key: ['ext_id'] }],
    recipes: [{ key: 'sales', name: 'Sales', inputs: [{ key: 'sales_raw', name: 'Sales (raw)', fields: FIELDS }], fields: [...FIELDS, { key: 'double_amount', name: 'Double', type: 'number' }] }],
    measures: [{ key: 'revenue', name: 'Revenue', table: 'orders', tableName: 'Orders', fields: [{ key: 'status', name: 'Status', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }] }],
};

describe('the form of a data test', () => {
    it('offers the kinds the app can be tested with, and nothing for another editor who sees no raw tables', () => {
        expect(dataKindsOf(DATA)).toEqual(['load', 'recipe', 'measure']);
        expect(dataKindsOf({ sources: [], recipes: [], measures: DATA.measures })).toEqual(['measure']);
        expect(dataKindsOf(undefined)).toEqual([]);
        expect(targetsOf('load', DATA)).toEqual([{ key: 'conn_a', name: 'Sales feed' }]);
    });

    it('writes a load test: the source rows as the person typed them, the counts, the expected rows by named columns', () => {
        const form = { ...emptyForm('load', 'conn_a', DATA), inserted: '1', rejected: '1', ordered: true };
        form.given.input = [['a1', '10'], ['a2', 'not a number'], ['', '']];
        form.expected = [['a1', '', '10']];
        const spec = specOf('load', {}, form, DATA, 'Key');
        expect(spec).toEqual({
            input: [{ ext_id: 'a1', amount: '10' }, { ext_id: 'a2', amount: 'not a number' }],
            expect: { inserted: 1, rejected: 1, rows: { rows: [{ _key: 'a1', amount: 10 }], ordered: true } },
        });
    });

    it('writes a recipe test and keeps the parts the form does not show (sums)', () => {
        const form = { ...emptyForm('recipe', 'sales', DATA), count: '3', totals: [{ column: 'amount', by: '', is: '10,5' }] };
        form.given.sales_raw = [['r1', '10,5']];
        form.expected = [['r1', '10.5', '21']];
        const base = { expect: { totals: [{ column: 'amount', is: 10.5 }], count: 99 } };
        const spec = specOf('recipe', base, form, DATA);
        expect(spec).toEqual({
            given: { sales_raw: [{ ext_id: 'r1', amount: 10.5 }] },
            expect: { totals: [{ column: 'amount', is: 10.5 }], count: 3, rows: { rows: [{ ext_id: 'r1', amount: 10.5, double_amount: 21 }] } },
        });
    });

    it('writes a measure test: a split, a persona, the number by hand; and reads it back', () => {
        const form = { ...emptyForm('measure', 'revenue', DATA), splitBy: 'status', as: 'clerk' };
        form.given.orders = [['open', '25']];
        form.expected = [['open', '75'], ['paid', '125']];
        const spec = specOf('measure', { expect: { hidden: ['salary_total'] } }, form, DATA);
        expect(spec).toEqual({
            as: 'persona:clerk', given: { orders: [{ status: 'open', amount: 25 }] }, query: { by: [{ field: 'status' }] },
            expect: { hidden: ['salary_total'], rows: { rows: [{ status: 'open', revenue: 75 }, { status: 'paid', revenue: 125 }] } },
        });
        const back = formOf('measure', 'revenue', spec, DATA);
        expect(back).toMatchObject({ splitBy: 'status', as: 'clerk', expected: [['open', '75'], ['paid', '125']], given: { orders: [['open', '25']] } });
    });

    it('reads a saved load test back into its grids', () => {
        const back = formOf('load', 'conn_a', { input: [{ ext_id: 'a1', amount: '10' }], expect: { rejected: 1, rows: { rows: [{ _key: 'a1' }] } } }, DATA, 'Key');
        expect(back.given.input).toEqual([['a1', '10']]);
        expect(back.expected).toEqual([['a1', '', '']]);
        expect(back.rejected).toBe('1');
    });

    it('writes the sums of a recipe test, whole and per group, and reads them back', () => {
        const form = { ...emptyForm('recipe', 'sales', DATA), totals: [{ column: 'amount', by: '', is: '35' }, { column: 'amount', by: 'ext_id', is: 'a = 10\nb = 25,5' }, { column: '', by: '', is: '1' }] };
        form.given.sales_raw = [['r1', '10']];
        const spec = specOf('recipe', {}, form, DATA);
        expect(spec.expect).toEqual({ totals: [{ column: 'amount', is: 35 }, { column: 'amount', by: 'ext_id', is: { a: 10, b: 25.5 } }] });
        expect(formOf('recipe', 'sales', spec, DATA).totals).toEqual([{ column: 'amount', by: '', is: '35' }, { column: 'amount', by: 'ext_id', is: 'a = 10\nb = 25.5' }]);
    });
});
