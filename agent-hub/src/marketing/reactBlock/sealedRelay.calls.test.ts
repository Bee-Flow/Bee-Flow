import { describe, expect, it, vi } from 'vitest';
import { hostileMessage, seeded } from '@/components/admin/Studio/AppStudio/runtime/code/fuzz.testkit';
import { installRelay } from './sealedRelay';

type Listener = (e: { source: unknown; data: unknown }) => void;

function setup() {
    let listener: Listener = () => undefined;
    const parent = { postMessage: vi.fn() };
    const inner = { postMessage: vi.fn() };
    installRelay({ parent, addEventListener: (_type: 'message', fn: Listener) => { listener = fn; } }, { contentWindow: inner });
    return { parent, inner, send: (source: unknown, data: unknown) => listener({ source, data }) };
}

const sent = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls.map((c) => c[0] as Record<string, unknown>);

describe('installRelay: the calls of a code component', () => {
    it('passes a call outward rebuilt, and only with a known op, a short name and a safe id', () => {
        const { parent, inner, send } = setup();
        send(inner, { type: 'bf-call', id: 1, op: 'query', name: 'search', args: { q: 'a' }, extra: 1 });
        send(inner, { type: 'bf-call', id: 2, op: 'fetch', name: 'x', args: {} });
        send(inner, { type: 'bf-call', id: 3, op: 'emit', name: 'x'.repeat(65) });
        send(inner, { type: 'bf-call', id: -1, op: 'emit', name: 'approve' });
        send(parent, { type: 'bf-call', id: 4, op: 'emit', name: 'approve' });
        expect(sent(parent.postMessage)).toEqual([{ type: 'bf-call', id: 1, op: 'query', name: 'search', args: { q: 'a' } }]);
    });

    it('passes an answer and the state inward rebuilt: a value, or an error code and nothing else', () => {
        const { parent, inner, send } = setup();
        send(parent, { type: 'bf-reply', id: 1, ok: true, value: { rows: [] }, props: { leak: 1 } });
        send(parent, { type: 'bf-reply', id: 2, ok: false, error: { code: 'too_large', message: 'secret detail' } });
        send(parent, { type: 'bf-reply', id: 3, ok: 'yes', value: 1 });
        send(parent, { type: 'bf-state', vars: { q: 'a' }, strings: { hi: 'Hallo' }, extra: 1 });
        send(inner, { type: 'bf-reply', id: 4, ok: true, value: 1 });
        expect(sent(inner.postMessage)).toEqual([
            { type: 'bf-reply', id: 1, ok: true, value: { rows: [] } },
            { type: 'bf-reply', id: 2, ok: false, error: { code: 'too_large' } },
            { type: 'bf-reply', id: 3, ok: false, error: { code: 'failed' } },
            { type: 'bf-state', vars: { q: 'a' }, strings: { hi: 'Hallo' } },
        ]);
        expect(parent.postMessage).not.toHaveBeenCalled();
    });

    it('fuzz: whatever either side posts, only the allowed fields of the allowed types pass, each to its own side', () => {
        const ALLOWED_OUT: Record<string, string[]> = {
            'bf-call': ['type', 'id', 'op', 'name', 'args'], 'bf-react-event': ['type', 'event', 'value', 'id'],
            'bf-react-resize': ['type', 'height'], 'bf-react-log': ['type', 'level', 'text'],
        };
        const ALLOWED_IN: Record<string, string[]> = {
            'bf-reply': ['type', 'id', 'ok', 'value', 'error'], 'bf-state': ['type', 'vars', 'strings'],
            'bf-react-props': ['type', 'props'], 'bf-react-result': ['type', 'id', 'ok'],
        };
        const bases = [
            { type: 'bf-call', id: 1, op: 'query', name: 'search', args: {} },
            { type: 'bf-reply', id: 1, ok: true, value: 1, error: { code: 'x' } },
            { type: 'bf-state', vars: {}, strings: {} },
            { type: 'bf-react-event', event: 'pick', value: 1, id: 2 },
        ];
        for (let seed = 1; seed <= 400; seed += 1) {
            const rnd = seeded(seed);
            const { parent, inner, send } = setup();
            for (let i = 0; i < 10; i += 1) {
                const from = rnd() < 0.5 ? parent : inner;
                send(rnd() < 0.05 ? {} : from, hostileMessage(rnd, bases[Math.floor(rnd() * bases.length)]));
            }
            for (const [fn, allowed] of [[parent.postMessage, ALLOWED_OUT], [inner.postMessage, ALLOWED_IN]] as const) {
                for (const m of sent(fn)) {
                    const keys = allowed[String(m.type)];
                    expect(keys, `seed ${seed}: ${String(m.type)}`).toBeTruthy();
                    for (const k of Object.keys(m)) expect(keys, `seed ${seed}: key ${k}`).toContain(k);
                    if ('id' in m) expect(Number.isSafeInteger(m.id) && (m.id as number) >= 0, `seed ${seed}: id`).toBe(true);
                    if (m.type === 'bf-reply' && m.ok === false) expect(Object.keys(m.error as object)).toEqual(['code']);
                }
            }
        }
    });
});
