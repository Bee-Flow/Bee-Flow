import { act, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { ModelPlan, ModelPlanApi } from '@/api/studioWarehouseModelPlan';
import { modelProposalFromToolCall, publishModelProposal, resetModelProposals, useModelProposals } from '@/hooks/appBuilderStream/modelProposals';
import type { ModelProposal } from '@/hooks/appBuilderStream/modelProposals';
import { TABLE } from './modelTables.testkit';
import { draftOfPlan, inputOfDraft, inputOfProposal, thingLine } from './makeModelModel';
import MakeModelPanel from './MakeModelPanel';
import ModelProposalCard from './ModelProposalCard';

/**
 * "Make this a model": the draft drafted from the plan the server found, the request the panel sends
 * after the person unticks or renames a thing, and the assistant's proposal as a card whose Apply goes
 * through the same route.
 */

const t = (_k: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));
const SALES = TABLE({
    id: 'tbl_mod050', name: 'Sales export',
    fields: [
        { key: 'order_no', name: 'Order no.', type: 'text' }, { key: 'line_no', name: 'Line', type: 'number' },
        { key: 'customer_no', name: 'Customer no.', type: 'text' }, { key: 'customer_name', name: 'Customer name', type: 'text' },
        { key: 'region', name: 'Region', type: 'text' }, { key: 'product_code', name: 'Product code', type: 'text' },
        { key: 'product_name', name: 'Product name', type: 'text' }, { key: 'order_date', name: 'Order date', type: 'date' },
        { key: 'amount', name: 'Amount', type: 'number' },
    ],
});
const THING = { rule: 'newest' as const, order: 'order_date', collapsed: 0, unknownRows: 0, disagree: 0, disagreeColumns: [] };
const PLAN: ModelPlan = {
    errors: [], rows: 120, capped: false, cap: 0,
    grain: { fields: ['order_no', 'line_no'] },
    things: [
        { ...THING, key: 'customer_no', name: 'Customer', columns: ['customer_name', 'region'], unknown: 'Unknown customer', values: 40, newRows: 41, collapsed: 76, unknownRows: 4, disagree: 1, disagreeColumns: [{ key: 'region', disagree: 1 }] },
        { ...THING, key: 'product_code', name: 'Product', columns: ['product_name'], unknown: 'Unknown product', values: 10, newRows: 11, collapsed: 110 },
    ],
    notThings: [{ column: 'order_no', values: 60, within: null }],
    facts: ['order_no', 'line_no', 'order_date', 'amount'],
    date: { field: 'order_date', days: 60, calendar: true },
};
const MADE = { tableId: 'tbl_mod050', things: [{ tableId: 'tbl_a', key: 'customer_no', name: 'Clients', jobId: '1' }], originalJobId: '2' };
const fakeApi = (plan: ModelPlan = PLAN) => ({
    shape: vi.fn<ModelPlanApi['shape']>(async () => plan),
    makeModel: vi.fn<ModelPlanApi['makeModel']>(async () => MADE),
    keyMapPreview: vi.fn<ModelPlanApi['keyMapPreview']>(),
    keyMap: vi.fn<ModelPlanApi['keyMap']>(),
});

