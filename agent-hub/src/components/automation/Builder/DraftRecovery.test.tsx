import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuilderConfirmProvider } from './BuilderConfirmContext';
import DraftQueue from './draftQueue';
import DraftRecovery from './DraftRecovery';

function display({ changed = true, discard = true, dirty = true } = {}) {
    const queue = new DraftQueue();
    const local = {
        trigger: { id: 'm', kind: 'manual', appRef: { appId: 'original' } },
        steps: [{ id: 'draft', type: 'set' }],
    };
    if (dirty) queue.stage({ title: 'Local', definition: local });
    const create = vi.fn(async (_body: unknown) => ({ automation: { id: 'separate' } }));
    const reload = vi.fn(async () => ({ automation: { id: 'a', title: 'Remote', definition: { steps: [] } } }));
    const onReplace = vi.fn();
    const retry = vi.fn();
    const onOpenCopy = vi.fn();
    const confirm = vi.fn(async () => discard);
    render(<BuilderConfirmProvider value={confirm}>
        <DraftRecovery row={{ id: 'a', title: 'Original' }} failure={{ code: changed ? 'automation_changed' : 'offline' }}
            {...{ queue, retry, create, reload, onOpenCopy, onReplace }} />
    </BuilderConfirmProvider>);
    return { user: userEvent.setup(), queue, local, create, reload, retry, onReplace, onOpenCopy };
}

afterEach(cleanup);

describe('leaving the editor after a failed save', () => {
    const reject = async () => { throw new Error('conflict'); };

    it('does not silently lose a draft or export a stale version', async () => {
        const queue = new DraftQueue();
        queue.stage({ title: 'work' });
        expect(await queue.canLeave(reject)).toBe(false);
        expect(await queue.canLeave(reject, async () => false)).toBe(false);
        expect(queue.pending?.title).toBe('work');
        expect(await queue.canLeave(reject, async () => true)).toBe(true);
        expect(queue.dirty).toBe(false);
    });

    it('keeps new work done while leaving', async () => {
        const queue = new DraftQueue();
        queue.stage({ title: 'A' });
        expect(await queue.canLeave(reject, async () => {
            queue.stage({ title: 'B' });
            return true;
        })).toBe(false);
        expect(queue.pending?.title).toBe('B');
    });
});

describe('the draft recovery bar', () => {
    it('refreshes a clean but stale editor without prompting to throw away non-existent edits', async () => {
        const { user, queue, onReplace } = display({ dirty: false, discard: false });
        expect(screen.getByText(/No action was started/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Save as a separate draft' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Load saved version' }));
        expect(onReplace).toHaveBeenCalledOnce();
        expect(queue.dirty).toBe(false);
    });

    it('includes the uncommitted field from the drawer even after a conflict', async () => {
        const { user, queue, create, local, onOpenCopy } = display();
        const edit = { label: 'Last name I typed' };
        const discard = vi.fn();
        queue.attach({
            pending: () => edit, discard,
            flush: async () => {
                queue.stage({ definition: { ...local, steps: [{ ...local.steps[0], ...edit }] } });
                throw Object.assign(new Error('Conflict'), { code: 'automation_changed' });
            },
        });
        await user.click(screen.getByRole('button', { name: 'Save as a separate draft' }));
        expect(create.mock.calls[0][0]).toMatchObject({ definition: { steps: [edit] } });
        expect(onOpenCopy).toHaveBeenCalledWith('separate');
        expect(discard).toHaveBeenCalledOnce();
    });

    it('keeps the current editor open if another field changes during reload', async () => {
        const { user, queue, reload, onReplace } = display();
        let edit = { label: 'Pending' };
        queue.attach({ pending: () => edit, flush: vi.fn(), discard: vi.fn() });
        reload.mockImplementationOnce(async () => {
            edit = { label: 'Newer edit' };
            return { automation: { id: 'a', title: 'Remote', definition: { steps: [] } } };
        });
        await user.click(screen.getByRole('button', { name: 'Load saved version' }));
        expect(reload).toHaveBeenCalledOnce();
        expect(onReplace).not.toHaveBeenCalled();
        expect(queue.hasChanges).toBe(true);
    });

    it('saves the local edits to a separate draft, leaving the app button on the original', async () => {
        const { user, queue, create, local, onOpenCopy, onReplace } = display();
        await user.click(screen.getByRole('button', { name: 'Save as a separate draft' }));
        expect(create).toHaveBeenCalledExactlyOnceWith({
            title: 'Local (my edits)', description: '',
            definition: { trigger: { id: 'm', kind: 'manual' }, steps: local.steps },
        });
        expect(local.trigger.appRef).toBeDefined();
        expect(onOpenCopy).toHaveBeenCalledExactlyOnceWith('separate');
        expect(onReplace).not.toHaveBeenCalled();
        expect(queue.dirty).toBe(false);
    });

    it('asks before discarding and keeps the edits if the user declines', async () => {
        const { user, queue, reload, onReplace } = display({ discard: false });
        await user.click(screen.getByRole('button', { name: 'Load saved version' }));
        expect(reload).not.toHaveBeenCalled();
        expect(onReplace).not.toHaveBeenCalled();
        expect(queue.dirty).toBe(true);
    });

    it('does not drop an edit made while the replacement was being read', async () => {
        const { user, queue, reload, onReplace } = display();
        reload.mockImplementationOnce(async () => {
            queue.stage({ title: 'Changed again' });
            return { automation: { id: 'a', title: 'Remote', definition: { steps: [] } } };
        });
        await user.click(screen.getByRole('button', { name: 'Load saved version' }));
        expect(await screen.findByText(/You made another change/)).toBeVisible();
        expect(onReplace).not.toHaveBeenCalled();
        expect(queue.pending?.title).toBe('Changed again');
    });

    it('keeps the editor open after a failed recovery request', async () => {
        const { user, queue, create, onOpenCopy } = display();
        create.mockRejectedValueOnce(new Error('Connection interrupted'));
        await user.click(screen.getByRole('button', { name: 'Save as a separate draft' }));
        expect(await screen.findByText('Connection interrupted')).toBeVisible();
        expect(onOpenCopy).not.toHaveBeenCalled();
        expect(queue.dirty).toBe(true);
    });

    it('offers retry on connection loss and reloads only when requested', async () => {
        const { user, retry, onReplace } = display({ changed: false });
        await user.click(screen.getByRole('button', { name: 'Save again' }));
        expect(retry).toHaveBeenCalledOnce();
        expect(screen.queryByRole('button', { name: 'Save as a separate draft' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Load saved version' }));
        await waitFor(() => expect(onReplace).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remote' })));
    });
});
