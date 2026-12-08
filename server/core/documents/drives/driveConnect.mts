/**
 * A person's connected folders: what they may connect, connecting one, renaming or narrowing it, and disconnecting it.
 *
 * Connecting checks the policy first (the provider is on; an own folder is allowed, or the folder lies inside a shared
 * location visible to the person) and then asks the drive itself, with the person's own credential, whether the folder
 * exists, is a folder they can open, and (Nextcloud) is not end-to-end encrypted. Only then is a row written. The
 * access a person asks for is clamped to what the policy allows for that folder. Each connect, change and disconnect
 * writes an access-audit row naming the provider id, never the label, a path or a file (a folder name often holds a
 * client's name; the label and path are sealed at rest, stores/driveConnectionCrypto.mts).
 */

import { createRequire } from 'node:module';
import type { DriveAccess, DriveConnection, DriveProvider, DriveTarget } from '../../../stores/driveConnections.mts';
import { clampAccess, connectionStatus, DRIVE_PROVIDERS, maxAccessOf, ncPathInside, MAX_LABEL, type DriveLocation, type ProviderPolicy } from './drivePolicy.mts';
import { checkNcLevel, ncJoin, onDrive, oneDriveInside, outside, viewerApi, viewerPolicy, type Viewer, type ViewerPolicy } from './driveAccess.mts';
import { PROVIDER_NAME, type DriveDeps } from './driveDeps.mts';
import { maxConnectionsPerOrg, maxConnectionsPerUser } from './driveLimits.mts';
import { ncRef, odRef, ownConnection } from './driveListing.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

export interface ConnectBody {
    provider: DriveProvider;
    locationId?: string;
    path?: string;
    driveId?: string;
    itemId?: string;
    label?: string;
    access?: DriveAccess;
}

/** A connection as a client sees it: no path and no drive id, its provider id for identity, and whether it can be used now. */
export interface PresentedConnection {
    id: string;
    provider: DriveProvider;
    kind: 'own' | 'location';
    locationId: string | null;
    providerId: string | null;
    /** null while the row is locked (zero knowledge without the owner's session key). */
    label: string | null;
    locked: boolean;
    access: DriveAccess;
    maxAccess: DriveAccess;
    status: ReturnType<typeof connectionStatus>;
    createdAt: string | null;
    updatedAt: string | null;
}

export function presentConnection(conn: DriveConnection, pp: ProviderPolicy, groups: ReadonlySet<string>): PresentedConnection {
    const maxAccess = maxAccessOf(conn, pp);
    return {
        id: conn.id,
        provider: conn.provider,
        kind: conn.kind,
        locationId: conn.locationId,
        providerId: (conn.provider === 'nextcloud' ? conn.target.fileId : conn.target.itemId) ?? null,
        label: conn.label,
        locked: conn.locked,
        access: clampAccess(conn.access, maxAccess),
        maxAccess,
        status: connectionStatus(conn, pp, groups),
        createdAt: conn.createdAt,
        updatedAt: conn.updatedAt,
    };
}

function auditValues(conn: DriveConnection): Record<string, unknown> {
    return {
        provider: conn.provider,
        kind: conn.kind,
        locationId: conn.locationId,
        providerId: (conn.provider === 'nextcloud' ? conn.target.fileId : conn.target.itemId) ?? null,
        access: conn.access,
    };
}

// ─── What a person sees ─────────────────────────────────────────────────

export interface Overview {
    providers: Record<DriveProvider, { enabled: boolean; allowOwnFolders: boolean; ownAccess: DriveAccess; locations: Array<{ id: string; label: string; access: DriveAccess }> }>;
    connections: PresentedConnection[];
}

/** The person's connected folders and, per provider, what the policy lets them connect. */
export async function overview(deps: DriveDeps, viewer: Viewer): Promise<Overview> {
    const [policy, groups, rows] = await Promise.all([
        deps.getPolicy(viewer.orgId), deps.groupsOf(viewer.userId, viewer.orgId), deps.store.listForUser(viewer.userId, viewer.orgId),
    ]);
    const providers = {} as Overview['providers'];
    for (const p of DRIVE_PROVIDERS) {
        const pp = policy.providers[p];
        const visible = pp.enabled ? pp.locations.filter((l) => l.audience.mode === 'everyone' || l.audience.groupIds.some((g) => groups.has(g))) : [];
        providers[p] = {
            enabled: pp.enabled,
            allowOwnFolders: pp.enabled && pp.allowOwnFolders,
            ownAccess: pp.ownAccess,
            locations: visible.map((l) => ({ id: l.id, label: l.label, access: l.access })),
        };
    }
    return { providers, connections: rows.map((c) => presentConnection(c, policy.providers[c.provider], groups)) };
}

