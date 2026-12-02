// How an assignment tells what becomes of it, on its page and against a recording fetch (./taskWorld.testkit.tsx): a run
// that waits, one that is stopped, a test that failed, and what was decided in another tab.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { ITEM, NEEDS_APPROVAL, NO_PLAN, MADE_JOB, openAdvancedTask, openTask, PLAN_WAITING, readyTaskInput, RUN, type World } from './taskWorld.testkit';

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

const TASK = '/api/cowork/w1';
const caption = () => document.querySelector('.cowork-activity-current')?.textContent ?? '';
const pill = () => screen.getByTestId('cowork-status').getAttribute('data-status');
/** The reader comes back to this tab. */
const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('visibilitychange')); });

const WAITING_RUN = { ...RUN, id: 'r2', status: 'waiting', result: 'This run is waiting for a decision. It continues when you have decided, under Approvals.' };
const DECISION = { kind: 'decision', itemId: 'w1', title: 'Weekly digest', runId: 'r2', since: null, reason: null, plan: null, approvalId: 'a1' };

describe('a run that stops for a decision', () => {
    it('is told as that as it ends, with what it waits for, and never as a result', async () => {
        const item = { ...ITEM };
        const world: World = { item, runs: [RUN], needs: [] };
        const { user } = openTask(world);
        await user.click(await screen.findByRole('button', { name: 'Run now' }));
        await waitFor(() => expect(pill()).toBe('running'));
        Object.assign(item, { lastStatus: 'waiting', runCount: 4 });
        world.runs?.unshift(WAITING_RUN);
        world.needs?.push(DECISION);
        expect(await screen.findByTestId('cowork-need-card', {}, { timeout: 8000 })).toBeVisible();
        expect(screen.getByRole('log')).toHaveTextContent('A message waits for you. Nothing is sent until you say so.');
        expect(screen.queryByText(/Your result is ready/)).toBeNull();
        expect(pill()).toBe('needs');
    }, 15_000);

    it.each([['with its card', [DECISION]], ['before its card is read', []]])('opened at its result, %s, it says that it waits', async (_when, needs) => {
        window.history.replaceState(null, '', '/app/cowork/w1?view=result');
        openTask({ item: { ...ITEM, lastStatus: 'waiting' }, runs: [WAITING_RUN], needs });
        if (needs.length) expect(await screen.findByTestId('cowork-need-card')).toBeVisible();
        else expect(await screen.findByTestId('cowork-task-result')).toHaveTextContent(/^Waits for you · .*Waits for your decision\./);
        expect(screen.queryByText(/under Approvals/)).toBeNull();
        window.history.replaceState(null, '', '/');
    });
});

describe('a run that failed', () => {
    const FAILED_RUN = { ...RUN, status: 'error', result: '', plain: 'The AI is not available right now. Ask your administrator to check the AI set-up.', planId: 'p1' };
    const NEED = { kind: 'failed', itemId: 'w1', title: 'Weekly digest', runId: 'r1', since: null, reason: null, plan: null, failure: { cause: 'step', step: 'Write the digest', source: null, app: null } };

    it('is read under its own name, with why in full and what can be done about it', async () => {
        const { user } = openTask({ item: { ...ITEM, lastStatus: 'error' }, runs: [FAILED_RUN], needs: [NEED] });
        await user.click(await screen.findByRole('button', { name: 'See what happened' }));
        expect(await screen.findByRole('heading', { name: 'The last run' })).toBeVisible();
        expect(screen.getByTestId('cowork-task-run-line')).toHaveTextContent(FAILED_RUN.plain);
        expect(screen.getByRole('button', { name: 'Run it again' })).toBeVisible();
        expect(screen.getByRole('button', { name: 'Ask Bee to fix it' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'See what happened' })).toBeNull();
    });

    it('of one that goes on by itself still says when it runs next', async () => {
        openTask({ item: { ...ITEM, lastStatus: 'error' }, runs: [FAILED_RUN], needs: [NEED] });
        await waitFor(() => expect(screen.getByTestId('cowork-task-when')).toHaveTextContent(/Next: /));
        expect(pill()).toBe('failed');
    });
});

