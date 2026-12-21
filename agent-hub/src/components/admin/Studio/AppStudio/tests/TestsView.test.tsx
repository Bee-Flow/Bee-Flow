import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import toast from '@/components/shared/Toast';
import { asBuilder } from '../collab/buildRights.testkit';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import type { RunsApi, RunSummary } from '../runs/runsApi';
import TestsView from './TestsView';
import type { TestOutcome, TestsApi, TestSummary, TestWrite } from './testsApi';

/**
 * The Tests view: an empty app offers one action, a test shows its kind, status and coverage, and a
 * person writes, runs and confirms a test there without the AI; "Bewerken" drafts a request in the
 * chat, a run opens its steps, and removing asks first. The apis are handed in.
 */

const SUMMARY = (over: Partial<TestSummary> = {}): TestSummary => ({
    id: 't1', kind: 'action', target: { actionId: 'act_send' }, label: 'Action act_send', name: 'sends the offer',
    status: 'not_run', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed',
    lastRunAt: null, lastRunId: null, ...over,
});

type Fake = TestsApi & { [K in keyof TestsApi]: ReturnType<typeof vi.fn> };

function fakeApi(initial: TestSummary[]): Fake {
    let tests = [...initial];
    const specs: Record<string, Record<string, unknown>> = {};
    const update = (id: string, patch: Partial<TestSummary>) => {
        tests = tests.map((x) => (x.id === id ? { ...x, ...patch } : x));
        return tests.find((x) => x.id === id) as TestSummary;
    };
    const fake = {
        list: vi.fn(async () => ({ tests, coverage: { actions: { covered: tests.filter((x) => x.confirmed).length, total: 1, uncovered: [] } } })),
        get: vi.fn(async (_app: string, id: string) => ({
            test: { ...(tests.find((x) => x.id === id) as TestSummary), spec: specs[id] ?? { expect: [{ path: 'ok', op: 'is', value: true }] } },
            revisions: [],
        })),
        create: vi.fn(async (_app: string, body: TestWrite) => {
            const test = SUMMARY({ id: 't_new', name: body.name, target: body.target, intent: body.intent ?? null, confirmed: !!body.confirm });
            tests = [...tests, test];
            specs[test.id] = body.spec;
            return { test, saved: 'created' as const, hints: [] };
        }),
        revise: vi.fn(async (_app: string, id: string, body: { spec: Record<string, unknown> }) => {
            specs[id] = body.spec;
            return { test: update(id, { revision: 2 }), saved: 'updated' as const, hints: [] };
        }),
        run: vi.fn(async (_app: string, only?: string[]) => {
            const ran: TestOutcome[] = tests.filter((x) => !only || only.includes(x.id)).map((x) => ({ id: x.id, name: x.name, status: 'passed', failures: [], runId: 'sar_9' }));
            for (const r of ran) update(r.id, { status: 'passed', stale: false, lastRunId: 'sar_9', lastRunAt: '2026-12-10T09:00:00.000Z' });
            return { ok: true, verdict: 'passed' as const, summary: { total: ran.length, passed: ran.length, failed: 0, error: 0, infra: 0, notRun: 0 }, failures: [], tests: ran };
        }),
        confirm: vi.fn(async (_app: string, id: string, intent: string) => ({ test: update(id, { intent, confirmed: true, coverage: 'confirmed' }) })),
        remove: vi.fn(async (_app: string, id: string) => {
            tests = tests.filter((x) => x.id !== id);
            return { removed: true };
        }),
    };
    return fake as unknown as Fake;
}

const RUN: RunSummary = {
    id: 'sar_9', actionId: 'act_send', origin: 'test', status: 'success', endedBy: 'server', draft: false, dryRun: false,
    definitionVersion: 3, startedAt: '2026-12-10T09:00:00.000Z', endedAt: '2026-12-10T09:00:01.000Z', durationMs: 900,
    stepCount: 1, failedSteps: 0, handledErrors: 0, truncated: false, tracked: true, error: null, errorCode: null, errorStep: null,
    ai: { calls: 0, promptTokens: 0, completionTokens: 0, costByCurrency: {} },
    actor: { kind: 'user', isYou: true, userId: 'u1', name: 'Owner' },
} as unknown as RunSummary;

