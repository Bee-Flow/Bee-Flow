// The opened task (./CoworkTaskView.tsx) against a recording fetch (./taskWorld.testkit.tsx), no module mocked: its
// steps in run order with the in-between steps folded and the recipient named, "Run for real now" held back with the
// reason said, what the test produced before the first approval, Share and Give away under People, Restore, Delete
// and raw errors under History, and someone else's task read only.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { softClasses } from '../crisp.testkit';
import { ITEM, NEEDS_APPROVAL, NO_PLAN, PLAN_TO_OTHERS, PLAN_WAITING, RUN, openAdvancedTask, openTask } from './taskWorld.testkit';

const AUTO_FIX = {
    id: 'pr-auto', kind: 'repair', reasonCode: 'reference_fixed', stepId: 'read', stepTitle: 'Read the mail', status: 'approved', fingerprint: 'f'.repeat(64),
    createdAt: null, decidedAt: '2026-11-24T08:00:00.000Z', changes: [], widens: [], replay: null, undoVersion: 1,
};
const FAILED_RUN = { id: 'r0', status: 'error', startedAt: '2026-11-22T08:00:00.000Z', error: 'datetime: input "{{steps.dtac3ed7.output.iso}}" did not resolve to a parseable date' };
/** The making that made the steps of PLAN_WAITING, with what Bee said about them. */
const MADE = {
    id: 'j1', kind: 'make', status: 'done', phase: null, round: 2, steps: [], step: null, tryId: null, startedAt: '2026-11-23T08:00:00.000Z',
    finishedAt: '2026-11-23T08:02:00.000Z', errorCode: null, error: null, summary: 'Each run sums up the week. Slack is not connected, so it is not posted there.', stale: false,
};

afterEach(() => { vi.unstubAllGlobals(); });

async function selectTab(user: ReturnType<typeof openTask>['user'], name: string) {
    await user.click(await screen.findByRole('tab', { name }));
    return screen.getByRole('tabpanel', { name });
}

describe('the task page is crisp', () => {
    it('nothing that holds text carries a transform, a filter or a backdrop filter at rest: closed, and with every row opened', async () => {
        const { user } = await openAdvancedTask({ plan: PLAN_WAITING, needs: [NEEDS_APPROVAL], runs: [FAILED_RUN, RUN], colleagues: [{ id: 'u2', name: 'Bo Jansen' }] });
        const page = await screen.findByTestId('cowork-task-view');
        await screen.findByTestId('cowork-task-would-receive');
        await waitFor(() => expect(within(page).getAllByTestId('cowork-task-run')).toHaveLength(2));
        expect(softClasses(page)).toEqual([]);
        const rowsByTab = {
            Settings: ['cowork-task-setting-what', 'cowork-task-setting-when', 'cowork-task-setting-uses', 'cowork-task-setting-sends',
                'cowork-task-row-share', 'cowork-task-row-pass', 'cowork-task-row-template', 'cowork-task-row-give'],
            Runs: ['cowork-task-row-changes', 'cowork-task-row-proof'],
        };
        for (const [tab, ids] of Object.entries(rowsByTab)) {
            const panel = await selectTab(user, tab);
            for (const id of ids) {
                const head = within(within(panel).getByTestId(id)).getAllByRole('button')[0];
                await user.click(head);
                expect(head).toHaveAttribute('aria-expanded', 'true');
                expect(softClasses(panel), id).toEqual([]);
            }
        }
        await user.click(within(within(page).getAllByTestId('cowork-task-run')[0]).getByRole('button'));
        await user.click(within(page).getAllByRole('button', { name: 'Technical details' })[0]);
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        expect(screen.getByTestId('cowork-task-delete-confirm')).toBeVisible();
        expect(softClasses(page)).toEqual([]);
    });
});

