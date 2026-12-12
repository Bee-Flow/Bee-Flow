// After a save that changed a table's rules, the stored rows are filled at once: the run starts
// by itself for every such table (the server says what is still not filled after a reload). A
// run that could not start leaves the offer to start it by hand.
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { withQueryClient } from '@/test/queryWrapper';
import { asBuilder } from '../../collab/buildRights.testkit';
import { useDeriveWiring } from './useDeriveWiring';
import type { ModelTable } from '../tablesManagerModel';

const RULE = { id: 'dr_speed01', kind: 'regex' as const, from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] };
const table = (id: string, withRules: boolean): ModelTable => ({ id, key: id, fields: [], ...(withRules ? { derive: [RULE] } : {}) });

afterEach(() => { vi.unstubAllGlobals(); });

function wire(saved: ModelTable[], draft: ModelTable[], who: (ui: ReactNode) => ReactNode = (ui) => ui) {
    const save = vi.fn(async () => true);
    const data = { model: { modelVersion: 1, tables: saved, roles: [], roleMapping: { default: 'member', byGroup: {} } }, tables: draft, save };
    const wrapper = ({ children }: { children: ReactNode }) => withQueryClient(<>{who(children)}</>);
    return renderHook(() => useDeriveWiring(data, 'app1'), { wrapper });
}

describe('useDeriveWiring', () => {
    it('starts the run for every table whose rules the save changed, and offers nothing more', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ jobId: 'j1', status: 'running' }, 202));
        const { result } = wire([table('tbl_a', false), table('tbl_b', true)], [table('tbl_a', true), table('tbl_b', true), table('tbl_c', false)]);
        await act(async () => { await result.current.save({}); });
        const runs = calls.filter((c) => c.method === 'POST' && c.url.endsWith('/derive/run'));
        expect(runs.map((c) => c.url)).toEqual([expect.stringContaining('/api/studio-apps/app1/data/tables/tbl_a/derive/run')]);
        expect(runs[0].body).toEqual({ dryRun: false });
        expect(result.current.offersBackfill('tbl_a')).toBe(false);
    });

    it('a builder\'s save starts no run: filling the stored rows is the owner\'s', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ jobId: 'j1', status: 'running' }, 202));
        const { result } = wire([table('tbl_a', false)], [table('tbl_a', true)], (ui) => asBuilder(ui));
        await act(async () => { await result.current.save({}); });
        expect(calls.filter((c) => c.url.endsWith('/derive/run'))).toEqual([]);
        expect(result.current.offersBackfill('tbl_a')).toBe(false);
    });

    it('a run that could not start (one is going on) is offered by hand', async () => {
        stubRecordingFetch(() => jsonResponse({ error: 'The rules are already running over this table.', code: 'derive_busy' }, 409));
        const { result } = wire([table('tbl_a', false)], [table('tbl_a', true)]);
        await act(async () => { await result.current.save({}); });
        await vi.waitFor(() => expect(result.current.offersBackfill('tbl_a')).toBe(true));
    });

    it('a table whose last rule was removed starts nothing', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({}, 202));
        const { result } = wire([table('tbl_a', true)], [table('tbl_a', false)]);
        await act(async () => { await result.current.save({}); });
        expect(calls).toHaveLength(0);
    });
});
