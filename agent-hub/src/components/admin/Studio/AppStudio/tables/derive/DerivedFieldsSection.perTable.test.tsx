// The backfill offer belongs to one table: after applying the rules of one table, another
// table whose rules changed in the same save still offers its own run, and an error from the
// first start is not shown under the second.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import DerivedFieldsSection from './DerivedFieldsSection';
import type { ModelTable } from '../tablesManagerModel';

const tableOf = (id: string): ModelTable => ({
    id, key: id, name: id,
    derive: [{ id: `dr_${id}`, kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] }],
    fields: [
        { id: 'fld_d', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_g', key: 'speeds', name: 'Speeds', type: 'number' },
    ],
});

afterEach(() => { vi.unstubAllGlobals(); });

const section = (table: ModelTable) => (
    <DerivedFieldsSection table={table} onChange={vi.fn()} onSplit={null} appId="app1" isSaved savedTable={table} offerBackfill />
);

describe('DerivedFieldsSection backfill per table', () => {
    it('offers the run again on the next table after one was started', async () => {
        stubRecordingFetch((call) => {
            if (call.method === 'GET') return jsonResponse({ job: null });
            if ((call.body as { dryRun?: boolean }).dryRun) return jsonResponse({ dryRun: true, rows: 10, total: 10, wouldChange: 1, sample: [], errors: 0 });
            if (call.url.includes('tbl_one')) return jsonResponse({ error: 'A run for this table is going on.', code: 'derive_busy' }, 409);
            return jsonResponse({ jobId: 'j2', status: 'running' }, 202);
        });
        const user = userEvent.setup();
        const client = testQueryClient();
        const { rerender } = render(withQueryClient(section(tableOf('tbl_one')), client));
        await user.click(await screen.findByRole('button', { name: 'Apply to the 10 existing rows' }));
        expect(await screen.findByRole('alert')).toBeTruthy();

        rerender(withQueryClient(section(tableOf('tbl_two')), client));
        expect(await screen.findByRole('button', { name: 'Apply to the 10 existing rows' })).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a started run on one table does not hide the offer of the next', async () => {
        stubRecordingFetch((call) => {
            if (call.method === 'GET') return jsonResponse({ job: null });
            if ((call.body as { dryRun?: boolean }).dryRun) return jsonResponse({ dryRun: true, rows: 10, total: 10, wouldChange: 1, sample: [], errors: 0 });
            return jsonResponse({ jobId: 'j1', status: 'running' }, 202);
        });
        const user = userEvent.setup();
        const client = testQueryClient();
        const { rerender } = render(withQueryClient(section(tableOf('tbl_one')), client));
        await user.click(await screen.findByRole('button', { name: 'Apply to the 10 existing rows' }));
        await vi.waitFor(() => expect(screen.queryByRole('button', { name: /Apply to the/ })).toBeNull());

        rerender(withQueryClient(section(tableOf('tbl_two')), client));
        expect(await screen.findByRole('button', { name: 'Apply to the 10 existing rows' })).toBeTruthy();
    });
});
