import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { renderWithClient } from '@/test/render';
import MailTriggerModal from './MailTriggerModal';

afterEach(() => vi.unstubAllGlobals());

function open(providers: string[]) {
    const calls = stubRecordingFetch(({ url, method }) => {
        if (url.endsWith('/cowork/mail-providers')) return jsonResponse({ providers });
        if (method === 'POST' && url.endsWith('/cowork')) return jsonResponse({ id: 'm1' });
        return jsonResponse({});
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    renderWithClient(<MailTriggerModal agent={{ id: 'a1' }} onSaved={onSaved} onClose={onClose}
        t={(key, fallback) => typeof fallback === 'string' ? fallback : key || ''} />);
    return { user: userEvent.setup(), onSaved, onClose, writes: () => calls.filter(c => c.method === 'POST') };
}

it('waits for the selected mailbox and a complete shared address before enabling an agent', async () => {
    const { user, writes, onSaved, onClose } = open(['gmail', 'msgraph']);
    const provider = await screen.findByLabelText('Mailbox');
    const save = screen.getByRole('button', { name: 'Start watching' });
    await user.type(screen.getByLabelText('What should the agent do with each email?'), 'Draft replies');
    expect(provider).toHaveValue('');
    expect(save).toBeDisabled();
    await user.selectOptions(provider, 'msgraph');
    await user.click(screen.getByRole('radio', { name: 'Shared mailbox' }));
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('Shared mailbox address'), 'orders@example.com');
    expect(writes()).toHaveLength(0);
    await user.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(onClose).toHaveBeenCalledOnce();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]?.body).toMatchObject({ agentId: 'a1', trigger: { provider: 'msgraph', filter: { mailbox: 'orders@example.com' } } });
});

it('preserves the prompt but does not create an agent task without a usable connection', async () => {
    const { user, writes } = open([]);
    await screen.findByTestId('mail-trigger-none');
    const prompt = screen.getByLabelText('What should the agent do with each email?');
    await user.type(prompt, 'Draft replies');
    expect(prompt).toHaveValue('Draft replies');
    expect(screen.getByRole('button', { name: 'Start watching' })).toBeDisabled();
    expect(writes()).toHaveLength(0);
});
