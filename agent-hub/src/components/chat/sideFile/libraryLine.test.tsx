import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper, withQueryClient } from '@/test/queryWrapper';
import { fileVersionsOf } from './fileVersions';
import { LibraryLineContext, libraryDocumentOf, useLibraryLine } from './libraryLine';
import PanelVersionLabel from '../sources/PanelVersionLabel';

/** What GET /api/studio-documents/lib-1/file answers, one call at a time. */
const getLibraryFile = vi.fn();
const answer = async (url: string) => {
    if (!String(url).includes('/api/studio-documents/lib-1/file')) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(await getLibraryFile()), { headers: { 'Content-Type': 'application/json' } });
};

/**
 * A file of Documents in the chat (Edit put it there at version 3, Bee made version 4): the panel beside the chat has
 * all four versions, as Documents numbers and names them, so "Version 1" in the card's list shows version 1.
 */
const NAME = 'Kwartaaloverzicht.xlsx';
const key = (n: number) => `users/u1/library/lib-1/v${n}.xlsx`;
const card = (version: number) => ({
    name: NAME, url: `/api/studio-documents/lib-1/file/download?version=${version}`, source: version === 3 ? 'library_file' : 'office_edit',
    officeOf: { name: NAME, version, storageKey: key(version), library: { documentId: 'lib-1' } },
});
const CHAT = [{ role: 'assistant', files: [card(3)], fileOpen: { documentId: 'lib-1' } }, { role: 'user', content: 'add VAT' }, { role: 'assistant', files: [card(4)] }];
const v = (version: number, by: string, extra: Record<string, unknown> = {}) => ({ version, by, format: 'xlsx', size: 1, createdAt: '2026-12-03T23:3' + version + ':00Z', storageKey: key(version), url: `/x/${version}`, ...extra });
const view = (versions: unknown[], canEdit = true) => ({ document: { id: 'lib-1', name: NAME, userId: 'u1' }, canEdit, versions });

beforeEach(() => {
    getLibraryFile.mockReset().mockResolvedValue(view([v(1, 'upload', { createdBy: 'u1' }), v(2, 'edit'), v(3, 'restore', { from: 1 }), v(4, 'edit')]));
    vi.stubGlobal('fetch', vi.fn(answer));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a file of Documents beside the chat', () => {
    it('is known by its library file', () => {
        expect(libraryDocumentOf(CHAT, 'kwartaaloverzicht.xlsx')).toBe('lib-1');
        expect(libraryDocumentOf(CHAT, 'Other.xlsx')).toBeNull();
    });

    it('has every version of the library, not only the ones the chat holds', async () => {
        const { result } = renderHook(() => useLibraryLine(CHAT, NAME), { wrapper: queryWrapper() });
        await waitFor(() => expect(fileVersionsOf(result.current.messages, NAME).map((x) => x.version)).toEqual([1, 2, 3, 4]));
        expect(result.current.documentId).toBe('lib-1');
    });

    it('asks the library again when the chat holds a newer version than it said', async () => {
        getLibraryFile.mockResolvedValueOnce(view([v(1, 'upload'), v(2, 'edit'), v(3, 'restore', { from: 1 })]));
        renderHook(() => useLibraryLine(CHAT, NAME), { wrapper: queryWrapper() });
        await waitFor(() => expect(getLibraryFile).toHaveBeenCalledTimes(2));
    });

    it('for a reader the chat\'s own copies stay the versions', async () => {
        getLibraryFile.mockResolvedValue(view([v(1, 'upload'), v(2, 'edit'), v(3, 'edit')], false));
        const { result } = renderHook(() => useLibraryLine(CHAT, NAME), { wrapper: queryWrapper() });
        await waitFor(() => expect(getLibraryFile).toHaveBeenCalled());
        expect(fileVersionsOf(result.current.messages, NAME).map((x) => x.version)).toEqual([3, 4]);
        expect(result.current.documentId).toBeNull();
    });

    it('the panel\'s version menu lists the library\'s versions with what each is', async () => {
        const user = userEvent.setup();
        const onStep = vi.fn();
        render(withQueryClient(
            <LibraryLineContext.Provider value="lib-1">
                <PanelVersionLabel name={NAME} label="Version 4 of 4" shown={4} onStep={onStep} />
            </LibraryLineContext.Provider>,
        ));
        await user.click(await screen.findByRole('button', { name: 'Version 4 of 4: show all versions' }));
        expect(await screen.findByRole('button', { name: /Open version 3 of Kwartaaloverzicht.xlsx, .* · Restored from version 1/ })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /^Open version 1 of Kwartaaloverzicht.xlsx/ }));
        expect(onStep).toHaveBeenCalledWith(1);
    });
});
