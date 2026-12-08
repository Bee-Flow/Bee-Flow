// "Show the newest file" and "Create a table from this file": the sample grid, the sheet picker,
// the type editor, and the fit against a table that already exists. The network is the seam.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import FileSamplePanel from './FileSamplePanel';
import type { Connector } from './connectorModel';
import type { FileSample } from './mailboxFileSample';

const connector = { id: 'conn_1', kind: 'mailbox', provider: 'outlook', sync: { tableId: 'tbl_mail' } } as Connector;
const KINDS = [
    ['whole', { type: 'number', display: { decimals: 0 } }], ['decimal', { type: 'number' }], ['amount', { type: 'number', display: { currency: 'EUR' } }],
    ['percent', { type: 'number' }], ['date', { type: 'date' }], ['datetime', { type: 'datetime' }], ['yesno', { type: 'bool' }],
    ['email', { type: 'text', format: 'email' }], ['url', { type: 'text', format: 'url' }], ['longtext', { type: 'richtext' }],
    ['text', { type: 'text' }], ['choice', { type: 'select', options: [] }],
].map(([kind, field]) => ({ kind, field }));

const SAMPLE = {
    ok: true, filesFound: 2,
    file: { name: 'orders.xlsx', format: 'xlsx', size: 900 },
    message: { subject: 'Orders week 12', from: 'Ann', receivedAt: '2026-12-01T09:00:00Z' },
    sheets: ['Orders', 'Returns'], sheet: 'Orders', headerRow: 3, detectedHeaderRow: true,
    header: ['Order nr', 'Datum', 'Bedrag', 'Status'],
    rows: [['A-1', '15-01-2026', '€ 12,50', 'open'], ['A-2', '16-01-2026', '€ 1.234,00', 'paid']],
    columns: [
        { index: 0, header: 'Order nr', name: 'Order nr', key: 'order_nr', kind: 'text', field: { type: 'text' }, samples: ['A-1'] },
        { index: 1, header: 'Datum', name: 'Datum', key: 'datum', kind: 'date', field: { type: 'date' }, samples: ['15-01-2026'] },
        { index: 2, header: 'Bedrag', name: 'Bedrag', key: 'bedrag', kind: 'amount', field: { type: 'number', display: { currency: 'EUR' } } },
        { index: 3, header: 'Status', name: 'Status', key: 'status', kind: 'text', field: { type: 'text' }, choiceOptions: ['open', 'paid'] },
    ],
    proposal: { name: 'Orders', fields: [], columns: {} },
    kinds: KINDS,
} as unknown as FileSample;

afterEach(() => { vi.unstubAllGlobals(); });

function panel(props: Partial<Parameters<typeof FileSamplePanel>[0]> = {}) {
    return render(
        <FileSamplePanel connector={connector} setting={{ nameContains: 'order' }} table={null} tables={[{ id: 'tbl_mail', key: 'messages' }]}
            appId="app1" saved onSheet={vi.fn()} {...props} />,
    );
}

