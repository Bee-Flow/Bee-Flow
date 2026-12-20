import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuilderConfirmProvider } from '../BuilderConfirmContext';
import TriggerWebhookPanel from './TriggerWebhookPanel';
import { WebhookActions } from './webhookContext';

const automation = (id = 'a') => ({ id, definition: { trigger: { id: 'one', kind: 'webhook' }, triggers: [{ id: 'two', kind: 'webhook' }] } });
const row = { id: 'address', triggerStepId: 'two', url: 'https://example.org/second' };
const sample = { canEdit: true, blocked: false, openRun: vi.fn(), test: vi.fn(), prepare: vi.fn() };

function deferredResponse() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
}

function panel(id = 'a', stepId = 'two', editable = true) {
    return <StrictMode>
        <BuilderConfirmProvider value={async () => true}>
            <WebhookActions.Provider value={{ ...sample, canEdit: editable }}>
                <TriggerWebhookPanel automation={automation(id)} stepId={stepId} />
            </WebhookActions.Provider>
        </BuilderConfirmProvider>
    </StrictMode>;
}

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('Webhook trigger settings', () => {
    it('never requests a list without edit access or a saved trigger', () => {
        const fetcher = vi.fn();
        vi.stubGlobal('fetch', fetcher);
        const view = render(panel('a', 'two', false));
        view.rerender(panel('a', 'missing'));
        expect(screen.getByRole('status').textContent).toMatch(/Save this trigger/);
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('can retry a load error without creating an address and shows only this trigger', async () => {
        const user = userEvent.setup();
        let failed = true;
        const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => failed
            ? Response.json({ error: 'Unavailable' }, { status: 503 })
            : Response.json({ webhooks: [row, { id: 'old', url: 'https://example.org/primary' }] }));
        vi.stubGlobal('fetch', fetcher);
        const view = render(panel());
        expect((await screen.findByRole('alert')).textContent).toContain('Could not refresh');
        expect(screen.queryByRole('button', { name: 'Create webhook' })).toBeNull();
        failed = false;
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(await screen.findByText(row.url)).toBeTruthy();
        expect(screen.queryByText('https://example.org/primary')).toBeNull();
        view.rerender(panel('a', 'one'));
        expect(await screen.findByText('https://example.org/primary')).toBeTruthy();
        expect(screen.queryByText(row.url)).toBeNull();
        expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
    });

    it('ignores a slow previous workflow even when its response arrives last', async () => {
        const first = deferredResponse();
        vi.stubGlobal('fetch', async (url: RequestInfo | URL) => {
            const old = String(url).includes('/a/webhooks');
            if (old) await first.promise;
            return Response.json({ webhooks: [{ ...row, url: old ? 'old.example' : 'current.example' }] });
        });
        const view = render(panel());
        view.rerender(panel('b'));
        expect(await screen.findByText('current.example')).toBeTruthy();
        await act(async () => { first.resolve(); });
        expect(screen.queryByText('old.example')).toBeNull();
        expect(screen.getByText('current.example')).toBeTruthy();
    });

    it('requires a choice and a click, sends one scoped create, and preserves the masked one-time key after a failed refresh', async () => {
        const user = userEvent.setup();
        const secret = 'sample-credential-for-the-test';
        const issue = deferredResponse();
        let changed = false;
        const writes: object[] = [];
        sample.prepare.mockResolvedValue({ draftRevision: 'saved' });
        vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
            if (init?.method === 'POST') {
                writes.push(JSON.parse(String(init.body)));
                await issue.promise;
                changed = true;
                return Response.json({ webhook: { ...row, secret, authMode: 'header_token' } });
            }
            return changed ? Response.json({}, { status: 503 }) : Response.json({ webhooks: [] });
        });
        render(panel());
        const button = await screen.findByRole('button', { name: 'Create webhook' });
        expect(writes).toEqual([]);
        await user.selectOptions(screen.getByRole('combobox'), 'header_token');
        await user.dblClick(button);
        await waitFor(() => expect(writes).toEqual([{ triggerStepId: 'two', authMode: 'header_token', expectedRevision: 'saved' }]));
        await act(async () => { issue.resolve(); });
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(screen.queryByText(secret)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show secret' }));
        expect(screen.getByText(secret)).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Hide secret' }));
        expect(screen.queryByText(secret)).toBeNull();
        expect(writes).toHaveLength(1);
    });

    it('creates one signed test against the saved draft and discards its credential after delivery', async () => {
        const user = userEvent.setup();
        const testAddress = { id: 'temporary', url: 'https://example.org/temporary', expiresAt: new Date(Date.now() + 600_000).toISOString() };
        const secret = 'sample-temporary-credential';
        const requests: string[] = [];
        let delivered = false;
        sample.prepare.mockResolvedValue({ draftRevision: 'reviewed' });
        vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
            if (init?.method === 'POST') {
                requests.push(String(url));
                expect(JSON.parse(String(init.body))).toEqual({ expectedRevision: 'reviewed' });
                return Response.json({ ...testAddress, secret, authMode: 'hmac' });
            }
            const received = { id: 'd', status: 'test_accepted', runId: 'test-run', bodyBytes: 2 };
            const details = delivered ? { deliveries: [received] } : requests.length ? { testAddress } : {};
            return Response.json({ webhooks: [{ ...row, ...details }] });
        });
        render(panel());
        await user.click(await screen.findByText('Test with a real request'));
        expect(requests).toEqual([]);
        await user.click(screen.getByRole('button', { name: 'Create test address' }));
        expect(await screen.findByText(testAddress.url)).toBeTruthy();
        expect(requests).toHaveLength(1);
        expect(requests[0]).toMatch(/\/a\/webhook\/address\/test-address$/);
        expect(screen.queryByText(secret)).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Copy test as cURL' }));
        const copied = await navigator.clipboard.readText();
        expect(copied).toContain(secret);
        expect(copied).toContain(testAddress.url);
        expect(copied).not.toContain(row.url);
        await user.click(screen.getByRole('button', { name: 'Show secret' }));
        expect(screen.getByText(secret)).toBeTruthy();
        delivered = true;
        await user.click(screen.getByRole('button', { name: 'Refresh' }));
        await user.click(await screen.findByText(/Recent deliveries/));
        expect(screen.getByText('Test accepted')).toBeTruthy();
        expect(screen.queryByText(secret)).toBeNull();
        expect(screen.queryByText(testAddress.url)).toBeNull();
        await user.click(screen.getByRole('button', { name: /View run/ }));
        expect(sample.openRun).toHaveBeenLastCalledWith('test-run');
    });

    it('can revoke a pending address after reopening without retrieving its temporary key', async () => {
        const user = userEvent.setup();
        const address = { id: 'pending', url: 'https://example.org/pending', expiresAt: new Date(Date.now() + 300_000).toISOString() };
        let revoked: string | null = null;
        vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
            if (init?.method === 'DELETE') {
                revoked = String(url);
                return Response.json({ ok: true });
            }
            return Response.json({ webhooks: [{ ...row, testAddress: revoked ? undefined : address }] });
        });
        render(panel());
        await user.click(await screen.findByText('Test with a real request'));
        expect(screen.getByText(address.url)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Show secret' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Revoke test address' }));
        expect(await screen.findByRole('button', { name: 'Create test address' })).toBeTruthy();
        expect(revoked).toMatch(/\/a\/webhook\/address\/test-address\/pending$/);
    });

    it('checks JSON and links both a dry example and a delivered request to the right run', async () => {
        const user = userEvent.setup();
        const delivery = { id: 'received', status: 'accepted', runId: 'live1', runStatus: 'success', bodyBytes: 2 };
        vi.stubGlobal('fetch', async () => Response.json({ webhooks: [{ ...row, deliveries: [delivery] }] }));
        sample.test.mockResolvedValue({ kind: 'started', runId: 'sample1' });
        render(panel());
        await user.click(await screen.findByText('Test with sample data'));
        const body = screen.getByLabelText('JSON body');
        const start = screen.getByRole('button', { name: 'Run test' });
        await user.clear(body);
        await user.paste('123');
        await user.click(start);
        expect(sample.test).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(body);
        await user.clear(body);
        await user.paste('[{"id":8}]');
        await user.click(start);
        expect(sample.test).toHaveBeenCalledWith('address', [{ id: 8 }]);
        await user.click(screen.getByRole('button', { name: 'View test run' }));
        expect(sample.openRun).toHaveBeenCalledWith('sample1');
        await user.click(screen.getByText('Recent deliveries (1)'));
        await user.click(screen.getByRole('button', { name: /View run/ }));
        expect(sample.openRun).toHaveBeenLastCalledWith('live1');
    });
});
