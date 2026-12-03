import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/shared/Toast';
import { setCurrentUser } from '@/utils/scopedStorage';
import { testQueryClient, withQueryClient } from '../../test/queryWrapper';
import { filterChoice, openFilter, rowAction, rowActions, showArchive } from './library/libraryTestKit';
import { jsonResponse, stubRecordingFetch } from '../../test/recordingFetch';

/**
 * The library: loading, failed and empty are different screens; the list on
 * screen stays while the next page or search loads; totals and a pager;
 * archiving and deleting a folder ask first; the archive has a way back;
 * owner and last editor are named; a new page is one click. The intro names
 * only what this reader can make; the gallery copies one of the reader's own
 * templates; a shared row says "Shared"; categories are added, and cleared
 * only after a confirmation.
 */

const { api, client } = vi.hoisted(() => ({
    api: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(),
    },
    client: { get: vi.fn() },
}));
vi.mock('./documentsApi', () => api);
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), apiClient: client, default: client }));
vi.mock('./DocumentEditor', () => ({ default: ({ documentId, onBack }: { documentId: string; onBack?: () => void }) => <div data-testid="editor-stub">editor {documentId}<button type="button" onClick={onBack}>editor back</button></div> }));
vi.mock('./HouseStylePanel', () => ({ default: () => <div data-testid="house-style-stub" /> }));

