// "Test it" on a mailbox connector: the newest mail as the rows it would become, and a failure as
// one plain sentence with the provider's code tucked under "Technical details". The network is
// the seam (a recording fetch), no module is mocked.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import MailboxTestPanel from './MailboxTestPanel';
import type { Connector } from './connectorModel';
import { looksRaw, mailboxFailureText } from './mailboxErrors';

const connector = { id: 'conn_1', kind: 'mailbox', provider: 'outlook', mode: 'shared', address: 'team@acme.nl', folder: 'Beeflow' } as Connector;
const plainT = (_k: string, english?: unknown, params?: Record<string, unknown>) => String(english).replace(/\{(\w+)\}/g, (_m, k: string) => String(params?.[k] ?? ''));

afterEach(() => { vi.unstubAllGlobals(); });

describe('MailboxTestPanel', () => {
    it('shows the newest messages with their attached files', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({
            ok: true, mailbox: 'team@acme.nl', messages: [
                { subject: 'Orders week 12', fromName: 'Ann', fromEmail: 'ann@acme.nl', receivedAt: '2026-12-01T09:00:00Z', hasAttachments: true, attachments: [{ name: 'orders.xlsx', type: 'xlsx', importable: true }] },
                { subject: '', fromEmail: 'bob@acme.nl', receivedAt: null, hasAttachments: false, attachments: [] },
            ],
        }));
        render(<MailboxTestPanel connector={connector} appId="app1" problem={null} saved />);
        await userEvent.click(screen.getByRole('button', { name: 'Test it' }));
        expect(await screen.findByText('It works. The newest 2 messages, as the rows they would become:')).toBeTruthy();
        expect(screen.getByText('Orders week 12')).toBeTruthy();
        expect(screen.getByText('orders.xlsx')).toBeTruthy();
        expect(screen.getByText('xlsx')).toBeTruthy();
        expect(screen.getByText('(no subject)')).toBeTruthy();
        expect(calls[0].url).toContain('/api/studio-apps/app1/data/connectors/conn_1/mail-sample');
    });

    it('says plainly that a folder does not exist, lists the ones that do, and keeps the code apart', async () => {
        stubRecordingFetch(() => jsonResponse({
            error: 'There is no folder called "Beeflow" in this mailbox.', code: 'folder_not_found', folder: 'Beeflow', folders: ['Inbox', 'Archive'], providerCode: 'ErrorInvalidIdMalformed',
        }, 404));
        render(<MailboxTestPanel connector={connector} appId="app1" problem={null} saved />);
        await userEvent.click(screen.getByRole('button', { name: 'Test it' }));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('There is no folder called “Beeflow” in this mailbox. Folders there: Inbox, Archive.');
        expect(alert.textContent).not.toContain('{');
        await userEvent.click(screen.getByText('Technical details'));
        expect(screen.getByText('ErrorInvalidIdMalformed')).toBeTruthy();
    });

    it('never shows a provider\'s raw answer, even when the server sends one without a code', async () => {
        stubRecordingFetch(() => jsonResponse({ error: 'Graph API 400: {"error":{"code":"ErrorInvalidIdMalformed","message":"Id is malformed."}}' }, 502));
        render(<MailboxTestPanel connector={connector} appId="app1" problem={null} saved />);
        await userEvent.click(screen.getByRole('button', { name: 'Test it' }));
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).not.toContain('Graph API');
        expect(alert.textContent).toContain('It did not work (502).');
    });

    it('saves the draft first when it has changes, then tests', async () => {
        stubRecordingFetch(() => jsonResponse({ ok: true, messages: [] }));
        const onSave = vi.fn(async () => true);
        render(<MailboxTestPanel connector={connector} appId="app1" problem={null} saved={false} onSave={onSave} />);
        await userEvent.click(screen.getByRole('button', { name: 'Save & test it' }));
        expect(onSave).toHaveBeenCalledOnce();
        expect(await screen.findByText(/there is no mail in this folder/)).toBeTruthy();
    });
});

describe('mailboxErrors', () => {
    it('words every mailbox code, and the folder one with its list', () => {
        for (const code of ['mailbox_not_found', 'shared_mailbox_denied', 'mailbox_permission_missing', 'mailbox_throttled', 'mailbox_query_invalid', 'connector_failed']) {
            expect(mailboxFailureText({ code }, plainT), code).toBeTruthy();
        }
        expect(mailboxFailureText({ code: 'mailbox_permission_missing' }, plainT)).toContain('Settings → Connections');
        expect(mailboxFailureText({ reason: 'folder_not_found', folder: 'X' }, plainT)).toBe('There is no folder called “X” in this mailbox.');
        expect(mailboxFailureText({ code: 'something_else' }, plainT)).toBeNull();
    });

    it('recognises a provider\'s raw answer', () => {
        expect(looksRaw('Graph API 400: {"error":{"code":"x"}}')).toBe(true);
        expect(looksRaw('There is no folder called "X".')).toBe(false);
    });
});
