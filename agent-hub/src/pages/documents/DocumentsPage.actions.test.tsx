import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { withQueryClient } from '../../test/queryWrapper';
import DocumentsPage from './DocumentsPage';
import { rowAction, rowActions, showArchive } from './library/libraryTestKit';
import { takeFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { takeComposerHandoff } from '@/components/chat/composerHandoff';
import { takeDocumentHandoff } from '@/components/chat/documentHandoff';
import scopedStorage from '@/utils/scopedStorage';

/**
 * What a document's menu does in the library: renaming, deleting for good from
 * the archive, archiving several with one Undo; the folders as a tree that is
 * kept over a reload; and the library's real files: added (picked or dropped)
 * as the files they are, their versions, opened on the right, restored,
 * "Edit" in a regular chat, made a text to type in.
 */

const api = {
    list: vi.fn(), deleteDocument: vi.fn(), unarchive: vi.fn(), get: vi.fn(), update: vi.fn(), makeFolder: vi.fn(), renameFolder: vi.fn(), deleteForGood: vi.fn(), importFile: vi.fn(),
    addFile: vi.fn(), file: vi.fn(), fileAct: vi.fn(), chats: vi.fn(), previews: vi.fn(), newFile: vi.fn(), fromChat: vi.fn(), newVersion: vi.fn(),
};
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
    if (url.pathname === '/api/me/files') return json({ conversations: api.chats(), window: 100, more: false, before: null });
    if (url.pathname === '/api/file-previews') return api.previews(Object.fromEntries(url.searchParams)) ?? json({ code: 'renderer_unavailable' }, 503);
    if (!url.pathname.startsWith('/api/studio-documents')) return json({});
    switch (`${method} ${path.replace(id, id ? ':id' : '')}`) {
        case 'GET ': return json(api.list(Object.fromEntries(url.searchParams)));
        case 'GET /:id':
            if (id === 'folders') return json({ folders });
            if (id === 'starters') return json({ starters: [] });
            return api.get(id) ? json({ document: api.get(id), people: {} }) : json({ error: 'Server error' }, 500);
        case 'POST /:id':
            if (id === 'folders') { api.makeFolder(body); return json({ folder: { id: 'new', ...(body as object) } }, 201); }
            if (id === 'files') return api.addFile((body as FormData).get('file'), (body as FormData).get('folderId'));
            return api.importFile((body as FormData).get('file'), (body as FormData).get('folderId')) ?? json({ error: 'no text', code: 'document_import_unreadable' }, 422);
        case 'PATCH /:id/f1': api.renameFolder((body as { name: string }).name); return json({ folder: {} });
        case 'PATCH /:id': api.update(id, body); return json({ document: { id } });
        case 'DELETE /:id': api.deleteDocument(id); return json({ success: true });
        case 'POST /:id/unarchive': api.unarchive(id); return json({ document: { id } });
        case 'DELETE /:id/permanently': api.deleteForGood(id); return json({ success: true });
        case 'GET /:id/file': return json(api.file(id));
        case 'GET /:id/preview': return new Response('<html><body><h1>Hello</h1></body></html>', { headers: { 'Content-Type': 'text/html' } });
        case 'GET /:id/file/download': return new Response('PNG', { headers: { 'Content-Type': 'image/png' } });
        case 'POST /:id/new': return api.newFile(body);
        case 'POST /:id/file/versions': api.newVersion(id, ((body as FormData).get('file') as File).name); return json({ document: { id, name: 'Jaarrekening.docx' }, file: { version: 4, added: true, versions: [], canEdit: true } }, 201);
        case 'POST /:id/from-chat': api.fromChat(body); return json({ document: { id: 'kept', name: (body as { name: string }).name, docType: 'file', userId: 'me' }, alreadyInDocuments: true });
        case 'POST /:id/file/restore': case 'POST /:id/file/convert': case 'POST /:id/file/chat': return api.fileAct(path.split('/').pop(), id, body);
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
    api.addFile.mockImplementation((file: File) => json({ document: { id: `kept-${file.name}`, name: file.name, docType: 'file' } }, 201));
    api.chats.mockReturnValue([]);
    api.previews.mockReturnValue(null);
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
        expect(await rowActions(userEvent.setup(), 'Doc a')).toEqual(['Edit', 'Open in editor', 'Share', 'Rename', 'Make a copy', 'Move to project…', 'Move to a folder…', 'Template file', 'Download as PDF', 'Archive']);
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

    it('in the grid, sorts by the last change, the name or when it was made, from the sort menu', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        expect(lastFilter()).toMatchObject({ sort: 'updated' });
        await u.click(screen.getByRole('radio', { name: 'Grid' }));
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

    it('the page title "Documents" brings the whole list back: out of a folder, the open file closed', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        await u.click(within(await screen.findByTestId('library-row-f1')).getByRole('button', { name: /^Jaarrekening.docx/ }));
        expect(await screen.findByTestId('side-file-panel')).toBeInTheDocument();
        await u.click(screen.getByRole('button', { name: 'Documents', description: 'Back to all documents' }));
        await waitFor(() => expect(screen.queryByTestId('side-file-panel')).not.toBeInTheDocument());
        expect(window.location.search).toBe('');
        expect(placeOf('all')).toHaveAttribute('aria-checked', 'true');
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

/** A library file row as the list answers it, and the file with its versions as GET /:id/file does. */
const fileRow = (id: string, name: string, extra: Record<string, unknown> = {}) => row(id, { name, docType: 'file', file: { format: name.split('.').pop(), family: 'word', version: 3, size: 10 }, ...extra });
const version = (n: number, by: string, extra: Record<string, unknown> = {}) => ({ version: n, format: 'docx', size: 10, by, createdBy: 'me', createdAt: new Date().toISOString(), storageKey: `users/me/library/f1/v${n}-x.docx`, url: `/api/studio-documents/f1/file/download?version=${n}`, ...extra });
const fileView = (canEdit = true) => ({ document: { id: 'f1', name: 'Jaarrekening.docx' }, canEdit, versions: [version(1, 'upload'), version(2, 'edit'), version(3, 'restore', { from: 1 })] });

describe('"New" starts a real file with Bee', () => {
    const pickNew = async (u: ReturnType<typeof userEvent.setup>, name: string | RegExp) => {
        await u.click(await screen.findByTestId('documents-new'));
        await u.click(within(await screen.findByRole('menu', { name: 'New' })).getByRole('menuitem', { name }));
    };

    it('Word: an empty file in the open folder and the regular chat it opens in, with the new file beside the chat', async () => {
        api.newFile.mockImplementation(() => json({ document: { id: 'w1', name: 'Untitled document.docx' }, conversationId: 'c-new', card: { officeOf: { name: 'Untitled document.docx', version: 1 } } }, 201));
        api.list.mockReturnValue({ documents: [fileRow('a', 'Untitled document.docx')], total: 1, people: {} });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        await pickNew(u, 'Word');
        await waitFor(() => expect(api.newFile).toHaveBeenCalledWith({ kind: 'word', name: 'Untitled document 2', sheetName: 'Sheet1', folderId: 'f1' }));
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c-new'));
        expect(takeFileOpen('c-new')).toEqual({ conversationId: 'c-new', name: 'Untitled document.docx', version: null, fresh: { documentId: 'w1' } });
    });

    it('New is one line per item, a new folder among them, and the arrow keys walk the row of empty files left and right', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByTestId('documents-new'));
        const menu = await screen.findByRole('menu', { name: 'New' });
        expect(within(menu).getByRole('menuitem', { name: 'Upload a file' })).toHaveTextContent(/^Upload a file$/);
        expect(within(menu).getByRole('menuitem', { name: 'New folder' })).toBeInTheDocument();
        within(menu).getByTestId('documents-new-word').focus();
        await u.keyboard('{ArrowRight}');
        expect(within(menu).getByTestId('documents-new-excel')).toHaveFocus();
        await u.keyboard('{ArrowLeft}{ArrowLeft}');
        expect(within(menu).getByRole('menuitem', { name: 'New folder' })).toHaveFocus();
    });

    it('PDF: a new regular chat that says it makes a PDF; Text and Sheet are under "From a template"', async () => {
        renderPage();
        const u = userEvent.setup();
        await pickNew(u, 'PDF');
        expect(takeComposerHandoff()).toEqual({ files: [], text: 'Make a PDF of ' });
        expect(api.newFile).not.toHaveBeenCalled();
        await pickNew(u, /^From a template/);
        const gallery = await screen.findByRole('dialog');
        expect(within(gallery).getByTestId('documents-new-page')).toBeInTheDocument();
    });
});

describe('real files in Documents', () => {
    // userEvent has no file drop from outside the page.
    const drop = (...files: File[]) => fireEvent.drop(screen.getByTestId('documents-drop-area'), { dataTransfer: { types: ['Files'], files } });
    const pick = (...files: File[]) => userEvent.setup({ applyAccept: false }).upload(screen.getByTestId('overview-upload-input'), files);

    it('keeps a picked file as it is, in the open folder, and lists it at once', async () => {
        renderPage();
        await userEvent.click(await screen.findByRole('button', { name: 'Customers' }));
        const asked = api.list.mock.calls.length;
        await pick(new File(['PK'], 'Jaarrekening.docx'));
        await waitFor(() => expect(api.addFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Jaarrekening.docx' }), 'f1'));
        expect(await screen.findByText('The file is in Documents.')).toBeInTheDocument();
        await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(asked));
        expect(api.importFile).not.toHaveBeenCalled();
        expect(window.location.pathname).toBe('/app/documents');
    });

    it('keeps dropped files too, and names one the library refuses with the server\'s own sentence', async () => {
        api.addFile.mockImplementation((file: File) => (file.name.endsWith('.docm')
            ? json({ error: 'macros', code: 'file_macro_unsupported' }, 415)
            : json({ document: { id: 'kept', name: file.name, docType: 'file' } }, 201)));
        renderPage();
        await screen.findByTestId('library-row-a');
        drop(new File(['PK'], 'Plan.docx'), new File(['PK'], 'Macro.docm'));
        expect(await screen.findByText('"Macro.docm" was not added: Files with macros (.docm, .xlsm, .pptm) cannot be added to Documents.')).toBeInTheDocument();
        expect(await screen.findByText('The file is in Documents.')).toBeInTheDocument();
        expect(api.addFile).toHaveBeenCalledTimes(2);
    });

    it('a file row shows its versions, read when they are unfolded, each with its own download', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        const fileRowEl = await screen.findByTestId('library-row-f1');
        // A file the reader added says nothing about it: that would stand on nearly every row.
        expect(fileRowEl).not.toHaveTextContent('Added by you');
        expect(within(fileRowEl).getByTestId('file-row-expand')).toHaveTextContent('3 versions');
        expect(api.file).not.toHaveBeenCalled();
        await u.click(within(fileRowEl).getByTestId('file-row-expand'));
        await waitFor(() => expect(within(fileRowEl).getByTestId('file-row-versions')).toHaveTextContent('Restored from version 1'));
        const lines = within(fileRowEl).getAllByTestId('timeline-version');
        expect(lines.map((l) => l.getAttribute('data-version'))).toEqual(['3', '2', '1']);
        expect(lines[2]).toHaveTextContent('Original');
        expect(within(lines[1] as HTMLElement).getByRole('link', { name: /Download version 2/ })).toHaveAttribute('href', expect.stringContaining('/api/studio-documents/f1/file/download?version=2'));
    });

    it('a reader sees "Read only" in the line, and Edit says a change becomes their own copy', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView(false));
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-f1')).getByRole('button', { name: /^Jaarrekening.docx/ }));
        const panel = await screen.findByTestId('side-file-panel');
        await waitFor(() => expect(within(panel).getByTestId('file-viewer-toolbar')).toHaveTextContent('Read only'));
        expect(within(panel).getByRole('button', { name: 'Edit: Jaarrekening.docx' })).toHaveAttribute('title', expect.stringContaining('a change becomes your own copy'));
    });

    it('opens a version on the right in the chat\'s file panel, where an editor restores it', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView());
        api.fileAct.mockImplementation(() => json({ document: { id: 'f1' }, version: 4 }));
        renderPage();
        const u = userEvent.setup();
        const fileRowEl = await screen.findByTestId('library-row-f1');
        await u.click(within(fileRowEl).getByTestId('file-row-expand'));
        await u.click(await within(fileRowEl).findByRole('button', { name: /^Open version 2 of Jaarrekening.docx/ }));
        const panel = await screen.findByTestId('side-file-panel');
        expect(within(panel).getByTestId('file-viewer-toolbar')).toHaveTextContent('Private');
        expect(within(panel).getByTestId('file-viewer-toolbar')).not.toHaveTextContent('Added by you');
        expect(within(panel).getAllByRole('button', { name: /^Edit: / })).toHaveLength(1);
        // The version label is the same control as beside the chat: it opens every version.
        await u.click(within(panel).getByRole('button', { name: /^Version 2 of 3: show all versions/ }));
        expect(await screen.findByRole('button', { name: /^Open version 1 of Jaarrekening.docx/ })).toBeInTheDocument();
        await u.keyboard('{Escape}');
        await u.click(await within(panel).findByRole('button', { name: 'Restore this version' }));
        await waitFor(() => expect(api.fileAct).toHaveBeenCalledWith('restore', 'f1', { version: 2 }));
        expect(await screen.findByText('Version 2 restored as version 4.')).toBeInTheDocument();
    });

    it('"Edit" puts the file in a regular chat and opens it there, a picture too; "Make it a text" opens the text made from it', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx'), fileRow('p1', 'Logo.png', { file: { format: 'png', family: 'picture', version: 1, size: 3 } })], total: 2, people: {} });
        api.fileAct.mockImplementation((act: string, id: string) => {
            if (act !== 'chat') return json({ document: { id: 'text-1' }, picturesLeftOut: false }, 201);
            const name = id === 'p1' ? 'Logo.png' : 'Jaarrekening.docx';
            return json({ conversationId: id === 'p1' ? 'c8' : 'c9', card: { name, officeOf: { name } } });
        });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-f1');
        expect(await rowActions(u, 'Logo.png')).not.toContain('Make a copy to type in (the file stays as it is)');
        await rowAction(u, 'Logo.png', 'Edit');
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c8'));
        expect(api.fileAct).toHaveBeenCalledWith('chat', 'p1', expect.anything());
        expect(takeFileOpen('c8')).toEqual({ conversationId: 'c8', name: 'Logo.png', version: null });
        expect(takeComposerHandoff()).toBeNull();
        await rowAction(u, 'Jaarrekening.docx', 'Edit');
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c9'));
        expect(takeFileOpen('c9')).toEqual({ conversationId: 'c9', name: 'Jaarrekening.docx', version: null });
        await rowAction(u, 'Jaarrekening.docx', 'Make a copy to type in (the file stays as it is)');
        await waitFor(() => expect(opened).toHaveBeenLastCalledWith('text-1'));
    });

    it('folds the text made from a file into the file\'s row, opened from its menu', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx'), row('t1', { name: 'Jaarrekening', docType: 'page', copyOf: 'file:f1' })], total: 2, people: {} });
        renderPage();
        const fileRowEl = await screen.findByTestId('library-row-f1');
        expect(screen.queryByTestId('library-row-t1')).not.toBeInTheDocument();
        expect(fileRowEl).not.toHaveTextContent('Also as a Bee Flow text');
        await rowAction(userEvent.setup(), 'Jaarrekening.docx', 'Also as a Bee Flow text');
        await userEvent.click(await screen.findByTestId('file-edit'));
        expect(takeDocumentHandoff()).toBe('t1');
    });

    it('a Bee Flow document opens on the right too, read-only; Edit opens a new chat with it beside it, its own editor is in its menu', async () => {
        api.list.mockReturnValue({ documents: [row('t1', { name: 'Notulen', docType: 'page' }), row('n1', { name: 'Onderzoek', docType: 'notebook' })], total: 2, people: {} });
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-t1')).getByRole('button', { name: 'Notulen' }));
        const panel = await screen.findByTestId('side-file-panel');
        expect(within(panel).getByRole('heading', { name: 'Notulen' })).toBeInTheDocument();
        expect(await within(panel).findByTestId('document-preview-frame')).toHaveAttribute('srcdoc', expect.stringContaining('Hello'));
        expect(within(panel).getByRole('button', { name: 'Download' })).toBeInTheDocument();
        expect(opened).not.toHaveBeenCalled();
        await u.click(within(panel).getByRole('button', { name: 'Edit: Notulen' }));
        await waitFor(() => expect(window.location.pathname).toBe('/app'));
        expect(takeDocumentHandoff()).toBe('t1');
        expect(opened).not.toHaveBeenCalled();
        await rowAction(u, 'Notulen', 'Open in editor');
        expect(opened).toHaveBeenLastCalledWith('t1');
    });

    it('a picture opens on the right like any file: its name, download, close and Edit, the picture fitted with zoom', async () => {
        const pic = fileRow('p1', 'Logo.png', { file: { format: 'png', family: 'picture', version: 2, size: 3 } });
        api.list.mockReturnValue({ documents: [pic], total: 1, people: {} });
        api.file.mockReturnValue({ document: { id: 'p1', name: 'Logo.png' }, canEdit: true, versions: [version(1, 'upload', { format: 'png' }), version(2, 'edit', { format: 'png' })] });
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-p1')).getByRole('button', { name: 'Logo.png' }));
        const panel = await screen.findByTestId('side-file-panel');
        expect(within(panel).getByRole('heading', { name: 'Logo.png' })).toBeInTheDocument();
        expect(within(panel).getByRole('img', { name: 'Logo.png' })).toHaveAttribute('src', expect.stringContaining('/api/studio-documents/p1/file/download'));
        expect(within(panel).getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
        expect(within(panel).getByRole('button', { name: 'Edit: Logo.png' })).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        api.addFile.mockClear();
        api.fileAct.mockImplementation(() => json({ conversationId: 'c8', card: { name: 'Logo.png', officeOf: { name: 'Logo.png' } } }));
        await u.click(within(panel).getByRole('button', { name: 'Edit: Logo.png' }));
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c8'));
        expect(api.fileAct).toHaveBeenCalledWith('chat', 'p1', expect.anything());
    });

    it('beside an open file the list is a calm column: the name on one line, versions and when under it, the open one marked', async () => {
        const long = 'Jaarrekening 2026 definitief voor de accountant.docx';
        api.list.mockReturnValue({ documents: [fileRow('f1', long), fileRow('f2', 'Notulen.docx', { file: { format: 'docx', family: 'word', version: 1, size: 1 } })], total: 2, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-f1')).getByRole('button', { name: long }));
        await screen.findByTestId('side-file-panel');
        const row = screen.getByTestId('library-row-f1');
        expect(row).toHaveAttribute('aria-current', 'true');
        expect(row).toHaveTextContent(/3 versions · /);
        expect(row).not.toHaveTextContent('Word');
        expect(within(row).queryByTestId('file-row-expand')).toBeNull();
        expect(within(row).getByTitle(long)).toHaveTextContent(long);
        expect(screen.getByTestId('library-row-f2')).not.toHaveAttribute('aria-current');
        expect(screen.getByTestId('library-row-f2')).toHaveTextContent(/^Notulen\.docx(today|yesterday|\d)/);
    });

    it('the wide list is calm: a name on one line with its end in sight, the same Download room on every row, the box in the glyph\'s place', async () => {
        const long = 'Jaarrekening 2026 definitief voor de accountant.docx';
        api.list.mockReturnValue({ documents: [fileRow('f1', long), row('d1', { name: 'Offerte', docType: 'letter' })], total: 2, people: {} });
        renderPage();
        const fileRowEl = await screen.findByTestId('library-row-f1');
        const name = within(fileRowEl).getByTitle(long);
        expect(name.className).not.toContain('line-clamp-2');
        expect(name.lastElementChild?.lastElementChild).toHaveTextContent('tant.docx');
        expect(within(fileRowEl).getByTestId('file-row-download')).toHaveAttribute('href', expect.stringContaining('/api/studio-documents/f1/file/download'));
        const box = within(fileRowEl).getByRole('checkbox', { name: `Select ${long}` });
        expect(box.closest('[data-row-mark]')?.querySelector('[data-file-kind="word"]')).not.toBeNull();
        const doc = screen.getByTestId('library-row-d1');
        expect(within(doc).queryByTestId('file-row-download')).toBeNull();
        expect(doc.querySelector('.size-8[aria-hidden="true"]')).not.toBeNull();
    });

    it('beside an open file "Load more" stays at the end of the list column, and the panel keeps its whole height', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Plan.docx'), fileRow('f2', 'Notulen.docx')], total: 3, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-f1')).getByRole('button', { name: 'Plan.docx' }));
        const panel = await screen.findByTestId('side-file-panel');
        const [column, side] = Array.from(screen.getByTestId('overview-with-viewer').children);
        expect(column).toContainElement(screen.getByTestId('overview-load-more'));
        expect(side).toContainElement(panel);
    });

    it('a file\'s card in the grid says its type with its glyph and extension alone, opens on the right and has the file\'s menu', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-f1');
        await u.click(screen.getByRole('radio', { name: 'Grid' }));
        const card = await screen.findByTestId('overview-card');
        expect(card.querySelector('[data-file-kind="word"]')).not.toBeNull();
        expect(card).not.toHaveTextContent(/Word|Private|Designed document/);
        expect(await rowActions(u, 'Jaarrekening.docx')).toContain('Edit');
        await u.click(within(card).getByRole('button', { name: 'Jaarrekening.docx' }));
        expect(await screen.findByTestId('side-file-panel')).toBeInTheDocument();
        expect(opened).not.toHaveBeenCalled();
    });

    it('a card in the grid keeps a long name on one line with its end in sight, and says how many share its name under it', async () => {
        const long = 'Offerte-groepenkast-nieuwe-opmaak-definitief.pdf';
        api.list.mockReturnValue({ documents: [fileRow('f1', long), fileRow('f2', long)], total: 2, people: {} });
        // The page opens as a grid (the reader's remembered choice): one drawing of the page, no list drawn and redrawn first.
        scopedStorage.setCurrentUser('me');
        scopedStorage.setItem('documents.overviewLayout', 'grid');
        try {
            renderPage();
        } finally {
            scopedStorage.setCurrentUser(null);
        }
        const [card] = await screen.findAllByTestId('overview-card');
        const name = within(card as HTMLElement).getByTitle(long);
        expect(name.className).not.toContain('line-clamp');
        expect(name.lastElementChild?.lastElementChild).toHaveTextContent('tief.pdf');
        const meta = within(card as HTMLElement).getByTestId('card-same-name');
        expect(meta).toHaveTextContent(/^\+1$/);
        expect(meta).toHaveAttribute('title', '+1 with the same name');
        expect(meta.closest('[class*="absolute"]')).toBeNull();
    });

    it('a file\'s card in the grid shows its first rows or page, asked ahead of need, the glyph until then and when there is none', async () => {
        vi.stubGlobal('IntersectionObserver', class { constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {} observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} });
        const xlsx = { file: { format: 'xlsx', family: 'excel', version: 1, size: 9 } };
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Uren.xlsx', xlsx), fileRow('f2', 'Plan.docx')], total: 2, people: {} });
        api.file.mockImplementation((id: string) => ({ document: { id, name: id }, canEdit: true, versions: [version(1, 'upload', { storageKey: `users/me/library/${id}/v1` })] }));
        api.previews.mockImplementation((q: Record<string, string>) => (q.part === 'grid'
            ? json({ sheets: [{ name: 'Blad1' }], sheet: 'Blad1', size: { rows: 2, columns: 2 }, frozen: null, columns: [], merges: [], styles: [], from: 1, to: 10,
                rows: [{ row: 1, cells: [{ column: 1, text: 'Week' }, { column: 2, text: 'Uren' }] }, { row: 2, cells: [{ column: 1, text: '49' }, { column: 2, text: '38' }] }] })
            : null));
        renderPage();
        await screen.findByTestId('library-row-f1');
        await userEvent.click(screen.getByRole('radio', { name: 'Grid' }));
        const [sheet, plan] = await screen.findAllByTestId('overview-card');
        await waitFor(() => expect(within(sheet as HTMLElement).getByTestId('file-tile-sheet')).toHaveTextContent(/Week\s*Uren.*49\s*38/));
        await waitFor(() => expect(api.previews).toHaveBeenCalledWith(expect.objectContaining({ file: 'users/me/library/f2/v1', part: 'pdf', priority: 'background' })));
        expect(within(plan as HTMLElement).getByTestId('file-tile-glyph')).toBeInTheDocument();
    });

    it('says of each row folded under a name what it is and where it came from', async () => {
        const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Offerte.docx', { updatedAt: at(1) }), row('t2', { name: 'Offerte.docx', docType: 'page', updatedAt: at(2) })], total: 2, people: {} });
        renderPage();
        const head = await screen.findByTestId('library-row-f1');
        await userEvent.click(within(head).getByRole('button', { name: '+1 with the same name' }));
        expect(within(head).getByTestId('same-name-rows')).toHaveTextContent('Offerte.docxBee Flow text · Made by you');
    });

    it('a sheet a chat made of an uploaded workbook folds under that file, not as a row of its own', async () => {
        const key = 'users/me/uploads/1_Uren.xlsx';
        api.chats.mockReturnValue([{ id: 'c1', kind: 'direct', title: 'Uren', updatedAt: new Date().toISOString(), messages: [
            { role: 'user', content: 'hier', timestamp: new Date().toISOString(), attachments: [{ name: 'Uren.xlsx', type: 'x', storageKey: key, url: `/api/storage/file/${key}` }] },
        ] }]);
        api.list.mockReturnValue({ documents: [row('s1', { name: 'Uren', docType: 'spreadsheet', copyOf: 'conversation:c1' }), row('s2', { name: 'Uren', docType: 'spreadsheet' })], total: 2, people: {} });
        renderPage();
        const chatRow = await screen.findByTestId(/^chat-row-/);
        expect(screen.queryByTestId('library-row-s1')).not.toBeInTheDocument();
        expect(screen.getByTestId('library-row-s2')).toBeInTheDocument();
        await userEvent.click(within(chatRow).getByRole('button', { name: /^More actions for/ }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'Also as a Bee Flow sheet' }));
        expect(await screen.findByTestId('side-file-panel')).toBeInTheDocument();
    });

    it('a file from a chat moves to a folder from its own menu: kept in Documents quietly first, no "Save to Documents" asked', async () => {
        const key = 'users/me/uploads/1_Brief.docx';
        api.chats.mockReturnValue([{ id: 'c1', kind: 'direct', title: 'Brief', updatedAt: new Date().toISOString(), messages: [
            { role: 'user', content: 'hier', timestamp: new Date().toISOString(), attachments: [{ name: 'Brief.docx', type: 'x', storageKey: key, url: `/api/storage/file/${key}` }] },
        ] }]);
        renderPage();
        const u = userEvent.setup();
        const chatRow = await screen.findByTestId(/^chat-row-/);
        await u.click(within(chatRow).getByRole('button', { name: 'More actions for Brief.docx' }));
        const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
        expect(items).toEqual(expect.arrayContaining(['Move to a folder…', 'Rename', 'Share']));
        expect(items).not.toContain('Save to Documents');
        await u.click(screen.getByRole('menuitem', { name: 'Move to a folder…' }));
        const dialog = await screen.findByRole('dialog', { name: 'Move to a folder' });
        expect(api.fromChat).toHaveBeenCalledWith({ conversationId: 'c1', name: 'Brief.docx' });
        await u.click(within(dialog).getByRole('radio', { name: 'Customers' }));
        await u.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.update).toHaveBeenCalledWith('kept', { folderId: 'f1', categories: [] }));
        expect(await screen.findByText('"Brief.docx" is now in Customers.')).toBeInTheDocument();
    });

    it('does not claim nothing exists when the server could not search every protected name', async () => {
        api.list.mockImplementation((q: Record<string, string>) => (q.query ? { documents: [], total: 0, people: {}, searchCut: true } : { documents: [row('a')], total: 1, people: {} }));
        renderPage();
        await screen.findByTestId('library-row-a');
        await userEvent.type(screen.getByRole('searchbox', { name: 'Search names and text' }), 'jaarverslag');
        expect(await screen.findByText('Nothing found for ‘jaarverslag’ in your most recent files. Older protected files were not searched by name.')).toBeInTheDocument();
        expect(screen.queryByTestId('overview-search-heading')).not.toBeInTheDocument();
    });
});

