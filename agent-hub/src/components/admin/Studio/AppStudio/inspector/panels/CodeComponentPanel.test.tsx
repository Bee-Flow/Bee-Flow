import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { codeApp, inCodeEditor } from '../../code/codeEditor.testkit';
import { findNode } from '../../state/definitionOps';
import type { AppDefinition, AppNode } from '../appDefinition';
import { getInspectorForType, getPanelCoverage } from '../registry';
import './CodeComponentPanel';
import { labelOf } from './CodeComponentInputs';

const ID = 'cmp_code00001';

function panel(props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
    const base = codeApp(extra);
    const section = base.screens?.[0]?.sections?.[0];
    if (!section) throw new Error('codeApp has a section');
    section.children = [{ id: ID, type: 'code_component', visible: true, style: { span: 12 }, props: { component: 'OrderTable', values: {}, events: {}, ...props } }];
    const Panel = getInspectorForType('code_component');
    const onCommit = vi.fn<(def: AppDefinition) => void>();
    if (!Panel) throw new Error('no panel for code_component');
    render(inCodeEditor(<Panel node={findNode(base, ID)?.node as AppNode} definition={base} onCommit={onCommit} />, base));
    const committed = () => findNode(onCommit.mock.calls.at(-1)?.[0], ID)?.node.props as Record<string, unknown>;
    return { committed, user: userEvent.setup() };
}

