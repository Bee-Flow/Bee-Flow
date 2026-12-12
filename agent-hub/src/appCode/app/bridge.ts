/**
 * Inside the sealed frame of a code component: the calls of `@beeflow/app` to the app page and
 * what the page tells the frame back (marketing/reactBlock/sealedRelay.ts passes both, the app
 * page's runtime/code/capabilityBroker.ts answers).
 *
 *   call(op, name, args)  posts { type: 'bf-call', id, op, name, args } and resolves the answer
 *                         { ok: true, value } or { ok: false, error: { code } }; never rejects.
 *                         `timeout` after CALL_TIMEOUT_MS, `busy` past CALL_MAX_PENDING waiting,
 *                         `bad_call` for a value that cannot be posted
 *   receive(data)         a message from the parent: a `bf-reply` settles its call, a `bf-state`
 *                         replaces the variables and texts the frame reads
 *   state() / subscribe   the latest { vars, strings }, and a listener for changes
 * Ids count up from 1 and are never reused within the document.
 */

const CALL_TIMEOUT_MS = 120_000;
const CALL_MAX_PENDING = 32;

type CallAnswer = { ok: true; value: unknown } | { ok: false; error: { code: string } };
type FrameState = { vars: Record<string, unknown>; strings: Record<string, string> };

export interface Bridge {
    call: (op: 'emit' | 'query' | 'setVar' | 'navigate', name: string, args?: unknown) => Promise<CallAnswer>;
    receive: (data: unknown) => void;
    state: () => FrameState;
    subscribe: (listener: () => void) => () => void;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const failed = (code: string): CallAnswer => ({ ok: false, error: { code } });

export function createBridge(post: (message: Record<string, unknown>) => void, timeoutMs: number = CALL_TIMEOUT_MS, maxPending: number = CALL_MAX_PENDING): Bridge {
    const pending = new Map<number, { resolve: (a: CallAnswer) => void; timer: ReturnType<typeof setTimeout> }>();
    const listeners = new Set<() => void>();
    let current: FrameState = { vars: {}, strings: {} };
    let nextId = 1;
    const finish = (id: number, answer: CallAnswer) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.resolve(answer);
    };
    return {
        call(op, name, args) {
            if (pending.size >= maxPending) return Promise.resolve(failed('busy'));
            const id = nextId;
            nextId += 1;
            return new Promise<CallAnswer>((resolve) => {
                pending.set(id, { resolve, timer: setTimeout(() => finish(id, failed('timeout')), timeoutMs) });
                try {
                    post({ type: 'bf-call', id, op, name, args: args === undefined ? null : args });
                } catch {
                    finish(id, failed('bad_call'));
                }
            });
        },
        receive(data) {
            if (!isObj(data)) return;
            if (data.type === 'bf-reply' && typeof data.id === 'number') {
                const code = isObj(data.error) && typeof data.error.code === 'string' ? data.error.code : 'failed';
                finish(data.id, data.ok === true ? { ok: true, value: data.value ?? null } : failed(code));
                return;
            }
            if (data.type !== 'bf-state') return;
            const strings: Record<string, string> = {};
            for (const [k, v] of Object.entries(isObj(data.strings) ? data.strings : {})) if (typeof v === 'string') strings[k] = v;
            current = { vars: isObj(data.vars) ? { ...data.vars } : {}, strings };
            for (const l of listeners) l();
        },
        state: () => current,
        subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}
