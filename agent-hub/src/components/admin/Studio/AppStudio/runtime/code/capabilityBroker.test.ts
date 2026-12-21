import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useActionRunner from '../useActionRunner';
import { stub } from '@/test/mocks';
import { createBroker, type BrokerPorts, type RecordsRead } from './capabilityBroker';
import { hostileMessage, hostileValue, seeded } from './fuzz.testkit';

/**
 * The broker between a code component's frame and the app (capabilityBroker.ts): what a call may
 * do, its limits, per-call results, paging through a large table, and a fuzz run of hostile
 * calls.
 */

const DECL = {
    events: { approve: { returns: true }, ping: {} },
    queries: {
        search: { params: { q: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } },
        revenue: { params: { year: 'number' }, shape: { measures: ['revenue'], by: [] } },
    },
    vars: { picked: { write: true }, mode: {} },
    targets: { details: {} },
};
const PROPS = {
    events: { approve: 'act_approve', ping: 'act_ping' },
    queries: {
        search: { kind: 'records', tableId: 'tbl_orders', search: { param: 'q' }, limit: 5000 },
        revenue: { kind: 'measures', measures: ['revenue'], filters: [{ field: 'year', op: 'eq', value: { param: 'year' } }] },
    },
    vars: { picked: 'selectedId', mode: 'viewMode' },
    targets: { details: 'scr_details' },
};
const ROWS_IN_TABLE = 1_000_000;

/** Ports over a fake table of a million rows: `cursor` is the offset of the next page. */
function ports(over: Partial<BrokerPorts> = {}): BrokerPorts & { reads: RecordsRead[] } {
    const reads: RecordsRead[] = [];
    return {
        reads,
        runAction: vi.fn(async () => ({ ok: true, result: { done: true } })),
        readRecords: vi.fn(async (read: RecordsRead) => {
            reads.push(read);
            const from = read.cursor ? Number(read.cursor) : 0;
            const n = Math.min(read.limit, ROWS_IN_TABLE - from);
            const rows = Array.from({ length: n }, (_, i) => ({ id: `r${from + i}`, name: `Order ${from + i}` }));
            return { rows, cursor: from + n < ROWS_IN_TABLE ? String(from + n) : null, total: ROWS_IN_TABLE };
        }),
        readMeasures: vi.fn(async () => ({ rows: [{ revenue: 10 }], asOf: '2026-12-10T10:00:00Z' })),
        setVar: vi.fn(),
        navigate: vi.fn(),
        ...over,
    };
}
let nextId = 1;
const call = (op: string, name: string, args: unknown = null) => ({ type: 'bf-call', id: nextId++, op, name, args });

