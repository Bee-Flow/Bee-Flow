import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./recordsApi', () => ({
    PAGE_SIZE: 100,
    listRecords: vi.fn(),
    createRecord: vi.fn(),
    updateRecord: vi.fn(),
    deleteRecord: vi.fn(),
}));
vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});

import { createRecord, deleteRecord, listRecords, updateRecord } from './recordsApi';
import RowsTab from './RowsTab';
import { relationChoicesOf, useRelationRowsLoader } from './RowsTabParts';
import type { RowsField } from './RowsTab.types';
import toast from '@/components/shared/Toast';
import { asMock } from '@/test/mocks';
import { RefusedError } from '@/api/mutate';
import { TranslationContext } from '@/hooks/useTranslation';
import { dictionaryTranslation } from '@/test/i18n';

/**
 * RowsTab is the only place in the product where a table's records can be seen
 * or typed. These tests pin what makes it usable rather than merely present:
 * a column edits AS ITS TYPE, one edit sends one column, and a refusal from the
 * server is shown in the server's own words instead of vanishing.
 */

const TABLE = {
    id: 'tbl_a',
    key: 'invoices',
    name: 'Invoices',
    fields: [
        { id: 'f1', key: 'client', name: 'Client', type: 'text', required: true },
        { id: 'f2', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'f3', key: 'status', name: 'Status', type: 'select', options: ['Open', 'Paid'] },
        { id: 'f4', key: 'sent', name: 'Sent', type: 'bool' },
    ],
};

const ROW = { id: 'rec_1', client: 'Anna', amount: 120, status: 'Open', sent: 0, updated_at: '2026-08-07T09:00:00.000Z' };

function renderRows(props = {}) {
    return render(<RowsTab appId="app1" table={TABLE} tables={[TABLE]} {...props} />);
}

beforeEach(() => {
    vi.clearAllMocks();
    asMock(listRecords).mockResolvedValue({ records: [ROW], nextCursor: null });
    asMock(updateRecord).mockImplementation(async (appId, tableId, id: string, values) => ({ record: { ...ROW, ...values } }));
    asMock(createRecord).mockResolvedValue({ id: 'rec_2', record: { id: 'rec_2', client: 'Bram', amount: null, status: null, sent: 0 } });
    asMock(deleteRecord).mockResolvedValue({ success: true });
});

