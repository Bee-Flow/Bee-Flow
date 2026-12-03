import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { setCurrentUser } from '@/utils/scopedStorage';
import type React from 'react';
import { takeFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { filesChat, upload, user, versionCard, answer as answerMessage } from '@/components/chat/sources/chatFiles.fixture';
import { fileVersionsOf } from '@/components/chat/sideFile/fileVersions';
import { filterChoice, libraryServer, listMock, openFilter, rowAction, rowActions, showArchive } from './library/libraryTestKit';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';

/**
 * The library page: the Documents tab is the overview (its own tests are in overview/DocumentsOverview.test.tsx);
 * here the page around it: loading, failed and the first visit are different screens; the list on screen stays
 * while a search loads; "Load more" brings the next page; archiving and deleting a folder ask first; the archive is
 * a place with a way back; a new text is one choice of "New"; "From a template" copies one of the reader's own
 * templates; several rows are filed at once; the Templates tab keeps its cards and filters.
 */

const { api, client, search, myFiles } = vi.hoisted(() => ({
    myFiles: vi.fn(),
    api: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(), createSpreadsheet: vi.fn(),
    },
    client: { get: vi.fn() },
    search: { hits: [] as Array<Record<string, unknown>> },
}));
vi.mock('./documentsApi', () => api);
vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), apiClient: client, default: client }));
vi.mock('./DocumentEditor', () => ({ default: ({ documentId, onBack }: { documentId: string; onBack?: () => void }) => <div data-testid="editor-stub">editor {documentId}<button type="button" onClick={onBack}>editor back</button></div> }));
vi.mock('./HouseStylePanel', () => ({ default: () => <div data-testid="house-style-stub" /> }));
vi.mock('@/api/queries/shellSearch', () => ({
    useSearchQuery: (term: string, enabled: boolean) => ({ data: enabled ? { results: { documents: search.hits.filter((h) => String(h.snippet).toLowerCase().includes(term.toLowerCase())) } } : undefined, isFetching: false }),
}));
vi.mock('@/api/myFilesApi', () => ({ fetchMyFiles: myFiles }));
// The chat's file panel is tested with the chat; here it shows the file and version it was given.
vi.mock('@/components/chat/sideFile/SideFilePanel', () => ({
    default: ({ state, toolbar, readOnly }: { state: { file: { name: string; version: number | null } | null }; toolbar?: React.ReactNode; readOnly?: boolean }) => (
        state.file ? <section data-testid="side-file-panel">{state.file.name} v{state.file.version ?? 'newest'} {readOnly ? 'read-only' : ''}{toolbar}</section> : null
    ),
}));
vi.mock('./notebook/detail/NotebookDetail', () => ({ default: ({ notebookId }: { notebookId: string }) => <div data-testid="notebook-stub">notebook {notebookId}</div> }));

