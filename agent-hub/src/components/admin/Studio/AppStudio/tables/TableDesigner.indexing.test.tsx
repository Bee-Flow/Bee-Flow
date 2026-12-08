import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TableDesigner from './TableDesigner';
import type { ModelField } from './tablesManagerModel';

/**
 * An index flag the field can no longer carry is dropped with the change that took its
 * column away (a computed field made read-time, a relation made many). Left behind, it is
 * hidden (the toggle is gone) and the server refuses the save.
 */

function renderDesigner(field: ModelField) {
    const onChange = vi.fn();
    const table = { id: 'tbl_a', key: 'invoices', name: 'Invoices', fields: [field] };
    const other = { id: 'tbl_b', key: 'customers', name: 'Customers', fields: [{ id: 'fld_n', key: 'name', name: 'Name', type: 'text' }] };
    const utils = render(<TableDesigner table={table} tables={[table, other]} savedTable={null} onChange={onChange} />);
    return { last: () => onChange.mock.calls.at(-1)?.[0].fields[0] as ModelField, ...utils };
}

describe('TableDesigner index flags', () => {
    it('drops indexed when a stored computed field is made read-time', async () => {
        const user = userEvent.setup();
        const field = { id: 'fld_c', key: 'total', name: 'Total', type: 'computed', computed: { expr: 'a + b', stored: true }, indexed: true };
        const { last, getAllByRole, getByRole } = renderDesigner(field);
        await user.click(getAllByRole('button', { expanded: false })[0]);
        await user.click(getByRole('checkbox', { name: /Save as a column/ }));
        expect(last().computed?.stored).toBe(false);
        expect(last().indexed).toBeUndefined();
    });

    it('drops indexed when a relation is made to hold several records', async () => {
        const user = userEvent.setup();
        const field = { id: 'fld_r', key: 'customer', name: 'Customer', type: 'relation', relation: { table: 'tbl_b' }, indexed: true };
        const { last, getAllByRole, getByRole } = renderDesigner(field);
        await user.click(getAllByRole('button', { expanded: false })[0]);
        await user.click(getByRole('checkbox', { name: /Holds several records/ }));
        expect(last().relation?.many).toBe(true);
        expect(last().indexed).toBeUndefined();
    });
});
