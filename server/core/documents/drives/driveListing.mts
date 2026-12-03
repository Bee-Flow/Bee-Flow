/**
 * Live listings: one folder level of a connected folder, straight from the drive, with the viewer's own credential,
 * and the folder picker a person connects a folder from. Nothing is stored; every answer is built from an explicit
 * allow-list of fields (DriveItem), so a drive's download link, owner id, permission string or full path never reaches
 * a client.
 *
 * References: an item's `ref` is what the client hands back to go one level down or to open a file. On Nextcloud it is
 * the path relative to the connected folder (`/Sub/Report.pdf`); on OneDrive it is the item id. A Nextcloud reference
 * is normalised and joined below the connected folder, so `..` cannot leave it; a OneDrive id is traced up to the
 * connected folder (driveAccess.mts oneDriveInside) before its children are listed.
 *
 * Paging: OneDrive pages with Graph's own continuation, Nextcloud lists a level whole (WebDAV has no pages) and Bee
 * Flow pages it. Either continuation travels sealed (driveViewer.mts sealPageToken).
 */

import { createRequire } from 'node:module';
import type { DriveConnection, DriveProvider } from '../../../stores/driveConnections.mts';
import { isOpaqueId, ncPathInside, normaliseNcPath, type DriveLocation } from './drivePolicy.mts';
import { checkNcLevel, isOwnMount, ncJoin, ncRelative, onDrive, oneDriveInside, outside, assertUsable, viewerApi, viewerPolicy, type Viewer } from './driveAccess.mts';
import type { DriveDeps, FileApi, FileRef } from './driveDeps.mts';
import { listPageSize, openMaxBytes } from './driveLimits.mts';
import { openPageToken, sealPageToken, viewerFormatOf } from './driveViewer.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

/** One row of a live listing: the allow-list of what leaves the server about a drive item. */
export interface DriveItem {
    ref: string;
    providerId: string | null;
    name: string;
    type: 'folder' | 'file';
    size: number | null;
    modifiedAt: string | null;
    marker: string | null;
    webUrl: string | null;
    format: string | null;
    canOpen: boolean;
    encrypted?: true;
    restricted?: true;
}

export interface Listing {
    folder: { ref: string; name: string };
    items: DriveItem[];
    nextPage: string | null;
}

/** The change marker of an item: the Nextcloud etag, the OneDrive cTag (content) or else its eTag. */
export function markerOf(provider: DriveProvider, ref: FileRef): string | null {
    const m = ref.marker || {};
    const pick = provider === 'nextcloud' ? (m.etag ?? ref.etag) : (m.cTag ?? m.eTag ?? ref.etag);
    return typeof pick === 'string' ? pick : null;
}

/** May the viewer panel open this file? A known viewer format, within the size cap, not encrypted. */
export function canOpen(ref: FileRef, maxBytes: number): boolean {
    if (ref.isFolder || ref.encrypted) return false;
    if (!viewerFormatOf(ref.name)) return false;
    return !(maxBytes > 0 && typeof ref.size === 'number' && ref.size > maxBytes);
}

export function presentItem(provider: DriveProvider, ref: FileRef, refValue: string, extra: { restricted?: boolean } = {}): DriveItem {
    const item: DriveItem = {
        ref: refValue,
        providerId: ref.fileId ?? null,
        name: String(ref.name || ''),
        type: ref.isFolder ? 'folder' : 'file',
        size: ref.isFolder ? null : (typeof ref.size === 'number' ? ref.size : null),
        modifiedAt: ref.modifiedAt ?? null,
        marker: markerOf(provider, ref),
        webUrl: typeof ref.webUrl === 'string' ? ref.webUrl : null,
        format: ref.isFolder ? null : (ref.format ?? null),
        canOpen: canOpen(ref, openMaxBytes()),
    };
    if (ref.encrypted) item.encrypted = true;
    if (extra.restricted) item.restricted = true;
    return item;
}

