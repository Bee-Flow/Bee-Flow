import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { connection, folder, item, overview, refusal, renderDrive, stubDriveApi, type DriveCall } from '@/test/driveFoldersKit';
import ConnectedFolders from './ConnectedFolders';

afterEach(() => { vi.unstubAllGlobals(); });

const LISTING = (folders: unknown[], ref = 'root') => ({ provider: 'onedrive', location: null, folder: { ref, driveId: 'd1' }, folders, nextPage: null });

describe('Connected folders', () => {
    it('shows nothing at all when the server has the feature switched off', async () => {
        const calls = stubDriveApi({});
        const { container } = renderDrive(<ConnectedFolders />);
        await waitFor(() => expect(calls).toHaveLength(1));
        expect(container).toBeEmptyDOMElement();
    });

    it('says so when the administrator offers nothing, without a connect button', async () => {
        stubDriveApi({ 'GET /api/drive-connections': overview({ providers: {
            onedrive: { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] },
            nextcloud: { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] },
        } }) });
        renderDrive(<ConnectedFolders />);
        expect(await screen.findByText('Your administrator has not switched on folders from OneDrive or Nextcloud.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Connect a folder' })).not.toBeInTheDocument();
    });

    it('connects a folder through the picker: place, folder, name, connect', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections': overview(),
            'GET /api/drive-connections/browse': (call: DriveCall) => jsonResponse(call.query.get('parent') === 'plans'
                ? LISTING([], 'plans')
                : LISTING([folder('Plans'), folder('Archive')])),
            'POST /api/drive-connections': () => jsonResponse({ connection: connection(), alreadyConnected: false }, 201),
        });
        renderDrive(<ConnectedFolders />);
        expect(await screen.findByText('No connected folders yet.')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Connect a folder' }));
        const dialog = await screen.findByRole('dialog', { name: 'Connect a folder' });
        const places = within(dialog).getByRole('list', { name: 'Where is the folder?' });
        expect(within(places).getAllByRole('button').map((b) => b.textContent)).toEqual([
            'My OneDrive', 'Shared with meShared with me in OneDrive', 'FinanceShared location in Nextcloud',
        ]);
        await userEvent.click(within(places).getByRole('button', { name: /My OneDrive/ }));
        expect(within(dialog).getByRole('button', { name: 'Choose this folder' })).toBeDisabled();
        await userEvent.type(within(dialog).getByRole('searchbox'), 'pla');
        expect(await within(dialog).findByRole('button', { name: 'Open Plans' })).toBeInTheDocument();
        expect(within(dialog).queryByRole('button', { name: 'Open Archive' })).not.toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Open Plans' }));
        expect(within(dialog).getByRole('navigation', { name: 'Where you are' })).toHaveTextContent('My OneDrivePlans');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Choose this folder' }));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Connect' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
        expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'onedrive', itemId: 'plans', driveId: 'd1', label: 'Plans' });
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('shows each state in words: available, locked, switched off, sign in again', async () => {
        stubDriveApi({
            'GET /api/drive-connections': overview({ connections: [
                connection({ id: 'a', label: 'Plans' }),
                connection({ id: 'b', label: null, locked: true, provider: 'nextcloud', kind: 'location', locationId: 'loc_fin' }),
                connection({ id: 'c', label: 'Old', status: 'provider_off' }),
                connection({ id: 'd', label: 'Expired' }),
            ] }),
            'GET /api/drive-connections/d/items': refusal(409, 'drive_not_connected', { reason: 'needs_reauth' }),
        });
        renderDrive(<ConnectedFolders />);
        const list = await screen.findByRole('list', { name: 'Connected folders' });
        expect(within(list).getAllByText('In your OneDrive · Available')).toHaveLength(2);
        expect(within(list).getByText('Locked folder')).toBeInTheDocument();
        expect(within(list).getByText(/Shared location Finance · Locked until you unlock your encryption/)).toBeInTheDocument();
        expect(within(list).getByText(/Switched off by your administrator/)).toBeInTheDocument();
        expect(within(list).getByRole('button', { name: 'Open Old' })).toBeDisabled();
        expect(within(list).getByRole('button', { name: 'Open Locked folder' })).toBeDisabled();

        await userEvent.click(within(list).getByRole('button', { name: 'Open Expired' }));
        expect(await screen.findByText('Your sign-in to OneDrive has expired. Sign in again under Settings, Connections.')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Go to Connections' })).toHaveAttribute('href', '/app/settings/integrations');
        await userEvent.click(screen.getByRole('button', { name: 'Back to connected folders' }));
        expect(await screen.findByText(/Sign in again under Connections/)).toBeInTheDocument();
    });

    it('connects a visible shared location in one click', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections': overview(),
            'POST /api/drive-connections': () => jsonResponse({ connection: connection({ kind: 'location', locationId: 'loc_fin' }), alreadyConnected: false }, 201),
        });
        renderDrive(<ConnectedFolders />);
        await userEvent.click(await screen.findByRole('button', { name: 'Connect Finance' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'nextcloud', locationId: 'loc_fin' }));
    });

    it('renames in Bee Flow and disconnects after a confirmation', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections': overview({ connections: [connection()] }),
            'PATCH /api/drive-connections/dc_1': () => jsonResponse({ connection: connection({ label: 'Plans 2026' }) }),
            'DELETE /api/drive-connections/dc_1': { removed: true },
        });
        renderDrive(<ConnectedFolders />);
        await userEvent.click(await screen.findByRole('button', { name: 'Rename Plans in Bee Flow' }));
        const rename = await screen.findByRole('dialog', { name: 'Rename in Bee Flow' });
        await userEvent.clear(within(rename).getByLabelText('Name in Bee Flow'));
        await userEvent.type(within(rename).getByLabelText('Name in Bee Flow'), 'Plans 2026{Enter}');
        await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ label: 'Plans 2026' }));

        await userEvent.click(screen.getByRole('button', { name: 'Disconnect Plans' }));
        const confirm = await screen.findByRole('dialog', { name: 'Disconnect “Plans”?' });
        expect(within(confirm).getByText(/Nothing changes in OneDrive/)).toBeInTheDocument();
        expect(within(confirm).getByRole('button', { name: 'Disconnect' }).className).toContain('var(--ui-danger)');
        await userEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }));
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/drive-connections/dc_1')).toBe(true));
    });

    it('opens a folder in place, live from the drive', async () => {
        stubDriveApi({
            'GET /api/drive-connections': overview({ connections: [connection()] }),
            'GET /api/drive-connections/dc_1/items': { folder: { ref: 'plans', name: 'Plans' }, items: [item('Report.pdf')], nextPage: null },
        });
        renderDrive(<ConnectedFolders />);
        await userEvent.click(await screen.findByRole('button', { name: 'Open Plans' }));
        expect(await screen.findByRole('button', { name: 'Open Report.pdf' })).toBeInTheDocument();
    });
});
