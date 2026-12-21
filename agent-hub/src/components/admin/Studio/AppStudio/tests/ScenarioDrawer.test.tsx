import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestsView from './TestsView';
import type { TestsApi, TestsList, TestSummary, TestWrite } from './testsApi';

const summary: TestSummary = {
    id: 'test-1', kind: 'access', name: 'Visible rows', label: 'Access', target: {}, status: 'not_run',
    revision: 1, origin: 'ai', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null,
};
const catalog: TestsList = {
    tests: [], coverage: { actions: { covered: 0, total: 2, uncovered: ['save', 'private'] } },
    screens: [{ id: 'page', name: 'Contact', nodes: [] }, { id: 'private', name: 'Internal', nodes: [] }],
    personas: [{ key: 'rep', label: 'Rep', role: 'sales' }],
    scenarios: {
        tables: [{ id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [{ key: 'amount', name: 'Amount' }] }],
        triggers: [
            { id: 'trg', actionId: 'save', tableId: 'tbl_orders', on: ['create'], enabled: true },
            { id: 'trg_update', actionId: 'save', tableId: 'tbl_orders', on: ['update', 'delete'], enabled: false },
        ],
        public: { screenIds: ['page'], actionIds: ['save'] },
    },
};

function setup(existing?: { kind: string; spec: Record<string, unknown>; target: TestSummary['target'] }) {
    const test = { ...summary, ...existing };
    const api = {
        list: vi.fn(async () => ({ ...catalog, tests: existing ? [test] : [] })),
        get: vi.fn(async () => ({ test: { ...test, spec: existing?.spec ?? {} }, revisions: [] })),
        create: vi.fn(async (_id: string, write: TestWrite) => ({ test: { ...summary, ...write } })),
        revise: vi.fn(async () => ({ test })), run: vi.fn(), confirm: vi.fn(), remove: vi.fn(),
        baseline: vi.fn(async () => ({ revision: 0, approved: null, proposed: null, platformOnly: false })),
        approveBaseline: vi.fn(), dropBaselineProposal: vi.fn(),
    } satisfies TestsApi;
    renderWithClient(<TestsView appId="app" actionIds={['save', 'private']} api={api} />);
    return { api, user: userEvent.setup() };
}
afterEach(cleanup);

