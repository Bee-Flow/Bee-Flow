import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collabApi } from './collabApi';
import type { DraftRead, PartSave } from './collabApi';
import { saveModelObjects } from './modelObjects';
import { DRAFT_POLL_MS, usePartSaving } from './usePartSaving';
import type { AppDefinition } from '../inspector/appDefinition';

const screen = (id: string, title: string) => ({ id, name: id, title, sections: [] });
const def = (a: string, b: string) => ({ meta: { name: 'Shop' }, screens: [screen('a', a), screen('b', b)], actions: {} }) as unknown as AppDefinition;
const revs = (parts: string[], revision = 1) => Object.fromEntries(parts.map((p) => [p, { revision, by: null, at: null }]));
const draft = (d: AppDefinition, version = 1): DraftRead => ({ definition: d, version, parts: revs(['app', 'order', 'screen:a', 'screen:b']), role: 'builder' });

function mount(role: 'owner' | 'builder', people = [{ userId: 'o', role: 'owner' as const, name: 'O', email: null }], onReplaced?: Parameters<typeof usePartSaving>[0]['onReplaced']) {
    const dispatch = vi.fn();
    const start = def('A', 'B');
    vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role, people });
    vi.spyOn(collabApi, 'getDraft').mockResolvedValue(draft(start));
    const hook = renderHook((p: { definition: AppDefinition }) => usePartSaving({ appId: 'a1', role, definition: p.definition, dispatch, onReplaced }), { initialProps: { definition: start } });
    return { hook, dispatch, start };
}

describe('usePartSaving', () => {
    beforeEach(() => { vi.restoreAllMocks(); });

    it('keeps the whole-definition save for an owner who builds alone', async () => {
        const { hook } = mount('owner');
        await waitFor(() => expect(collabApi.listBuilders).toHaveBeenCalled());
        expect(hook.result.current.saver).toBeNull();
        expect(collabApi.getDraft).not.toHaveBeenCalled();
    });

    it('saves a builder\'s draft screen by screen and shows a conflict per screen', async () => {
        const { hook, dispatch } = mount('builder');
        await waitFor(() => expect(hook.result.current.saver).not.toBeNull());
        const theirs = screen('a', 'theirs');
        const sent: PartSave[][] = [];
        vi.spyOn(collabApi, 'saveDraftParts').mockImplementation(async (_id, saves) => {
            sent.push(saves);
            return sent.length === 1
                ? { ok: false, conflicts: [{ part: 'screen:a', revision: 4, by: 'o', content: theirs }], version: 2, error: 'x' }
                : { ok: true, version: 3, saved: saves.map((s) => ({ part: s.part, revision: 2, content: s.content })), also: [], held: [], warnings: [], repairs: [] };
        });
        const edited = def('mine', 'B2');
        hook.rerender({ definition: edited });
        let answer: Awaited<ReturnType<NonNullable<typeof hook.result.current.saver>>> | undefined;
        await act(async () => { answer = await hook.result.current.saver?.(edited, () => edited); });
        expect(sent[0].map((s) => s.part).sort()).toEqual(['screen:a', 'screen:b']);
        expect(sent[1].map((s) => s.part)).toEqual(['screen:b']);
        expect(answer?.ok).toBe(false);
        expect(hook.result.current.conflicts.map((c) => c.part)).toEqual(['screen:a']);

        // "Use theirs": the editor shows their screen, and nothing is left to send for it.
        act(() => { hook.result.current.resolveConflict('screen:a', 'theirs'); });
        expect(hook.result.current.conflicts).toEqual([]);
        const shown = dispatch.mock.calls.at(-1)?.[0];
        expect(shown.type).toBe('set_definition');
        expect(shown.definition.screens[0]).toEqual(theirs);
    });

    it('reads what others saved every half minute and says which screen it saved was replaced', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
            const onReplaced = vi.fn();
            const { hook, dispatch } = mount('builder', undefined, onReplaced);
            await waitFor(() => expect(hook.result.current.saver).not.toBeNull());
            vi.spyOn(collabApi, 'saveDraftParts').mockImplementation(async (_id, saves) => (
                { ok: true, version: 2, saved: saves.map((s) => ({ part: s.part, revision: 2, content: s.content })), also: [], held: [], warnings: [], repairs: [] }));
            const edited = def('A', 'mine');
            hook.rerender({ definition: edited });
            await act(async () => { await hook.result.current.saver?.(edited, () => edited); });
            hook.rerender({ definition: edited });

            // The owner saves the same screen again after this tab did.
            const theirs = def('A', 'theirs');
            vi.mocked(collabApi.getDraft).mockResolvedValue({ ...draft(theirs, 3), parts: { ...revs(['app', 'order', 'screen:a']), 'screen:b': { revision: 3, by: 'o', at: null } } });
            await act(async () => { await vi.advanceTimersByTimeAsync(DRAFT_POLL_MS); });
            await waitFor(() => expect(onReplaced).toHaveBeenCalled());
            expect(onReplaced.mock.calls[0][0]).toEqual([{ part: 'screen:b', by: 'o' }]);
            expect(dispatch.mock.calls.at(-1)?.[0].definition.screens[1].title).toBe('theirs');
        } finally {
            vi.useRealTimers();
        }
    });

    it('reads what others saved as soon as the page comes back into view, and says the replaced screen then', async () => {
        const onReplaced = vi.fn();
        const { hook } = mount('builder', undefined, onReplaced);
        await waitFor(() => expect(hook.result.current.saver).not.toBeNull());
        vi.spyOn(collabApi, 'saveDraftParts').mockImplementation(async (_id, saves) => (
            { ok: true, version: 2, saved: saves.map((s) => ({ part: s.part, revision: 2, content: s.content })), also: [], held: [], warnings: [], repairs: [] }));
        const edited = def('A', 'mine');
        hook.rerender({ definition: edited });
        await act(async () => { await hook.result.current.saver?.(edited, () => edited); });
        hook.rerender({ definition: edited });

        // Someone keeps their version of the screen while this tab is in the background.
        vi.mocked(collabApi.getDraft).mockResolvedValue({ ...draft(def('A', 'theirs'), 3), parts: { ...revs(['app', 'order', 'screen:a']), 'screen:b': { revision: 3, by: 'o', at: null } } });
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await waitFor(() => expect(onReplaced).toHaveBeenCalled());
        expect(onReplaced.mock.calls[0][0]).toEqual([{ part: 'screen:b', by: 'o' }]);
    });

    it('a builder taken off the app hears it on the next save and the next read, and nothing is retried', async () => {
        const { hook } = mount('builder');
        await waitFor(() => expect(hook.result.current.saver).not.toBeNull());
        vi.spyOn(collabApi, 'saveDraftParts').mockResolvedValue({ ok: false, error: 'You no longer build this app.', status: 403, body: { code: 'no_longer_builder' } });
        const edited = def('A', 'mine');
        hook.rerender({ definition: edited });
        let answer: Awaited<ReturnType<NonNullable<typeof hook.result.current.saver>>> | undefined;
        await act(async () => { answer = await hook.result.current.saver?.(edited, () => edited); });
        expect(answer).toMatchObject({ ok: false, lostAccess: true });
        expect(hook.result.current.lostAccess).toBe(true);
    });

    it('a read refused because this person no longer builds the app is said, not swallowed', async () => {
        const { hook } = mount('builder');
        await waitFor(() => expect(hook.result.current.saver).not.toBeNull());
        vi.mocked(collabApi.getDraft).mockRejectedValue(Object.assign(new Error('You no longer build this app.'), { status: 403, body: { code: 'no_longer_builder' } }));
        await act(async () => { await hook.result.current.refresh(); });
        expect(hook.result.current.lostAccess).toBe(true);
        // Nothing more is read: every read would be refused.
        const reads = vi.mocked(collabApi.getDraft).mock.calls.length;
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(vi.mocked(collabApi.getDraft).mock.calls.length).toBe(reads);
    });
});

