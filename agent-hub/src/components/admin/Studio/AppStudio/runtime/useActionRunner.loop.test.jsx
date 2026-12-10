import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * App Studio runtime — useActionRunner BINDING BAG + loop scoping.
 *
 * A step's binding (loop `source`, set_variable `value`) resolves through
 * resolveBinding, which needs the FULL bag ({ actionState, dataState, scope }) —
 * a scope-only bag silently resolves every record/records/dataset/connector/
 * actionResult source to undefined. Real resolveBinding + buildScope + @shared/
 * expr; authFetch and Toast are mocked.
 */

vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: vi.fn() }));
vi.mock('@/components/shared/Toast', () => {
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    return { default: toast, toast };
});
vi.mock('./components/AppModal', () => ({ openAppModal: vi.fn(), closeAppModal: vi.fn() }));

import toast from '@/components/shared/Toast';
import { stepPosts } from '@/test/runLogCalls';
import { authFetch } from '@/utils/helpers';
import { dataCacheKey } from './resolveBinding';
import useActionRunner from './useActionRunner';

const resp = (status, body, ok = status >= 200 && status < 300) => ({ ok, status, json: async () => body });

function bodyOfCall(i = 0) {
    return JSON.parse(authFetch.mock.calls[i][1].body);
}

function def(actions) {
    return { schemaVersion: 2, actions };
}

// A dataState keyed exactly like the fetch layer stores it (DataContext).
function dataStateFor(binding, result, extra) {
    return { [dataCacheKey(binding)]: { status: 'success', result, error: null, ...extra } };
}

// The server step these tests observe reads the variables they check: a step carries only
// the variables it reads (actionRunner/scopeVars.ts).
const READS_VARS = { kind: 'create_record', tableId: 'tbl_b', values: { note: { kind: 'formula', expr: 'vars.row + vars.rows + vars.seen + vars.i' } } };

describe('useActionRunner — bindings resolve against the full bag', () => {
    beforeEach(() => {
        authFetch.mockReset();
        toast.success.mockReset();
        toast.error.mockReset();
        toast.info.mockReset();
    });

    it('a loop over a records binding iterates the fetched rows (one server step per row)', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const source = { kind: 'records', tableId: 'tbl_a' };
        const dataState = dataStateFor(source, [{ id: 'a' }, { id: 'b' }], { tableId: 'tbl_a' });
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [{
                    kind: 'loop', source, itemVar: 'row',
                    steps: [READS_VARS],
                }],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, { dataState }));

        await act(async () => { await result.current.runAction('seq'); });

        expect(stepPosts(authFetch)).toHaveLength(2);
        expect(bodyOfCall(0).vars.row).toEqual({ id: 'a' });
        expect(bodyOfCall(1).vars.row).toEqual({ id: 'b' });
        expect(bodyOfCall(0).item).toEqual({ id: 'a' });
        expect(result.current.actionState.seq.status).toBe('success');
    });

    it('set_variable from a records binding stores the rows, not undefined', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const source = { kind: 'records', tableId: 'tbl_a' };
        const dataState = dataStateFor(source, [{ id: 'a' }, { id: 'b' }], { tableId: 'tbl_a' });
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [
                    { kind: 'set_variable', name: 'rows', value: source },
                    READS_VARS,
                ],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, { dataState }));

        await act(async () => { await result.current.runAction('seq'); });

        expect(bodyOfCall(0).vars.rows).toEqual([{ id: 'a' }, { id: 'b' }]);
        expect(result.current.vars.rows).toEqual([{ id: 'a' }, { id: 'b' }]);
    });

    it('a loop over a connector binding iterates the connector rows', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const source = { kind: 'connector', connectorId: 'conn_1' };
        const dataState = dataStateFor(source, [{ id: 'x' }], { connectorId: 'conn_1' });
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [{
                    kind: 'loop', source, itemVar: 'row',
                    steps: [READS_VARS],
                }],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, { dataState }));

        await act(async () => { await result.current.runAction('seq'); });

        expect(stepPosts(authFetch)).toHaveLength(1);
        expect(bodyOfCall(0).vars.row).toEqual({ id: 'x' });
    });

    it('a loop over an actionResult binding sees the earlier action\'s result', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { rows: [{ id: 'p' }, { id: 'q' }] } }));
        const definition = def({
            prev: { kind: 'sequence', steps: [{ kind: 'create_record', tableId: 'tbl_a', values: {} }] },
            seq: {
                kind: 'sequence',
                steps: [{
                    kind: 'loop', source: { kind: 'actionResult', actionId: 'prev', path: 'rows' }, itemVar: 'row',
                    steps: [READS_VARS],
                }],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, {}));

        await act(async () => { await result.current.runAction('prev'); });
        authFetch.mockClear();
        await act(async () => { await result.current.runAction('seq'); });

        expect(stepPosts(authFetch)).toHaveLength(2);
        expect(bodyOfCall(0).vars.row).toEqual({ id: 'p' });
        expect(bodyOfCall(1).vars.row).toEqual({ id: 'q' });
    });
});

