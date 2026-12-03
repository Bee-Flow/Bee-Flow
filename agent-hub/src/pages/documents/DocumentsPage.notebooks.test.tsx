import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { withQueryClient } from '../../test/queryWrapper';
import { setCurrentUser } from '@/utils/scopedStorage';
import { chipLabels, listMock, rowAction, rowActions, showArchive } from './library/libraryTestKit';

/**
 * A notebook is a document type: it is a row in the library (with its source
 * count), a type to filter on and a choice of "New", but only for a reader
 * the server lists notebooks for; it opens the notebook workspace in place,
 * is filed through its own route, and is archived like any document (after a
 * confirmation that says it leaves its project). Only in the Archived view is
 * it restored or deleted for good, again after a confirmation that says so.
 */

const { api, notebookApi, client } = vi.hoisted(() => ({
    api: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(),
    },
    notebookApi: vi.fn(),
    client: { get: vi.fn() },
}));
vi.mock('./documentsApi', () => api);
vi.mock('../../api/notebookApi', () => ({ notebookApi }));
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), apiClient: client, default: client }));
vi.mock('./DocumentEditor', () => ({ default: ({ documentId }: { documentId: string }) => <div data-testid="editor-stub">editor {documentId}</div> }));
vi.mock('./HouseStylePanel', () => ({ default: () => <div data-testid="house-style-stub" /> }));
vi.mock('./notebook/detail/NotebookDetail', () => ({
    default: ({ notebookId, onBack }: { notebookId: string; onBack: () => void }) => (
        <div data-testid="notebook-stub">notebook {notebookId}<button type="button" onClick={onBack}>back</button></div>
    ),
}));

const { default: DocumentsPage } = await import('./DocumentsPage');

type Answer = { documents: unknown[]; total: number; people: Record<string, { name?: string }>; notebooks?: boolean };
const lists = (answer: Answer) => api.listDocumentsPage.mockImplementation(listMock(() => answer));
const lastList = () => api.listDocumentsPage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((q) => q.limit !== 1).at(-1);
const chooseKind = (u: ReturnType<typeof userEvent.setup>, family: string) => u.click(screen.getByTestId(`overview-type-${family}`));

const notebookRow = { id: 'nb1', name: 'Market research', userId: 'me', docType: 'notebook', kind: 'document', visibility: 'private', sourceCount: 3, updatedAt: new Date().toISOString() };
const docRow = { id: 'd1', name: 'Offer', userId: 'me', docType: 'letter', versionId: 'v1', updatedAt: new Date().toISOString() };

beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
    for (const fn of Object.values(api)) fn.mockReset();
    notebookApi.mockReset();
    client.get.mockReset().mockResolvedValue({ user: { id: 'me', displayName: 'Me' } });
    api.documentRequest.mockImplementation(async (path: string) => {
        if (path === '/folders') return { folders: [{ id: 'f1', name: 'Customers', parentId: null }] };
        if (path.startsWith('/starters')) return { starters: [] };
        return {};
    });
    lists({ documents: [notebookRow, docRow], total: 2, people: {}, notebooks: true });
});


const renderPage = (props: Record<string, unknown> = {}) => render(withQueryClient(<DocumentsPage {...props} />));

