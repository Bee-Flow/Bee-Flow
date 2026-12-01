// How an assignment tells what becomes of it, on its page and against a recording fetch (./taskWorld.testkit.tsx): a run
// that waits, one that is stopped, a test that failed, and what was decided in another tab.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('Stop', () => {
    it('is Stopping everywhere until the server says that it ended, and only then said to be stopped', async () => {
        const item = { ...ITEM, lastStatus: 'running' };
        const { user, sent } = openTask({ item, runs: [{ ...RUN, id: 'live', status: 'running' }, RUN] });
        await user.click((await screen.findAllByRole('button', { name: 'Stop' }))[0]);
        await waitFor(() => expect(sent('POST', `${TASK}/stop`)).toBeTruthy());
        await waitFor(() => expect(caption()).toBe('I’m stopping it.'));
        expect(pill()).toBe('stopping');
        expect(screen.getByTestId('cowork-task-stop')).toBeDisabled();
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

describe('decided in another tab', () => {
    const PROPOSAL = { id: 'pr-2', kind: 'repair', reasonCode: 'owner_request', stepId: null, stepTitle: null, status: 'open', fingerprint: 'e'.repeat(64), createdAt: null, decidedAt: null, changes: [], widens: [], replay: null, undoVersion: null, recipients: ['owner'] };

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

    it('a change that was decided there is gone from here', async () => {
        const proposals: unknown[] = [PROPOSAL];
        openTask({ proposals });
        await screen.findByTestId('cowork-task-change-review');
        proposals.splice(0);
        await comeBack();
        await waitFor(() => expect(screen.queryByTestId('cowork-task-change-review')).toBeNull());
    });
});
