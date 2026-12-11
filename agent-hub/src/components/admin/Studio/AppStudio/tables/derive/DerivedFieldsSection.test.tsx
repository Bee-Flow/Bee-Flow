// The table designer's derived fields: compact rule cards edited through onChange, and the
// backfill of the stored rows after a save that changed the rules (network seam).
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import { asBuilder } from '../../collab/buildRights.testkit';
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
        expect(screen.getByText('Category: chosen by the words in Description')).toBeTruthy();
        expect(screen.getByText('Speeds: found in Description')).toBeTruthy();

        await user.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
        expect(deriveOf(onChange.mock.calls[0][0]).map((r) => r.id)).toEqual(['dr_two222', 'dr_one111']);
        await user.click(screen.getAllByRole('button', { name: 'Remove this rule' })[1]);
        expect(deriveOf(onChange.mock.calls[1][0]).map((r) => r.id)).toEqual(['dr_one111']);
        await user.click(screen.getByRole('button', { name: 'Split a column…' }));
        expect(onSplit).toHaveBeenCalledOnce();
    });

    it('a builder edits the rules, but the split and the filling of the stored rows are the owner\'s: no button, no request, one line', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ job: null, pending: { rulesChanged: true } }));
        render(withQueryClient(asBuilder(
            <DerivedFieldsSection table={TABLE} onChange={vi.fn()} onSplit={vi.fn()} appId="app1" isSaved savedTable={TABLE} offerBackfill />,
        )));
        expect(screen.getAllByRole('button', { name: 'Remove this rule' })).toHaveLength(2);
        expect(screen.queryByRole('button', { name: 'Split a column…' })).toBeNull();
        expect(screen.getByRole('note')).toHaveTextContent('The owner of the app splits a column into new fields and fills the stored rows with the rules.');
        await act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });
        expect(screen.queryByTestId('derive-backfill')).toBeNull();
        expect(calls.filter((c) => c.url.includes('/derive/'))).toEqual([]);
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
        await user.click(screen.getByRole('button', { name: /Speeds: found in Description/ }));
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
            if (call.url.endsWith('/data/query')) return jsonResponse({ rows: [{ n: 250000 }] });
            job = { jobId: 'j1', status: 'running', rows: 250000, done: 0, changed: 0, errors: 0 };
            return jsonResponse({ jobId: 'j1', status: 'running' }, 202);
        });
        show({ offerBackfill: true });
        const n = (v: number) => v.toLocaleString();
        await user.click(await screen.findByRole('button', { name: `Apply to the ${n(250000)} existing rows` }));
        expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/derive/run'))?.body).toEqual({ dryRun: false });
        expect(calls.find((c) => c.url.endsWith('/data/query'))?.body).toEqual({ tableId: 'tbl_prices', aggregate: { aggregates: [{ fn: 'count', as: 'n' }] } });
        expect(await screen.findByText(`Filling the stored rows: 0 of ${n(250000)}`)).toBeTruthy();

        job = { jobId: 'j1', status: 'done', rows: 250000, done: 250000, changed: 1200, errors: 0 };
        await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
        expect(await screen.findByText(`The stored rows are filled: ${n(1200)} of ${n(250000)} changed.`)).toBeTruthy();

        const reads = calls.filter((c) => c.method === 'GET').length;
        await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
        expect(calls.filter((c) => c.method === 'GET').length).toBe(reads);
    });

    it('after a reload, the rules the stored rows were not filled with yet still offer the run (the server keeps that)', async () => {
        stubRecordingFetch((call) => {
            if (call.url.endsWith('/data/query')) return jsonResponse({ rows: [{ n: 40 }] });
            return jsonResponse({ job: { jobId: 'j0', status: 'done', rows: 40, done: 40, changed: 40, errors: 0 }, pending: { rulesChanged: true, stale: false } });
        });
        show();
        expect(await screen.findByRole('button', { name: 'Apply to the 40 existing rows' })).toBeTruthy();
        expect(screen.getByText(/The rules changed after the stored rows were last filled/)).toBeTruthy();
    });

    it('rows a save could not work out are offered to fill again', async () => {
        stubRecordingFetch((call) => {
            if (call.url.endsWith('/data/query')) return jsonResponse({ rows: [{ n: 40 }] });
            return jsonResponse({ job: null, pending: { rulesChanged: false, stale: true } });
        });
        show();
        expect(await screen.findByText(/Some rows could not be worked out when they were saved/)).toBeTruthy();
        expect(await screen.findByRole('button', { name: 'Apply to the 40 existing rows' })).toBeTruthy();
    });

    it('lists the rules that fill a details table under its name', async () => {
        stubRecordingFetch(() => jsonResponse({ job: null, pending: { rulesChanged: false, stale: false } }));
        const details: ModelTable = {
            id: 'tbl_specs', key: 'specs', name: 'Price specs',
            fields: [{ id: 'fld_l', key: 'prices', type: 'relation', unique: true, relation: { table: 'tbl_prices', onDelete: 'cascade' } }, { id: 'fld_m', key: 'maker', name: 'Maker', type: 'text' }],
        };
        const set = { id: 'ds_abc123', destination: { kind: 'details', table: 'tbl_specs', link: 'fld_l' }, rules: [{ id: 'dr_mk0001', kind: 'keywords', from: 'description', target: 'maker', cases: [{ value: 'TORVEL', patterns: ['TORVEL'] }] }] };
        const user = userEvent.setup();
        const { onChange } = show({ table: { ...TABLE, deriveDetails: [set] }, tables: [TABLE, details] });
        expect(screen.getByText('Into the table Price specs')).toBeTruthy();
        expect(screen.getByText('Maker: chosen by the words in Description')).toBeTruthy();
        await user.click(screen.getAllByRole('button', { name: 'Remove this rule' }).at(-1) as HTMLElement);
        expect('deriveDetails' in onChange.mock.calls[0][0]).toBe(false);
    });

    it('shows a job that was interrupted, without offering anything on an unchanged table', async () => {
        stubRecordingFetch(() => jsonResponse({ job: { jobId: 'j0', status: 'interrupted', rows: 1000, done: 400, changed: 10, errors: 0 } }));
        show();
        expect(await screen.findByText(`Stopped after 400 of ${(1000).toLocaleString()} rows. Start it again to finish.`)).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Apply to the/ })).toBeNull();
    });

    it('a failed job says in which step it stopped', async () => {
        stubRecordingFetch(() => jsonResponse({ job: { jobId: 'j0', status: 'failed', rows: 3000, done: 1000, changed: 1000, errors: 0, failedStep: 'write' } }));
        show();
        expect(await screen.findByText(/stopped while writing the changed rows into the table/)).toBeTruthy();
    });
});
