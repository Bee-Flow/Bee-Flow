import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ActivityItem, ActivityPage, ActivityQuery, HeldWait } from '@/api/studioWarehouseActivity';
import { renderWithClient } from '@/test/render';
import { LIST, modelApi } from '../models/modelTables.testkit';
import ActivityView from './ActivityView';
import { patternText } from './activityText';

/**
 * Activity: what waits on top (held rows with their numbers, pattern, examples and figures; quarantine;
 * a failed source), the runs as sentences, the filters that ask the server again, older runs a page at
 * a time, and "Let them through" through the existing decision of held rows.
 */

const ITEM = (over: Partial<ActivityItem> = {}): ActivityItem => ({
    id: '10', kind: 'load', outcome: 'done', at: '2026-12-12T10:40:00Z', tableId: 'tbl_pay', table: 'Payments', sourceId: 'src_bank', source: 'Bank feed',
    trigger: 'schedule', rows: 3, inserted: 2, updated: 1, deleted: 0, rejected: 1, durationMs: 4000, waiting: false, problem: null, headline: null, ...over,
});

const HELD: HeldWait = {
    kind: 'held', tableId: 'tbl_inv', table: 'Invoices', since: '2026-12-12T10:40:00Z', jobId: '9', problem: null,
    detail: {
        counts: { rowsLive: 8412, rowsNext: 3112, changed: 0, added: 6, removed: 5306 },
        patterns: [{ kind: 'not_null', n: 120, field: 'Customer number' }],
        examples: { columns: [{ key: 'invoice_no', name: 'Invoice no.' }], rows: [{ invoice_no: '2026-0001' }, { invoice_no: '2026-0002' }] },
        examplesHidden: false, measures: ['Revenue'], screens: ['Overview'],
    },
};

const PAGE = (over: Partial<ActivityPage> = {}): ActivityPage => ({
    waiting: [
        HELD,
        { kind: 'quarantine', tableId: 'tbl_pay', table: 'Payments', sourceId: 'src_bank', since: null, total: 17, patterns: [{ kind: 'quarantine', n: 17, field: 'Amount', code: 'not_number', reason: 'not a number' }], examples: null, examplesHidden: true },
        { kind: 'failed', tableId: 'tbl_crm', table: 'Companies', since: null, jobId: '7', runKind: 'load', sourceId: 'src_crm', source: 'CRM', headline: 'sign_in', problem: { reason: 'access_denied', key: 'studio_warehouse.problem.access_denied', values: {}, text: 'The source refused access.' } },
    ],
    items: [
        ITEM(),
        ITEM({ id: '9', kind: 'refresh', outcome: 'held', tableId: 'tbl_inv', table: 'Invoices', sourceId: null, source: null, waiting: true, rows: 3112, inserted: 3112, updated: 0, rejected: 0 }),
    ],
    next: '9',
    lastRunAt: '2026-12-12T10:40:00Z',
    ...over,
});

function setup(pages: Record<string, ActivityPage> = {}) {
    const activity = vi.fn(async (_app: string, q: ActivityQuery) => pages[q.before ?? ''] ?? PAGE());
    const models = modelApi(LIST());
    const onOpen = vi.fn();
    renderWithClient(
        <ActivityView appId="app-1" tables={[{ id: 'tbl_inv', name: 'Invoices' }, { id: 'tbl_pay', name: 'Payments' }]} back={<span>back</span>}
            onOpen={onOpen} api={{ activity }} modelsApi={models} />,
    );
    return { activity, models, onOpen };
}

