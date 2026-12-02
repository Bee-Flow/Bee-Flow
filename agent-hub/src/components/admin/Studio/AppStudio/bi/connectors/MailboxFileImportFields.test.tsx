// "Attached files to a table" on a mailbox connector. The editor is controlled, so the
// tests read what it hands to `patch`; the preview goes over the network seam.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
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

afterEach(() => { vi.unstubAllGlobals(); });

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
        const calls = stubRecordingFetch(() => jsonResponse({
            ok: true, wouldImport: 2, alreadyImported: 1, notShown: 0,
            files: [
                { file: 'orders.xlsx', totalRows: 2, rows: [{ article: 'A-100', quantity: 12 }], ignoredColumns: ['Remarks'], missingColumns: [] },
                { file: 'fake.xlsx', problem: { code: 'not_what_it_claims', message: 'The file is not what its name says it is.' } },
            ],
        }));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />);
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));

        expect(await screen.findByText('Files that would be imported: 2. Already imported: 1.')).toBeTruthy();
        expect(calls[0].method).toBe('POST');
        expect(calls[0].url).toContain('/api/studio-apps/app1/data/connectors/conn_1/import-preview');
        expect(screen.getByText('A-100')).toBeTruthy();
        expect(screen.getByText('Ignored columns: Remarks')).toBeTruthy();
        expect(screen.getByText('The file is not what its name says it is.')).toBeTruthy();
    });

    it('asks to save first when the preview finds no saved connector', async () => {
        stubRecordingFetch(() => jsonResponse({ error: 'Connector not found' }, 404));
        const connector = { ...base, fileImport: { tableId: 'tbl_orders' } } as Connector;
        render(<MailboxFileImportFields connector={connector} tables={TABLES} patch={vi.fn()} appId="app1" saved />);
        await userEvent.click(screen.getByRole('button', { name: 'Preview the import' }));
        expect((await screen.findByRole('alert')).textContent).toMatch(/Save your changes first/);
    });
});
