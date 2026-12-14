import { describe, expect, it } from 'vitest';
import { createFakeBroker } from './fakeBroker';

const DECL = {
    props: { title: { type: 'string' } },
    events: { approve: { returns: true }, select: {} },
    queries: { orders: { params: { q: 'string' } } },
    vars: { picked: { write: true } },
    targets: { detail: {} },
};

const call = (id: number, op: string, name: string, args: unknown = null) => ({ type: 'bf-call', id, op, name, args });

describe('the fake broker of a code component drawn on its own', () => {
    it('answers each declared call from the mocks and records it, in order', async () => {
        const b = createFakeBroker({ decl: DECL, mocks: { queries: { orders: [{ name: 'A' }, { name: 'B' }] }, events: { approve: 'done' }, vars: { picked: 'x' } } });
        expect(b.state.vars).toEqual({ picked: 'x' });
        expect((await b.handle(call(1, 'query', 'orders', { q: 'a' })))?.reply).toEqual({ ok: true, value: { rows: [{ name: 'A' }, { name: 'B' }], total: 2 } });
        expect((await b.handle(call(2, 'emit', 'approve', 7)))?.reply).toEqual({ ok: true, value: { ok: true, result: 'done' } });
        expect((await b.handle(call(3, 'emit', 'select', 1)))?.reply).toEqual({ ok: true, value: { ok: true } });
        expect((await b.handle(call(4, 'setVar', 'picked', 'y')))?.reply).toEqual({ ok: true, value: null });
        expect((await b.handle(call(5, 'navigate', 'detail', { id: 3 })))?.reply).toEqual({ ok: true, value: null });
        expect(b.calls.map((c) => `${c.op}:${c.name}`)).toEqual(['query:orders', 'emit:approve', 'emit:select', 'setVar:picked', 'navigate:detail']);
    });

    it('refuses what the component does not declare, and a call of the wrong shape, as a live page does', async () => {
        const b = createFakeBroker({ decl: DECL });
        expect((await b.handle(call(1, 'emit', 'reject')))?.reply).toEqual({ ok: false, error: { code: 'unknown' } });
        expect((await b.handle(call(2, 'query', 'orders', { q: 3 })))?.reply).toEqual({ ok: false, error: { code: 'bad_call' } });
        expect((await b.handle({ type: 'bf-call', id: 3, op: 'fetch', name: 'x' }))?.reply).toEqual({ ok: false, error: { code: 'bad_call' } });
        expect((await b.handle(call(4, 'query', 'orders')))?.reply).toEqual({ ok: true, value: { rows: [], total: 0 } });
    });
});
