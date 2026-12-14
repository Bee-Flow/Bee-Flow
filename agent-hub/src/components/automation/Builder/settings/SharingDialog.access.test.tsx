import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import SharingDialog from './SharingDialog';

const grants = Array.from({ length: 15 }, (_, i) => ({
    principalType: 'user', principalId: `p${i}`, name: `Person ${i}`, role: i === 13 ? 'edit' : 'run',
}));
const current = { owner: { userId: 'owner', name: 'Ola' }, sharesRevision: 'a'.repeat(64), shares: grants, canManage: true };

afterEach(() => vi.unstubAllGlobals());

describe('Managing access from a long list', () => {
    it('keeps hidden grants and refreshes before another edit when a colleague saves first', async () => {
        const user = userEvent.setup();
        const changed = {
            ...current, sharesRevision: 'b'.repeat(64),
            shares: grants.map(s => s.principalId === 'p3' ? { ...s, role: 'view' } : s),
        };
        let conflict = false;
        const calls = stubRecordingFetch(({ method }) => {
            if (method === 'GET') return jsonResponse(conflict ? changed : current);
            if (conflict) return jsonResponse(changed);
            conflict = true;
            return jsonResponse({ code: 'shares_changed', error: 'Stale list' }, 409);
        });
        render(withQueryClient(<SharingDialog open automationId="a1" title="Weekly update" isMine onClose={vi.fn()} />));
        const input = await screen.findByRole('searchbox');
        await user.type(input, 'Person 13');
        const editor = screen.getByRole('combobox', { name: 'Role of Person 13' });
        expect(screen.queryByText('Person 3')).not.toBeInTheDocument();
        await user.selectOptions(editor, 'view');
        expect(await screen.findByRole('alert')).toHaveTextContent('Another change was saved first');
        await waitFor(() => expect(editor).toBeEnabled());
        expect(editor).toHaveValue('edit');
        expect(calls.find(c => c.method === 'PUT')?.body).toEqual({
            expectedSharesRevision: current.sharesRevision,
            shares: grants.map(({ principalType, principalId, role }) => ({
                principalType, principalId, role: principalId === 'p13' ? 'view' : role,
            })),
        });
        await user.clear(input);
        await user.type(input, 'Can view');
        const viewer = screen.getByRole('combobox', { name: 'Role of Person 3' });
        expect(viewer).toHaveValue('view');
        await user.selectOptions(viewer, 'run');
        expect(calls.filter(c => c.method === 'PUT').at(-1)?.body).toMatchObject({
            expectedSharesRevision: changed.sharesRevision,
        });
    });

    it('hands over only an existing editor against the access list displayed at confirmation', async () => {
        const user = userEvent.setup();
        const onTransferred = vi.fn();
        const calls = stubRecordingFetch(({ method }) => method === 'POST'
            ? jsonResponse({ automation: { userId: 'p13', myRole: 'edit' }, warnings: [] })
            : jsonResponse(current));
        render(withQueryClient(<SharingDialog open automationId="a2" title="Weekly update" isMine onClose={vi.fn()} onTransferred={onTransferred} />));
        await user.click(await screen.findByRole('button', { name: 'Make someone else the owner' }));
        const confirm = screen.getByRole('button', { name: 'Make owner' });
        expect(confirm).toBeDisabled();
        await user.selectOptions(screen.getByRole('combobox', { name: 'New owner' }), 'p13');
        await user.click(confirm);
        await waitFor(() => expect(onTransferred).toHaveBeenCalledOnce());
        expect(calls.find(c => c.method === 'POST')?.body).toEqual({ userId: 'p13', expectedSharesRevision: current.sharesRevision });
        expect(screen.queryByRole('combobox', { name: 'Add a person or group' })).not.toBeInTheDocument();
        expect(screen.queryByText('(you)')).not.toBeInTheDocument();
    });
});
