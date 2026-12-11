import { describe, expect, it } from 'vitest';
import { draftOf } from './measureEdit';
import { previewLines, previewPlan } from './measurePreview';

// The numbers in a measure's panel: the lines add up to the total, the rows without a date are a
// line of their own, and a saved measure is read the way its screens read it.

const DEALS = {
    id: 'tbl_deals1', key: 'deals', name: 'Deals',
    fields: [
        { key: 'amount', name: 'Amount', type: 'number' },
        { key: 'stage', name: 'Stage', type: 'select', options: [{ value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] },
        { key: 'closed_on', name: 'Closed', type: 'date' },
    ],
};
const ACCOUNTS = { id: 'tbl_acct01', key: 'accounts', name: 'Accounts', fields: [{ key: 'name', type: 'text' }] };
const MODEL = { tables: [ACCOUNTS, DEALS] };
const WON = { id: 'msr_000001', key: 'won', name: 'Won', table: 'deals', agg: { fn: 'sum', field: 'amount' }, dateField: 'closed_on', where: [{ field: 'stage', op: 'eq', value: 'won' }] };

describe('the numbers before saving', () => {
    it('with a date: the months, the rows without a date and the total of every row, adding up', () => {
        const draft = { ...draftOf(null, MODEL), name: 'All', table: 'deals', fn: 'sum', field: 'amount', dateField: 'closed_on' };
        const plan = previewPlan(draft, MODEL, null, { byForm: true });
        expect(plan?.reads.map((r) => r.id)).toEqual(['months', 'undated', 'total']);
        expect(plan?.reads[0]).toMatchObject({ kind: 'aggregate', tableId: 'tbl_deals1', filters: [{ field: 'closed_on', op: 'isNotNull' }], groupBy: [{ field: 'closed_on', bucket: 'month' }] });
        const preview = previewLines(plan!, {
            months: [{ closed_on_month: '2026-11', value: 14200 }, { closed_on_month: '2026-10', value: 44500 }, { closed_on_month: '2026-09', value: 123000 }, { closed_on_month: '2026-08', value: 120000 }],
            undated: [{ value: 212300 }],
            total: [{ value: 514000 }],
        });
        expect(preview.rows).toEqual([
            { period: '2026-08', value: 120000, kind: 'period' },
            { period: '2026-09', value: 123000, kind: 'period' },
            { period: '2026-10', value: 44500, kind: 'period' },
            { period: '2026-11', value: 14200, kind: 'period' },
            { period: null, value: 212300, kind: 'undated' },
            { period: null, value: 514000, kind: 'total' },
        ]);
        const lines = preview.rows.filter((r) => r.kind !== 'total').reduce((s, r) => s + (r.value ?? 0), 0);
        expect(lines).toBe(514000);
    });

    it('more months than it shows: the months before them are one line, so a sum still adds up', () => {
        const draft = { ...draftOf(null, MODEL), name: 'All', table: 'deals', fn: 'count', field: '', dateField: 'closed_on' };
        const plan = previewPlan(draft, MODEL, null, { byForm: true })!;
        const months = Array.from({ length: 13 }, (_, i) => ({ closed_on_month: `2025-${String(12 - i).padStart(2, '0')}`, value: 1 }));
        months[12] = { closed_on_month: '2024-12', value: 1 };
        const preview = previewLines(plan, { months, undated: [{ value: 0 }], total: [{ value: 20 }] });
        expect(preview.rows[0]).toEqual({ period: null, value: 8, kind: 'earlier' });
        expect(preview.rows.at(-1)).toEqual({ period: null, value: 20, kind: 'total' });
        expect(preview.rows.filter((r) => r.kind === 'period')).toHaveLength(12);
        expect(preview.rows.some((r) => r.kind === 'undated')).toBe(false);
    });

    it('a saved measure, its rule unchanged, is read as its screens read it; a changed rule as a draft', () => {
        const plan = previewPlan({ ...draftOf(WON, MODEL), name: 'Renamed' }, MODEL, WON, { byForm: true })!;
        expect(plan.reads).toEqual([
            { id: 'months', kind: 'measures', measures: ['won'], by: [{ date: 'closed_on', level: 'month', as: 'closed_on_month' }], filters: [{ field: 'closed_on', op: 'isNotNull' }], sort: [{ by: 'closed_on_month', dir: 'desc' }], limit: 13 },
            { id: 'undated', kind: 'measures', measures: ['won'], filters: [{ field: 'closed_on', op: 'isNull' }] },
            { id: 'total', kind: 'measures', measures: ['won'] },
        ]);
        const changed = previewPlan({ ...draftOf(WON, MODEL), field: 'amount', fn: 'avg' }, MODEL, WON, { byForm: true })!;
        expect(changed.reads[2]).toEqual({ id: 'total', kind: 'aggregate', tableId: 'tbl_deals1', aggregates: [{ fn: 'avg', as: 'value', field: 'amount' }], filters: [{ field: 'stage', op: 'eq', value: 'won' }] });
    });

    it('a rule the AI builder wrote travels with a changed draft, and one an aggregate cannot say is named as left out', () => {
        const open = { ...WON, key: 'open', where: [{ field: 'stage', op: 'notIn', value: ['won', 'lost'] }, { path: 'account.region', op: 'eq', value: 'north' }] };
        const plan = previewPlan({ ...draftOf(open, MODEL), fn: 'count', field: '' }, MODEL, open, { byForm: true })!;
        expect(plan.reads[2].filters).toEqual([{ field: 'stage', op: 'notIn', value: ['won', 'lost'] }]);
        expect(plan.leavesOut).toBe(true);
        expect(previewLines(plan, { months: [], undated: [], total: [{ value: 3 }] }).leavesOut).toBe(true);
    });

    it('a date over a relation gets a column name of its own; a measure kept per quarter is split per quarter', () => {
        const since = { ...WON, key: 'by_since', dateField: 'account.since' };
        const months = previewPlan(draftOf(since, MODEL), MODEL, since, { byForm: false })!.reads[0];
        expect(months).toMatchObject({ by: [{ date: 'account.since', level: 'month', as: 'account_since_month' }], sort: [{ by: 'account_since_month', dir: 'desc' }] });
        const quarterly = { ...WON, key: 'per_quarter', grain: 'quarter' };
        const plan = previewPlan(draftOf(quarterly, MODEL), MODEL, quarterly, { byForm: false })!;
        expect(plan.reads[0]).toMatchObject({ by: [{ date: 'closed_on', level: 'quarter', as: 'closed_on_quarter' }] });
        expect(plan.monthColumn).toBe('closed_on_quarter');
        expect(previewLines(plan, { months: [{ closed_on_quarter: '2026-Q3', per_quarter: 5 }], undated: [], total: [{ per_quarter: 5 }] }).rows[0]).toEqual({ period: '2026-Q3', value: 5, kind: 'period' });
    });

    it('a measure the form cannot express is still read as its screens read it', () => {
        const last = { id: 'msr_000002', key: 'latest', table: 'tbl_deals1', agg: { fn: 'last', field: 'amount', orderBy: 'closed_on' } };
        expect(previewPlan(draftOf(last, MODEL), MODEL, last, { byForm: false })?.reads).toEqual([{ id: 'total', kind: 'measures', measures: ['latest'] }]);
    });
});
