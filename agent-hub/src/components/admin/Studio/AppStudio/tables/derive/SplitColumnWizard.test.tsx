// "Split a column": the wizard is controlled by its request and hands the finished draft to
// onApply; the server calls (stored samples, try, propose) go over the network seam.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import SplitColumnWizard from './SplitColumnWizard';
import { deriveOf } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const PRICES: ModelTable = {
    id: 'tbl_prices', key: 'prices', name: 'Prices',
    fields: [
        { id: 'fld_a', key: 'article', name: 'Article', type: 'text' },
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_s', key: 'supplier', name: 'Supplier', type: 'text' },
    ],
};
const STORED = [
    { article: '1', description: 'TORVEL RD5-PRO BIKE CARBON 11SPD 28"', supplier: 'Torvel' },
    { article: '2', description: 'TORVEL RD5-PRO BIKE CARBON 11SPD 28"', supplier: 'Torvel' },
    { article: '3', description: 'ZEFIR CITYBIKE 8SPD ALU', supplier: 'Zefir' },
];

afterEach(() => { vi.unstubAllGlobals(); });

function open(props: Partial<Parameters<typeof SplitColumnWizard>[0]> = {}) {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(withQueryClient(
        <SplitColumnWizard appId="app1" tables={[PRICES]} request={{ tableId: 'tbl_prices', from: 'description' }} isSaved onApply={onApply} onClose={onClose} {...props} />,
    ));
    return { onApply, onClose };
}

const tryAnswer = (body: { rules?: Array<{ target?: string }>; rows?: Array<Record<string, unknown>> }) => jsonResponse({
    rows: (body.rows || STORED).map((input) => ({ input, output: { speeds: String(input.description || '').includes('11SPD') ? 11 : 8 }, errors: [] })),
    fill: { speeds: 1 },
});