function lastSegment(path: string): string {
    const parts = path.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
}

/** One Bee Flow page of a whole Nextcloud level. */
export function pageOf<T>(all: T[], offset: number, size: number): { slice: T[]; next: number | null } {
    if (size <= 0) return { slice: all, next: null };
    const slice = all.slice(offset, offset + size);
    return { slice, next: offset + size < all.length ? offset + size : null };
}

export function offsetOf(token: string | undefined, scope: string, folder: string): number {
    if (!token) return 0;
    const n = Number(openPageToken(token, scope, folder));
    if (!Number.isSafeInteger(n) || n < 0) throw new HttpError(400, 'drive_page_invalid', 'That page token does not belong to this folder. Start the listing again.');
    return n;
}

export function ncRef(raw: string | undefined): string {
    const rel = normaliseNcPath(raw ?? '/');
    if (!rel) throw new HttpError(400, 'drive_bad_reference', 'That folder or file reference is not valid.');
    return rel;
}

export function odRef(raw: string | undefined, fallback: string): string {
    const id = raw ?? fallback;
    if (!isOpaqueId(id)) throw new HttpError(400, 'drive_bad_reference', 'That folder or file reference is not valid.');
    return id;
}

function insideVisible(locations: DriveLocation[], path: string): DriveLocation | null {
    return locations.find((l) => l.target.path && ncPathInside(l.target.path, path)) || null;
}

/**
 * The path of a Nextcloud connection, which is sealed at rest: a locked row (zero knowledge without the owner's
 * session key) cannot be listed or opened until the key is loaded.
 */
export function ncRootOf(conn: DriveConnection): string {
    if (conn.locked || typeof conn.target.path !== 'string') {
        throw new HttpError(423, 'drive_locked', 'Your encryption key is not loaded in this session. Sign in again (or enter your encryption PIN) to open this folder.');
    }
    return conn.target.path;
}

/** The connection of this viewer, or the 404 every other caller gets. */
export async function ownConnection(deps: DriveDeps, viewer: Viewer, id: string): Promise<DriveConnection> {
    const conn = await deps.store.getForUser(id, viewer.userId, viewer.orgId);
    if (!conn) throw new HttpError(404, 'drive_connection_not_found', 'This connected folder does not exist.');
    return conn;
}

// ─── A connected folder, one level ──────────────────────────────────────

/** One level of a connected folder, live. */
export async function listItems(deps: DriveDeps, viewer: Viewer, id: string, query: { parent?: string; page?: string }): Promise<Listing> {
    const conn = await ownConnection(deps, viewer, id);
    const vp = await assertUsable(deps, viewer, conn);
    return conn.provider === 'nextcloud' ? listNextcloud(deps, viewer, conn, vp.locations, query) : listOneDrive(deps, viewer, conn, query);
}

async function listNextcloud(deps: DriveDeps, viewer: Viewer, conn: DriveConnection, locations: DriveLocation[], query: { parent?: string; page?: string }): Promise<Listing> {
    const root = ncRootOf(conn);
    const rel = ncRef(query.parent);
    const full = ncJoin(root, rel);
    const { api } = await viewerApi(deps, viewer, 'nextcloud', { path: root }, conn.ncInstanceId);
    await onDrive(viewer, 'nextcloud', () => checkNcLevel(api, full, conn.kind, locations));
    const listing = await onDrive(viewer, 'nextcloud', () => api.list({ view: 'mine', path: full }));
    const below = (listing.items || []).filter((i) => typeof i.path === 'string' && i.path !== full && ncPathInside(full, i.path));
    const { slice, next } = pageOf(below, offsetOf(query.page, conn.id, rel), listPageSize());
    const items = slice.map((i) => presentItem('nextcloud', i, ncRelative(root, String(i.path)) || '/', {
        restricted: conn.kind === 'own' && !!i.isFolder && !isOwnMount(i) && !insideVisible(locations, String(i.path)),
    }));
    return {
        folder: { ref: rel, name: rel === '/' ? (conn.label ?? '') : lastSegment(rel) },
        items,
        nextPage: next === null ? null : sealPageToken({ scope: conn.id, folder: rel, next }),
    };
}

