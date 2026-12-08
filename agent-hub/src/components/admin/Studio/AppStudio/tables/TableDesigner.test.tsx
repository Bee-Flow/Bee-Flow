import { fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TableDesigner from './TableDesigner';
import type { ComponentProps } from 'react';
import { partial, stub } from '@/test/mocks';

/**
 * TableDesigner is a controlled editor over ONE model table. These tests pin
 * the two things that cost data: a saved field's column name may not drift
 * when its label is edited, and a choice field must be able to carry the
 * choices the server demands (dataModel.js: select/multiselect need options[]).
 */

const SAVED_FIELD = { id: 'fld_aaa111', key: 'amount', name: 'Amount', type: 'number' };

function renderDesigner({ fields = [SAVED_FIELD], savedTable = { id: 'tbl_a', fields: [SAVED_FIELD] }, source = undefined as unknown } = {}) {
    const onChange = vi.fn();
    const table = { id: 'tbl_a', key: 'invoices', name: 'Invoices', fields, ...(source ? { source } : {}) };
    const utils = render(
        <TableDesigner table={table} tables={[table]} savedTable={partial<ComponentProps<typeof TableDesigner>['savedTable']>(savedTable)} onChange={onChange} />,
    );
    const last = () => onChange.mock.calls.at(-1)?.[0];
    // Field rows render collapsed — open the first one's editor.
    fireEvent.click(utils.getAllByRole('button', { expanded: false })[0]);
    return { onChange, last, ...utils };
}

describe('TableDesigner', () => {
    it('renaming a SAVED field only changes its label, never its column name', () => {
        const { last, getByPlaceholderText, queryByPlaceholderText, getByText } = renderDesigner();

        // The column name is shown, not editable, until it is explicitly unlocked.
        expect(queryByPlaceholderText('amount')).toBeNull();
        expect(getByText('amount')).toBeTruthy();

        fireEvent.change(getByPlaceholderText('Amount'), { target: { value: 'Total amount' } });
        expect(last().fields[0].name).toBe('Total amount');
        expect(last().fields[0].key).toBe('amount');
    });

    it('still allows a deliberate rename, behind a warning', async () => {
        const user = userEvent.setup();
        const { last, getByRole, getByPlaceholderText, getByText } = renderDesigner();
        await user.click(getByRole('button', { name: /change/i }));
        expect(getByText(/stops every form, list and chart/i)).toBeTruthy();

        fireEvent.change(getByPlaceholderText('amount'), { target: { value: 'Total amount' } });
        expect(last().fields[0].key).toBe('total_amount');
    });

    it('still derives the column name from the label for a NEW field', () => {
        const draft = { id: 'fld_bbb222', key: '', name: '', type: 'text' };
        const { last, getByPlaceholderText } = renderDesigner(stub<Parameters<typeof renderDesigner>[0]>({ fields: [draft], savedTable: null }));
        fireEvent.change(getByPlaceholderText('Amount'), { target: { value: 'Invoice date' } });
        expect(last().fields[0].key).toBe('invoice_date');
    });

    it('offers a SAVED field only the types it converts to in place', () => {
        const { getByLabelText } = renderDesigner();
        const options = Array.from((getByLabelText('Field type') as HTMLSelectElement).options).map((o) => o.value);
        expect(options).toEqual(['text', 'number']);
    });

    it('says that saving converts a saved field whose type changed', async () => {
        const user = userEvent.setup();
        const field = { id: 'fld_ddd444', key: 'status', name: 'Status', type: 'text' };
        const { getByLabelText, last, rerender, getByText } = renderDesigner({ fields: [field], savedTable: { id: 'tbl_a', fields: [field] } });
        await user.selectOptions(getByLabelText('Field type'), 'select');
        const changed = last().fields[0];
        expect(changed.type).toBe('select');
        const table = { id: 'tbl_a', key: 'invoices', name: 'Invoices', fields: [changed] };
        rerender(<TableDesigner table={table} tables={[table]} savedTable={partial<ComponentProps<typeof TableDesigner>['savedTable']>({ id: 'tbl_a', fields: [field] })} onChange={vi.fn()} />);
        expect(getByText(/saving converts the existing values/i)).toBeTruthy();
    });

    it('lets a computed field be saved as a column', async () => {
        const user = userEvent.setup();
        const draft = { id: 'fld_eee555', key: 'total', name: 'Total', type: 'computed', computed: { expr: 'qty * 2' } };
        const { getByLabelText, last } = renderDesigner(stub<Parameters<typeof renderDesigner>[0]>({ fields: [draft], savedTable: null }));
        await user.click(getByLabelText(/save as a column/i));
        expect(last().fields[0].computed).toEqual({ expr: 'qty * 2', stored: true });
    });

    it('lets a choice field carry its choices (the shape the server requires)', async () => {
        const user = userEvent.setup();
        const draft = { id: 'fld_ccc333', key: 'status', name: 'Status', type: 'text' };
        const first = renderDesigner(stub<Parameters<typeof renderDesigner>[0]>({ fields: [draft], savedTable: null }));

        await user.selectOptions(first.getByLabelText('Field type'), 'select');
        const seeded = first.last().fields[0];
        expect(seeded.type).toBe('select');
        expect(seeded.options).toEqual(['', '', '']);
        first.unmount();

        const second = renderDesigner(stub<Parameters<typeof renderDesigner>[0]>({ fields: [seeded], savedTable: null }));
        const boxes = second.getAllByLabelText(/^Choice \d+$/);
        expect(boxes).toHaveLength(3);
        fireEvent.change(boxes[0], { target: { value: 'Open' } });
        expect(second.last().fields[0].options).toEqual(['Open', '', '']);
    });

    describe('index options', () => {
        const TEXT = { id: 'fld_fff666', key: 'description', name: 'Description', type: 'text' };

        it('writes indexed: true, and removes the key again when unticked', async () => {
            const user = userEvent.setup();
            const { getByLabelText, last, rerender } = renderDesigner({ fields: [TEXT], savedTable: { id: 'tbl_a', fields: [TEXT] } });
            await user.click(getByLabelText('Indexed'));
            const on = last().fields[0];
            expect(on.indexed).toBe(true);
            const table = { id: 'tbl_a', key: 'invoices', name: 'Invoices', fields: [on] };
            const onChange = vi.fn();
            rerender(<TableDesigner table={table} tables={[table]} onChange={onChange} />);
            await user.click(getByLabelText('Indexed'));
            expect('indexed' in onChange.mock.calls[0][0].fields[0]).toBe(false);
        });

        it('offers word search on a text field and writes fulltext: true', async () => {
            const user = userEvent.setup();
            const { getByLabelText, last, getByText } = renderDesigner({ fields: [TEXT], savedTable: { id: 'tbl_a', fields: [TEXT] } });
            expect(getByText(/find rows by the words in this field/i)).toBeTruthy();
            await user.click(getByLabelText('Word search'));
            expect(last().fields[0].fulltext).toBe(true);
        });

        it('offers no word search on a number field', () => {
            const { queryByLabelText, getByLabelText } = renderDesigner();
            expect(getByLabelText('Indexed')).toBeTruthy();
            expect(queryByLabelText('Word search')).toBeNull();
        });

        it('hides both for a linked table', () => {
            const { queryByLabelText } = renderDesigner({ fields: [TEXT], savedTable: { id: 'tbl_a', fields: [TEXT] }, source: { kind: 'datatable', id: 'dt_1' } });
            expect(queryByLabelText('Indexed')).toBeNull();
            expect(queryByLabelText('Word search')).toBeNull();
        });
    });
});
