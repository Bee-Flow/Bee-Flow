// The opened assignment always says what holds (./taskMoment.ts on the page): every button Bee names is there in both
// views, a change never overwrites newer instructions, nothing that was typed is lost, what was done is said, and what
// ended a while ago no longer speaks. Against a recording fetch (./taskWorld.testkit.tsx); no module is mocked.
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITEM, MADE_JOB, NEEDS_APPROVAL, openAdvancedTask, openTask, PLAN_WAITING, readyTaskInput, RUN, type World } from './taskWorld.testkit';

const ADDRESS = window.location.href;
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', ADDRESS); sessionStorage.clear(); });

const TASK = '/api/cowork/w1';
const MODES = [['with Bee', openTask], ['advanced', openAdvancedTask]] as const;
const shorter = () => ({ action: 'change', answer: 'I will.', instruction: 'Keep it short.' });
const WAITING: World = { plan: PLAN_WAITING, needs: [NEEDS_APPROVAL], conversation: shorter };
/** What Bee was told and is not saved yet, where she asks about it (beside the page it is there for a phone as well). */
const question = async () => (await screen.findAllByRole('group', { name: 'Not saved yet' }))[0];
const boxes = () => screen.getAllByRole('textbox', { name: 'Ask Bee…' });
async function tell(user: ReturnType<typeof openTask>['user'], line: string) {
    await screen.findByTestId('cowork-task-header');
    await user.type(boxes()[0], `${line}{Enter}`);
}
const caption = () => document.querySelector('.cowork-activity-current')?.textContent ?? '';

describe('a change asked of Bee before the first approval', () => {
    it.each(MODES)('%s: review holds never offer Resume as an alternative to approval', async (_mode, openIn) => {
        await openIn({ ...WAITING, item: { ...ITEM, isActive: false, inactiveReason: 'review', setup: { steps: 'wanted' } } });
        await screen.findByTestId('cowork-task-header');
        expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    });

    it.each(MODES)('%s: the button she names is right there, and saves what she was told', async (_mode, openIn) => {
        const { user, sent } = await openIn({ ...WAITING });
        await tell(user, 'Make it short');
        const asked = await question();
        expect(asked).toHaveTextContent('Keep it short.');
        await user.click(within(asked).getByRole('button', { name: 'Save and test' }));
        await waitFor(() => expect(sent('PUT', TASK)?.body).toEqual({ prompt: 'Sum up the week.\n\nKeep it short.' }));
        await waitFor(() => expect(sent('POST', `${TASK}/plan/make`)).toBeTruthy());
        expect(screen.getAllByText(/Saved in the instructions\. I’m making the steps again/)[0]).toBeVisible();
    });

    it('“yes, do it” saves it, without asking Bee what was meant; the same change is not added twice', async () => {
        const { user, sent, all } = openTask({ ...WAITING });
        await tell(user, 'Make it short');
        await question();
        await tell(user, 'Really, make it short');
        await waitFor(() => expect(all('POST', `${TASK}/conversation`)).toHaveLength(2));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument());
        await user.type(boxes()[0], 'Yes, do it{Enter}');
        await waitFor(() => expect(sent('PUT', TASK)?.body).toEqual({ prompt: 'Sum up the week.\n\nKeep it short.' }));
        expect(all('POST', `${TASK}/conversation`)).toHaveLength(2);
    });

    it('never overwrites instructions that were edited meanwhile: it is added to them as they are at the save', async () => {
        const item = { ...ITEM };
        const first = openTask({ ...WAITING, item });
        await tell(first.user, 'Make it short');
        await question();
        first.leave();
        const { user, sent } = openTask({ ...WAITING, sameVisit: true, item: { ...item, prompt: 'My own new instructions.' } });
        await user.click(await within(await question()).findByRole('button', { name: 'Save and test' }));
        await waitFor(() => expect(sent('PUT', TASK)?.body).toEqual({ prompt: 'My own new instructions.\n\nKeep it short.' }));
    });

    it('the caption says that the change is not in the steps yet, not that the steps are ready', async () => {
        const { user } = openTask({ ...WAITING });
        await waitFor(() => expect(caption()).toBe('The steps are ready and tested. Check them once.'));
        await tell(user, 'Make it short');
        await question();
        await waitFor(() => expect(caption()).toBe('Your change is not in the steps yet. Save and test it.'));
    });

    it('Cancel forgets it', async () => {
        const { user } = openTask({ ...WAITING });
        await tell(user, 'Make it short');
        await user.click(within(await question()).getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('group', { name: 'Not saved yet' })).toBeNull();
        expect(sessionStorage.getItem('beeflow::cowork-task:w1:pending')).toBeNull();
    });
});