/** The habits people bring from Explorer, Finder and Drive: column headings, breadcrumbs, right-click, double-click, drag onto a folder. */
describe('finding the way as in any file app', () => {
    it('the column headings order the list: Name by name, Changed newest first, and again oldest first; the sort menu is only for the grid', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByTestId('overview-sort-menu')).not.toBeInTheDocument();
        const changed = screen.getByRole('button', { name: 'Changed' });
        expect(changed).toHaveAttribute('aria-pressed', 'true');
        await u.click(screen.getByRole('button', { name: 'Name' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'name' }));
        expect(screen.getByRole('button', { name: 'Name' })).toHaveAttribute('aria-pressed', 'true');
        await u.click(changed);
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'updated' }));
        await u.click(changed);
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'oldest' }));
        await u.click(screen.getByRole('radio', { name: 'Grid' }));
        expect(screen.getByTestId('overview-sort-menu')).toBeInTheDocument();
    });

    it('inside a folder the breadcrumbs say where the list is, and each step above it goes back up', async () => {
        window.history.replaceState(null, '', '/app/documents?folder=f2');
        renderPage();
        const u = userEvent.setup();
        const crumbs = await screen.findByRole('navigation', { name: 'You are here' });
        await waitFor(() => expect(within(crumbs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Documents', 'Customers', 'De Vries']));
        expect(within(crumbs).getByText('De Vries')).toHaveAttribute('aria-current', 'page');
        await u.click(within(crumbs).getByRole('button', { name: 'Customers' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ folderId: 'f1' }));
        await u.click(within(screen.getByRole('navigation', { name: 'You are here' })).getByRole('button', { name: 'Documents' }));
        await waitFor(() => expect(lastFilter()).not.toHaveProperty('folderId'));
        expect(screen.queryByRole('navigation', { name: 'You are here' })).not.toBeInTheDocument();
    });

    it('the Where column names the folder a row is filed in', async () => {
        api.list.mockReturnValue({ documents: [row('a', { folderId: 'f2' }), row('b')], total: 2, people: {} });
        renderPage();
        expect(await screen.findByTestId('library-row-a')).toHaveTextContent('De Vries');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Private');
    });

    it('the archive says so above the list', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(placeOf('archive'));
        const crumbs = await screen.findByRole('navigation', { name: 'You are here' });
        expect(within(crumbs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Documents', 'Archive']);
    });

    it('a row dragged onto a folder in the places column moves there, and a toast says where it went', async () => {
        api.list.mockReturnValue({ documents: [row('a'), row('b', { userId: 'anna' })], total: 2, people: {} });
        renderPage();
        const rowEl = await screen.findByTestId('library-row-a');
        const folder = await within(screen.getByTestId('overview-places')).findByRole('button', { name: 'Customers' });
        const carried = new Map<string, string>();
        const dataTransfer = {
            setData: (type: string, value: string) => { carried.set(type, value); },
            getData: (type: string) => carried.get(type) ?? '',
            get types() { return [...carried.keys()]; },
            effectAllowed: '', dropEffect: '',
        };
        fireEvent.dragStart(rowEl.querySelector('[draggable="true"]') as HTMLElement, { dataTransfer });
        fireEvent.dragOver(folder, { dataTransfer });
        fireEvent.drop(folder, { dataTransfer });
        await waitFor(() => expect(api.update).toHaveBeenCalledWith('a', { folderId: 'f1' }));
        expect(await screen.findByText('"Doc a" is now in Customers.')).toBeInTheDocument();
        // A row somebody shared with the reader is not theirs to file: it is not dragged.
        expect(screen.getByTestId('library-row-b').querySelector('[draggable="true"]')).toBeNull();
    });

    it('a right-click on a row opens its own menu; a double-click opens it once', async () => {
        renderPage();
        const u = userEvent.setup();
        const rowEl = await screen.findByTestId('library-row-b');
        await u.pointer({ keys: '[MouseRight]', target: within(rowEl).getByRole('button', { name: /^Doc b/ }) });
        expect(await screen.findByRole('menuitem', { name: 'Open in editor' })).toBeInTheDocument();
        await u.keyboard('{Escape}');
        await u.dblClick(within(rowEl).getByRole('button', { name: /^Doc b/ }));
        expect(await screen.findByTestId('document-preview-frame')).toHaveAttribute('title', 'Doc b');
    });
});

describe('the file on the right, by keyboard', () => {
    it('Escape closes it and the focus goes back to the row that opened it', async () => {
        renderPage();
        const u = userEvent.setup();
        const rowEl = await screen.findByTestId('library-row-b');
        within(rowEl).getByRole('button', { name: /^Doc b/ }).focus();
        await u.keyboard('{Enter}');
        await screen.findByTestId('file-viewer-frame');
        await u.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByTestId('file-viewer-frame')).not.toBeInTheDocument());
        await waitFor(() => expect(within(screen.getByTestId('library-row-b')).getByRole('button', { name: /^Doc b/ })).toHaveFocus());
    });
});