async function choose(kind: string) {
    const { user, api } = setup();
    await user.click(await screen.findByRole('button', { name: 'New test' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Kind of test' }), kind);
    await user.type(await screen.findByLabelText('Name'), 'Check');
    return { user, api };
}

describe('tool-authored scenarios in the Tests tab', () => {
    it('distinguishes triggers of the same action by table and event and updates the proposed write', async () => {
        const { user } = await choose('trigger');
        const triggers = screen.getByLabelText('Record trigger');
        expect(within(triggers).getByRole('option', { name: 'Orders · Add a row' })).toBeVisible();
        await user.selectOptions(triggers, 'Orders · Change a row, Remove a row · Disabled');
        expect(triggers).toHaveValue('trg_update');
        expect(screen.getByLabelText('Change to simulate')).toHaveValue('update');
    });

    it('saves a record trigger with a typed write, actor and independent expected trigger count', async () => {
        const { user, api } = await choose('trigger');
        await user.selectOptions(screen.getByLabelText('Change to simulate'), 'update');
        await user.type(screen.getByLabelText('Row key from test data'), 'order1');
        await user.selectOptions(screen.getByLabelText('Set a field'), 'amount');
        await user.type(screen.getByLabelText('Amount'), '42');
        await user.selectOptions(screen.getByLabelText('Test as'), 'persona:rep');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app', {
            name: 'Check', kind: 'trigger', target: { triggerId: 'trg' }, intent: null,
            spec: { as: 'persona:rep', write: { table: 'orders', event: 'update', row: 'order1', values: { amount: 42 } }, expect: [{ path: 'fired', op: 'eq', value: 1 }] },
        }));
    });

    it('saves automatic access checks with an optional persona, filter and exact read count', async () => {
        const { user, api } = await choose('access');
        await user.click(screen.getByRole('button', { name: 'Add a read check' }));
        await user.selectOptions(screen.getByLabelText('Filter by field'), 'amount');
        await user.type(screen.getByLabelText('Amount'), '15');
        const count = screen.getByLabelText('Expected visible rows');
        await user.clear(count);
        await user.type(count, '2');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app', {
            name: 'Check', kind: 'access', target: {}, intent: null,
            spec: { probes: [{ as: 'persona:rep', table: 'orders', read: { count: 2, where: { amount: 15 } } }] },
        }));
    });

    it('restricts visitors to public targets and never sends an editor persona or reach check', async () => {
        const { user, api } = await choose('public');
        expect(within(screen.getByLabelText('Screen')).getAllByRole('option')).toHaveLength(1);
        expect(screen.queryByLabelText('Looks at it as')).toBeNull();
        expect(screen.queryByText(/Check the buttons/)).toBeNull();
        await user.type(screen.getByLabelText('Text the page must show'), 'Contact us');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app', {
            kind: 'public', name: 'Check', intent: null, target: { screenId: 'page' },
            spec: { journey: [], expect: [{ path: 'dom.text', op: 'contains', value: 'Contact us' }] },
        }));
    });

    it('only offers actions wired to the public page', async () => {
        const { user, api } = await choose('public');
        await user.selectOptions(screen.getByLabelText('What the visitor tests'), 'action');
        const select = screen.getByLabelText('Action');
        expect(within(select).getAllByRole('option')).toHaveLength(1);
        expect(select).toHaveValue('save');
        await user.type(screen.getByLabelText('Name'), 'Send');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app', expect.objectContaining({ kind: 'public', target: { actionId: 'save' } })));
    });

    it('edits an MCP access probe without converting the test to an action or losing its filter', async () => {
        const probe = { as: 'persona:rep', table: 'orders', read: { count: 0, where: { amount: 15 } } };
        const { user, api } = setup({ kind: 'access', target: {}, spec: { probes: [probe] } });
        await user.click(await screen.findByRole('button', { name: 'Visible rows' }));
        expect(await screen.findByLabelText('Amount')).toHaveValue('15');
        expect(screen.queryByTestId('spec-form')).toBeNull();
        const count = screen.getByLabelText('Expected visible rows');
        await user.clear(count);
        await user.type(count, '1');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.revise).toHaveBeenCalledWith('app', summary.id, {
            expectRevision: summary.revision, spec: { probes: [{ ...probe, read: { ...probe.read, count: 1 } }] }, intent: null,
        }));
    });

    it('never runs the last valid spec after an unfinished screen edit', async () => {
        const spec = { journey: [], expect: [{ path: 'dom.text', op: 'contains', value: 'Sent' }] };
        const { user, api } = setup({ kind: 'screen', target: { screenId: 'page' }, spec });
        await user.click(await screen.findByRole('button', { name: 'Visible rows' }));
        const shows = await screen.findByLabelText('Text the page must show');
        await user.clear(shows);
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();
        expect(api.run).not.toHaveBeenCalled();
        await user.type(shows, 'Sent!');
        expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled();
    });

    it('keeps additional visitor checks added through MCP when the first text changes', async () => {
        const text = (value: string) => ({ path: 'dom.text', op: 'contains', value });
        const spec = { journey: [], expect: [text('Welcome'), text('Order')], mock: { save: {} } };
        const { user, api } = setup({ kind: 'public', target: { screenId: 'page' }, spec });
        await user.click(await screen.findByRole('button', { name: 'Visible rows' }));
        const shows = await screen.findByLabelText('Text the page must show');
        await user.clear(shows);
        await user.type(shows, 'Sent');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.revise).toHaveBeenCalledWith('app', summary.id, {
            expectRevision: summary.revision, spec: { ...spec, expect: [text('Sent'), text('Order')] }, intent: null,
        }));
    });
});
