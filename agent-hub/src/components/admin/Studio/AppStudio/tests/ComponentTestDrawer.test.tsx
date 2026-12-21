import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { AppEditorProvider } from '../state/AppEditorContext';
import { codeApp } from '../code/codeEditor.testkit';
import { sampleGrid, typedRows } from './componentRows';
import { formOf, withForm } from './componentSpec';
import TestsView from './TestsView';
import type { TestsApi, TestSummary, TestWrite } from './testsApi';

/**
 * A component test in the Tests view: the kind is chosen when the app has actions and code
 * components, the form offers the component's props and the text it must show, a value of the
 * wrong type is said before anything is sent, and the save sends typed values.
 */

const PLANNER = { events: [{ name: 'advice', label: 'Advice', returns: true }], name: 'Planner', label: 'Week planner', props: [{ name: 'title', type: 'string', required: true }, { name: 'count', type: 'int', required: false }] };
const SAVED: TestSummary = {
    id: 't_c', kind: 'component', target: { component: 'Planner' }, label: 'Code component "Planner"', name: 'shows the week',
    status: 'not_run', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null,
};

function fakeApi(tests: TestSummary[]) {
    const saved = new Map(tests.map(test => [test.id, { ...test, spec: {} as TestWrite['spec'] }]));
    return {
        list: vi.fn(async () => ({ tests: [...saved.values()], coverage: { actions: { covered: 0, total: 1, uncovered: [] } }, components: [PLANNER] })),
        create: vi.fn(async (_app: string, body: TestWrite) => {
            const test = { ...SAVED, id: 't_new', target: body.target, name: body.name };
            saved.set(test.id, { ...test, spec: body.spec });
            return { test, saved: 'created' as const, hints: [] };
        }),
        get: vi.fn(async (_app: string, id: string) => ({ test: saved.get(id)!, revisions: [] })),
        revise: vi.fn<TestsApi['revise']>(), run: vi.fn<TestsApi['run']>(), confirm: vi.fn<TestsApi['confirm']>(),
        remove: vi.fn<TestsApi['remove']>(), baseline: vi.fn<TestsApi['baseline']>(),
        approveBaseline: vi.fn<TestsApi['approveBaseline']>(), dropBaselineProposal: vi.fn<TestsApi['dropBaselineProposal']>(),
    } satisfies TestsApi;
}

describe('component tests in the Tests view', () => {
    it('uses the visual name for a reusable component on the existing test and new test drawer', async () => {
        const user = userEvent.setup();
        const definition = codeApp({ codeComponents: { Planner: { visual: true, label: 'Weekly overview' } } });
        renderWithClient(
            <AppEditorProvider app={{ definition, version: 1 }}>
                <TestsView appId="app1" actionIds={['act_send']} api={fakeApi([SAVED])} />
            </AppEditorProvider>,
        );
        const row = await screen.findByTestId('test-row');
        expect(row).toHaveTextContent('Weekly overview');
        expect(row).toHaveTextContent('Reusable component');
        expect(row).not.toHaveTextContent('Code component');
        await user.click(screen.getByRole('button', { name: 'New test' }));
        await user.click(await screen.findByRole('radio', { name: 'Component' }));
        const form = await screen.findByTestId('test-detail-new-component');
        expect(within(form).getByRole('combobox', { name: 'Component' })).toHaveDisplayValue('Weekly overview');
        expect(form).not.toHaveTextContent(/code component/i);
    });

    it('lists a component test with the kind "Code component"', async () => {
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={fakeApi([SAVED])} />);
        const row = await screen.findByTestId('test-row');
        expect(within(row).getByText('Code component')).toBeTruthy();
    });

    it('a new component test: choose the kind, fill the props and what it shows; a wrong value is said first', async () => {
        const user = userEvent.setup();
        const api = fakeApi([]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        await user.click(await screen.findByRole('radio', { name: 'Code component' }));
        const form = await screen.findByTestId('test-detail-new-component');
        expect(within(form).getByRole('combobox', { name: 'Component' })).toHaveDisplayValue('Week planner');
        await user.type(within(form).getByLabelText('Name'), 'shows the week');
        await user.type(within(form).getByLabelText('title (required)'), 'Week 12');
        await user.type(within(form).getByLabelText('count'), 'many');
        await user.type(within(form).getByLabelText('Text it shows'), 'Week 12');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await within(form).findByRole('alert')).toHaveTextContent('The value of "count" is not valid.');
        expect(api.create).not.toHaveBeenCalled();
        await user.clear(within(form).getByLabelText('count'));
        await user.type(within(form).getByLabelText('count'), '3');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({
            kind: 'component', target: { component: 'Planner' }, name: 'shows the week',
            spec: { values: { title: 'Week 12', count: 3 }, expect: [{ path: 'text', op: 'contains', value: 'Week 12' }] },
        })));
        const reopened = within(await screen.findByTestId('test-detail'));
        expect(await reopened.findByLabelText('title (required)')).toHaveValue('Week 12');
    });
});