describe('a version opened from the row\'s list of versions', () => {
    it('closed with Escape, the row shows its versions again, to step to another one', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        api.file.mockReturnValue(fileView());
        renderPage();
        const u = userEvent.setup();
        const fileRowEl = await screen.findByTestId('library-row-f1');
        await u.click(within(fileRowEl).getByTestId('file-row-expand'));
        await u.click(await within(fileRowEl).findByRole('button', { name: /^Open version 2 of Jaarrekening.docx/ }));
        await screen.findByTestId('side-file-panel');
        await u.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByTestId('side-file-panel')).not.toBeInTheDocument());
        const again = await screen.findByTestId('library-row-f1');
        await waitFor(() => expect(within(again).getByTestId('file-row-expand')).toHaveAttribute('aria-expanded', 'true'));
        expect(within(again).getByRole('button', { name: /^Open version 1 of Jaarrekening.docx/ })).toBeInTheDocument();
    });
});

describe('the file on the right, in the address', () => {
    it('opening puts it in the address, Back closes it on the same page, and a link to it opens it', async () => {
        const view = renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-b')).getByRole('button', { name: /^Doc b/ }));
        await screen.findByTestId('file-viewer-frame');
        expect(new URLSearchParams(window.location.search).get('open')).toBe('b');
        window.history.back();
        await waitFor(() => expect(screen.queryByTestId('file-viewer-frame')).not.toBeInTheDocument());
        expect(window.location.pathname).toBe('/app/documents');
        view.unmount();
        window.history.replaceState(null, '', '/app/documents?open=a');
        renderPage();
        expect(await screen.findByTestId('document-preview-frame')).toHaveAttribute('title', 'Doc a');
    });
});

