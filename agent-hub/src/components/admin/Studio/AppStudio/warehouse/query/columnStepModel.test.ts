import { describe, expect, it } from 'vitest';
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { stepText } from '../models/modelTablesModel';
import { monthOfColumn } from './columnStepModel';
import { STEP_CHOICES, draftOf, draftReady, newDraft, stepOf } from './stepModel';

const COLUMNS: RecipeColumn[] = [
    { key: 'label', type: 'text', reads: [], how: 'pass' }, { key: 'amount', type: 'number', reads: [], how: 'pass' },
    { key: 'jan', type: 'number', reads: [], how: 'pass' }, { key: 'feb', type: 'number', reads: [], how: 'pass' }, { key: 'mrt', type: 'number', reads: [], how: 'pass' },
];
const t = (_key: string, fallback: string, values?: Record<string, string | number>) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values?.[k] ?? ''));

describe('columnStepModel', () => {
    it('reads every new kind of step back into a draft and spells the draft as the same step', () => {
        const steps: RecipeStep[] = [
            { keep: ['label', 'amount'] },
            { rename: { label: 'invoice_no', amount: 'total' } },
            { retype: { label: { to: 'number', decimal: ',' }, amount: { to: 'text' } } },
            { retype: { label: { to: 'date', order: 'dmy' } } },
            { unpivot: { columns: ['jan', 'feb', 'mrt'], name: 'month', value: 'budget', year: 2026 } },
            { unpivot: { columns: ['jan', 'feb'], name: 'column', value: 'v' } },
            { conditional: { name: 'size', cases: [{ when: 'amount >= 10000', then: "'Large'" }], else: "'Small'" } },
            { sort: [{ column: 'amount', desc: true }, { column: 'label' }] },
            { join: { table: 'tbl_raw002', on: [['label', 'city']], cardinality: 'n:1', rows: 'matched' } },
        ];
        for (const step of steps) {
            const draft = draftOf(step);
            expect(draft, JSON.stringify(step)).not.toBeNull();
            expect(stepOf(draft!, COLUMNS)).toEqual(step);
            expect(draftReady(draft!, COLUMNS), JSON.stringify(step)).toBe(true);
        }
    });

    it('starts every new kind with a draft over the columns there are; month columns are found by their names', () => {
        for (const kind of STEP_CHOICES) expect(newDraft(kind, COLUMNS, []).kind).toBe(kind);
        expect(newDraft('unpivot', COLUMNS, [])).toMatchObject({ columns: ['jan', 'feb', 'mrt'] });
        expect(newDraft('retype', COLUMNS, [])).toMatchObject({ items: [{ column: 'label', to: 'number', decimal: ',', order: 'dmy' }] });
        expect(monthOfColumn('okt_2026')).toBe(10);
        expect(monthOfColumn('amount')).toBeNull();
    });

    it('spells a decimal sign or a date order only where a text is read', () => {
        expect(stepOf({ kind: 'retype', items: [{ column: 'amount', to: 'text', decimal: ',', order: 'dmy' }] }, COLUMNS)).toEqual({ retype: { amount: { to: 'text' } } });
        expect(stepOf({ kind: 'retype', items: [{ column: 'label', to: 'bool', decimal: ',', order: 'dmy' }] }, COLUMNS)).toEqual({ retype: { label: { to: 'bool' } } });
        expect(stepOf({ kind: 'join', table: 'x', on: [['label', 'y']], cardinality: 'n:1', fields: null, rows: 'all' }, COLUMNS)).toEqual({ join: { table: 'x', on: [['label', 'y']], cardinality: 'n:1' } });
    });

    it('is not ready with too little: one column to unpivot, a year that is no year, a condition without a value, a name twice', () => {
        expect(draftReady({ kind: 'unpivot', columns: ['jan'], name: 'm', value: 'v', year: '' }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'unpivot', columns: ['jan', 'feb'], name: 'm', value: 'v', year: '20x6' }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'unpivot', columns: ['jan', 'feb'], name: 'v', value: 'v', year: '' }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'conditional', name: 'size', cases: [{ when: 'amount > 1', then: '' }], otherwise: '' }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'rename', items: [{ from: 'label', to: 'x' }, { from: 'amount', to: 'X' }] }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'keep', columns: [] }, COLUMNS)).toBe(false);
        expect(draftReady({ kind: 'sort', items: [{ column: 'amount', desc: false }, { column: 'amount', desc: true }] }, COLUMNS)).toBe(false);
    });

    it('says every new step as a sentence, and what a merge keeps', () => {
        const name = (id: string) => (id === 'tbl_c' ? 'Customers' : id);
        expect(stepText({ retype: { label: { to: 'number', decimal: ',' }, d: { to: 'date', order: 'dmy' } } }, name, t)).toBe('Read label as a number (comma as decimal sign), d as a date');
        expect(stepText({ unpivot: { columns: ['jan', 'feb'], name: 'month', value: 'budget', year: 2026 } }, name, t)).toBe('Turn 2 month columns of 2026 into rows: month and budget');
        expect(stepText({ conditional: { name: 'size', cases: [{ when: 'amount >= 10000', then: "'Large'" }], else: "'Small'" } }, name, t)).toBe("New column size: 'Large' when amount >= 10000, else 'Small'");
        expect(stepText({ sort: [{ column: 'amount', desc: true }] }, name, t)).toBe('Sort the preview by amount, highest first');
        expect(stepText({ keep: ['a', 'b'] }, name, t)).toBe('Keep 2 columns: a, b');
        expect(stepText({ rename: { a: 'b' } }, name, t)).toBe('Rename a to b');
        expect(stepText({ join: { table: 'tbl_c', on: [['c', 'd']], cardinality: 'n:1', rows: 'unmatched' } }, name, t)).toBe('Add the columns of Customers, matching c with d; only the rows without a match');
    });
});
