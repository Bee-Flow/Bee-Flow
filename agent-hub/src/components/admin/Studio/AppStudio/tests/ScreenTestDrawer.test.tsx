import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestsView from './TestsView';
import type { BaselineView, TestsApi, TestSummary, TestWrite } from './testsApi';

/**
 * A screen test in the Tests view: the kind is chosen, the form offers the screens of the app, the
 * personas, the steps over the parts of the screen and what the page must show; the save sends a
 * spec the server reads. A saved test that compares with a baseline shows the two looks, and only
 * its approve button writes.
 */

const SCREENS = [{ id: 's_home', name: 'Home', nodes: [{ id: 'btn_a', type: 'button', label: 'Approve order' }, { id: 'txt_b', type: 'text', label: '' }] }];
const PERSONAS = [{ key: 'rep', label: 'Rep', role: 'sales' }];
const SAVED: TestSummary = {
    id: 't_s', kind: 'screen', target: { screenId: 's_home' }, label: 'Screen "Home"', name: 'home looks right',
    status: 'error', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed', lastRunAt: null, lastRunId: null,
};
const LOOK: BaselineView = { revision: 2, approved: { snapshot: '<div>\n  "Old"', at: null }, proposed: { snapshot: '<div>\n  "New"', at: null }, platformOnly: false };

function fakeApi(tests: TestSummary[], baseline: BaselineView = LOOK) {
    return {
        list: vi.fn(async () => ({ tests, coverage: { actions: { covered: 0, total: 1, uncovered: [] } }, screens: SCREENS, personas: PERSONAS })),
        create: vi.fn(async (_app: string, body: TestWrite) => ({ test: { ...SAVED, id: 't_new', name: body.name }, saved: 'created' as const, hints: [] })),
        get: vi.fn(async () => ({ test: { ...SAVED, spec: { as: 'persona:rep', baseline: true, journey: [], expect: [] } }, revisions: [] })),
        baseline: vi.fn(async () => baseline),
        approveBaseline: vi.fn(async () => ({ revision: 3 })),
        dropBaselineProposal: vi.fn(async () => ({ dropped: true })),
        revise: vi.fn(), run: vi.fn(), confirm: vi.fn(), remove: vi.fn(),
    } as unknown as TestsApi & { create: ReturnType<typeof vi.fn>; approveBaseline: ReturnType<typeof vi.fn> };
}

describe('screen tests in the Tests view', () => {
    it('lists a screen test with the kind "Screen"', async () => {
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={fakeApi([SAVED])} />);
        expect(within(await screen.findByTestId('test-row')).getByText('Screen')).toBeTruthy();
    });

    it('a new screen test: pick the screen and the person, add a step over the parts of the screen, say what must show', async () => {
        const user = userEvent.setup();
        const api = fakeApi([]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        await user.click(await screen.findByRole('radio', { name: 'Screen' }));
        const form = await screen.findByTestId('test-detail-new-screen');
        expect(within(form).getByText('No steps: the screen is only opened and read.')).toBeTruthy();
        await user.type(within(form).getByLabelText('Name'), 'home looks right');
        await user.selectOptions(within(form).getByLabelText('Looks at it as'), 'persona:rep');
        await user.click(within(form).getByRole('button', { name: 'Add a step' }));
        await user.selectOptions(within(form).getByLabelText('Part of the screen'), 'btn_a');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect(await within(form).findByRole('alert')).toHaveTextContent('Say what the page must show');
        expect(api.create).not.toHaveBeenCalled();
        await user.type(within(form).getByLabelText('Text the page must show'), 'Approve order');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({
            kind: 'screen', target: { screenId: 's_home' }, name: 'home looks right',
            spec: { as: 'persona:rep', journey: [{ click: 'btn_a' }], expect: [{ path: 'dom.text', op: 'contains', value: 'Approve order' }] },
        })));
    });

    it('a saved test with a baseline shows what changed, and approving asks first and sends the revision looked at', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SAVED]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} />);
        await user.click(await screen.findByText('home looks right'));
        const panel = await screen.findByTestId('baseline-panel');
        expect(within(panel).getByTestId('snapshot-diff').textContent).toContain('+   "New"');
        await user.click(within(panel).getByRole('button', { name: 'Approve the new look' }));
        expect(api.approveBaseline).not.toHaveBeenCalled();
        await user.click(await within(await screen.findByRole('dialog', { name: 'Approve this look?' })).findByRole('button', { name: 'Approve the new look' }));
        await waitFor(() => expect(api.approveBaseline).toHaveBeenCalledWith('app1', 't_s', 2));
    });

    it('a first run without an approved look waits for approval, no error, and shows the look it drew at once', async () => {
        const user = userEvent.setup();
        const first: BaselineView = { revision: 0, approved: null, proposed: { snapshot: '<div>\n  "New"', at: null }, platformOnly: false };
        const api = fakeApi([{ ...SAVED, status: 'not_run' }], { revision: 0, approved: null, proposed: null, platformOnly: false });
        const run = vi.fn(async () => {
            (api.baseline as ReturnType<typeof vi.fn>).mockResolvedValue(first);
            return {
                ok: false, verdict: 'error', summary: { total: 1, passed: 0, failed: 0, error: 1, infra: 0, notRun: 0 }, failures: [],
                tests: [{ id: 't_s', name: 'home looks right', status: 'error', code: 'no_baseline', error: 'This test compares with a baseline, and none is approved yet.', failures: [] }],
            };
        });
        (api as unknown as { run: typeof run }).run = run;
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} />);
        await user.click(await screen.findByText('home looks right'));
        const panel = await screen.findByTestId('baseline-panel');
        expect(await within(panel).findByText(/No look is approved yet/)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Run' }));
        expect(await within(panel).findByTestId('baseline-first-look')).toBeTruthy();
        const last = screen.getByTestId('test-last-run');
        expect(within(last).getByText('Waits for your approval')).toBeTruthy();
        expect(within(last).queryByText('Error')).toBeNull();
        expect(last.textContent).not.toContain('none is approved yet');
    });

    it('a look that cannot be read says the server\'s sentence, never that the tests could not be loaded', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SAVED]);
        (api.baseline as ReturnType<typeof vi.fn>).mockRejectedValue(Object.assign(new Error('Test not found.'), { status: 404 }));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} />);
        await user.click(await screen.findByText('home looks right'));
        const panel = await screen.findByTestId('baseline-panel');
        expect(await within(panel).findByRole('alert')).not.toHaveTextContent('The tests could not be loaded');
    });
});