describe('a question handed over from the home', () => {
    it('is acted on with the steps as they are, not as they were before they were read', async () => {
        let give = () => {};
        const plan = new Promise<void>((resolve) => { give = resolve; });
        let asked = 'Make it short';
        const takeQuestion = () => { const now = asked; asked = ''; return now; };
        const { sent } = openTask({ conversation: shorter, planWaits: plan }, { kind: 'task', id: 'w1', takeQuestion });
        await readyTaskInput();
        expect(sent('POST', `${TASK}/conversation`)).toBeUndefined();
        await act(async () => { give(); await plan; });
        // The steps are approved: a change of them is worked out and tested, not written into the instructions.
        await waitFor(() => expect(sent('POST', `${TASK}/proposals`)?.body).toMatchObject({ instruction: 'Keep it short.' }));
        expect(sent('PUT', TASK)).toBeUndefined();
    });

    it('steps that could not be loaded are not changed, and the page says so with a way to try again', async () => {
        let fails = true;
        const { user, sent } = openTask({ conversation: shorter, failPlan: () => fails });
        await waitFor(() => expect(caption()).toBe('I could not load the steps of this assignment.'));
        expect(screen.getByRole('button', { name: 'Run now' })).toBeDisabled();
        await tell(user, 'Make it short');
        expect(await screen.findByText(/I could not load the steps, so I cannot change them now/)).toBeVisible();
        expect(sent('PUT', TASK)).toBeUndefined();
        fails = false;
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('complementary', { name: 'Steps' })).toBeVisible();
    });
});

