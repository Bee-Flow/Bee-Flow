import { describe, expect, it, vi } from 'vitest';
import { createBridge } from './bridge';
import { makeAppModule } from './index';

/** `@beeflow/app` in the frame: each call waits for its own answer, and state comes from the page. */
describe('the frame bridge of a code component', () => {
    it('cancels the previous route’s pending reads and stamps each new call with its own placement', async () => {
        const post = vi.fn();
        const bridge = createBridge(post);
        const select = (instance: string) => bridge.receive({ type: 'bf-react-props', props: { __bfScreen: { instance } } });
        select('first');
        const prior = bridge.call('query', 'summary');
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ id: 1, placement: 'first' }));
        select('second');
        await expect(prior).resolves.toEqual({ ok: false, error: { code: 'screen_changed' } });
        const next = bridge.call('query', 'summary');
        select('second');
        expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ id: 2, placement: 'second' }));
        bridge.receive({ type: 'bf-reply', id: 1, ok: true, value: 'old' });
        bridge.receive({ type: 'bf-reply', id: 2, ok: true, value: 'new' });
        await expect(next).resolves.toEqual({ ok: true, value: 'new' });
    });

    it('switches screen, variables and route together without updating the old subscriber', () => {
        const bridge = createBridge(vi.fn());
        const select = (instance: string, value: string) => bridge.receive({
            type: 'bf-react-props', props: { __bfScreen: { instance, state: { vars: { value }, route: { id: value } } } },
        });
        select('one', 'A');
        const observe = vi.fn();
        bridge.subscribe(observe);
        select('one', 'B');
        expect(observe).toHaveBeenCalledTimes(1);
        select('two', 'C');
        bridge.receive({ type: 'bf-state', vars: { value: 'late' } });
        expect(observe).toHaveBeenCalledTimes(1);
        expect(bridge.state()).toMatchObject({ vars: { value: 'C' }, route: { id: 'C' } });
        bridge.receive({ type: 'bf-react-props', props: { __bfScreen: { instance: 'three' } } });
        expect(bridge.state()).toEqual({ vars: {}, strings: {} });
    });

    it('two calls at once settle each with its own answer; an unknown id and a late answer are dropped', async () => {
        const posted: Array<Record<string, unknown>> = [];
        const bridge = createBridge((m) => { posted.push(m); });
        const app = makeAppModule(bridge);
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
        const app = makeAppModule(bridge);
        const q = app.query('search', { q: 'a' });
        bridge.receive({ type: 'bf-reply', id: posted[0].id, ok: false, error: { code: 'too_large' } });
        await expect(q).rejects.toMatchObject({ code: 'too_large' });
        const listener = vi.fn();
        bridge.subscribe(listener);
        bridge.receive({ type: 'bf-state', vars: { picked: 'o1' }, strings: { hello: 'Hallo', bad: 3 } });
        expect(listener).toHaveBeenCalledOnce();
        expect(bridge.state()).toEqual({ vars: { picked: 'o1' }, strings: { hello: 'Hallo' } });
        expect(app).not.toHaveProperty('t');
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