const { default: DocumentsPage } = await import('./DocumentsPage');

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Doc ${id}`, userId: 'me', docType: 'letter', versionId: `v-${id}`, updatedAt: new Date().toISOString(), ...extra });
const TEMPLATE = { id: 'tpl-1', name: 'Welcome letter', docType: 'letter', kind: 'template' };
const deferred = <T,>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => { resolve = r; }); return { promise, resolve }; };

beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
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
    api.listDocumentsPage.mockResolvedValue({ documents: [row('a'), row('b', { userId: 'anna', updatedBy: 'ben', docType: 'page' })], total: 2, people: { anna: { name: 'Anna' }, ben: {} } });
});

const renderPage = () => render(withQueryClient(<DocumentsPage />));
const templatesTab = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('tab', { name: 'Templates' }));
/** Text blocks are a kind of the Templates tab: its chip. */
const textBlocks = async (u: ReturnType<typeof userEvent.setup>) => {
    await templatesTab(u);
    await u.click(within(screen.getByRole('group', { name: 'Templates or text blocks' })).getByRole('button', { name: 'Text blocks' }));
};

describe('DocumentsPage: workspace and Studio management', () => {
    it('opens owned and shared documents without offering house-style management', async () => {
        const onDocumentChange = vi.fn();
        render(withQueryClient(<DocumentsPage onDocumentChange={onDocumentChange} user={{ id: 'me', permissions: ['page_chat'] }} />));
        await screen.findByTestId('library-row-a');
        await userEvent.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'House style' })).not.toBeInTheDocument();
        await userEvent.keyboard('{Escape}');
        expect(screen.getByTestId('documents-new')).toBeInTheDocument();
        await userEvent.click(within(screen.getByTestId('library-row-b')).getByRole('button', { name: /^Doc b/ }));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor b');
        expect(onDocumentChange).toHaveBeenCalledWith('b');
    });

    it('comes back from a document to the folder it was opened in', async () => {
        window.history.replaceState(null, '', '/app/documents?folder=f1');
        const onDocumentChange = vi.fn();
        const client = testQueryClient();
        const ui = (id: string | null) => withQueryClient(<DocumentsPage initialDocumentId={id} onDocumentChange={onDocumentChange} />, client);
        const view = render(ui(null));
        await screen.findByTestId('library-row-a');
        window.history.replaceState(null, '', '/app/documents/a');
        view.rerender(ui('a'));
        await userEvent.click(await screen.findByRole('button', { name: 'editor back' }));
        expect(onDocumentChange).toHaveBeenLastCalledWith(null, '?folder=f1');
    });

    it('offers house style in Studio and removes the panel on return to workspace mode', async () => {
        const view = render(withQueryClient(<DocumentsPage mode="studio" />));
        await userEvent.click(await screen.findByRole('button', { name: 'More' }));
        await userEvent.click(await screen.findByRole('menuitem', { name: 'House style' }));
        expect(screen.getByTestId('house-style-stub')).toBeInTheDocument();
        view.rerender(withQueryClient(<DocumentsPage mode="workspace" />));
        expect(await screen.findByTestId('documents-library')).toBeInTheDocument();
        expect(screen.queryByTestId('house-style-stub')).not.toBeInTheDocument();
    });
});

describe('DocumentsPage: states', () => {
    it('shows placeholders while the first page loads, then the rows with owner and last editor', async () => {
        const first = deferred<unknown>();
        api.listDocumentsPage.mockReturnValueOnce(first.promise);
        renderPage();
        expect(screen.getByRole('status', { name: 'Loading documents…' })).toBeInTheDocument();
        await act(async () => { first.resolve({ documents: [row('a'), row('b', { userId: 'anna', updatedBy: 'ben', docType: 'page' })], total: 2, people: { anna: { name: 'Anna' } } }); });
        expect(await screen.findByTestId('library-row-a')).toHaveTextContent('Letter');
        expect(screen.getByTestId('library-row-a')).toHaveTextContent('Private · You');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Page');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('Private · Anna');
        expect(screen.getByTestId('library-row-b')).toHaveTextContent('edited by Former member');
    });

    it('says the list could not be loaded, and tries again', async () => {
        api.listDocumentsPage.mockRejectedValueOnce(new Error('boom'));
        renderPage();
        expect(await screen.findByRole('alert')).toHaveTextContent('The documents could not be loaded.');
        await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByTestId('library-row-a')).toBeInTheDocument();
    });

    it('an empty library explains itself and offers to start one', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [], total: 0, people: {} });
        renderPage();
        expect(await screen.findByText('No documents here yet')).toBeInTheDocument();
    });

    it('shows no pager while everything fits on one page', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByTestId('documents-pager')).not.toBeInTheDocument();
    });

    it('keeps the list on screen while a search loads, and pages with a total', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('a')], total: 41, people: {} });
        renderPage();
        expect(await screen.findByTestId('documents-pager-range')).toHaveTextContent('1–30 of 41');
        const next = deferred<unknown>();
        api.listDocumentsPage.mockReturnValueOnce(next.promise);
        const u = userEvent.setup();
        await u.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'plan');
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'plan', offset: 0 })));
        expect(screen.getByTestId('library-row-a')).toBeInTheDocument();
        expect(screen.getByTestId('library-grid')).toHaveAttribute('aria-busy', 'true');
        await act(async () => { next.resolve({ documents: [row('p')], total: 1, people: {} }); });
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
        api.listDocumentsPage.mockResolvedValue({ documents: [row('a', { audience: 'organisation' })], total: 1, people: {} });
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

    it('the archive lists what was archived and brings it back', async () => {
        api.unarchiveDocument.mockResolvedValue({ id: 'a' });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await showArchive(u);
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ archived: '1' })));
        await rowAction(u, 'Doc a', 'Restore');
        await waitFor(() => expect(api.unarchiveDocument).toHaveBeenCalledWith('a'));
    });

    it('switching to the archive shows loading, not the active rows with archive actions', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        const pending = deferred<unknown>();
        api.listDocumentsPage.mockImplementation(() => pending.promise);
        await showArchive(u);
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ archived: '1' })));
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
});

describe('DocumentsPage: starting one', () => {
    it('a page is one click from the gallery, and opens straight away', async () => {
        api.createDocument.mockResolvedValue({ id: 'new-page' });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByTestId('documents-new'));
        await u.click(await screen.findByTestId('documents-new-page'));
        await waitFor(() => expect(api.createDocument).toHaveBeenCalledWith(expect.objectContaining({ docType: 'page', name: 'Untitled page', kind: 'document' })));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor new-page');
    });
});

describe('DocumentsPage: the archive is one view', () => {
    it('lists every kind when archived, and labels templates and sections', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await templatesTab(u);
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'template' })));
        // The archive is a choice of the Home filter, which the Documents tab has.
        await openFilter(u);
        expect(screen.queryByRole('combobox', { name: 'Home' })).not.toBeInTheDocument();
        await u.keyboard('{Escape}');
        await u.click(screen.getByRole('tab', { name: 'Documents' }));
        api.listDocumentsPage.mockResolvedValue({ documents: [row('t', { kind: 'template' }), row('s', { kind: 'section' }), row('d', { kind: 'document' })], total: 3, people: {} });
        await showArchive(u);
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ archived: '1' })));
        expect(api.listDocumentsPage.mock.lastCall?.[0]).not.toHaveProperty('kind');
        expect(await screen.findByTestId('library-kind-t')).toHaveTextContent('Template');
        expect(screen.getByTestId('library-kind-s')).toHaveTextContent('Text block');
        expect(screen.queryByTestId('library-kind-d')).not.toBeInTheDocument();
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
        api.listDocumentsPage.mockResolvedValue({ documents: [row('a'), row('c')], total: 2, people: {} });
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
});

describe('DocumentsPage: what each row offers', () => {
    it('offers no copy of a spreadsheet to a reader who may not start spreadsheets', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('s', { docType: 'spreadsheet' }), row('a')], total: 2, people: {}, spreadsheets: false });
        renderPage();
        await screen.findByTestId('library-row-s');
        const u = userEvent.setup();
        expect(await rowActions(u, 'Doc s')).not.toContain('Make a copy');
        expect(await rowActions(u, 'Doc a')).toContain('Make a copy');
    });

    it('offers an organisation admin to archive a team template of someone else', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('t', { userId: 'anna', kind: 'template', visibility: 'team' }), row('p', { userId: 'anna', kind: 'document', visibility: 'team' })], total: 2, people: {} });
        render(withQueryClient(<DocumentsPage user={{ id: 'me', orgRole: 'org_admin' }} />));
        await screen.findByTestId('library-row-t');
        const u = userEvent.setup();
        expect(await rowActions(u, 'Doc t')).toContain('Archive');
        expect(await rowActions(u, 'Doc p')).not.toContain('Archive');
    });

    it('steps back a page when archiving empties the last one', async () => {
        let archived = false;
        api.deleteDocument.mockImplementation(async () => { archived = true; return true; });
        api.listDocumentsPage.mockImplementation(async ({ offset }: { offset: number }) => (offset === 30
            ? { documents: archived ? [] : [row('z')], total: archived ? 30 : 31, people: {} }
            : { documents: [row('a')], total: archived ? 30 : 31, people: {} }));
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByTestId('documents-pager-next'));
        await rowAction(u, 'Doc z', 'Archive');
        expect(await screen.findByTestId('library-row-a')).toBeInTheDocument();
        expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 }));
        expect(screen.queryByText('No documents here yet')).not.toBeInTheDocument();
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
        expect(screen.getByRole('button', { name: 'Customers' })).toHaveAttribute('aria-current', 'true');
        expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ folderId: 'f1' }));
    });
});

describe('DocumentsPage: the intro names what this reader can make', () => {
    it('without notebooks and spreadsheets', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [], total: 0, people: {} });
        renderPage();
        expect(await screen.findByText('Make pages, customer documents and presentations here, on your own or together.')).toBeInTheDocument();
    });

    it('with notebooks and spreadsheets', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [], total: 0, people: {}, notebooks: true, spreadsheets: true });
        renderPage();
        expect(await screen.findByText('Make pages, notebooks, spreadsheets, customer documents and presentations here, on your own or together.')).toBeInTheDocument();
    });

    it('says nothing above a library that has documents', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByTestId('documents-intro')).not.toBeInTheDocument();
    });

    it('calls the designed type "Customer documents" in the Kind filter, and Pages for a page', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        const kind = screen.getByRole('group', { name: 'Kind' });
        expect(within(kind).getAllByRole('button').map((o) => o.textContent)).toEqual(['All kinds', 'Pages', 'Customer documents', 'Presentations']);
    });
});

describe('DocumentsPage: own templates in the gallery', () => {
    it('offers them, and choosing one copies it into a new document in the open folder', async () => {
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('button', { name: 'Customers' }));
        await u.click(screen.getByTestId('documents-new'));
        await u.click(await screen.findByTestId('documents-new-template-tpl-1'));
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

describe('DocumentsPage: sharing as the row says it', () => {
    it('says Shared, not Team, and the filter offers Private, Shared, and who it is shared with', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('s', { visibility: 'team' }), row('p', { visibility: 'private' })], total: 2, people: {} });
        renderPage();
        expect(await screen.findByTestId('library-row-s')).toHaveTextContent('Shared · You');
        expect(screen.getByTestId('library-row-s')).not.toHaveTextContent('Team');
        expect(screen.getByTestId('library-row-p')).not.toHaveTextContent('Shared');
        const filter = await filterChoice(userEvent.setup(), 'Home');
        expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toEqual(['Private and shared', 'Private', 'Shared', 'Shared with people', 'Whole organisation', 'Archived']);
        expect(within(filter).getByRole('option', { name: 'Shared' })).toHaveValue('team');
    });
});

describe('DocumentsPage: categories on several at once', () => {
    it('adds categories to what each row already has', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('a', { categories: ['Legal'] }), row('c')], total: 2, people: {} });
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

    it('does not add an empty list', async () => {
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
        expect(screen.getByRole('button', { name: 'Add categories' })).toBeDisabled();
    });

    it('clears categories only after a confirmation', async () => {
        api.listDocumentsPage.mockResolvedValue({ documents: [row('a', { categories: ['Legal'] })], total: 1, people: {} });
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Doc a' }));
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

/**
 * The library as a library page (FRONTEND-REDESIGN 5.5, increment 10): two tabs, one toolbar row (a filter field
 * and one Filter button on a phone), no folder column until a folder exists, the Templates tab as a grid of cards
 * in three sections, and "New document" with "From a template" and a way to every template.
 */
const REDESIGN_STARTERS = [{ id: 'proposal', name: 'Offerte', docType: 'quote', settings: { contract: { parameters: [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }] } } }];

describe('the Documents library page (FRONTEND-REDESIGN 5.5)', () => {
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
    api.listDocumentsPage.mockImplementation(async ({ kind }: { kind?: string }) => (kind === 'template'
        ? { documents: [row('mine', { kind: 'template' }), row('org', { kind: 'template', userId: 'anna', visibility: 'team' })], total: 2, people: { anna: { name: 'Anna' } } }
        : { documents: [row('a')], total: 1, people: {} }));
});
afterEach(() => { vi.unstubAllGlobals(); });


    it('has one tab level and one toolbar row: the search field, the type chips, cards or list, and one Filter button for Home and sort', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Documents', 'Templates']);
        const toolbar = screen.getByTestId('documents-toolbar');
        expect(within(toolbar).getByRole('searchbox', { name: 'Filter documents' })).toBeInTheDocument();
        // Home and sort are not in the row: they are behind the one Filter button.
        // (On a narrow list the kinds are one select instead of the chips.)
        expect(within(toolbar).getAllByRole('combobox').map((c) => c.getAttribute('aria-label'))).toEqual(['Kind of document']);
        expect(within(toolbar).getByRole('group', { name: 'Kind' })).toBeInTheDocument();
        expect(within(toolbar).getByRole('radiogroup', { name: 'Show as' })).toBeInTheDocument();
        const u = userEvent.setup();
        await u.click(within(toolbar).getByTestId('documents-filter-button'));
        const drawer = await screen.findByRole('dialog', { name: 'Filter documents' });
        for (const name of ['Home', 'Sort']) expect(within(drawer).getByRole('combobox', { name })).toBeInTheDocument();
        await u.selectOptions(within(drawer).getByRole('combobox', { name: 'Home' }), 'private');
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ visibility: 'private' })));
        await u.click(within(drawer).getByRole('button', { name: 'Show documents' }));
        expect(screen.getByTestId('documents-filter-button')).toHaveTextContent('Filter (1)');
    });

    it('shows the documents as cards with a picture, and as rows once the reader chooses List (kept for next time)', async () => {
        localStorage.clear();
        setCurrentUser('u-layout');
        const first = renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.getByTestId('library-grid')).toBeInTheDocument();
        expect(screen.getByTestId('library-thumb-a')).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'List' }));
        expect(screen.getByTestId('library-list')).toBeInTheDocument();
        expect(screen.queryByTestId('library-thumb-a')).not.toBeInTheDocument();
        first.unmount();
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.getByTestId('library-list')).toBeInTheDocument();
        setCurrentUser(null);
        localStorage.clear();
    });

    it('shows the folder column once a folder exists; the first one is made from the header\'s menu', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByRole('complementary', { name: 'Folders' })).toBeNull();
        const u = userEvent.setup();
        await u.click(screen.getByRole('button', { name: 'More' }));
        await u.click(await screen.findByRole('menuitem', { name: 'New folder' }));
        await u.type(screen.getByTestId('documents-new-folder-name'), 'Klanten');
        await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create folder' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/folders', { name: 'Klanten', parentId: null }));
        expect(await screen.findByRole('complementary', { name: 'Folders' })).toHaveTextContent('Klanten');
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

    it('"New document" groups the choices, says "From a template", and leads to every template', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByTestId('documents-new'));
        const gallery = await screen.findByRole('dialog', { name: 'New document' });
        expect(within(gallery).getByRole('heading', { name: 'From a template' })).toBeInTheDocument();
        await u.click(within(gallery).getByTestId('documents-see-templates'));
        await waitFor(() => expect(screen.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true'));
    });
});