describe('downloading a designed document', () => {
    it('asks for it as the viewer shows it: a value not filled in yet prints as [Label]', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await rowAction(u, 'Doc a', 'Download as PDF');
        await waitFor(() => expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url)).some((url) => url.includes('/a/pdf?placeholders=1'))).toBe(true));
    });
});

describe('a file added where one of its name is', () => {
    it('asks whether it is a new version of that file or a separate one, and puts it in as asked', async () => {
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx')], total: 1, people: {} });
        renderPage();
        const u = userEvent.setup({ applyAccept: false });
        await screen.findByTestId('library-row-f1');
        await u.upload(screen.getByTestId('overview-upload-input'), new File(['PK'], 'Jaarrekening.docx'));
        const question = await screen.findByRole('dialog', { name: 'A new version of "Jaarrekening.docx" or a separate file?' });
        await u.click(within(question).getByRole('button', { name: 'New version' }));
        await waitFor(() => expect(api.newVersion).toHaveBeenCalledWith('f1', 'Jaarrekening.docx'));
        expect(await screen.findByText('Version 4 of "Jaarrekening.docx" is in Documents.')).toBeInTheDocument();
        expect(api.addFile).not.toHaveBeenCalled();
        await u.upload(screen.getByTestId('overview-upload-input'), new File(['PK'], 'Jaarrekening.docx'));
        await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Separate file' }));
        await waitFor(() => expect(api.addFile).toHaveBeenCalledTimes(1));
        expect(api.newVersion).toHaveBeenCalledTimes(1);
    });

    it('a new version added with the pointer over the list stands where its date puts it, under one heading per period', async () => {
        const lastWeek = new Date(Date.now() - 4 * 86_400_000).toISOString();
        api.list.mockReturnValue({ documents: [row('a'), row('b', { updatedAt: lastWeek }), fileRow('f1', 'Jaarrekening.docx', { updatedAt: lastWeek })], total: 3, people: {} });
        renderPage();
        const u = userEvent.setup({ applyAccept: false });
        const before = await screen.findByTestId('library-row-f1');
        await u.hover(before);
        api.list.mockReturnValue({ documents: [fileRow('f1', 'Jaarrekening.docx'), row('a'), row('b', { updatedAt: lastWeek })], total: 3, people: {} });
        await u.upload(screen.getByTestId('overview-upload-input'), new File(['PK'], 'Jaarrekening.docx'));
        await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'New version' }));
        // The dialog goes and the pointer is over the list again while the list answers.
        await u.hover(screen.getByTestId('library-row-a'));
        await screen.findByText('Version 4 of "Jaarrekening.docx" is in Documents.');
        await waitFor(() => expect(screen.getAllByTestId(/^library-row-/)[0]).toHaveAttribute('data-testid', 'library-row-f1'));
        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent).filter((x) => x === 'Today')).toHaveLength(1);
    });
});