export async function getConnection(deps: DriveDeps, viewer: Viewer, id: string): Promise<PresentedConnection> {
    const conn = await ownConnection(deps, viewer, id);
    const vp = await viewerPolicy(deps, viewer, conn.provider);
    return presentConnection(conn, vp.pp, vp.groups);
}

// ─── Connecting ─────────────────────────────────────────────────────────

interface Resolved { kind: 'own' | 'location'; location: DriveLocation | null; target: DriveTarget; folderName: string; ncInstanceId: string | null }

function chooseLocation(vp: ViewerPolicy, body: ConnectBody): DriveLocation | null {
    if (!vp.pp.enabled) throw new HttpError(403, 'drive_provider_off', 'Your administrator has not switched these folders on.');
    if (body.locationId) {
        const location = vp.locations.find((l) => l.id === body.locationId);
        if (!location) throw new HttpError(404, 'drive_location_unknown', 'This shared location is not available to you.');
        return location;
    }
    if (!vp.pp.allowOwnFolders) throw new HttpError(403, 'drive_own_not_allowed', 'Your administrator does not let people connect their own folders. Choose a shared location.');
    return null;
}

async function resolveNextcloud(deps: DriveDeps, viewer: Viewer, vp: ViewerPolicy, body: ConnectBody, chosen: DriveLocation | null): Promise<Resolved> {
    const full = chosen ? ncJoin(String(chosen.target.path), ncRef(body.path)) : ncRef(body.path);
    // An own path inside a visible shared location IS that location: it follows the location's rules.
    const location = chosen || vp.locations.find((l) => l.target.path && ncPathInside(l.target.path, full)) || null;
    const kind = location ? 'location' : 'own';
    const ncInstanceId = await deps.orgNcInstance(viewer.orgId);
    const { api } = await viewerApi(deps, viewer, 'nextcloud', { path: full }, ncInstanceId);
    const ref = await onDrive(viewer, 'nextcloud', () => checkNcLevel(api, full, kind, vp.locations));
    const last = full.split('/').filter(Boolean).pop();
    return { kind, location, target: { path: full, fileId: ref.fileId ?? null }, folderName: last || '', ncInstanceId };
}

/** The visible shared location an own OneDrive folder is (or lies inside), if any. */
async function oneDriveLocationOf(api: Parameters<typeof oneDriveInside>[0], viewer: Viewer, vp: ViewerPolicy, driveId: string, itemId: string): Promise<DriveLocation | null> {
    for (const l of vp.locations) {
        if (String(l.target.driveId) !== driveId) continue;
        if (await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, String(l.target.itemId), itemId))) return l;
    }
    return null;
}

async function resolveOneDrive(deps: DriveDeps, viewer: Viewer, vp: ViewerPolicy, body: ConnectBody, location: DriveLocation | null): Promise<Resolved> {
    return location ? resolveOneDriveLocation(deps, viewer, body, location) : resolveOwnOneDrive(deps, viewer, vp, body);
}

async function resolveOneDriveLocation(deps: DriveDeps, viewer: Viewer, body: ConnectBody, location: DriveLocation): Promise<Resolved> {
    const driveId = String(location.target.driveId);
    const rootId = String(location.target.itemId);
    if (body.driveId && body.driveId !== driveId) throw outside();
    const itemId = odRef(body.itemId, rootId);
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId: rootId }, null);
    const ref = await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, rootId, itemId));
    if (!ref) throw outside();
    if (!ref.isFolder) throw new HttpError(400, 'drive_not_a_folder', 'That is a file, not a folder.');
    const id = String(ref.fileId || itemId);
    return { kind: 'location', location, target: { driveId, itemId: id }, folderName: String(ref.name || ''), ncInstanceId: null };
}

async function resolveOwnOneDrive(deps: DriveDeps, viewer: Viewer, vp: ViewerPolicy, body: ConnectBody): Promise<Resolved> {
    const itemId = odRef(body.itemId, 'root');
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId }, null);
    const driveId = body.driveId ? odRef(body.driveId, '') : String(await onDrive(viewer, 'onedrive', async () => (api.ownDriveId ? await api.ownDriveId() : null)) || '');
    const ref = (await onDrive(viewer, 'onedrive', () => api.probe({ fileId: itemId, driveId }))).file;
    if (!ref || !ref.isFolder || !ref.fileId) throw new HttpError(400, 'drive_not_a_folder', 'That is a file, not a folder.');
    const realDrive = String(ref.driveId || driveId);
    // An own folder inside a visible shared location IS that location: it follows the location's rules.
    const inside = await oneDriveLocationOf(api, viewer, vp, realDrive, ref.fileId);
    return { kind: inside ? 'location' : 'own', location: inside, target: { driveId: realDrive, itemId: ref.fileId }, folderName: String(ref.name || ''), ncInstanceId: null };
}