describe('RowsTab', () => {
    it('invites the first row or a paste instead of showing a blank box', async () => {
        asMock(listRecords).mockResolvedValue({ records: [], nextCursor: null });
        renderRows();

        expect(await screen.findByText('No rows yet.')).toBeTruthy();
        expect(screen.getByText(/paste a block straight out of Excel/i)).toBeTruthy();
        expect(screen.getAllByRole('button', { name: /add a row/i }).length).toBeGreaterThan(0);
        expect(screen.getAllByRole('button', { name: /paste from a spreadsheet/i }).length).toBeGreaterThan(0);
    });

    it('edits a cell in place and sends only the column that changed', async () => {
        const user = userEvent.setup();
        renderRows();
        await user.click(await screen.findByRole('button', { name: /^Client — click to change$/ }));

        const input = screen.getByLabelText('Client');
        await user.clear(input);
        await user.type(input, 'Anna de Vries');
        fireEvent.blur(input);

        await waitFor(() => expect(updateRecord).toHaveBeenCalledWith('app1', 'tbl_a', 'rec_1', { client: 'Anna de Vries' }, { expectedUpdatedAt: ROW.updated_at }));
        expect(await screen.findByRole('button', { name: /^Client — click to change$/ })).toHaveTextContent('Anna de Vries');
    });

    it('edits a choice as a dropdown and a yes/no as a checkbox, not as text boxes', async () => {
        const user = userEvent.setup();
        renderRows();
        // The yes/no is always a checkbox — no click-to-edit step.
        const check = await screen.findByLabelText('Sent');
        expect((check as HTMLInputElement).type).toBe('checkbox');
        await user.click(check);
        await waitFor(() => expect(updateRecord).toHaveBeenCalledWith('app1', 'tbl_a', 'rec_1', { sent: true }, { expectedUpdatedAt: ROW.updated_at }));

        await user.click(screen.getByRole('button', { name: /^Status — click to change$/ }));
        const choice = screen.getByLabelText('Status');
        expect(choice.tagName).toBe('SELECT');
        expect([...(choice as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['—', 'Open', 'Paid']);
        await user.selectOptions(choice, 'Paid');
        await waitFor(() => expect(updateRecord).toHaveBeenCalledWith('app1', 'tbl_a', 'rec_1', { status: 'Paid' }, { expectedUpdatedAt: ROW.updated_at }));
    });

    it('adds a typed row, and keeps it on screen with the server’s own reason when it is refused', async () => {
        const user = userEvent.setup();
        const err: Error & { status?: number } = new Error('Client is required');
        err.status = 422;
        asMock(createRecord).mockRejectedValueOnce(err);
        renderRows();

        await user.click((await screen.findAllByRole('button', { name: /add a row/i }))[0]);
        await user.clear(screen.getAllByLabelText('Amount').at(-1)!);
        await user.type(screen.getAllByLabelText('Amount').at(-1)!, '75');
        await user.click(screen.getByRole('button', { name: /^Add$/ }));

        expect(await screen.findByText('Client is required')).toBeTruthy();
        // The half-typed row survives the refusal.
        expect((screen.getAllByLabelText('Amount').at(-1)! as HTMLInputElement).value).toBe('75');

        await user.clear(screen.getAllByLabelText('Client').at(-1)!);
        await user.type(screen.getAllByLabelText('Client').at(-1)!, 'Bram');
        await user.click(screen.getByRole('button', { name: /^Add$/ }));
        await waitFor(() => expect(createRecord).toHaveBeenCalledWith('app1', 'tbl_a', { amount: 75, client: 'Bram' }));
        expect(await screen.findAllByRole('button', { name: /^Client — click to change$/ })).toHaveLength(2);
    });

    it('shows the winning version when someone else changed the row first', async () => {
        const user = userEvent.setup();
        // Without the CAS token these two edits silently overwrote each other.
        const err: Error & { status?: number; code?: string ; body?: unknown  } = new Error('This record was changed by someone else — reload and try again.');
        err.status = 409;
        err.code = 'record_conflict';
        err.body = { record: { ...ROW, client: 'Their edit', updated_at: '2026-08-07T09:05:00.000Z' } };
        asMock(updateRecord).mockRejectedValueOnce(err);
        renderRows();

        await user.click(await screen.findByRole('button', { name: /^Client — click to change$/ }));
        await user.clear(screen.getByLabelText('Client'));
        await user.type(screen.getByLabelText('Client'), 'My edit');
        fireEvent.blur(screen.getByLabelText('Client'));

        await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Someone else changed this row/)));
        // The row on screen is THEIRS, not the edit that lost.
        expect(await screen.findByText('Their edit')).toBeTruthy();
        expect(screen.queryByText('My edit')).toBeNull();
    });

    it('deletes a row once it is confirmed', async () => {
        const user = userEvent.setup();
        renderRows();
        await user.click(await screen.findByRole('button', { name: 'Delete row 1' }));
        await user.click(await screen.findByRole('button', { name: 'Delete row' }));

        await waitFor(() => expect(deleteRecord).toHaveBeenCalledWith('app1', 'tbl_a', 'rec_1'));
        await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete row 1' })).toBeNull());
    });

    it('says what went wrong when the rows cannot be loaded at all', async () => {
        asMock(listRecords).mockRejectedValue(new Error('Too many requests — limit is 60 per 60s.'));
        renderRows();
        expect(await screen.findByText(/Too many requests/)).toBeTruthy();
        expect(toast.error).not.toHaveBeenCalled();
    });

    it('names the row a relation cell points at, also past the first page of its table', async () => {
        const CLIENTS = { id: 'tbl_c', key: 'clients', name: 'Clients', fields: [{ id: 'c1', key: 'name', name: 'Name', type: 'text' }] };
        const ORDERS = { id: 'tbl_o', key: 'orders', name: 'Orders', fields: [{ id: 'o1', key: 'client', name: 'Client', type: 'relation', relation: { table: 'tbl_c' } }] };
        asMock(listRecords).mockImplementation(async (_app: string, tableId: string, opts: { ids?: string[] } = {}) => {
            if (tableId === 'tbl_o') return { records: [{ id: 'o_1', client: 'c_150' }], nextCursor: null };
            if (opts.ids) return { records: opts.ids.map((id) => ({ id, name: `Client ${id}` })), nextCursor: null };
            return { records: [{ id: 'c_1', name: 'First client' }], nextCursor: 'next' };
        });
        render(<RowsTab appId="app1" table={ORDERS} tables={[ORDERS, CLIENTS]} />);
        expect(await screen.findByText('Client c_150')).toBeTruthy();
        expect(asMock(listRecords)).toHaveBeenCalledWith('app1', 'tbl_c', expect.objectContaining({ ids: ['c_150'] }));
    });

    it('in a Dutch session saves 12,5 as twelve and a half, and says a refusal and the delete confirm in Dutch', async () => {
        const user = userEvent.setup();
        const dutch = dictionaryTranslation({
            'studio_apps_tables.rows.cancel': 'Annuleren',
            'studio_apps_tables.write.whole_only': '“{field}” neemt alleen hele getallen aan, zonder decimalen.',
        }, 'nl');
        render(<TranslationContext.Provider value={dutch}><RowsTab appId="app1" table={TABLE} tables={[TABLE]} /></TranslationContext.Provider>);
        await user.click(await screen.findByRole('button', { name: /^Amount — click to change$/ }));
        const input = screen.getByLabelText('Amount');
        await user.clear(input);
        await user.type(input, '12,5');
        fireEvent.blur(input);
        await waitFor(() => expect(updateRecord).toHaveBeenCalledWith('app1', 'tbl_a', 'rec_1', { amount: 12.5 }, { expectedUpdatedAt: ROW.updated_at }));

        // The server's refusal carries a key with values: the person reads it in their language.
        const msg = { key: 'studio_apps_tables.write.whole_only', values: { field: 'Amount' } };
        asMock(updateRecord).mockRejectedValueOnce(new RefusedError('“Amount” takes whole numbers only, without decimals.', {
            status: 422, body: { error: '“Amount” takes whole numbers only, without decimals.', code: 'invalid_value', details: { msg } },
        }));
        await user.click(await screen.findByRole('button', { name: /^Amount — click to change$/ }));
        await user.clear(screen.getByLabelText('Amount'));
        await user.type(screen.getByLabelText('Amount'), '7');
        fireEvent.blur(screen.getByLabelText('Amount'));
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith('“Amount” neemt alleen hele getallen aan, zonder decimalen.'));

        await user.click(screen.getByRole('button', { name: 'Delete row 1' }));
        expect(await screen.findByRole('button', { name: 'Annuleren' })).toBeTruthy();
    });
});

