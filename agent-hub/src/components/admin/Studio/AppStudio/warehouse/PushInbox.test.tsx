import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithClient } from '@/test/render';
import PushInbox from './PushInbox';
import { freshnessText, scheduleText, kindText } from './sourcesModel';
import { settingsOf } from './SourceSettingsForm';
import { fakeApi, SOURCE, VIEW } from './warehouse.testkit';

/**
 * The address of a pushed source: made on request, the secret shown once, a new secret asks first
 * because the old one stops working; the Settings form sends a goal for how far behind the table
 * may be, and the words never call a polled table live.
 */
const t = (_key: string, fallback: string, vars: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''));

describe('PushInbox', () => {
    it('makes the address and shows the secret once; a new secret asks first', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW());
        const source = SOURCE({ id: 'conn_push', kind: 'push', strategy: 'push', everyMinutes: null });
        const { rerender } = renderWithClient(<PushInbox api={api} appId="app-1" source={source} disabled={false} />);
        expect(screen.getByText(/There is no address yet/)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Make address and secret' }));
        expect(await screen.findByLabelText('Secret (shown only now)')).toHaveValue('bfi_fake');
        expect(api.makeInbox).toHaveBeenCalledWith('app-1', 'conn_push');
        // After a reload the overview has the address, never the secret.
        rerender(<PushInbox api={api} appId="app-1" source={{ ...source, inboxPath: '/api/studio-warehouse-inbox/inb_0123456789abcdef' }} disabled={false} />);
        expect((screen.getByLabelText('Address') as HTMLInputElement).value).toMatch(/^https?:\/\/.+\/api\/studio-warehouse-inbox\/inb_0123456789abcdef$/);
    });

    it('a new secret waits for the answer to the question that the old one stops working', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW());
        renderWithClient(<PushInbox api={api} appId="app-1" source={SOURCE({ id: 'conn_push', kind: 'push', inboxPath: '/api/studio-warehouse-inbox/inb_1' })} disabled={false} />);
        expect(screen.queryByLabelText('Secret (shown only now)')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Make a new secret' }));
        expect(api.makeInbox).not.toHaveBeenCalled();
        const ask = await screen.findByRole('dialog', { name: 'Make a new secret?' });
        expect(ask).toHaveTextContent('The old secret stops working at once');
        await user.click(screen.getAllByRole('button', { name: 'Make a new secret' }).at(-1) as HTMLElement);
        await waitFor(() => expect(api.makeInbox).toHaveBeenCalledTimes(1));
    });

    it('once a new secret is confirmed the old one is no longer offered: the field waits for the new one', async () => {
        const user = userEvent.setup();
        const api = fakeApi(VIEW());
        const source = SOURCE({ id: 'conn_push', kind: 'push', strategy: 'push', everyMinutes: null });
        const { rerender } = renderWithClient(<PushInbox api={api} appId="app-1" source={source} disabled={false} />);
        await user.click(screen.getByRole('button', { name: 'Make address and secret' }));
        expect(await screen.findByLabelText('Secret (shown only now)')).toHaveValue('bfi_fake');
        rerender(<PushInbox api={api} appId="app-1" source={{ ...source, inboxPath: '/api/studio-warehouse-inbox/inb_1' }} disabled={false} />);
        let answer: (v: { path: string; secret: string }) => void = () => undefined;
        api.makeInbox.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        await user.click(screen.getByRole('button', { name: 'Make a new secret' }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Make a new secret?' })).getByRole('button', { name: 'Make a new secret' }));
        await waitFor(() => expect(api.makeInbox).toHaveBeenCalledTimes(2));
        expect(screen.queryByLabelText('Secret (shown only now)'), 'the old secret stops working, so it is not shown while the new one is made').not.toBeInTheDocument();
        answer({ path: '/api/studio-warehouse-inbox/inb_1', secret: 'bfi_new' });
        expect(await screen.findByLabelText('Secret (shown only now)')).toHaveValue('bfi_new');
    });
});

describe('what the Sources tab says of freshness', () => {
    it('is never "live" for a polled table: how many minutes behind, and against the goal', () => {
        expect(freshnessText({ lagSeconds: 200, targetMinutes: 5, state: 'fresh' }, t)).toBe('4 min behind · inside the goal of 5 min');
        expect(freshnessText({ lagSeconds: 700, targetMinutes: 5, state: 'late' }, t)).toBe('12 min behind · behind the goal of 5 min');
        expect(freshnessText({ lagSeconds: 20, targetMinutes: null, state: 'none' }, t)).toBe('1 min behind');
        expect(freshnessText({ lagSeconds: null, targetMinutes: 5, state: 'unknown' }, t)).toBe('Not loaded yet');
        expect(freshnessText(undefined, t)).toBeNull();
        expect(scheduleText({ everyMinutes: 1, kind: 'database' }, t)).toBe('Every 1 min');
        expect(scheduleText({ everyMinutes: null, kind: 'push' }, t)).toBe('Within seconds of being sent');
        expect(kindText('database', t)).toBe('Database');
    });

    it('the settings form sends the goal only when it changed, null to take it away, and no schedule for a pushed source', () => {
        const cols = [{ key: 'a', type: 'text', marked: false }];
        const was = { name: 'S', every: '', fresh: '5', columns: cols };
        const pushed = SOURCE({ kind: 'push' });
        expect(settingsOf(pushed, was, { ...was }, { formats: {}, subjectFields: [] })).toEqual({});
        expect(settingsOf(pushed, was, { ...was, fresh: '10' }, { formats: {}, subjectFields: [] })).toEqual({ freshnessMinutes: 10 });
        expect(settingsOf(pushed, was, { ...was, fresh: '' }, { formats: {}, subjectFields: [] })).toEqual({ freshnessMinutes: null });
        expect(settingsOf(pushed, was, { ...was, every: '5' }, { formats: {}, subjectFields: [] })).toEqual({});
        expect(settingsOf(SOURCE({ kind: 'database' }), was, { ...was, every: '5' }, { formats: {}, subjectFields: [] })).toEqual({ everyMinutes: 5 });
    });
});