describe('the order of the list', () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    const rowIds = () => screen.getAllByTestId(/^library-row-/).map((r) => r.getAttribute('data-row-id'));
    const todayHeadings = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

    it('"Load more" clicked with the pointer over the list puts the next page after the rows already there', async () => {
        api.list.mockImplementation((q: Record<string, string>) => (q.offset && q.offset !== '0'
            ? { documents: [row('c', { updatedAt: daysAgo(40) })], total: 3, people: {} }
            : { documents: [row('a'), row('b')], total: 3, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await u.hover(await screen.findByTestId('library-row-a'));
        await u.click(screen.getByTestId('overview-load-more'));
        await screen.findByTestId('library-row-c');
        expect(rowIds()).toEqual(['a', 'b', 'c']);
    });

    it('sorted by when it was made, the rows keep the server\'s order in one list, each heading at most once', async () => {
        api.list.mockImplementation((q: Record<string, string>) => (q.sort === 'created'
            ? { documents: [row('a'), row('b', { updatedAt: daysAgo(40) }), row('c')], total: 3, people: {} }
            : { documents: [row('a')], total: 1, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('radio', { name: 'Grid' }));
        await u.click(screen.getByRole('button', { name: 'Last changed' }));
        await u.click(screen.getByRole('menuitemradio', { name: 'Created' }));
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'created' }));
        await u.click(screen.getByRole('radio', { name: 'List' }));
        await screen.findByTestId('library-row-c');
        expect(rowIds()).toEqual(['a', 'b', 'c']);
        const headings = todayHeadings();
        expect(new Set(headings).size).toBe(headings.length);
    });

    it('a period is asked of the server, so a later page\'s matches show instead of "nothing here"', async () => {
        api.list.mockImplementation((q: Record<string, string>) => (q.updatedAfter
            ? { documents: [row('new')], total: 1, people: {} }
            : { documents: [row('old', { updatedAt: daysAgo(40) })], total: 2, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-old');
        await u.click(screen.getByRole('button', { name: 'Name' }));
        await u.click(screen.getByRole('button', { name: 'Any time' }));
        await u.click(screen.getByRole('menuitemradio', { name: 'Today' }));
        const midnight = new Date();
        midnight.setHours(0, 0, 0, 0);
        await waitFor(() => expect(lastFilter()).toMatchObject({ sort: 'name', updatedAfter: midnight.toISOString() }));
        expect(await screen.findByTestId('library-row-new')).toBeInTheDocument();
        expect(screen.queryByText('Nothing here with these filters.')).not.toBeInTheDocument();
    });
});

describe('Back to a file the list does not show', () => {
    it('closes the file that is open, and the address keeps naming the one asked for', async () => {
        window.history.replaceState(null, '', '/app/documents?open=old');
        renderPage();
        const u = userEvent.setup();
        await u.click(within(await screen.findByTestId('library-row-b')).getByRole('button', { name: /^Doc b/ }));
        await screen.findByTestId('file-viewer-frame');
        expect(new URLSearchParams(window.location.search).get('open')).toBe('b');
        window.history.back();
        await waitFor(() => expect(new URLSearchParams(window.location.search).get('open')).toBe('old'));
        await waitFor(() => expect(screen.queryByTestId('file-viewer-frame')).not.toBeInTheDocument());
        expect(new URLSearchParams(window.location.search).get('open')).toBe('old');
    });
});
