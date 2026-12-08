// The table designer's derived fields: compact rule cards edited through onChange, and the
// backfill of the stored rows after a save that changed the rules (network seam).
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import DerivedFieldsSection from './DerivedFieldsSection';
import { deriveOf } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import type { ModelTable } from '../tablesManagerModel';

const RULES: DeriveRule[] = [
    { id: 'dr_one111', kind: 'keywords', from: 'description', target: 'category', cases: [{ value: 'bike', patterns: ['BIKE'] }] },
    { id: 'dr_two222', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] },
];
const TABLE: ModelTable = {
    id: 'tbl_prices', key: 'prices', name: 'Prices', derive: RULES,
    fields: [
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_c', key: 'category', name: 'Category', type: 'text' },
        { id: 'fld_g', key: 'speeds', name: 'Speeds', type: 'number' },
    ],
};

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function show(props: Partial<Parameters<typeof DerivedFieldsSection>[0]> = {}) {
    const onChange = vi.fn();
    const onSplit = vi.fn();
    render(withQueryClient(
        <DerivedFieldsSection table={TABLE} onChange={onChange} onSplit={onSplit} appId="app1" isSaved savedTable={TABLE} offerBackfill={false} {...props} />,
    ));
    return { onChange, onSplit };
}

describe('DerivedFieldsSection', () => {
    it('lists the rules as one line each, and moves and removes them', async () => {
        stubRecordingFetch(() => jsonResponse({ job: null }));
        const user = userEvent.setup();
        const { onChange, onSplit } = show();
        expect(screen.getByText('category ← keywords from description')).toBeTruthy();
        expect(screen.getByText('speeds ← pattern from description')).toBeTruthy();

        await user.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
        expect(deriveOf(onChange.mock.calls[0][0]).map((r) => r.id)).toEqual(['dr_two222', 'dr_one111']);
        await user.click(screen.getAllByRole('button', { name: 'Remove this rule' })[1]);
        expect(deriveOf(onChange.mock.calls[1][0]).map((r) => r.id)).toEqual(['dr_one111']);
        await user.click(screen.getByRole('button', { name: 'Split a column…' }));
        expect(onSplit).toHaveBeenCalledOnce();
    });

    it('removing the last rule removes the key, so the table is as it was', async () => {
        stubRecordingFetch(() => jsonResponse({ job: null }));
        const user = userEvent.setup();
        const { onChange } = show({ table: { ...TABLE, derive: [RULES[0]] } });
        await user.click(screen.getByRole('button', { name: 'Remove this rule' }));
        expect('derive' in onChange.mock.calls[0][0]).toBe(false);
    });

    it('edits a rule in place and says what it still needs', async () => {
        stubRecordingFetch(() => jsonResponse({ job: null }));
        const user = userEvent.setup();
        const { onChange } = show({ table: { ...TABLE, derive: [{ ...RULES[1], patterns: [] }] } });
        await user.click(screen.getByRole('button', { name: /speeds ← pattern from description/ }));
        expect(screen.getByText('Add at least one pattern.')).toBeTruthy();
        await user.type(screen.getByLabelText(/Patterns, one per line/), 'x');
        expect(deriveOf(onChange.mock.calls.at(-1)?.[0])[0].patterns).toEqual(['x']);
    });

    it('after a save that changed the rules, applies them to the stored rows and follows the job until it is done', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
        let job: Record<string, unknown> | null = null;
        const calls = stubRecordingFetch((call) => {
            if (call.method === 'GET') return jsonResponse({ job });
            if ((call.body as { dryRun?: boolean }).dryRun) return jsonResponse({ dryRun: true, rows: 100000, total: 250000, wouldChange: 3, sample: [], errors: 0 });
            job = { jobId: 'j1', status: 'running', rows: 250000, done: 0, changed: 0, errors: 0 };
            return jsonResponse({ jobId: 'j1', status: 'running' }, 202);
        });
        show({ offerBackfill: true });
        const n = (v: number) => v.toLocaleString();
        await user.click(await screen.findByRole('button', { name: `Apply to the ${n(250000)} existing rows` }));
        expect(calls.find((c) => c.method === 'POST' && !(c.body as { dryRun?: boolean }).dryRun)?.url).toContain('/api/studio-apps/app1/data/tables/tbl_prices/derive/run');
        expect(await screen.findByText(`Filling the stored rows: 0 of ${n(250000)}`)).toBeTruthy();

        job = { jobId: 'j1', status: 'done', rows: 250000, done: 250000, changed: 1200, errors: 0 };
        await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
        expect(await screen.findByText(`The stored rows are filled: ${n(1200)} of ${n(250000)} changed.`)).toBeTruthy();

        const reads = calls.filter((c) => c.method === 'GET').length;
        await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
        expect(calls.filter((c) => c.method === 'GET').length).toBe(reads);
    });

    it('shows a job that was interrupted, without offering anything on an unchanged table', async () => {
        stubRecordingFetch(() => jsonResponse({ job: { jobId: 'j0', status: 'interrupted', rows: 1000, done: 400, changed: 10, errors: 0 } }));
        show();
        expect(await screen.findByText(`Stopped after 400 of ${(1000).toLocaleString()} rows. Start it again to finish.`)).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Apply to the/ })).toBeNull();
    });
});
