import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unwrapRow } from './unwrapRow';
import type { AutomationRow } from './useBuilderHydration';
import useVisualSave from './useVisualSave';

const graph = (x: number) => ({ trigger: { kind: 'manual', id: 'm', position: { x, y: 120 } }, steps: [] });
const answer = (x: number) => ({ automation: { id: 'flow', definition: graph(x), draftRevision: `revision-${x}` } });

function deferred<T>() {
    let finish!: (value: T) => void;
    const promise = new Promise<T>(resolve => { finish = resolve; });
    return { finish, promise };
}

function mount() {
    const currentRow = { current: answer(0).automation as AutomationRow };
    const updateOne = vi.fn<(id: string, patch: unknown) => Promise<unknown>>(async () => answer(1));
    const setDraft = vi.fn();
    const options = {
        updateOne, unwrapRow, currentRow, setDraft, markServerConfirmed: vi.fn(),
        adoptRow: (a: AutomationRow) => { currentRow.current = a; },
        ensureAutomationCreated: async () => 'flow',
        isStep: false, unavailable: 'Save failed', readOnlyRef: { current: false },
        adoptSaveValidation: vi.fn(), adoptSaveRejection: vi.fn(), noteManagedRefusal: () => false,
    };
    return { ...renderHook(() => useVisualSave(options)), ...options };
}

describe('one writer for the entire draft', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('protects edits made after a test discovers a stale but previously clean tab', async () => {
        const { result, updateOne } = mount();
        const error = { code: 'automation_changed' };
        act(() => { result.current.noteActionRefusal(error); });
        expect(result.current.savingState).toBe('error');
        await expect(result.current.forceSaveNow()).rejects.toBe(error);
        act(() => result.current.applyVisualDraft(graph(2)));
        await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
        expect(updateOne).not.toHaveBeenCalled();
        expect(result.current.queue.pending?.definition).toEqual(graph(2));
    });

    it('does not let the earlier drag overwrite an inspector save, including on unmount', async () => {
        const { result, updateOne, unmount } = mount();
        act(() => result.current.applyVisualDraft(graph(42)));
        await act(async () => { await result.current.savePatch({ definition: graph(1) }); });
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); await result.current.forceSaveNow(); });
        expect(result.current.queue.dirty).toBe(false);
        unmount();
        expect(updateOne).toHaveBeenCalledExactlyOnceWith('flow', { definition: graph(1), expectedRevision: 'revision-0' });
    });

    it('coalesces edits behind a slow save, includes a rename and makes every flush wait for the newest revision', async () => {
        const { result, updateOne, setDraft } = mount();
        const first = deferred<unknown>();
        const last = deferred<unknown>();
        updateOne.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
        await act(async () => {
            result.current.applyVisualDraft(graph(1));
            await vi.advanceTimersByTimeAsync(501);
        });
        expect(updateOne).toHaveBeenCalledTimes(1);
        const ready = vi.fn();
        let flush!: Promise<void>;
        await act(async () => {
            result.current.applyVisualDraft(graph(2));
            void result.current.savePatch({ title: 'Reviewed' });
            result.current.applyVisualDraft(graph(3));
            flush = result.current.forceSaveNow().then(ready);
            first.finish(answer(1));
        });
        expect(ready).not.toHaveBeenCalled();
        expect(setDraft).toHaveBeenLastCalledWith(graph(3));
        expect(result.current.savingState).toBe('saving');
        expect(updateOne).toHaveBeenCalledTimes(2);
        expect(updateOne).toHaveBeenLastCalledWith('flow', { title: 'Reviewed', definition: graph(3), expectedRevision: 'revision-1' });
        await act(async () => { last.finish(answer(3)); await flush; });
        expect(ready).toHaveBeenCalledWith(answer(3).automation);
        expect(result.current.savingState).toBe('saved');
        await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
        expect(updateOne).toHaveBeenCalledTimes(2);
        expect(result.current.savingState).toBe('idle');
    });

    it('keeps unsent fields after a network failure so the next Save can retry', async () => {
        const { result, updateOne } = mount();
        updateOne.mockRejectedValueOnce(new Error('offline'));
        await act(async () => {
            result.current.applyVisualDraft(graph(1));
            await expect(result.current.savePatch({ title: 'Local' })).rejects.toThrow('offline');
        });
        expect(result.current.savingState).toBe('error');
        expect(result.current.queue.pending).toEqual({ title: 'Local', definition: graph(1) });
        await act(async () => { await result.current.forceSaveNow(); });
        expect(updateOne).toHaveBeenLastCalledWith('flow', { expectedRevision: 'revision-0', title: 'Local', definition: graph(1) });
        expect(result.current.queue.dirty).toBe(false);
    });

    it('never retries a stale draft in the background, and keeps subsequent edits available for a copy', async () => {
        const { result, updateOne } = mount();
        const conflict = Object.assign(new Error('Changed'), { code: 'automation_changed', status: 409 });
        updateOne.mockRejectedValueOnce(conflict);
        await act(async () => {
            result.current.applyVisualDraft(graph(1));
            await vi.advanceTimersByTimeAsync(600);
            result.current.applyVisualDraft(graph(2));
            await vi.advanceTimersByTimeAsync(5000);
            await expect(result.current.forceSaveNow()).rejects.toBe(conflict);
        });
        expect(result.current.savingState).toBe('error');
        expect(result.current.queue.pending).toEqual({ definition: graph(2) });
        expect(updateOne).toHaveBeenCalledTimes(1);
        act(() => { expect(result.current.discardPending()).toBe(true); });
        expect(result.current.savingState).toBe('idle');
        expect(result.current.queue.dirty).toBe(false);
    });

    it('flushes the last pending edit once on unmount and refuses new edits after access is lost', async () => {
        const { result, updateOne, readOnlyRef, unmount } = mount();
        readOnlyRef.current = true;
        await expect(result.current.savePatch({ title: 'No' })).rejects.toThrow('Save failed');
        act(() => result.current.applyVisualDraft(graph(2)));
        expect(result.current.queue.dirty).toBe(false);
        readOnlyRef.current = false;
        act(() => result.current.applyVisualDraft(graph(1)));
        unmount();
        await vi.advanceTimersByTimeAsync(800);
        expect(updateOne).toHaveBeenCalledExactlyOnceWith('flow', { definition: graph(1), expectedRevision: 'revision-0' });
    });
});
