import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { connection, item, overview, stubDriveApi } from '@/test/driveFoldersKit';
import { libraryServer } from './library/libraryTestKit';
import scopedStorage from '@/utils/scopedStorage';

/**
 * "Locations" in the places column of the Documents tab: the person's connected OneDrive and Nextcloud folders
 * (components/driveFolders), opened live in the main area. Absent while the feature is off, and when the person has
 * no folder and may connect none.
 */

const { docs, http } = vi.hoisted(() => ({
    docs: {
        listDocumentsPage: vi.fn(), documentRequest: vi.fn(), createDocument: vi.fn(), deleteDocument: vi.fn(),
        unarchiveDocument: vi.fn(), updateDocument: vi.fn(), createSpreadsheet: vi.fn(),
    },
    http: { get: vi.fn() },
}));
vi.mock('./documentsApi', () => docs);
vi.mock('@/api/client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/client')>()), apiClient: http, default: http }));
vi.mock('./DocumentEditor', () => ({ default: () => <div data-testid="editor-stub" /> }));
vi.mock('@/api/myFilesApi', () => ({ fetchMyFiles: vi.fn(async () => ({ conversations: [], window: 100, more: false, before: null })) }));

const { default: DocumentsPage } = await import('./DocumentsPage');

const OVERVIEW = 'GET /api/drive-connections';
const ITEMS = 'GET /api/drive-connections/dc_1/items';
const NOTES = { id: 'notes', name: 'Notulen overleg', userId: 'me', docType: 'page', versionId: 'v1', updatedAt: new Date().toISOString() };
const OFFERS = connection({ label: 'Offertes 2026' });

beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, '', '/app/documents');
    for (const fn of Object.values(docs)) fn.mockReset();
    http.get.mockReset().mockResolvedValue({ user: { id: 'me', displayName: 'Me' } });
    docs.documentRequest.mockImplementation(async (path: string) => (path === '/folders' ? { folders: [] } : {}));
    docs.listDocumentsPage.mockImplementation(libraryServer([NOTES]));
});
afterEach(() => { vi.unstubAllGlobals(); });

const places = () => screen.getByTestId('overview-places');
const asked = (calls: Array<{ path: string }>) => waitFor(() => expect(calls.some((c) => c.path === '/api/drive-connections')).toBe(true));
const renderPage = async () => {
    render(withQueryClient(<DocumentsPage />));
    await screen.findByTestId('library-row-notes');
};