describe('ActivityView', () => {
    it('puts what waits on top: held rows with their numbers, pattern, examples and figures, quarantine, a failed source', async () => {
        setup();
        const waits = await screen.findAllByTestId('activity-wait');
        expect(waits.map((w) => w.getAttribute('data-kind'))).toEqual(['held', 'quarantine', 'failed']);
        const held = within(waits[0]);
        expect(held.getByText('Invoices: new rows are waiting for you')).toBeInTheDocument();
        expect(held.getByText('5306 rows disappear')).toBeInTheDocument();
        expect(held.getByText('120 rows have an empty Customer number.')).toBeInTheDocument();
        expect(held.getByText('2026-0001')).toBeInTheDocument();
        expect(held.getByText('Measures: Revenue')).toBeInTheDocument();
        const quarantine = within(waits[1]);
        expect(quarantine.getByText('17 rows have a value in Amount that is not a number.')).toBeInTheDocument();
        expect(quarantine.getByTestId('examples-hidden')).toBeInTheDocument();
        expect(within(waits[2]).getByText('The sign-in to CRM no longer works.')).toBeInTheDocument();
    });

    it('lists the runs as sentences and pages to older runs', async () => {
        const user = userEvent.setup();
        const { activity } = setup({ '9': PAGE({ waiting: null, items: [ITEM({ id: '4', outcome: 'failed', headline: 'formula', kind: 'refresh', table: 'Invoices', source: null, sourceId: null })], next: null }) });
        const runs = await screen.findByTestId('activity-runs');
        expect(within(runs).getByText('Bank feed loaded into Payments.')).toBeInTheDocument();
        expect(within(runs).getByText('3 rows · 2 new · 1 changed · 1 in quarantine · 4 s')).toBeInTheDocument();
        expect(within(runs).getByText('New rows of Invoices are held and wait for you.')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Show older runs' }));
        expect(await within(runs).findByText('A step of Invoices no longer works, for example a formula or a column it uses.')).toBeInTheDocument();
        expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ before: '9' }));
        expect(screen.queryByRole('button', { name: 'Show older runs' })).not.toBeInTheDocument();
    });

    it('asks again with the filters: a table, a kind, only problems', async () => {
        const user = userEvent.setup();
        const { activity } = setup();
        await screen.findByTestId('activity-runs');
        await user.selectOptions(screen.getByLabelText('Table'), 'tbl_inv');
        await waitFor(() => expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ tableId: 'tbl_inv' })));
        await user.selectOptions(screen.getByLabelText('What'), 'held');
        await waitFor(() => expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ tableId: 'tbl_inv', kind: 'held' })));
        await user.click(screen.getByLabelText('Only problems'));
        await waitFor(() => expect(activity).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ problems: true, kind: 'held' })));
    });

    it('lets held rows through by the existing decision, and opens a failed source', async () => {
        const user = userEvent.setup();
        const { models, onOpen } = setup();
        const held = await screen.findByTestId('held-wait');
        await user.click(within(held).getByRole('button', { name: 'Let them through' }));
        await waitFor(() => expect(models.decideHeld).toHaveBeenCalledWith('app-1', 'tbl_inv', 'approve'));
        const failed = screen.getAllByTestId('activity-wait')[2];
        await user.click(within(failed).getByRole('button', { name: 'Open' }));
        expect(onOpen).toHaveBeenCalledWith('src_crm');
    });

    it('says nothing waits, with the time of the last run', async () => {
        setup({ '': PAGE({ waiting: [], items: [] , next: null }) });
        expect(await screen.findByText(/^Nothing needs you\. Last run .+, all fine\.$/)).toBeInTheDocument();
        expect(screen.getByText('No runs yet.')).toBeInTheDocument();
    });

    it('words each pattern of a failing check', () => {
        const t = (_k: string, en: string, v: Record<string, string | number> = {}) => en.replace(/\{(\w+)\}/g, (_a, k: string) => String(v[k] ?? ''));
        expect(patternText({ kind: 'unique', n: 6, field: 'Invoice no.' }, t)).toBe('Invoice no. is no longer unique: 6 rows share their value with another row.');
        expect(patternText({ kind: 'row_count', n: 3112, min: 7000, max: 10000 }, t)).toBe('The new table would have 3112 rows; the check wants between 7000 and 10000.');
        expect(patternText({ kind: 'relationship', n: 4, field: 'Customer no.', table: 'Customers' }, t)).toBe('4 rows have a value in Customer no. that is not in Customers.');
    });
});