describe('Stop', () => {
    it('is Stopping everywhere until the server says that it ended, and only then said to be stopped', async () => {
        const item = { ...ITEM, lastStatus: 'running' };
        const { user, sent, all } = openTask({ item, runs: [{ ...RUN, id: 'live', status: 'running' }, RUN] });
        await user.click(await screen.findByTestId('cowork-task-stop'));
        await waitFor(() => expect(sent('POST', `${TASK}/stop`)).toBeTruthy());
        await waitFor(() => expect(caption()).toBe('I’m stopping it.'));
        expect(pill()).toBe('stopping');
        const stopping = screen.getByRole('button', { name: 'Stopping…' });
        expect(stopping).toHaveFocus();
        expect(stopping).toHaveAttribute('aria-disabled', 'true');
        await user.click(stopping);
        expect(all('POST', `${TASK}/stop`)).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
        expect(screen.queryByText(/^Stopped\./)).toBeNull();

        Object.assign(item, { lastStatus: 'stopped', runCount: 4 });
        expect(await screen.findByText('Stopped. What the run had already done stays done.', {}, { timeout: 8000 })).toBeVisible();
        expect(pill()).not.toBe('stopping');
    }, 15_000);

    it('of the first making says that there are no steps yet', async () => {
        const world: World = { item: { ...ITEM, lastStatus: null, runCount: 0 }, runs: [], plan: { ...NO_PLAN, job: MADE_JOB } };
        const { user } = openTask(world);
        await waitFor(() => expect(pill()).toBe('making'));
        await user.click(screen.getByTestId('cowork-task-stop'));
        await waitFor(() => expect(pill()).toBe('stopping'));
        world.plan = { ...NO_PLAN, job: { ...MADE_JOB, status: 'stopped', errorCode: 'stopped' } };
        expect(await screen.findByText('Stopped. There are no steps yet.', {}, { timeout: 6000 })).toBeVisible();
    }, 10_000);
});

describe('a test that failed', () => {
    const FAILED = { ...PLAN_WAITING, triedResult: null, tried: { ...PLAN_WAITING.tried, status: 'failed', blocksApproval: true, tryId: 'try-1', problems: ["'Read the mail' did not work."] } };
    const world = (): World => ({
        plan: FAILED, needs: [{ ...NEEDS_APPROVAL, tried: 'failed' }],
        testProgress: () => ({ tryId: 'try-1', done: true, status: 'error', error: 'HTTP 500 at step read', steps: [{ id: 'read', title: 'Read the mail', status: 'error', error: 'HTTP 500' }] }),
    });

    it('says which step and why, also when the page is opened much later, and so does what Bee is asked', async () => {
        const { user } = openTask(world());
        await waitFor(() => expect(caption()).toBe('The test stopped at “Read the mail”. Nothing was changed or sent.'));
        expect(within(screen.getByRole('complementary', { name: 'Steps' })).getByRole('button', { name: /Read the mail/ })).toHaveTextContent('It stopped here');
        await user.click(screen.getByRole('button', { name: 'Ask Bee to fix it' }));
        expect(await readyTaskInput()).toHaveValue("Fix this: The test stopped at “Read the mail”. Nothing was changed or sent. 'Read the mail' did not work.");
        await user.click(screen.getByRole('button', { name: 'See what went wrong' }));
        expect(await screen.findByTestId('cowork-task-tested')).toHaveTextContent('The test stopped at “Read the mail”.');
        expect(screen.getByTestId('cowork-task-tested-why')).toHaveTextContent("'Read the mail' did not work.");
    });

    it('is told once in the advanced view, on its card, with one way to ask Bee', async () => {
        await openAdvancedTask(world());
        expect(await screen.findByTestId('cowork-need-card')).toBeVisible();
        expect(screen.queryByText(/^The test stopped at/)).toBeNull();
        expect(screen.getAllByRole('button', { name: 'Ask Bee to fix it' })).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'See what went wrong' })).toBeNull();
    });
});