let runs: RunsApi & { get: ReturnType<typeof vi.fn> };

beforeEach(() => {
    cleanup();
    runs = { list: vi.fn(), get: vi.fn(async () => ({ run: RUN, steps: [] })) } as unknown as typeof runs;
});

describe('<TestsView>', () => {
    it('an app without tests offers one action, and without actions says to add one first', async () => {
        const api = fakeApi([]);
        const { unmount } = renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        const empty = await screen.findByTestId('empty-state');
        expect(within(empty).getByText('No tests yet')).toBeTruthy();
        expect(within(empty).getAllByRole('button').map((b) => b.textContent)).toEqual(['New test']);
        unmount();
        renderWithClient(<TestsView appId="app1" actionIds={[]} api={api} runs={runs} />);
        expect(await screen.findByText(/Start by adding something to check/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'New test' })).toBeNull();
    });

    it.each([{ actions: [] }, { actions: ['act_send'] }])('drafts test ideas without saving or running tests for $actions', async ({ actions }) => {
        const api = fakeApi([]);
        const user = userEvent.setup();
        const askAi = vi.fn();
        const show = (disabled: boolean) => (
            <EditorChromeContext.Provider value={{ askAi, hasAssistant: true }}>
                <TestsView appId="app1" actionIds={actions} api={api} runs={runs} disabled={disabled} />
            </EditorChromeContext.Provider>
        );
        const { rerender } = renderWithClient(show(true));
        expect(await screen.findByRole('button', { name: 'Suggest tests' })).toBeDisabled();
        rerender(show(false));
        await user.click(screen.getByRole('button', { name: 'Suggest tests' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('Wait for my approval'));
        expect(api.create).not.toHaveBeenCalled();
        expect(api.run).not.toHaveBeenCalled();
    });

    it('lists each test with a neutral tag for its kind, its status in words and its coverage', async () => {
        const api = fakeApi([
            SUMMARY({ status: 'passed', coverage: 'confirmed', confirmed: true, intent: 'The offer reaches the customer' }),
            SUMMARY({ id: 't2', name: 'keeps the total', status: 'infra', coverage: 'characterisation', origin: 'characterise' }),
        ]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        const rows = await screen.findAllByTestId('test-row');
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('Action act_send · Revision 1 · Confirmed');
        expect(within(rows[0]).getByText('Passed')).toBeTruthy();
        expect(within(rows[0]).getByText('Action', { selector: 'span' })).toBeTruthy();
        expect(rows[1].textContent).toContain('Current behaviour, not confirmed');
        expect(within(rows[1]).getByText('Not run to the end')).toBeTruthy();
        expect(screen.getByTestId('tests-summary').textContent).toBe('1 of 2 pass');
        expect(screen.getByTestId('tests-coverage').textContent).toBe('1 of 1 actions covered by a confirmed test');
    });

    it('shows when a previous pass is stale and reruns the saved test for the current version', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY({ stale: true, previousStatus: 'passed', lastRunAt: '2026-12-10T09:00:00.000Z' })]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        expect(await screen.findByText('Out of date')).toBeTruthy();
        expect(screen.getByTestId('tests-summary')).toHaveTextContent('0 of 1 pass');
        await user.click(screen.getByRole('button', { name: 'sends the offer' }));
        const detail = await screen.findByTestId('test-last-run');
        expect(detail).toHaveTextContent('Run the test again');
        await user.click(screen.getByRole('button', { name: 'Run again' }));
        await waitFor(() => expect(api.run).toHaveBeenCalledWith('app1', ['t1']));
        await waitFor(() => expect(screen.getByTestId('tests-summary')).toHaveTextContent('1 of 1 pass'));
        expect(screen.queryByText('Out of date')).toBeNull();
    });

    it('a builder reads and writes the tests, and is told that the owner runs them, without a Run button', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(asBuilder(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />));
        await screen.findAllByTestId('test-row');
        expect(screen.queryByRole('button', { name: 'Run all' })).toBeNull();
        expect(screen.getByRole('note')).toHaveTextContent('The owner of the app runs the tests: a run uses their connections.');
        await user.click(screen.getByRole('button', { name: 'sends the offer' }));
        await screen.findByTestId('test-detail');
        // The drawer's footer says it too, in place of its Run.
        expect(screen.queryByRole('button', { name: 'Run' })).toBeNull();
        expect(screen.getAllByRole('note')).toHaveLength(2);
        expect(api.run).not.toHaveBeenCalled();
    });

    it('a person writes, runs and confirms a test, without the AI', async () => {
        const user = userEvent.setup();
        const api = fakeApi([]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send', 'act_other']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        expect(within(form).getByLabelText('Action')).toHaveValue('act_send');
        await user.type(within(form).getByLabelText('Name'), 'sends the offer');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', {
            kind: 'action', target: { actionId: 'act_send' }, name: 'sends the offer',
            spec: { scope: {}, mock: {}, expect: [{ path: 'ok', op: 'is', value: true }] }, intent: null,
        }));

        // The panel now shows the saved test: one primary Run.
        const detail = await screen.findByTestId('test-detail');
        await user.click(screen.getByRole('button', { name: 'Run' }));
        await waitFor(() => expect(api.run).toHaveBeenCalledWith('app1', ['t_new']));
        await waitFor(() => expect(within(detail).getByTestId('test-last-run').textContent).toContain('Passed'));

        // The text wraps for readability. A pasted line break must still produce a one-line intent.
        await user.click(within(detail).getByLabelText('What it protects'));
        await user.paste('The offer reaches\nthe customer');
        await user.click(within(detail).getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(api.confirm).toHaveBeenCalledWith('app1', 't_new', 'The offer reaches the customer', 1));
        expect(await within(detail).findByTestId('test-confirmed')).toBeTruthy();
        expect(api.revise).not.toHaveBeenCalled();
    });

    it('a new test with what it protects is confirmed by the person who saves it', async () => {
        const user = userEvent.setup();
        const api = fakeApi([]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        await user.type(within(form).getByLabelText('Name'), 'sends the offer');
        await user.type(within(form).getByLabelText('What it protects'), 'The offer reaches the customer');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({ intent: 'The offer reaches the customer', confirm: true })));
    });

    it('Run all runs every test; an edit that is not JSON is refused before anything is sent; Run saves an edit first', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'Run all' }));
        await waitFor(() => expect(api.run).toHaveBeenCalledWith('app1', undefined));

        await user.click(screen.getByRole('button', { name: 'sends the offer' }));
        const detail = await screen.findByTestId('test-detail');
        await user.click(within(detail).getByRole('button', { name: 'JSON (advanced)' }));
        const spec = within(detail).getByLabelText('Test (JSON)');
        await user.clear(spec);
        await user.type(spec, '{{ nope');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect((await within(detail).findByRole('alert')).textContent).toBe('This is not valid JSON.');
        expect(api.revise).not.toHaveBeenCalled();

        await user.clear(spec);
        await user.paste('{"expect":[{"path":"ok","op":"is","value":true}],"scope":{"x":1}}');
        await user.click(screen.getByRole('button', { name: 'Run' }));
        await waitFor(() => expect(api.revise).toHaveBeenCalledWith('app1', 't1', { expectRevision: 1, spec: { expect: [{ path: 'ok', op: 'is', value: true }], scope: { x: 1 } }, intent: null }));
        await waitFor(() => expect(api.run).toHaveBeenLastCalledWith('app1', ['t1']));
    });

    it('"Bewerken" drafts a request about the test in the chat and closes the panel', async () => {
        const user = userEvent.setup();
        const askAi = vi.fn();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(
            <EditorChromeContext.Provider value={{ askAi }}>
                <TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />
            </EditorChromeContext.Provider>,
        );
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await screen.findByTestId('test-detail');
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(askAi).toHaveBeenCalledWith('Change the test “sends the offer” (Action act_send): ', { kind: 'test', testId: 't1' });
        await waitFor(() => expect(screen.queryByTestId('test-detail')).toBeNull());
    });

    it('"Open the run" shows the run\'s steps in the view, with the way back to the tests', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY({ status: 'passed', lastRunId: 'sar_9', lastRunAt: '2026-12-10T09:00:00.000Z' })]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await user.click(await screen.findByRole('button', { name: 'Open the run' }));
        expect(await screen.findByTestId('run-detail')).toBeTruthy();
        expect(runs.get).toHaveBeenCalledWith('app1', 'sar_9');
        expect(screen.queryByTestId('run-of-test')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Back to the tests' }));
        expect(await screen.findByTestId('test-row')).toBeTruthy();
    });

    it('the run of a failed test says above the run that the test failed, and which check did not hold', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY({ status: 'not_run' })]);
        api.run.mockResolvedValueOnce({
            ok: false, verdict: 'failed', failures: [],
            summary: { total: 1, passed: 0, failed: 1, error: 0, infra: 0, notRun: 0 },
            tests: [{ id: 't1', name: 'sends the offer', status: 'failed', runId: 'sar_9', failures: [{ path: 'wouldWrite.count', op: 'eq', expected: 2, actual: 1 }] }],
        });
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        expect((await screen.findByTestId('tests-summary')).textContent).toBe('Not run yet');
        await user.click(screen.getByRole('button', { name: 'Run all' }));
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await user.click(await screen.findByRole('button', { name: 'Open the run' }));
        const above = await screen.findByTestId('run-of-test');
        expect(above).toHaveTextContent('The test “sends the offer” failed on this run');
        expect(above).toHaveTextContent('Simulated data changes · expected 2, got 1.');
        expect(screen.getByTestId('run-detail')).toBeTruthy();
    });

    it('removing a test asks first', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await screen.findByTestId('test-detail');
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Remove test' }));
        expect(screen.getByText('Remove this test and its history?')).toBeTruthy();
        expect(api.remove).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Remove test' }));
        await waitFor(() => expect(api.remove).toHaveBeenCalledWith('app1', 't1', 1));
    });

    it('a removed test says so, and the removed test is not asked for again', async () => {
        const user = userEvent.setup();
        const success = vi.spyOn(toast, 'success');
        const api = fakeApi([SUMMARY()]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await screen.findByTestId('test-detail');
        const reads = api.get.mock.calls.length;
        await user.click(screen.getByRole('button', { name: 'More' }));
        await user.click(screen.getByRole('menuitem', { name: 'Remove test' }));
        await user.click(screen.getByRole('button', { name: 'Remove test' }));
        await waitFor(() => expect(success).toHaveBeenCalledWith('The test “sends the offer” is removed.'));
        await waitFor(() => expect(screen.queryByTestId('test-detail')).toBeNull());
        expect(api.get.mock.calls.length).toBe(reads);
        success.mockRestore();
    });

    it('"Bewerken" on a test with changes that are not saved asks first: nothing goes to the chat until they are thrown away', async () => {
        const user = userEvent.setup();
        const askAi = vi.fn();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(
            <EditorChromeContext.Provider value={{ askAi }}>
                <TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />
            </EditorChromeContext.Provider>,
        );
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        const detail = await screen.findByTestId('test-detail');
        await user.type(within(detail).getByLabelText('What it protects'), 'x');
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        expect(screen.getByText('Close without saving?')).toBeTruthy();
        expect(askAi).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Keep editing' }));
        expect(askAi).not.toHaveBeenCalled();
        expect(within(screen.getByTestId('test-detail')).getByLabelText('What it protects')).toHaveValue('x');
        await user.click(screen.getByRole('button', { name: 'Edit' }));
        await user.click(screen.getByRole('button', { name: 'Throw away changes' }));
        await waitFor(() => expect(askAi).toHaveBeenCalledTimes(1));
    });

    it('closing a test with changes that are not saved asks first, and keeps them on "Keep editing"', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY()]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        const detail = await screen.findByTestId('test-detail');
        await user.type(within(detail).getByLabelText('What it protects'), 'x');
        await user.click(screen.getByRole('button', { name: 'Close' }));
        expect(screen.getByText('Close without saving?')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Keep editing' }));
        expect(within(screen.getByTestId('test-detail')).getByLabelText('What it protects')).toHaveValue('x');
        await user.click(screen.getByRole('button', { name: 'Close' }));
        await user.click(screen.getByRole('button', { name: 'Throw away changes' }));
        await waitFor(() => expect(screen.queryByTestId('test-detail')).toBeNull());
        expect(api.revise).not.toHaveBeenCalled();
    });

    // The actions as the list gives them: one with a name, one without (shown by what it does).
    const ACTIONS = [
        { id: 'act_send', name: 'Send the offer', kind: 'sequence', stepCount: 2, stepKinds: ['ai_generate', 'send_email'], mockable: [{ path: 'steps[0]', kind: 'ai_generate', resultVar: 'draft' }] },
        { id: 'act_other', name: null, kind: 'sequence', stepCount: 1, stepKinds: ['create_record'], mockable: [] },
    ];
    const withActions = (api: Fake, coverage = { covered: 0, total: 2, uncovered: [] as string[] }) => {
        const list = api.list.getMockImplementation() as () => Promise<Record<string, unknown>>;
        api.list.mockImplementation(async () => ({ ...(await list()), actions: ACTIONS, coverage: { actions: coverage } }));
        return api;
    };

    it('names each action by its name, else by what it does, never by its id', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([SUMMARY({ label: 'Action “Send the offer”' })]));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send', 'act_other']} api={api} runs={runs} />);
        expect((await screen.findByTestId('test-row')).textContent).toContain('Send the offer · Revision 1');
        await user.click(screen.getByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        const options = within(within(form).getByLabelText('Action')).getAllByRole('option').map((o) => o.textContent);
        expect(options).toEqual(['Send the offer', 'A flow of 1 step (Add a row)']);
        expect(form.textContent).not.toMatch(/act_/);
    });

    it('a new test starts from an example for its action, and "what should be true" offers what that action does', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([]));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send', 'act_other']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        // What a test can cover, in a sentence: only actions are tested.
        expect(within(form).getByTestId('test-covers').textContent).toMatch(/^A test runs one action of this app/);
        const choices = () => within(within(form).getAllByLabelText('What to check')[0]).getAllByRole('option').map((o) => o.textContent);
        expect(choices()).toContain('Mail it would send (count)');
        expect(choices()).not.toContain('Rows it would write (count)');
        // The action that adds a row: its own example and its own choices.
        await user.selectOptions(within(form).getByLabelText('Action'), 'act_other');
        expect(choices()).toContain('Rows it would write (count)');
        expect(choices()).not.toContain('Mail it would send (count)');
        await user.selectOptions(within(form).getByLabelText('Action'), 'act_send');

        await user.type(within(form).getByLabelText('Name'), 'sends the offer');
        const answer = within(form).getByLabelText('Step 1: AI writes · its answer goes into draft');
        await user.clear(answer);
        await user.type(answer, 'Dear customer');
        // Without the mail check the test only checks that the run ends: no coverage, and it says so.
        await user.click(within(within(form).getByTestId('spec-expect')).getAllByRole('button', { name: 'Remove' })[1]);
        expect(within(form).getByTestId('spec-smoke-hint')).toBeTruthy();
        await user.click(within(form).getByRole('button', { name: 'Add a check' }));
        await user.selectOptions(within(form).getAllByLabelText('What to check')[1], 'sent.count');
        const values = within(within(form).getByTestId('spec-expect')).getAllByLabelText('Value');
        await user.clear(values[1]);
        await user.type(values[1], '1');
        expect(within(form).queryByTestId('spec-smoke-hint')).toBeNull();
        await user.click(within(form).getByRole('button', { name: 'JSON (advanced)' }));
        const spec = { scope: {}, mock: { 'steps[0]': 'Dear customer' }, expect: [{ path: 'ok', op: 'is', value: true }, { path: 'sent.count', op: 'is', value: 1 }] };
        expect(JSON.parse((within(form).getByLabelText('Test (JSON)') as HTMLTextAreaElement).value)).toEqual(spec);
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.create).toHaveBeenCalledWith('app1', expect.objectContaining({ spec })));
    });

    it('a check that is not one of the choices is typed as a path', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([]));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        expect(within(form).queryByLabelText('The path to check')).toBeNull();
        await user.selectOptions(within(form).getAllByLabelText('What to check')[0], 'Something else…');
        await user.type(within(form).getByLabelText('The path to check'), 'steps[[1].status');
        await user.click(within(form).getByRole('button', { name: 'JSON (advanced)' }));
        expect(JSON.parse((within(form).getByLabelText('Test (JSON)') as HTMLTextAreaElement).value).expect[0]).toEqual({ path: 'steps[1].status', op: 'is', value: true });
    });

    it('a run can start from a row of the app', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([]));
        const rows = {
            tables: vi.fn(async () => [{ id: 'tbl_deals', key: 'deals', name: 'Deals' }]),
            rows: vi.fn(async () => [{ id: 'rec_1', title: 'Big deal', amount: 1200 }, { id: 'rec_2', title: 'Small deal', amount: 40 }]),
        };
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} rows={rows} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        await user.click(within(form).getByText('Start from a row of the app'));
        await waitFor(() => expect(within(form).getByRole('option', { name: 'Deals' })).toBeTruthy());
        await user.selectOptions(within(form).getByLabelText('Table'), 'tbl_deals');
        await waitFor(() => expect(within(form).getByRole('option', { name: 'Big deal · 1200' })).toBeTruthy());
        await user.selectOptions(within(form).getByLabelText('Row'), 'Big deal · 1200');
        await user.click(within(form).getByRole('button', { name: 'Use this row' }));
        expect(rows.rows).toHaveBeenCalledWith('app1', 'tbl_deals');
        await user.click(within(form).getByRole('button', { name: 'JSON (advanced)' }));
        expect(JSON.parse((within(form).getByLabelText('Test (JSON)') as HTMLTextAreaElement).value).scope).toEqual({ item: { id: 'rec_1', title: 'Big deal', amount: 1200 } });
    });

    it('Run all says that it runs, then how it ended, and the list shows when each test last ran', async () => {
        const user = userEvent.setup();
        const success = vi.spyOn(toast, 'success');
        const api = fakeApi([SUMMARY()]);
        let finish: () => void = () => {};
        const run = api.run.getMockImplementation() as (...a: unknown[]) => Promise<Record<string, unknown>>;
        api.run.mockImplementation((...a: unknown[]) => new Promise((resolve) => { finish = () => { void run(...a).then(resolve); }; }));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        expect((await screen.findByTestId('test-row')).textContent).toContain('Not run yet');
        await user.click(screen.getByRole('button', { name: 'Run all' }));
        expect(await screen.findByTestId('tests-running')).toHaveTextContent('The tests run…');
        finish();
        await waitFor(() => expect(success).toHaveBeenCalledWith('Every test passes (1).'));
        await waitFor(() => expect(screen.getByTestId('test-row').textContent).toContain(`Last run ${new Date('2026-12-10T09:00:00.000Z').toLocaleString('en')}`));
        expect(screen.queryByTestId('tests-running')).toBeNull();
    });

    it('the run of a passed test reads in words: the action by its name, steps by their names, what a test does not really do in a neutral colour', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([SUMMARY({ status: 'passed', lastRunId: 'sar_9', lastRunAt: '2026-12-10T09:00:00.000Z' })]));
        const step = (seq: number, path: string, kind: string, error: string) => ({
            seq, path, kind, actionId: 'act_send', stepIndex: seq, iteration: null, status: 'skipped', durationMs: 0, startedAt: null,
            error, errorCode: null, attempts: null, handled: false, mocked: false, ai: null,
        });
        runs.get.mockResolvedValue({ run: RUN, steps: [
            step(0, 'steps[0]', 'update_record', 'test: recorded in wouldWrite, nothing written'),
            step(1, 'steps[1]', 'toast', 'client step (runs in the browser; skipped here)'),
        ] });
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        await user.click(await screen.findByRole('button', { name: 'Open the run' }));
        const detail = await screen.findByTestId('run-detail');
        expect(within(detail).getByRole('heading', { level: 3 })).toHaveTextContent('Send the offer');
        expect(detail.textContent).not.toMatch(/steps\[|act_send|update_record/);
        const [first, second] = within(detail).getAllByTestId('run-step');
        expect(first).toHaveTextContent('Step 1 · Change a row');
        expect(within(first).getByTestId('run-step-error')).toHaveTextContent('Not really performed in a test: would write rows.');
        expect(within(first).getByTestId('run-step-error')).toHaveAttribute('data-tone', 'neutral');
        expect(within(second).getByTestId('run-step-error')).toHaveTextContent('Not really performed in a test: runs in the browser of whoever uses the app.');
    });

    it('a run shows the coverage it answers at once, without reading the list again', async () => {
        const user = userEvent.setup();
        const api = withActions(fakeApi([SUMMARY({ confirmed: true, coverage: 'confirmed', intent: 'x' })]));
        const run = api.run.getMockImplementation() as (...a: unknown[]) => Promise<Record<string, unknown>>;
        api.run.mockImplementation(async (...a: unknown[]) => ({ ...(await run(...a)), coverage: { actions: { covered: 1, total: 2, uncovered: ['act_other'] } } }));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        expect((await screen.findByTestId('tests-coverage')).textContent).toBe('0 of 2 actions covered by a confirmed test');
        // The list never answers again: what the view shows after the run comes from the run itself.
        api.list.mockImplementation(async () => new Promise(() => {}));
        await user.click(screen.getByRole('button', { name: 'Run all' }));
        await waitFor(() => expect(screen.getByTestId('tests-coverage').textContent).toBe('1 of 2 actions covered by a confirmed test'));
    });

    it('a part of a test the server refuses is said from its key, in the person\'s language', async () => {
        const user = userEvent.setup();
        const api = fakeApi([]);
        api.create.mockRejectedValue(Object.assign(new Error('expect[0].note is not part of a test'), {
            body: { details: { key: 'studio_tests.err_unknown_key', values: { key: 'expect[0].note', known: 'path, op, value' } } },
        }));
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'New test' }));
        const form = await screen.findByTestId('test-detail-new');
        await user.type(within(form).getByLabelText('Name'), 'x');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        expect((await within(form).findByRole('alert')).textContent).toBe('“expect[0].note” is not part of a test: here a test knows only path, op, value.');
    });

    it('the ask to say what a test protects is gone once the sentence is confirmed', async () => {
        const user = userEvent.setup();
        const api = fakeApi([SUMMARY({ intent: 'The offer reaches the customer', confirmed: true, coverage: 'confirmed' })]);
        renderWithClient(<TestsView appId="app1" actionIds={['act_send']} api={api} runs={runs} />);
        await user.click(await screen.findByRole('button', { name: 'sends the offer' }));
        const detail = await screen.findByTestId('test-detail');
        expect(within(detail).getByTestId('test-confirmed')).toBeTruthy();
        expect(within(detail).queryByTestId('intent-hint')).toBeNull();
        // A changed sentence is not confirmed yet: the ask comes back.
        await user.type(within(detail).getByLabelText('What it protects'), ' on time');
        // It has a sentence: the ask is to read and confirm it, not to write one.
        expect(within(detail).getByTestId('intent-hint')).toHaveTextContent('Read the sentence and confirm it');
    });
});
