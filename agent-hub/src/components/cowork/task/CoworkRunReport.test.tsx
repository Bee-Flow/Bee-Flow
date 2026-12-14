// From a failed assignment to an explanation, a repair or a retry, using recorded calls.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/test/mcpLibraryKit';
import { ITEM, openAdvancedTask, openTask, PLAN_TO_OTHERS, readyTaskInput, RUN, type World } from './taskWorld.testkit';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

const failed = {
    ...RUN, planId: 'p1', result: '', producedOutput: false, status: 'error', plain: 'The AI says the accounts are missing.',
    error: 'internal details', outcome: { kind: 'ai_failed', stepId: 'sum', sourceStepId: null },
};
const evidence = { count: 0, checked: 3, failed: 0, skipped: 0, reauth: 0 };
const source = { type: 'integration_action', status: 'success', depth: 0, kind: 'fixed', effect: 'reads', preview: 'sensitive preview', durationMs: 135 };
const trace = {
    runId: RUN.id, planVersion: 2, recorded: true, done: true, durationMs: 3000,
    steps: [
        { ...source, id: 'list', title: 'Find accounts', mail: { ...evidence, kind: 'accounts', count: 3, checked: 1 } },
        { ...source, id: 'read', title: 'Read the mail', mail: { ...evidence, kind: 'messages' } },
        { ...source, id: 'sum', title: 'Write the digest', kind: 'ai', type: 'ai_step' },
        { ...source, id: 'tell', title: 'Tell me', kind: 'deliver', effect: 'sends', type: 'notification' },
    ],
};
const failure = (extra: World = {}): World => ({ item: { ...ITEM, lastStatus: 'error' }, runs: [failed], trace, ...extra });
const report = (world: World = failure()) => openTask(world, { kind: 'task', id: 'w1', focus: 'result' });
const mailHeading = () => screen.findByRole('heading', { name: 'No messages found' }, { timeout: 4000 });
const needs = [{ kind: 'failed', itemId: ITEM.id, title: ITEM.title, runId: RUN.id, failure: { cause: 'ai_failed' } }];