const { default: DocumentsPage } = await import('./DocumentsPage');

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Doc ${id}`, userId: 'me', docType: 'letter', versionId: `v-${id}`, updatedAt: new Date().toISOString(), ...extra });
const TEMPLATE = { id: 'tpl-1', name: 'Welcome letter', docType: 'letter', kind: 'template' };
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };
type Answer = { documents: unknown[]; total: number; people?: Record<string, { name?: string }>; notebooks?: boolean; spreadsheets?: boolean };
/** The list answers this (the type chips' counts follow from it). */
const lists = (answer: Answer | ((q: Record<string, unknown>) => Answer | Promise<Answer>)) => api.listDocumentsPage.mockImplementation(listMock(typeof answer === 'function' ? answer : () => answer));
/** The list requests themselves, not the counts. */
const listCalls = () => api.listDocumentsPage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((q) => q.limit !== 1);
const lastList = () => listCalls().at(-1);

beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
    search.hits = [];
    myFiles.mockReset().mockResolvedValue({ conversations: [], window: 100, more: false, before: null });
    for (const fn of Object.values(api)) fn.mockReset();
    client.get.mockReset().mockImplementation(async (path: string) => (path === '/api/studio-documents'
        ? { documents: [TEMPLATE], spreadsheets: false }
        : { user: { id: 'me', displayName: 'Me' } }));
    api.documentRequest.mockImplementation(async (path: string) => {
        if (path === '/folders') return { folders: [{ id: 'f1', name: 'Customers', parentId: null }] };
        if (path.startsWith('/starters')) return { starters: [] };
        if (path === '/tpl-1/duplicate') return { document: { id: 'from-tpl' } };
        return {};
    });
    lists({ documents: [row('a'), row('b', { userId: 'anna', updatedBy: 'ben', docType: 'page' })], total: 2, people: { anna: { name: 'Anna' }, ben: {} } });
});

const renderPage = () => render(withQueryClient(<DocumentsPage />));
const templatesTab = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('tab', { name: 'Templates' }));
/** Text blocks are a kind of the Templates tab: its chip. */
const textBlocks = async (u: ReturnType<typeof userEvent.setup>) => {
    await templatesTab(u);
    await u.click(within(screen.getByRole('radiogroup', { name: 'Templates or text blocks' })).getByRole('radio', { name: 'Text blocks' }));
};

describe('DocumentsPage: workspace and Studio management', () => {
    it('opens owned and shared documents without offering house-style management', async () => {
        const onDocumentChange = vi.fn();
        render(withQueryClient(<DocumentsPage onDocumentChange={onDocumentChange} user={{ id: 'me', permissions: ['page_chat'] }} />));
        await screen.findByTestId('library-row-a');
        // One button in the header: no menu beside it, so no house style either.
        expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
        expect(screen.getByTestId('documents-new')).toBeInTheDocument();
        await userEvent.click(within(screen.getByTestId('library-row-b')).getByRole('button', { name: /^Doc b/ }));
        await rowAction(userEvent.setup(), 'Doc b', 'Open in editor');
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor b');
        expect(onDocumentChange).toHaveBeenCalledWith('b');
    });

    it('comes back from a document to the folder it was opened in', async () => {
        window.history.replaceState(null, '', '/app/documents?folder=f1');
        const onDocumentChange = vi.fn();
        const qc = testQueryClient();
        const ui = (id: string | null) => withQueryClient(<DocumentsPage initialDocumentId={id} onDocumentChange={onDocumentChange} />, qc);
        const view = render(ui(null));
        await screen.findByTestId('library-row-a');
        expect(lastList()).toMatchObject({ folderId: 'f1' });
        window.history.replaceState(null, '', '/app/documents/a');
        view.rerender(ui('a'));
        await userEvent.click(await screen.findByRole('button', { name: 'editor back' }));
        expect(onDocumentChange).toHaveBeenLastCalledWith(null, '?folder=f1');
    });

    it('offers house style in Studio and removes the panel on return to workspace mode', async () => {
        const view = render(withQueryClient(<DocumentsPage mode="studio" />));
        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        await userEvent.click(screen.getByRole('menuitem', { name: 'House style' }));
        expect(screen.getByTestId('house-style-stub')).toBeInTheDocument();
        view.rerender(withQueryClient(<DocumentsPage mode="workspace" />));
        expect(screen.queryByTestId('house-style-stub')).not.toBeInTheDocument();
    });

    it('offers no converting import in the page\'s menu: a file is made a text from its own menu', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        await userEvent.click(screen.getByTestId('documents-new'));
        expect(screen.queryByRole('menuitem', { name: /Word or PDF/ })).not.toBeInTheDocument();
    });
});

describe('DocumentsPage: states', () => {
    it('shows skeleton rows while the first page loads, then the rows: what a Bee Flow kind is, and who shared it, never "made by you"', async () => {
        const first = deferred<Answer>();
        lists(() => first.promise);
        renderPage();
        expect(screen.getByRole('status', { name: 'Loading documents…' })).toBeInTheDocument();
        await act(async () => { first.resolve({ documents: [row('a'), row('b', { userId: 'anna', docType: 'page' })], total: 2, people: { anna: { name: 'Anna' } } }); });
        expect(await screen.findByTestId('library-row-a')).toHaveTextContent('Designed document');
        expect(screen.getByTestId('library-row-a')).toHaveTextContent('Letter');
        expect(screen.getByTestId('library-row-a')).not.toHaveTextContent('Made by you');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Bee Flow text');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Shared by Anna');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Shared with me');
    });

    it('says the list could not be loaded, and tries again', async () => {
        let fail = true;
        lists(() => { if (fail) { fail = false; throw new Error('boom'); } return { documents: [row('a')], total: 1, people: {} }; });
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent('The documents could not be loaded.');
        await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByTestId('library-row-a')).toBeInTheDocument();
    });

    it('a first visit says what comes here and offers an upload or a template', async () => {
        lists({ documents: [], total: 0, people: {} });
        renderPage();
        expect(await screen.findByText('No documents yet')).toBeInTheDocument();
        expect(screen.getByTestId('overview-empty-upload')).toHaveTextContent('Upload a file');
        expect(screen.getByTestId('overview-empty-template')).toHaveTextContent('From a template');
    });

    it('keeps the list on screen while a search loads, and loads the next page with "Load more"', async () => {
        lists((q) => (q.offset ? { documents: [row('next')], total: 2, people: {} } : { documents: [row('a')], total: 2, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByTestId('overview-load-more'));
        expect(await screen.findByTestId('library-row-next')).toBeInTheDocument();
        expect(lastList()).toMatchObject({ offset: 1, limit: 30 });
        expect(screen.queryByTestId('overview-load-more')).not.toBeInTheDocument();
        const next = deferred<Answer>();
        lists((q) => (q.query ? next.promise : { documents: [row('a')], total: 1, people: {} }));
        await u.type(screen.getByRole('searchbox', { name: 'Search names and text' }), 'plan');
        await waitFor(() => expect(lastList()).toMatchObject({ query: 'plan', offset: 0 }));
        expect(screen.getByTestId('library-row-a')).toBeInTheDocument();
        await act(async () => { next.resolve({ documents: [row('p', { name: 'The plan' })], total: 1, people: {} }); });
        expect(await screen.findByTestId('library-row-p')).toBeInTheDocument();
    });
});

describe('DocumentsPage: actions that ask first', () => {
    it('archives one\'s own private document at once, says so, and takes it back with Undo', async () => {
        api.deleteDocument.mockResolvedValue(true);
        api.unarchiveDocument.mockResolvedValue({ id: 'a' });
        render(withQueryClient(<><DocumentsPage /><Toaster /></>));
        const u = userEvent.setup();
        await rowAction(u, 'Doc a', 'Archive');
        await waitFor(() => expect(api.deleteDocument).toHaveBeenCalledWith('a'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(await screen.findByText('"Doc a" is in the archive.')).toBeInTheDocument();
        await u.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(api.unarchiveDocument).toHaveBeenCalledWith('a'));
    });

    it('archives what others can open only after a confirmation that says they lose it', async () => {
        lists({ documents: [row('a', { audience: 'organisation' })], total: 1, people: {} });
        api.deleteDocument.mockResolvedValue(true);
        renderPage();
        const u = userEvent.setup();
        await rowAction(u, 'Doc a', 'Archive');
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('can no longer open it. You can restore it from Archived');
        expect(api.deleteDocument).not.toHaveBeenCalled();
        await u.click(within(dialog).getByRole('button', { name: 'Archive' }));
        await waitFor(() => expect(api.deleteDocument).toHaveBeenCalledWith('a'));
    });

    it('only the owner is offered archiving', async () => {
        renderPage();
        await screen.findByTestId('library-row-b');
        expect(await rowActions(userEvent.setup(), 'Doc b')).not.toContain('Archive');
    });

    it('the archive is a place: it lists what was archived and brings it back', async () => {
        api.unarchiveDocument.mockResolvedValue({ id: 'a' });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await showArchive(u);
        await waitFor(() => expect(lastList()).toMatchObject({ archived: '1' }));
        expect(lastList()).not.toHaveProperty('kind');
        await rowAction(u, 'Doc a', 'Restore');
        await waitFor(() => expect(api.unarchiveDocument).toHaveBeenCalledWith('a'));
    });

    it('switching to the archive shows loading, not the active rows with archive actions', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        const pending = deferred<Answer>();
        lists(() => pending.promise);
        await showArchive(u);
        await waitFor(() => expect(lastList()).toMatchObject({ archived: '1' }));
        expect(screen.queryByTestId('library-row-a')).not.toBeInTheDocument();
        await act(async () => { pending.resolve({ documents: [row('z')], total: 1, people: {} }); });
        expect(await screen.findByTestId('library-row-z')).toBeInTheDocument();
        expect(await rowActions(u, 'Doc z')).toEqual(['Restore', 'Delete for good']);
    });

    it('deleting a folder asks first and says its documents move up', async () => {
        api.documentRequest.mockImplementation(async (path: string, _data: unknown, method?: string) => {
            if (path === '/folders') return { folders: [{ id: 'f1', name: 'Customers', parentId: null }] };
            if (method === 'DELETE') return { ok: true };
            return {};
        });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        await u.click(screen.getByRole('button', { name: 'Actions for folder Customers' }));
        await u.click(screen.getByRole('menuitem', { name: 'Delete folder' }));
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('move up one level');
        await u.click(within(dialog).getByRole('button', { name: 'Delete folder' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/folders/f1', undefined, 'DELETE'));
    });

    it('stays in a folder whose delete failed', async () => {
        api.documentRequest.mockImplementation(async (path: string, _data: unknown, method?: string) => {
            if (path === '/folders') return { folders: [{ id: 'f1', name: 'Customers', parentId: null }] };
            if (method === 'DELETE') throw new Error('Folder not found');
            return {};
        });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        await u.click(screen.getByRole('button', { name: 'Actions for folder Customers' }));
        await u.click(screen.getByRole('menuitem', { name: 'Delete folder' }));
        await u.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete folder' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Folder not found');
        expect(within(screen.getByTestId('overview-places')).getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true');
        expect(lastList()).toMatchObject({ folderId: 'f1' });
    });
});

describe('DocumentsPage: starting one', () => {
    it('a text starts from "New" → "From a template", and opens straight away', async () => {
        api.createDocument.mockResolvedValue({ id: 'new-page' });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByTestId('documents-new'));
        expect(screen.queryByTestId('documents-new-page')).not.toBeInTheDocument();
        await u.click(await screen.findByTestId('documents-new-template'));
        await u.click(await screen.findByTestId('documents-new-page'));
        await waitFor(() => expect(api.createDocument).toHaveBeenCalledWith(expect.objectContaining({ docType: 'page', name: 'Untitled page', kind: 'document' })));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor new-page');
    });

    it('"From a template" offers the reader\'s own templates, the starters and the Bee Flow kinds, and copies one into the open folder', async () => {
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('button', { name: 'Customers' }));
        await u.click(screen.getByTestId('documents-new'));
        await u.click(await screen.findByTestId('documents-new-template'));
        const gallery = await screen.findByTestId('document-gallery');
        expect(within(gallery).getByTestId('documents-new-page')).toBeInTheDocument();
        expect(within(gallery).getByTestId('documents-new-designed')).toBeInTheDocument();
        expect(within(gallery).getByTestId('documents-new-presentation')).toBeInTheDocument();
        await u.click(await within(gallery).findByTestId('documents-new-template-tpl-1'));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/tpl-1/duplicate', { kind: 'document', name: 'Welcome letter' }));
        expect(api.createDocument).not.toHaveBeenCalled();
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('from-tpl', { folderId: 'f1' }));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor from-tpl');
    });

    it('"New template" in the Templates view asks what it should make: a PDF or a PowerPoint (Word only with its feature)', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await templatesTab(u);
        expect(screen.getByTestId('documents-new')).toHaveTextContent('New template');
        await u.click(screen.getByTestId('documents-new'));
        const dialog = await screen.findByTestId('new-template-dialog');
        expect(within(dialog).getByTestId('new-template-pdf')).toBeInTheDocument();
        expect(within(dialog).getByTestId('new-template-pptx')).toBeInTheDocument();
        expect(within(dialog).queryByTestId('new-template-word')).not.toBeInTheDocument();
        expect(screen.queryByTestId('document-gallery')).not.toBeInTheDocument();
    });
});

describe('DocumentsPage: filing several at once', () => {
    it('offers a checkbox only on rows the reader owns', async () => {
        renderPage();
        await screen.findByTestId('library-row-b');
        expect(screen.getByRole('checkbox', { name: 'Select Doc a' })).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: 'Select Doc b' })).not.toBeInTheDocument();
    });

    it('moves without a revision check, goes on past a refusal and says how many moved', async () => {
        lists({ documents: [row('a'), row('c')], total: 2, people: {} });
        api.updateDocument.mockImplementation(async (id: string) => { if (id === 'a') throw new Error('nope'); return {}; });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        await u.click(screen.getByRole('checkbox', { name: 'Select Doc c' }));
        await u.selectOptions(screen.getByRole('combobox', { name: 'Move to folder' }), 'f1');
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('c', { folderId: 'f1' }));
        expect(api.updateDocument).toHaveBeenCalledWith('a', { folderId: 'f1' });
        expect(await screen.findByRole('alert')).toHaveTextContent('Moved 1 of 2; 1 could not be moved.');
    });

    it('adds categories to what each row already has', async () => {
        lists({ documents: [row('a', { categories: ['Legal'] }), row('c')], total: 2, people: {} });
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        await u.click(screen.getByRole('checkbox', { name: 'Select Doc c' }));
        await u.type(screen.getByRole('textbox', { name: 'Categories' }), 'Sales, Q3');
        await u.click(screen.getByRole('button', { name: 'Add categories' }));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('a', { categories: ['Legal', 'Sales', 'Q3'] }));
        expect(api.updateDocument).toHaveBeenCalledWith('c', { categories: ['Sales', 'Q3'] });
    });

    it('clears categories only after a confirmation', async () => {
        lists({ documents: [row('a', { categories: ['Legal'] })], total: 1, people: {} });
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        expect(screen.getByRole('button', { name: 'Add categories' })).toBeDisabled();
        await u.click(screen.getByRole('button', { name: 'Clear categories' }));
        const dialog = await screen.findByRole('dialog');
        expect(api.updateDocument).not.toHaveBeenCalled();
        await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(api.updateDocument).not.toHaveBeenCalled();
        await u.click(screen.getByRole('button', { name: 'Clear categories' }));
        await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear categories' }));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('a', { categories: [] }));
    });
});

describe('DocumentsPage: what each row offers', () => {
    it('offers no copy of a spreadsheet to a reader who may not start spreadsheets', async () => {
        lists({ documents: [row('s', { docType: 'spreadsheet' }), row('a')], total: 2, people: {}, spreadsheets: false });
        renderPage();
        await screen.findByTestId('library-row-s');
        const u = userEvent.setup();
        expect(await rowActions(u, 'Doc s')).not.toContain('Make a copy');
        expect(await rowActions(u, 'Doc a')).toContain('Make a copy');
    });

    it('offers the download its kind exports to, before Archive', async () => {
        lists({ documents: [row('p', { docType: 'page' }), row('d', { docType: 'presentation' }), row('n', { docType: 'notebook' })], total: 3, people: {} });
        renderPage();
        await screen.findByTestId('library-row-p');
        const u = userEvent.setup();
        const page = await rowActions(u, 'Doc p');
        expect(page).toContain('Download as Word');
        expect(page.indexOf('Download as Word')).toBe(page.indexOf('Archive') - 1);
        expect(await rowActions(u, 'Doc d')).toContain('Download as PowerPoint');
        expect((await rowActions(u, 'Doc n')).some((i) => i.startsWith('Download'))).toBe(false);
    });

    it('says where a row lives in plain words', async () => {
        lists({ documents: [row('s', { visibility: 'team', audience: 'restricted' }), row('o', { audience: 'organisation' }), row('p', { visibility: 'private' }), row('j', { projectId: 'p1' })], total: 4, people: {} });
        renderPage();
        expect(await screen.findByTestId('library-row-s')).toHaveTextContent('Shared with colleagues');
        expect(screen.getByTestId('library-row-o')).toHaveTextContent('Shared with the office');
        expect(screen.getByTestId('library-row-p')).toHaveTextContent('Private');
        expect(screen.getByTestId('library-row-j')).toHaveTextContent('In a project');
    });
});

/**
 * The Templates tab as it was: a grid of cards in three sections, its own toolbar with the Filter button, filing
 * own templates together, and text blocks as a kind of the tab.
 */
const REDESIGN_STARTERS = [{ id: 'proposal', name: 'Offerte', docType: 'quote', settings: { contract: { parameters: [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }] } } }];

describe('the Templates tab and filing from a row', () => {
const folders = { list: [] as Array<{ id: string; name: string; parentId: string | null }> };
beforeEach(() => {
    // The Word templates come over the typed client (fetch): none here.
    stubRecordingFetch((call) => (call.url.includes('/api/templates') ? jsonResponse({ templates: [] }) : jsonResponse({}, 404)));
    folders.list = [];
    client.get.mockReset().mockImplementation(async () => ({ user: { id: 'me', displayName: 'Me' } }));
    api.documentRequest.mockImplementation(async (path: string, data?: { name?: string }) => {
        if (path === '/folders' && data?.name) { folders.list = [{ id: 'f-new', name: data.name, parentId: null }]; return { folder: folders.list[0] }; }
        if (path === '/folders') return { folders: folders.list };
        if (path.startsWith('/starters')) return { starters: REDESIGN_STARTERS };
        return {};
    });
    lists(({ kind }): Answer => (kind === 'template'
        ? { documents: [row('mine', { kind: 'template' }), row('org', { kind: 'template', userId: 'anna', visibility: 'team' })], total: 2, people: { anna: { name: 'Anna' } } }
        : { documents: [row('a')], total: 1, people: {} }));
});
afterEach(() => { vi.unstubAllGlobals(); });

    it('makes a folder from New, the one button of the header; it shows under Folders in the places column', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        const u = userEvent.setup();
        expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
        await u.click(screen.getByTestId('documents-new'));
        await u.click(within(await screen.findByRole('menu', { name: 'New' })).getByRole('menuitem', { name: 'New folder' }));
        await u.type(screen.getByTestId('documents-new-folder-name'), 'Klanten');
        await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create folder' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/folders', { name: 'Klanten', parentId: null }));
        expect(await within(screen.getByTestId('overview-places')).findByRole('button', { name: 'Klanten' })).toBeInTheDocument();
    });

    it('files one document from its row menu: a folder and categories in one dialog', async () => {
        folders.list = [{ id: 'f1', name: 'Klanten', parentId: null }];
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await rowAction(u, 'Doc a', 'Folder and categories…');
        const dialog = await screen.findByRole('dialog');
        await u.selectOptions(within(dialog).getByTestId('file-row-folder'), 'f1');
        await u.type(within(dialog).getByTestId('file-row-categories'), 'Sales, Q3');
        await u.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('a', { folderId: 'f1', categories: ['Sales', 'Q3'] }));
    });

    it('sorts the templates by what they make: the reader\'s own, the organisation\'s and then the built-ins make a PDF', async () => {
        api.createDocument.mockResolvedValue({ id: 'filled' });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        expect(screen.getByTestId('documents-new')).toHaveTextContent('New template');
        const pdf = await screen.findByRole('region', { name: 'Makes a PDF' });
        // One "New template": the header's, which asks what it should make.
        expect(screen.queryByTestId('templates-new')).toBeNull();
        await u.click(screen.getByTestId('documents-new'));
        expect(await screen.findByTestId('new-template-dialog')).toHaveTextContent('What should the template make?');
        expect(screen.queryByTestId('document-gallery')).toBeNull();
        await u.keyboard('{Escape}');
        const builtIn = await within(pdf).findByTestId('template-row-builtin:proposal');
        expect(builtIn).toHaveTextContent('4 fields');
        const mine = within(pdf).getByTestId('template-row-mine');
        const org = within(pdf).getByTestId('template-row-org');
        expect(org).toHaveTextContent('Doc org');
        // What the reader made comes first, then the organisation's; the built-in examples at the end.
        expect(mine.compareDocumentPosition(org) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(org.compareDocumentPosition(builtIn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await u.click(within(builtIn).getByRole('button', { name: 'Use Offerte' }));
        await waitFor(() => expect(api.createDocument).toHaveBeenCalledWith(expect.objectContaining({ starterId: 'proposal', kind: 'document' })));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor filled');
    });

    it('says what a text block is when there are none, with one action', async () => {
        api.listDocumentsPage.mockImplementation(async ({ kind }: { kind?: string }) => ({ documents: kind === 'section' ? [] : [row('a')], total: kind === 'section' ? 0 : 1, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await textBlocks(u);
        expect(await screen.findByText('No text blocks yet')).toBeInTheDocument();
        await u.click(screen.getByTestId('documents-new'));
        expect(await screen.findByTestId('document-gallery')).toBeInTheDocument();
    });

    it('shows the text blocks as a kind of the Templates tab, says what one is, with the header action and filters that fit', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await textBlocks(u);
        expect(screen.getByTestId('documents-new')).toHaveTextContent('New text block');
        expect(screen.queryByRole('group', { name: 'Kind' })).not.toBeInTheDocument();
        await openFilter(u);
        expect(screen.queryByRole('combobox', { name: 'Home' })).not.toBeInTheDocument();
        await u.keyboard('{Escape}');
        // Cards or a list, as on the documents.
        expect(screen.getByRole('radiogroup', { name: 'Show as' })).toBeInTheDocument();
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'section' })));
        expect(await screen.findByTestId('documents-text-blocks')).toBeInTheDocument();
        expect(screen.getByTestId('text-blocks-what')).toHaveTextContent('A text block is a piece you reuse');
        expect(screen.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true');
    });

    it('files own templates together: a box on the cards the reader owns, and the bar adds categories', async () => {
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await templatesTab(u);
        await screen.findByTestId('template-row-mine');
        expect(screen.queryByRole('checkbox', { name: 'Select Doc org' })).not.toBeInTheDocument();
        await u.click(screen.getByRole('checkbox', { name: 'Select Doc mine' }));
        expect(screen.getByTestId('library-bulk')).toHaveTextContent('1 selected');
        await u.type(screen.getByRole('textbox', { name: 'Categories' }), 'Sales');
        await u.click(screen.getByRole('button', { name: 'Add categories' }));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('mine', { categories: ['Sales'] }));
    });

    it('files text blocks together: a ticked box brings the bar', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await textBlocks(u);
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        expect(screen.getByTestId('library-bulk')).toHaveTextContent('1 selected');
    });

    it('finds a built-in template by its name while filtering, and hides the built-ins under another filter', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await templatesTab(u);
        await screen.findByTestId('template-row-builtin:proposal');
        const field = screen.getByRole('searchbox', { name: 'Filter documents' });
        await u.type(field, 'offer');
        expect(await screen.findByRole('button', { name: 'Use Offerte' })).toBeInTheDocument();
        await u.clear(field);
        await u.type(field, 'invoice');
        await waitFor(() => expect(screen.queryByTestId('template-row-builtin:proposal')).not.toBeInTheDocument());
        await u.clear(field);
        await openFilter(u);
        await u.type(screen.getByRole('textbox', { name: 'Category' }), 'Legal');
        await waitFor(() => expect(screen.queryByTestId('template-row-builtin:proposal')).not.toBeInTheDocument());
    });

    it('narrows the templates by folder once a folder exists', async () => {
        folders.list = [{ id: 'f1', name: 'Klanten', parentId: null }];
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByRole('combobox', { name: 'Folder' })).not.toBeInTheDocument();
        await templatesTab(u);
        await u.selectOptions(await filterChoice(u, 'Folder'), 'f1');
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'template', folderId: 'f1' })));
        await u.selectOptions(await filterChoice(u, 'Folder'), 'root');
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'template', folderId: '' })));
    });

});

const today = (hour: number) => { const d = new Date(); d.setHours(hour, 0, 0, 0); return d.toISOString(); };
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const ROWS = [
    row('text', { name: 'Notulen overleg', docType: 'page', updatedAt: today(10) }),
    row('sheet', { name: 'Begroting', docType: 'spreadsheet', updatedAt: today(8) }),
    row('deck', { name: 'Klantavond', docType: 'presentation', updatedAt: daysAgo(30) }),
    row('quote', { name: 'Offerte groenonderhoud', docType: 'quote', updatedAt: daysAgo(40) }),
    row('nb', { name: 'Onderzoek', docType: 'notebook', updatedAt: daysAgo(50) }),
];
/** The library as the server answers it (libraryTestKit.libraryServer). */
const serve = (rows: Array<ReturnType<typeof row>>, extra: Record<string, unknown> = {}) => api.listDocumentsPage.mockImplementation(libraryServer(rows, extra));

const chips = () => screen.getByRole('radiogroup', { name: 'Type' });
const rowNames = () => screen.getAllByTestId(/^library-row-/).map((r) => r.getAttribute('data-row-id'));

/**
 * The Documents overview on the library's own data: type chips by what a row downloads as, with counts; the places;
 * search in names and text; sort and time groups; list or grid; rows of the same name folded; the "New" menu with
 * no Bee entry, and "Upload a file" opening a new chat with the file; old kinds opening in their own editors; the
 * keyboard; and the places as one menu where the column does not fit.
 */
describe('the Documents overview', () => {
    beforeEach(() => {
        localStorage.clear();
        setCurrentUser(null);
        client.get.mockReset().mockResolvedValue({ user: { id: 'me', displayName: 'Me' } });
        api.documentRequest.mockImplementation(async (path: string) => {
            if (path === '/folders') return { folders: [{ id: 'f1', name: 'Klanten', parentId: null }] };
            if (path.startsWith('/starters')) return { starters: [] };
            return {};
        });
        serve(ROWS);
    });

    describe('type chips', () => {
        it('lists the families by name alone, no counts, and asks the server for no counts', async () => {
            renderPage();
            await screen.findByTestId('library-row-text');
            expect(within(chips()).getAllByRole('radio').map((c) => c.textContent)).toEqual(['All', 'Word', 'Excel', 'PowerPoint', 'PDF', 'Pictures', 'Notebooks']);
            // One count request remains: what this reader may start (notebooks, sheets); none per chip.
            expect(api.listDocumentsPage.mock.calls.filter((c) => (c[0] as Record<string, unknown>).limit === 1 && (c[0] as Record<string, unknown>).family)).toHaveLength(0);
            // Colour only in the glyph: no chip, row or badge carries a coloured fill.
            expect(document.querySelectorAll('[class*="-soft"]')).toHaveLength(0);
        });

        it('a chip narrows the list to its family, with the row\'s type saying which kind it is', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.click(within(chips()).getByRole('radio', { name: /^Excel/ }));
            await waitFor(() => expect(lastList()).toMatchObject({ family: 'excel', files: '1' }));
            await waitFor(() => expect(rowNames()).toEqual(['sheet']));
            expect(screen.getByTestId('library-row-sheet')).toHaveTextContent('Bee Flow sheet');
            expect(within(chips()).getByRole('radio', { name: /^Excel/ })).toHaveAttribute('aria-checked', 'true');
        });

        it('moves between the chips with the arrow keys, one Tab stop', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            const all = within(chips()).getByRole('radio', { name: /^All/ });
            expect(within(chips()).getAllByRole('radio').filter((c) => c.tabIndex === 0)).toEqual([all]);
            all.focus();
            await u.keyboard('{ArrowRight}');
            expect(within(chips()).getByRole('radio', { name: /^Word/ })).toHaveFocus();
            await waitFor(() => expect(lastList()).toMatchObject({ family: 'word' }));
        });
    });

    describe('places', () => {
        it('All, Mine, Shared with me and In projects narrow the list on the server', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            expect(lastList()).not.toHaveProperty('place');
            for (const [name, place] of [['Mine', 'mine'], ['Shared with me', 'shared'], ['In projects', 'projects']] as const) {
                await u.click(within(screen.getByTestId('overview-places')).getByRole('radio', { name }));
                await waitFor(() => expect(lastList()).toMatchObject({ place }));
            }
            await u.click(within(screen.getByTestId('overview-places')).getByRole('radio', { name: 'All' }));
            await waitFor(() => expect(lastList()).not.toHaveProperty('place'));
        });

        it('inside a folder the breadcrumbs say where the list is, and each step above it goes back up', async () => {
            api.documentRequest.mockImplementation(async (path: string) => {
                if (path === '/folders') return { folders: [{ id: 'f1', name: 'Klanten', parentId: null }, { id: 'f2', name: '2026', parentId: 'f1' }] };
                return {};
            });
            window.history.replaceState(null, '', '/app/documents?folder=f2');
            renderPage();
            const u = userEvent.setup();
            const crumbs = await screen.findByRole('navigation', { name: 'You are here' });
            await waitFor(() => expect(within(crumbs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Documents', 'Klanten', '2026']));
            expect(within(crumbs).getByText('2026')).toHaveAttribute('aria-current', 'page');
            await u.click(within(crumbs).getByRole('button', { name: 'Klanten' }));
            await waitFor(() => expect(lastList()).toMatchObject({ folderId: 'f1' }));
            await u.click(within(screen.getByRole('navigation', { name: 'You are here' })).getByRole('button', { name: 'Documents' }));
            await waitFor(() => expect(lastList()).not.toHaveProperty('folderId'));
            expect(screen.queryByRole('navigation', { name: 'You are here' })).not.toBeInTheDocument();
        });

        it('the archive says so above the list, with the way back', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.click(screen.getByTestId('overview-place-archive'));
            const crumbs = await screen.findByRole('navigation', { name: 'You are here' });
            expect(within(crumbs).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Documents', 'Archive']);
        });

        it('where the column does not fit, the places, the folders and the archive are one menu', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.click(within(screen.getByTestId('overview-places-menu')).getByRole('button', { name: 'All' }));
            const items = screen.getAllByRole('menuitemradio').map((i) => i.textContent);
            expect(items).toEqual(['All', 'Mine', 'Shared with me', 'In projects', 'Not in a folder', 'Klanten', 'Archive']);
            await u.click(screen.getByRole('menuitemradio', { name: 'Shared with me' }));
            await waitFor(() => expect(lastList()).toMatchObject({ place: 'shared' }));
        });
    });

    describe('search', () => {
        it('finds by name and by text, in two groups, with the match bold and underlined', async () => {
            search.hits = [{ id: 'body', name: 'Werkplan', docType: 'page', snippet: '…de offerte voor het groenonderhoud…', updatedAt: daysAgo(2) }];
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.type(screen.getByRole('searchbox', { name: 'Search names and text' }), 'offerte');
            await waitFor(() => expect(lastList()).toMatchObject({ query: 'offerte' }));
            expect(await screen.findByRole('heading', { name: 'In the name' })).toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'In the text' })).toBeInTheDocument();
            expect(screen.getByTestId('overview-search-heading')).toHaveTextContent(/^2 results for ‘offerte’$/);
            expect(screen.getByTestId('library-row-quote').querySelector('mark')).toHaveTextContent('Offerte');
            const hit = screen.getByTestId('library-row-text:body');
            expect(within(hit).getByTestId('snippet-match').querySelector('mark')).toHaveTextContent('offerte');
            await u.click(within(hit).getByRole('button', { name: 'Werkplan' }));
            expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor body');
        });

        it('says when nothing is found, where else to look, and clears the search', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.type(screen.getByRole('searchbox', { name: 'Search names and text' }), 'zzz');
            expect(await screen.findByText('Nothing found for ‘zzz’.')).toBeInTheDocument();
            expect(screen.getByText('Looking in a chat? Try Search (Ctrl K).')).toBeInTheDocument();
            await u.click(screen.getByRole('button', { name: 'Clear the search' }));
            expect(await screen.findByTestId('library-row-text')).toBeInTheDocument();
        });

        it('"/" puts the cursor in the search', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.keyboard('/');
            expect(screen.getByRole('searchbox', { name: 'Search names and text' })).toHaveFocus();
        });
    });

    describe('order, period and view', () => {
        it('groups by Today and Earlier while sorted by date, and drops the groups when sorted by name', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
            expect(screen.getByRole('heading', { name: 'Earlier' })).toBeInTheDocument();
            expect(rowNames()).toEqual(['text', 'sheet', 'deck', 'quote', 'nb']);
            await u.click(screen.getByRole('button', { name: 'Name' }));
            await waitFor(() => expect(rowNames()).toEqual(['sheet', 'deck', 'text', 'quote', 'nb']));
            expect(screen.queryByRole('heading', { name: 'Today' })).not.toBeInTheDocument();
        });

        it('the column headings order the list: Name by name, Changed newest first, and again oldest first', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            const changed = screen.getByRole('button', { name: 'Changed' });
            expect(changed).toHaveAttribute('aria-pressed', 'true');
            expect(screen.getByRole('button', { name: 'Name' })).toHaveAttribute('aria-pressed', 'false');
            await u.click(screen.getByRole('button', { name: 'Name' }));
            await waitFor(() => expect(lastList()).toMatchObject({ sort: 'name' }));
            expect(screen.getByRole('button', { name: 'Name' })).toHaveAttribute('aria-pressed', 'true');
            await u.click(changed);
            await waitFor(() => expect(lastList()).toMatchObject({ sort: 'updated' }));
            await u.click(changed);
            await waitFor(() => expect(lastList()).toMatchObject({ sort: 'oldest' }));
            await waitFor(() => expect(rowNames()).toEqual(['nb', 'quote', 'deck', 'sheet', 'text']));
            expect(screen.getByRole('heading', { name: 'Earlier' })).toBeInTheDocument();
        });

        it('in the list the headings sort, so the sort menu is only there for the grid', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            expect(screen.queryByTestId('overview-sort-menu')).not.toBeInTheDocument();
            await u.click(screen.getByRole('radio', { name: 'Grid' }));
            expect(screen.getByTestId('overview-sort-menu')).toBeInTheDocument();
        });

        it('a period keeps only what changed in it, and an empty result offers to clear the filters', async () => {
            renderPage();
            const u = userEvent.setup();
            await screen.findByTestId('library-row-text');
            await u.click(screen.getByRole('button', { name: 'Any time' }));
            await u.click(screen.getByRole('menuitemradio', { name: 'Today' }));
            expect(rowNames()).toEqual(['text', 'sheet']);
            await u.click(within(chips()).getByRole('radio', { name: /^PowerPoint/ }));
            expect(await screen.findByText('Nothing here with these filters.')).toBeInTheDocument();
            await u.click(screen.getByRole('button', { name: 'Clear the filters' }));
            await waitFor(() => expect(rowNames()).toHaveLength(5));
        });

        it('opens as a list, shows cards on request, and keeps the choice for next time', async () => {
            setCurrentUser('u-overview');
            const first = renderPage();
            await screen.findByTestId('library-row-text');
            expect(screen.getByTestId('overview-list')).toBeInTheDocument();
            await userEvent.setup().click(screen.getByRole('radio', { name: 'Grid' }));
            expect(screen.getByTestId('overview-grid')).toBeInTheDocument();
            expect(screen.getAllByTestId('overview-card')).toHaveLength(5);
            first.unmount();
            renderPage();
            expect(await screen.findByTestId('overview-grid')).toBeInTheDocument();
            setCurrentUser(null);
        });
    });

    describe('rows', () => {
        it('folds rows of the same name under the newest, without touching any of them', async () => {
            serve([row('new', { name: 'Offerte 2027', updatedAt: today(11) }), row('old', { name: 'Offerte 2027', updatedAt: today(9) }), row('x', { name: 'Brief' })]);
            renderPage();
            const u = userEvent.setup();
            const head = await screen.findByTestId('library-row-new');
            expect(screen.queryByTestId('library-row-old')).not.toBeInTheDocument();
            const fold = within(head).getByRole('button', { name: '1 more with the name Offerte 2027' });
            expect(fold).toHaveTextContent('+1 with the same name');
            expect(fold).toHaveAttribute('aria-expanded', 'false');
            await u.click(fold);
            const same = within(head).getByTestId('same-name-rows');
            expect(same).toHaveTextContent('Offerte 2027');
            await u.click(within(same).getByRole('button', { name: /Offerte 2027/ }));
            expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor old');
        });

        it('shows each old kind on the right, and opens it in its own editor from its menu', async () => {
            renderPage();
            const u = userEvent.setup();
            await u.click(within(await screen.findByTestId('library-row-text')).getByRole('button', { name: 'Notulen overleg' }));
            await rowAction(u, 'Notulen overleg', 'Open in editor');
            expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor text');
        });

        it('opens a notebook in the notebook workspace', async () => {
            renderPage();
            const u = userEvent.setup();
            await u.click(within(await screen.findByTestId('library-row-nb')).getByRole('button', { name: 'Onderzoek' }));
            expect(await screen.findByTestId('notebook-stub')).toHaveTextContent('notebook nb');
        });

        it('moves between rows with the arrow keys, and opens the menu with Shift+F10', async () => {
            renderPage();
            const u = userEvent.setup();
            const first = within(await screen.findByTestId('library-row-text')).getByRole('button', { name: 'Notulen overleg' });
            first.focus();
            await u.keyboard('{ArrowDown}');
            expect(within(screen.getByTestId('library-row-sheet')).getByRole('button', { name: 'Begroting' })).toHaveFocus();
            await u.keyboard('{End}');
            expect(within(screen.getByTestId('library-row-nb')).getByRole('button', { name: 'Onderzoek' })).toHaveFocus();
            await u.keyboard('{Shift>}{F10}{/Shift}');
            expect(await screen.findByRole('menu', { name: 'More actions for Onderzoek' })).toBeInTheDocument();
            await u.keyboard('{Escape}');
            first.focus();
            await u.keyboard('{Enter}');
            expect(await screen.findByTestId('side-file-panel')).toBeInTheDocument();
            await rowAction(u, 'Notulen overleg', 'Open in editor');
            expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor text');
        });
    });

    describe('"New"', () => {
        it('offers an upload, a template, a folder and starting empty, one line each, and nothing that makes something with Bee', async () => {
            renderPage();
            const u = userEvent.setup();
            await u.click(await screen.findByTestId('documents-new'));
            const menu = await screen.findByRole('menu', { name: 'New' });
            const items = within(menu).getAllByRole('menuitem');
            expect(items.map((i) => i.textContent)).toEqual(['Upload a file', 'From a template', 'New folder', 'Word', 'Excel', 'PowerPoint', 'PDF', 'Notebook']);
            expect(within(menu).queryByRole('menuitem', { name: /make it with bee/i })).not.toBeInTheDocument();
            expect(within(menu).getByText('Start empty')).toBeInTheDocument();
        });
    });
});

/**
 * The files of the person's chats in the overview: one row per file with its versions (the chat's own), opened in the
 * chat's file panel read-only, with one "Edit" that opens that chat at the version shown, or a new chat with the
 * file for one without a chat; a library copy folded into its file's row; the failure banner and older chats.
 */
describe('files from chats', () => {
    const conversation = (extra: Record<string, unknown> = {}) => ({ id: 'c1', kind: 'direct', title: 'Jaarrekening netjes maken', updatedAt: new Date().toISOString(), projectId: null, messages: filesChat(), ...extra });
    beforeEach(() => {
        client.get.mockReset().mockResolvedValue({ user: { id: 'me', displayName: 'Me' } });
        api.documentRequest.mockImplementation(async (path: string) => (path === '/folders' ? { folders: [] } : {}));
        serve([row('lib', { name: 'Notulen', docType: 'page' })]);
        myFiles.mockResolvedValue({ conversations: [conversation()], window: 100, more: false, before: null });
    });
    const chatRow = (name: string) => screen.getAllByTestId(/^chat-row-/).find((r) => within(r).queryByRole('button', { name })) as HTMLElement;

    it('lists each file once with the versions its chat has, and where it came from in plain text', async () => {
        renderPage();
        const offer = await waitFor(() => chatRow('Offerte.docx'));
        const versions = fileVersionsOf(filesChat(), 'Offerte.docx').filter((v) => v.origin !== 'source');
        expect(within(offer).getByTestId('file-row-expand')).toHaveTextContent(`${versions.length} versions`);
        expect(offer).toHaveTextContent('From chat ‘Jaarrekening netjes maken’');
        expect(within(offer).queryByRole('link', { name: /Jaarrekening/ })).not.toBeInTheDocument();
        expect(chatRow('Offerte (nieuwe opmaak).pdf')).toHaveTextContent('Made from Offerte.docx');
        expect(chatRow('Plan.pptx')).toBeInTheDocument();
        expect(screen.getAllByTestId(/^picture-row-/)).toHaveLength(2);
        await userEvent.setup().click(within(offer).getByTestId('file-row-expand'));
        expect(within(offer).getAllByTestId('timeline-version')).toHaveLength(versions.length);
    });

    it('shows them under their type chips and leaves them out of Shared with me', async () => {
        renderPage();
        const u = userEvent.setup();
        await waitFor(() => chatRow('Offerte.docx'));
        await u.click(screen.getByTestId('overview-type-image'));
        await waitFor(() => expect(screen.queryByTestId(/^chat-row-/)).not.toBeInTheDocument());
        expect(screen.getAllByTestId(/^picture-row-/)).toHaveLength(2);
        await u.click(screen.getByTestId('overview-type-all'));
        await u.click(within(screen.getByTestId('overview-places')).getByRole('radio', { name: 'Shared with me' }));
        await waitFor(() => expect(screen.queryAllByTestId(/^chat-row-/)).toHaveLength(0));
    });

    it('opens a version in the chat\'s file panel, read-only, with one "Edit" that opens that chat at that version', async () => {
        renderPage();
        const u = userEvent.setup();
        const offer = await waitFor(() => chatRow('Offerte.docx'));
        await u.click(within(offer).getByTestId('file-row-expand'));
        await u.click(within(offer).getByRole('button', { name: /^Open version 2 of Offerte.docx/ }));
        const panel = await screen.findByTestId('side-file-panel');
        expect(panel).toHaveTextContent('Offerte.docx v2 read-only');
        expect(panel).toHaveTextContent('From chat ‘Jaarrekening netjes maken’ · Private');
        expect(within(panel).getAllByRole('button').filter((b) => /^(edit|ask bee)$/i.test(b.textContent || ''))).toHaveLength(1);
        await u.click(within(panel).getByRole('button', { name: 'Edit Offerte.docx' }));
        expect(window.location.pathname).toBe('/app/d/c1');
        expect(takeFileOpen('c1')).toEqual({ conversationId: 'c1', name: 'Offerte.docx', version: 2 });
    });

    it('folds the library copy a chat made of a file into that file\'s row', async () => {
        lists({ documents: [row('copy1', { name: 'Begroting', docType: 'spreadsheet' }), row('lib', { name: 'Notulen', docType: 'page' })], total: 2, people: {} });
        const built = [user('u1', [], '2026-12-03T09:00:00'), answerMessage('a1', { files: [versionCard('Begroting.xlsx', 1, { source: 'create_spreadsheet', documentId: 'copy1' })] }, '2026-12-03T09:01:00')];
        myFiles.mockResolvedValue({ conversations: [conversation({ messages: built })], window: 100, more: false, before: null });
        renderPage();
        const u = userEvent.setup();
        const book = await waitFor(() => chatRow('Begroting.xlsx'));
        expect(screen.queryByTestId('library-row-copy1')).not.toBeInTheDocument();
        await u.click(within(book).getByRole('button', { name: 'Also as a Bee Flow sheet' }));
        await u.click(await screen.findByTestId('file-edit'));
        await waitFor(() => expect(window.location.pathname).toBe('/app'));
    });

    it('says when they could not be loaded, keeps the library rows, and tries again', async () => {
        myFiles.mockRejectedValueOnce(new Error('boom'));
        renderPage();
        const u = userEvent.setup();
        expect(await screen.findByTestId('chat-files-failed')).toHaveTextContent('Your files from chats could not be loaded.');
        expect(screen.getByTestId('library-row-lib')).toBeInTheDocument();
        await u.click(within(screen.getByTestId('chat-files-failed')).getByRole('button', { name: 'Try again' }));
        await waitFor(() => chatRow('Offerte.docx'));
    });

    it('reads the files of older chats on request', async () => {
        myFiles.mockResolvedValueOnce({ conversations: [conversation({ messages: [user('u1', [upload('Nieuw.docx')])] })], window: 1, more: true, before: '2026-12-01T10:00:00.000000Z' });
        myFiles.mockResolvedValueOnce({ conversations: [conversation({ id: 'c0', messages: [user('u0', [upload('Oud.pdf')])] })], window: 1, more: false, before: null });
        renderPage();
        const u = userEvent.setup();
        await waitFor(() => chatRow('Nieuw.docx'));
        await u.click(screen.getByTestId('chat-files-older'));
        await waitFor(() => chatRow('Oud.pdf'));
        expect(myFiles).toHaveBeenLastCalledWith('2026-12-01T10:00:00.000000Z');
        expect(screen.queryByTestId('chat-files-older')).not.toBeInTheDocument();
    });
});
