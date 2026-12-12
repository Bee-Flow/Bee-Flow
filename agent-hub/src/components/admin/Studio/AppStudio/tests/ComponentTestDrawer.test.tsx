import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestsView from './TestsView';
import type { TestsApi, TestSummary, TestWrite } from './testsApi';

/**
 * A component test in the Tests view: the kind is chosen when the app has actions and code
 * components, the form offers the component's props and the text it must show, a value of the
 * wrong type is said before anything is sent, and the save sends typed values.
 */

const PLANNER = { name: 'Planner', label: 'Week planner', props: [{ name: 'title', type: 'string', required: true }, { name: 'count', type: 'int', required: false }] };
const SAVED: TestSummary = {
    id: 't_c', kind: 'component', target: { component: 'Planner' }, label: 'Code component "Planner"', name: 'shows the week',
    status: 'not_run', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null,
};

function fakeApi(tests: TestSummary[]) {
    return {
        list: vi.fn(async () => ({ tests, coverage: { actions: { covered: 0, total: 1, uncovered: [] } }, components: [PLANNER] })),
        create: vi.fn(async (_app: string, body: TestWrite) => ({ test: { ...SAVED, id: 't_new', name: body.name }, saved: 'created' as const, hints: [] })),
        get: vi.fn(), revise: vi.fn(), run: vi.fn(), confirm: vi.fn(), remove: vi.fn(),
    } as unknown as TestsApi & { create: ReturnType<typeof vi.fn> };
}

describe('component tests in the Tests view', () => {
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
    });
});
