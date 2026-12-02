import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudioDocument } from '../documentQueries';
import type { CanvasHandle } from '../DocumentCanvas';

/**
 * An open designed document and a colleague saving the same one: whatever
 * moves the editor on to a newer revision (a refused settings save, a value
 * filled in on the form), the text typed next is saved from the revision the
 * frame shows, so the colleague's text is merged, never saved over. Alone, the
 * same steps never make anybody conflict with themselves.
 */

const { api } = vi.hoisted(() => ({
    api: { updateDocument: vi.fn(), getDocument: vi.fn(), fetchPreviewHtml: vi.fn(), downloadPdf: vi.fn(), downloadPptx: vi.fn(), fetchRendered: vi.fn() },
}));
vi.mock('../documentsApi', () => api);

const { default: useDesignedDocument } = await import('./useDesignedDocument');
const { AUTOSAVE_MS } = await import('../useDocumentAutosave');

const DOC = { id: 'd1', userId: 'u1', name: 'Offer', docType: 'report', bodyHtml: '<p>a</p><p>b</p>', css: '', settings: {}, versionId: 'v1', editable: true } as unknown as StudioDocument;
const conflict = () => Object.assign(new Error('changed'), { status: 409, code: 'document_conflict' });

function setup() {
    const canvas = { current: { flush: async () => undefined, invalidate: () => undefined, patchSections: async () => ({ missing: [] }) } as unknown as CanvasHandle };
    return renderHook(() => useDesignedDocument({ initial: DOC, canvasRef: canvas, workspaceRef: { current: {} } }));
}

type Hook = ReturnType<typeof setup>;

async function type(h: Hook, html: string) {
    await act(async () => { h.result.current.autosave.markDirty(html); await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 100); });
}

async function fillIn(h: Hook, versionId: string) {
    await act(async () => { h.result.current.fillSynced({ versionId }); await vi.advanceTimersByTimeAsync(1000); });
}

const lastSave = () => api.updateDocument.mock.calls.at(-1)?.[1];

beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    for (const f of Object.values(api)) f.mockReset();
    sessionStorage.clear();
});
afterEach(() => { vi.useRealTimers(); });

describe('useDesignedDocument: the revision typing is saved from', () => {
    it('a settings save refused because a colleague saved first: what is typed next is merged with their text', async () => {
        const h = setup();
        api.updateDocument.mockRejectedValueOnce(conflict());
        api.getDocument.mockResolvedValue({ ...DOC, bodyHtml: '<p>a</p><p>b by a colleague</p>', versionId: 'v2' });
        await act(async () => { await h.result.current.savePatch({ settings: { tone: 'formal' } }).catch(() => undefined); });
        api.updateDocument.mockResolvedValue({ ...DOC, versionId: 'v3' });
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v1', merge: true });
    });

    it('a value filled in after a merge the frame could not show leaves the next save merging', async () => {
        const h = setup();
        api.updateDocument.mockResolvedValueOnce({ ...DOC, bodyHtml: '<p>a mine</p><p>b by a colleague</p>', versionId: 'v3', merge: { merged: true, fromOthers: [], othersOutsideSections: true, sentVersionId: 'sent' } });
        await type(h, '<p>a mine</p><p>b</p>');
        expect(h.result.current.mergedUnseen).toBe(true);
        api.getDocument.mockResolvedValue({ ...DOC, bodyHtml: '<p>a mine</p><p>b by a colleague</p>', versionId: 'v4' });
        await fillIn(h, 'v4');
        api.updateDocument.mockResolvedValue({ ...DOC, versionId: 'v5' });
        await type(h, '<p>a mine 2</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine 2</p><p>b</p>', expectedVersionId: 'sent', merge: true });
    });

    it('alone: a value filled in moves the editor on, so the next save is a plain one on that revision', async () => {
        const h = setup();
        api.getDocument.mockResolvedValue({ ...DOC, versionId: 'v2' });
        await fillIn(h, 'v2');
        api.updateDocument.mockResolvedValue({ ...DOC, versionId: 'v3' });
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v2', merge: true });
    });

    it('alone: after a settings save, typing is saved on the revision that save made', async () => {
        const h = setup();
        api.updateDocument.mockResolvedValueOnce({ ...DOC, settings: { tone: 'formal' }, versionId: 'v2' });
        await act(async () => { await h.result.current.savePatch({ settings: { tone: 'formal' } }); });
        api.updateDocument.mockResolvedValue({ ...DOC, versionId: 'v3' });
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v2', merge: true });
    });
});