describe('CoworkTaskView', () => {
    it('shows one activity indicator for a running task', async () => {
        await openAdvancedTask({ item: { ...ITEM, lastStatus: 'running' }, runs: [{ ...RUN, status: 'running' }] });
        const progress = await screen.findByTestId('cowork-task-progress');
        expect(screen.getByRole('tabpanel', { name: 'Overview' })).toHaveTextContent('Running');
        expect(progress).toBeVisible();
        expect(screen.getAllByTestId('cowork-task-progress')).toHaveLength(1);
    });

    it('only shows the selected panel and supports keyboard navigation between tabs', async () => {
        const { user } = await openAdvancedTask();
        const result = await screen.findByRole('tab', { name: 'Overview', selected: true });
        const panel = screen.getByRole('tabpanel', { name: 'Overview' });
        expect(result).toHaveAttribute('aria-controls', panel.id);
        expect(panel).toHaveAttribute('aria-labelledby', result.id);
        expect(screen.getByTestId('cowork-task-settings')).not.toBeVisible();
        result.focus();
        await user.keyboard('{ArrowRight}');
        expect(screen.getByRole('tab', { name: 'Runs', selected: true })).toHaveFocus();
        expect(panel).not.toBeVisible();
        expect(screen.getByRole('tabpanel', { name: 'Runs' })).toBeVisible();
    });

    it('renders an existing JSON-wrapped Markdown result on the Result tab and in its history row', async () => {
        const result = JSON.stringify({ answer: '# Weekoverzicht meetings\n\n- **Veiligheid**\n- Actiepunten' });
        const { user } = await openAdvancedTask({ runs: [{ ...RUN, result }] });
        const latest = within(await screen.findByRole('tabpanel', { name: 'Overview' }));
        expect(await latest.findByRole('heading', { name: 'Weekoverzicht meetings' })).toBeVisible();
        expect(latest.getAllByRole('listitem')).toHaveLength(2);
        expect(latest.getByText('Veiligheid', { selector: 'strong' })).toBeVisible();

        const history = within(await selectTab(user, 'Runs'));
        expect(history.getByTestId('cowork-task-run-line')).toHaveTextContent(/^Weekoverzicht meetings$/);
        await user.click(within(history.getByTestId('cowork-task-run')).getByRole('button'));
        expect(history.getByRole('heading', { name: 'Weekoverzicht meetings' })).toBeVisible();
        expect(history.getByText('Veiligheid', { selector: 'strong' })).toBeVisible();
    });

    it('opens the Steps tab from a steps shortcut and shows them in run order with in-between steps folded', async () => {
        const { user } = await openAdvancedTask({}, { kind: 'task', id: 'w1', focus: 'steps' });
        expect(await screen.findByRole('tabpanel', { name: 'Steps' })).toBeVisible();
        const steps = await screen.findByTestId('cowork-task-steps');
        await waitFor(() => expect(within(steps).getAllByTestId('cowork-task-step')).toHaveLength(3));
        expect(within(steps).getAllByTestId('cowork-task-step').map((li) => li.textContent)).toEqual([
            expect.stringContaining('Read the mail'), expect.stringContaining('Write the digest'), expect.stringContaining('Tell me'),
        ]);
        expect(within(steps).getAllByTestId('cowork-task-step-word').at(-1)).toHaveTextContent('Sends to you');
        expect(within(steps).getAllByTestId('cowork-task-step')[0].querySelector('svg')).toHaveAttribute('viewBox', '0 0 48 48');
        await user.click(within(steps).getByRole('button', { name: 'Details' }));
        expect(within(steps).getByText('Keep this week')).toBeVisible();
        expect(within(steps).getAllByTestId('cowork-task-step')).toHaveLength(3);
        expect(within(steps).getByRole('button', { name: 'Test, sends nothing' })).toBeEnabled();
        expect(within(steps).getByRole('button', { name: 'Compare with last month' })).toBeEnabled();
    });

    it('shows the running test step on the Steps tab and follows it to completion', async () => {
        let done = false;
        const testProgress = () => ({ tryId: 'try-1', done, steps: [
            { id: 'read', title: 'Read the mail', status: 'success' },
            { id: 'trim', title: 'Keep this week', status: done ? 'success' : 'running' },
            { id: 'tell', title: 'Tell me', status: done ? 'success' : 'pending' },
        ] });
        const { user } = await openAdvancedTask({ testProgress }, { kind: 'task', id: 'w1', focus: 'steps' });
        const panel = within(await screen.findByRole('tabpanel', { name: 'Steps' }));
        await user.click(await panel.findByRole('button', { name: 'Test, sends nothing' }));
        expect(await panel.findByText('I’m testing step 2 of 3: Keep this week')).toBeVisible();
        await user.click(panel.getByText('Details', { selector: 'summary' }));
        expect(panel.getByText('Keep this week').closest('li')).toHaveAttribute('aria-current', 'step');
        expect(panel.getByText('Tell me').closest('li')).toHaveTextContent('Waiting');
        done = true;
        await waitFor(() => expect(panel.getByTestId('cowork-task-tested')).toHaveTextContent('Tested just now'), { timeout: 4000 });
    });

    it('groups mail reads around a mapped script and keeps the write visible as its own stage', async () => {
        const plan = structuredClone(PLAN_WAITING);
        const view = plan.draft.view;
        const read = view.steps.find(step => step.id === 'read')!;
        view.steps.push(
            { ...read, id: 'search', title: 'Search messages' },
            { ...read, id: 'save', title: 'Save the digest', effect: 'writes' },
        );
        Object.assign(view.steps.find(step => step.id === 'trim')!, {
            type: 'code', title: 'Select messages', inputNames: ['messages'], description: 'Filter by date.',
        });
        view.runOrder = ['read', 'trim', 'search', 'sum', 'save', 'tell'];
        const { user } = await openAdvancedTask({ plan }, { kind: 'task', id: 'w1', focus: 'steps' });
        const panel = within(await screen.findByRole('tabpanel', { name: 'Steps' }));
        await panel.findByText('Read from Outlook');
        expect(panel.getAllByTestId('cowork-task-step')).toHaveLength(4);
        expect(panel.getByText('Save the digest')).toBeVisible();
        expect(panel.queryByText('Select messages')).toBeNull();
        await user.click(panel.getByRole('button', { name: 'Details' }));
        expect(panel.getByText('Filter by date.')).toBeVisible();
        expect(panel.getByText('Inputs: messages')).toBeVisible();
        expect(panel.getByText('Search messages')).toBeVisible();
    });

    it('shows the Fireflies logo and keeps the action icon for an app without a registered icon', async () => {
        const { user } = await openAdvancedTask({ plan: NO_PLAN, runs: [{ ...RUN, activity: { tools: [
            { name: 'fireflies_list_transcripts', label: 'List meetings', app: 'fireflies', effect: 'reads', ok: 1 },
            { name: 'internal_reader', label: 'Read archives', app: 'archive-connector', effect: 'reads', ok: 1 },
        ] } }] });
        const steps = within(await selectTab(user, 'Steps'));
        await steps.findByText('List meetings');
        const [fireflies, archive, ai] = steps.getAllByTestId('cowork-task-step');
        expect(fireflies).toHaveTextContent('Reads · Fireflies');
        expect(fireflies.querySelector('svg')).toHaveAttribute('viewBox', '22 20 24 24');
        expect(archive).toHaveTextContent('Reads · Archive connector');
        expect(archive.querySelector('svg')).toHaveClass('lucide-file-search');
        expect(ai).toHaveTextContent('AI');
    });

    it('offers the approval while its steps wait and explains why they cannot run yet', async () => {
        await openAdvancedTask({ plan: PLAN_WAITING, needs: [NEEDS_APPROVAL] });
        await screen.findByTestId('cowork-task-would-receive');
        const run = screen.getByRole('button', { name: 'Run now' });
        expect(run).toBeDisabled();
        expect(run).toHaveAttribute('title', 'It cannot run yet: its steps wait for your approval.');
    });

    it.each([['with Bee', openTask], ['advanced', openAdvancedTask]] as const)('%s: runs at once, from any tab, what only tells its owner; a double click runs it once, and Bee says so', async (_mode, openIn) => {
        const { user, all } = await openIn({});
        const run = await screen.findByRole('button', { name: 'Run now' });
        await waitFor(() => expect(run).toBeEnabled());
        await selectTab(user, 'Runs');
        await user.dblClick(run);
        await waitFor(() => expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(1));
        expect(all('POST', '/api/cowork/w1/stop')).toHaveLength(0);
        expect((await screen.findAllByText('It is running. The result appears here when it is done.'))[0]).toBeVisible();
    });

    it.each([['with Bee', openTask], ['advanced', openAdvancedTask]] as const)('%s: asks first to run what sends to somebody else', async (_mode, openIn) => {
        const { user, all } = await openIn({ plan: PLAN_TO_OTHERS });
        const run = await screen.findByRole('button', { name: 'Run now' });
        await waitFor(() => expect(run).toBeEnabled());
        await user.click(run);
        const group = await screen.findByRole('group', { name: 'Run now' });
        expect(group).toHaveTextContent('Run “Weekly digest” once now using its current settings?');
        expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(0);
        await user.click(within(group).getByRole('button', { name: 'Run now' }));
        await waitFor(() => expect(all('POST', '/api/cowork/w1/run-now')).toHaveLength(1));
    });

    it('the first approval is decided on what the test produced: Approve sends the fingerprint of the steps on screen, and no second card asks the same', async () => {
        const { user, sent } = await openAdvancedTask({ plan: PLAN_WAITING, needs: [NEEDS_APPROVAL] });
        const block = await screen.findByTestId('cowork-task-would-receive');
        // The button says what approving sets going: this task runs every Monday at nine.
        const approve = await within(block).findByRole('button', { name: 'Approve and run every Monday 09:00' });
        expect(screen.queryByTestId('cowork-need-card')).toBeNull();
        expect(screen.getByRole('tabpanel', { name: 'Overview' })).toContainElement(block);
        await user.click(approve);
        await waitFor(() => expect(sent('POST', '/api/cowork/w1/plan/approve')?.body).toEqual({ fingerprint: PLAN_WAITING.draft.fingerprint }));
    });

    it('shows what the test produced before the first approval, and "Change something" opens What', async () => {
        const { user } = await openAdvancedTask({ plan: PLAN_WAITING, needs: [NEEDS_APPROVAL] });
        const block = await screen.findByTestId('cowork-task-would-receive');
        expect(within(block).getByRole('heading', { name: 'This is what you would have received' })).toBeInTheDocument();
        expect(block).toHaveTextContent('It would have gone to you. Nothing was sent.');
        expect(within(block).getByTestId('cowork-task-would-receive-text')).toHaveTextContent('Three invoices are overdue. Two meetings moved.');
        expect(screen.queryByLabelText('What should be done?')).toBeNull();
        // Approve, change and test again stand side by side: nothing to unfold first.
        expect(within(block).getByRole('button', { name: 'Test, sends nothing' })).toBeVisible();
        await user.click(within(block).getByRole('button', { name: 'Change something' }));
        expect(screen.getByRole('tab', { name: 'Settings', selected: true })).toHaveFocus();
        expect(screen.getByLabelText('What should be done?')).toHaveValue('Sum up the week.');
    });

    it('says beside the steps that wait for a yes what Bee said about them when it made them', async () => {
        await openAdvancedTask({ plan: { ...PLAN_WAITING, job: MADE }, needs: [NEEDS_APPROVAL] });
        await screen.findByTestId('cowork-task-would-receive');
        expect(await screen.findByTestId('cowork-planner-words')).toHaveTextContent(`What Bee said about these steps: ${MADE.summary}`);
    });

    it('does not say what Bee said of a making from older instructions', async () => {
        await openAdvancedTask({ plan: { ...PLAN_WAITING, job: { ...MADE, stale: true } }, needs: [NEEDS_APPROVAL] });
        await screen.findByTestId('cowork-task-would-receive');
        expect(screen.queryByTestId('cowork-planner-words')).toBeNull();
    });

    it('does not show a test result once the steps are approved', async () => {
        await openAdvancedTask();
        await screen.findByTestId('cowork-task-steps');
        expect(screen.queryByTestId('cowork-task-would-receive')).toBeNull();
    });

    it('Undo of a fix Cowork made by itself approves the version before it again', async () => {
        const { user, sent } = await openAdvancedTask({ proposals: [AUTO_FIX] });
        const note = await screen.findByTestId('cowork-task-autofix');
        expect(note).toHaveTextContent('Fixed by itself on');
        expect(note).toHaveTextContent("'Read the mail' was reading the wrong field");
        await user.click(within(note).getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(sent('POST', '/api/cowork/w1/plan/restore')?.body).toEqual({ version: 1 }));
    });

    it('moves keyboard focus to the schedule editor opened from the menu', async () => {
        const { user } = await openAdvancedTask();
        await user.click(await screen.findByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Change when it runs' }));
        const when = await screen.findByTestId('cowork-task-setting-when');
        await waitFor(() => expect(within(when).getByRole('button', { expanded: true, name: /^When/ })).toHaveFocus());
    });

    it('Share in the header opens the Share row under People', async () => {
        const { user } = await openAdvancedTask({ colleagues: [{ id: 'u2', name: 'Bo Jansen' }] });
        await selectTab(user, 'Settings');
        const people = await screen.findByTestId('cowork-task-people');
        const shareRow = () => within(within(people).getByTestId('cowork-task-row-share')).getAllByRole('button')[0];
        expect(shareRow()).toHaveAttribute('aria-expanded', 'false');
        expect(shareRow()).toHaveTextContent('Not shared');
        await selectTab(user, 'Overview');
        await user.click(screen.getByRole('button', { name: 'More actions' }));
        await user.click(screen.getByRole('menuitem', { name: 'Share' }));
        expect(screen.getByRole('tab', { name: 'Settings', selected: true })).toBeVisible();
        expect(shareRow()).toHaveAttribute('aria-expanded', 'true');
        await waitFor(() => expect(shareRow()).toHaveFocus());
        // Nobody is chosen for them: one click must not share it with the first of the alphabet.
        expect(await within(people).findByLabelText('Colleague')).toHaveValue('');
        expect(within(people).getAllByRole('button', { name: 'Share' }).at(-1)).toBeDisabled();
    });

    it('gives the task away only after the in-page confirmation that says it leaves the list, then closes the page', async () => {
        const { user, sent, close } = await openAdvancedTask({ colleagues: [{ id: 'u2', name: 'Bo Jansen' }] });
        await selectTab(user, 'Settings');
        const people = await screen.findByTestId('cowork-task-people');
        await user.click(within(people).getByRole('button', { name: 'Give this assignment away' }));
        expect(await within(people).findByRole('button', { name: 'Give it away…' })).toBeDisabled();
        await user.selectOptions(within(people).getByLabelText('New owner'), 'u2');
        await user.click(within(people).getByRole('button', { name: 'Give it away…' }));
        expect(within(people).getByTestId('cowork-task-give-confirm')).toHaveTextContent("Give 'Weekly digest' to Bo Jansen? Bo Jansen gets a paused copy and approves its steps first. The assignment leaves your list, with its runs.");
        expect(sent('POST', '/api/cowork/w1/hand-over')).toBeUndefined();
        await user.click(within(people).getByRole('button', { name: 'Give it away' }));
        await waitFor(() => expect(close).toHaveBeenCalled());
        expect(sent('POST', '/api/cowork/w1/hand-over')?.body).toEqual({ toUserId: 'u2' });
    });

    it('Restore brings an earlier approved version of the steps back through the plan restore route; the current one has no Restore', async () => {
        const audit = [
            { action: 'cowork.plan_approved', at: '2026-11-23T09:00:00.000Z', byYou: true, changed: ['fingerprint', 'version'], values: { version: 2 } },
            { action: 'cowork.plan_approved', at: '2026-11-20T09:00:00.000Z', byYou: true, changed: ['fingerprint', 'version'], values: { version: 1 } },
            { action: 'cowork.updated', at: '2026-11-19T09:00:00.000Z', byYou: true, changed: ['title'], values: {} },
        ];
        const { user, sent } = await openAdvancedTask({ audit });
        await selectTab(user, 'Runs');
        const history = await screen.findByTestId('cowork-task-history');
        await user.click(within(history).getByRole('button', { name: /^Changes/ }));
        const changes = await within(history).findAllByTestId('cowork-task-change');
        expect(changes).toHaveLength(3);
        expect(changes[0]).toHaveTextContent('The steps as they are now');
        expect(within(changes[0]).queryByRole('button')).toBeNull();
        expect(within(changes[2]).queryByRole('button')).toBeNull();
        await user.click(within(changes[1]).getByRole('button', { name: 'Restore these steps' }));
        await waitFor(() => expect(sent('POST', '/api/cowork/w1/plan/restore')?.body).toEqual({ version: 1 }));
        expect(await within(history).findByTestId('cowork-task-restored')).toHaveTextContent('Restored.');
    });

    it('says a failed run in plain words, and shows its raw error only under "Technical details"', async () => {
        const raw = 'did not resolve to a parseable date';
        const { user } = await openAdvancedTask({ item: { id: 'w1', title: 'Weekly digest', prompt: 'Sum up the week.', isActive: true, lastStatus: 'error', runCount: 2 }, runs: [FAILED_RUN, RUN] });
        const history = await screen.findByTestId('cowork-task-history');
        await waitFor(() => expect(within(history).getAllByTestId('cowork-task-run')).toHaveLength(2));
        expect(screen.getByTestId('cowork-task-result-text')).toHaveTextContent('It stopped before it was done.');
        await selectTab(user, 'Runs');
        expect(within(history).getAllByTestId('cowork-task-run-line')[0]).toHaveTextContent('It stopped before it was done.');
        expect(document.body).not.toHaveTextContent(raw);
        await user.click(within(within(history).getAllByTestId('cowork-task-run')[0]).getByRole('button'));
        expect(within(history).getByTestId('cowork-task-run-detail')).toHaveTextContent('This run stopped before it was done.');
        expect(document.body).not.toHaveTextContent(raw);
        await user.click(within(history).getAllByRole('button', { name: 'Technical details' })[0]);
        expect(within(history).getByTestId('cowork-task-technical')).toHaveTextContent(raw);
    });

    it('prefers the plain sentence the server gives for a run', async () => {
        const plain = "The step 'A week ago' could not work out its date.";
        await openAdvancedTask({ runs: [{ ...FAILED_RUN, plain }] });
        const history = await screen.findByTestId('cowork-task-history');
        expect(await within(history).findByTestId('cowork-task-run-line')).toHaveTextContent(plain);
    });

    it('has no receipt on the result card: the check of its runs is under Runs', async () => {
        const { user } = await openAdvancedTask();
        const result = await screen.findByTestId('cowork-task-result');
        await waitFor(() => expect(result).toHaveTextContent('3 invoices are overdue.'));
        expect(result).not.toHaveTextContent('Receipt');
        const history = await selectTab(user, 'Runs');
        expect(within(history).getByRole('button', { name: /^Run history check/ })).toBeInTheDocument();
    });

    it('deletes only after the in-page confirm, then closes the page', async () => {
        const { user, sent, close } = await openAdvancedTask();
        await selectTab(user, 'Runs');
        const ask = async () => {
            await user.click(screen.getByRole('button', { name: 'More actions' }));
            await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
        };
        await ask();
        expect(screen.getByTestId('cowork-task-delete-confirm')).toHaveTextContent("Delete 'Weekly digest'?");
        expect(sent('DELETE', '/api/cowork/w1')).toBeUndefined();
        await user.click(screen.getByRole('button', { name: 'Keep it' }));
        expect(screen.queryByTestId('cowork-task-delete-confirm')).toBeNull();
        await ask();
        await user.dblClick(screen.getByRole('button', { name: 'Delete assignment' }));
        await waitFor(() => expect(close).toHaveBeenCalled());
        expect(sent('DELETE', '/api/cowork/w1')).toBeTruthy();
    });

    it('has no Edit screen and no More drawer', async () => {
        const { user } = await openAdvancedTask();
        await selectTab(user, 'Settings');
        for (const name of ['Edit', 'More']) expect(screen.queryByRole('button', { name })).toBeNull();
    });

    it('shows someone else\'s task read only: who shared it, its result, its runs, and no actions', async () => {
        const { calls, user } = openTask({
            item: null,
            shared: { role: 'viewer', item: { id: 'w1', title: 'Stock check', prompt: 'Check the stock.', repeatInterval: 'daily', nextRunAt: null, lastStatus: 'success', isActive: true, triggerKind: 'schedule' }, runs: [{ id: 'r9', status: 'success', startedAt: '2026-11-23T08:00:00.000Z', result: 'All in stock.', durationMs: 900 }] },
        });
        const shared = await screen.findByTestId('cowork-task-shared');
        expect(await within(shared).findByTestId('cowork-task-shared-by')).toHaveTextContent('You can see it. Only Sam Peters can change it.');
        expect(within(shared).getByTestId('cowork-task-when')).toHaveTextContent('as Sam Peters set it up');
        const bee = within(shared).getByRole('textbox', { name: 'Ask Bee…' });
        await user.type(bee, 'Toon de eerdere uitvoeringen{Enter}');
        expect(within(shared).getByTestId('cowork-task-runs')).toHaveTextContent('All in stock.');
        await user.type(bee, 'Verwijder deze taak{Enter}');
        expect(within(shared).getByText('Only the owner can change this shared assignment.')).toBeVisible();
        await user.type(bee, 'Toon het resultaat{Enter}');
        expect(within(shared).getByTestId('cowork-task-result-text')).toHaveTextContent('All in stock.');
        // The page of every item: where it is and who shared it in the header, its parts as tabs.
        expect(screen.getByRole('heading', { level: 1, name: 'Stock check' })).toBeVisible();
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Shared by Sam Peters');
        expect(within(screen.getByTestId('page-header')).getByRole('button', { name: 'Cowork' })).toBeVisible();
        expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Result', 'Earlier runs']);
        expect(within(await selectTab(user, 'Earlier runs')).getByTestId('cowork-task-run-line')).toHaveTextContent('All in stock.');
        for (const name of ['Run now', 'Pause', 'Share', 'More actions', 'Advanced', 'Back to overview']) expect(screen.queryByRole('button', { name })).toBeNull();
        expect(calls.some((c) => c.method !== 'GET')).toBe(false);
    });
});