describe('DocumentsPage: notebooks in the library', () => {
    it('lists a notebook as a document of type Notebook, with its sources, and no copy', async () => {
        renderPage();
        const row = await screen.findByTestId('library-row-nb1');
        expect(row).toHaveTextContent('Notebook');
        expect(row).toHaveTextContent('3 sources');
        expect(row).toHaveTextContent('Private');
        const u = userEvent.setup();
        expect(await rowActions(u, 'Market research')).not.toContain('Make a copy');
        expect(await rowActions(u, 'Offer')).toContain('Make a copy');
    });

    it('while the list loads, the skeleton has the list\'s headings and the Notebooks chip a reader had before, so nothing moves', async () => {
        setCurrentUser('me');
        onTestFinished(() => { localStorage.clear(); setCurrentUser(null); });
        const first = renderPage();
        await screen.findByTestId('library-row-nb1');
        expect(chipLabels()).toContain('Notebooks');
        first.unmount();
        api.listDocumentsPage.mockImplementation(() => new Promise(() => undefined));
        renderPage();
        const loading = await screen.findByTestId('overview-loading');
        expect(loading.closest('[data-testid="overview-skeleton"]')?.querySelector('[data-testid="overview-columns"]')).not.toBeNull();
        expect(chipLabels()).toContain('Notebooks');
    });

    it('opens a notebook in place, and back returns to the library', async () => {
        const onDocumentChange = vi.fn();
        renderPage({ onDocumentChange });
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Market research' }));
        expect(await screen.findByTestId('notebook-stub')).toHaveTextContent('notebook nb1');
        expect(onDocumentChange).toHaveBeenLastCalledWith('notebook/nb1');
        await u.click(screen.getByRole('button', { name: 'back' }));
        expect(await screen.findByTestId('library-row-nb1')).toBeInTheDocument();
        expect(onDocumentChange).toHaveBeenLastCalledWith(null, '');
    });

    it('a notebook link opens that notebook straight away', async () => {
        renderPage({ initialDocumentId: 'notebook/nb9' });
        expect(await screen.findByTestId('notebook-stub')).toHaveTextContent('notebook nb9');
    });

    it('archives a notebook of a project like a document, after a confirmation that says it leaves it', async () => {
        lists({ documents: [{ ...notebookRow, projectId: 'p1' }, docRow], total: 2, people: {}, notebooks: true });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-nb1');
        // No delete for good from the live list.
        expect(await rowActions(u, 'Market research')).not.toContain('Delete for good');
        await rowAction(u, 'Market research', 'Archive');
        const dialog = await screen.findByRole('dialog');
        expect(dialog).toHaveTextContent('Archive "Market research"?');
        expect(dialog).toHaveTextContent('It leaves the project');
        expect(api.documentRequest).not.toHaveBeenCalledWith('/notebooks/nb1/archive', {}, 'POST');
        await u.click(within(dialog).getByRole('button', { name: 'Archive' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/notebooks/nb1/archive', {}, 'POST'));
        expect(api.deleteDocument).not.toHaveBeenCalled();
        expect(notebookApi).not.toHaveBeenCalled();
    });

    it('in the Archived view a notebook is restored, or deleted for good after a confirmation that says so', async () => {
        lists({ documents: [{ ...notebookRow, archived: true }], total: 1, people: {}, notebooks: true });
        renderPage();
        const u = userEvent.setup();
        await showArchive(u);
        await screen.findByTestId('library-row-nb1');
        await rowAction(u, 'Market research', 'Restore');
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/notebooks/nb1/unarchive', {}, 'POST'));
        expect(api.unarchiveDocument).not.toHaveBeenCalled();

        await rowAction(u, 'Market research', 'Delete for good');
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('sources, chat and versions');
        expect(dialog).toHaveTextContent('cannot be undone');
        expect(api.documentRequest).not.toHaveBeenCalledWith('/notebooks/nb1', undefined, 'DELETE');
        await u.click(within(dialog).getByRole('button', { name: 'Delete for good' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/notebooks/nb1', undefined, 'DELETE'));
        expect(notebookApi).not.toHaveBeenCalled();
    });

    it('the Notebook type filters the Archived view too', async () => {
        renderPage();
        const u = userEvent.setup();
        await showArchive(u);
        await chooseKind(u, 'notebook');
        await waitFor(() => expect(lastList()).toMatchObject({ archived: '1', docType: 'notebook' }));
    });

    it('files a notebook through its own route when documents are moved together', async () => {
        api.updateDocument.mockResolvedValue({});
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('checkbox', { name: 'Select Market research' }));
        await u.click(screen.getByRole('checkbox', { name: 'Select Offer' }));
        await u.selectOptions(screen.getByRole('combobox', { name: 'Move to folder' }), 'f1');
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/notebooks/nb1/filing', { folderId: 'f1' }, 'PATCH'));
        await waitFor(() => expect(api.updateDocument).toHaveBeenCalledWith('d1', { folderId: 'f1' }));
    });

    it('filters on the Notebook type', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-nb1');
        await chooseKind(u, 'notebook');
        await waitFor(() => expect(lastList()).toMatchObject({ docType: 'notebook' }));
        // Templates hold no notebooks: the Documents type chips are no filter there, and the tab's own have no notebook.
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        await waitFor(() => expect(lastList()).toMatchObject({ kind: 'template', docType: undefined }));
        expect(within(screen.getByRole('radiogroup', { name: 'Type' })).queryByRole('radio', { name: /^Notebooks/ })).not.toBeInTheDocument();
        expect(screen.queryByTestId('overview-type-chips')).not.toBeInTheDocument();
    });
});

describe('DocumentsPage: starting a notebook', () => {
    it('makes a notebook from "New", in the open folder, and opens it', async () => {
        notebookApi.mockResolvedValue({ success: true, notebook: { id: 'nb-new' } });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Customers' }));
        await u.click(screen.getByTestId('documents-new'));
        await u.click(await screen.findByTestId('documents-new-notebook'));
        await waitFor(() => expect(notebookApi).toHaveBeenCalledWith('/', { method: 'POST', body: JSON.stringify({ name: 'Untitled notebook' }) }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/notebooks/nb-new/filing', { folderId: 'f1' }, 'PATCH'));
        expect(await screen.findByTestId('notebook-stub')).toHaveTextContent('notebook nb-new');
    });

    it('offers no notebook to a reader the server does not list notebooks for', async () => {
        lists({ documents: [docRow], total: 1, people: {}, notebooks: false });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-d1');
        expect(chipLabels()).not.toContain('Notebooks');
        await u.click(screen.getByTestId('documents-new'));
        expect(await screen.findByTestId('documents-new-word')).toBeInTheDocument();
        expect(screen.queryByTestId('documents-new-notebook')).not.toBeInTheDocument();
        await u.click(screen.getByTestId('documents-new-template'));
        expect(await screen.findByTestId('documents-new-page')).toBeInTheDocument();
        expect(screen.queryByTestId('documents-new-notebook')).not.toBeInTheDocument();
    });
});
