import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { DataGraph, ModelTablesApi, ModelTableView } from '@/api/studioWarehouseModels';
import { RUN } from '../warehouse.testkit';
import DataMapList from './DataMapList';
import HeldRows from './HeldRows';
import { ImpactConfirm } from './ImpactList';

/**
 * The Map tab as a list (every source and table by layer, what it reads, what reads it, the screens
 * on it), the held rows of a model table with the owner's two choices, and the impact list the panel
 * asks about before steps that drop a field in use are saved.
 */

const GRAPH: DataGraph = {
    nodes: [
        { id: 'src_1', key: 'src_1', name: 'Shop', kind: 'source' },
        { id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', kind: 'raw' },
        { id: 'tbl_mod001', key: 'orders', name: 'Orders', kind: 'model' },
        { id: 'tbl_mod002', key: 'per_month', name: 'Revenue per month', kind: 'model' },
    ],
    edges: [
        { from: 'src_1', to: 'tbl_raw001', kind: 'loads' },
        { from: 'tbl_raw001', to: 'tbl_mod001', kind: 'reads' },
        { from: 'tbl_mod001', to: 'tbl_mod002', kind: 'reads' },
    ],
    screens: [{ id: 'scr_1', name: 'Dashboard', tables: ['tbl_mod002'] }],
};

function api(over: Partial<ModelTablesApi> = {}): ModelTablesApi {
    return {
        list: vi.fn(), create: vi.fn(), preview: vi.fn(), setRecipe: vi.fn(), refresh: vi.fn(), setAccess: vi.fn(),
        decideHeld: vi.fn(async (_a: string, _t: string, decision: 'approve' | 'reject') => ({ decision, jobId: decision === 'approve' ? '7' : null })),
        impact: vi.fn(async () => ({ impact: [] })),
        graph: vi.fn(async () => GRAPH),
        ...over,
    } as ModelTablesApi;
}

const HELD_TABLE = (held: boolean): ModelTableView => ({
    id: 'tbl_mod001', key: 'orders', name: 'Orders', from: null, steps: [], refresh: 'manual', fields: [], columns: [], errors: [], rows: 3,
    access: { roles: [], rowRules: [], rowFilters: {} }, held,
    lastRun: RUN({ kind: 'refresh', tableId: 'tbl_mod001', sourceId: null, status: 'failed', errorCode: 'check_held', error: '1 check(s) failed: "At most four": the number of rows is outside its range.' }),
});

describe('the map of the data, held rows and the impact list', () => {
    it('lists every source and table by layer with what it reads, what reads it and its screens', async () => {
        renderWithClient(<DataMapList appId="app-1" api={api()} />);
        expect(await screen.findByText('Revenue per month')).toBeInTheDocument();
        expect(screen.getByText('Reads: Orders')).toBeInTheDocument();
        expect(screen.getByText('On screens: Dashboard')).toBeInTheDocument();
        expect(screen.getByText('Loads into: Orders (raw)')).toBeInTheDocument();
        expect(screen.getByText('Loaded from: Shop')).toBeInTheDocument();
        expect(screen.getByRole('region', { name: 'Model tables' })).toBeInTheDocument();
    });

    it('shows held rows with why, and lets the owner let them through or turn them down', async () => {
        const a = api();
        const { rerender } = renderWithClient(<HeldRows api={a} appId="app-1" table={HELD_TABLE(true)} />);
        expect(screen.getByText('New rows wait for you')).toBeInTheDocument();
        expect(screen.getByText('Which checks failed')).toBeInTheDocument();
        expect(screen.getByText(/At most four/, { selector: 'p' })).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Let them through' }));
        await waitFor(() => expect(a.decideHeld).toHaveBeenCalledWith('app-1', 'tbl_mod001', 'approve'));
        await userEvent.click(screen.getByRole('button', { name: 'Turn them down' }));
        await waitFor(() => expect(a.decideHeld).toHaveBeenCalledWith('app-1', 'tbl_mod001', 'reject'));
        rerender(<HeldRows api={a} appId="app-1" table={HELD_TABLE(false)} />);
        expect(screen.queryByTestId('held-rows')).not.toBeInTheDocument();
    });

    it('rows a changed recipe held show the sentence in the person\'s words, not the run log\'s English', () => {
        const error = 'The changed recipe gives 190 rows where the live table has 200, and 3 of 4 groups differ in their row count or their sums.';
        const table = { ...HELD_TABLE(true), lastRun: RUN({
            kind: 'refresh', tableId: 'tbl_mod001', sourceId: null, status: 'failed', errorCode: 'check_held', error,
            problem: { reason: 'recipe_shifted', key: 'studio_warehouse.problem.recipe_shifted', values: { rowsNext: 190, rowsLive: 200, shifted: 3, groups: 4 }, text: 'The changed steps give 190 rows where the table now has 200, and in 3 of 4 groups the number of rows or a total is different.' },
        }) };
        renderWithClient(<HeldRows api={api()} appId="app-1" table={table} />);
        expect(screen.getByText(/The changed steps give 190 rows where the table now has 200/)).toBeInTheDocument();
        expect(screen.queryByText('Which checks failed')).not.toBeInTheDocument();
        expect(screen.queryByText(/live table/)).not.toBeInTheDocument();
    });

    it('asks before steps that drop a field in use are saved, with what they break', async () => {
        const onConfirm = vi.fn();
        renderWithClient(<ImpactConfirm onCancel={vi.fn()} onConfirm={onConfirm} items={[
            { kind: 'model_table', tableId: 'tbl_mod002', name: 'Revenue per month', why: 'breaks' },
            { kind: 'screen', screenId: 'scr_1', name: 'Dashboard' },
        ]} />);
        expect(screen.getByText(/The model table "Revenue per month" stops refreshing \(it keeps its rows from before\)/)).toBeInTheDocument();
        expect(screen.getByText(/The screen "Dashboard" shows it/)).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
        expect(onConfirm).toHaveBeenCalled();
    });
});
