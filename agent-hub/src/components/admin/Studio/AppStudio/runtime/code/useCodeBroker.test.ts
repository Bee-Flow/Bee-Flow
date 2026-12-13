import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_RUNTIME, type RuntimeValue } from '../RuntimeContext';
import { actionResults } from './actionResult';
import { frameVars, limitsOf, readMeasuresVia, readRecordsVia, runtimePorts } from './useCodeBroker';

const DECL = { vars: { filter: { type: 'string', write: true }, seen: { type: 'number' } } };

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
