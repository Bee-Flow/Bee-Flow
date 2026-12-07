// "Attached files to a table" on a mailbox connector. The editor is controlled, so the
// tests read what it hands to `patch`; the preview goes over the network seam.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import MailboxFileImportFields from './MailboxFileImportFields';
import type { Connector } from './connectorModel';

const TABLES = [
    { id: 'tbl_mail', key: 'mail', name: 'Mail' },
    { id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [
        { key: 'article', name: 'Article', type: 'text' },
        { key: 'quantity', name: 'Quantity', type: 'number' },
        { key: 'scan', name: 'Scan', type: 'file' },
    ] },
];
const base = { id: 'conn_1', kind: 'mailbox', provider: 'outlook', sync: { tableId: 'tbl_mail' } } as unknown as Connector;

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('MailboxFileImportFields', () => {
    it('is off until switched on, and switching on starts an empty setting', async () => {
        const patch = vi.fn();
        render(<MailboxFileImportFields connector={base} tables={TABLES} patch={patch} appId="app1" />);
        expect(screen.queryByLabelText('Rows go into')).toBeNull();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Import attached files into a table' }));
        expect(patch).toHaveBeenCalledWith({ fileImport: {} });
    });

    it('offers every table but the mail table, and only the fields a column can fill', async () => {
        const patch = vi.fn();
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={TABLES} patch={patch} appId="app1" />);
        const table = screen.getByLabelText('Rows go into');
        expect([...table.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Choose a table…', 'Orders']);
        expect(screen.getByLabelText('Column for Quantity')).toBeTruthy();
        expect(screen.queryByLabelText('Column for Scan')).toBeNull();

        await userEvent.type(screen.getByLabelText('Column for Quantity'), 'A');
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', columns: { quantity: 'A' } } });
        await userEvent.click(screen.getByRole('checkbox', { name: '.csv' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', fileTypes: ['csv'] } });
    });

    it('previews the saved import and shows the rows, the skipped columns and a file it cannot read', async () => {
        const calls = stubRecordingFetch((call) => (call.url.includes('/import-log') ? jsonResponse({ entries: [] }) : jsonResponse({
            ok: true, wouldImport: 2, alreadyImported: 1, notShown: 0,
            files: [
                { file: 'orders.xlsx', totalRows: 2, rows: [{ article: 'A-100', quantity: 12 }], ignoredColumns: ['Remarks'], missingColumns: [] },
                { file: 'fake.xlsx', problem: { code: 'not_what_it_claims', message: 'The file is not what its name says it is.' } },
            ],
        })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));

        expect(await screen.findByText('Files that would be imported: 2. Already imported: 1.')).toBeTruthy();
        const post = calls.find((c) => c.method === 'POST');
        expect(post?.url).toContain('/api/studio-apps/app1/data/connectors/conn_1/import-preview');
        expect(screen.getByText('A-100')).toBeTruthy();
        expect(screen.getByText('Ignored columns: Remarks')).toBeTruthy();
        expect(screen.getByText('The file is not what its name says it is.')).toBeTruthy();
    });

    it('asks to save first when the preview finds no saved connector', async () => {
        stubRecordingFetch((call) => (call.url.includes('/import-log') ? jsonResponse({ entries: [] }) : jsonResponse({ error: 'Connector not found' }, 404)));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));
        expect((await screen.findByRole('alert')).textContent).toMatch(/Save your changes first/);
    });

    it('lists the recent files: imported ones with their rows, skipped ones with the reason, and says so when none came in', async () => {
        const entries = [
            { id: '2', file: 'prices.xlsx', outcome: 'skipped', rows: 0, code: 'header_missing', message: 'x', at: new Date().toISOString() },
            { id: '1', file: 'orders.xlsx', outcome: 'imported', rows: 12, code: null, message: null, at: new Date().toISOString() },
        ];
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        stubRecordingFetch(() => jsonResponse({ ok: true, entries }));
        const { unmount } = render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        expect(await screen.findByText('Skipped: no header row found')).toBeTruthy();
        expect(screen.getByText('12 rows imported')).toBeTruthy();
        expect(screen.getByText('prices.xlsx')).toBeTruthy();
        unmount();

        stubRecordingFetch(() => jsonResponse({ ok: true, entries: [] }));
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        expect(await screen.findByText('No file has come in yet.')).toBeTruthy();
    });

    it('shows no list before the connector is saved', () => {
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" />));
        expect(screen.queryByText('Recent files')).toBeNull();
    });

    it('a skipped file says both numbers of the limit it hit, and "Import again" fetches it again', async () => {
        const entries = [
            { id: '7', file: 'list.xlsx', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'x', at: new Date().toISOString(), limit: 100000, counts: { total: 312400 }, canImportAgain: true },
            { id: '6', file: 'old.xlsx', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'x', at: new Date().toISOString(), canImportAgain: false },
        ];
        const calls = stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse({ ok: true, done: false }, 202) : jsonResponse({ ok: true, entries })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        const n = (v: number) => v.toLocaleString();
        expect(await screen.findByText(`Skipped: it has ${n(312400)} rows and the import takes at most ${n(100000)}. Your administrator can raise the limit.`)).toBeTruthy();
        expect(screen.getAllByRole('button', { name: 'Import again' })).toHaveLength(1);
        await userEvent.click(screen.getByRole('button', { name: 'Import again' }));
        expect(await screen.findByText('Importing again. The list shows how far it is.')).toBeTruthy();
        expect(calls.find((c) => c.method === 'POST')?.url).toContain('/api/studio-apps/app1/data/connectors/conn_1/import-log/7/import-again');
    });

    it('while "Import again" goes on in the background, the list says so and is read again until the new attempt shows', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        const at = new Date().toISOString();
        const skipped = { id: '7', file: 'list.xlsx', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'x', at, limit: 100000, counts: { total: 312400 }, canImportAgain: true };
        let entries: unknown[] = [skipped];
        stubRecordingFetch((call) => {
            if (call.method !== 'POST') return jsonResponse({ ok: true, entries });
            // The claim is spent at once; the new attempt's entry comes only after the file is counted.
            entries = [{ ...skipped, canImportAgain: false }];
            return jsonResponse({ ok: true, done: false }, 202);
        });
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await user.click(await screen.findByRole('button', { name: 'Import again' }));
        expect(await screen.findByText('Importing again. The list shows how far it is.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Import again' })).toBeNull();

        entries = [{ id: '8', file: 'list.xlsx', outcome: 'importing', rows: 1000, code: null, message: null, at, counts: { total: 312400 } }, entries[0]];
        await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
        const n = (v: number) => v.toLocaleString();
        expect(await screen.findByText(`Importing: ${n(1000)} of ${n(312400)} rows`)).toBeTruthy();
        expect(screen.queryByText('Importing again. The list shows how far it is.')).toBeNull();
    });

    it('an imported file shows its counts, and one on its way in how far it is', async () => {
        const entries = [
            { id: '9', file: 'big.csv', outcome: 'importing', rows: 120000, code: null, message: null, at: new Date().toISOString(), counts: { total: 310000 } },
            { id: '8', file: 'week.csv', outcome: 'imported', rows: 5382, code: null, message: null, at: new Date().toISOString(),
                counts: { total: 310204, inserted: 1512, updated: 3870, unchanged: 304822, removed: 0, folded: 0, emptyKeys: 0 } },
        ];
        stubRecordingFetch(() => jsonResponse({ ok: true, entries }));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        const n = (v: number) => v.toLocaleString();
        expect(await screen.findByText(`Importing: ${n(120000)} of ${n(310000)} rows`)).toBeTruthy();
        expect(screen.getByText(`${n(310204)} rows: ${n(1512)} new, ${n(3870)} updated, ${n(304822)} unchanged`)).toBeTruthy();
    });

    it('pointing the import at another table drops the key fields and columns of the old one', async () => {
        const patch = vi.fn();
        const tables = [...TABLES, { id: 'tbl_invoices', key: 'invoices', name: 'Invoices', fields: [{ key: 'number', name: 'Number', type: 'text' }] }];
        const connector = { ...base, fileImport: { tableId: 'tbl_orders', matchOn: ['article'], columns: { quantity: 'Qty' } } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={tables} patch={patch} appId="app1" />);
        await userEvent.selectOptions(screen.getByLabelText('Rows go into'), 'tbl_invoices');
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_invoices' } });
    });

    it('rows are matched on the fields ticked, and the whole-list option is a yes/no', async () => {
        const patch = vi.fn();
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={TABLES} patch={patch} appId="app1" />);
        await userEvent.click(screen.getByRole('checkbox', { name: 'Article' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', matchOn: ['article'] } });
        await userEvent.click(screen.getByRole('checkbox', { name: 'The file is the whole list: remove rows that are no longer in it' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', removeMissing: true } });
    });

    it('an empty preview says why when the newest file was handled already', async () => {
        stubRecordingFetch((call) => (call.url.includes('/import-log') ? jsonResponse({ entries: [] })
            : jsonResponse({ ok: true, wouldImport: 0, alreadyImported: 1, files: [], handled: { file: 'list.xlsx' } })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));
        expect(await screen.findByText('The newest matching file, “list.xlsx”, was already handled by an earlier sync. Under Recent files you can import it again.')).toBeTruthy();
    });

    it('a file that stopped part-way says how far it got, and can be imported again', async () => {
        const entries = [{ id: '5', file: 'big.csv', outcome: 'skipped', rows: 1000, code: 'import_partial', message: 'x', at: new Date().toISOString(), counts: { total: 1500 }, canImportAgain: true }];
        stubRecordingFetch(() => jsonResponse({ ok: true, entries }));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        const n = (v: number) => v.toLocaleString();
        expect(await screen.findByText(`Skipped: the import stopped after ${n(1000)} of ${n(1500)} rows; the rows it wrote stay in the table. Importing the file again finishes it without adding any row twice.`)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Import again' })).toBeTruthy();
    });
});

