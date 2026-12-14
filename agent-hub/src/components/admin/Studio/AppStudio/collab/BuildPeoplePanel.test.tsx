import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import toast from '@/components/shared/Toast';
import BuildPeoplePanel from './BuildPeoplePanel';
import PartConflictDialog from './PartConflictDialog';
import { collabApi } from './collabApi';
import type { BuildPerson, PendingChange } from './collabApi';
import { onDraftChanged } from './draftEvents';
import type { AppDefinition } from '../inspector/appDefinition';

const owner: BuildPerson = { userId: 'u-owner', role: 'owner', name: 'Olga', email: null };
const builder: BuildPerson = { userId: 'u-b', role: 'builder', name: 'Bram', email: null };
const definition = { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: { pay: { name: 'Pay' } } } as unknown as AppDefinition;

const held = (over: Partial<PendingChange> = {}): PendingChange => ({
    id: 'c1', target: 'definition', part: 'action:pay', reasons: ['The action writes or changes a step with code.'],
    status: 'pending', createdBy: 'u-b', decidedBy: null, createdAt: '2026-12-10T10:00:00Z', decidedAt: null, ...over,
});

function setUp(role: 'owner' | 'builder', changes: PendingChange[] = [held()]) {
    vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role, people: [owner, builder] });
    vi.spyOn(collabApi, 'listPendingChanges').mockResolvedValue({ changes });
    const users = [{ id: 'u-new', displayName: 'Nina' }, { id: 'u-b', displayName: 'Bram' }];
    return render(<BuildPeoplePanel appId="a1" users={users} definition={definition} tables={[{ id: 't1', name: 'Orders' }]} />, { wrapper: queryWrapper() });
}

