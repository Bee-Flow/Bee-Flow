import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmitter, EMIT_MAX_PENDING, EMIT_TIMEOUT_MS } from './emitter';

function setup(timeoutMs?: number, maxPending?: number) {
    const posted: Array<Record<string, unknown>> = [];
    const errors: unknown[] = [];
    const emitter = createEmitter((m) => { posted.push(m); }, (e) => { errors.push(e); }, timeoutMs, maxPending);
    return { ...emitter, posted, errors };
}

afterEach(() => { vi.useRealTimers(); });

describe('createEmitter (a sealed block\'s emit)', () => {
    it('posts the event with a fresh integer id and settles with the answer for that id only', async () => {
        const { emit, settle, posted } = setup();
        const first = emit('save', { n: 1 });
        const second = emit('save');
        expect(posted).toEqual([
            { type: 'bf-react-event', event: 'save', value: { n: 1 }, id: 1 },
            { type: 'bf-react-event', event: 'save', value: null, id: 2 },
        ]);
        settle({ id: 2, ok: true });
        settle({ id: 1, ok: 'yes' }); // anything but a literal true is a failure
        await expect(second).resolves.toEqual({ ok: true });
        await expect(first).resolves.toEqual({ ok: false });
        settle({ id: 1, ok: true }); // settled already: nothing changes, nothing throws
    });

    it('ignores answers with an id it never gave out, or no number at all', async () => {
        const { emit, settle } = setup(50);
        vi.useFakeTimers();
        const p = emit('save');
        settle({ id: 99, ok: true });
        settle({ id: '1', ok: true });
        settle({ id: 1.5, ok: true });
        vi.advanceTimersByTime(50);
        await expect(p).resolves.toEqual({ ok: false });
    });

    it('settles false after the time-out, so a block never hangs, and drops a late answer', async () => {
        vi.useFakeTimers();
        const { emit, settle } = setup();
        const p = emit('save');
        vi.advanceTimersByTime(EMIT_TIMEOUT_MS);
        await expect(p).resolves.toEqual({ ok: false });
        settle({ id: 1, ok: true });
        expect(EMIT_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
    });

    it('caps the emits that wait: one more settles false at once and is never posted', async () => {
        const { emit, settle, posted } = setup(undefined, EMIT_MAX_PENDING);
        const waiting = Array.from({ length: EMIT_MAX_PENDING }, () => emit('save'));
        await expect(emit('save')).resolves.toEqual({ ok: false });
        expect(posted).toHaveLength(EMIT_MAX_PENDING);
        settle({ id: 1, ok: true });
        await expect(waiting[0]).resolves.toEqual({ ok: true });
        void emit('save'); // room again
        expect(posted).toHaveLength(EMIT_MAX_PENDING + 1);
    });

    it('refuses a bad name or a value that cannot be posted with ok false, never a rejection', async () => {
        const posted: unknown[] = [];
        const errors: unknown[] = [];
        const { emit } = createEmitter((m) => {
            if (typeof (m.value as { fn?: unknown } | null)?.fn === 'function') throw new Error('DataCloneError');
            posted.push(m);
        }, (e) => { errors.push(e); });
        await expect(emit('')).resolves.toEqual({ ok: false });
        await expect(emit('x'.repeat(41))).resolves.toEqual({ ok: false });
        await expect(emit(42)).resolves.toEqual({ ok: false });
        await expect(emit('save', { fn: () => 1 })).resolves.toEqual({ ok: false });
        expect(posted).toEqual([]);
        expect(errors).toHaveLength(1);
    });
});
