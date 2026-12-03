import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { jsonResponse } from '@/test/recordingFetch';
import { availability, folder, policyView, renderDrive, stubDriveApi, type DriveCall } from '@/test/driveFoldersKit';
import type { DrivePolicyView } from '@/api/queries/driveFolders';
import DriveFoldersAdminPanel from './DriveFoldersAdminPanel';

afterEach(() => { vi.unstubAllGlobals(); });

const AVAIL = 'GET /auth/organizations/org_a/integration-availability';
const LOCATION = { id: 'loc_fin', label: 'Finance', access: 'read' as const, audience: { mode: 'everyone' as const, groupIds: [] }, path: '/Team Finance', connectedPeople: 6 };

/** A backend whose PUT answers with the view the body describes (as the server does). */
function backend(view: DrivePolicyView, extra: Record<string, unknown> = {}) {
    let current = view;
    return stubDriveApi({
        'GET /api/org/drive-policy': () => jsonResponse(current),
        [AVAIL]: availability(),
        'GET /auth/groups': [{ id: 'g_sales', name: 'Sales' }, { id: 'g_fin', name: 'Finance team' }],
        'PUT /api/org/drive-policy': (call: DriveCall) => {
            const body = call.body as { provider: 'onedrive' | 'nextcloud'; locations: Array<Record<string, unknown>> };
            const locations = body.locations.map((l, i) => ({ connectedPeople: 0, ...l, id: (l.id as string) ?? `loc_new${i}` }));
            current = { ...current, providers: { ...current.providers, [body.provider]: { ...body, locations } } };
            return jsonResponse(current);
        },
        ...extra,
    });
}

const puts = (calls: DriveCall[]) => calls.filter((c) => c.method === 'PUT');