async function listOneDrive(deps: DriveDeps, viewer: Viewer, conn: DriveConnection, query: { parent?: string; page?: string }): Promise<Listing> {
    const driveId = String(conn.target.driveId);
    const rootId = String(conn.target.itemId);
    const parentId = odRef(query.parent, rootId);
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId: rootId }, null);
    const folder = await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, rootId, parentId));
    if (!folder) throw outside();
    if (!folder.isFolder) throw new HttpError(400, 'drive_not_a_folder', 'That is a file, not a folder.');
    const pageToken = query.page ? String(openPageToken(query.page, conn.id, parentId)) : null;
    const listing = await onDrive(viewer, 'onedrive', () => api.list({ parentId: { id: parentId, driveId }, pageToken, pageSize: listPageSize() || null }));
    const items = (listing.items || []).filter((i) => i.fileId).map((i) => presentItem('onedrive', i, String(i.fileId)));
    return {
        folder: { ref: parentId, name: parentId === rootId ? (conn.label ?? '') : String(folder.name || '') },
        items,
        nextPage: listing.nextPageToken ? sealPageToken({ scope: conn.id, folder: parentId, next: listing.nextPageToken }) : null,
    };
}

// ─── The folder picker ──────────────────────────────────────────────────

export interface BrowseQuery { provider: DriveProvider; location?: string; parent?: string; drive?: string; view?: 'mine' | 'shared'; page?: string }

export interface PickerFolder {
    ref: string;
    driveId?: string;
    providerId: string | null;
    name: string;
    connectable: boolean;
    encrypted?: true;
    locationId?: string;
    /** (the administrator's picker) a Nextcloud group folder or external storage, which members reach as a shared location. */
    shared?: true;
}

export interface PickerListing {
    provider: DriveProvider;
    location: { id: string; label: string } | null;
    folder: { ref: string; driveId?: string };
    folders: PickerFolder[];
    nextPage: string | null;
}

/** The folders a person may choose from: only what their own credential reaches, inside what the policy allows. */
export async function browse(deps: DriveDeps, viewer: Viewer, query: BrowseQuery): Promise<PickerListing> {
    const vp = await viewerPolicy(deps, viewer, query.provider);
    if (!vp.pp.enabled) throw new HttpError(403, 'drive_provider_off', 'Your administrator has not switched these folders on.');
    let location: DriveLocation | null = null;
    if (query.location) {
        location = vp.locations.find((l) => l.id === query.location) || null;
        if (!location) throw new HttpError(404, 'drive_location_unknown', 'This shared location is not available to you.');
    } else if (!vp.pp.allowOwnFolders) {
        throw new HttpError(403, 'drive_own_not_allowed', 'Your administrator does not let people connect their own folders. Choose a shared location.');
    }
    return query.provider === 'nextcloud'
        ? browseNextcloud(deps, viewer, query, location, vp.locations)
        : browseOneDrive(deps, viewer, query, location);
}

