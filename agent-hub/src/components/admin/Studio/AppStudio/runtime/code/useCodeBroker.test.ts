import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_RUNTIME, type RuntimeValue } from '../RuntimeContext';
import { _resetHeadlessCode, setHeadlessCode } from './headlessCode';
import { actionResults } from './actionResult';
import { useCodeBroker, frameVars, limitsOf, readMeasuresVia, readRecordsVia, runtimePorts } from './useCodeBroker';

const DECL = { vars: { filter: { type: 'string', write: true }, seen: { type: 'number' } } };

describe('full screen calls', () => {
    const props = { vars: { filter: 'query' }, targets: { next: 'detail' } };
    const placement = 'cmp_123';
    const appCodeComponents = { Page: { ...DECL, targets: { next: { params: { page: 'number' } } }, routeParams: { page: 'number', key: 'string' } } };
    const input = { name: 'Page', appId: 'app', props, placement };
    const call = { type: 'bf-call', id: 1, placement, op: 'navigate', name: 'next', args: { page: 7 } };
    const request = (mode: 'edit' | 'run', params = {}) => {
        const navigate = vi.fn();
        const setVar = vi.fn();
        const runtime = { ...DEFAULT_RUNTIME, mode, navigate, setVar, appCodeComponents, scope: { ...DEFAULT_RUNTIME.scope, screen: { id: 'page', params } } };
        const frame = renderHook(() => useCodeBroker({ ...input, runtime }));
        return { ...frame.result.current, setVar, navigate };
    };

    it('reflects approved variable changes in a standalone check and keeps them out of the app', async () => {
        const setVar = vi.fn();
        const runtime: RuntimeValue = { ...DEFAULT_RUNTIME, mode: 'run', setVar, appCodeComponents };
        const draw = { appId: 'app', artifacts: {}, mocks: { vars: { filter: 'before', seen: 1 } } };
        setHeadlessCode(draw, null);
        const { result, rerender, unmount } = renderHook(() => useCodeBroker({ ...input, runtime }));
        const write = async (id: number, name: string, args: unknown) => {
            await act(async () => { await result.current.onFrameCall({ ...call, id, op: 'setVar', name, args }); });
        };
        try {
            expect(result.current.frameState.vars).toEqual({ filter: 'before', seen: 1 });
            await write(1, 'filter', 'after');
            await write(2, 'seen', 7);
            await write(3, 'filter', 7);
            expect(result.current.frameState.vars).toEqual({ filter: 'after', seen: 1 });
            await write(4, 'filter', '');
            expect(result.current.frameState.vars.filter).toBe('');
            expect(setVar).not.toHaveBeenCalled();
            setHeadlessCode(draw, null);
            rerender();
            expect(result.current.frameState.vars.filter).toBe('before');
        } finally {
            unmount();
            _resetHeadlessCode();
        }
    });

    it('sends matching screen calls to the existing strict broker', async () => {
        const { onFrameCall, navigate, setVar } = request('run');
        await expect(onFrameCall(call)).resolves.toMatchObject({ reply: { ok: true } });
        expect(navigate).toHaveBeenCalledWith('detail', { page: 7 });
        await onFrameCall({ ...call, id: 2, op: 'setVar', name: 'filter', args: 'abc' });
        expect(setVar).toHaveBeenCalledWith('query', 'abc');
    });

    it('declines old screen calls, missing identifiers, other properties, invalid parameters and calls while editing', async () => {
        const { onFrameCall, navigate } = request('run');
        for (const extra of [{ placement: 'cmp_old' }, { placement: undefined }, { extra: 'other' }, { args: { page: '7' } }]) {
            await expect(onFrameCall({ ...call, ...extra })).resolves.toMatchObject({ reply: { ok: false } });
        }
        expect(navigate).not.toHaveBeenCalled();
        await expect(request('edit').onFrameCall(call)).resolves.toMatchObject({ reply: { ok: false } });
    });

    it('restores typed route params from a fresh page with no history entry without passing undeclared or malformed ones', () => {
        expect(request('run', { page: '7', key: '007', other: 'ignored' }).frameState.route).toEqual({ page: 7, key: '007' });
        for (const page of ['00', ' 3', 'Infinity', 'NaN', '0x11', true]) {
            expect(request('run', { page }).frameState.route).toEqual({});
        }
    });
});