describe('when the AI reported failure after technically successful steps', () => {
    it('marks the correct step even on an older trace, keeps the successful delivery, and distinguishes facts from the model message', async () => {
        const { user, all } = report();
        expect(await mailHeading()).toBeVisible();
        const panel = within(screen.getByTestId('cowork-task-run'));
        const list = panel.getAllByRole('listitem');
        expect(list).toHaveLength(4);
        expect(list[0]).toHaveTextContent('Accounts found: 3');
        expect(list[1]).toHaveTextContent('Folders checked: 3 · Messages found: 0');
        expect(list[2]).toHaveTextContent('Write the digestFailed');
        expect(list[3]).toHaveTextContent('Tell meDone');
        await user.click(panel.getByRole('button', { name: 'Go to step 3' }));
        expect(list[2]).toHaveFocus();
        expect(panel.queryByText(source.preview)).toBeNull();
        expect(panel.getByText(failed.plain)).not.toBeVisible();
        await user.click(panel.getByText('Original AI message'));
        expect(panel.getByText(failed.plain)).toBeVisible();
        expect(panel.queryByText(failed.error)).toBeNull();
        await user.click(panel.getByRole('button', { name: 'Technical details' }));
        expect(panel.getByText(failed.error)).toBeVisible();
        expect(all('GET', '/api/cowork/w1/runs/r1/trace')).toHaveLength(1);
    });

    it('prepares an editable repair request from evidence and keeps it across tabs without sending it', async () => {
        const { user, all } = report();
        await mailHeading();
        await user.click(screen.getByRole('button', { name: 'Ask Bee to fix it' }));
        const input = await readyTaskInput();
        expect(input).toHaveFocus();
        const draft = (input as HTMLTextAreaElement).value;
        expect(draft).toContain('Check the folders, time range and filters');
        expect(draft).toContain('Accounts found: 3 · Folders checked: 3 · Messages found: 0');
        expect(draft).not.toContain('accounts are missing');
        await user.click(screen.getByRole('button', { name: 'Review and test the steps' }));
        expect(await screen.findByRole('button', { name: 'Test, sends nothing' })).toBeVisible();
        expect(screen.getByRole('tab', { name: 'Steps' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('Failed in the last run')).toBeVisible();
        expect(screen.getByRole('textbox', { name: 'Ask Bee…' })).toHaveValue(draft);
        expect(all('POST', '/api/cowork/w1/conversation')).toHaveLength(0);
        expect(all('POST', '/api/cowork/w1/plan/try')).toHaveLength(0);
    });

    it('lets the owner check mail counts in a test without sending or showing raw mail', async () => {
        const testProgress = () => ({ tryId: 'try-1', done: true, status: 'error', steps: trace.steps.map(s => s.id === 'sum' ? { ...s, status: 'failed' } : s) });
        const { user, all } = report(failure({ testProgress }));
        await user.click(await screen.findByRole('button', { name: 'Review and test the steps' }));
        await user.click(await screen.findByRole('button', { name: 'Test, sends nothing' }));
        const checked = await screen.findByRole('list', { name: 'Mail checks in the test' });
        expect(checked).toHaveTextContent('Accounts found: 3');
        expect(checked).toHaveTextContent('Folders checked: 3 · Messages found: 0');
        expect(screen.getByTestId('cowork-task-tested')).toHaveTextContent('The test stopped at “Write the digest”');
        expect(screen.queryByText(source.preview)).toBeNull();
        expect(all('POST', '/api/cowork/w1/plan/try')).toHaveLength(1);
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(0);
    });

    it('follows recorded progress in execution order and leaves pending steps unticked', async () => {
        const steps = trace.steps.map(s => ({ ...s, status: s.id === 'sum' ? 'running' : s.id === 'tell' ? 'pending' : 'success' }));
        const live = { ...RUN, planId: failed.planId, status: 'running' };
        openTask({ item: { ...ITEM, lastStatus: 'running' }, runs: [live], trace: { ...trace, steps, done: false } });
        const progress = await screen.findByRole('progressbar', { name: 'Completed steps' });
        expect(progress).toHaveAttribute('value', '2');
        expect(progress).toHaveAttribute('max', '4');
        const rail = within(screen.getByRole('complementary', { name: 'Steps' }));
        expect(rail.getByRole('button', { name: /Read the mail/ })).toHaveTextContent('Done · Folders checked: 3');
        expect(rail.getByRole('button', { name: /Write the digest/ })).toHaveTextContent('In progress');
        expect(rail.getByRole('button', { name: /Tell me/ })).toHaveTextContent('Pending');
    });

    it('uses the same evidence in history, fetching no closed or unrelated runs', async () => {
        const earlier = { ...RUN, id: 'previous', planId: 'old' };
        const { user, all } = report(failure({ runs: [failed, earlier] }));
        await mailHeading();
        await user.click(screen.getByRole('tab', { name: 'Runs' }));
        await user.click(await screen.findByRole('button', { name: /No messages found/ }));
        expect(await screen.findByText('Accounts found: 3')).toBeVisible();
        expect(screen.getByText('Original AI message')).toBeVisible();
        expect(screen.getByText(failed.plain)).not.toBeVisible();
        expect(all('GET', '/api/cowork/w1/runs/r1/trace')).toHaveLength(1);
        expect(all('GET', '/api/cowork/w1/runs/previous/trace')).toHaveLength(0);
    });

    it('never overwrites the owner’s own message with an automatic suggestion', async () => {
        const { user } = report();
        const input = await readyTaskInput();
        await user.type(input, 'Use only my work account');
        await user.click(await screen.findByRole('button', { name: 'Ask Bee to fix it' }));
        expect(input).toHaveValue('Use only my work account');
        expect(input).toHaveFocus();
        expect(screen.getByText(/Your draft is still here/)).toBeVisible();
    });

    it('keeps a failed test on Steps without marking it as the failure of the real run', async () => {
        const tried = { status: 'failed', current: true, required: false, tryId: 'try-1', problems: ['Test failed.'] };
        const { user } = openTask(failure({
            plan: { ...PLAN_TO_OTHERS, tried },
            testProgress: () => ({ tryId: 'try-1', status: 'error', done: true, steps: [{ id: 'read', title: 'Read the mail', status: 'error' }] }),
        }));
        await user.click(await screen.findByRole('tab', { name: 'Steps' }));
        expect(await screen.findByTestId('cowork-task-tested')).toHaveTextContent('The test stopped at “Read the mail”');
        await user.click(screen.getByRole('tab', { name: 'Overview' }));
        const rail = within(await screen.findByRole('complementary', { name: 'Steps' }));
        expect(rail.getByRole('button', { name: /Write the digest/ })).toHaveTextContent('The AI reported a problem here');
        expect(rail.getByRole('button', { name: /Read the mail/ })).not.toHaveTextContent('It stopped here');
    });

    it('shows the checks that ran on the overview before the owner has to open the report', async () => {
        openTask(failure());
        expect(await screen.findByText('Accounts found: 3 · Folders checked: 3 · Messages found: 0')).toBeVisible();
        expect(screen.queryByText(failed.plain)).toBeNull();
        expect(screen.queryByText('sensitive preview')).toBeNull();
    });

    it('does not pin a previous version’s error to the current plan or propose the old fix', async () => {
        const { user } = openTask(failure({ trace: { ...trace, planVersion: 1 } }));
        await user.click(await screen.findByRole('button', { name: 'See what happened' }));
        expect(await mailHeading()).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Back to overview' }));
        const rail = within(await screen.findByRole('complementary', { name: 'Steps' }));
        expect(rail.queryByText('The AI reported a problem here')).toBeNull();
        expect(screen.queryByText('No messages found')).toBeNull();
        await user.click(screen.getByRole('tab', { name: 'Steps' }));
        expect(screen.queryByText('Failed in the last run')).toBeNull();
    });

    it('keeps the previous report open with an error if the retry was refused', async () => {
        const { user, all } = report(failure({ startRun: () => ({ success: false }) }));
        await user.click(await screen.findByRole('button', { name: 'Run it again' }));
        expect(await screen.findByText('That did not work. Try again.')).toBeVisible();
        expect(await mailHeading()).toBeVisible();
        expect(screen.getByText('Accounts found: 3')).toBeVisible();
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(1);
    });

    it('does not pull the owner back to the report if a retry is refused after they left', async () => {
        const start = deferred<{ success: boolean }>();
        const { user, all } = report(failure({ startRun: () => start.promise }));
        await user.click(await screen.findByRole('button', { name: 'Run it again' }));
        await waitFor(() => expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(1));
        await user.click(screen.getByRole('tab', { name: 'Steps' }));
        start.resolve({ success: false });
        expect(await screen.findByText('That did not work. Try again.')).toBeVisible();
        expect(screen.getByRole('tab', { name: 'Steps' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByRole('heading', { name: 'No messages found' })).toBeNull();
    });

    it('allows the trace request to be retried without starting another run', async () => {
        let offline = true;
        const { user, all } = report(failure({ failTrace: () => offline }));
        expect(await screen.findByText('Couldn’t load the steps for this run.')).toBeVisible();
        offline = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        await screen.findByText('Accounts found: 3');
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(0);
    });

    it('opens the actual report from an advanced failure card and can come back to it', async () => {
        const { user, all } = await openAdvancedTask(failure({ needs }));
        await user.click(await screen.findByRole('button', { name: 'See what is wrong' }));
        expect(await mailHeading()).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Back to overview' }));
        expect(await screen.findByRole('button', { name: 'Put this aside' })).toBeVisible();
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(0);
    });

    it('keeps the send confirmation on retry and drops it when the owner leaves the tab', async () => {
        const { user, all } = await openAdvancedTask(failure({ needs, plan: PLAN_TO_OTHERS }));
        await user.click(await screen.findByRole('button', { name: 'Run it again' }));
        expect(await screen.findByRole('group', { name: 'Run now' })).toBeVisible();
        await user.click(screen.getByRole('tab', { name: 'Runs' }));
        await user.click(screen.getByRole('tab', { name: 'Overview' }));
        expect(screen.queryByRole('group', { name: 'Run now' })).toBeNull();
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(0);
    });

    it('does not present an unrecorded plan as executed or diagnose its mail', async () => {
        report(failure({ trace: { ...trace, recorded: false } }));
        expect(await screen.findByText('Step details are unavailable for this run.')).toBeVisible();
        expect(screen.queryByText('No messages found')).toBeNull();
        expect(screen.getByText(failed.plain)).toBeVisible();
    });
});

it('reports a refused stop while the run is still in progress', async () => {
    const { user } = openTask({ item: { ...ITEM, lastStatus: 'running' }, stopRun: () => ({ stopped: false }) });
    await user.click((await screen.findAllByRole('button', { name: 'Stop' }))[0]);
    expect(await screen.findByText('Couldn’t stop the assignment. Check its current status.')).toBeVisible();
    await waitFor(() => expect(screen.getByTestId('cowork-status')).toHaveAttribute('data-status', 'running'));
});
