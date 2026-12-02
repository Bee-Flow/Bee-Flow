import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import MailboxFields from './MailboxFields';
import { mailboxProviderFields } from './connectorModel';
import type { Connector } from './connectorModel';
import type { MailAccounts } from './mailboxFileImport';


/**
 * `sharedMode` and `integrationId` follow from the provider and the server refuses a
 * model where they disagree. A connector that started as Gmail and is switched to
 * Outlook therefore has to carry Outlook's derived values in the same edit, or the
 * save fails with "sharedMode is derived from the provider" and the old Gmail model
 * keeps running (which then asks the viewer to connect Gmail for an Outlook mailbox).
 */
describe('mailboxProviderFields', () => {
    it('derives the integration and the shared-mailbox mode from the provider', () => {
        expect(mailboxProviderFields('outlook')).toEqual({ integrationId: 'outlook', sharedMode: 'delegated_mailbox' });
        expect(mailboxProviderFields('gmail')).toEqual({ integrationId: 'gmail', sharedMode: 'delivered_alias' });
        expect(mailboxProviderFields(undefined)).toEqual({ integrationId: undefined, sharedMode: undefined });
    });
});

/** A person who uses both a Google and a Microsoft account. */
const BOTH: MailAccounts = { known: true, inUse: ['gmail', 'outlook'], offered: ['gmail', 'outlook'] };

describe('MailboxFields provider switch', () => {
    const gmail: Connector = {
        id: 'conn_1', kind: 'mailbox', name: 'Sales', provider: 'gmail', mode: 'shared', address: 'info@example.test',
        integrationId: 'gmail', sharedMode: 'delivered_alias',
    } as Connector;

    it('rewrites the derived fields together with the provider', async () => {
        const user = userEvent.setup();
        const patch = vi.fn();
        render(<MailboxFields connector={gmail} setOpt={vi.fn()} patch={patch} appId="app1" mailAccounts={BOTH} />);
        await user.selectOptions(screen.getByLabelText('Mail provider'), 'outlook');
        expect(patch).toHaveBeenCalledWith({ provider: 'outlook', integrationId: 'outlook', sharedMode: 'delegated_mailbox' });
    });

    it('drops the derived fields when no provider is chosen', async () => {
        const user = userEvent.setup();
        const patch = vi.fn();
        render(<MailboxFields connector={gmail} setOpt={vi.fn()} patch={patch} appId="app1" />);
        await user.selectOptions(screen.getByLabelText('Mail provider'), '');
        expect(patch).toHaveBeenCalledWith({ provider: undefined, integrationId: undefined, sharedMode: undefined });
    });
});

/**
 * A person is never shown a mail account they do not have: the provider choice lists the
 * one they signed in with, and before one is chosen the sentence names no provider.
 */
describe('MailboxFields names only the person\'s own account', () => {
    const blank = { id: 'conn_2', kind: 'mailbox', name: 'Orders' } as Connector;

    it('lists only Outlook for a Microsoft sign-in, and says "the account" until one is chosen', () => {
        render(<MailboxFields connector={blank} setOpt={vi.fn()} patch={vi.fn()} appId="app1" mailAccounts={{ known: true, inUse: ['outlook'], offered: ['gmail', 'outlook'] }} />);
        const options = [...screen.getByLabelText('Mail provider').querySelectorAll('option')].map((o) => o.textContent);
        expect(options).toEqual(['Choose…', 'Outlook']);
        expect(screen.getByText(/Uses the account you signed in to Bee Flow with/)).toBeTruthy();
        expect(screen.queryByText(/Google/)).toBeNull();
    });

    it('lists nothing to choose before the accounts are known', () => {
        render(<MailboxFields connector={blank} setOpt={vi.fn()} patch={vi.fn()} appId="app1" />);
        const options = [...screen.getByLabelText('Mail provider').querySelectorAll('option')].map((o) => o.textContent);
        expect(options).toEqual(['Choose…']);
    });
});