describe('SplitColumnWizard', () => {
    it('shows the distinct stored values of the column, then turns a pattern rule into a new field with a live preview', async () => {
        const user = userEvent.setup();
        const calls = stubRecordingFetch((call) => tryAnswer(call.body as Parameters<typeof tryAnswer>[0]));
        const { onApply } = open();

        const values = await screen.findByTestId('sample-values');
        expect(within(values).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
            'TORVEL RD5-PRO BIKE CARBON 11SPD 28"', 'ZEFIR CITYBIKE 8SPD ALU',
        ]);
        expect(calls[0]).toMatchObject({ method: 'POST', body: { rules: [], sample: 200 } });
        expect(calls[0].url).toContain('/api/studio-apps/app1/data/tables/tbl_prices/derive/try');

        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Add a field' }));
        await user.selectOptions(screen.getByLabelText('Fills'), '__new__');
        await user.type(screen.getByLabelText('New field'), 'Speeds');
        await user.selectOptions(screen.getByLabelText('Type'), 'number');
        await user.click(screen.getByRole('button', { name: 'Add field' }));
        await user.type(screen.getByLabelText(/Patterns, one per line/), '(\\d+)SPD');

        const preview = await screen.findByTestId('rule-preview', {}, { timeout: 3000 });
        expect(within(preview).getByText('speeds: filled for 100% of the samples')).toBeTruthy();
        const tried = calls.filter((c) => (c.body as { rows?: unknown })?.rows);
        expect(tried.at(-1)?.body).toMatchObject({
            rules: [{ kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] }],
            rows: [{ description: STORED[0].description }, { description: STORED[2].description }].map((r) => expect.objectContaining(r)),
        });

        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.click(screen.getByRole('button', { name: 'Next' }));
        const review = screen.getByTestId('split-review');
        expect(within(review).getByText('Prices.speeds')).toBeTruthy();
        expect(within(review).getByText('speeds ← pattern from description')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));

        const [tables] = onApply.mock.calls[0];
        expect(tables[0].fields.at(-1)).toMatchObject({ key: 'speeds', name: 'Speeds', type: 'number' });
        expect(deriveOf(tables[0])).toEqual([expect.objectContaining({ kind: 'regex', target: 'speeds', patterns: ['(\\d+)SPD'] })]);
    }, 10_000);

    it('makes a linked table of the distinct values, with its relation and link rule', async () => {
        const user = userEvent.setup();
        stubRecordingFetch((call) => tryAnswer(call.body as Parameters<typeof tryAnswer>[0]));
        const { onApply } = open({ request: { tableId: 'tbl_prices', from: 'supplier' } });
        await user.click(screen.getByRole('button', { name: 'Next' }));
        // A rule is needed before step 3: an expression that copies the value.
        await user.selectOptions(screen.getByLabelText('Kind'), 'expr');
        await user.click(screen.getByRole('button', { name: 'Add a field' }));
        await user.selectOptions(screen.getByLabelText('Fills'), 'article');
        await user.type(screen.getByLabelText(/Expression/), 'supplier');
        await user.click(screen.getByRole('button', { name: 'Next' }));

        await user.click(screen.getByRole('checkbox', { name: 'A table of the values of Supplier' }));
        const name = screen.getByLabelText('Name of the table for Supplier');
        await user.clear(name);
        await user.type(name, 'Suppliers');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByText('Suppliers')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Add to the model' }));

        const [tables] = onApply.mock.calls[0];
        expect(tables).toHaveLength(2);
        expect(tables[1]).toMatchObject({ name: 'Suppliers', fields: [expect.objectContaining({ key: 'name', type: 'text' })] });
        const relation = tables[0].fields.at(-1);
        expect(relation).toMatchObject({ type: 'relation', relation: { table: tables[1].id } });
        expect(deriveOf(tables[0]).map((r) => r.kind)).toEqual(['expr', 'link']);
        expect(deriveOf(tables[0])[1]).toMatchObject({ from: 'supplier', target: relation.key, table: tables[1].id, matchField: 'name' });
    }, 10_000);

    it('takes the proposed rules and adds the fields they need', async () => {
        const user = userEvent.setup();
        const calls = stubRecordingFetch((call) => (call.url.endsWith('/derive/propose')
            ? jsonResponse({
                rules: [{ id: 'dr_prop01', kind: 'keywords', from: 'description', target: 'category', cases: [{ value: 'bike', patterns: ['BIKE', 'CITYBIKE'] }] }],
                fields: [{ key: 'category', name: 'Category', type: 'text' }],
                fill: { category: 1 },
            })
            : tryAnswer(call.body as Parameters<typeof tryAnswer>[0])));
        open();
        await user.click(screen.getByRole('button', { name: 'Next' }));
        await user.type(screen.getByLabelText(/What should come out of it/), 'category');
        await user.click(screen.getByRole('button', { name: 'Propose' }));
        expect(await screen.findByText('category ← keywords from description')).toBeTruthy();
        expect(calls.find((c) => c.url.endsWith('/derive/propose'))?.body).toEqual({ from: 'description', goal: 'category' });
        expect((screen.getByLabelText('Fills') as HTMLSelectElement).value).toBe('category');
    });

    it('from the import set-up it shows the file values and reads no stored rows', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ rows: [], fill: {} }));
        open({ request: { tableId: 'tbl_prices', from: 'description', rows: [{ description: 'ZEFIR CITYBIKE 8SPD ALU' }, { description: 'ZEFIR CITYBIKE 8SPD ALU' }, { description: '' }] } });
        const values = screen.getByTestId('sample-values');
        expect(within(values).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['ZEFIR CITYBIKE 8SPD ALU']);
        expect(calls).toHaveLength(0);
    });

    it('lets a person type examples when the table has no rows yet', async () => {
        const user = userEvent.setup();
        stubRecordingFetch(() => jsonResponse({ rows: [], fill: {} }));
        open({ isSaved: false });
        await user.type(screen.getByLabelText(/Type a few examples/), 'A 3C{enter}B 1C');
        await user.click(screen.getByRole('button', { name: 'Next' }));
        expect(screen.getByText('The preview shows once this table is saved.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Propose' })).toBeNull();
    });
});
