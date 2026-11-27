import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '../../test/queryWrapper';

/**
 * The Documents library as a library page (FRONTEND-REDESIGN 5.5, increment
 * 10): two tabs, one toolbar row (a filter field and one Filter button on a
 * phone), no folder column until a folder exists, the Templates tab as a grid
 * of cards in three sections, and "New document" with "From a template" and a
 * way to every template.
 */

const { api, client, folders } = vi.hoisted(() => ({
    api: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(),
    },
    client: { get: vi.fn() },
    folders: { list: [] as Array<{ id: string; name: string; parentId: string | null }> },
}));
vi.mock('./documentsApi', () => api);
vi.mock('../../api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/client')>()), apiClient: client, default: client }));
vi.mock('./DocumentEditor', () => ({ default: ({ documentId }: { documentId: string }) => <div data-testid="editor-stub">editor {documentId}</div> }));

const { default: DocumentsPage } = await import('./DocumentsPage');

const now = new Date().toISOString();
const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `Doc ${id}`, userId: 'me', docType: 'letter', versionId: `v-${id}`, updatedAt: now, ...extra });
const STARTERS = [{ id: 'proposal', name: 'Offerte', docType: 'quote', settings: { contract: { parameters: [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }] } } }];

beforeEach(() => {
    for (const fn of Object.values(api)) fn.mockReset();
    folders.list = [];
    client.get.mockReset().mockImplementation(async () => ({ user: { id: 'me', displayName: 'Me' } }));
    api.documentRequest.mockImplementation(async (path: string, data?: { name?: string }) => {
        if (path === '/folders' && data?.name) { folders.list = [{ id: 'f-new', name: data.name, parentId: null }]; return { folder: folders.list[0] }; }
        if (path === '/folders') return { folders: folders.list };
        if (path.startsWith('/starters')) return { starters: STARTERS };
        return {};
    });
    api.listDocumentsPage.mockImplementation(async ({ kind }: { kind?: string }) => (kind === 'template'
        ? { documents: [row('mine', { kind: 'template' }), row('org', { kind: 'template', userId: 'anna', visibility: 'team' })], total: 2, people: { anna: { name: 'Anna' } } }
        : { documents: [row('a')], total: 1, people: {} }));
});

const renderPage = () => render(withQueryClient(<DocumentsPage />));

describe('the Documents library page', () => {
    it('has two tabs and one toolbar row: the filter field, Kind, Home and sort; on a phone one Filter button', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Documents', 'Templates']);
        const toolbar = screen.getByTestId('documents-toolbar');
        expect(within(toolbar).getByRole('textbox', { name: 'Filter documents' })).toBeInTheDocument();
        const row = within(toolbar).getByTestId('documents-filters-row');
        for (const name of ['Kind', 'Home', 'Sort']) expect(within(row).getByRole('combobox', { name })).toBeInTheDocument();
        // The phone's one button opens the same choices in a drawer.
        const u = userEvent.setup();
        await u.click(within(toolbar).getByTestId('documents-filter-button'));
        const drawer = await screen.findByRole('dialog', { name: 'Filter documents' });
        await u.selectOptions(within(drawer).getByRole('combobox', { name: 'Home' }), 'private');
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ visibility: 'private' })));
        await u.click(within(drawer).getByRole('button', { name: 'Show documents' }));
        expect(screen.getByTestId('documents-filter-button')).toHaveTextContent('Filter (1)');
    });

    it('shows no folder column until a folder exists; "New folder" is in the header\'s menu', async () => {
        renderPage();
        await screen.findByTestId('library-row-a');
        expect(screen.queryByRole('complementary', { name: 'Folders' })).not.toBeInTheDocument();
        expect(screen.queryByText('All documents')).not.toBeInTheDocument();
        const u = userEvent.setup();
        await u.click(screen.getByRole('button', { name: 'More' }));
        await u.click(await screen.findByRole('menuitem', { name: 'New folder' }));
        await u.type(screen.getByTestId('documents-new-folder-name'), 'Klanten');
        await u.click(screen.getByRole('button', { name: 'Create folder' }));
        await waitFor(() => expect(api.documentRequest).toHaveBeenCalledWith('/folders', { name: 'Klanten', parentId: null }));
        expect(await screen.findByRole('complementary', { name: 'Folders' })).toHaveTextContent('Klanten');
    });

    it('shows the templates as cards with a preview: from the organisation, mine, and built in', async () => {
        api.createDocument.mockResolvedValue({ id: 'filled' });
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        expect(screen.getByTestId('documents-new')).toHaveTextContent('New template');
        const org = await screen.findByRole('region', { name: 'From your organisation' });
        expect(within(org).getByTestId('library-row-org')).toHaveTextContent('Doc org');
        expect(within(screen.getByRole('region', { name: 'Mine' })).getByTestId('library-row-mine')).toBeInTheDocument();
        const builtIn = await screen.findByRole('region', { name: 'Built in' });
        expect(within(builtIn).getByRole('button', { name: /Offerte/ })).toHaveTextContent('4 fields');
        expect(within(builtIn).getAllByTestId('template-preview')).toHaveLength(1);
        await u.click(within(builtIn).getByRole('button', { name: /Offerte/ }));
        await waitFor(() => expect(api.createDocument).toHaveBeenCalledWith(expect.objectContaining({ starterId: 'proposal', kind: 'document' })));
        expect(await screen.findByTestId('editor-stub')).toHaveTextContent('editor filled');
    });

    it('keeps the text blocks in the Templates tab', async () => {
        renderPage();
        const u = userEvent.setup();
        await screen.findByTestId('library-row-a');
        await u.click(screen.getByRole('tab', { name: 'Templates' }));
        await u.click(await screen.findByRole('radio', { name: 'Text blocks' }));
        await waitFor(() => expect(api.listDocumentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'section' })));
        expect(await screen.findByTestId('documents-text-blocks')).toBeInTheDocument();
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