function labelFor(body: ConnectBody, resolved: Resolved): string {
    const given = typeof body.label === 'string' ? body.label.trim() : '';
    if (given) return given.slice(0, MAX_LABEL);
    const provider: DriveProvider = resolved.target.path !== undefined ? 'nextcloud' : 'onedrive';
    const loc = resolved.location;
    const atLocationRoot = !!loc && (provider === 'nextcloud' ? resolved.target.path === loc.target.path : resolved.target.itemId === loc.target.itemId);
    if (loc && atLocationRoot) return loc.label.slice(0, MAX_LABEL);
    return (resolved.folderName || PROVIDER_NAME[provider]).slice(0, MAX_LABEL);
}

/**
 * The person's existing connection of this folder, compared in clear on their own (opened) rows: a stored lookup key
 * from before an encryption change would not match a fresh one. The store's keyed-hash index still guards two
 * connects at once.
 */
async function alreadyConnected(deps: DriveDeps, viewer: Viewer, provider: DriveProvider, target: DriveTarget): Promise<DriveConnection | null> {
    const mine = await deps.store.listForUser(viewer.userId, viewer.orgId);
    return mine.find((c) => c.provider === provider && (provider === 'nextcloud'
        ? c.target.path === target.path
        : c.target.driveId === target.driveId && c.target.itemId === target.itemId)) || null;
}

/** Connect a folder (see the header). Answers the connection and whether it was already connected. */
export async function connect(deps: DriveDeps, viewer: Viewer, body: ConnectBody): Promise<{ connection: PresentedConnection; alreadyConnected: boolean }> {
    const vp = await viewerPolicy(deps, viewer, body.provider);
    const chosen = chooseLocation(vp, body);
    const resolved = body.provider === 'nextcloud'
        ? await resolveNextcloud(deps, viewer, vp, body, chosen)
        : await resolveOneDrive(deps, viewer, vp, body, chosen);
    const max = resolved.location ? resolved.location.access : vp.pp.ownAccess;
    const existing = await alreadyConnected(deps, viewer, body.provider, resolved.target);
    if (existing) return { connection: presentConnection(existing, vp.pp, vp.groups), alreadyConnected: true };
    const result = await deps.store.create({
        id: deps.newId(), organizationId: viewer.orgId, userId: viewer.userId, provider: body.provider,
        kind: resolved.kind, locationId: resolved.location ? resolved.location.id : null,
        target: resolved.target, label: labelFor(body, resolved),
        access: clampAccess(body.access, max), ncInstanceId: resolved.ncInstanceId,
    }, { maxPerUser: maxConnectionsPerUser(), maxPerOrg: maxConnectionsPerOrg() });
    if ('refused' in result) {
        throw new HttpError(409, 'drive_connection_limit', result.refused === 'user_cap'
            ? 'You have connected as many folders as this server allows. Disconnect one first.'
            : 'Your organisation has connected as many folders as this server allows.');
    }
    if ('duplicate' in result) return { connection: presentConnection(result.duplicate, vp.pp, vp.groups), alreadyConnected: true };
    await deps.audit('drive.connection.connect', result.created.id, viewer.userId, auditValues(result.created), viewer.orgId);
    return { connection: presentConnection(result.created, vp.pp, vp.groups), alreadyConnected: false };
}

// ─── Changing and disconnecting ─────────────────────────────────────────

export async function updateConnection(deps: DriveDeps, viewer: Viewer, id: string, patch: { label?: string; access?: DriveAccess }): Promise<PresentedConnection> {
    const conn = await ownConnection(deps, viewer, id);
    const vp = await viewerPolicy(deps, viewer, conn.provider);
    const label = typeof patch.label === 'string' ? patch.label.trim().slice(0, MAX_LABEL) : undefined;
    if (label === '') throw new HttpError(400, 'drive_label_empty', 'A connected folder needs a name.');
    const access = patch.access ? clampAccess(patch.access, maxAccessOf(conn, vp.pp)) : undefined;
    const updated = await deps.store.update(conn.id, viewer.userId, viewer.orgId, { label, access });
    if (!updated) throw new HttpError(404, 'drive_connection_not_found', 'This connected folder does not exist.');
    await deps.audit('drive.connection.update', updated.id, viewer.userId, auditValues(updated), viewer.orgId);
    return presentConnection(updated, vp.pp, vp.groups);
}

/** Disconnect a folder: its row goes, and whatever the preview cache holds for it. */
export async function disconnect(deps: DriveDeps, viewer: Viewer, id: string): Promise<{ removed: true }> {
    const removed = await deps.store.remove(id, viewer.userId, viewer.orgId);
    if (!removed) throw new HttpError(404, 'drive_connection_not_found', 'This connected folder does not exist.');
    await deps.previews.purgeConnection(viewer.orgId, removed.id);
    await deps.audit('drive.connection.disconnect', removed.id, viewer.userId, auditValues(removed), viewer.orgId);
    return { removed: true };
}
