import { describe, expect, it, vi } from 'vitest';
import { createBridge } from './bridge';
import { makeAppModule } from './index';

/** `@beeflow/app` in the frame: each call waits for its own answer, and state comes from the page. */
describe('the frame bridge of a code component', () => {
    it('two calls at once settle each with its own answer; an unknown id and a late answer are dropped', async () => {
        const posted: Array<Record<string, unknown>> = [];
        const bridge = createBridge((m) => { posted.push(m); });
        const app = makeAppModule(async () => ({ ok: false }), bridge) as unknown as { emit: (e: string, v?: unknown) => Promise<{ ok: boolean; result?: unknown }> };
        const a = app.emit('approve', 'A');
        const b = app.emit('approve', 'B');
        expect(posted.map((m) => [m.type, m.op, m.name, m.args])).toEqual([['bf-call', 'emit', 'approve', 'A'], ['bf-call', 'emit', 'approve', 'B']]);
        bridge.receive({ type: 'bf-reply', id: posted[1].id, ok: true, value: { ok: true, result: 'for B' } });
        bridge.receive({ type: 'bf-reply', id: 999, ok: true, value: { ok: true, result: 'nobody' } });
        bridge.receive({ type: 'bf-reply', id: posted[0].id, ok: true, value: { ok: true, result: 'for A' } });
        expect(await a).toEqual({ ok: true, result: 'for A' });
        expect(await b).toEqual({ ok: true, result: 'for B' });
    });

    it('a query rejects with the broker\'s code; the variables read the page\'s state', async () => {
        const posted: Array<Record<string, unknown>> = [];
        const bridge = createBridge((m) => { posted.push(m); });
        const app = makeAppModule(async () => ({ ok: false }), bridge) as unknown as { query: (n: string, p?: unknown) => Promise<unknown>; t?: unknown };
        const q = app.query('search', { q: 'a' });
        bridge.receive({ type: 'bf-reply', id: posted[0].id, ok: false, error: { code: 'too_large' } });
        await expect(q).rejects.toMatchObject({ code: 'too_large' });
        const listener = vi.fn();
        bridge.subscribe(listener);
        bridge.receive({ type: 'bf-state', vars: { picked: 'o1' }, strings: { hello: 'Hallo', bad: 3 } });
        expect(listener).toHaveBeenCalledOnce();
        expect(bridge.state()).toEqual({ vars: { picked: 'o1' }, strings: { hello: 'Hallo' } });
        expect(app.t, 'no texts to offer yet: t is not part of the module').toBeUndefined();
    });

    it('a call that waits too long times out, and too many waiting are busy', async () => {
        vi.useFakeTimers();
        try {
            const bridge = createBridge(() => undefined, 1000, 1);
            const first = bridge.call('query', 'search', {});
            expect(await bridge.call('query', 'search', {})).toEqual({ ok: false, error: { code: 'busy' } });
            vi.advanceTimersByTime(1000);
            expect(await first).toEqual({ ok: false, error: { code: 'timeout' } });
        } finally {
            vi.useRealTimers();
        }
    });
});
