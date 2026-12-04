import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { connection, folder, overview, refusal, renderDrive, stubDriveApi, type DriveCall } from '@/test/driveFoldersKit';
import type { DriveOverview } from '@/api/queries/driveFolders';
import ConnectFolderDialog from './ConnectFolderDialog';

afterEach(() => { vi.unstubAllGlobals(); });

const LISTING = (folders: unknown[], over: Record<string, unknown> = {}) => ({ provider: 'onedrive', location: null, folder: { ref: 'root', driveId: 'd1' }, folders, nextPage: null, ...over });
const NC_ONLY: DriveOverview = overview({ providers: {
    onedrive: { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] },
    nextcloud: { enabled: true, allowOwnFolders: true, ownAccess: 'read', locations: [] },
} });
const OD_ONLY: DriveOverview = overview({ providers: {
    onedrive: { enabled: true, allowOwnFolders: true, ownAccess: 'read', locations: [] },
    nextcloud: { enabled: false, allowOwnFolders: false, ownAccess: 'read', locations: [] },
} });

function open(over: DriveOverview = OD_ONLY) {
    const onClose = vi.fn();
    renderDrive(<ConnectFolderDialog overview={over} onClose={onClose} />);
    return { onClose };
}

/** The dialog, past the place step when there is one (own OneDrive, beside "Shared with me"). */
async function dialog() {
    const d = await screen.findByRole('dialog', { name: 'Connect a folder' });
    const places = within(d).queryByRole('list', { name: 'Where is the folder?' });
    if (places) await userEvent.click(within(places).getByRole('button', { name: /^My / }));
    return d;
}