describe('what ended', () => {
    const PROPOSAL = { id: 'pr-2', kind: 'repair', reasonCode: 'owner_request', stepId: null, stepTitle: null, status: 'open', fingerprint: 'e'.repeat(64), createdAt: null, decidedAt: null, changes: [], widens: [], replay: null, undoVersion: null, recipients: ['owner'] };

    it.each(MODES)('%s: a change that is ready is decided on right there, in words, and Bee says what came of it', async (_mode, openIn) => {
        const { user, sent } = await openIn({ proposals: [PROPOSAL] });
        const review = await screen.findByTestId('cowork-task-change-review');
        expect(review).toHaveTextContent('It sends to: you');
        expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
        await user.click(within(review).getByRole('button', { name: 'Approve' }));
        await waitFor(() => expect(sent('POST', `${TASK}/proposals/pr-2/approve`)?.body).toEqual({ fingerprint: PROPOSAL.fingerprint }));
        expect((await screen.findAllByText('Done. Your change is in the steps, and holds from the next run on.'))[0]).toBeVisible();
    });

    it('an approved change is read again in the instructions it was added to', async () => {
        const item = { ...ITEM };
        const { user, all } = openTask({ item, proposals: [PROPOSAL] });
        const review = await screen.findByTestId('cowork-task-change-review');
        const before = all('GET', TASK).length;
        item.prompt = 'Sum up the week. Keep it short.';
        await user.click(within(review).getByRole('button', { name: 'Approve' }));
        await waitFor(() => expect(all('GET', TASK).length).toBeGreaterThan(before));
        await user.click(screen.getByRole('tab', { name: 'Settings' }));
        await waitFor(() => expect(screen.getByTestId('cowork-task-setting-what-value')).toHaveTextContent('Sum up the week. Keep it short.'));
    });

    it('a discarded change is not said to be applied', async () => {
        const { user } = openTask({ proposals: [PROPOSAL] });
        await user.click(within(await screen.findByTestId('cowork-task-change-review')).getByRole('button', { name: 'Discard proposal' }));
        expect(await screen.findByText('Fine, I left the steps as they are.')).toBeVisible();
        expect(screen.queryByText(/applied/)).toBeNull();
    });

    it('a test that passed no longer speaks once a run came after it', async () => {
        const world: World = { item: { ...ITEM }, runs: [RUN], testProgress: () => ({ tryId: 'try-1', done: true, status: 'success', steps: [] }), conversation: () => ({ action: 'test', answer: 'I will test it.', instruction: '' }) };
        const { user } = openTask(world);
        await tell(user, 'test it');
        await waitFor(() => expect(caption()).toBe('Tested just now on your real data. Nothing was changed or sent.'), { timeout: 4000 });
        await user.click(await screen.findByRole('button', { name: 'Run now' }));
        Object.assign(world.item as object, { lastStatus: 'error', runCount: 4 });
        world.runs?.unshift({ ...RUN, id: 'r2', status: 'error', result: '', plain: 'The mailbox was full.' });
        await waitFor(() => expect(caption()).toBe('The mailbox was full.'), { timeout: 8000 });
        expect((await screen.findAllByText('It did not work: The mailbox was full.'))[0]).toBeVisible();
    }, 15_000);

    it('pausing and resuming are said as they happen', async () => {
        const { user, sent } = openTask();
        await user.click(await screen.findByRole('button', { name: 'Pause' }));
        await waitFor(() => expect(sent('PUT', TASK)?.body).toEqual({ isActive: false }));
        expect(await screen.findByText('Paused. Nothing runs until you resume it.')).toBeVisible();
    });

    it.each(MODES)('%s: one pause message and one Resume once the updated assignment arrives', async (_mode, openIn) => {
        const item = { ...ITEM };
        const { user, all } = await openIn({ item, change: () => {
            item.isActive = !item.isActive;
            return { success: true };
        } });
        await user.click(await screen.findByRole('button', { name: 'Pause' }));
        const resume = await screen.findByRole('button', { name: 'Resume' });
        await waitFor(() => expect(resume).toBeEnabled());
        expect(screen.getAllByText('Paused. Nothing runs until you resume it.')).toHaveLength(1);
        await user.click(resume);
        expect(await screen.findByRole('button', { name: 'Pause' })).toBeVisible();
        expect(all('PUT', TASK).map(request => request.body)).toEqual([{ isActive: false }, { isActive: true }]);
    });

    it('an approval says what holds: it still waits for a time, and asks for one', async () => {
        const item = { ...ITEM, repeatInterval: null, daysOfWeek: null, nextRunAt: null, isActive: false, inactiveReason: 'choose_time', lastStatus: null, lastRunAt: null, runCount: 0 };
        const { user } = openTask({ item, plan: { ...PLAN_WAITING }, needs: [NEEDS_APPROVAL], runs: [], approvePlan: () => ({ ...PLAN_WAITING, upToDate: true, activation: 'choose_time' }) });
        await user.click(await screen.findByRole('button', { name: 'Review and approve' }));
        await user.click(await screen.findByRole('button', { name: 'Approve' }));
        expect(await screen.findByText('Approved. Choose when it runs; until then it waits.')).toBeVisible();
        expect(await screen.findByLabelText('It starts')).toBeVisible();
    });
});

