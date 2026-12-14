// The model tables' tests: a model table and its view, and a ModelTablesApi whose members are spies
// answering from them (the rows after a step, how many rows each step leaves, a profile, the rows
// set aside). A person's values appear only in what the owner's editor reads.
import { screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { ColumnCheck, ColumnSuggestions, DataGraph, ImpactItem, ModelTablesApi, PublishCounts, RecipeSaveOptions, ModelTablesView, ModelTableView, QuarantineView, RecipeStep, StepMeasure, StepProfile } from '@/api/studioWarehouseModels';
import { RUN } from '../warehouse.testkit';

export const TABLE = (over: Partial<ModelTableView> = {}): ModelTableView => ({
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', from: { id: 'tbl_raw001', name: 'Contacts (raw)' },
    steps: [{ kind: 'from', body: 'tbl_raw001' }], refresh: 'after_upstream',
    fields: [{ key: 'email', name: 'E-mail', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }],
    columns: [{ key: 'email', type: 'text', reads: [], how: 'pass' }, { key: 'amount', type: 'number', reads: [], how: 'pass' }],
    errors: [], rows: 6, access: { roles: [], rowRules: [], rowFilters: {} },
    lastRun: RUN({ kind: 'refresh', tableId: 'tbl_mod001', sourceId: null, inserted: 6 }), ...over,
});

/** A table of things: one row per code, whose region and start date can keep history. */
export const THINGS = (over: Partial<ModelTableView> = {}): ModelTableView => TABLE({
    steps: [{ kind: 'from', body: 'tbl_raw001' }, { kind: 'entity', body: { key: ['code'], columns: ['region', 'since'], rule: 'newest', order: 'since' } }],
    fields: [{ key: 'code', name: 'Code', type: 'text' }, { key: 'region', name: 'Region', type: 'text' }, { key: 'since', name: 'Since', type: 'date' }],
    ...over,
});

export const LIST = (over: Partial<ModelTablesView> = {}): ModelTablesView => ({
    tables: [TABLE()],
    rawTables: [
        { id: 'tbl_raw001', name: 'Contacts (raw)', fields: [{ key: 'email', name: 'E-mail', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }] },
        { id: 'tbl_raw002', name: 'Cities (raw)', fields: [{ key: 'city', name: 'City', type: 'text' }, { key: 'email', name: 'E-mail', type: 'text' }] },
    ],
    roles: [{ key: 'staff', name: 'Staff' }], queryAi: false, ...over,
});

export const PROFILE = (over: Partial<StepProfile> = {}): StepProfile => ({
    index: 0, errors: [], rows: 2, truncated: false, cap: 100_000, leftOut: 0,
    columns: [
        { key: 'email', type: 'text', rows: 2, filled: 2, empty: 0, distinct: 2, min: 'anna@example.test', max: 'bram@example.test', top: [{ value: 'anna@example.test', count: 1 }], personal: 'email' },
        { key: 'amount', type: 'number', rows: 2, filled: 2, empty: null, distinct: 2, min: '1', max: '5', top: [{ value: '5', count: 1 }], personal: null },
    ],
    ...over,
});

export const QUARANTINE = (over: Partial<QuarantineView> = {}): QuarantineView => ({
    total: 0, rows: [], groups: [], truncated: false, keptDays: 14, ...over,
});

export const CHECK = (over: Partial<ColumnCheck> = {}): ColumnCheck => ({
    ok: true, errors: [], name: 'big', expr: 'amount * 10', step: { derive: { big: 'amount * 10' } }, type: 'number', personal: null, reads: ['amount'],
    rows: 6, filled: 6, empty: null, capped: false, cap: 100_000, examples: null, ...over,
});

export const SUGGESTIONS = (over: Partial<ColumnSuggestions> = {}): ColumnSuggestions => ({
    suggestions: [{ ...CHECK({ examples: { of: 2, confirmed: 2, wrong: 0, unknown: 0 } }), matched: 2, of: 2 }], searched: 120, cut: false, columns: ['email', 'amount'], ...over,
});

export function modelApi(view: ModelTablesView) {
    return {
        list: vi.fn(async () => view),
        create: vi.fn(async () => ({ tableId: 'tbl_mod002', jobId: '9' })),
        preview: vi.fn(async (_a: string, input: { upTo?: number }): ReturnType<ModelTablesApi['preview']> => ({
            columns: [{ key: 'email', type: 'text', reads: [], how: 'pass' }, { key: 'amount', type: 'number', reads: [], how: 'pass' }],
            rows: input.upTo === 0 ? [{ email: 'anna@example.test', amount: 1 }, { email: 'bram@example.test', amount: 5 }] : [{ email: 'bram@example.test', amount: 5 }], errors: [], truncated: false,
        })),
        measure: vi.fn(async (_a: string, input: { steps: unknown[] }): Promise<{ steps: StepMeasure[]; cap: number }> => ({ cap: 100_000, steps: input.steps.map((_s, index) => ({ index, rows: index === 0 ? 2 : 1, capped: false, problem: null })) })),
        profile: vi.fn(async () => PROFILE()),
        quarantine: vi.fn(async () => QUARANTINE()),
        columnCheck: vi.fn(async (_a: string, input: { name: string; expr: string }) => CHECK({ name: input.name, expr: input.expr, step: { derive: { [input.name]: input.expr } } })),
        columnSuggest: vi.fn(async () => SUGGESTIONS()),
        check: vi.fn(async (_a: string, _t: string, input: import('@/api/studioWarehouseModels').CheckInput) => ({ saved: input.action !== 'review', failures: 2 })),
        setRecipe: vi.fn(async (_a: string, _t: string, _steps: RecipeStep[], _opts?: RecipeSaveOptions) => ({ tableId: 'tbl_mod001', jobId: '10' })),
        refresh: vi.fn(async () => ({ jobId: '11', existing: false })),
        setAccess: vi.fn(async () => ({ tableId: 'tbl_mod001', roles: ['staff'] })),
        decideHeld: vi.fn(async () => ({ decision: 'approve', jobId: '12' })),
        impact: vi.fn(async (): Promise<{ impact: ImpactItem[] }> => ({ impact: [] })),
        graph: vi.fn(async (): Promise<DataGraph> => ({ nodes: [], edges: [], screens: [] })),
        compare: vi.fn(async (): Promise<PublishCounts> => ({ rowsLive: 6, rowsNext: 5, changed: 2, added: 0, removed: 1, byGroup: true })),
    } satisfies ModelTablesApi;
}

/** The group of the step menu each plain choice sits in (stepModel.ts STEP_GROUPS), by the English words. */
const GROUP_OF: Readonly<Record<string, string>> = {
    'Keep only some rows': 'Rows', 'Keep the newest row per key': 'Rows', 'Sort the preview': 'Rows',
    'Add a column from a formula': 'Columns', 'Add a column by giving results': 'Columns', 'Add a column with conditions': 'Columns',
    'Add columns from another table': 'Combine', 'Add the rows of another table': 'Combine',
    'Group the rows and add up': 'Reshape', 'Turn month columns into rows': 'Reshape', 'Turn values into columns': 'Reshape',
};

/** Pick a plain choice of the step menu: its group opened first (unless it is open), then the choice. */
export async function chooseStep(user: ReturnType<typeof userEvent.setup> | typeof userEvent, choice: string): Promise<void> {
    const menu = await screen.findByTestId('step-menu');
    const group = within(menu).getByRole('button', { name: GROUP_OF[choice] });
    if (group.getAttribute('aria-expanded') !== 'true') await user.click(group);
    await user.click(within(menu).getByRole('button', { name: choice }));
}
