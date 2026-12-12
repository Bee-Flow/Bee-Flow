import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { SplitApi, SplitPreview } from '@/api/studioWarehouseSplit';
import { TABLE } from './modelTables.testkit';
import { draftOf, grainText, inputOf, nameFromKey, shapeOf, withKey } from './splitModel';
import { stepText } from './modelTablesModel';
import TableShape from './TableShape';

/**
 * What one row of a model table is, and "Split into its own table": the sentence of the grain and its
 * change, the numbers of a split before it is made (the keys that disagree named, or only counted
 * when the key is personal), and the request the Split button sends.
 */

const t = (_k: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));
const LINES = TABLE({
    id: 'tbl_mod040', name: 'Sales lines',
    fields: [
        { key: 'order_no', name: 'Order no.', type: 'text' }, { key: 'customer_no', name: 'Customer no.', type: 'text' },
        { key: 'customer_name', name: 'Customer name', type: 'text' }, { key: 'region', name: 'Region', type: 'text' },
        { key: 'order_date', name: 'Order date', type: 'date' }, { key: 'amount', name: 'Amount', type: 'number' },
    ],
});
const PREVIEW = (over: Partial<SplitPreview> = {}): SplitPreview => ({
    errors: [], rows: 6214300, capped: false, cap: 0, newRows: 18421, collapsed: 6154009, unknownRows: 41870, disagree: 214,
    columns: [{ key: 'customer_name', disagree: 0 }, { key: 'region', disagree: 214 }], examples: [['10377'], ['10112']], examplesHidden: false, rule: 'newest', ...over,
});
const fakeSplit = (preview: SplitPreview): SplitApi & { [k in keyof SplitApi]: ReturnType<typeof vi.fn> } => ({
    setGrain: vi.fn(async (_a: string, tableId: string, g: { fields: string[]; label?: string | null }) => ({ tableId, grain: { fields: g.fields, label: g.label ?? null, severity: 'block' }, repeats: 3 })),
    preview: vi.fn(async () => preview),
    split: vi.fn(async () => ({ tableId: 'tbl_new', jobId: '1', originalJobId: '2' })),
});