describe('useCodeBroker helpers', () => {
    it('hands the frame only the variables the instance declared and wired, under its own names', () => {
        const props = { vars: { filter: 'appFilter', seen: 'counter', ghost: 'secret', __proto__: 'x' } };
        expect(frameVars(DECL, props, { appFilter: 'open', counter: 3, secret: 'no' })).toEqual({ filter: 'open', seen: 3 });
        expect(frameVars(DECL, { vars: { filter: 'missing' } }, {})).toEqual({ filter: null });
    });

    it('reads the limits the server handed in and drops anything that is no count', () => {
        expect(limitsOf({ limits: { maxInBytes: 10, callsPerSecond: 0, queryPageRows: -1, maxOutBytes: 'x' } })).toEqual({ maxInBytes: 10, callsPerSecond: 0 });
        expect(limitsOf({})).toBeNull();
    });

    it('reads a records page through the batch with its cursor and total', async () => {
        const via = vi.fn(async () => ({ records: [{ id: 'r1' }], nextCursor: 'c2', total: 1_000_000 }));
        const page = await readRecordsVia('app1', { tableId: 't1', limit: 1000, cursor: 'c1' }, via);
        expect(page).toEqual({ rows: [{ id: 'r1' }], cursor: 'c2', total: 1_000_000 });
        expect(via).toHaveBeenCalledWith('app1', expect.objectContaining({ kind: 'records', tableId: 't1', limit: 1000, cursor: 'c1' }));
    });

    it('turns a measure the viewer may not read into unknown_measure, never a silent gap', async () => {
        await expect(readMeasuresVia('app1', { measures: ['revenue'] }, async () => ({ rows: [], omitted: ['revenue'] }))).rejects.toMatchObject({ code: 'unknown_measure' });
        const ok = await readMeasuresVia('app1', { measures: ['count'] }, async () => ({ rows: [{ count: 2 }], asOf: '2026-12-10T00:00:00Z' }));
        expect(ok).toEqual({ rows: [{ count: 2 }], asOf: '2026-12-10T00:00:00Z' });
    });

    it('runs an action with the instance item and answers that run\'s own result', async () => {
        const runAction = vi.fn((_id: string, opts?: { onSettled?: (ok: boolean, result?: unknown) => void }) => { opts?.onSettled?.(true, { approved: true, internal: 'private' }); });
        const setVar = vi.fn();
        const navigate = vi.fn();
        const contracts = actionResults({ act1: { kind: 'sequence', resultShape: { fields: { approved: 'boolean' } } } });
        const rt: RuntimeValue = { ...DEFAULT_RUNTIME, runAction, setVar, navigate, actionResults: contracts, scope: { ...DEFAULT_RUNTIME.scope, item: { id: 'row' }, index: 2 } };
        const ports = runtimePorts('app1', () => rt);
        await expect(ports.runAction('act1', 5)).resolves.toEqual({ ok: true, result: { approved: true } });
        expect(runAction).toHaveBeenCalledWith('act1', expect.objectContaining({ value: 5, item: { id: 'row' }, index: 2 }));
        await expect(ports.runAction('other', 5)).resolves.toEqual({ ok: true, result: null });
        ports.setVar('appFilter', 'x');
        ports.navigate('scr1', { id: 4 });
        expect(setVar).toHaveBeenCalledWith('appFilter', 'x');
        expect(navigate).toHaveBeenCalledWith('scr1', { id: 4 });
    });

    it('fails a navigate where the surface cannot navigate', () => {
        const ports = runtimePorts('app1', () => DEFAULT_RUNTIME);
        expect(() => ports.navigate('scr1', {})).toThrow();
    });
});