describe('makeModelModel', () => {
    it('ticks every thing the plan found and sends only the ticked ones, with the grain', () => {
        const d = draftOfPlan(PLAN, t);
        expect(d.grain).toBe(true);
        expect(d.things.map((x) => [x.key, x.take, x.unknown])).toEqual([['customer_no', true, 'Unknown (Customer)'], ['product_code', true, 'Unknown (Product)']]);
        const product = { ...d, things: d.things.map((x) => (x.key === 'customer_no' ? { ...x, take: false } : x)) };
        expect(inputOfDraft(product, PLAN)).toEqual({ things: [{ key: 'product_code', name: 'Product', columns: ['product_name'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Product)' }], grain: ['order_no', 'line_no'] });
        expect(inputOfDraft({ ...d, grain: false }, PLAN, true)).toMatchObject({ confirm: true });
        expect(inputOfDraft({ ...d, grain: false }, PLAN)).not.toHaveProperty('grain');
        expect(inputOfDraft({ ...d, things: d.things.map((x) => ({ ...x, take: false })) }, PLAN)).toBeNull();
        expect(inputOfDraft({ ...d, things: d.things.map((x) => ({ ...x, name: ' ' })) }, PLAN)).toBeNull();
        // The most common value needs no order.
        expect(inputOfDraft({ ...d, things: [{ ...d.things[1], rule: 'common' }] }, PLAN)?.things[0]).not.toHaveProperty('order');
        expect(thingLine(PLAN.things[0], SALES.fields, t)).toBe('Customer by Customer no.: Customer name, Region');
        expect(thingLine({ ...PLAN.things[1], columns: [] }, SALES.fields, t)).toBe('Product by Product code');
    });
});

describe('MakeModelPanel', () => {
    it('shows what it found, in counts and column names, and makes only what stays ticked, under the name given', async () => {
        const api = fakeApi();
        const onClose = vi.fn();
        renderWithClient(<MakeModelPanel appId="app-1" table={SALES} api={api} onClose={onClose} />);
        await screen.findByText('Order no. and Line is unique: every refresh checks it');
        expect(api.shape).toHaveBeenCalledWith('app-1', 'tbl_mod050');
        expect(screen.getByText('Order date on the calendar (60 days)')).toBeInTheDocument();
        expect(screen.getByText('1 of Customer with more than one value: take')).toBeInTheDocument();
        expect(screen.getByText('4 rows without Customer no. stay, under')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('checkbox', { name: /^Product by Product code/ }));
        const name = screen.getByLabelText('Name of the table of Customer no.');
        await userEvent.clear(name);
        await userEvent.type(name, 'Clients');
        await userEvent.click(screen.getByRole('button', { name: 'Make the model' }));
        await waitFor(() => expect(api.makeModel).toHaveBeenCalledTimes(1));
        expect(api.makeModel).toHaveBeenCalledWith('app-1', 'tbl_mod050', {
            things: [{ key: 'customer_no', name: 'Clients', columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown (Customer)' }],
            grain: ['order_no', 'line_no'],
        });
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('says so when nothing repeats, and offers nothing to make', async () => {
        const api = fakeApi({ ...PLAN, things: [], grain: null });
        renderWithClient(<MakeModelPanel appId="app-1" table={SALES} api={api} onClose={vi.fn()} />);
        await screen.findByText('No group of columns repeats in this table: it already is one kind of row.');
        expect(screen.getByRole('button', { name: 'Make the model' })).toBeDisabled();
    });
});

const RESULT = JSON.stringify({
    proposal: {
        tableId: 'tbl_mod050', grain: ['order_no', 'line_no'],
        things: [{ key: 'customer_no', name: 'Customer', columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown customer' }, { key: 'bad', name: 'Bad', rule: 'loudest' }],
        counts: [{ key: 'customer_no', rows: 41, disagree: 1, unknownRows: 4 }],
    },
    note: 'Nothing is saved.',
});

describe('a model the assistant proposed', () => {
    afterEach(() => resetModelProposals());

    it('is read from a successful app_propose_model call only, and drops what it cannot use', () => {
        const p = modelProposalFromToolCall({ name: 'app_propose_model', ok: true, result: RESULT }, 7);
        expect(p).toEqual({
            tableId: 'tbl_mod050', grain: ['order_no', 'line_no'], at: 7,
            things: [{ key: 'customer_no', name: 'Customer', columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown customer' }],
            counts: [{ key: 'customer_no', rows: 41, disagree: 1, unknownRows: 4 }],
        });
        expect(modelProposalFromToolCall({ name: 'app_model_shape', ok: true, result: RESULT })).toBeNull();
        expect(modelProposalFromToolCall({ name: 'app_propose_model', ok: false, result: RESULT })).toBeNull();
        expect(modelProposalFromToolCall({ name: 'app_propose_model', ok: true, result: JSON.stringify({ proposal: { tableId: 'x', things: [] } }) })).toBeNull();
    });

    it('applies through the same route as the panel, and is gone once applied', async () => {
        const p = modelProposalFromToolCall({ name: 'app_propose_model', ok: true, result: RESULT }) as ModelProposal;
        act(() => publishModelProposal(p));
        const kept = renderHook(() => useModelProposals('tbl_mod050'));
        expect(kept.result.current).toHaveLength(1);
        const api = fakeApi();
        renderWithClient(<ModelProposalCard appId="app-1" proposal={p} tableName="Sales export" fields={SALES.fields} api={api} />);
        expect(screen.getByText('Customer by Customer no.: Customer name, Region')).toBeInTheDocument();
        expect(screen.getByText('41 rows; 4 rows without a key stay under Unknown')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
        await waitFor(() => expect(api.makeModel).toHaveBeenCalledWith('app-1', 'tbl_mod050', inputOfProposal(p)));
        expect(inputOfProposal(p)).toEqual({ things: [{ key: 'customer_no', name: 'Customer', columns: ['customer_name', 'region'], rule: 'newest', order: 'order_date', unknown: 'Unknown customer' }], grain: ['order_no', 'line_no'] });
        await waitFor(() => expect(kept.result.current).toHaveLength(0));
    });

    it('is forgotten by Dismiss, without a request', async () => {
        const p = modelProposalFromToolCall({ name: 'app_propose_model', ok: true, result: RESULT }) as ModelProposal;
        act(() => publishModelProposal(p));
        const kept = renderHook(() => useModelProposals('tbl_mod050'));
        const api = fakeApi();
        renderWithClient(<ModelProposalCard appId="app-1" proposal={p} tableName="Sales export" fields={SALES.fields} api={api} />);
        await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(kept.result.current).toHaveLength(0);
        expect(api.makeModel).not.toHaveBeenCalled();
    });
});
