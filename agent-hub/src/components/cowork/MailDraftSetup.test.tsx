import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { renderWithClient } from '@/test/render';
import MailDraftSetup from './MailDraftSetup';

afterEach(() => { vi.unstubAllGlobals(); });

function openLabel({ draftGranted = true, sharedDraftGranted = true, agentId = 'draft', mailbox, failOnce = false, from }: {
    draftGranted?: boolean; sharedDraftGranted?: boolean; agentId?: string; mailbox?: string; failOnce?: boolean; from?: string;
} = {}) {
    const agents = ['read', 'draft', 'send_reply'].map(mailAccess => ({
        id: mailAccess, name: mailAccess, config: { tools: { outlook: { mailAccess } } },
    }));
    const calls = stubRecordingFetch(({ url, method }) => {
        const path = new URL(url, 'http://x').pathname;
        if (path === '/agents/all') return jsonResponse(agents);
        if (path === '/api/cowork/mail-providers') return jsonResponse({ providers: ['msgraph', 'gmail'] });
        if (path === '/api/integrations/microsoft/status') {
            if (failOnce) { failOnce = false; return jsonResponse({}, 503); }
            return jsonResponse({ connected: true, draftGranted, sharedDraftGranted, sharedMailboxGranted: true });
        }
        if (path === '/api/cowork/policy/mine') return jsonResponse({ ceiling: 'on_its_own', readOnly: false, unattendedApps: null });
        if (path.endsWith('/agents/tool-catalog')) return jsonResponse({ apps: [{ id: 'outlook', available: true }] });
        if (path === '/api/cowork' && method === 'POST') return jsonResponse({ id: 'saved' });
        return jsonResponse({});
    });
    const initial = {
        title: 'Billing', agentId, instructions: 'Draft a reply in the conversation.',
        trigger: { provider: 'msgraph' as const, event: 'mail.new' as const, filter: { mailbox, from, category: 'Bee' } },
    };
    const onCreated = vi.fn();
    renderWithClient(<MailDraftSetup initial={initial} items={[]} onCreated={onCreated} onCancel={vi.fn()} />);
    return {
        user: userEvent.setup(), onCreated,
        start: screen.getByRole('button', { name: 'Start preparing drafts' }),
        writes: () => calls.filter(c => c.method === 'POST'),
    };
}

describe('Outlook drafts per label', () => {
    it('keeps the form editable and makes no assignment until the agent can save drafts', async () => {
        const { user, start, writes, onCreated } = openLabel({ agentId: 'read' });
        await screen.findByRole('radio', { name: 'My mailbox' });
        await screen.findByText(/This agent may not save drafts/);
        await user.click(start);
        expect(writes()).toHaveLength(0);
        await user.selectOptions(screen.getByRole('combobox', { name: 'Agent of this label' }), 'draft');
        await waitFor(() => expect(start).toBeEnabled());
        await user.click(start);
        await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'saved' }));
        expect(writes().map(c => c.body)).toEqual([expect.objectContaining({ title: 'Billing', agentId: 'draft' })]);
    });

    it('blocks the save when Microsoft explicitly refused draft access to the chosen mailbox', async () => {
        const { user, start, writes } = openLabel({ draftGranted: false });
        await screen.findByRole('radio', { name: 'My mailbox' });
        await screen.findByText(/connection cannot write/);
        await user.click(start);
        expect(writes()).toHaveLength(0);
    });

    it('checks shared draft access separately from the personal mailbox', async () => {
        const { user, start, writes } = openLabel({ mailbox: 'billing@example.com', sharedDraftGranted: false });
        await screen.findByRole('radio', { name: 'Shared mailbox' });
        await screen.findByRole('option', { name: 'draft' });
        await user.click(start);
        expect(writes()).toHaveLength(0);
        await user.click(screen.getByRole('radio', { name: 'My mailbox' }));
        await waitFor(() => expect(start).toBeEnabled());
    });

    it('can save a shared draft without personal write access and keeps the selected mailbox', async () => {
        const mailbox = 'billing@example.com';
        const { user, start, writes, onCreated } = openLabel({ mailbox, draftGranted: false });
        await waitFor(() => expect(start).toBeEnabled());
        expect(screen.queryByRole('option', { name: 'Gmail' })).toBeNull();
        expect(screen.queryByTestId('mail-draft-no-grant')).toBeNull();
        await user.click(start);
        await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
        expect(writes()[0].body).toMatchObject({ trigger: { provider: 'msgraph', filter: { mailbox, category: 'Bee' } } });
    });

    it('keeps review in human hands when a copied agent can send automatically', async () => {
        const { user, start, writes } = openLabel({ agentId: 'send_reply' });
        expect(await screen.findByText(/can send replies automatically/)).toBeVisible();
        await user.click(start);
        expect(writes()).toHaveLength(0);
    });

    it('never submits a stale agent id when the copied agent is no longer available', async () => {
        const { user, start, writes } = openLabel({ agentId: 'removed' });
        await screen.findByRole('option', { name: 'draft' });
        expect(screen.getByRole('combobox', { name: 'Agent of this label' })).toHaveValue('');
        await user.click(start);
        expect(writes()).toHaveLength(0);
    });

    it('can retry a failed Microsoft check without starting work or losing the label', async () => {
        const { user, start, writes } = openLabel({ failOnce: true });
        const retry = await screen.findByRole('button', { name: 'Try again' });
        expect(start).toBeDisabled();
        await user.click(retry);
        await waitFor(() => expect(start).toBeEnabled());
        expect(screen.getByRole('textbox', { name: 'Label' })).toHaveValue('Billing');
        expect(writes()).toHaveLength(0);
    });

    it('shows copied filters and keeps the editor open while the owner replaces the last filter', async () => {
        const { user, start, writes } = openLabel({ from: 'old@example.com' });
        const sender = await screen.findByRole('textbox', { name: 'From contains (optional)' });
        expect(sender).toHaveValue('old@example.com');
        await user.clear(sender);
        expect(sender).toBeVisible();
        await user.type(screen.getByRole('textbox', { name: 'Subject contains (optional)' }), 'Invoice');
        await user.click(screen.getByText('Filter by sender or subject'));
        expect(sender).not.toBeVisible();
        await user.click(start);
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(writes()[0].body).toMatchObject({ trigger: { filter: { subjectContains: 'Invoice' } } });
        expect(writes()[0].body).not.toHaveProperty('trigger.filter.from');
    });
});