describe('capabilityBroker', () => {
    it.each([0, 2048])('only forwards JSON data, including with a %i byte request limit', async maxInBytes => {
        const p = ports();
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p, limits: { maxInBytes } });
        const samples = [new Date(0), new Map(), new Uint8Array([1]), new ArrayBuffer(4), Number.NaN, Number.POSITIVE_INFINITY];
        for (const sample of samples) {
            for (const message of [call('emit', 'ping', { rows: [sample] }), call('setVar', 'picked', sample)]) {
                expect((await broker.handle(message))?.reply).toEqual({ ok: false, error: { code: 'bad_call' } });
            }
        }
        expect(p.runAction).not.toHaveBeenCalled();
        expect(p.setVar).not.toHaveBeenCalled();
        const valid = { rows: [null, true, 'Order', 4] };
        expect((await broker.handle(call('emit', 'ping', valid)))?.reply.ok).toBe(true);
        expect(p.runAction).toHaveBeenCalledWith('act_ping', valid);
    });

    it('keeps absent or undefined optional arguments and query parameters working', async () => {
        const p = ports();
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p });
        for (const args of [{}, { args: undefined }]) {
            const message = { type: 'bf-call', id: 1, op: 'emit', name: 'ping', ...args };
            expect((await broker.handle(message))?.reply.ok).toBe(true);
        }
        expect(p.runAction).toHaveBeenCalledWith('act_ping', null);
        expect((await broker.handle(call('query', 'search', { params: { cursor: undefined } })))?.reply.ok).toBe(true);
    });

    it('never sends a non-JSON result to the frame, even without a byte limit', async () => {
        const p = ports({ runAction: async () => ({ ok: true, result: { at: new Date(0) } }) });
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p, limits: { maxOutBytes: 0 } });
        expect((await broker.handle(call('emit', 'approve')))?.reply).toEqual({ ok: false, error: { code: 'failed' } });
    });

    it('a typeahead over a table of a million rows pages through query, one capped page at a time', async () => {
        const p = ports();
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p, limits: { queryPageRows: 1000 } });
        let cursor: string | undefined;
        for (let page = 0; page < 3; page += 1) {
            const out = await broker.handle(call('query', 'search', { q: 'Ord', ...(cursor ? { cursor } : {}) }));
            expect(out?.reply.ok).toBe(true);
            const value = (out!.reply as { value: { rows: unknown[]; cursor?: string; total?: number } }).value;
            expect(value.rows).toHaveLength(1000);
            expect(value.total).toBe(ROWS_IN_TABLE);
            cursor = value.cursor;
        }
        expect(cursor).toBe('3000');
        expect(p.reads.map((r) => [r.limit, r.cursor ?? null, r.search])).toEqual([[1000, null, 'Ord'], [1000, '1000', 'Ord'], [1000, '2000', 'Ord']]);
    });

    it('a param given as null or undefined counts as not given; a placeholder inside filter is filled', async () => {
        const p = ports();
        const decl = { queries: { byStatus: { params: { status: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } } } };
        const props = { queries: { byStatus: { kind: 'records', tableId: 'tbl_orders', filter: [{ field: 'status', op: 'eq', value: { param: 'status' } }] } } };
        const broker = createBroker({ decl, props, ports: p });
        expect((await broker.handle(call('query', 'byStatus', { status: 'open', cursor: undefined })))?.reply.ok).toBe(true);
        expect((await broker.handle(call('query', 'byStatus', { status: null })))?.reply.ok).toBe(true);
        expect(p.reads.map((r) => [r.filter, r.cursor ?? null])).toEqual([
            [[{ field: 'status', op: 'eq', value: 'open' }], null],
            [[{ field: 'status', op: 'eq', value: null }], null],
        ]);
    });

    it('two emits of the same action at once each get their own result', async () => {
        const gates: Array<() => void> = [];
        const p = ports({
            runAction: vi.fn((id: string, value: unknown) => (id === 'act_ping'
                ? Promise.resolve({ ok: true, result: 'not for the code' })
                : new Promise<{ ok: boolean; result: unknown }>((resolve) => { gates.push(() => resolve({ ok: true, result: { echo: value } })); }))),
        });
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p });
        const first = broker.handle(call('emit', 'approve', 'A'));
        const second = broker.handle(call('emit', 'approve', 'B'));
        await Promise.resolve();
        gates[1]();
        gates[0]();
        expect((await first)?.reply).toEqual({ ok: true, value: { ok: true, result: { echo: 'A' } } });
        expect((await second)?.reply).toEqual({ ok: true, value: { ok: true, result: { echo: 'B' } } });
        const ping = await broker.handle(call('emit', 'ping', null));
        expect(ping?.reply).toEqual({ ok: true, value: { ok: true } }); // an event without returns hands no result to the code
    });

    it('the action runner gives two concurrent runs of one action their own result', async () => {
        const definition = { schemaVersion: 4, actions: { main: { kind: 'sequence', steps: [{ kind: 'return', value: { kind: 'formula', expr: 'value * 2' } }] } } };
        const { result } = renderHook(() => useActionRunner('app1', stub<Parameters<typeof useActionRunner>[1]>(definition), {}));
        const seen: Array<[number, unknown]> = [];
        await act(async () => {
            await Promise.all([1, 3].map((n) => result.current.runAction('main', { value: n, onSettled: (ok, r) => { seen.push([n, ok ? r : 'failed']); } })));
        });
        expect(seen.sort()).toEqual([[1, 2], [3, 6]]);
    });

    it('an answer above the out limit is too_large, never half an answer; so is a call above the in limit', async () => {
        const broker = createBroker({ decl: DECL, props: PROPS, ports: ports(), limits: { maxOutBytes: 10_000, queryPageRows: 1000 } });
        expect((await broker.handle(call('query', 'search', { q: 'x' })))?.reply).toEqual({ ok: false, error: { code: 'too_large' } });
        const small = createBroker({ decl: DECL, props: PROPS, ports: ports(), limits: { maxInBytes: 100 } });
        expect((await small.handle(call('emit', 'approve', 'x'.repeat(200))))?.reply).toEqual({ ok: false, error: { code: 'too_large' } });
        const unlimited = createBroker({ decl: DECL, props: PROPS, ports: ports(), limits: { maxOutBytes: 0, queryPageRows: 1000 } });
        expect((await unlimited.handle(call('query', 'search', { q: 'x' })))?.reply.ok).toBe(true);
    });

    it('measures answer with asOf and no cursor; a refused measure comes back as unknown_measure', async () => {
        const p = ports();
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p });
        const out = await broker.handle(call('query', 'revenue', { year: 2026 }));
        expect(out?.reply).toEqual({ ok: true, value: { rows: [{ revenue: 10 }], asOf: '2026-12-10T10:00:00Z' } });
        expect(p.readMeasures).toHaveBeenCalledWith({ measures: ['revenue'], filters: [{ field: 'year', op: 'eq', value: 2026 }] });
        const refused = createBroker({ decl: DECL, props: PROPS, ports: ports({ readMeasures: async () => { throw Object.assign(new Error('unknown measure: revenue'), { code: 'unknown_measure' }); } }) });
        expect((await refused.handle(call('query', 'revenue', { year: 2026 })))?.reply).toEqual({ ok: false, error: { code: 'unknown_measure' } });
        expect((await broker.handle(call('query', 'revenue', { year: 'twenty' })))?.reply).toEqual({ ok: false, error: { code: 'bad_call' } }); // a param of the wrong type
    });

    it('a measures query follows the filters of the screen only when the instance asks for it, and the code never sets one', async () => {
        const context = [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'North' }];
        const asked = ports({ reportContext: () => context });
        const follows = createBroker({ decl: DECL, props: { ...PROPS, followFilters: true }, ports: asked });
        await follows.handle(call('query', 'revenue', { year: 2026 }));
        expect(asked.readMeasures).toHaveBeenCalledWith({ measures: ['revenue'], filters: [{ field: 'year', op: 'eq', value: 2026 }], context });
        const off = ports({ reportContext: () => context });
        await createBroker({ decl: DECL, props: PROPS, ports: off }).handle(call('query', 'revenue', { year: 2026 }));
        expect(off.readMeasures).toHaveBeenCalledWith({ measures: ['revenue'], filters: [{ field: 'year', op: 'eq', value: 2026 }] });
        const none = ports({ reportContext: () => [] });
        await createBroker({ decl: DECL, props: { ...PROPS, followFilters: true }, ports: none }).handle(call('query', 'revenue', { year: 2026 }));
        expect(none.readMeasures).toHaveBeenCalledWith({ measures: ['revenue'], filters: [{ field: 'year', op: 'eq', value: 2026 }] });
        // The code has no call that sets a filter of the screen: a message that tries is no call at all.
        const reply = await follows.handle(call('setFilter' as never, 'region', 'South'));
        expect(reply?.reply).toEqual({ ok: false, error: { code: 'bad_call' } });
    });

    it('variables, targets and names: only what this instance declared and wired, by own key', async () => {
        const p = ports();
        const broker = createBroker({ decl: DECL, props: PROPS, ports: p });
        expect((await broker.handle(call('setVar', 'picked', 'o1')))?.reply.ok).toBe(true);
        expect(p.setVar).toHaveBeenCalledWith('selectedId', 'o1');
        expect((await broker.handle(call('setVar', 'mode', 'x')))?.reply).toEqual({ ok: false, error: { code: 'denied' } }); // declared without write
        expect((await broker.handle(call('navigate', 'details', { id: 'o1', n: 2 })))?.reply.ok).toBe(true);
        expect(p.navigate).toHaveBeenCalledWith('scr_details', { id: 'o1', n: 2 });
        expect((await broker.handle(call('navigate', 'details', { id: { nested: 1 } })))?.reply).toEqual({ ok: false, error: { code: 'bad_call' } });
        for (const name of ['__proto__', 'constructor', 'toString', 'nope']) {
            expect((await broker.handle(call('emit', name, null)))?.reply).toEqual({ ok: false, error: { code: 'unknown' } });
        }
        expect(await broker.handle({ type: 'bf-react-event', id: 1 })).toBeNull();
    });

    it('calls per second and calls in flight are capped; 0 = unlimited', async () => {
        let t = 0;
        const broker = createBroker({ decl: DECL, props: PROPS, ports: ports(), limits: { callsPerSecond: 2 }, now: () => t });
        const codes = async () => (await broker.handle(call('emit', 'ping')))?.reply;
        expect((await codes())?.ok).toBe(true);
        expect((await codes())?.ok).toBe(true);
        expect(await codes()).toEqual({ ok: false, error: { code: 'rate' } });
        t = 1000;
        expect((await codes())?.ok).toBe(true);

        const hold: Array<() => void> = [];
        const slow = createBroker({ decl: DECL, props: PROPS, limits: { callsInFlight: 1 }, ports: ports({ runAction: () => new Promise((r) => { hold.push(() => r({ ok: true })); }) }) });
        const waiting = slow.handle(call('emit', 'ping'));
        expect((await slow.handle(call('emit', 'ping')))?.reply).toEqual({ ok: false, error: { code: 'busy' } });
        hold[0]();
        expect((await waiting)?.reply.ok).toBe(true);
    });

    it('fuzz: hostile calls never throw, always get a well-formed answer, and reach no port with a name it was not given', async () => {
        const bases = [call('emit', 'approve', 1), call('query', 'search', { q: 'a' }), call('setVar', 'picked', 1), call('navigate', 'details', {})];
        for (let seed = 1; seed <= 300; seed += 1) {
            const rnd = seeded(seed);
            const p = ports();
            const broker = createBroker({ decl: DECL, props: PROPS, ports: p, limits: { queryPageRows: 10 } });
            for (let i = 0; i < 8; i += 1) {
                const msg = rnd() < 0.1 ? hostileValue(rnd) : hostileMessage(rnd, bases[Math.floor(rnd() * bases.length)]);
                const out = await broker.handle(msg);
                if (out === null) continue;
                expect(Number.isSafeInteger(out.id), `seed ${seed}`).toBe(true);
                if (!out.reply.ok) expect(Object.keys(out.reply.error), `seed ${seed}`).toEqual(['code']);
            }
            for (const [actionId] of (p.runAction as ReturnType<typeof vi.fn>).mock.calls) expect(['act_approve', 'act_ping']).toContain(actionId);
            for (const [name] of (p.setVar as ReturnType<typeof vi.fn>).mock.calls) expect(name).toBe('selectedId');
            for (const [screen] of (p.navigate as ReturnType<typeof vi.fn>).mock.calls) expect(screen).toBe('scr_details');
            for (const read of p.reads) expect(read.tableId).toBe('tbl_orders');
        }
    });
});
