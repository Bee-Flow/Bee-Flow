import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { connection, item, overview, refusal, stubDriveApi } from '@/test/driveFoldersKit';
import { jsonResponse } from '@/test/recordingFetch';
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

describe('Documents: a file of a connected folder opens on the right', () => {
    const COPY = 'POST /api/drive-connections/dc_1/working-copy';
    const offerFolder = (extra: Record<string, unknown>) => stubDriveApi({
        [OVERVIEW]: overview({ connections: [OFFERS] }),
        [ITEMS]: { folder: { ref: 'plans', name: 'Offertes 2026' }, items: [item('Offerte.docx')], nextPage: null },
        'GET /api/drive-connections/dc_1/preview': refusal(503, 'renderer_unavailable'),
        ...extra,
    });
    const openOffer = async () => {
        await renderPage();
        const u = userEvent.setup();
        await u.click(await within(places()).findByRole('button', { name: 'Open Offertes 2026' }));
        await u.click(await within(await screen.findByTestId('drive-live-view')).findByRole('button', { name: 'Open Offerte.docx' }));
        return { u, panel: await screen.findByTestId('side-file-panel') };
    };

    it('in the same frame as a file of Bee Flow, saying where it is and that changes stay in Bee Flow; nothing is copied before Edit', async () => {
        const calls = offerFolder({ [COPY]: { workingCopy: null } });
        await openOffer();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        const bar = screen.getByTestId('file-viewer-toolbar');
        expect(bar).toHaveTextContent('OneDrive · Offertes 2026 · Read only: changes stay in Bee Flow');
        expect(within(bar).getByRole('button', { name: 'Edit: Offerte.docx' })).toBeInTheDocument();
        await waitFor(() => expect(calls.some((c) => c.path.endsWith('/working-copy'))).toBe(true));
        expect(calls.filter((c) => c.path.endsWith('/working-copy')).map((c) => c.body)).toEqual([{ item: '/Offerte.docx' }]);
    });

    it('Edit takes the file into Bee Flow and opens the chat with it beside it', async () => {
        const calls = offerFolder({
            [COPY]: ({ body }: { body: unknown }) => jsonResponse({ workingCopy: (body as { create?: boolean }).create ? { documentId: 'doc_9', version: 1, access: 'read', inSync: true } : null }),
            'POST /api/studio-documents/doc_9/file/chat': { conversationId: 'c_1', card: { name: 'Offerte.docx' } },
        });
        const { u } = await openOffer();
        await u.click(within(screen.getByTestId('file-viewer-toolbar')).getByRole('button', { name: 'Edit: Offerte.docx' }));
        await waitFor(() => expect(window.location.pathname).toBe('/app/d/c_1'));
        expect(calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body])).toEqual([
            ['/api/drive-connections/dc_1/working-copy', { item: '/Offerte.docx' }],
            ['/api/drive-connections/dc_1/working-copy', { item: '/Offerte.docx', create: true }],
            ['/api/studio-documents/doc_9/file/chat', {}],
        ]);
    });

    it('a file edited before shows Bee Flow\'s copy with its versions, and says its changes go back to the folder', async () => {
        const version = (n: number, by: string) => ({ version: n, format: 'docx', size: 10, by, storageKey: `library/doc_9/${n}`, url: `/api/studio-documents/doc_9/file/download?version=${n}` });
        offerFolder({
            [COPY]: { workingCopy: { documentId: 'doc_9', version: 2, access: 'read_write', inSync: true } },
            'GET /api/studio-documents/doc_9/file': { document: { id: 'doc_9', name: 'Offerte.docx' }, versions: [version(1, 'import'), version(2, 'edit')], canEdit: true },
        });
        await openOffer();
        await waitFor(() => expect(screen.getByTestId('file-viewer-toolbar')).toHaveTextContent('OneDrive · Offertes 2026 · Changes are saved to OneDrive'));
    });

    it('restoring an older version of the copy shows the new version at once', async () => {
        const version = (n: number, by: string) => ({ version: n, format: 'docx', size: 10, by, storageKey: `library/doc_9/${n}`, url: `/api/studio-documents/doc_9/file/download?version=${n}` });
        let restored = false;
        const calls = offerFolder({
            [COPY]: () => jsonResponse({ workingCopy: { documentId: 'doc_9', version: restored ? 3 : 2, access: 'read_write', inSync: true } }),
            'GET /api/studio-documents/doc_9/file': () => jsonResponse({
                document: { id: 'doc_9', name: 'Offerte.docx' }, canEdit: true,
                versions: [version(1, 'import'), version(2, 'edit'), ...(restored ? [{ ...version(3, 'restore'), from: 1 }] : [])],
            }),
            'POST /api/studio-documents/doc_9/file/restore': () => { restored = true; return jsonResponse({ document: { id: 'doc_9' }, version: 3 }); },
        });
        const { u, panel } = await openOffer();
        await u.click(await within(panel).findByRole('button', { name: /^Version 2 of 2: show all versions/ }));
        await u.click(await screen.findByRole('button', { name: /^Open version 1 of Offerte.docx/ }));
        await u.click(await within(panel).findByRole('button', { name: 'Restore this version' }));
        await waitFor(() => expect(calls.some((c) => c.path === '/api/studio-documents/doc_9/file/restore')).toBe(true));
        expect(await within(panel).findByRole('button', { name: /^Version 3 of 3: show all versions/ })).toBeInTheDocument();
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