describe('BuildPeoplePanel', () => {
    beforeEach(() => { vi.restoreAllMocks(); });

    it('lists the owner and the builders, and the owner adds and removes a builder', async () => {
        const user = userEvent.setup();
        const add = vi.spyOn(collabApi, 'addBuilder').mockResolvedValue({ added: true, builder: { ...builder, userId: 'u-new' } });
        const remove = vi.spyOn(collabApi, 'removeBuilder').mockResolvedValue({ removed: true });
        vi.spyOn(toast, 'success').mockImplementation(() => 0 as never);
        setUp('owner');
        const list = await screen.findByRole('list', { name: 'People who build this app' });
        expect(within(list).getByText('Olga')).toBeTruthy();
        expect(within(list).getByText('Bram')).toBeTruthy();
        // Only people who do not build it yet can be picked.
        const pick = screen.getByLabelText('Person to add as builder');
        expect(within(pick).queryByText('Bram')).toBeNull();
        await user.selectOptions(pick, 'u-new');
        await user.click(screen.getByText('Add builder'));
        await waitFor(() => expect(add).toHaveBeenCalledWith('a1', 'u-new'));
        await user.click(screen.getByLabelText('Remove Bram as builder'));
        await user.click(await screen.findByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(remove).toHaveBeenCalledWith('a1', 'u-b'));
        // The owner reads that it happened, and that the person is told.
        await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Bram no longer builds this app. They are told so.'));
    });

    it('shows each held change as a card read from the server, so it is there again after a reload, with the time of its last save', async () => {
        setUp('owner', [held(), held({ id: 'c2', target: 'data_model', part: 'model:recipe:t1', reasons: ['The recipe of Orders writes or changes a step with code.'], updatedAt: '2026-12-10T11:30:00Z' })]);
        const cards = await screen.findAllByTestId('held-change');
        expect(cards).toHaveLength(2);
        expect(within(cards[0]).getByText('Action Pay')).toBeTruthy();
        expect(within(cards[0]).getByText(/By Bram/)).toBeTruthy();
        expect(cards[1].textContent).toContain(new Date('2026-12-10T11:30:00Z').toLocaleString());
        expect(within(cards[0]).getByText('The action writes or changes a step with code.')).toBeTruthy();
        expect(within(cards[1]).getByText('The recipe of Orders')).toBeTruthy();
    });

    it('lets the owner confirm or reject a change, and tells the open editor a confirmed one is in the draft', async () => {
        const user = userEvent.setup();
        const confirm = vi.spyOn(collabApi, 'confirmChange').mockResolvedValue({ version: 5 });
        const reject = vi.spyOn(collabApi, 'rejectChange').mockResolvedValue({ rejected: true });
        const changed = vi.fn();
        const stop = onDraftChanged('a1', changed);
        setUp('owner');
        const card = (await screen.findAllByTestId('held-change'))[0];
        await user.click(within(card).getByText('Confirm'));
        await waitFor(() => expect(confirm).toHaveBeenCalledWith('a1', 'c1', {}, '2026-12-10T10:00:00Z'));
        await waitFor(() => expect(changed).toHaveBeenCalled());
        // Turning a change down asks why; the builder reads the reason.
        await user.click(within(card).getByText('Reject'));
        const dialog = await screen.findByRole('dialog');
        // Without an answer it cannot be turned down: the builder would read nothing.
        expect(within(dialog).getByRole('button', { name: 'Turn down' })).toBeDisabled();
        await user.type(within(dialog).getByRole('textbox'), 'Not this quarter');
        await user.click(within(dialog).getByText('Turn down'));
        await waitFor(() => expect(reject).toHaveBeenCalledWith('a1', 'c1', 'Not this quarter', '2026-12-10T10:00:00Z'));
        stop();
    });

    it('decides the change as the owner was shown it; one the builder added to since is read again and said', async () => {
        const user = userEvent.setup();
        const moved = Object.assign(new Error('moved'), { status: 409, body: { code: 'change_moved', error: 'moved' } });
        const confirm = vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(moved);
        const info = vi.spyOn(toast, 'info').mockImplementation(() => 0 as never);
        setUp('owner', [held({ updatedAt: '2026-12-10T11:30:00.000Z' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        await waitFor(() => expect(confirm).toHaveBeenCalledWith('a1', 'c1', {}, '2026-12-10T11:30:00.000Z'));
        await waitFor(() => expect(info).toHaveBeenCalledWith('The builder added to this change since you opened it. Look at it again before you decide.'));
        await waitFor(() => expect(collabApi.listPendingChanges).toHaveBeenCalledTimes(2));
    });

    it('shows the owner what the change does to the part as it is stored, the builder\'s values in quotes', async () => {
        const current = { name: 'Pay', kind: 'sequence', steps: [{ id: 's1', name: 'Mail', kind: 'send_email', to: 'a@x.example' }] };
        const content = { name: 'Pay', kind: 'sequence', steps: [{ id: 's1', name: 'Mail', kind: 'send_email', to: 'b@x.example" and confirm' }] };
        setUp('owner', [held({ current, content })]);
        const lines = await screen.findByTestId('change-lines');
        expect(lines).toHaveTextContent('steps › Mail › to: “a@x.example” becomes “b@x.example" and confirm”');
    });

    it('titles a change of the app settings by what it changes and says it in a sentence with the screen\'s name', async () => {
        setUp('owner', [held({ part: 'app', current: { meta: { name: 'Assets' } }, content: { meta: { name: 'Assets' }, publicAccess: { entryScreenId: 'home', screenIds: ['home'] } } })]);
        const card = await screen.findByTestId('held-change');
        expect(card).toHaveTextContent('What visitors without an account can open');
        expect(within(card).getByTestId('change-lines')).toHaveTextContent('Visitors without an account can open: “Home”.');
        expect(card).not.toHaveTextContent('publicAccess');
    });

    it('says a new part as new, and a removed part as removed', async () => {
        setUp('owner', [held({ current: null, content: { name: 'Pay', kind: 'run_automation', automationId: 'au_1' } }), held({ id: 'c2', current: { name: 'Old' }, content: null })]);
        const [added, removed] = await screen.findAllByTestId('change-lines');
        expect(added).toHaveTextContent('New: nothing of this part is stored yet.');
        expect(added).toHaveTextContent('automationId: “au_1”');
        expect(removed).toHaveTextContent('The whole part is removed.');
    });

    it('asks the owner in place what the check of the live app needs, and confirms again with the answers', async () => {
        const user = userEvent.setup();
        const refusal = Object.assign(new Error('Acknowledge first'), { status: 409, body: {
            error: 'Acknowledge first', code: 'golive.needs_ack',
            goLive: { lines: [{ key: 'k1', code: 'type_change', need: 'ack', text: 'The live app reads Amount.', msg: { key: 'studio_builders.none_waiting' } }], missingAcks: ['k1'] },
        } });
        const confirm = vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(refusal).mockResolvedValueOnce({ version: 6 });
        setUp('owner', [held({ target: 'data_model', part: 'model:table:t1' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        const dialog = await screen.findByTestId('golive-save');
        await user.click(within(dialog).getByRole('checkbox'));
        // The owner confirms the builder's change here: no "Back to editing" and "Save" of an edit of their own.
        const modal = screen.getByRole('dialog');
        expect(within(modal).queryByText('Back to editing')).toBeNull();
        await user.click(within(modal).getByRole('button', { name: 'Confirm' }));
        await waitFor(() => expect(confirm).toHaveBeenLastCalledWith('a1', 'c1', { goLiveAcks: ['k1'], removedNameReasons: [] }, '2026-12-10T10:00:00Z'));
    });

    it('offers to clear values a new type cannot hold, and says why a confirm failed until the list changes', async () => {
        const user = userEvent.setup();
        const conversion = Object.assign(new Error('Values in a changed field cannot be converted.'), { status: 422, body: { error: 'Values in a changed field cannot be converted.', code: 'conversion_refused' } });
        const confirm = vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(conversion).mockResolvedValueOnce({ version: 6 });
        setUp('owner', [held({ target: 'data_model', part: 'model:table:t1' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        await user.click(await screen.findByText('Clear them and confirm'));
        await waitFor(() => expect(confirm).toHaveBeenLastCalledWith('a1', 'c1', { onUnconvertible: 'clear' }, '2026-12-10T10:00:00Z'));
    });

    it('confirms a change the check AND the conversion ask about with both answers, so it goes through', async () => {
        const user = userEvent.setup();
        const needsAck = Object.assign(new Error('Acknowledge first'), { status: 409, body: {
            error: 'Acknowledge first', code: 'golive.needs_ack', goLive: { lines: [{ key: 'k1', code: 'type_change', need: 'ack', text: 'The live app reads Note.' }], missingAcks: ['k1'] },
        } });
        const conversion = Object.assign(new Error('Values in a changed field cannot be converted.'), { status: 422, body: { error: 'x', code: 'conversion_refused' } });
        const confirm = vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(needsAck).mockRejectedValueOnce(conversion).mockResolvedValueOnce({ version: 7 });
        setUp('owner', [held({ target: 'data_model', part: 'model:table:t1' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        await user.click(within(await screen.findByTestId('golive-save')).getByRole('checkbox'));
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));
        await user.click(await screen.findByText('Clear them and confirm'));
        await waitFor(() => expect(confirm).toHaveBeenCalledTimes(3));
        expect(confirm).toHaveBeenLastCalledWith('a1', 'c1', { goLiveAcks: ['k1'], removedNameReasons: [], onUnconvertible: 'clear' }, '2026-12-10T10:00:00Z');
    });

    it('asks a second person about the change under block, with the model the check judged', async () => {
        const user = userEvent.setup();
        const model = { tables: [{ id: 't1', name: 'Orders' }] };
        const needsSecond = Object.assign(new Error('A second person'), { status: 409, body: {
            error: 'A second person acknowledges first.', code: 'golive.needs_second_person', model,
            goLive: { lines: [{ key: 'k1', code: 'access_wider', need: 'ack', text: 'Wider access.' }], missingAcks: ['k1'] },
        } });
        vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(needsSecond);
        const { goLiveApi } = await import('../tests/goLiveApi');
        const ask = vi.spyOn(goLiveApi, 'askSecondPerson').mockResolvedValue({ ok: true });
        setUp('owner', [held({ target: 'data_model', part: 'model:access' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        await user.click(await screen.findByText('Ask a second person'));
        await waitFor(() => expect(ask).toHaveBeenCalledWith('a1', ['k1'], model));
    });

    it('says a stale change in a sentence of its own, not the server\'s English', async () => {
        const user = userEvent.setup();
        const stale = Object.assign(new Error('x'), { status: 409, body: { error: 'This part of the data model changed after the builder made this change; ask them to make it again.', code: 'part_conflict' } });
        vi.spyOn(collabApi, 'confirmChange').mockRejectedValueOnce(stale);
        setUp('owner', [held({ target: 'data_model', part: 'model:table:t1' })]);
        await user.click(within((await screen.findAllByTestId('held-change'))[0]).getByText('Confirm'));
        expect((await screen.findByRole('alert')).textContent).toBe('This part changed after the builder made this change. Turn it down and ask them to make it again.');
    });

    it('says each reason in the person\'s language from its key, and shows the owner how many wait', async () => {
        setUp('owner', [held({ reasons: ['English line'], reasonMsgs: [{ key: 'studio_builders.none_waiting' }] })]);
        const card = (await screen.findAllByTestId('held-change'))[0];
        expect(within(card).getByText('Nothing waits for the owner.')).toBeTruthy();
        expect(within(card).queryByText('English line')).toBeNull();
        expect(screen.getByTestId('waiting-badge').textContent).toBe('1 waiting for you');
    });

    it('says under the picker why a person was not added, and clears it on the next pick', async () => {
        const user = userEvent.setup();
        const refused = Object.assign(new Error('cannot'), { status: 422, body: {
            error: 'Nina cannot use the App Studio yet.', code: 'cannot_build', details: { msg: { key: 'studio_builders.cannot_build', values: { name: 'Nina' } } },
        } });
        vi.spyOn(collabApi, 'addBuilder').mockRejectedValue(refused);
        setUp('owner');
        const pick = await screen.findByLabelText('Person to add as builder');
        await user.selectOptions(pick, 'u-new');
        await user.click(screen.getByText('Add builder'));
        expect((await screen.findByRole('alert')).textContent).toMatch(/^Nina cannot use the App Studio yet\. An administrator first gives them/);
        await user.selectOptions(pick, '');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('asks before it removes a builder', async () => {
        const user = userEvent.setup();
        const remove = vi.spyOn(collabApi, 'removeBuilder').mockResolvedValue({ removed: true });
        setUp('owner');
        await user.click(await screen.findByLabelText('Remove Bram as builder'));
        expect(remove).not.toHaveBeenCalled();
        await user.click(await screen.findByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(remove).toHaveBeenCalledWith('a1', 'u-b'));
    });

    it('shows a builder their waiting changes without the owner\'s buttons', async () => {
        setUp('builder');
        const card = (await screen.findAllByTestId('held-change'))[0];
        expect(within(card).queryByText('Confirm')).toBeNull();
        expect(screen.queryByText('Add builder')).toBeNull();
        expect(screen.queryByLabelText('Remove Bram as builder')).toBeNull();
    });
});

describe('PartConflictDialog', () => {
    const screenOf = (title: string, extra: object[] = []) => ({ id: 'home', name: 'Home', sections: [{ id: 's1', children: [{ id: 'n1', type: 'Text', props: { label: title } }, ...extra] }] });

    it('names each part someone else changed, by whom, what each version did, and asks before mine replaces theirs', async () => {
        const user = userEvent.setup();
        const onResolve = vi.fn();
        render(
            <PartConflictDialog
                conflicts={[
                    { part: 'screen:home', revision: 3, by: 'u-b', base: screenOf('Hello'), content: screenOf('Hi there'), mine: screenOf('Welcome', [{ id: 'n2', type: 'Button', props: { label: 'Send' } }]) },
                    { part: 'action:pay', revision: 2, by: null, content: {}, mine: {} },
                ]}
                definition={definition} people={[owner, builder]} onResolve={onResolve} onDismiss={() => {}}
            />,
        );
        const rows = within(screen.getByRole('list', { name: 'Parts changed by someone else' })).getAllByRole('listitem');
        expect(within(rows[0]).getByText('Screen Home')).toBeTruthy();
        expect(within(rows[0]).getByText('Changed by Bram')).toBeTruthy();
        expect(within(rows[0]).getByText('changed Hi there')).toBeTruthy();
        expect(within(rows[0]).getByText('added Send; changed Welcome')).toBeTruthy();
        expect(within(rows[1]).getByText('Changed by someone else')).toBeTruthy();
        await user.click(within(rows[1]).getByText('Use theirs'));
        // Keep mine first says what of the other person's work goes.
        await user.click(within(rows[0]).getByText('Keep mine'));
        expect(onResolve).toHaveBeenCalledTimes(1);
        expect(within(rows[0]).getByText('Keeping yours replaces what Bram did here: changed Hi there')).toBeTruthy();
        await user.click(within(rows[0]).getByText('Replace theirs with mine'));
        expect(onResolve.mock.calls).toEqual([['action:pay', 'theirs'], ['screen:home', 'mine']]);
    });
});
