import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '../../test/queryWrapper';
import { listMock, rowAction } from './library/libraryTestKit';

/**
 * A spreadsheet is a document type for a reader who may use datatables: a row
 * with its own icon and label, a type to filter on, a tile in the gallery that
 * starts one (the server makes its table) in the open folder and opens it.
 */

const { api, client } = vi.hoisted(() => ({
    api: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(), createSpreadsheet: vi.fn(),
    },
    client: { get: vi.fn() },
}));
vi.mock('./documentsApi', () => api);
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), apiClient: client, default: client }));
vi.mock('./DocumentEditor', () => ({ default: ({ documentId }: { documentId: string }) => <div data-testid="editor-stub">editor {documentId}</div> }));
vi.mock('./HouseStylePanel', () => ({ default: () => <div /> }));

const { default: DocumentsPage } = await import('./DocumentsPage');

type Answer = { documents: unknown[]; total: number; people: Record<string, { name?: string }>; notebooks?: boolean; spreadsheets?: boolean };
const lists = (answer: Answer) => api.listDocumentsPage.mockImplementation(listMock(() => answer));
const lastList = () => api.listDocumentsPage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((q) => q.limit !== 1).at(-1);

const sheetRow = { id: 's1', name: 'Budget', userId: 'me', docType: 'spreadsheet', kind: 'document', versionId: 'v1', updatedAt: new Date().toISOString() };

beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
    for (const fn of Object.values(api)) fn.mockReset();
    client.get.mockReset().mockResolvedValue({ user: { id: 'me', displayName: 'Me' } });
    api.documentRequest.mockImplementation(async (path: string) => {
        if (path === '/folders') return { folders: [{ id: 'f1', name: 'Finance', parentId: null }] };
        if (path.startsWith('/starters')) return { starters: [] };
        return {};
    });
    lists({ documents: [sheetRow], total: 1, people: {}, notebooks: false, spreadsheets: true });
});


const renderPage = () => render(withQueryClient(<DocumentsPage />));

describe('DocumentsPage: spreadsheets', () => {
    it('lists a spreadsheet as a Bee Flow sheet under Excel, shows it on the right, and opens it in the editor from its menu', async () => {
        renderPage();
        const row = await screen.findByTestId('library-row-s1');
        expect(row).toHaveTextContent('Bee Flow sheet');
        expect(row).toHaveTextContent('Private');
        expect(row.querySelector('[data-file-kind="spreadsheet"]')).not.toBeNull();
        const u = userEvent.setup();
        await u.click(within(row).getByText('Budget'));
        expect(await screen.findByTestId('side-file-panel')).toBeInTheDocument();
        expect(screen.queryByTestId('editor-stub')).not.toBeInTheDocument();
        await rowAction(u, 'Budget', 'Open in editor');
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor s1');
    });

    it('starts a sheet from "New" → "From a template", in the open folder', async () => {
        api.createSpreadsheet.mockResolvedValue({ id: 's-new' });
        renderPage();
        const u = userEvent.setup();
        await u.click(await screen.findByRole('button', { name: 'Finance' }));
        await u.click(screen.getByTestId('documents-new'));
        expect(screen.queryByTestId('documents-new-spreadsheet')).not.toBeInTheDocument();
        await u.click(await screen.findByTestId('documents-new-template'));
        await u.click(await screen.findByTestId('documents-new-spreadsheet'));
        await waitFor(() => expect(api.createSpreadsheet).toHaveBeenCalledWith({ name: 'Untitled spreadsheet', folderId: 'f1', reuseBlank: true }));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor s-new');
    });

    it('the Excel chip asks the library for the Excel family: its files and the sheets', async () => {
        renderPage();
        await userEvent.setup().click(await screen.findByTestId('overview-type-excel'));
        await waitFor(() => expect(lastList()).toMatchObject({ family: 'excel', files: '1' }));
    });

    it('offers no new sheet to a reader without datatables', async () => {
        lists({ documents: [], total: 0, people: {}, notebooks: false, spreadsheets: false });
        renderPage();
        const u = userEvent.setup();
        await screen.findByText('No documents yet');
        await u.click(screen.getByTestId('documents-new'));
        await u.click(await screen.findByTestId('documents-new-template'));
        expect(await screen.findByTestId('documents-new-page')).toBeInTheDocument();
        expect(screen.queryByTestId('documents-new-spreadsheet')).not.toBeInTheDocument();
    });
});
