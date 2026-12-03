/**
 * The folder picker of the organisation administrator's screen: the folders the administrator's own drive account
 * reaches, to choose a shared location from. It lists with the administrator's own credential (Settings, Connections
 * for OneDrive; the connector acting as them for Nextcloud), one level at a time, folders only, whatever the policy says
 * today: the policy is what is being written. Nothing is stored and nothing is audited (a listing changes nothing);
 * saving the chosen folder is the audited PUT of the policy.
 *
 * Nextcloud group folders and external storage are marked `shared` (they are what members reach as a shared
 * location); an end-to-end encrypted folder is listed but not connectable, and listing inside one is refused.
 */

import { createRequire } from 'node:module';
import type { DriveProvider } from '../../../stores/driveConnections.mts';
import { ncPathInside } from './drivePolicy.mts';
import { isOwnMount, onDrive, viewerApi, type Viewer } from './driveAccess.mts';
import type { DriveDeps } from './driveDeps.mts';
import { listPageSize } from './driveLimits.mts';
import { browseOneDrive, ncRef, offsetOf, pageOf, type PickerFolder, type PickerListing } from './driveListing.mts';
import { sealPageToken } from './driveViewer.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export interface AdminBrowseQuery { provider: DriveProvider; parent?: string; drive?: string; view?: 'mine' | 'shared'; page?: string }

/** One level of the administrator's own drive, folders only. */
export async function adminBrowse(deps: DriveDeps, admin: Viewer, query: AdminBrowseQuery): Promise<PickerListing> {
    if (query.provider === 'onedrive') return browseOneDrive(deps, admin, { ...query, provider: 'onedrive' }, null);
    return adminBrowseNextcloud(deps, admin, query);
}

async function adminBrowseNextcloud(deps: DriveDeps, admin: Viewer, query: AdminBrowseQuery): Promise<PickerListing> {
    const path = ncRef(query.parent);
    const { api } = await viewerApi(deps, admin, 'nextcloud', { path }, await deps.orgNcInstance(admin.orgId));
    if (api.statFolder) {
        const level = await onDrive(admin, 'nextcloud', () => (api.statFolder as NonNullable<typeof api.statFolder>)(path));
        if (!level || !level.isFolder) throw new HttpError(404, 'drive_no_access', 'Nextcloud does not let you open this, or it no longer exists.');
        if (level.encrypted) throw new HttpError(409, 'drive_folder_encrypted', 'This folder is end-to-end encrypted in Nextcloud and cannot be opened in Bee Flow.');
    }
    const listing = await onDrive(admin, 'nextcloud', () => api.list({ view: 'mine', path }));
    const below = (listing.items || []).filter((i) => i.isFolder && typeof i.path === 'string' && i.path !== path && ncPathInside(path, i.path));
    const scope = `admin-browse:${admin.userId}`;
    const { slice, next } = pageOf(below, offsetOf(query.page, scope, path), listPageSize());
    const folders = slice.map((i) => {
        const f: PickerFolder = { ref: String(i.path), providerId: i.fileId ?? null, name: String(i.name || ''), connectable: !i.encrypted };
        if (i.encrypted) f.encrypted = true;
        if (!isOwnMount(i)) f.shared = true;
        return f;
    });
    return {
        provider: 'nextcloud',
        location: null,
        folder: { ref: path },
        folders,
        nextPage: next === null ? null : sealPageToken({ scope, folder: path, next }),
    };
}