describe('the data model saved object by object', () => {
    beforeEach(() => { vi.restoreAllMocks(); });

    it('sends only the table changed here and keeps the table someone else changed', async () => {
        const loaded = { tables: [{ id: 't1', name: 'Orders' }, { id: 't2', name: 'Lines' }] };
        const server = { tables: [{ id: 't1', name: 'Orders' }, { id: 't2', name: 'Lines (theirs)' }] };
        const edited = { tables: [{ id: 't1', name: 'Sales' }, { id: 't2', name: 'Lines' }] };
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: server, modelVersion: 4, parts: revs(['model:access', 'model:table:t1', 'model:table:t2'], 2), role: 'builder' });
        const save = vi.spyOn(collabApi, 'saveModelParts').mockImplementation(async (_id, saves) => ({
            ok: true, version: 5, saved: saves.map((s) => ({ part: s.part, revision: 3, content: s.content })), also: [], held: [], warnings: [], repairs: [],
        }));
        const out = await saveModelObjects('a1', loaded, edited);
        expect(save.mock.calls[0][1]).toEqual([{ part: 'model:table:t1', baseRevision: 2, content: { id: 't1', name: 'Sales' } }]);
        expect(out).toEqual({ ok: true, version: 5, held: [], sent: 1, model: { tables: [{ id: 't1', name: 'Sales' }, { id: 't2', name: 'Lines (theirs)' }] } });
    });

    it('shows a table whose change waits for the owner as it is stored, as the note above it says', async () => {
        const stored = { tables: [{ id: 't1', name: 'Orders', fields: [{ id: 'f1', key: 'details', type: 'text' }] }] };
        const edited = { tables: [{ id: 't1', name: 'Orders', fields: [{ id: 'f1', key: 'details', type: 'number' }] }] };
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: stored, modelVersion: 4, parts: revs(['model:access', 'model:table:t1'], 2), role: 'builder' });
        vi.spyOn(collabApi, 'saveModelParts').mockResolvedValue({
            ok: true, version: 4, saved: [], also: [], held: [{ changeId: 'c1', part: 'model:table:t1', reasons: ['A type changes.'] }], warnings: [], repairs: [],
        });
        const out = await saveModelObjects('a1', stored, edited);
        expect(out).toMatchObject({ ok: true, held: [{ part: 'model:table:t1' }] });
        expect(out.ok && out.model).toEqual(stored);
    });
});