describe('splitModel', () => {
    it('says what one row is in words, and drafts a split from the selected columns', () => {
        expect(grainText(null, LINES.fields, t)).toBe('This table does not say yet what one row is.');
        expect(grainText({ fields: ['order_no', 'amount'], label: null, severity: 'block' }, LINES.fields, t)).toBe('One row per Order no. and Amount');
        expect(grainText({ fields: ['order_no'], label: 'an order line', severity: 'block' }, LINES.fields, t)).toBe('One row is an order line: Order no. is unique');
        expect([nameFromKey('Customer no.'), nameFromKey('product_code'), nameFromKey('region'), nameFromKey('Klantnummer'), nameFromKey('klant_nr'), nameFromKey('Postcode')]).toEqual(['Customer', 'Product', 'Region', 'Klant', 'Klant', 'Postcode']);
        const d = draftOf(['customer_no', 'customer_name', 'region'], LINES.fields, t);
        expect(d).toEqual({ name: 'Customer', key: 'customer_no', columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Customer)', dropColumns: true });
        expect(shapeOf(d)).toEqual({ key: ['customer_no'], columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Customer)' });
        expect(shapeOf({ ...d, order: '' })).toBeNull();
        expect(shapeOf({ ...d, rule: 'common' })).toEqual({ key: ['customer_no'], columns: ['customer_name', 'region'], rule: 'common', unknown: 'Unknown (Customer)' });
        expect(inputOf({ ...d, name: ' ' })).toBeNull();
        expect(inputOf(d, true)).toMatchObject({ name: 'Customer', dropColumns: true, confirm: true });
        expect(inputOf({ ...d, columns: [] })).not.toHaveProperty('dropColumns');
        expect(withKey(d, 'region', LINES.fields, t)).toMatchObject({ key: 'region', columns: ['customer_name'], name: 'Region', unknown: 'Unknown (Region)' });
        expect(withKey({ ...d, name: 'Clients' }, 'region', LINES.fields, t).name).toBe('Clients');
    });

    it('reads the step of a table of things as a sentence', () => {
        expect(stepText({ entity: { key: ['customer_no'], columns: ['region'], rule: 'newest', order: 'order_date', unknown: 'Unknown customer' } }, (x) => x, t))
            .toBe('One row per customer_no, the newest by order_date; rows without one go under Unknown customer');
        expect(stepText({ entity: { key: ['code'], columns: [], rule: 'common' } }, (x) => x, t)).toBe('One row per code, the most common values');
    });
});

describe('TableShape and SplitPanel', () => {
    it('changes what one row is: the fields unique together and the words for a row', async () => {
        const api = fakeSplit(PREVIEW());
        renderWithClient(<TableShape appId="app-1" table={LINES} api={api} />);
        expect(screen.getByTestId('grain-text')).toHaveTextContent('This table does not say yet what one row is.');
        await userEvent.click(screen.getByRole('button', { name: 'Change' }));
        const form = screen.getByTestId('grain-form');
        await userEvent.click(within(form).getByLabelText('order_no'));
        await userEvent.type(within(form).getByLabelText(/One row is/), 'an order line');
        await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.setGrain).toHaveBeenCalledWith('app-1', 'tbl_mod040', { fields: ['order_no'], label: 'an order line' }));
    });

    it('shows the numbers of a split before it is made and sends the choices', async () => {
        const api = fakeSplit(PREVIEW());
        renderWithClient(<TableShape appId="app-1" table={LINES} api={api} />);
        await userEvent.click(screen.getByRole('button', { name: 'Split into its own table' }));
        const panel = await screen.findByTestId('split-panel');
        await userEvent.selectOptions(within(panel).getByLabelText('One row per'), 'customer_no');
        await userEvent.click(within(panel).getByLabelText('customer_name'));
        await userEvent.click(within(panel).getByLabelText('region'));
        await userEvent.selectOptions(within(panel).getByLabelText('The column that says which row comes first'), 'order_date');
        const numbers = await within(panel).findByTestId('split-numbers');
        expect(numbers).toHaveTextContent((18421).toLocaleString());
        expect(numbers).toHaveTextContent((6154009).toLocaleString());
        expect(within(panel).getByTestId('split-disagree')).toHaveTextContent('214 values of customer_no have rows that disagree: 214 have more than one region.');
        expect(within(panel).getByText('For example: 10377, 10112')).toBeInTheDocument();
        expect(within(panel).getByText(`${(41870).toLocaleString()} rows have no customer_no: they stay, under the row below.`)).toBeInTheDocument();
        expect(api.preview).toHaveBeenLastCalledWith('app-1', 'tbl_mod040', { key: ['customer_no'], columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Customer)' });
        const name = within(panel).getByLabelText('Name');
        await userEvent.clear(name);
        await userEvent.type(name, 'Customers');
        await userEvent.click(screen.getByRole('button', { name: 'Split' }));
        await waitFor(() => expect(api.split).toHaveBeenCalledWith('app-1', 'tbl_mod040', {
            name: 'Customers', key: ['customer_no'], columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Customer)', dropColumns: true,
        }));
    });

    it('names no key when the key is personal data: the counts only', async () => {
        const api = fakeSplit(PREVIEW({ examples: null, examplesHidden: true }));
        renderWithClient(<TableShape appId="app-1" table={LINES} api={api} />);
        await userEvent.click(screen.getByRole('button', { name: 'Split into its own table' }));
        const panel = await screen.findByTestId('split-panel');
        expect(await within(panel).findByText('order_no is personal data: only the counts are shown.')).toBeInTheDocument();
        expect(within(panel).queryByText(/For example/)).toBeNull();
    });
});