describe('Documents: connected folders under Places', () => {
    it('has no Locations at all while the feature is off on the server', async () => {
        const calls = stubDriveApi({});
        await renderPage();
        await asked(calls);
        expect(within(places()).queryByTestId('overview-locations')).not.toBeInTheDocument();
    });

    it('has no Locations when the person has no folder and may connect none', async () => {
        const off = { enabled: false, allowOwnFolders: false, ownAccess: 'read' as const, locations: [] };
        const calls = stubDriveApi({ [OVERVIEW]: overview({ providers: { onedrive: off, nextcloud: off } }) });
        await renderPage();
        await asked(calls);
        expect(within(places()).queryByTestId('overview-locations')).not.toBeInTheDocument();
        expect(screen.queryByText('Your administrator has not switched on folders from OneDrive or Nextcloud.')).not.toBeInTheDocument();
    });

    it('lists the connected folders under Locations, before the archive, with a way to connect one', async () => {
        stubDriveApi({ [OVERVIEW]: overview({ connections: [OFFERS] }) });
        await renderPage();
        const locations = await within(places()).findByTestId('overview-locations');
        expect(within(locations).getByRole('heading', { name: 'Locations' })).toBeInTheDocument();
        expect(within(locations).getByRole('button', { name: 'Open Offertes 2026' })).toBeInTheDocument();
        expect(within(locations).getByRole('button', { name: 'Connect a folder' })).toBeInTheDocument();
        expect(locations.compareDocumentPosition(screen.getByTestId('overview-place-archive')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('a connected folder is one line like the other places: its name, the facts as its tooltip, rename and disconnect in its menu', async () => {
        stubDriveApi({ [OVERVIEW]: overview({ connections: [OFFERS] }) });
        await renderPage();
        const locations = await within(places()).findByTestId('overview-locations');
        const open = within(locations).getByRole('button', { name: 'Open Offertes 2026' });
        expect(open).toHaveTextContent(/^Offertes 2026$/);
        expect(open).toHaveAttribute('title', expect.stringMatching(/Read only/));
        expect(within(locations).queryByRole('button', { name: /^Rename|^Disconnect/ })).not.toBeInTheDocument();
        await userEvent.click(within(locations).getByRole('button', { name: 'More actions for Offertes 2026' }));
        expect(screen.getByRole('menuitem', { name: 'Rename in Bee Flow' })).toBeInTheDocument();
        expect(screen.getByRole('menuitem', { name: 'Disconnect' })).toBeInTheDocument();
    });

    it('a person who may connect a folder but has none sees Locations with the way to connect one', async () => {
        stubDriveApi({ [OVERVIEW]: overview() });
        await renderPage();
        const locations = await within(places()).findByTestId('overview-locations');
        expect(within(locations).getByText('No connected folders yet.')).toBeInTheDocument();
        await userEvent.click(within(locations).getByRole('button', { name: 'Connect a folder' }));
        expect(await screen.findByRole('dialog', { name: 'Connect a folder' })).toBeInTheDocument();
    });

    it('opens a connected folder live in the main area; a place brings the list back', async () => {
        stubDriveApi({
            [OVERVIEW]: overview({ connections: [OFFERS] }),
            [ITEMS]: { folder: { ref: 'plans', name: 'Offertes 2026' }, items: [item('Voorwaarden.pdf')], nextPage: null },
        });
        await renderPage();
        const u = userEvent.setup();
        await u.click(await within(places()).findByRole('button', { name: 'Open Offertes 2026' }));
        const live = await screen.findByTestId('drive-live-view');
        expect(await within(live).findByRole('button', { name: 'Open Voorwaarden.pdf' })).toBeInTheDocument();
        expect(screen.queryByTestId('library-row-notes')).not.toBeInTheDocument();
        await u.click(within(places()).getByRole('radio', { name: 'Mine' }));
        expect(await screen.findByTestId('library-row-notes')).toBeInTheDocument();
        expect(screen.queryByTestId('drive-live-view')).not.toBeInTheDocument();
    });

    it('offers the connected folders in the places menu where the column does not fit', async () => {
        stubDriveApi({
            [OVERVIEW]: overview({ connections: [OFFERS] }),
            [ITEMS]: { folder: { ref: 'plans', name: 'Offertes 2026' }, items: [], nextPage: null },
        });
        await renderPage();
        const u = userEvent.setup();
        await within(places()).findByTestId('overview-locations');
        await u.click(within(screen.getByTestId('overview-places-menu')).getByRole('button', { name: 'All' }));
        await u.click(screen.getByRole('menuitemradio', { name: 'Offertes 2026' }));
        expect(await screen.findByTestId('drive-live-view')).toBeInTheDocument();
    });
});

describe('Documents: list, grid or small grid', () => {
    it('offers a small grid beside the list and the grid: more pictures in a row, the choice kept on this device', async () => {
        stubDriveApi({});
        scopedStorage.setCurrentUser('me');
        const { unmount } = render(withQueryClient(<DocumentsPage />));
        await screen.findByTestId('library-row-notes');
        const view = screen.getByRole('radiogroup', { name: 'Show as' });
        expect(within(view).getAllByRole('radio').map((r) => r.getAttribute('aria-label') ?? r.textContent)).toEqual(['List', 'Grid', 'Small grid']);
        await userEvent.click(within(view).getByRole('radio', { name: 'Small grid' }));
        expect(await screen.findByTestId('overview-grid')).toHaveAttribute('data-size', 'small');
        expect(within(screen.getByTestId('overview-grid')).getByTitle('Notulen overleg')).toBeInTheDocument();
        unmount();
        render(withQueryClient(<DocumentsPage />));
        expect(await screen.findByTestId('overview-grid')).toHaveAttribute('data-size', 'small');
        scopedStorage.setCurrentUser(null);
    });
});