it('saves an isolated phone interaction with an expected event and simulated answer', async () => {
    const user = userEvent.setup();
    const api = fakeApi([]);
    renderWithClient(<TestsView appId="app1" actionIds={[]} api={api} />);
    await user.click(await screen.findByRole('button', { name: 'New test' }));
    const form = within(await screen.findByTestId('test-detail-new-component'));
    await user.type(form.getByLabelText('Name'), 'review');
    await user.type(form.getByLabelText('title (required)'), 'Week 12');
    await user.click(form.getByRole('radio', { name: 'Phone' }));
    await user.click(form.getByRole('checkbox', { name: /fits without horizontal scrolling/ }));
    await user.click(form.getByRole('button', { name: 'Add a step' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.create).not.toHaveBeenCalled();
    await user.type(form.getByLabelText('Button or field label'), 'Review');
    await user.click(form.getByRole('checkbox', { name: 'Advice' }));
    await user.type(form.getByLabelText('Sample answer for Advice'), 'Plan tomorrow');
    await user.type(form.getByLabelText('Text it shows'), 'Plan tomorrow');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({
        spec: {
            values: { title: 'Week 12' }, viewport: 'mobile', journey: [{ click: 'Review' }],
            mocks: { events: { advice: 'Plan tomorrow' } },
            expect: [{ path: 'text', op: 'contains', value: 'Plan tomorrow' }, { path: 'calls', op: 'contains', value: 'emit:advice' }, { path: 'layout', op: 'fits' }],
        },
    })));
    const reopened = within(await screen.findByTestId('test-detail'));
    expect(await reopened.findByLabelText('Sample answer for Advice')).toHaveValue('Plan tomorrow');
});

it('preserves typed answers and other assertions when editing a saved component test', () => {
    const spec = {
        values: { title: 'Week' }, journey: [{ waitFor: { node: 'Save', text: 'Ready' } }],
        mocks: { events: { advice: { next: 'Monday' } }, vars: { week: 1 } },
        expect: [{ path: 'text', op: 'contains', value: 'Title' }, { path: 'text', op: 'contains', value: 'Count' }],
    };
    expect(withForm(spec, PLANNER, formOf(spec))).toEqual({ spec });
});

const columns = [
    { key: 'name', name: 'Item', type: 'string' }, { key: 'amount', name: 'Amount', type: 'number' },
    { key: 'ready', name: 'Ready', type: 'boolean' },
];

it('gives a shaped sample grid new ids and saves empty fields and decimal commas without changing other rows', () => {
    const rows = [{ id: 'keep', name: 'item', amount: 0, ready: true, extra: { note: 'test' } }];
    const grid = sampleGrid(JSON.stringify(rows), columns, 'ID')!;
    const added = sampleGrid(grid.changed([...grid.cells, []]), columns, 'ID')!;
    const input = added.changed([added.cells[0], ['', '12,50', 'false', 'row_2']]);
    expect(typedRows(input, columns)).toEqual({ value: [...rows, { id: 'row_2', amount: 12.5, ready: false, name: null }] });
    const final = sampleGrid(input, columns, 'ID')!;
    expect(typedRows(final.changed([final.cells[0]]), columns)).toEqual({ value: rows });
    expect(typedRows('[{"name":"new","amount":"no"}]', columns)).toEqual({ bad: true });
    expect(sampleGrid('not a list', columns, 'ID')).toBeNull();
});