describe('useActionRunner — loop variable scoping', () => {
    beforeEach(() => {
        authFetch.mockReset();
        toast.error.mockReset();
    });

    it('itemVar/indexVar do NOT survive the loop (a later step never sees the last row)', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [
                    { kind: 'loop', source: { kind: 'static', value: ['a', 'b'] }, itemVar: 'row', indexVar: 'i', steps: [] },
                    READS_VARS,
                ],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, {}));

        await act(async () => { await result.current.runAction('seq'); });

        const vars = bodyOfCall(0).vars;
        expect(vars).not.toHaveProperty('row');
        expect(vars).not.toHaveProperty('i');
    });

    it('an itemVar shadowing an existing var restores the outer value after the loop', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [
                    { kind: 'loop', source: { kind: 'static', value: ['a', 'b'] }, itemVar: 'row', steps: [] },
                    READS_VARS,
                ],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, {}));

        act(() => { result.current.setVar('row', 'outer'); });
        await act(async () => { await result.current.runAction('seq'); });

        expect(bodyOfCall(0).vars.row).toBe('outer');
    });

    it('a set_variable inside the loop body still carries forward past the loop', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [
                    {
                        kind: 'loop', source: { kind: 'static', value: ['a', 'b'] }, itemVar: 'row',
                        steps: [{ kind: 'set_variable', name: 'seen', value: { kind: 'formula', expr: 'vars.row' } }],
                    },
                    READS_VARS,
                ],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, {}));

        await act(async () => { await result.current.runAction('seq'); });

        expect(bodyOfCall(0).vars.seen).toBe('b');
        expect(bodyOfCall(0).vars).not.toHaveProperty('row');
    });
});

/**
 * `refresh` used to be fire-and-forget. A step that READ the table right after —
 * the loop over rows an earlier step had just created — resolved its source
 * against the cache the refetch had not replaced yet and ran zero times. The
 * only reliable workaround was to split the flow over two button presses and
 * let the human click be the barrier.
 */
describe('useActionRunner — refresh is a barrier, not a hint', () => {
    beforeEach(() => {
        authFetch.mockReset();
        toast.success.mockReset();
        toast.error.mockReset();
        toast.info.mockReset();
    });

    it('holds the next step until the refresh has actually landed', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'rec_new' } }));
        const order = [];
        let settled = false;
        const onRefresh = vi.fn(() => new Promise((resolve) => {
            order.push('refresh:start');
            setTimeout(() => { settled = true; order.push('refresh:done'); resolve(); }, 10);
        }));
        authFetch.mockImplementation(async (url) => {
            // The read that used to race: it must not run while the refetch is
            // still in flight, or it resolves against the stale cache.
            if (!String(url).includes('/runs/end')) order.push(settled ? 'read:after' : 'read:during');
            return resp(200, { ok: true, result: { id: 'r' } });
        });

        const definition = def({
            seq: {
                kind: 'sequence',
                steps: [
                    { kind: 'refresh', tableId: 'tbl_a' },
                    READS_VARS,
                ],
            },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, { onRefresh }));

        await act(async () => { await result.current.runAction('seq'); });

        expect(onRefresh).toHaveBeenCalledWith({ tableId: 'tbl_a', datasetId: null });
        expect(order).toEqual(['refresh:start', 'refresh:done', 'read:after']);
    });

    it('still runs when the host gives no refresh handler at all', async () => {
        authFetch.mockResolvedValue(resp(200, { ok: true, result: { id: 'r' } }));
        const definition = def({
            seq: { kind: 'sequence', steps: [{ kind: 'refresh' }, READS_VARS] },
        });
        const { result } = renderHook(() => useActionRunner('app1', definition, {}));
        await act(async () => { await result.current.runAction('seq'); });
        expect(result.current.actionState.seq.status).toBe('success');
    });
});

it('reads the committed row, list and total after updating a record', async () => {
    const row = { id: 'quote', price: 42, net: 84 };
    const source = { kind: 'record', tableId: 'tbl_a', path: 'price' };
    const records = { kind: 'records', tableId: 'tbl_a' };
    const aggregate = { kind: 'aggregate', tableId: 'tbl_a', aggregates: [{ fn: 'sum', field: 'net', as: 'total' }], pick: { column: 'total' } };
    const dataState = {
        ...dataStateFor(source, { ...row, price: 1 }),
        ...dataStateFor(aggregate, [{ total: 0 }]),
    };
    authFetch.mockReset();
    authFetch.mockImplementation(async (url) => {
        if (url.endsWith('/step')) return resp(200, { ok: true, result: row });
        if (url.endsWith('/records')) return resp(200, { records: [row] });
        if (url.endsWith('/data/query')) return resp(200, { rows: [{ total: 84 }] });
        return resp(200, { recorded: true });
    });
    const steps = [
        { kind: 'update_record', tableId: 'tbl_a', recordId: { kind: 'static', value: 'quote' }, values: { price: { kind: 'static', value: 42 } } },
        { kind: 'set_variable', name: 'price', value: source },
        { kind: 'set_variable', name: 'rows', value: records },
        { kind: 'set_variable', name: 'total', value: aggregate },
    ];
    const { result } = renderHook(() => useActionRunner('app1', def({ edit: { kind: 'sequence', steps } }), { dataState }));
    await act(async () => { await result.current.runAction('edit'); });
    expect(result.current.actionState.edit.status).toBe('success');
    expect(result.current.vars).toMatchObject({ price: 42, rows: [row], total: 84 });
});