describe('FileSamplePanel', () => {
    it('shows the newest file: its mail, the header row it found and the first rows', async () => {
        const calls = stubRecordingFetch(() => jsonResponse(SAMPLE));
        panel();
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect(await screen.findByText('orders.xlsx')).toBeTruthy();
        expect(screen.getByText(/from “Orders week 12” \(Ann,/)).toBeTruthy();
        expect(screen.getByText('The column names are on row 3 (found by looking at the file).')).toBeTruthy();
        expect(screen.getByText('€ 1.234,00')).toBeTruthy();
        expect(calls[0].url).toContain('/data/connectors/conn_1/file-sample');
        expect(calls[0].body).toEqual({ nameContains: 'order' });
    });

    it('offers a header row found further down to the import, which reads row 1 by itself', async () => {
        const calls = stubRecordingFetch(() => jsonResponse(SAMPLE));
        const onHeaderRow = vi.fn();
        panel({ onHeaderRow });
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect(await screen.findByText('The column names seem to be on row 3, but the import reads them from row 1.')).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Use row 3' }));
        expect(onHeaderRow).toHaveBeenCalledWith(3);
        expect(calls.at(-1)?.body).toEqual({ nameContains: 'order', headerRow: 3 });
    });

    it('reads the file again with the worksheet the person picks', async () => {
        const calls = stubRecordingFetch(() => jsonResponse(SAMPLE));
        const onSheet = vi.fn();
        panel({ onSheet });
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        await userEvent.selectOptions(await screen.findByLabelText('Worksheet'), 'Returns');
        expect(onSheet).toHaveBeenCalledWith('Returns');
        expect(calls.at(-1)?.body).toEqual({ nameContains: 'order', sheet: 'Returns' });
    });

    it('creates a table from the file: renamed fields, a changed type, a column left out', async () => {
        stubRecordingFetch(() => jsonResponse(SAMPLE));
        const onCreateTable = vi.fn();
        panel({ onCreateTable });
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        await userEvent.click(await screen.findByRole('button', { name: 'Create a table from this file' }));

        expect((screen.getByLabelText('Type of Bedrag') as HTMLSelectElement).value).toBe('amount');
        expect([...screen.getByLabelText('Type of Status').querySelectorAll('option')].map((o) => o.textContent)).toContain('Choice');
        expect([...screen.getByLabelText('Type of Datum').querySelectorAll('option')].map((o) => o.textContent)).not.toContain('Choice');

        await userEvent.clear(screen.getByLabelText('Name of the new table'));
        await userEvent.type(screen.getByLabelText('Name of the new table'), 'Orders in');
        await userEvent.clear(screen.getByLabelText('Field name for Order nr'));
        await userEvent.type(screen.getByLabelText('Field name for Order nr'), 'Order number');
        await userEvent.selectOptions(screen.getByLabelText('Type of Status'), 'choice');
        await userEvent.click(screen.getByRole('checkbox', { name: 'Use the column Datum' }));
        await userEvent.click(screen.getByRole('button', { name: 'Create table' }));

        expect(onCreateTable).toHaveBeenCalledOnce();
        const [table, columns] = onCreateTable.mock.calls[0];
        expect(table.name).toBe('Orders in');
        expect(table.key).toBe('orders_in');
        expect(table.fields.map((f: { key: string; name: string; type: string }) => [f.key, f.name, f.type])).toEqual([
            ['order_nr', 'Order number', 'text'], ['bedrag', 'Bedrag', 'number'], ['status', 'Status', 'select'],
        ]);
        expect(table.fields[1].display).toEqual({ currency: 'EUR' });
        expect(table.fields[2].options).toEqual(['open', 'paid']);
        expect(columns).toEqual({ order_nr: 'Order nr', bedrag: 'Bedrag', status: 'Status' });
    });

    it('with a table chosen: only what needs a look, the columns no field takes and the values that will not fit', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ ...SAMPLE, fit: [
            { column: 'Order nr', field: 'order', fieldName: 'Order', misfits: 0 },
            { column: 'Datum', field: 'when', fieldName: 'When', misfits: 2 },
            { column: 'Remarks', field: null, fieldName: null, misfits: 0 },
        ] }));
        const table = { id: 'tbl_o', key: 'orders', name: 'Orders', fields: [{ key: 'order', name: 'Order', type: 'text' }, { key: 'when', name: 'When', type: 'date' }] };
        panel({ table, onCreateTable: vi.fn() });
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect(await screen.findByText('“Datum” goes into When, but 2 values do not fit and stay empty')).toBeTruthy();
        expect(screen.getByText('Not imported, no field takes them: Remarks')).toBeTruthy();
        expect(screen.queryByText(/Order nr.*goes into/)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Create a table from this file' })).toBeNull();
        expect(calls[0].body).toEqual({ nameContains: 'order', fields: [{ key: 'order', type: 'text', name: 'Order' }, { key: 'when', type: 'date', name: 'When' }] });
    });

    it('a file that did not pass the checks shows why, and nothing of it', async () => {
        stubRecordingFetch(() => jsonResponse({ ok: true, filesFound: 1, file: { name: 'x.xlsx', format: 'xlsx', size: 1 }, message: {}, problem: { code: 'malware', message: 'The file did not pass the malware scan.' } }));
        const { container } = panel();
        await userEvent.click(screen.getByRole('button', { name: 'Show the newest file' }));
        expect(await screen.findByText('The file did not pass the malware scan.')).toBeTruthy();
        expect(within(container).queryByRole('table')).toBeNull();
    });
});
