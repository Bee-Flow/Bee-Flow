import { render, screen, within, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, afterEach } from 'vitest';
import CoworkOptionsBar from './CoworkOptionsBar';
import MailTriggerPanel from './MailTriggerPanel';
import { defaultMailTrigger, describeMailTrigger, normaliseMailTrigger, isMailTriggerReady } from './mailTrigger';
import { withQueryClient } from '@/test/queryWrapper';
import { stub } from '@/test/mocks';
import type { ComponentProps } from 'react';

const AGENTS = [{ id: 'a1', name: 'Mail helper' }];
const t = (_k: string, fb: string, vars?: Record<string, string>) => (vars ? fb.replace(/\{(\w+)\}/g, (_m, k) => vars[k]) : fb);

/** Answer every request with the connected mail apps (`null`: the read fails). */
function stubMailProviders(providers: string[] | null) {
    vi.stubGlobal('fetch', vi.fn(async () => (providers
        ? new Response(JSON.stringify({ providers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response(JSON.stringify({ error: 'nope' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))));
}

function setup(over = {}) {
    const props = {
        when: { presetId: 'now', date: '', time: '' },
        onWhenChange: vi.fn(),
        repeatInterval: '',
        onRepeatChange: vi.fn(),
        agentId: '',
        onAgentChange: vi.fn(),
        agents: AGENTS,
        isMobile: false,
        mailTrigger: null,
        onMailTriggerChange: vi.fn(),
        ...over,
    };
    stubMailProviders(['gmail']);
    render(withQueryClient(<CoworkOptionsBar {...stub<ComponentProps<typeof CoworkOptionsBar>>(props)} />));
    return props;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('CoworkOptionsBar: when a new email arrives', () => {
    it('offers the option only when an agent is selected', async () => {
        const user = userEvent.setup();
        setup({ agentId: '' });
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        expect(screen.queryByText('When a new email arrives…')).toBeNull();
        cleanup();

        setup({ agentId: 'a1' });
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        expect(await screen.findByText('When a new email arrives…')).toBeVisible();
    });

    it('starts a gmail trigger when the option is picked', async () => {
        const user = userEvent.setup();
        const props = setup({ agentId: 'a1' });
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        await user.click(await screen.findByText('When a new email arrives…'));
        expect(props.onMailTriggerChange).toHaveBeenCalledWith({ provider: 'gmail', event: 'mail.new', filter: {} });
    });

    it('never preselects one of two mailboxes in chat', async () => {
        const user = userEvent.setup();
        const props = setup({ agentId: 'a1' });
        stubMailProviders(['gmail', 'msgraph']);
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        const outlook = await screen.findByRole('option', { name: /On new email · Outlook/ });
        expect(screen.getByRole('option', { name: /On new email · Gmail/ })).toHaveAttribute('aria-selected', 'false');
        expect(outlook).toHaveAttribute('aria-selected', 'false');
        expect(props.onMailTriggerChange).not.toHaveBeenCalled();
        await user.click(outlook);
        expect(props.onMailTriggerChange).toHaveBeenCalledExactlyOnceWith(defaultMailTrigger('msgraph'));
    });

    it('keeps the existing schedule when no mailbox is confirmed', async () => {
        const user = userEvent.setup();
        const props = setup({ agentId: 'a1', repeatInterval: 'weekly' });
        stubMailProviders([]);
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        expect(await screen.findByTestId('mail-trigger-none')).toBeVisible();
        expect(screen.getByRole('option', { name: 'Every week' })).toHaveAttribute('aria-selected', 'true');
        expect(props.onMailTriggerChange).not.toHaveBeenCalled();
    });

    it('starts an Outlook trigger when only Outlook is connected', async () => {
        const user = userEvent.setup();
        const props = setup({ agentId: 'a1' });
        stubMailProviders(['msgraph']);
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        await waitFor(() => expect(fetch).toHaveBeenCalled());
        await waitFor(async () => {
            await user.click(screen.getByText('When a new email arrives…'));
            expect(props.onMailTriggerChange).toHaveBeenLastCalledWith({ provider: 'msgraph', event: 'mail.new', filter: {} });
        });
    });

    it('names only the mail app this person connected in the option hint', async () => {
        const user = userEvent.setup();
        setup({ agentId: 'a1' });
        stubMailProviders(['msgraph']);
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        await waitFor(() => expect(screen.getByText('Outlook, handled by the agent')).toBeTruthy());
        expect(screen.queryByText(/Gmail/)).toBeNull();
    });

    it('drops the trigger again when a clock option is picked', async () => {
        const user = userEvent.setup();
        const props = setup({ agentId: 'a1', mailTrigger: defaultMailTrigger('gmail') });
        await user.click(screen.getByTestId('cowork-repeat-chip'));
        await user.click(screen.getByText('Every week'));
        expect(props.onMailTriggerChange).toHaveBeenCalledWith(null);
        expect(props.onRepeatChange).toHaveBeenCalledWith('weekly');
    });

    it('hides the When chip and names the trigger on the chip while one is set', () => {
        setup({ agentId: 'a1', mailTrigger: defaultMailTrigger('gmail') });
        expect(screen.queryByTestId('cowork-when-chip')).toBeNull();
        expect(screen.getByTestId('cowork-repeat-chip').textContent).toContain('On new email · Gmail');
    });
});

describe('MailTriggerPanel', () => {
    it('edits the filter and shows only connected providers', async () => {
        stubMailProviders(['gmail']);
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(withQueryClient(<MailTriggerPanel value={defaultMailTrigger('gmail')} onChange={onChange} />));
        const panel = await screen.findByTestId('mail-trigger-panel');
        await user.type(within(panel).getByLabelText('From contains (optional)'), 'x');
        expect(onChange).toHaveBeenLastCalledWith({ provider: 'gmail', event: 'mail.new', filter: { from: 'x' } });
        expect(within(panel).queryByRole('radiogroup')).toBeNull();
    });

    it('says so when no mail app is connected', async () => {
        stubMailProviders([]);
        render(withQueryClient(<MailTriggerPanel value={defaultMailTrigger('gmail')} onChange={vi.fn()} />));
        await waitFor(() => expect(screen.getByTestId('mail-trigger-none')).toBeTruthy());
        // Nothing is connected, so there is no app to name: a person in a one-suite organisation reads no other suite.
        expect(screen.getByTestId('mail-trigger-none').textContent).not.toMatch(/Gmail|Outlook/);
    });

    it('waits for the owner to move a Gmail trigger to Outlook, without offering unavailable fields', async () => {
        stubMailProviders(['msgraph']);
        const user = userEvent.setup();
        const onChange = vi.fn();
        render(withQueryClient(<MailTriggerPanel value={defaultMailTrigger('gmail')} onChange={onChange} />));
        expect(screen.getByTestId('mail-trigger-loading')).toBeTruthy();
        const source = await screen.findByLabelText('Mailbox');
        expect(source).toHaveValue('');
        expect(onChange).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Gmail label id (optional)')).toBeNull();
        await user.selectOptions(source, 'msgraph');
        expect(onChange).toHaveBeenCalledExactlyOnceWith(defaultMailTrigger('msgraph'));
    });

    it('has no Gmail label field for an Outlook trigger', async () => {
        stubMailProviders(['msgraph']);
        render(withQueryClient(<MailTriggerPanel value={defaultMailTrigger('msgraph')} onChange={vi.fn()} />));
        const panel = await screen.findByTestId('mail-trigger-panel');
        expect(within(panel).getByLabelText('From contains (optional)')).toBeTruthy();
        expect(within(panel).queryByLabelText('Gmail label id (optional)')).toBeNull();
    });

    it('offers a retry instead of suggesting unverified apps when the connections cannot be read', async () => {
        stubMailProviders(null);
        const onChange = vi.fn();
        render(withQueryClient(<MailTriggerPanel value={defaultMailTrigger('gmail')} onChange={onChange} />));
        const retry = await screen.findByRole('button', { name: 'Try again' });
        expect(screen.queryByLabelText('Mailbox')).toBeNull();
        expect(screen.queryByTestId('mail-trigger-panel')).toBeNull();
        stubMailProviders(['gmail']);
        await userEvent.setup().click(retry);
        expect(await screen.findByLabelText('Mailbox')).toHaveValue('gmail');
        expect(onChange).not.toHaveBeenCalled();
    });
});

describe('mailTrigger helpers', () => {
    it('drops empty and foreign filter keys', () => {
        expect(normaliseMailTrigger({ provider: 'gmail', event: 'mail.new', filter: { from: ' a ', subjectContains: '', mailbox: 'x@y.nl', labelIds: ['INBOX'] } }))
            .toEqual({ provider: 'gmail', event: 'mail.new', filter: { from: 'a', labelIds: ['INBOX'] } });
        expect(normaliseMailTrigger({ provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'me', labelIds: ['INBOX'] } }).filter).toEqual({});
    });

    it('needs a real address for a shared Outlook mailbox', () => {
        expect(isMailTriggerReady({ provider: 'msgraph', event: 'mail.new', filter: { mailbox: '' } })).toBe(false);
        expect(isMailTriggerReady({ provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'team@' } })).toBe(false);
        expect(isMailTriggerReady({ provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'team@example.com' } })).toBe(true);
        expect(isMailTriggerReady(null)).toBe(false);
    });

    it('describes the trigger', () => {
        expect(describeMailTrigger({ provider: 'msgraph', event: 'mail.new', filter: { mailbox: 'team@example.com' } }, t as never)).toBe('On new email · Outlook · team@example.com');
    });
});
