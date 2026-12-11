import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { studioAppsApi } from '../studioAppsApi';
import { collabApi } from '../collab/collabApi';
import type { PartSave } from '../collab/collabApi';
import { fieldsUnsavedOf, keptSelection, savedMessage } from './savedSnapshot';
import { useDataModel } from './useDataModel';
import { asBuilder } from '../collab/buildRights.testkit';

// The data model panel for one of an app's builders (the owner's schema routes answer them 403)
// and for an owner whose whole save meets a newer model or another refusal.

const t = ((_key: string, fallback?: string) => fallback ?? '') as TranslateFn;
const refused = (status: number, body: Record<string, unknown> = {}) => Object.assign(new Error(`refused ${status}`), { status, body });
const table = (name: string) => ({ id: 't1', key: 'orders', name, fields: [] });
const revs = { 'model:access': { revision: 1, by: null, at: null }, 'model:table:t1': { revision: 2, by: null, at: null } };

function mount(builder = false) {
    const hook = renderHook(() => useDataModel('a1', true, t, () => undefined), builder ? { wrapper: ({ children }) => asBuilder(children) } : {});
    return hook;
}

function renameAndSave(hook: ReturnType<typeof mount>, opts: Record<string, unknown> = {}) {
    act(() => hook.result.current.renameSelected({ ...table('Sales') }));
    return act(async () => { await hook.result.current.save({ acceptCodeErrors: true, ...opts }); });
}

describe('useDataModel with app builders', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(toast, 'error').mockImplementation(() => 0 as never);
        vi.spyOn(toast, 'success').mockImplementation(() => 0 as never);
    });

    it('a builder (403 on the owner read) loads the model from the parts route, and saves object by object', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockRejectedValue(refused(403));
        const whole = vi.spyOn(studioAppsApi, 'saveSchema');
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4, parts: revs, role: 'builder' });
        const save = vi.spyOn(collabApi, 'saveModelParts').mockImplementation(async (_id: string, saves: PartSave[]) => ({
            ok: true, version: 5, saved: saves.map((s) => ({ part: s.part, revision: 3, content: s.content })), also: [], held: [], warnings: [], repairs: [],
        }));
        const hook = mount();
        await waitFor(() => expect(hook.result.current.tables.map((x) => x.name)).toEqual(['Orders']));
        expect(toast.error).not.toHaveBeenCalled();
        await renameAndSave(hook);
        expect(whole).not.toHaveBeenCalled();
        expect(save.mock.calls[0][1].map((s) => s.part)).toEqual(['model:table:t1']);
        expect(toast.error).not.toHaveBeenCalled();
        expect(hook.result.current.dirty).toBe(false);
    });

    it('a builder whose whole save waits for the owner is not told the data model is saved', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockRejectedValue(refused(403));
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4, parts: revs, role: 'builder' });
        vi.spyOn(collabApi, 'saveModelParts').mockResolvedValue({
            ok: true, version: 4, saved: [], also: [], held: [{ changeId: 'c1', part: 'model:table:t1', reasons: ['A type changes.'] }], warnings: [], repairs: [],
        });
        vi.spyOn(toast, 'info').mockImplementation(() => 0 as never);
        const hook = mount();
        await waitFor(() => expect(hook.result.current.tables.length).toBe(1));
        await renameAndSave(hook);
        expect(toast.info).toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
    });

    it('a builder in the editor, who reads the model like the owner, saves object by object at once: never first to the owner\'s route', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4 });
        const whole = vi.spyOn(studioAppsApi, 'saveSchema');
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4, parts: revs, role: 'builder' });
        const save = vi.spyOn(collabApi, 'saveModelParts').mockImplementation(async (_id: string, saves: PartSave[]) => ({
            ok: true, version: 5, saved: saves.map((s) => ({ part: s.part, revision: 3, content: s.content })), also: [], held: [], warnings: [], repairs: [],
        }));
        const hook = mount(true);
        await waitFor(() => expect(hook.result.current.tables.length).toBe(1));
        await renameAndSave(hook);
        expect(whole).not.toHaveBeenCalled();
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('an owner whose save met a newer version saves object by object with the acknowledgements given', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4 });
        vi.spyOn(studioAppsApi, 'saveSchema').mockResolvedValue({ ok: false, conflict: true, currentVersion: 5, model: {} });
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 5, parts: revs, role: 'owner' });
        const save = vi.spyOn(collabApi, 'saveModelParts').mockResolvedValueOnce({
            ok: false, status: 409, error: 'One change needs your acknowledgement.',
            body: { code: 'golive.needs_ack', error: 'One change needs your acknowledgement.', goLive: { lines: [], missingAcks: ['k1'] } },
        });
        const hook = mount();
        await waitFor(() => expect(hook.result.current.tables.length).toBe(1));
        await renameAndSave(hook);
        // The refusal of the check opens its dialog instead of a bare toast.
        expect(hook.result.current.goLiveRefusal?.code).toBe('golive.needs_ack');
        expect(toast.error).not.toHaveBeenCalled();
        save.mockImplementation(async (_id: string, saves: PartSave[]) => ({ ok: true, version: 6, saved: saves.map((s) => ({ part: s.part, revision: 3, content: s.content })), also: [], held: [], warnings: [], repairs: [] }));
        await act(async () => { await hook.result.current.save({ acceptCodeErrors: true, goLiveAcks: ['k1'] }); });
        expect(save.mock.calls[1][2]).toEqual({ goLiveAcks: ['k1'] });
        expect(hook.result.current.dirty).toBe(false);
    });

    it('another 409 of the whole save is said as it is, never saved object by object', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockResolvedValue({ model: { tables: [table('Orders')] }, modelVersion: 4 });
        vi.spyOn(studioAppsApi, 'saveSchema').mockResolvedValue({ ok: false, conflict: true, code: 'table_busy', error: 'The table "orders" is busy.' });
        const objects = vi.spyOn(collabApi, 'saveModelParts');
        const hook = mount();
        await waitFor(() => expect(hook.result.current.tables.length).toBe(1));
        await renameAndSave(hook);
        expect(objects).not.toHaveBeenCalled();
        expect(toast.error).toHaveBeenCalledWith('The table "orders" is busy.');
    });
});

