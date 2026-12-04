/**
 * A sealed component's `emit(event, value)` (App Studio's react_block), inside the frame.
 *
 * emit posts `{ type: 'bf-react-event', event, value, id }` to the parent and returns a promise
 * of `{ ok }`. The parent answers `{ type: 'bf-react-result', id, ok }` once the wired action is
 * over (entry.ts hands that message to `settle`); ok is true only for a literal true. The promise
 * never rejects: a block that ignores it, as every block did before it existed, sees no
 * unhandled rejection. It settles `{ ok: false }`
 *   - at once for an event name the parent would refuse, a value that cannot be posted, or
 *     when EMIT_MAX_PENDING emits are already waiting;
 *   - after EMIT_TIMEOUT_MS without an answer (an answer after that is ignored).
 * Ids count up from 1 and are never reused within the document.
 */

/** Long enough for a server step or an AI call; a block that waits longer shows it as failed. */
export const EMIT_TIMEOUT_MS = 120_000;
/** At most this many emits wait for an answer at once. */
export const EMIT_MAX_PENDING = 32;
const MAX_EVENT_NAME = 40;

export interface EmitResult { ok: boolean }

export interface Emitter {
    emit: (event: unknown, value?: unknown) => Promise<EmitResult>;
    /** An answer from the parent: settles the emit of that id, if it still waits. */
    settle: (data: { id?: unknown; ok?: unknown }) => void;
}

export function createEmitter(
    post: (message: Record<string, unknown>) => void,
    reportError: (err: unknown) => void,
    timeoutMs: number = EMIT_TIMEOUT_MS,
    maxPending: number = EMIT_MAX_PENDING,
): Emitter {
    const pending = new Map<number, { resolve: (r: EmitResult) => void; timer: ReturnType<typeof setTimeout> }>();
    let nextId = 1;
    const finish = (id: number, ok: boolean) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.resolve({ ok });
    };
    const emit = (event: unknown, value?: unknown): Promise<EmitResult> => {
        if (typeof event !== 'string' || !event || event.length > MAX_EVENT_NAME) return Promise.resolve({ ok: false });
        if (pending.size >= maxPending) return Promise.resolve({ ok: false });
        const id = nextId;
        nextId += 1;
        return new Promise<EmitResult>((resolve) => {
            pending.set(id, { resolve, timer: setTimeout(() => finish(id, false), timeoutMs) });
            try {
                post({ type: 'bf-react-event', event, value: value === undefined ? null : value, id });
            } catch (err) {
                // A value that cannot be cloned (a function, a DOM node) never leaves the frame.
                reportError(err);
                finish(id, false);
            }
        });
    };
    const settle = (data: { id?: unknown; ok?: unknown }) => {
        if (typeof data.id === 'number' && Number.isSafeInteger(data.id)) finish(data.id, data.ok === true);
    };
    return { emit, settle };
}
