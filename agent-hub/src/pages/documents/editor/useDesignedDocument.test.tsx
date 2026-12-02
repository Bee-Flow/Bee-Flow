import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { StudioDocument } from '../documentQueries';
import type { CanvasHandle } from '../DocumentCanvas';
import useDesignedDocument from './useDesignedDocument';
import { AUTOSAVE_MS } from '../useDocumentAutosave';

/**
 * An open designed document and a colleague saving the same one: whatever
 * moves the editor on to a newer revision (a refused settings save, a value
 * filled in on the form), the text typed next is saved from the revision the
 * frame shows, so the colleague's text is merged, never saved over. Alone, the
 * same steps never make anybody conflict with themselves.
 */

const DOC = { id: 'd1', userId: 'u1', name: 'Offer', docType: 'report', bodyHtml: '<p>a</p><p>b</p>', css: '', settings: {}, versionId: 'v1', editable: true } as unknown as StudioDocument;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The document server: what a read answers, and the answers to the next saves, in turn. */
const server = {
    latest: DOC as StudioDocument,
    answers: [] as Response[],
    saves: [] as Array<Record<string, unknown>>,
};

let fetchSpy: MockInstance<typeof fetch>;

function setup() {
    const canvas = { current: { flush: async () => undefined, invalidate: () => undefined, patchSections: async () => ({ missing: [] }) } as unknown as CanvasHandle };
    return renderHook(() => useDesignedDocument({ initial: DOC, canvasRef: canvas, workspaceRef: { current: {} } }));
}

type Hook = ReturnType<typeof setup>;

const saved = (doc: Partial<StudioDocument> & Record<string, unknown>) => json(200, { document: { ...DOC, ...doc } });

async function type(h: Hook, html: string) {
    await act(async () => { h.result.current.autosave.markDirty(html); await vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 100); });
}

async function fillIn(h: Hook, versionId: string) {
    await act(async () => { h.result.current.fillSynced({ versionId }); await vi.advanceTimersByTimeAsync(1000); });
}

const lastSave = () => server.saves.at(-1);

beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sessionStorage.clear();
    Object.assign(server, { latest: DOC, answers: [], saves: [] });
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        if (init?.method !== 'PATCH') return json(200, { document: server.latest });
        server.saves.push(JSON.parse(String(init.body)));
        return server.answers.shift() ?? json(500, { error: 'no answer prepared' });
    });
});
afterEach(() => {
    fetchSpy.mockRestore();
    vi.useRealTimers();
});

describe('useDesignedDocument: the revision typing is saved from', () => {
    it('a settings save refused because a colleague saved first: what is typed next is merged with their text', async () => {
        const h = setup();
        server.latest = { ...DOC, bodyHtml: '<p>a</p><p>b by a colleague</p>', versionId: 'v2' };
        server.answers.push(json(409, { error: 'changed', code: 'document_conflict' }));
        await act(async () => { await h.result.current.savePatch({ settings: { tone: 'formal' } }).catch(() => undefined); });
        server.answers.push(saved({ versionId: 'v3' }));
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v1', merge: true });
    });

    it('a value filled in after a merge the frame could not show leaves the next save merging', async () => {
        const h = setup();
        server.answers.push(saved({ bodyHtml: '<p>a mine</p><p>b by a colleague</p>', versionId: 'v3', merge: { merged: true, fromOthers: [], othersOutsideSections: true, sentVersionId: 'sent' } }));
        await type(h, '<p>a mine</p><p>b</p>');
        expect(h.result.current.mergedUnseen).toBe(true);
        server.latest = { ...DOC, bodyHtml: '<p>a mine</p><p>b by a colleague</p>', versionId: 'v4' };
        await fillIn(h, 'v4');
        server.answers.push(saved({ versionId: 'v5' }));
        await type(h, '<p>a mine 2</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine 2</p><p>b</p>', expectedVersionId: 'sent', merge: true });
    });

    it('alone: a value filled in moves the editor on, so the next save is a plain one on that revision', async () => {
        const h = setup();
        server.latest = { ...DOC, versionId: 'v2' };
        await fillIn(h, 'v2');
        server.answers.push(saved({ versionId: 'v3' }));
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v2', merge: true });
    });

    it('alone: after a settings save, typing is saved on the revision that save made', async () => {
        const h = setup();
        server.answers.push(saved({ settings: { tone: 'formal' }, versionId: 'v2' }));
        await act(async () => { await h.result.current.savePatch({ settings: { tone: 'formal' } }); });
        server.answers.push(saved({ versionId: 'v3' }));
        await type(h, '<p>a mine</p><p>b</p>');
        expect(lastSave()).toEqual({ bodyHtml: '<p>a mine</p><p>b</p>', expectedVersionId: 'v2', merge: true });
    });
});