describe('the administrator screen for folders from OneDrive and Nextcloud', () => {
    it('switches a provider on with one click, sending the whole provider policy', async () => {
        const calls = backend(policyView());
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const card = await screen.findByRole('region', { name: 'OneDrive' });
        expect(within(card).getByText('Off: nobody sees folders from OneDrive in Bee Flow.')).toBeInTheDocument();
        await userEvent.click(within(card).getByRole('switch', { name: /Folders from OneDrive/ }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect(puts(calls)[0].body).toEqual({ provider: 'onedrive', enabled: true, allowOwnFolders: false, ownAccess: 'read', locations: [] });
        expect(await within(card).findByText('People may connect their own folders')).toBeInTheDocument();
    });

    it('says how to connect a provider the organisation does not have, and keeps its switch off', async () => {
        stubDriveApi({ 'GET /api/org/drive-policy': policyView(), [AVAIL]: availability({ nextcloud: false }) });
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const card = await screen.findByRole('region', { name: 'Nextcloud' });
        expect(await within(card).findByRole('link', { name: 'Connect a Nextcloud' })).toHaveAttribute('href', '/app/admin/organisation/nextcloud-sync');
        expect(within(card).getByRole('switch')).toBeDisabled();
        expect(screen.getByText('SharePoint sites: coming later.')).toBeInTheDocument();
    });

    it('adds a shared location: the folder from the picker, a name, chosen groups', async () => {
        const calls = backend(policyView({ nextcloud: { enabled: true } }), {
            'GET /api/org/drive-policy/browse': (call: DriveCall) => jsonResponse(call.query.get('parent') === '/Team Finance'
                ? { provider: 'nextcloud', location: null, folder: { ref: '/Team Finance' }, folders: [], nextPage: null }
                : { provider: 'nextcloud', location: null, folder: { ref: '/' }, nextPage: null, folders: [
                    folder('Team Finance', { ref: '/Team Finance', shared: true, driveId: undefined }),
                    folder('Vault', { ref: '/Vault', encrypted: true, connectable: false, driveId: undefined }),
                ] }),
        });
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const card = await screen.findByRole('region', { name: 'Nextcloud' });
        await userEvent.click(within(card).getByRole('button', { name: 'Add location' }));
        const dialog = await screen.findByRole('dialog', { name: 'Add a shared location' });
        expect(await within(dialog).findByText("Encrypted in Nextcloud: can't be connected")).toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Open Vault' })).toBeDisabled();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Open Team Finance' }));
        await userEvent.click(await within(dialog).findByRole('button', { name: 'Choose this folder' }));
        expect(within(dialog).getByLabelText('Name in Bee Flow')).toHaveValue('Team Finance');
        await userEvent.click(within(dialog).getByRole('radio', { name: 'Chosen groups' }));
        await userEvent.click(await within(dialog).findByRole('checkbox', { name: 'Sales' }));
        await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect((puts(calls)[0].body as { locations: unknown[] }).locations).toEqual([
            { label: 'Team Finance', access: 'read', audience: { mode: 'groups', groupIds: ['g_sales'] }, path: '/Team Finance' },
        ]);
        expect(await within(card).findByText('Team Finance')).toBeInTheDocument();
    });

    it('changes a location and keeps its id; removes one after a confirmation', async () => {
        const calls = backend(policyView({ nextcloud: { enabled: true, locations: [LOCATION] } }));
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const card = await screen.findByRole('region', { name: 'Nextcloud' });
        expect(within(card).getByText(/Connected by 6 people/)).toBeInTheDocument();
        await userEvent.click(within(card).getByRole('button', { name: 'Change Finance' }));
        const dialog = await screen.findByRole('dialog', { name: 'Change shared location' });
        await userEvent.clear(within(dialog).getByLabelText('Name in Bee Flow'));
        await userEvent.type(within(dialog).getByLabelText('Name in Bee Flow'), 'Money');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
        expect((puts(calls)[0].body as { locations: unknown[] }).locations).toEqual([
            { id: 'loc_fin', label: 'Money', access: 'read', audience: { mode: 'everyone', groupIds: [] }, path: '/Team Finance' },
        ]);

        await userEvent.click(await within(card).findByRole('button', { name: 'Remove Money' }));
        const confirm = await screen.findByRole('dialog', { name: 'Remove “Money”?' });
        expect(within(confirm).getByText(/their connections to it are removed \(0\)/)).toBeInTheDocument();
        expect(within(confirm).getByRole('button', { name: 'Remove' }).className).toContain('var(--ui-danger)');
        await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(puts(calls)).toHaveLength(2));
        expect((puts(calls)[1].body as { locations: unknown[] }).locations).toEqual([]);
    });

    it('the kill switch says exactly what happens, and only acts on confirmation', async () => {
        const calls = backend(policyView({ onedrive: { enabled: true } }), {
            'POST /api/org/drive-policy/disconnect-all': () => jsonResponse({ ...policyView(), removedConnections: 4 }),
        });
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const card = await screen.findByRole('region', { name: 'OneDrive' });
        await userEvent.click(within(card).getByRole('button', { name: 'Disconnect everything' }));
        let dialog = await screen.findByRole('alertdialog', { name: 'Disconnect everything from OneDrive?' });
        expect(within(dialog).getByText('Folders from OneDrive are switched off for the whole organisation.')).toBeInTheDocument();
        expect(within(dialog).getByText('Every connection people made to OneDrive is removed, for everyone.')).toBeInTheDocument();
        expect(within(dialog).getByText('Files in OneDrive are not touched.')).toBeInTheDocument();
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
        expect(calls.some((c) => c.method === 'POST')).toBe(false);

        await userEvent.click(within(card).getByRole('button', { name: 'Disconnect everything' }));
        dialog = await screen.findByRole('alertdialog', { name: 'Disconnect everything from OneDrive?' });
        expect(within(dialog).getByRole('button', { name: 'Disconnect everything' }).className).toContain('var(--ui-danger)');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect everything' }));
        await waitFor(() => expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1));
        expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ provider: 'onedrive' });
        await waitFor(() => expect(within(card).getByRole('switch', { name: /Folders from OneDrive/ })).not.toBeChecked());
    });

    it('works with the keyboard alone: Tab to the switch, Space switches it', async () => {
        const calls = backend(policyView());
        renderDrive(<DriveFoldersAdminPanel orgId="org_a" homeOrg />);
        const sw = await screen.findByRole('switch', { name: /Folders from OneDrive/ });
        await waitFor(() => expect(sw).toBeEnabled());
        await userEvent.tab();
        expect(sw).toHaveFocus();
        await userEvent.keyboard(' ');
        await waitFor(() => expect(puts(calls)).toHaveLength(1));
    });
});