describe('CodeComponentPanel', () => {
    it('is the panel of code_component and claims every prop of the instance', () => {
        expect(getPanelCoverage('code_component')).toEqual({ props: ['component', 'values', 'events', 'queries', 'vars', 'targets', 'enabled', 'design'] });
    });

    it('a place without a component says so and offers the declared components by their own label', async () => {
        const { user, committed } = panel({ component: undefined });
        expect(screen.getByRole('alert')).toHaveTextContent('Choose which code component this place shows');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Component' }), 'Order table');
        expect(committed().component).toBe('OrderTable');
    });

    it('switching to another component keeps only what the new one declares the same way, so the place still saves', async () => {
        const order = (codeApp().codeComponents as Record<string, Record<string, unknown>>).OrderTable;
        const chart = { ...order, label: 'Sales chart', entry: 'components/SalesChart/index.tsx', events: {}, props: { tone: (order.props as Record<string, unknown>).tone, title: { type: 'number' } } };
        const { user, committed } = panel(
            { values: { tone: { kind: 'static', value: 'calm' }, title: { kind: 'static', value: 'Open' } }, events: { approve: 'act_ok' } },
            { codeComponents: { OrderTable: { ...order, events: { approve: {} } }, SalesChart: chart }, actions: { act_ok: { kind: 'sequence', name: 'Approve order', steps: [] } } },
        );
        await user.selectOptions(screen.getByRole('combobox', { name: 'Component' }), 'Sales chart');
        expect(committed()).toMatchObject({ component: 'SalesChart', values: { tone: { kind: 'static', value: 'calm' } }, events: {} });
        expect(committed().values).not.toHaveProperty('title');
        expect(committed()).not.toHaveProperty('vars');
    });

    it('marks a required setting without a value, also one only the builder can fill (data)', () => {
        const order = (codeApp().codeComponents as Record<string, Record<string, unknown>>).OrderTable;
        const props = { ...(order.props as Record<string, unknown>), orders: { type: 'binding', label: 'Orders', required: true, bindingKinds: ['records'], shape: { fields: { name: 'string' } } } };
        panel({}, { codeComponents: { OrderTable: { ...order, props } } });
        expect(screen.getByText(/Still to fill in before the app can go live: Orders\./)).toBeInTheDocument();
    });

    it('turns one instance off', async () => {
        const { user, committed } = panel();
        await user.click(screen.getByRole('switch', { name: 'Show this instance' }));
        expect(committed().enabled).toBe(false);
    });

    it('sets a fixed value per simple prop the component declares, starting from its default', async () => {
        const { user, committed } = panel({ values: { tone: { kind: 'static', value: 'calm' } } });
        await user.type(screen.getByDisplayValue('Orders'), '!');
        expect(committed().values).toEqual({ tone: { kind: 'static', value: 'calm' }, title: { kind: 'static', value: 'Orders!' } });
        await user.selectOptions(screen.getByRole('combobox', { name: 'Tone' }), 'loud');
        expect((committed().values as Record<string, unknown>).tone).toEqual({ kind: 'static', value: 'loud' });
    });

    it('wires each declared event to an action, each target to a screen and each variable to an app variable; nothing picked is nothing reached', async () => {
        const decl = { label: 'Order table', entry: 'components/OrderTable/index.tsx', props: {}, public: false, phone: 'notice',
            events: { approve: { label: 'Approve' } }, targets: { details: { label: 'Details' } }, vars: { picked: { type: 'string', write: true } } };
        const extra = {
            codeComponents: { OrderTable: decl },
            actions: { act_ok: { kind: 'sequence', name: 'Approve order', steps: [] } },
            variables: [{ name: 'selectedId', type: 'text' }],
        };
        const { user, committed } = panel({ events: { approve: 'act_ok' } }, extra);
        const screenId = codeApp().screens?.[0]?.id ?? '';
        await user.selectOptions(screen.getByRole('combobox', { name: 'Details' }), screenId);
        expect(committed().targets).toEqual({ details: screenId });
        await user.selectOptions(screen.getByRole('combobox', { name: 'Picked' }), 'selectedId');
        expect(committed().vars).toEqual({ picked: 'selectedId' });
        expect(screen.getByRole('combobox', { name: 'Approve' })).toHaveValue('act_ok');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Approve' }), '');
        expect(committed().events).toEqual({});
    });

    describe('every declared input has the picker a built-in component has', () => {
        const order = () => (codeApp().codeComponents as Record<string, Record<string, unknown>>).OrderTable;

        it('a data input: the table picker under the component\'s own label, marked required, with its description', async () => {
            const orders = { type: 'binding', label: 'Orders', description: 'The orders the table lists.', required: true, bindingKinds: ['records'], shape: { table: 'tbl_orders' } };
            const { user, committed } = panel({}, { codeComponents: { OrderTable: { ...order(), props: { orders } } } });
            expect(screen.getByText('Orders (required)')).toBeInTheDocument();
            expect(screen.getByText('The orders the table lists.')).toBeInTheDocument();
            await user.selectOptions(screen.getByRole('combobox', { name: 'Source table' }), 'tbl_orders');
            expect(committed().values).toEqual({ orders: { kind: 'records', tableId: 'tbl_orders' } });
        });

        it('a data input that takes rows or measures asks which first', () => {
            const sales = { type: 'binding', label: 'Sales', bindingKinds: ['records', 'measures'], shape: { fields: {} } };
            panel({}, { codeComponents: { OrderTable: { ...order(), props: { sales } } } });
            expect(screen.getByRole('combobox', { name: 'What Sales reads' })).toHaveValue('records');
        });

        it('a variable input picks an app variable, read through a formula', async () => {
            const who = { type: 'variable', label: 'Selected order' };
            const { user, committed } = panel({}, { codeComponents: { OrderTable: { ...order(), props: { who } } }, variables: [{ name: 'selectedId', type: 'text' }] });
            await user.selectOptions(screen.getByRole('combobox', { name: 'Selected order' }), 'selectedId');
            expect(committed().values).toEqual({ who: { kind: 'formula', expr: 'vars.selectedId' } });
        });

        it('a list input takes one item per line', async () => {
            const columns = { type: 'stringList', label: 'Columns' };
            const { user, committed } = panel({}, { codeComponents: { OrderTable: { ...order(), props: { columns } } } });
            expect(screen.getByText('Columns')).toBeInTheDocument();
            await user.type(screen.getByRole('textbox'), 'name{Enter}total');
            expect(committed().values).toEqual({ columns: { kind: 'static', value: ['name', 'total'] } });
        });

        it('a declared query gets the read it runs, with only the keys a query reads', async () => {
            const search = { params: { q: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } };
            const { user, committed } = panel({}, { codeComponents: { OrderTable: { ...order(), props: {}, queries: { search } } } });
            expect(screen.getByText(/The component passes q when it reads/)).toBeInTheDocument();
            await user.selectOptions(screen.getByRole('combobox', { name: 'Source table' }), 'tbl_orders');
            expect(committed().queries).toEqual({ search: { kind: 'records', tableId: 'tbl_orders' } });
        });

        // The server's check (validate/codeComponentChecks.mts) refuses a raw table and a table
        // the shape does not fit; the same tables, in the server test ORDERS_MODEL, pass there
        // (server appStudio/code/codeComponents.test.js).
        const offered = () => [...screen.getByRole('combobox', { name: 'Source table' }).querySelectorAll('option')].map((o) => o.getAttribute('value')).filter(Boolean);

        it('a data input offers only the tables its shape fits, never a raw one', () => {
            const orders = { type: 'binding', label: 'Orders', bindingKinds: ['records'], shape: { fields: { name: 'string', status: 'string', amount: 'number' } } };
            panel({}, { codeComponents: { OrderTable: { ...order(), props: { orders } } } });
            expect(offered()).toEqual(['tbl_orders']);
        });

        it('a data input declared on one table offers that table only; without fields any table but a raw one', () => {
            const one = { type: 'binding', label: 'Orders', bindingKinds: ['records'], shape: { table: 'tbl_people' } };
            panel({}, { codeComponents: { OrderTable: { ...order(), props: { one } } } });
            expect(offered()).toEqual(['tbl_people']);
        });

        it('a data input no table fits says so, instead of saying the app has no tables', () => {
            const orders = { type: 'binding', label: 'Invoices', bindingKinds: ['records'], shape: { fields: { iban: 'string' } } };
            panel({}, { codeComponents: { OrderTable: { ...order(), props: { orders } } } });
            expect(screen.getByText('No table of the app has the fields Invoices reads. Add them in the data model, or ask the builder to change the component.')).toBeInTheDocument();
        });

        it('a query offers only fitting tables and no choice its reader would drop (match any, a second sort level, one row)', () => {
            const search = { shape: { fields: { name: 'string' } } };
            const filter = [{ field: 'name', op: 'eq', value: 'a' }, { field: 'name', op: 'eq', value: 'b' }];
            const read = { kind: 'records', tableId: 'tbl_orders', filter, sort: [{ field: 'name', dir: 'asc' }] };
            panel({ queries: { search: read } }, { codeComponents: { OrderTable: { ...order(), props: {}, queries: { search } } } });
            expect(offered()).toEqual(['tbl_orders', 'tbl_people']);
            expect(screen.getByRole('combobox', { name: 'Sort field' })).toHaveValue('name');
            expect(screen.queryByRole('button', { name: 'Then sort by another field' })).toBeNull();
            expect(screen.queryByRole('combobox', { name: 'How the filters combine' })).toBeNull();
            expect(screen.queryByRole('checkbox', { name: 'Single row' })).toBeNull();
        });
    });

    it('an input without a label of its own is named in words, never by its bare code name', () => {
        expect(labelOf({}, 'deals')).toBe('Deals');
        expect(labelOf({}, 'dealCount')).toBe('Deal count');
        expect(labelOf({}, 'deal_count')).toBe('Deal count');
        expect(labelOf({ label: 'Open deals' }, 'deals')).toBe('Open deals');
    });

    it('opens the code in the wide panel on the right', async () => {
        const { user } = panel();
        expect(screen.queryByTestId('code-drawer')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Open code' }));
        expect(await screen.findByTestId('code-drawer')).toBeInTheDocument();
    });
});

it('only enables actions with declared results for events that return data', async () => {
    const { user, committed } = panel({}, {
        codeComponents: { OrderTable: { events: { advice: { label: 'Advice', returns: true } } } },
        actions: {
            act_empty: { name: 'Mark as done', kind: 'toast', message: 'Done' },
            act_value: { name: 'Recommend', kind: 'sequence', steps: [], resultShape: { type: 'string' } },
        },
    });
    const picker = screen.getByRole('combobox', { name: 'Advice' });
    expect(screen.getByRole('option', { name: 'Mark as done' })).toBeDisabled();
    await user.selectOptions(picker, 'act_value');
    expect(committed().events).toEqual({ advice: 'act_value' });
});