describe('the rows a pasted relation may name', () => {
    const rel = (target: string): RowsField => ({ key: target, name: target, type: 'relation', relation: { table: `tbl_${target}` } });
    const FIELDS = [rel('small'), rel('big'), rel('broken')];

    it('are known in full only for a target whose one page holds all its rows and could be read', async () => {
        asMock(listRecords).mockImplementation(async (_app: string, target: string) => {
            if (target === 'tbl_small') return { records: [{ id: 'r1', name: 'Globex' }], nextCursor: null };
            if (target === 'tbl_big') return { records: [{ id: 'r2', name: 'Initech' }], nextCursor: 'c2' };
            throw new Error('unreadable');
        });
        const setRows = vi.fn();
        const { result } = renderHook(() => useRelationRowsLoader('app1', FIELDS, setRows));
        await waitFor(() => expect(asMock(listRecords)).toHaveBeenCalledTimes(3));
        await waitFor(() => expect([...result.current]).toEqual(['tbl_small']));
        const loaded = { tbl_small: [{ id: 'r1', name: 'Globex' }], tbl_big: [{ id: 'r2', name: 'Initech' }], tbl_broken: [] };
        // The big and the unreadable target offer no list: their pasted text goes to the server.
        expect(Object.keys(relationChoicesOf(FIELDS, loaded, () => null, result.current))).toEqual(['small']);
    });
});

