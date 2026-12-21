import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestQueryClient } from '@/test/render';
import TestDetail from './TestDetail';
import type { TestRevision, TestsApi, TestSummary } from './testsApi';

afterEach(cleanup);

describe('earlier test versions', () => {
    it.each(['Earlier purpose', null])('previews and explicitly restores a revision with purpose %s without running it', async (purpose) => {
        const client = makeTestQueryClient();
        const user = userEvent.setup();
        const current: TestSummary & TestRevision = {
            id: 'one', name: 'Saves', kind: 'trigger', target: { triggerId: 'tr1' }, status: 'passed',
            label: 'Save', origin: 'person', lastRunId: null, lastRunAt: null, createdAt: null,
            spec: { write: { table: 'orders', event: 'create' }, expect: [{ path: 'fired', op: 'eq', value: 1 }] }, revision: 3,
            intent: 'Current purpose', coverage: 'unconfirmed', confirmed: false,
        };
        const previous: TestRevision = {
            revision: 2, spec: { write: { table: 'customers', event: 'delete', row: 'row1' }, expect: [{ path: 'fired', op: 'eq', value: 0 }] }, intent: purpose,
            origin: 'person', createdAt: '2026-03-19T12:00:00Z',
        };
        let latest = current;
        const api = {
            get: vi.fn(async () => ({ test: latest, revisions: [latest, previous] })),
            revise: vi.fn(async (_app: string, _id: string, body: { expectRevision: number; spec: Record<string, unknown>; intent?: string | null }) => {
                expect(body.expectRevision).toBe(3);
                latest = { ...latest, revision: 4, spec: body.spec, intent: body.intent ?? null };
                return { ok: true, saved: 'updated', test: latest };
            }),
            confirm: vi.fn(), run: vi.fn(),
        } as unknown as TestsApi;
        const onRun = vi.fn();
        render(<QueryClientProvider client={client}>
            <TestDetail api={api} appId="desk" testId="one" outcome={null} disabled={false}
                actions={[]} actionIds={[]} words={{}} scenarios={{ tables: [
                    { id: 't1', key: 'orders', name: 'Orders', fields: [] }, { id: 't2', key: 'customers', name: 'Customers', fields: [] },
                ], triggers: [], public: { screenIds: [], actionIds: [] } }} running={false} onCreated={vi.fn()} onClose={vi.fn()} onRun={onRun} />
        </QueryClientProvider>);

        const picker = await screen.findByRole('combobox', { name: 'Earlier versions of this test' });
        expect(screen.getByLabelText('Table')).toHaveValue('orders');
        await user.selectOptions(picker, '2');
        expect(await screen.findByLabelText('What it protects')).toHaveValue(purpose ?? '');
        expect(screen.getByLabelText('Table')).toHaveValue('customers');
        expect(screen.getByLabelText('What it protects')).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();
        expect(api.revise).not.toHaveBeenCalled();
        expect(api.confirm).not.toHaveBeenCalled();
        expect(onRun).not.toHaveBeenCalled();

        await user.click(screen.getByRole('button', { name: 'Save as a new version' }));
        await waitFor(() => expect(api.revise).toHaveBeenCalledWith('desk', 'one', expect.objectContaining({
            expectRevision: 3,
            spec: previous.spec,
            intent: previous.intent,
        })));
        await waitFor(() => expect(screen.getByLabelText('What it protects')).toBeEnabled());
        expect(screen.getByLabelText('What it protects')).toHaveValue(purpose ?? '');
        expect(screen.getByLabelText('Table')).toHaveValue('customers');
        expect(api.confirm).not.toHaveBeenCalled();
        expect(onRun).not.toHaveBeenCalled();
    });

    it('blocks preview while the current test has unsaved edits and allows discard without writing', async () => {
        const client = makeTestQueryClient();
        const user = userEvent.setup();
        const api = {
            get: vi.fn(async () => ({
                test: { id: 'one', name: 'Saves', kind: 'action', target: { actionId: 'save' }, status: 'passed', spec: { expect: [] }, revision: 3, intent: 'Current', coverage: 'unconfirmed', confirmed: false },
                revisions: [{ revision: 3, spec: { expect: [] }, intent: 'Current', origin: 'person', createdAt: null }, { revision: 2, spec: { expect: [] }, intent: 'Earlier', origin: 'person', createdAt: null }],
            })), revise: vi.fn(),
        } as unknown as TestsApi;
        render(<QueryClientProvider client={client}>
            <TestDetail api={api} appId="desk" testId="one" outcome={null} disabled={false}
                actions={[]} actionIds={[]} words={{}} scenarios={{ tables: [{ id: 't1', key: 'orders', name: 'Orders', fields: [] }], triggers: [], public: { screenIds: [], actionIds: [] } }} running={false} onCreated={vi.fn()} onClose={vi.fn()} onRun={vi.fn()} />
        </QueryClientProvider>);

        const intent = await screen.findByLabelText('What it protects');
        await user.type(intent, ' edit');
        const picker = screen.getByRole('combobox', { name: 'Earlier versions of this test' });
        expect(picker).toBeDisabled();
        expect(screen.getByText('Save or discard your changes before previewing an earlier version.')).toBeVisible();
        await user.clear(intent);
        await user.type(intent, 'Current');
        await waitFor(() => expect(picker).toBeEnabled());
        await user.selectOptions(picker, '2');
        await user.click(screen.getByRole('button', { name: 'Discard preview' }));
        expect(screen.getByLabelText('What it protects')).toHaveValue('Current');
        await user.selectOptions(picker, '2');
        const latest = await api.get('desk', 'one');
        act(() => {
            client.setQueriesData({ queryKey: ['studio-app-test', 'desk', 'one'] }, () => ({
                ...latest, test: { ...latest.test, revision: 4, intent: 'Changed elsewhere' },
            }));
        });
        const reload = await screen.findByRole('button', { name: 'Discard my edits and load the saved test' });
        expect(screen.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
        await user.click(reload);
        expect(screen.getByLabelText('What it protects')).toHaveValue('Changed elsewhere');
        expect(api.revise).not.toHaveBeenCalled();
    });
});