const PROPOSAL = { id: 'pr-2', kind: 'repair', reasonCode: 'owner_request', stepId: null, stepTitle: null, status: 'open', fingerprint: 'e'.repeat(64), createdAt: null, decidedAt: null, changes: [], widens: [], replay: null, undoVersion: null, recipients: ['owner'] };

describe('"yes" to a change that is ready', () => {
    const say = async (user: ReturnType<typeof openTask>['user'], line: string) => user.type(await readyTaskInput(), `${line}{Enter}`);

    it('approves what is on screen, without asking Bee what was meant, and clears an answer that failed before', async () => {
        const { user, sent, all } = openTask({ proposals: [PROPOSAL], conversation: () => jsonResponse({ error: 'The AI is not available right now.' }, 503) });
        await screen.findByTestId('cowork-task-change-review');
        await say(user, 'Is it short?');
        expect(await screen.findByText('The AI is not available right now.')).toBeVisible();
        await user.clear(await readyTaskInput());
        await say(user, 'Yes, do it');
        await waitFor(() => expect(sent('POST', `${TASK}/proposals/pr-2/approve`)?.body).toEqual({ fingerprint: PROPOSAL.fingerprint }));
        expect(all('POST', `${TASK}/conversation`)).toHaveLength(1);
        expect(screen.queryByText('The AI is not available right now.')).toBeNull();
    });

    it('is no yes to what cannot be seen: the change is shown first', async () => {
        const { user, sent } = openTask({ proposals: [PROPOSAL] });
        await screen.findByTestId('cowork-task-change-review');
        await user.click(screen.getByRole('tab', { name: 'Runs' }));
        expect(screen.queryByTestId('cowork-task-change-review')).toBeNull();
        await user.type(screen.getAllByRole('textbox', { name: 'Ask Bee…' })[0], 'yes{Enter}');
        expect(await screen.findByTestId('cowork-task-change-review')).toBeVisible();
        expect(sent('POST', `${TASK}/proposals/pr-2/approve`)).toBeUndefined();
    });
});

describe('decided in another tab', () => {
    it('steps that were approved there are no longer asked about here once the reader comes back', async () => {
        const world: World = { plan: PLAN_WAITING, needs: [NEEDS_APPROVAL] };
        openTask(world);
        await waitFor(() => expect(caption()).toMatch(/ready and tested/));
        world.plan = { ...PLAN_WAITING, upToDate: true, approved: { version: 1, fingerprint: PLAN_WAITING.draft.fingerprint, approvedAt: '2026-12-01T09:00:00.000Z', permissions: {} }, triedResult: null };
        world.needs?.splice(0);
        await comeBack();
        await waitFor(() => expect(caption()).toBe('The latest result is ready.'));
        await waitFor(() => expect(pill()).toBe('scheduled'));
    });

    it('a decision that is refused because of that is said, and the card with its buttons goes', async () => {
        const proposals: unknown[] = [PROPOSAL];
        const { user } = openTask({ proposals, decide: () => { proposals.splice(0); return jsonResponse({ error: 'This proposal was already decided.' }, 409); } });
        await user.click(within(await screen.findByTestId('cowork-task-change-review')).getByRole('button', { name: 'Approve' }));
        expect(await screen.findByText('This proposal was already decided.')).toBeVisible();
        await waitFor(() => expect(screen.queryByTestId('cowork-task-change-review')).toBeNull());
    });

    it('a change that was decided there is gone from here', async () => {
        const proposals: unknown[] = [PROPOSAL];
        openTask({ proposals });
        await screen.findByTestId('cowork-task-change-review');
        proposals.splice(0);
        await comeBack();
        await waitFor(() => expect(screen.queryByTestId('cowork-task-change-review')).toBeNull());
    });
});
