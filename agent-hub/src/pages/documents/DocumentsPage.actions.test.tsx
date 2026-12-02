import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { withQueryClient } from '../../test/queryWrapper';
import DocumentsPage from './DocumentsPage';
import { filterChoice, rowAction, rowActions, showArchive } from './library/libraryTestKit';

/**
 * What a document's menu does in the library: renaming, deleting for good from
 * the archive, archiving several with one Undo; the folders as a tree that is
 * kept over a reload; and importing a Word or PDF file by dropping it.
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
const lastFilter = () => api.list.mock.lastCall?.[0] as Record<string, unknown>;

describe('a document\'s menu', () => {
    it('offers the owner sharing, renaming, a copy, a project, a folder, the template file and the archive', async () => {
        renderPage();
        expect(await rowActions(userEvent.setup(), 'Doc a')).toEqual(['Share', 'Rename', 'Make a copy', 'Move to project…', 'Folder and categories…', 'Template file', 'Archive']);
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
    it('opens and leaves the archive from the page\'s menu', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('button', { name: 'More' }));
        await u.click(screen.getByRole('menuitem', { name: 'Archived documents' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ archived: '1' }));
        await u.click(within(screen.getByTestId('documents-archive-heading')).getByRole('button', { name: 'Back to documents' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ kind: 'document' }));
    });

    it('offers every category in use, also after one is chosen and the list holds only that one', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.selectOptions(await filterChoice(u, 'Category'), 'Sales');
        await waitFor(() => expect(lastFilter()).toMatchObject({ category: 'Sales' }));
        expect(within(await filterChoice(u, 'Category')).getAllByRole('option').map((o) => o.textContent)).toEqual(['All categories', 'Legal', 'Sales']);
    });

    it('sorts by more than the name and the last change, and by its column headings', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.selectOptions(await filterChoice(u, 'Sort'), 'created');
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'created' }));
        await u.click(screen.getByRole('button', { name: 'Show documents' }));
        await u.click(screen.getByRole('radio', { name: 'List' }));
        await u.click(within(screen.getByTestId('library-columns')).getByRole('button', { name: 'Name' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'name' }));
        await u.click(screen.getByRole('radio', { name: 'Cards' }));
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
        expect(screen.getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true');
        expect(screen.getAllByRole('button', { name: 'De Vries' })).toHaveLength(2);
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
        await waitFor(() => expect(screen.getByRole('button', { name: 'All documents' })).toHaveAttribute('aria-current', 'true'));
    });

    it('walks back through folders, the archive and the tabs with the browser\'s Back', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        expect(window.location.search).toBe('?folder=f1');
        await u.click(screen.getByRole('button', { name: 'More' }));
        await u.click(screen.getByRole('menuitem', { name: 'Archived documents' }));
        expect(window.location.search).toBe('?archived=1');
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        expect(window.location.search).toBe('?tab=templates');
        window.history.back();
        expect(await screen.findByTestId('documents-archive-heading')).toBeInTheDocument();
        window.history.back();
        await waitFor(() => expect(screen.getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true'));
        expect(lastFilter()).toMatchObject({ folderId: 'f1' });
        window.history.back();
        await waitFor(() => expect(screen.getByRole('button', { name: 'All documents' })).toHaveAttribute('aria-current', 'true'));
    });

    it('keeps the archive over a reload', async () => {
        window.history.replaceState(null, '', '/app/documents?archived=1');
        renderPage();
        expect(await screen.findByTestId('documents-archive-heading')).toBeInTheDocument();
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

describe('importing a file', () => {
    // userEvent has no file drop from outside the page.
    const drop = (...names: string[]) => fireEvent.drop(screen.getByTestId('documents-drop-area'), { dataTransfer: { types: ['Files'], files: names.map((n) => new File(['x'], n)) } });

    it('a dropped Word file becomes a document in the open folder, and opens', async () => {
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Customers' }));
        drop('Plan.docx');
        await waitFor(() => expect(opened).toHaveBeenLastCalledWith('new'));
        // A browser that does not know the kind of file sends none: it goes as the Word file its name says it is.
        expect(api.importFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Plan.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'f1');
    });

    it('a picked PDF is imported from the page\'s menu', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.upload(screen.getByTestId('documents-import-file'), new File(['x'], 'Plan.pdf', { type: 'application/pdf' }));
        await waitFor(() => expect(opened).toHaveBeenLastCalledWith('new'));
    });

    it('several stay on the list; a file of another kind is named and left out', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        drop('One.docx', 'Two.pdf', 'Budget.xlsx');
        expect(await screen.findByText('2 documents imported.')).toBeInTheDocument();
        expect(screen.getByText('"Budget.xlsx" cannot be imported. Choose a Word (.docx) or PDF file.')).toBeInTheDocument();
        expect(api.importFile).toHaveBeenCalledTimes(2);
        expect(opened).not.toHaveBeenCalled();
    });

    it('says in plain words that a scan holds no text', async () => {
        api.importFile.mockReturnValue(undefined);
        renderPage();
        await screen.findByTestId('library-row-a');
        drop('scan.pdf');
        expect(await screen.findByText('"scan.pdf" has no text that can be read. Is it a scan?')).toBeInTheDocument();
    });
});
