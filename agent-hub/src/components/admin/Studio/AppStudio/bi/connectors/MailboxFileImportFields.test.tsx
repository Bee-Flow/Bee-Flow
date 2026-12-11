// "Attached files to a table" on a mailbox connector. The editor is controlled, so the
// tests read what it hands to `patch`; the preview goes over the network seam.
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import { asBuilder } from '../../collab/buildRights.testkit';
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

/** The newest file: two rows whose columns the fit gives to article and quantity; the log is empty. */
function stubTwoRowSample() {
    stubRecordingFetch((call) => (call.url.includes('/file-sample') ? jsonResponse({
        ok: true, file: { name: 'orders.xlsx', format: 'xlsx', size: 900 }, message: { subject: 'Orders' }, sheets: [], headerRow: 1, detectedHeaderRow: true,
        header: ['Article', 'Qty'], rows: [['A-100 BOX 3C', '12'], ['B-200 PANEL', '4']],
        fit: [{ column: 'Article', field: 'article', fieldName: 'Article', misfits: 0 }, { column: 'Qty', field: 'quantity', fieldName: 'Quantity', misfits: 0 }],
        alreadyImported: false,
    }) : jsonResponse({ ok: true, entries: [] })));
}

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

    it('lists the imported files: imported ones with their rows, skipped ones with the reason, and says what to do when none came in', async () => {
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
        expect(await screen.findByText(/No file has been imported yet\..*use “Import the newest file now” for it\./)).toBeTruthy();
    });

    it('with unsaved changes it shows no list, and says that saving brings it back', () => {
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" />));
        expect(screen.queryByText('Imported files')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Import the newest file now' })).toBeNull();
        expect(screen.getByText('Save your changes to import files and to see what was imported.')).toBeTruthy();
    });

    it('"Import the newest file now" starts the import of a file that is already in the mailbox, and the list follows it', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        let entries: unknown[] = [];
        const calls = stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse({ ok: true, done: false, file: 'prices.xlsx' }, 202) : jsonResponse({ ok: true, entries })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await user.click(await screen.findByRole('button', { name: 'Import the newest file now' }));
        expect(await screen.findByText('The file is on its way in. The list shows how far it is.')).toBeTruthy();
        expect(calls.find((c) => c.method === 'POST')?.url).toContain('/api/studio-apps/app1/data/connectors/conn_1/import-now');

        entries = [{ id: '3', file: 'prices.xlsx', outcome: 'imported', rows: 40, code: null, message: null, at: new Date().toISOString() }];
        await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
        expect(await screen.findByText('40 rows imported')).toBeTruthy();
        expect(screen.queryByText('The file is on its way in. The list shows how far it is.')).toBeNull();
    });

    it('"Import the newest file now" says so when the newest file is in already, or when no file matches', async () => {
        let answer: Record<string, unknown> = { ok: true, done: true, outcome: 'none', code: 'already_imported', file: 'prices.xlsx' };
        stubRecordingFetch((call) => (call.method === 'POST' ? jsonResponse(answer) : jsonResponse({ ok: true, entries: [] })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(await screen.findByRole('button', { name: 'Import the newest file now' }));
        expect(await screen.findByText('“prices.xlsx” is the newest matching file and it is in the table already. Nothing was added.')).toBeTruthy();
        answer = { ok: true, done: true, outcome: 'none', code: 'no_matching_file' };
        await userEvent.click(screen.getByRole('button', { name: 'Import the newest file now' }));
        expect(await screen.findByText('No attached file in the recent mail matches these settings.')).toBeTruthy();
        answer = { ok: true, done: true, outcome: 'none', code: 'sync_imports', file: 'new.xlsx' };
        await userEvent.click(screen.getByRole('button', { name: 'Import the newest file now' }));
        expect(await screen.findByText(/“new\.xlsx” came with mail that is not in the app yet: the next refresh imports it\./)).toBeTruthy();
    });

    it('shows the newest three files and the earlier ones on request', async () => {
        const entries = [5, 4, 3, 2, 1].map((id) => ({ id: String(id), file: `week-${id}.csv`, outcome: 'imported', rows: id, code: null, message: null, at: new Date().toISOString() }));
        stubRecordingFetch(() => jsonResponse({ ok: true, entries }));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        expect(await screen.findByText('week-3.csv')).toBeTruthy();
        expect(screen.queryByText('week-2.csv')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Show 2 earlier files' }));
        expect(screen.getByText('week-1.csv')).toBeTruthy();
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
        expect(await screen.findByText('The file is on its way in. The list shows how far it is.')).toBeTruthy();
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
        expect(await screen.findByText('The file is on its way in. The list shows how far it is.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Import again' })).toBeNull();

        entries = [{ id: '8', file: 'list.xlsx', outcome: 'importing', rows: 1000, code: null, message: null, at, counts: { total: 312400 } }, entries[0]];
        await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
        const n = (v: number) => v.toLocaleString();
        expect(await screen.findByText(`Importing: ${n(1000)} of ${n(312400)} rows`)).toBeTruthy();
        expect(screen.queryByText('The file is on its way in. The list shows how far it is.')).toBeNull();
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

    it('a file that comes again: one of three choices, and the two that compare rows ask which field identifies a row', async () => {
        const patch = vi.fn();
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        const { rerender } = render(<MailboxFileImportFields connector={connector} tables={TABLES} patch={patch} appId="app1" />);
        expect(screen.getByRole('radio', { name: 'Add every row' })).toHaveProperty('checked', true);
        expect(screen.queryByRole('checkbox', { name: 'Article' })).toBeNull();

        await userEvent.click(screen.getByRole('radio', { name: 'Update the rows that are already there' }));
        expect(screen.getByText(/Tick the field that identifies a row/)).toBeTruthy();
        await userEvent.click(screen.getByRole('checkbox', { name: 'Article' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', matchOn: ['article'] } });

        const keyed = { ...base, fileImport: { tableId: 'tbl_orders', matchOn: ['article'] } } as Connector;
        rerender(<MailboxFileImportFields connector={keyed} tables={TABLES} patch={patch} appId="app1" />);
        expect(screen.getByRole('radio', { name: 'Update the rows that are already there' })).toHaveProperty('checked', true);
        await userEvent.click(screen.getByRole('radio', { name: 'The file is the whole list' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', matchOn: ['article'], removeMissing: true } });

        // Back to adding every row forgets the match and the removal in one edit.
        const whole = { ...base, fileImport: { tableId: 'tbl_orders', matchOn: ['article'], removeMissing: true } } as Connector;
        rerender(<MailboxFileImportFields connector={whole} tables={TABLES} patch={patch} appId="app1" />);
        await userEvent.click(screen.getByRole('radio', { name: 'Add every row' }));
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders' } });
    });

    it('once the newest file was looked at, a field picks its column from the file, with a value of it', async () => {
        const patch = vi.fn();
        stubRecordingFetch((call) => (call.url.includes('/file-sample') ? jsonResponse({
            ok: true, file: { name: 'orders.xlsx', format: 'xlsx', size: 900 }, message: { subject: 'Orders' }, sheets: [], headerRow: 1, detectedHeaderRow: true,
            header: ['Article', 'Qty', 'Remarks'], rows: [['A-100', '12', 'rush']],
            fit: [{ column: 'Article', field: 'article', fieldName: 'Article', misfits: 0 }, { column: 'Qty', field: null, fieldName: null, misfits: 0 }, { column: 'Remarks', field: null, fieldName: null, misfits: 0 }],
            alreadyImported: false,
        }) : jsonResponse({ ok: true, entries: [] })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={patch} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));

        const quantity = await screen.findByRole('combobox', { name: 'Column for Quantity' });
        expect([...quantity.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['No column: stays empty', 'Article', 'Qty', 'Remarks']);
        expect([...screen.getByRole('combobox', { name: 'Column for Article' }).querySelectorAll('option')][0].textContent).toBe('Article (same name)');
        expect(screen.getByText('Not imported, no field takes them: Qty, Remarks')).toBeTruthy();
        expect(screen.getByText('This file is not in the table yet. “Import the newest file now” brings it in.')).toBeTruthy();
        await userEvent.selectOptions(quantity, 'Qty');
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', columns: { quantity: 'Qty' } } });
    });

    it('an empty preview says why when the newest file was handled already', async () => {
        stubRecordingFetch((call) => (call.url.includes('/import-log') ? jsonResponse({ entries: [] })
            : jsonResponse({ ok: true, wouldImport: 0, alreadyImported: 1, files: [], handled: { file: 'list.xlsx' } })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));
        expect(await screen.findByText(/the newest matching file, “list\.xlsx”, came with mail that was taken in before\. To bring it in anyway, use “Import the newest file now”\./)).toBeTruthy();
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

    it('"Split…" on a column opens the split wizard on that field, with the file rows by field', async () => {
        const onSplitColumn = vi.fn();
        stubTwoRowSample();
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved onSplitColumn={onSplitColumn} />));
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Split Article…' }));
        expect(onSplitColumn).toHaveBeenCalledWith({
            tableId: 'tbl_orders', from: 'article',
            rows: [{ article: 'A-100 BOX 3C', quantity: '12' }, { article: 'B-200 PANEL', quantity: '4' }],
        });
    });

    it('without a file looked at, "Split…" reads the stored rows, and the derived fields of the table are listed', async () => {
        const onSplitColumn = vi.fn();
        const derive = [
            { id: 'dr_aaaaaa', kind: 'keywords', from: 'article', target: 'category', cases: [] },
            { id: 'dr_bbbbbb', kind: 'regex', from: 'article', target: 'speeds', patterns: ['(\\d+)SPD'] },
            { id: 'dr_cccccc', kind: 'regex', from: 'article', target: 'lights', patterns: ['(\\d)L'] },
        ];
        const tables = [TABLES[0], { ...TABLES[1], derive }];
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={tables} patch={vi.fn()} appId="app1" onSplitColumn={onSplitColumn} />);
        expect(screen.getByText('3 derived fields: category, speeds, lights')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Split Quantity…' }));
        expect(onSplitColumn).toHaveBeenCalledWith({ tableId: 'tbl_orders', from: 'quantity', rows: null });
    });

    it.each([
        ['nothing can open the wizard', false],
        ['a builder reads it: splitting runs the owner\'s derive routes', true],
    ])('offers no "Split…" when %s', (_why, builder) => {
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        const ui = <MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" {...(builder ? { onSplitColumn: vi.fn() } : {})} />;
        render(builder ? asBuilder(ui) : ui);
        expect(screen.queryByRole('button', { name: /^Split/ })).toBeNull();
    });

    it('the newest file is shown through the row filter: only the rows it keeps, with the server\'s count, until the filter changes', async () => {
        const rowFilter = 'pick(row.Article, ["BOX"]) != null';
        const calls = stubRecordingFetch((call) => (call.url.includes('/file-sample') ? jsonResponse({
            ok: true, file: { name: 'orders.xlsx', format: 'xlsx', size: 900 }, message: { subject: 'Orders' }, sheets: [], headerRow: 1, detectedHeaderRow: true,
            header: ['Article', 'Qty'], rows: [['A-100 BOX 3C', '12']], rowsRead: 1200,
            filter: { text: rowFilter, read: 1200, kept: 48, errors: 0, failures: [] },
        }) : jsonResponse({ ok: true, entries: [] })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders', fileNameField: 'source', rowFilter } } as Connector;
        const { rerender } = render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect((await screen.findByTestId('sample-filter-note')).textContent).toBe(`48 of the first ${(1200).toLocaleString()} rows pass the row filter; only those are shown.`);
        expect(calls.find((c) => c.url.includes('/file-sample'))?.body).toMatchObject({ fileNameField: 'source', rowFilter });
        expect(screen.getByTestId('row-filter-count').textContent).toContain(`48 of the first ${(1200).toLocaleString()} rows of the newest file pass the filter`);
        const changed = { ...base, fileImport: { tableId: 'tbl_orders', rowFilter: `${rowFilter} && row.Qty > 5` } } as Connector;
        rerender(withQueryClient(<MailboxFileImportFields connector={changed} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        expect(screen.getByText('The filter changed: show the newest file again to see which of its rows pass.')).toBeTruthy();
    });

    it('"Filter rows" hands the filter over, says why one cannot be read, and counts the rows of the newest file that pass', async () => {
        stubTwoRowSample();
        const patch = vi.fn();
        const connector = { ...base, fileImport: { tableId: 'tbl_orders', rowFilter: 'pick(row.Article, ["BOX"]) != null && fields.quantity > 5' } } as Connector;
        const { rerender } = render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={patch} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect((await screen.findByTestId('row-filter-count')).textContent).toContain('1 of the 2 rows shown of the newest file pass the filter; 1 are left out.');
        await userEvent.type(screen.getByLabelText('Only import rows for which this formula is true (optional)'), 'x');
        expect(patch).toHaveBeenLastCalledWith({ fileImport: { tableId: 'tbl_orders', rowFilter: 'pick(row.Article, ["BOX"]) != null && fields.quantity > 5x' } });
        const broken = { ...base, fileImport: { tableId: 'tbl_orders', rowFilter: 'row.Article ==' } } as Connector;
        rerender(withQueryClient(<MailboxFileImportFields connector={broken} tables={TABLES} patch={patch} appId="app1" saved />));
        expect(screen.getByTestId('row-filter-error').textContent).toMatch(/^The filter cannot be read: /);
        expect(screen.queryByTestId('row-filter-count')).toBeNull();
    });

    it('the preview shows the rows that pass the filter and counts them', async () => {
        stubRecordingFetch((call) => (call.url.includes('/import-log') ? jsonResponse({ entries: [] }) : jsonResponse({
            ok: true, wouldImport: 1, alreadyImported: 0, notShown: 0,
            files: [{ file: 'orders.xlsx', totalRows: 2, rows: [{ article: 'A-100' }], filtered: { read: 2, kept: 1 }, filterErrors: 0, counts: { inserted: 1, updated: 0, unchanged: 0, removed: 0, filtered: 1 } }],
        })));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders', rowFilter: 'row.Article != "B-200"' } } as Connector;
        render(withQueryClient(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />));
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));
        expect(await screen.findByText('1 of the first 2 rows read pass the filter; the rows shown are the first of those.')).toBeTruthy();
        expect(screen.getByText('A-100')).toBeTruthy();
        expect(screen.queryByText('B-200')).toBeNull();
        expect(screen.getByText(/1 rows left out by the filter/)).toBeTruthy();
    });
});