async function browseNextcloud(deps: DriveDeps, viewer: Viewer, query: BrowseQuery, location: DriveLocation | null, locations: DriveLocation[]): Promise<PickerListing> {
    const root = location ? String(location.target.path) : '/';
    const rel = ncRef(query.parent);
    const full = ncJoin(root, rel);
    const ncInstance = await deps.orgNcInstance(viewer.orgId);
    const { api } = await viewerApi(deps, viewer, 'nextcloud', { path: full }, ncInstance);
    await onDrive(viewer, 'nextcloud', () => checkNcLevel(api, full, location ? 'location' : 'own', locations));
    const listing = await onDrive(viewer, 'nextcloud', () => api.list({ view: 'mine', path: full }));
    const scope = `browse:${viewer.userId}:${location ? location.id : 'own'}`;
    const below = (listing.items || []).filter((i) => i.isFolder && typeof i.path === 'string' && i.path !== full && ncPathInside(full, i.path));
    const { slice, next } = pageOf(below, offsetOf(query.page, scope, rel), listPageSize());
    const folders = slice.map((i) => {
        const path = String(i.path);
        const inLocation = location || insideVisible(locations, path);
        const f: PickerFolder = {
            ref: ncRelative(root, path) || '/',
            providerId: i.fileId ?? null,
            name: String(i.name || ''),
            connectable: !i.encrypted && (!!inLocation || isOwnMount(i)),
        };
        if (i.encrypted) f.encrypted = true;
        if (!location && inLocation) f.locationId = inLocation.id;
        return f;
    });
    return {
        provider: 'nextcloud',
        location: location ? { id: location.id, label: location.label } : null,
        folder: { ref: rel },
        folders,
        nextPage: next === null ? null : sealPageToken({ scope, folder: rel, next }),
    };
}

interface OdPickerTarget { driveId: string; parentKey: string; listOpts: Parameters<FileApi['list']>[0] }

/** Where a OneDrive picker request points: inside a location, the shared-with-me view, or a folder of a drive. */
async function odPickerTarget(api: FileApi, viewer: Viewer, query: BrowseQuery, location: DriveLocation | null): Promise<OdPickerTarget> {
    if (location) {
        const driveId = String(location.target.driveId);
        const rootId = String(location.target.itemId);
        const parentId = odRef(query.parent, rootId);
        const folder = await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, rootId, parentId));
        if (!folder || !folder.isFolder) throw outside();
        return { driveId, parentKey: parentId, listOpts: { parentId: { id: parentId, driveId } } };
    }
    if (query.view === 'shared' && !query.parent) return { driveId: '', parentKey: 'shared', listOpts: { view: 'shared' } };
    const driveId = query.drive ? odRef(query.drive, '') : String(await onDrive(viewer, 'onedrive', async () => (api.ownDriveId ? await api.ownDriveId() : null)) || '');
    if (!isOpaqueId(driveId)) throw new HttpError(503, 'drive_unavailable', 'OneDrive could not be reached. Try again in a moment.');
    const parentKey = odRef(query.parent, 'root');
    return { driveId, parentKey, listOpts: { parentId: { id: parentKey, driveId } } };
}

export async function browseOneDrive(deps: DriveDeps, viewer: Viewer, query: BrowseQuery, location: DriveLocation | null): Promise<PickerListing> {
    const scope = `browse:${viewer.userId}:${location ? location.id : 'own'}`;
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId: location ? String(location.target.itemId) : 'root' }, null);
    const { driveId, parentKey, listOpts } = await odPickerTarget(api, viewer, query, location);
    const pageToken = query.page ? String(openPageToken(query.page, scope, `${driveId}|${parentKey}`)) : null;
    const listing = await onDrive(viewer, 'onedrive', () => api.list({ ...listOpts, pageToken, pageSize: listPageSize() || null }));
    const folders = (listing.items || []).filter((i) => i.isFolder && i.fileId).map((i) => ({
        ref: String(i.fileId),
        ...(i.driveId ? { driveId: String(i.driveId) } : {}),
        providerId: String(i.fileId),
        name: String(i.name || ''),
        connectable: true,
    }));
    return {
        provider: 'onedrive',
        location: location ? { id: location.id, label: location.label } : null,
        folder: { ref: parentKey, ...(driveId ? { driveId } : {}) },
        folders,
        nextPage: listing.nextPageToken ? sealPageToken({ scope, folder: `${driveId}|${parentKey}`, next: listing.nextPageToken }) : null,
    };
}