describe('what the data model panel keeps and says', () => {
    it('a reload stays on the table it was on, and falls back to the first when that one is gone', () => {
        const tables = [{ id: 't1' }, { id: 't2' }];
        expect(keptSelection('t2', tables)).toBe('t2');
        expect(keptSelection('t9', tables)).toBe('t1');
        expect(keptSelection(null, [])).toBeNull();
    });

    it('columns are unsaved only when the draft differs from the model as last saved', () => {
        const saved = [{ id: 't1', key: 'orders', fields: [{ id: 'f1', key: 'a', type: 'text', access: { roles: {} } }] }];
        expect(fieldsUnsavedOf(saved[0], saved)).toBe(false);
        expect(fieldsUnsavedOf({ ...saved[0], fields: [] }, saved)).toBe(true);
    });

    it('a save of a live app says it is live at once', () => {
        expect(savedMessage({}, t, true)).toBe('Data model saved. The app is live, so the change is live at once.');
        expect(savedMessage({}, t)).toBe('Data model saved.');
        expect(savedMessage({ restorePoints: [{}] }, t)).toBe('Data model saved. What the save took away is kept in a restore point: the table panel can put it back.');
    });

    it('a builder\'s save that waits for the owner is not called saved or live; one saved in part says only that part is', () => {
        expect(savedMessage({ heldParts: 1, savedParts: 0 }, t, true)).toBeNull();
        expect(savedMessage({ heldParts: 1, savedParts: 2 }, t, true)).toBe('The other changes are saved and live at once; the rest waits for the owner.');
        expect(savedMessage({ heldParts: 1, savedParts: 2 }, t)).toBe('The other changes are saved; the rest waits for the owner.');
    });

    it('loading the model again after a step on the server keeps the table shown', async () => {
        vi.spyOn(studioAppsApi, 'getSchema').mockResolvedValue({ model: { tables: [table('Orders'), { id: 't2', key: 'notes', name: 'Notes', fields: [] }] }, modelVersion: 4 });
        const hook = mount();
        await waitFor(() => expect(hook.result.current.selectedId).toBe('t1'));
        act(() => hook.result.current.setSelectedId('t2'));
        await act(async () => { await hook.result.current.reload(); });
        expect(hook.result.current.selectedId).toBe('t2');
    });
});