describe('what is on the go', () => {
    it.each(MODES)('%s: a test this page did not start is shown running, without Approve, and can be stopped', async (_mode, openIn) => {
        const plan = { ...PLAN_WAITING, tried: { ...PLAN_WAITING.tried, status: 'running', blocksApproval: true, tryId: 'try-1' } };
        const { user, sent } = await openIn({ plan, needs: [{ ...NEEDS_APPROVAL, tried: 'running' }], testProgress: () => ({ tryId: 'try-1', done: false, status: 'running', steps: [{ id: 'read', title: 'Read the mail', status: 'running' }] }) });
        expect((await screen.findAllByText('I’m testing step 1 of 1: Read the mail'))[0]).toBeVisible();
        expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
        expect(screen.getByTestId('cowork-status')).toHaveAttribute('data-status', 'testing');
        await user.click(screen.getByTestId('cowork-task-stop'));
        await waitFor(() => expect(sent('POST', `${TASK}/stop`)).toBeTruthy());
    });

    it('a making of the steps nobody here started shows its phase and what it is made from', async () => {
        openTask({ plan: { ...PLAN_WAITING, job: { ...MADE_JOB, phase: 'drafted' } } });
        expect(await screen.findByTestId('cowork-task-asked')).toHaveTextContent('What you asked: “Sum up the week.”');
        expect(screen.getByTestId('cowork-status')).toHaveAttribute('data-status', 'making');
    });

    it('a change that is being worked out is told as that, and its failure too, after a reload', async () => {
        const world: World = { plan: { ...PLAN_WAITING, approved: PLAN_WAITING.draft, upToDate: true, job: { ...MADE_JOB, kind: 'change' } } };
        openTask(world);
        expect(await screen.findByText('Preparing and testing your change…')).toBeVisible();
        world.plan = { ...(world.plan as object), job: { ...MADE_JOB, kind: 'change', status: 'failed', phase: null, errorCode: 'cowork_change_failed', error: 'I could not work that in.' } };
        expect(await screen.findByText('I could not work that in.', {}, { timeout: 5000 })).toBeVisible();
    }, 10_000);

    it('steps older than the instructions offer to make them again, and no approval', async () => {
        const { user, sent } = openTask({ plan: { ...PLAN_WAITING, stale: true }, needs: [{ ...NEEDS_APPROVAL, stale: true }] });
        await waitFor(() => expect(caption()).toBe('Your change is not in these steps yet. Make them again.'));
        expect(screen.queryByRole('button', { name: /^Review and approve|^Approve/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Make the steps again' }));
        await waitFor(() => expect(sent('POST', `${TASK}/plan/make`)?.body).toMatchObject({ replaceId: 'a1' }));
    });
});

describe('the buttons of a card inside its own assignment', () => {
    const FAILED = { kind: 'failed', itemId: 'w1', title: 'Weekly digest', runId: 'r1', since: null, reason: null, plan: null, failure: { cause: 'permission', step: null, source: null, app: 'Outlook' } };

    it.each([
        ['an app that is no longer allowed opens Uses', FAILED, 'cowork-task-apps'],
        ['a run that failed opens that run', { ...FAILED, failure: { cause: 'other', step: null, source: null, app: null } }, 'cowork-task-run'],
    ] as const)('%s', async (_name, need, part) => {
        const { user, open } = openTask({ needs: [need], runs: [{ ...RUN, status: 'error', result: '', planId: 'p1' }] }, { kind: 'task', id: 'w1', focus: 'review' });
        await user.click(await screen.findByRole('button', { name: 'See what is wrong' }));
        expect(await screen.findByTestId(part)).toBeVisible();
        expect(open).not.toHaveBeenCalled();
    });

    it('steps whose test failed open at their steps', async () => {
        const plan = { ...PLAN_WAITING, triedResult: null, tried: { ...PLAN_WAITING.tried, status: 'failed', blocksApproval: true } };
        const { user } = openTask({ plan, needs: [{ ...NEEDS_APPROVAL, tried: 'failed' }] });
        await user.click(await screen.findByRole('button', { name: 'See what went wrong' }));
        expect(await screen.findByTestId('cowork-task-steps')).toBeVisible();
    });
});

describe('nothing is lost', () => {
    it('the sentence being typed and the conversation are there again after leaving, and gone with the assignment', async () => {
        const first = openTask({ conversation: () => ({ action: 'answer', answer: 'From the mail.', instruction: '' }) });
        await tell(first.user, 'Where from?');
        await screen.findByText('From the mail.');
        await first.user.type(boxes()[0], 'And make it');
        first.leave();

        const { user, close } = openTask({ sameVisit: true });
        expect(await readyTaskInput()).toHaveValue('And make it');
        expect(within(screen.getByRole('log', { name: 'Conversation with Bee' })).getByText('From the mail.')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        await user.click(await screen.findByRole('button', { name: 'Delete assignment' }));
        await waitFor(() => expect(close).toHaveBeenCalled());
        expect(Object.keys(sessionStorage).filter((name) => name.includes('w1'))).toEqual([]);
    });

    it('a message that did not arrive goes back to the box, once, with a sentence in the reader’s language', async () => {
        const { user } = openTask({ conversation: () => new Response('', { headers: { 'Content-Type': 'text/event-stream' } }) });
        await tell(user, 'Make it short');
        expect(await screen.findByText('My answer was cut off. Send it again.')).toBeVisible();
        expect(boxes()[0]).toHaveValue('Make it short');
        expect(screen.queryByRole('log')).toBeNull();
    });

    it('a new message gives up the confirmation that was open: only one question stands', async () => {
        const schedule = { repeatInterval: 'weekly', timeOfDay: '15:00', daysOfWeek: ['fri'], timezone: 'Europe/Amsterdam', nextRunAt: '2099-11-27T14:00:00.000Z' };
        const replies = [{ action: 'pause', answer: 'Please confirm.', instruction: '' }, { action: 'when', answer: 'Here is the new schedule.', instruction: '', schedule }];
        const { user } = openTask({ conversation: () => replies.shift() });
        await tell(user, 'Pause it');
        expect(await screen.findByRole('group', { name: 'Pause' })).toBeVisible();
        await tell(user, 'No, every Friday at three');
        expect(await screen.findByRole('group', { name: 'Apply schedule' })).toBeVisible();
        expect(screen.queryByRole('group', { name: 'Pause' })).toBeNull();
    });
});

describe('where its owner is', () => {
    const at = (path: string) => { window.history.replaceState(null, '', path); };

    it('the tab and what is open are in the address, and Back goes to the place before', async () => {
        at('/app/cowork/w1');
        const { user } = openTask();
        await user.click(await screen.findByRole('button', { name: 'Open result' }));
        expect(window.location.search).toBe('?view=result');
        await user.click(screen.getByRole('tab', { name: 'Runs' }));
        expect(new URLSearchParams(window.location.search).get('tab')).toBe('runs');
        act(() => { window.history.back(); });
        expect(await screen.findByRole('tab', { name: 'Overview', selected: true })).toBeVisible();
        expect(screen.getByTestId('cowork-task-result-text')).toBeVisible();
    });

    it('a reload and a link come back to the same place', async () => {
        at('/app/cowork/w1?tab=settings');
        openTask();
        expect(await screen.findByRole('tab', { name: 'Settings', selected: true })).toBeVisible();
    });

    it('what is asked before it is done has no address of its own', async () => {
        at('/app/cowork/w1');
        const { user } = openTask();
        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        expect(await screen.findByTestId('cowork-task-delete-confirm')).toBeVisible();
        expect(window.location.search).toBe('');
    });

    it('the focus goes to the heading of what opened, and back to what opened it', async () => {
        const { user } = openTask();
        await user.click(await screen.findByRole('button', { name: 'Open result' }));
        expect(screen.getByRole('heading', { name: 'Result' })).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Back to overview' }));
        expect(screen.getByRole('button', { name: 'Open result' })).toHaveFocus();
    });
});

describe('the steps beside Bee', () => {
    it('say what choosing one does, keep the caption true, and Escape chooses none', async () => {
        const { user } = openTask();
        const rail = within(await screen.findByRole('complementary', { name: 'Steps' }));
        expect(rail.getByText('Choose steps to tell Bee what to change in them.')).toBeVisible();
        const before = caption();
        await user.click(rail.getByRole('button', { name: /Read the mail/ }));
        expect(screen.getByText('About 1 step')).toBeVisible();
        expect(caption()).toBe(before);
        await user.keyboard('{Escape}');
        expect(screen.queryByText('About 1 step')).toBeNull();
        expect(rail.getByRole('button', { name: /Read the mail/ })).toHaveAttribute('aria-pressed', 'false');
    });

    it('mark the one the last run stopped at', async () => {
        const trace = { runId: 'r1', planVersion: 2, recorded: true, done: true, durationMs: 1, steps: [{ id: 'sum', title: 'Write the digest', kind: 'ai', effect: 'reads', status: 'failed', depth: 0, durationMs: 1, held: false, error: 'x', preview: null }] };
        openTask({ runs: [{ ...RUN, status: 'error', result: '', planId: 'p1' }], trace });
        const rail = within(await screen.findByRole('complementary', { name: 'Steps' }));
        await waitFor(() => expect(rail.getByRole('button', { name: /Write the digest/ })).toHaveTextContent('It stopped here'));
    });
});

describe('a result', () => {
    it('can be copied as it was written, and leads to the runs before it', async () => {
        const { user } = openTask({ runs: [{ ...RUN, result: '**Three** invoices.' }] });
        await user.click(await screen.findByRole('button', { name: 'Open result' }));
        const result = await screen.findByTestId('cowork-task-result');
        expect(within(result).getByText('Three', { selector: 'strong' })).toBeVisible();
        await user.click(within(result).getByRole('button', { name: 'Copy' }));
        expect(await within(result).findByText('Copied')).toBeVisible();
        expect(await navigator.clipboard.readText()).toBe('**Three** invoices.');
        await user.click(within(result).getByRole('button', { name: 'Earlier runs' }));
        expect(screen.getByRole('tab', { name: 'Runs', selected: true })).toBeVisible();
    });
});
