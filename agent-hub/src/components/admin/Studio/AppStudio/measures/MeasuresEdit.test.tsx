import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import type { RecordedCall } from '@/test/recordingFetch';
import { asBuilder } from '../collab/buildRights.testkit';
import MeasuresView from './MeasuresView';

// The Models tab changed by hand: a measure, its variants and the calendar, each through its panel
// on the right, with the numbers before saving, and a confirmation that names the screens first.

const ORDERS = { id: 'tbl_ord001', key: 'orders', name: 'Orders', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'status', name: 'Status', type: 'text' }, { key: 'ordered_on', name: 'Ordered on', type: 'date' }] };
const REVENUE = { id: 'msr_000001', key: 'revenue', name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' };
const DEFINITION = {
    screens: [
        { id: 'scr_1', name: 'Dashboard', sections: [{ id: 's1', children: [{ id: 'c1', type: 'chart', props: { data: { kind: 'measures', measures: ['revenue'], by: [{ date: 'ordered_on', level: 'month' }] } } }] }] },
        { id: 'scr_2', name: 'Orders', sections: [{ id: 's2', children: [{ id: 'c2', type: 'table', props: {} }] }] },
    ],
};

type Answer = (call: RecordedCall) => Response | null;

/** A server with this model; `extra` answers what the test is about first. */
function serve(model: Record<string, unknown>, extra: Answer = () => null): RecordedCall[] {
    return stubRecordingFetch((call) => {
        const own = extra(call);
        if (own) return own;
        if (call.url.endsWith('/schema') && call.method === 'GET') return jsonResponse({ model, modelVersion: 4 });
        if (call.url.endsWith('/schema') && call.method === 'PUT') return jsonResponse({ version: 5 });
        if (call.url.endsWith('/datasets') && call.method === 'GET') return jsonResponse({ datasets: [] });
        return jsonResponse({});
    });
}

const puts = (calls: RecordedCall[]) => calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/schema')).map((c) => c.body as { model: Record<string, unknown>; expectedVersion?: number; goLiveAcks?: string[] });

afterEach(() => { vi.unstubAllGlobals(); });

/** The data batch's answer: the rows of each read, by its id. */
function batchAnswer(call: RecordedCall, rows: Record<string, unknown[]>): Response {
    const reads = (call.body as { reads: Array<{ id: string }> }).reads;
    return jsonResponse({ results: reads.map((r) => ({ id: r.id, ok: true, data: { rows: rows[r.id] ?? [] } })) });
}

describe('a measure by hand', () => {
    it('closing a renamed measure asks first, and keeps the rename on "Keep editing"; unchanged it closes at once', async () => {
        const user = userEvent.setup();
        serve({ tables: [ORDERS], measures: [REVENUE] });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        const name = await screen.findByRole('textbox', { name: 'Name' });
        await user.type(name, ' total');
        const drawer = screen.getByRole('dialog', { name: 'Revenue' });
        await user.click(within(drawer).getByRole('button', { name: 'Close' }));
        expect(await screen.findByText('Close without saving?')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Keep editing' }));
        expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Revenue total');
        await user.click(within(screen.getByRole('dialog', { name: 'Revenue' })).getByRole('button', { name: 'Close' }));
        await user.click(await screen.findByRole('button', { name: 'Throw away changes' }));
        await waitFor(() => expect(screen.queryByTestId('measure-detail')).toBeNull());
        // Nothing changed: no question.
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.click(within(await screen.findByRole('dialog', { name: 'Revenue' })).getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByTestId('measure-detail')).toBeNull());
        expect(screen.queryByText('Close without saving?')).toBeNull();
    });

    it('a table without a number field says so when a number is to be added up', async () => {
        const user = userEvent.setup();
        const accounts = { id: 'tbl_acc001', key: 'accounts', name: 'Accounts', fields: [{ key: 'name', name: 'Name', type: 'text' }] };
        serve({ tables: [accounts] });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: 'Make the first measure' }));
        const panel = await screen.findByTestId('measure-detail');
        await user.selectOptions(within(panel).getByRole('combobox', { name: 'What it does with the rows' }), 'sum');
        expect(within(panel).getByTestId('measure-no-fields').textContent).toMatch(/no field this can read/);
    });

    it('makes the first measure: its numbers per month before saving, then the save with the new measure', async () => {
        const user = userEvent.setup();
        const calls = serve({ tables: [ORDERS] }, (call) => (call.url.endsWith('/data/batch')
            ? batchAnswer(call, { months: [{ ordered_on_month: '2026-11', value: 250 }, { ordered_on_month: '2026-10', value: 100 }], undated: [{ value: 50 }], total: [{ value: 400 }] })
            : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: 'Make the first measure' }));
        const panel = await screen.findByTestId('measure-detail');
        await user.type(within(panel).getByRole('textbox', { name: 'Name' }), 'Paid revenue');
        await user.click(within(panel).getByRole('button', { name: 'Add a condition' }));
        await user.selectOptions(within(panel).getByRole('combobox', { name: 'Field of condition 1' }), 'status');
        await user.type(within(panel).getByRole('textbox', { name: 'Value of condition 1' }), 'paid');

        // The numbers before saving: per month, the latest last, the month in the reader's language;
        // the rows without a date on a line of their own, and the total of every row.
        const preview = await screen.findByTestId('numbers-preview');
        await waitFor(() => expect(preview.textContent).toMatch(/Oct 2026\s*100.*Nov 2026\s*250\s*Without a date\s*50\s*Total\s*400/));
        const lastReads = () => (calls.filter((c) => c.url.endsWith('/data/batch')).at(-1)?.body as { reads?: unknown[] } | undefined)?.reads;
        await waitFor(() => expect(lastReads()?.[2]).toEqual({
            id: 'total', kind: 'aggregate', tableId: 'tbl_ord001', aggregates: [{ fn: 'sum', as: 'value', field: 'amount' }], filters: [{ field: 'status', op: 'eq', value: 'paid' }],
        }));

        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        const sent = puts(calls)[0];
        expect(sent.expectedVersion).toBe(4);
        expect(sent.model.measures).toEqual([{ name: 'Paid revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'paid' }], dateField: 'ordered_on' }]);
        await waitFor(() => expect(screen.queryByTestId('measure-detail')).toBeNull());
    });

    it('a measure the AI builder made opens on its own table, with its rule in words and the numbers its screens show', async () => {
        const user = userEvent.setup();
        const deals = { id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'stage', name: 'Stage', type: 'select', options: [{ value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] }] };
        const open = { id: 'msr_000003', key: 'open_pipeline', name: 'Open pipeline', table: 'tbl_deals1', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'stage', op: 'notIn', value: ['won', 'lost'] }] };
        const calls = serve({ tables: [ORDERS, deals], measures: [open] }, (call) => (call.url.endsWith('/data/batch') ? batchAnswer(call, { total: [{ open_pipeline: 212300 }] }) : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Open pipeline/ }));
        const panel = await screen.findByTestId('measure-detail');
        expect((within(panel).getByRole('combobox', { name: 'Table' }) as HTMLSelectElement).selectedOptions[0].textContent).toBe('Deals');
        expect(within(panel).getByTestId('measure-kept-rule').textContent).toContain('Stage is not one of Won, Lost');
        await waitFor(() => expect(within(panel).getByTestId('numbers-preview').textContent).toMatch(/Total\s*212,300/));
        expect((calls.find((c) => c.url.endsWith('/data/batch'))?.body as { reads: unknown[] }).reads).toEqual([{ id: 'total', kind: 'measures', measures: ['open_pipeline'] }]);
    });

    it('a condition on a related row reads the stored row by its id and finds others by a search over their name', async () => {
        const user = userEvent.setup();
        const customers = { id: 'tbl_cus001', key: 'customers', name: 'Customers', fields: [{ key: 'name', name: 'Name', type: 'text' }, { key: 'notes', name: 'Notes', type: 'text' }] };
        const orders = { ...ORDERS, fields: [...ORDERS.fields, { key: 'customer', name: 'Customer', type: 'relation', relation: { table: 'tbl_cus001' } }] };
        const mine = { ...REVENUE, where: [{ field: 'customer', op: 'eq', value: 'cus_999' }] };
        const calls = serve({ tables: [orders, customers], measures: [mine] }, (call) => {
            if (!call.url.endsWith('/data/batch')) return null;
            const reads = (call.body as { reads: Array<{ id: string; tableId?: string }> }).reads;
            if (reads[0]?.tableId !== 'tbl_cus001') return batchAnswer(call, {});
            return batchAnswer(call, { rows: [{ id: 'cus_001', name: 'Alpha' }], selected: [{ id: 'cus_999', name: 'Zeta' }] });
        });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        const value = await screen.findByRole('combobox', { name: 'Value of condition 1' }) as HTMLSelectElement;
        // The row past the first ones is there by its name, never "(no choice of this field)".
        await waitFor(() => expect(value.selectedOptions[0]?.textContent).toBe('Zeta'));
        const relationReads = () => calls.filter((c) => c.url.endsWith('/data/batch') && (c.body as { reads: Array<{ tableId?: string }> }).reads[0]?.tableId === 'tbl_cus001').map((c) => (c.body as { reads: unknown[] }).reads);
        expect(relationReads()[0]).toEqual([
            { id: 'rows', kind: 'records', tableId: 'tbl_cus001', fields: ['name'], limit: 200 },
            { id: 'selected', kind: 'records', tableId: 'tbl_cus001', fields: ['name'], filters: [{ field: 'id', op: 'eq', value: 'cus_999' }], limit: 1 },
        ]);
        await user.type(screen.getByRole('textbox', { name: 'Search Value of condition 1' }), 'zet');
        await waitFor(() => expect(relationReads().at(-1)?.[0]).toEqual({ id: 'rows', kind: 'records', tableId: 'tbl_cus001', fields: ['name'], limit: 200, filters: [{ field: 'name', op: 'search', value: 'zet' }] }));
    });

    it('a condition on a choice field offers its choices by label and keeps the key', async () => {
        const user = userEvent.setup();
        const deals = { id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'stage', name: 'Stage', type: 'select', options: [{ value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] }, { key: 'paid', name: 'Paid', type: 'bool' }] };
        const calls = serve({ tables: [deals] });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: 'Make the first measure' }));
        const panel = await screen.findByTestId('measure-detail');
        await user.type(within(panel).getByRole('textbox', { name: 'Name' }), 'Won');
        await user.click(within(panel).getByRole('button', { name: 'Add a condition' }));
        await user.selectOptions(within(panel).getByRole('combobox', { name: 'Field of condition 1' }), 'stage');
        const value = within(panel).getByRole('combobox', { name: 'Value of condition 1' });
        expect([...(value as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Pick a value', 'Won', 'Lost']);
        expect([...(within(panel).getByRole('combobox', { name: 'Comparison of condition 1' }) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['eq', 'neq', 'isNull', 'isNotNull']);
        await user.selectOptions(value, 'Won');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect((puts(calls)[0].model.measures as Array<{ where: unknown }>)[0].where).toEqual([{ field: 'stage', op: 'eq', value: 'won' }]);
    });

    it('removing a measure a screen shows names that screen first; confirmed, the save leaves it out', async () => {
        const user = userEvent.setup();
        const calls = serve({ tables: [ORDERS], measures: [REVENUE] });
        renderWithClient(<MeasuresView appId="app1" definition={DEFINITION} />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.click(await screen.findByRole('button', { name: 'Remove' }));
        const dialog = await screen.findByRole('dialog', { name: 'Remove the measure "Revenue"?' });
        expect(dialog.textContent).toContain('These screens show it and will show nothing in its place until you change them: Dashboard.');
        expect(puts(calls)).toHaveLength(0);
        await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0].model.measures).toBeUndefined();
    });

    it('a change keeps the measure\'s id, key and format; a save someone else beat is read and made again', async () => {
        const user = userEvent.setup();
        let first = true;
        const calls = serve({ tables: [ORDERS], measures: [{ ...REVENUE, format: { style: 'currency', currency: 'EUR' } }] }, (call) => {
            if (call.method === 'PUT' && first) { first = false; return jsonResponse({ error: 'newer', currentVersion: 5 }, 409); }
            return null;
        });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        const name = await screen.findByRole('textbox', { name: 'Name' });
        await user.clear(name);
        await user.type(name, 'Turnover');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(2));
        expect(puts(calls)[1].model.measures).toEqual([{ id: 'msr_000001', key: 'revenue', format: { style: 'currency', currency: 'EUR' }, name: 'Turnover', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on' }]);
    });

    it('a save the live app needs confirmed shows the server\'s lines, and is sent again with them', async () => {
        const user = userEvent.setup();
        const refusal = { error: 'ack', code: 'golive.needs_ack', goLive: { lines: [{ key: 'measure_visible:sales:measure:revenue', need: 'ack', text: 'The role Sales can now see the measure Revenue.' }] } };
        const calls = serve({ tables: [ORDERS], measures: [REVENUE] }, (call) => (call.method === 'PUT' && !(call.body as { goLiveAcks?: unknown }).goLiveAcks ? jsonResponse(refusal, 409) : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.type(await screen.findByRole('textbox', { name: 'Name' }), '!');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: 'Confirm this change?' });
        expect(dialog.textContent).toContain('The role Sales can now see the measure Revenue.');
        await user.click(within(dialog).getByRole('button', { name: 'Confirm and save' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(2));
        expect(puts(calls)[1].goLiveAcks).toEqual(['measure_visible:sales:measure:revenue']);
    });

    it('an app whose data is still on SQLite is told how to move it, not that someone else saved first', async () => {
        const user = userEvent.setup();
        const engine = { error: 'engine refused', code: 'engine_pg_required', details: { engine: 'sqlite', moveOnSave: true } };
        const calls = serve({ tables: [ORDERS], measures: [REVENUE] }, (call) => (call.method === 'PUT' ? jsonResponse(engine, 409) : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.type(await screen.findByRole('textbox', { name: 'Name' }), '!');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(screen.getByTestId('measure-detail').closest('[role="dialog"]')?.textContent).toContain('Move the data first: save the data model to move it.'));
        expect(puts(calls)).toHaveLength(1);
    });

    it('a measure a calculation reads cannot be removed; one with a saved variant takes the variant along', async () => {
        const user = userEvent.setup();
        const margin = { id: 'msr_000002', key: 'margin', name: 'Margin', calc: 'revenue * 0.3' };
        serve({ tables: [ORDERS], measures: [REVENUE, margin] });
        const { unmount } = renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        expect((await screen.findByTestId('measure-remove-blocked')).textContent).toContain('these calculations read it: Margin.');
        expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
        unmount();

        const ytd = { id: 'ds_1', name: 'Revenue YTD', descriptor: { kind: 'measures', measures: [{ measure: 'revenue', variant: { accumulate: 'ytd' } }], by: [{ date: 'ordered_on', level: 'month' }] } };
        const shown = { screens: [{ id: 'scr_3', name: 'Trends', sections: [{ id: 's', children: [{ id: 'k', type: 'chart', props: { data: { kind: 'dataset', datasetId: 'ds_1' } } }] }] }] };
        const calls = serve({ tables: [ORDERS], measures: [REVENUE] }, (call) => (call.url.endsWith('/datasets') && call.method === 'GET' ? jsonResponse({ datasets: [ytd] }) : null));
        renderWithClient(<MeasuresView appId="app1" definition={shown} />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await screen.findByTestId('variant-row');
        await user.click(screen.getByRole('button', { name: 'Remove' }));
        const dialog = await screen.findByRole('dialog', { name: 'Remove the measure "Revenue"?' });
        expect(dialog.textContent).toContain('until you change them: Trends.');
        expect(dialog.textContent).toContain('Its saved variants are removed with it: Revenue YTD.');
        await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/datasets/ds_1'))).toBe(true));
        expect(puts(calls)[0].model.measures).toBeUndefined();
    });
});

describe('a variant by hand', () => {
    it('a name another saved view has already is refused before saving', async () => {
        const user = userEvent.setup();
        serve({ tables: [ORDERS], measures: [REVENUE], calendar: { timeZone: 'Europe/Amsterdam' } }, (call) => (call.url.endsWith('/datasets') && call.method === 'GET'
            ? jsonResponse({ datasets: [{ id: 'ds_1', name: 'Share', descriptor: { kind: 'measures', measures: [{ measure: 'revenue', share: 'total' }] } }] })
            : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.click(await screen.findByRole('button', { name: 'Make a variant' }));
        const form = await screen.findByTestId('variant-form');
        await user.type(within(form).getByRole('textbox', { name: 'Name of the variant' }), ' share ');
        expect(within(form).getByTestId('variant-name-taken').textContent).toMatch(/already has this name/);
        expect((within(form).getByRole('button', { name: 'Save the variant' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('previews the change in % from a year earlier through the data batch, then saves it as a dataset', async () => {
        const user = userEvent.setup();
        const calls = serve({ tables: [ORDERS], measures: [REVENUE], calendar: { timeZone: 'Europe/Amsterdam' } }, (call) => {
            if (!call.url.endsWith('/data/batch')) return null;
            return jsonResponse({ results: [{ id: 'preview', ok: true, data: { columns: [{ key: 'ordered_on_month', kind: 'by' }, { key: 'revenue_py_change_pct', kind: 'measure', show: 'changePct' }], rows: [{ ordered_on_month: '2026-10', revenue_py_change_pct: 0.25 }] } }] });
        });
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await user.click(await screen.findByRole('button', { name: 'Make a variant' }));
        const form = await screen.findByTestId('variant-form');
        await user.type(within(form).getByRole('textbox', { name: 'Name of the variant' }), 'Revenue against last year');
        expect(within(form).getByRole('combobox', { name: 'Per month of' }).textContent).toBe('Ordered on');
        await waitFor(() => expect(within(form).getByTestId('numbers-preview').textContent).toMatch(/Oct 2026\s*25%/));
        const variantRead = (c: RecordedCall) => c.url.endsWith('/data/batch') && (c.body as { reads: Array<{ id?: string }> }).reads[0]?.id === 'preview';
        const read = (calls.find(variantRead)?.body as { reads: unknown[] }).reads[0];
        expect(read).toEqual({ id: 'preview', kind: 'measures', measures: [{ measure: 'revenue', variant: { compare: 'previousYear', as: 'changePct' } }], by: [{ date: 'ordered_on', level: 'month' }] });
        await user.click(within(form).getByRole('button', { name: 'Save the variant' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/datasets'))).toBe(true));
        expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/datasets'))?.body).toEqual({
            name: 'Revenue against last year', tableId: 'tbl_ord001',
            descriptor: { kind: 'measures', measures: [{ measure: 'revenue', variant: { compare: 'previousYear', as: 'changePct' } }], by: [{ date: 'ordered_on', level: 'month' }] },
        });
    });
});

describe('a builder by hand', () => {
    // The whole save is the owner's route (403); a builder's measure goes object by object.
    const asBuilderServe = (model: Record<string, unknown>, datasets: unknown[] = []) => serve(model, (call) => {
        if (call.url.endsWith('/schema') && call.method === 'PUT') return jsonResponse({ error: 'Only the owner.' }, 403);
        if (call.url.endsWith('/data-model/parts')) return call.method === 'GET' ? jsonResponse({ model, modelVersion: 4, parts: {}, role: 'builder' }) : jsonResponse({ version: 5 });
        return call.url.endsWith('/datasets') && call.method === 'GET' ? jsonResponse({ datasets }) : null;
    });
    const partSaves = (calls: RecordedCall[]) => calls.filter((c) => c.method === 'PUT' && c.url.endsWith('/data-model/parts')).map((c) => (c.body as { saves: Array<{ part: string; content: Record<string, unknown> }> }).saves);

    it('a new measure is saved as its own object, with the id and key the whole save would give it', async () => {
        const user = userEvent.setup();
        const calls = asBuilderServe({ tables: [ORDERS] });
        renderWithClient(asBuilder(<MeasuresView appId="app1" />));
        await user.click(await screen.findByRole('button', { name: 'Make the first measure' }));
        await user.type(within(await screen.findByTestId('measure-detail')).getByRole('textbox', { name: 'Name' }), 'Paid revenue');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(partSaves(calls)).toHaveLength(1));
        const [save] = partSaves(calls)[0];
        expect(save.content).toMatchObject({ key: 'paid_revenue', name: 'Paid revenue', table: 'orders' });
        expect(save.part).toBe(`model:measure:${String(save.content.id)}`);
        expect(String(save.content.id)).toMatch(/^msr_[0-9a-f]{6}$/);
    });

    it('the variants, a measure that has them and the calendar stay the owner\'s', async () => {
        const user = userEvent.setup();
        const ytd = { id: 'ds_1', name: 'Revenue YTD', descriptor: { kind: 'measures', measures: [{ measure: 'revenue', variant: { accumulate: 'ytd' } }] } };
        asBuilderServe({ tables: [ORDERS], measures: [REVENUE], calendar: { timeZone: 'UTC' } }, [ytd]);
        renderWithClient(asBuilder(<MeasuresView appId="app1" />));
        await user.click(await screen.findByRole('button', { name: /Revenue/ }));
        await screen.findByTestId('variant-row');
        expect(screen.queryByRole('button', { name: /Make a variant|Remove/ })).toBeNull();
        expect(screen.getByTestId('measure-remove-blocked').textContent).toBe('Only the owner of the app removes this measure: its saved variants go with it.');
        expect(screen.getByTestId('variants-section').textContent).toContain('The owner of the app makes, changes and removes the variants of a measure.');
        await user.click(screen.getByRole('button', { name: /Close/ }));
        await user.click(await screen.findByTestId('calendar-row'));
        const panel = await screen.findByTestId('calendar-panel');
        expect(panel.textContent).toContain('The owner of the app makes, changes and removes its calendar.');
        expect(within(panel).getByRole('textbox', { name: 'Time zone' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: /^(Save|Remove)$/ })).toBeNull();
    });
});

describe('the calendar by hand', () => {
    it('names the dates of the app that fall outside its years, and stops once the years cover them', async () => {
        const user = userEvent.setup();
        const calls = serve({ tables: [ORDERS], measures: [REVENUE], calendar: { timeZone: 'UTC', firstYear: 2000, lastYear: 2030 } }, (call) => (call.url.endsWith('/data/batch')
            ? batchAnswer(call, { span0: [{ first: '1985-03-01', last: '2026-11-20' }] })
            : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByTestId('calendar-row'));
        const panel = await screen.findByTestId('calendar-panel');
        const note = await within(panel).findByTestId('calendar-span');
        expect(note.textContent).toBe('The calendar covers 2000 to 2030, but these dates of the app reach outside it: Orders › Ordered on (1985 to 2026). A split by date shows the rows outside those years without a period: widen the years to include them.');
        const read = (calls.find((c) => c.url.endsWith('/data/batch'))?.body as { reads: unknown[] }).reads[0];
        expect(read).toEqual({ id: 'span0', kind: 'aggregate', tableId: 'tbl_ord001', aggregates: [{ fn: 'min', as: 'first', field: 'ordered_on' }, { fn: 'max', as: 'last', field: 'ordered_on' }] });
        const first = within(panel).getByRole('textbox', { name: 'First year' });
        await user.clear(first);
        await user.type(first, '1980');
        await waitFor(() => expect(within(panel).queryByTestId('calendar-span')).toBeNull());
    });

    it('makes a calendar with its fiscal year: what it makes of the year before saving, then the save', async () => {
        const user = userEvent.setup();
        const calls = serve({ tables: [ORDERS] });
        renderWithClient(<MeasuresView appId="app1" definition={{ format: { timeZone: 'UTC' } }} />);
        await user.click(await screen.findByRole('button', { name: 'Make the calendar' }));
        const panel = await screen.findByTestId('calendar-panel');
        const zone = within(panel).getByRole('textbox', { name: 'Time zone' });
        expect(zone).toHaveProperty('value', 'UTC');
        await user.clear(zone);
        await user.type(zone, 'Europe/Amsterdam');
        await user.selectOptions(within(panel).getByRole('combobox', { name: 'Fiscal year starts in' }), '7');
        expect(within(panel).getByTestId('calendar-preview').textContent).toContain('Quarter 1: July to September');
        await user.click(within(screen.getByRole('dialog', { name: 'Calendar' })).getByRole('button', { name: 'Make the calendar' }));
        // Another zone than the app's moves its days: confirmed first.
        const confirm = await screen.findByRole('dialog', { name: 'Change the time zone?' });
        expect(confirm.textContent).toContain('The app now counts its days in UTC.');
        expect(puts(calls)).toHaveLength(0);
        await user.click(within(confirm).getByRole('button', { name: 'Make the calendar' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0].model.calendar).toEqual({ timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 7 });
    });

    it('a change of the zone is confirmed first and then sent with its confirmation; the app\'s settings stay as they are', async () => {
        const user = userEvent.setup();
        const refusal = { error: 'zone', code: 'golive.needs_ack', goLive: { lines: [{ key: 'calendar.timeZone', need: 'ack', text: 'The zone moves.' }], missingAcks: ['calendar.timeZone'] } };
        const calls = serve({ tables: [ORDERS], calendar: { timeZone: 'UTC' } }, (call) => (call.method === 'PUT' && !(call.body as { goLiveAcks?: unknown }).goLiveAcks ? jsonResponse(refusal, 409) : null));
        renderWithClient(<MeasuresView appId="app1" />);
        await user.click(await screen.findByTestId('calendar-row'));
        const zone = within(await screen.findByTestId('calendar-panel')).getByRole('textbox', { name: 'Time zone' });
        await user.clear(zone);
        await user.type(zone, 'Europe/Amsterdam');
        await user.click(screen.getByRole('button', { name: 'Save' }));
        const dialog = await screen.findByRole('dialog', { name: 'Change the time zone?' });
        expect(dialog.textContent).toContain('counted as a day in Europe/Amsterdam');
        await user.click(within(dialog).getByRole('button', { name: 'Change the time zone' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(2));
        expect(puts(calls)[1].goLiveAcks).toEqual(['calendar.timeZone']);
        expect(puts(calls)[1].model).toEqual({ tables: [ORDERS], calendar: { timeZone: 'Europe/Amsterdam' } });
    });

    it('removing the calendar names the screens that compare periods with it', async () => {
        const user = userEvent.setup();
        const compare = { screens: [{ id: 'scr_9', name: 'Trends', sections: [{ id: 's', children: [{ id: 'k', type: 'stat', props: { data: { kind: 'measures', measures: [{ measure: 'revenue', variant: { compare: 'previousYear' } }] } } }] }] }] };
        serve({ tables: [ORDERS], measures: [REVENUE], calendar: { timeZone: 'UTC' } });
        renderWithClient(<MeasuresView appId="app1" definition={compare} />);
        await user.click(await screen.findByTestId('calendar-row'));
        await user.click(await screen.findByRole('button', { name: 'Remove' }));
        const dialog = await screen.findByRole('dialog', { name: 'Remove the calendar?' });
        expect(dialog.textContent).toContain('until you change them: Trends.');
    });
});
