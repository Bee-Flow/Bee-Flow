import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { withQueryClient } from '../../test/queryWrapper';
import DocumentsPage from './DocumentsPage';
import { rowAction, rowActions, showArchive } from './library/libraryTestKit';
import { takeComposerFiles } from '@/components/chat/composerHandoff';

/**
 * What a document's menu does in the library: renaming, deleting for good from
 * the archive, archiving several with one Undo; the folders as a tree that is
 * kept over a reload; turning a Word or PDF file into a text from the page's
 * menu; and a dropped file going to a new chat instead.
 */

const api = { list: vi.fn(), deleteDocument: vi.fn(), unarchive: vi.fn(), get: vi.fn(), update: vi.fn(), makeFolder: vi.fn(), renameFolder: vi.fn(), deleteForGood: vi.fn(), importFile: vi.fn() };
let folders: Array<{ id: string; name: string; parentId: string | null }> = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The server, as far as the library asks it. */
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
    const method = init?.method || 'GET';
    const path = url.pathname.replace('/api/studio-documents', '');
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : init?.body;
    const id = path.split('/')[1] || '';
    if (url.pathname === '/auth/user') return json({ user: { id: 'me', displayName: 'Me' } });
    if (!url.pathname.startsWith('/api/studio-documents')) return json({});
    switch (`${method} ${path.replace(id, id ? ':id' : '')}`) {
        case 'GET ': return json(api.list(Object.fromEntries(url.searchParams)));
        case 'GET /:id':
            if (id === 'folders') return json({ folders });
            if (id === 'starters') return json({ starters: [] });
            return api.get(id) ? json({ document: api.get(id), people: {} }) : json({ error: 'Server error' }, 500);
        case 'POST /:id':
            if (id === 'folders') { api.makeFolder(body); return json({ folder: { id: 'new', ...(body as object) } }, 201); }
            return api.importFile((body as FormData).get('file'), (body as FormData).get('folderId')) ?? json({ error: 'no text', code: 'document_import_unreadable' }, 422);
        case 'PATCH /:id/f1': api.renameFolder((body as { name: string }).name); return json({ folder: {} });
        case 'PATCH /:id': api.update(id, body); return json({ document: { id } });
        case 'DELETE /:id': api.deleteDocument(id); return json({ success: true });
        case 'POST /:id/unarchive': api.unarchive(id); return json({ document: { id } });
        case 'DELETE /:id/permanently': api.deleteForGood(id); return json({ success: true });
        default: return json({}, 404);
    }
}

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Doc ${id}`, userId: 'me', docType: 'letter', versionId: `v-${id}`, audience: 'private', updatedAt: new Date().toISOString(), ...extra });
const FOLDERS = [{ id: 'f1', name: 'Customers', parentId: null }, { id: 'f2', name: 'De Vries', parentId: 'f1' }, { id: 'f3', name: 'De Vries', parentId: null }];

beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
    localStorage.clear();
    for (const fn of Object.values(api)) fn.mockReset();
    folders = FOLDERS;
    api.list.mockReturnValue({ documents: [row('a'), row('b')], total: 2, people: {}, categories: ['Legal', 'Sales'] });
    api.importFile.mockImplementation(() => json({ document: { id: 'new', name: 'Plan' }, picturesLeftOut: false }, 201));
    vi.stubGlobal('fetch', vi.fn(answer));
});
afterEach(() => { vi.unstubAllGlobals(); });

const opened = vi.fn();
const renderPage = () => { opened.mockReset(); return render(withQueryClient(<><DocumentsPage onDocumentChange={opened} /><Toaster /></>)); };
/** The last list request (not a type chip's one-row count). */
const lastFilter = () => api.list.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((q) => q.limit !== '1').at(-1) as Record<string, unknown>;
const placeOf = (name: string) => screen.getByTestId(`overview-place-${name}`);

describe('a document\'s menu', () => {
    it('offers the owner sharing, renaming, a copy, a project, a folder, the template file and the archive', async () => {
        renderPage();
        expect(await rowActions(userEvent.setup(), 'Doc a')).toEqual(['Open', 'Share', 'Rename', 'Make a copy', 'Move to project…', 'Folder and categories…', 'Template file', 'Download as PDF', 'Archive']);
    });

    it('moves out instead of in when it is in a project', async () => {
        api.list.mockReturnValue({ documents: [row('a', { projectId: 'p1' })], total: 1, people: {} });
        renderPage();
        const items = await rowActions(userEvent.setup(), 'Doc a');
        expect(items).toContain('Move out of project');
        expect(items).not.toContain('Move to project…');
    });

    it('renames on the newest revision', async () => {
        api.get.mockReturnValue({ id: 'a', versionId: 'v-new' });
        renderPage();
        const u = userEvent.setup();
        await rowAction(u, 'Doc a', 'Rename');
        const input = screen.getByTestId('rename-input');
        await u.clear(input);
        await u.type(input, 'Offer 2027{Enter}');
        await waitFor(() => expect(api.update).toHaveBeenCalledWith('a', { name: 'Offer 2027', expectedVersionId: 'v-new' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('keeps the rename open and says why when it is refused', async () => {
        renderPage();
        const u = userEvent.setup();
        await rowAction(u, 'Doc a', 'Rename');
        await u.type(screen.getByTestId('rename-input'), ' two{Enter}');
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.getByTestId('rename-input')).toHaveValue('Doc a two');
    });

    it.each(['letter', 'page', 'spreadsheet', 'presentation'])('deletes an archived %s for good after a confirmation that it cannot be undone', async (docType) => {
        api.list.mockReturnValue({ documents: [row('a', { docType, archived: true }), row('x', { userId: 'anna', archived: true })], total: 2, people: {} });
        renderPage();
        const u = userEvent.setup();
        await showArchive(u);
        expect(await rowActions(u, 'Doc x')).toEqual(['Restore']);
        await rowAction(u, 'Doc a', 'Delete for good');
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('cannot be undone');
        expect(api.deleteForGood).not.toHaveBeenCalled();
        await u.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
        await waitFor(() => expect(api.deleteForGood).toHaveBeenCalledWith('a'));
    });

    it('archives several at once, with one Undo for all of them', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        await u.click(screen.getByRole('checkbox', { name: 'Select Doc b' }));
        await u.click(within(screen.getByTestId('library-bulk')).getByRole('button', { name: 'Archive' }));
        expect(await screen.findByText('2 documents are in the archive.')).toBeInTheDocument();
        await u.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(api.unarchive.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b']));
    });
});

describe('the list', () => {
    it('opens the archive as a place, and leaves it for All', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await showArchive(u);
        await waitFor(() => expect(lastFilter()).toMatchObject({ archived: '1' }));
        expect(placeOf('archive')).toHaveAttribute('aria-current', 'true');
        await u.click(placeOf('all'));
        await waitFor(() => expect(lastFilter()).toMatchObject({ kind: 'document' }));
        expect(placeOf('all')).toHaveAttribute('aria-checked', 'true');
    });

    it('narrows to a category in use, and lets go of it again', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        const categories = screen.getByTestId('overview-categories');
        await u.click(within(categories).getByRole('button', { name: 'Sales' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ category: 'Sales' }));
        expect(within(categories).getByRole('button', { name: 'Sales' })).toHaveAttribute('aria-pressed', 'true');
        await u.click(within(categories).getByRole('button', { name: 'Sales' }));
        await waitFor(() => expect(lastFilter()).not.toHaveProperty('category'));
    });

    it('sorts by the last change, the name or when it was made, from the sort menu', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        expect(lastFilter()).toMatchObject({ sort: 'updated' });
        await u.click(screen.getByRole('button', { name: 'Last changed' }));
        await u.click(screen.getByRole('menuitemradio', { name: 'Created' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'created' }));
        await u.click(screen.getByRole('button', { name: 'Created' }));
        await u.click(screen.getByRole('menuitemradio', { name: 'Name' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'name' }));
    });

    it('tells two folders of one name apart when moving the selection', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        const options = within(screen.getByRole('combobox', { name: 'Move to folder' })).getAllByRole('option').map((o) => o.textContent);
        expect(options).toEqual(['Move to…', 'Not in a folder', 'Customers', 'Customers / De Vries', 'De Vries']);
    });
});

describe('the folders', () => {
    it('keeps the others in sight, marks the open one, and says when it is empty', async () => {
        api.list.mockImplementation(({ folderId }: { folderId?: string }) => (folderId ? { documents: [], total: 0, people: {} } : { documents: [row('a')], total: 1, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        expect(await screen.findByText('This folder is empty')).toBeInTheDocument();
        const places = screen.getByTestId('overview-places');
        expect(within(places).getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true');
        expect(within(places).getAllByRole('button', { name: 'De Vries' })).toHaveLength(2);
    });

    it('opens the same folder after a reload, and lets go of one that is gone', async () => {
        const first = renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        first.unmount();
        api.list.mockClear();
        const second = renderPage();
        await waitFor(() => expect(lastFilter()).toMatchObject({ folderId: 'f1' }));
        second.unmount();
        folders = [FOLDERS[2]];
        renderPage();
        await waitFor(() => expect(placeOf('all')).toHaveAttribute('aria-checked', 'true'));
    });

    it('walks back through folders, the archive and the tabs with the browser\'s Back', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        expect(window.location.search).toBe('?folder=f1');
        await showArchive(u);
        expect(window.location.search).toBe('?archived=1');
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        expect(window.location.search).toBe('?tab=templates');
        window.history.back();
        await waitFor(() => expect(placeOf('archive')).toHaveAttribute('aria-current', 'true'));
        window.history.back();
        await waitFor(() => expect(within(screen.getByTestId('overview-places')).getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true'));
        expect(lastFilter()).toMatchObject({ folderId: 'f1' });
        window.history.back();
        await waitFor(() => expect(placeOf('all')).toHaveAttribute('aria-checked', 'true'));
    });

    it('keeps the archive over a reload', async () => {
        window.history.replaceState(null, '', '/app/documents?archived=1');
        renderPage();
        await waitFor(() => expect(placeOf('archive')).toHaveAttribute('aria-current', 'true'));
        await waitFor(() => expect(lastFilter()).toMatchObject({ archived: '1' }));
    });

    it('renames a folder from its menu, and makes one inside it', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Actions for folder Customers' }));
        await u.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const input = screen.getByTestId('documents-new-folder-name');
        await u.clear(input);
        await u.type(input, 'Clients{Enter}');
        await waitFor(() => expect(api.renameFolder).toHaveBeenCalledWith('Clients'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await u.click(screen.getByRole('button', { name: 'Actions for folder Customers' }));
        await u.click(screen.getByRole('menuitem', { name: 'New folder inside' }));
        await u.type(screen.getByTestId('documents-new-folder-name'), '2027{Enter}');
        await waitFor(() => expect(api.makeFolder).toHaveBeenCalledWith({ name: '2027', parentId: 'f1' }));
    });
});

describe('a file into Documents', () => {
    // userEvent has no file drop from outside the page.
    const drop = (...names: string[]) => fireEvent.drop(screen.getByTestId('documents-drop-area'), { dataTransfer: { types: ['Files'], files: names.map((n) => new File(['x'], n)) } });
    const pick = (...files: File[]) => userEvent.setup({ applyAccept: false }).upload(screen.getByTestId('documents-import-file'), files);

    it('a dropped file opens in a new chat with Bee, as the file it is: nothing is converted', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        drop('Plan.docx');
        expect(window.location.pathname).toBe('/app');
        expect(takeComposerFiles()?.map((f) => f.name)).toEqual(['Plan.docx']);
        expect(api.importFile).not.toHaveBeenCalled();
    });

    it('turns a picked Word file into a text in the open folder from the page\'s menu, and opens it', async () => {
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Customers' }));
        await pick(new File(['x'], 'Plan.docx'));
        await waitFor(() => expect(opened).toHaveBeenLastCalledWith('new'));
        // A browser that does not know the kind of file sends none: it goes as the Word file its name says it is.
        expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Plan.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'f1');
    });

    it('turns several into texts; a file of another kind is named and left out', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        await pick(new File(['x'], 'One.docx'), new File(['x'], 'Two.pdf', { type: 'application/pdf' }), new File(['x'], 'Budget.xlsx'));
        expect(await screen.findByText('2 documents imported.')).toBeInTheDocument();
        expect(screen.getByText('"Budget.xlsx" cannot be imported. Choose a Word (.docx) or PDF file.')).toBeInTheDocument();
        expect(api.importFile).toHaveBeenCalledTimes(2);
        expect(opened).not.toHaveBeenCalled();
    });

    it('says in plain words that a scan holds no text', async () => {
        api.importFile.mockReturnValue(undefined);
        renderPage();
        await screen.findByTestId('library-row-a');
        await pick(new File(['x'], 'scan.pdf', { type: 'application/pdf' }));
        expect(await screen.findByText('"scan.pdf" has no text that can be read. Is it a scan?')).toBeInTheDocument();
    });
});
