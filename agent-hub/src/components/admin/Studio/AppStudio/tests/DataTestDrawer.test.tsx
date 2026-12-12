import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestsView from './TestsView';
import type { DataInfo, TestsApi, TestSummary, TestWrite } from './testsApi';

/**
 * A data test in the Tests view: the kinds the app can be tested with are offered, the rows are typed
 * into grids, an empty box is left out, and the save sends the spec the server reads. A measure
 * test is offered to an editor who is not the owner (no raw table), a load test is not.
 */

const FIELDS = [{ key: 'ext_id', name: 'External id', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }];
const DATA: DataInfo = {
    sources: [{ id: 'conn_a', name: 'Sales feed', table: 'Sales (raw)', fields: FIELDS, key: ['ext_id'] }],
    recipes: [],
    measures: [{ key: 'revenue', name: 'Revenue', table: 'orders', tableName: 'Orders', fields: [{ key: 'status', name: 'Status', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }] }],
};
const SAVED: TestSummary = {
    id: 't_l', kind: 'load', target: { source: 'conn_a' }, label: 'The load of source "conn_a"', name: 'one wrong row',
    status: 'not_run', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null,
};

const NONE = { covered: 0, total: 0, uncovered: [] as string[] };

function fakeApi(data: DataInfo, tests: TestSummary[] = [], covered = NONE) {
    return {
        list: vi.fn(async () => ({ tests, coverage: { actions: NONE, data: { sources: { ...covered, total: data.sources.length }, recipes: NONE, measures: { ...covered, total: data.measures.length } } }, data })),
        create: vi.fn(async (_app: string, body: TestWrite) => ({ test: { ...SAVED, name: body.name }, saved: 'created' as const, hints: [] })),
        get: vi.fn(), revise: vi.fn(), run: vi.fn(), confirm: vi.fn(), remove: vi.fn(),
    } as unknown as TestsApi & { create: ReturnType<typeof vi.fn> };
}

describe('data tests in the Tests view', () => {
    it('a new load test: the rows are typed, an empty box is left out, the save sends the spec', async () => {
        const user = userEvent.setup();
        const api = fakeApi(DATA);
        renderWithClient(<TestsView appId="app1" actionIds={[]} api={api} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new-load');
        expect(within(form).getByRole('radio', { name: 'Measure' })).toBeTruthy();
        await user.type(within(form).getByLabelText('Name'), 'one wrong row');
        const given = within(form).getByTestId('given-input');
        await user.type(within(given).getByLabelText('External id 1'), 'a1');
        await user.type(within(given).getByLabelText('Amount 1'), 'ten');
        await user.type(within(form).getByLabelText('Rows turned away'), '1');
        await user.click(within(given).getByRole('button', { name: 'Add a row' }));
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({
            kind: 'load', target: { source: 'conn_a' }, name: 'one wrong row',
            spec: { input: [{ ext_id: 'a1', amount: 'ten' }], expect: { rejected: 1 } },
        })));
    });

    it('an editor who is not the owner is offered the measure test only', async () => {
        const user = userEvent.setup();
        renderWithClient(<TestsView appId="app1" actionIds={[]} api={fakeApi({ sources: [], recipes: [], measures: DATA.measures })} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new-measure');
        expect(within(form).getByLabelText('Split by')).toBeTruthy();
        expect(within(form).queryByRole('radio', { name: 'Load of a source' })).toBeNull();
    });

    it('lists a data test by the name of its source, and says how many sources and measures are covered', async () => {
        renderWithClient(<TestsView appId="app1" actionIds={[]} api={fakeApi(DATA, [SAVED], { covered: 1, total: 0, uncovered: [] })} />);
        const row = await screen.findByTestId('test-row');
        expect(within(row).getByText(/The load of source “Sales feed”/)).toBeTruthy();
        expect(within(row).getByText('Load of a source')).toBeTruthy();
        expect(row.textContent).not.toContain('conn_a');
        expect((await screen.findByTestId('tests-coverage-sources')).textContent).toBe('1 of 1 sources covered by a confirmed test');
        expect((await screen.findByTestId('tests-coverage-measures')).textContent).toBe('1 of 1 measures covered by a confirmed test');
    });

    it('shows the checks of the model tables as lines of their own', async () => {
        const api = fakeApi(DATA, [SAVED]);
        const list = await api.list('app1');
        (api.list as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ...list, checks: [{ table: 'Sales', name: 'sales', checks: 2, status: 'held', text: '1 check(s) failed: Not empty.', at: null }] });
        renderWithClient(<TestsView appId="app1" actionIds={[]} api={api} />);
        const lines = await screen.findByTestId('table-checks');
        expect(lines.textContent).toContain('“Sales”: the new rows are held back. 1 check(s) failed: Not empty.');
        expect(lines.textContent).toContain('never change the result');
    });
});
