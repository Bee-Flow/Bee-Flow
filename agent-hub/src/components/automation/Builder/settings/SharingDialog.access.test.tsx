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
        const revision = 'c'.repeat(64);
        const calls = stubRecordingFetch(({ method, url }) => {
            if (method === 'POST') return jsonResponse({ automation: { userId: 'p13', myRole: 'edit' }, warnings: [] });
            if (url.includes('/preflight?')) return jsonResponse({ revision, reports: [{ live: true, callerConnections: false, checks: [
                { kind: 'http', step: 'send', status: 'previous_owner' },
            ] }] });
            return jsonResponse(current);
        });
        render(withQueryClient(<SharingDialog open automationId="a2" title="Weekly update" isMine onClose={vi.fn()} onTransferred={onTransferred} />));
        await user.click(await screen.findByRole('button', { name: 'Make someone else the owner' }));
        const confirm = screen.getByRole('button', { name: 'Make owner' });
        expect(confirm).toBeDisabled();
        await user.selectOptions(screen.getByRole('combobox', { name: 'New owner' }), 'p13');
        expect(await screen.findByText(/Still uses the current owner/)).toBeVisible();
        const url = new URL(calls.find(c => c.url.includes('/preflight?'))!.url, 'https://example.test');
        expect(Object.fromEntries(url.searchParams)).toEqual({ automationId: 'a2', userId: 'p13', expectedSharesRevision: current.sharesRevision });
        expect(confirm).toBeDisabled();
        await user.click(screen.getByRole('checkbox', { name: /runs may fail/ }));
        expect(confirm).toBeEnabled();
        await user.click(confirm);
        await waitFor(() => expect(onTransferred).toHaveBeenCalledOnce());
        expect(calls.find(c => c.method === 'POST')?.body).toEqual({ userId: 'p13', expectedSharesRevision: current.sharesRevision, expectedRevision: revision });
        expect(screen.queryByRole('combobox', { name: 'Add a person or group' })).not.toBeInTheDocument();
        expect(screen.queryByText('(you)')).not.toBeInTheDocument();
    });

    it('never applies another person’s confirmation after a failed or incomplete preflight', async () => {
        const user = userEvent.setup();
        const grant = { principalType: 'user', principalId: 'third', name: 'Taylor', role: 'edit' };
        const calls = stubRecordingFetch(({ url }) => {
            if (!url.includes('/preflight?')) return jsonResponse({ ...current, shares: [...grants, grant] });
            const reports = [{ live: false, callerConnections: true, checks: [{ kind: 'action', step: 'mail', status: 'missing' }] }];
            return jsonResponse({ revision: 'd'.repeat(64), reports: url.includes('userId=third') ? [] : reports });
        });
        render(withQueryClient(<SharingDialog open automationId="a3" title="Update" isMine onClose={vi.fn()} />));
        await user.click(await screen.findByRole('button', { name: 'Make someone else the owner' }));
        const select = screen.getByRole('combobox', { name: 'New owner' });
        const submit = screen.getByRole('button', { name: 'Make owner' });
        await user.selectOptions(select, 'p13');
        await user.click(await screen.findByRole('checkbox', { name: /runs may fail/ }));
        expect(submit).toBeEnabled();
        await user.selectOptions(select, 'third');
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not verify access');
        expect(submit).toBeDisabled();
        await user.selectOptions(select, 'p13');
        expect(await screen.findByRole('checkbox', { name: /runs may fail/ })).not.toBeChecked();
        expect(submit).toBeDisabled();
        expect(calls.some(c => c.method === 'POST')).toBe(false);
    });

    it('refreshes the grants when the recipient lost access before a preflight', async () => {
        const user = userEvent.setup();
        let changed = false;
        const calls = stubRecordingFetch(({ url }) => {
            if (url.includes('/preflight?')) {
                changed = true;
                return jsonResponse({ code: 'shares_changed' }, 409);
            }
            return jsonResponse(changed ? { ...current, shares: [], sharesRevision: 'e'.repeat(64) } : current);
        });
        render(withQueryClient(<SharingDialog open automationId="a4" title="Update" isMine onClose={vi.fn()} />));
        await user.click(await screen.findByRole('button', { name: 'Make someone else the owner' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'New owner' }), 'p13');
        expect(await screen.findByText(/Give someone "Can edit" first/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Make owner' })).not.toBeInTheDocument();
        expect(calls.filter(c => c.url.endsWith('/shares'))).toHaveLength(2);
    });
});