describe('connecting a folder', () => {
    it('selects a folder with one click and connects it with the one primary action', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections/browse': LISTING([folder('Plans'), folder('Archive')]),
            'POST /api/drive-connections': () => jsonResponse({ connection: connection(), alreadyConnected: false }, 201),
        });
        const { onClose } = open();
        const d = await dialog();
        expect(within(d).getByRole('button', { name: 'Connect' })).toBeDisabled();
        await userEvent.click(await within(d).findByRole('button', { name: 'Plans' }));
        expect(within(d).getByRole('button', { name: 'Plans' })).toHaveAttribute('aria-pressed', 'true');
        await userEvent.click(within(d).getByRole('button', { name: 'Connect “Plans”' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'onedrive', itemId: 'plans', driveId: 'd1' }));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('offers read and write only where the administrator allows it, and sends it when chosen', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections/browse': LISTING([folder('Plans')]),
            'POST /api/drive-connections': () => jsonResponse({ connection: connection(), alreadyConnected: false }, 201),
        });
        open(overview({ providers: { ...OD_ONLY.providers, onedrive: { ...OD_ONLY.providers.onedrive, ownAccess: 'read_write' } } }));
        const d = await dialog();
        expect(within(d).getByRole('radio', { name: 'Read only' })).toBeChecked();
        await userEvent.click(within(d).getByRole('radio', { name: 'Read and write' }));
        await userEvent.click(await within(d).findByRole('button', { name: 'Plans' }));
        await userEvent.click(within(d).getByRole('button', { name: 'Connect “Plans”' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'onedrive', itemId: 'plans', driveId: 'd1', access: 'read_write' }));
    });

    it('has no access choice where the administrator allows read only', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': LISTING([folder('Plans')]) });
        open();
        const d = await dialog();
        await within(d).findByRole('button', { name: 'Plans' });
        expect(within(d).queryByRole('radio', { name: 'Read and write' })).not.toBeInTheDocument();
    });

    it('opens a folder with its own button, keeps focus in the dialog, and connects the folder you are in', async () => {
        const calls = stubDriveApi({
            'GET /api/drive-connections/browse': (call: DriveCall) => jsonResponse(call.query.get('parent') === 'plans'
                ? LISTING([folder('2026')], { folder: { ref: 'plans', driveId: 'd1' } })
                : LISTING([folder('Plans')])),
            'POST /api/drive-connections': () => jsonResponse({ connection: connection(), alreadyConnected: false }, 201),
        });
        open();
        const d = await dialog();
        await userEvent.click(await within(d).findByRole('button', { name: 'Open Plans' }));
        expect(await within(d).findByRole('button', { name: '2026' })).toBeInTheDocument();
        expect(d.contains(document.activeElement)).toBe(true);
        expect(within(d).getByRole('navigation', { name: 'Where you are' })).toHaveTextContent('My OneDrivePlans');
        await userEvent.click(within(d).getByRole('button', { name: 'Connect “Plans”' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'onedrive', itemId: 'plans', driveId: 'd1' }));
    });

    it('marks a folder that is already connected and does not connect it twice', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': LISTING([folder('Plans'), folder('Archive')]) });
        renderDrive(<ConnectFolderDialog overview={{ ...OD_ONLY, connections: [connection({ providerId: 'plans' })] }} onClose={() => {}} />);
        const d = await dialog();
        const row = await within(d).findByRole('button', { name: 'Plans' });
        expect(row).toBeDisabled();
        expect(within(d).getByText('Already connected')).toBeInTheDocument();
    });

    it('does not offer to connect a folder that is already connected after opening it', async () => {
        stubDriveApi({
            'GET /api/drive-connections/browse': (call: DriveCall) => jsonResponse(call.query.get('parent') === 'plans'
                ? LISTING([folder('2026')], { folder: { ref: 'plans', driveId: 'd1' } })
                : LISTING([folder('Plans')])),
        });
        renderDrive(<ConnectFolderDialog overview={{ ...OD_ONLY, connections: [connection({ providerId: 'plans' })] }} onClose={() => {}} />);
        const d = await dialog();
        await userEvent.click(await within(d).findByRole('button', { name: 'Open Plans' }));
        expect(await within(d).findByRole('button', { name: '2026' })).toBeInTheDocument();
        expect(within(d).getByRole('button', { name: /^Connect/ })).toBeDisabled();
    });

    it('is honest when the filter only searched the folders loaded so far', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': LISTING([folder('Plans')], { nextPage: 'tok2' }) });
        open();
        const d = await dialog();
        await within(d).findByRole('button', { name: 'Plans' });
        await userEvent.type(within(d).getByRole('searchbox', { name: 'Filter this folder' }), 'zz');
        expect(within(d).getByText('No folder called “zz” among the first 1. Load more to look further.')).toBeInTheDocument();
        expect(within(d).getByRole('button', { name: 'Load more' })).toBeInTheDocument();
    });

    it('shows a failed "Load more" instead of swallowing it', async () => {
        stubDriveApi({
            'GET /api/drive-connections/browse': (call: DriveCall) => (call.query.get('page') === 'tok2'
                ? refusal(503, 'drive_unavailable')
                : jsonResponse(LISTING([folder('Plans')], { nextPage: 'tok2' }))),
        });
        open();
        const d = await dialog();
        await within(d).findByRole('button', { name: 'Plans' });
        await userEvent.click(within(d).getByRole('button', { name: 'Load more' }));
        expect(await within(d).findByText("OneDrive can't be reached right now. Try again in a moment.")).toBeInTheDocument();
    });

    it('a Nextcloud address the server refuses: one sentence for a person, without "Something went wrong"', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': refusal(503, 'drive_address_refused', { setting: 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS' }) });
        open(NC_ONLY);
        const d = await dialog();
        const note = await within(d).findByRole('alert');
        expect(note).toHaveTextContent('Nextcloud is on an internal network address that this Bee Flow server may not call yet. Your administrator must allow it first.');
        expect(note).not.toHaveTextContent(/Something went wrong|NEXTCLOUD_ALLOW_PRIVATE_HOSTS/);
    });

    it('the same refusal tells the server operator the exact setting and where it goes', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': refusal(503, 'drive_address_refused', { setting: 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS', operator: true, host: 'nc.lan' }) });
        open(NC_ONLY);
        const note = await within(await dialog()).findByRole('alert');
        expect(note).toHaveTextContent('Bee Flow may not call Nextcloud at nc.lan yet. Add NEXTCLOUD_ALLOW_PRIVATE_HOSTS=nc.lan to the .env file of the Bee Flow server and restart the server.');
    });

    it('an unexpected refusal never reads "Something went wrong" or a raw server text', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': () => jsonResponse({ error: 'Internal error', correlationId: 'c1' }, 500) });
        open();
        const note = await within(await dialog()).findByRole('alert');
        expect(note).toHaveTextContent('Bee Flow could not open this in OneDrive. Try again in a moment.');
        expect(note).not.toHaveTextContent(/Something went wrong|Internal error/);
    });

    it('goes back to the places with one button when there is more than one place', async () => {
        stubDriveApi({ 'GET /api/drive-connections/browse': LISTING([folder('Plans')]) });
        open(overview());
        const d = await dialog();
        await within(d).findByRole('button', { name: 'Plans' });
        await userEvent.click(within(d).getByRole('button', { name: 'Other place' }));
        expect(within(d).getByRole('list', { name: 'Where is the folder?' })).toBeInTheDocument();
    });
});
