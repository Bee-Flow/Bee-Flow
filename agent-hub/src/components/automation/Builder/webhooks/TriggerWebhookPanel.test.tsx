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
