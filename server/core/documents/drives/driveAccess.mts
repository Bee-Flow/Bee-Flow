/**
 * "May this person see this folder or file through Bee Flow, and as whom?" for the live folder view.
 *
 * The answer is always the person's own: the organisation's policy (drivePolicy.mts) decides what may appear at all,
 * and the drive itself decides what this person may open, because every call goes out with THEIR credential
 * (driveDeps.mts resolveApi). Fail-closed throughout: a policy that cannot be read, a connection outside the policy, a
 * path that would leave the connected folder, an end-to-end encrypted Nextcloud folder or a OneDrive item that cannot
 * be traced up to the connected folder is a refusal, never an empty or partial answer.
 *
 * Refusals from the drive are answered with Bee Flow's own sentences: a drive's message, a path or a file name never
 * goes into a response or a log line from here. A drive that throttled is waited out (driveThrottle.mts).
 */

import { createRequire } from 'node:module';
import type { DriveConnection, DriveProvider } from '../../../stores/driveConnections.mts';
import { connectionStatus, visibleLocations, ncPathInside, type DriveLocation, type ProviderPolicy } from './drivePolicy.mts';
import { LAYER_PROVIDER, PROVIDER_NAME, type DriveDeps, type FileApi, type FileRef, type LinkerSource, type ResolvedApi } from './driveDeps.mts';
import { noteThrottled, waitSeconds } from './driveThrottle.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error & { retryAfterSeconds?: number } };

export interface Viewer { userId: string; orgId: string }

export interface ViewerPolicy {
    pp: ProviderPolicy;
    groups: Set<string>;
    locations: DriveLocation[];
}

const STATUS_TEXT: Record<string, string> = {
    provider_off: 'Your administrator has switched these folders off.',
    own_not_allowed: 'Your administrator no longer lets people connect their own folders.',
    location_removed: 'Your administrator removed this shared location.',
    not_in_audience: 'This shared location is no longer available to you.',
};

/** The policy of the viewer's organisation for one provider, with the shared locations visible to them. */
export async function viewerPolicy(deps: DriveDeps, viewer: Viewer, provider: DriveProvider): Promise<ViewerPolicy> {
    const [policy, groups] = await Promise.all([deps.getPolicy(viewer.orgId), deps.groupsOf(viewer.userId, viewer.orgId)]);
    const pp = policy.providers[provider];
    return { pp, groups, locations: visibleLocations(pp, groups) };
}

/** Refuse a connection the current policy does not allow; answers the viewer's policy otherwise. */
export async function assertUsable(deps: DriveDeps, viewer: Viewer, conn: DriveConnection): Promise<ViewerPolicy> {
    const vp = await viewerPolicy(deps, viewer, conn.provider);
    const status = connectionStatus(conn, vp.pp, vp.groups);
    if (status !== 'ok') throw new HttpError(403, `drive_${status}`, STATUS_TEXT[status]);
    return vp;
}

// ─── Errors from the drive ──────────────────────────────────────────────

type DriveError = { code?: string; detail?: unknown; retryAfterMs?: number; status?: number };

function driveHttpError(e: DriveError, name: string): Error | null {
    switch (e.code) {
        case 'provider_not_connected':
            return e.detail === 'needs_reauth'
                ? new HttpError(409, 'drive_not_connected', `Reconnect your ${name} account under Settings, Connections.`, { reason: 'needs_reauth' })
                : new HttpError(409, 'drive_not_connected', `Connect your ${name} account under Settings, Connections first.`, { reason: 'not_connected' });
        case 'provider_integration_off':
            return new HttpError(403, 'drive_integration_off', `${name} is switched off for your account.`);
        case 'linker_unavailable':
            return new HttpError(503, 'drive_unreachable', `${name} could not be reached with your account. It may need to be reconnected under Settings, Connections.`);
        case 'nc_scope_denied':
            return new HttpError(403, 'drive_scope_denied', 'Your Nextcloud settings in Bee Flow do not share this folder (Settings, Connections, Nextcloud).');
        case 'nc_instance_changed':
            return new HttpError(409, 'drive_instance_changed', 'Your organisation is now connected to a different Nextcloud than the one this folder came from. Connect the folder again.');
        case 'spreadsheet_forbidden':
        case 'spreadsheet_not_found':
            return new HttpError(404, 'drive_no_access', `${name} does not let you open this, or it no longer exists.`);
        case 'spreadsheet_too_large':
            return new HttpError(413, 'drive_file_too_large', 'This file is larger than the viewer opens.');
        case 'format_unsupported':
            return new HttpError(415, 'drive_not_a_file', 'This is not a file the viewer can open.');
        case 'NC_BAD_PATH':
        case 'spreadsheet_rejected':
            return new HttpError(400, 'drive_bad_reference', 'That folder or file reference is not valid.');
        default:
            return null;
    }
}

/**
 * Run one drive operation for this viewer: refused at once while the drive asked them to wait, and every refusal
 * from the drive turned into Bee Flow's own answer.
 */
export async function onDrive<T>(viewer: Viewer, provider: DriveProvider, run: () => Promise<T>): Promise<T> {
    const name = PROVIDER_NAME[provider];
    const waiting = waitSeconds(viewer.userId, provider);
    if (waiting > 0) throw throttled(name, waiting);
    try {
        return await run();
    } catch (err) {
        const e = (err && typeof err === 'object' ? err : {}) as DriveError;
        if ((e as { name?: string }).name === 'HttpError') throw err;
        if (e.code === 'spreadsheet_unavailable') {
            if (typeof e.retryAfterMs === 'number') throw throttled(name, noteThrottled(viewer.userId, provider, e.retryAfterMs));
            // A 502 is an answer the provider layer refuses (a download link outside the drive's content hosts, no
            // link at all, a redirect too many, a status it does not know): the drive was reached, and trying again
            // will not change it.
            if (e.status === 502) throw new HttpError(502, 'drive_unexpected_answer', `${name} answered in a way Bee Flow does not accept, so this could not be opened.`);
            throw new HttpError(503, 'drive_unavailable', `${name} could not be reached. Try again in a moment.`);
        }
        // A refused address first: it can sit below a sign-in refusal (linker_unavailable) whose own words would
        // send the person to reconnect an account that is fine.
        const mapped = (refusedAddress(err) && unreachable(err, name)) || driveHttpError(e, name) || unreachable(err, name);
        if (mapped) throw mapped;
        throw err;
    }
}

/** The codes of a Nextcloud address this server refused to call: at connect time (ssrfGuard), or before (nextcloudTarget). */
const ADDRESS_REFUSED = new Set(['EPRIVATEADDRESS', 'ENEXTCLOUDPRIVATEHOST']);

type ErrorLink = { code?: string; host?: string; cause?: unknown; errors?: unknown };

/** The refused address in an error's cause chain (a failed fetch nests it, several tried addresses list it): its host, or null. */
export function refusedAddress(err: unknown, depth = 0): { host: string | null } | null {
    if (!err || typeof err !== 'object' || depth > 6) return null;
    const e = err as ErrorLink;
    if (typeof e.code === 'string' && ADDRESS_REFUSED.has(e.code)) return { host: typeof e.host === 'string' && e.host ? e.host : null };
    if (Array.isArray(e.errors)) {
        for (const inner of e.errors) {
            const found = refusedAddress(inner, depth + 1);
            if (found) return found;
        }
    }
    return refusedAddress(e.cause, depth + 1);
}

/** The setting a server operator changes to let this server call a Nextcloud on a private address. */
export const PRIVATE_HOSTS_SETTING = 'NEXTCLOUD_ALLOW_PRIVATE_HOSTS';

/**
 * A call that never reached the drive: the address is an internal one this server may not call, the connection
 * failed, or it timed out. Null for anything else. The refused host travels on the error, outside its details: only
 * the server's operator is shown it (routes/driveConnections.mts operatorDetailOnError).
 */
function unreachable(err: unknown, name: string): Error | null {
    const e = (err && typeof err === 'object' ? err : {}) as { name?: string; code?: string; cause?: { code?: string } };
    const refused = refusedAddress(err);
    if (refused) {
        const out = new HttpError(503, 'drive_address_refused', `${name} is on an internal address that this Bee Flow server may not call. The server's operator can allow it.`, { setting: PRIVATE_HOSTS_SETTING });
        return Object.assign(out, { refusedHost: refused.host });
    }
    const failedFetch = err instanceof TypeError && e.cause !== undefined;
    if (failedFetch || e.name === 'TimeoutError' || e.name === 'AbortError') {
        return new HttpError(503, 'drive_unavailable', `${name} could not be reached. Try again in a moment.`);
    }
    return null;
}

function throttled(name: string, seconds: number): Error {
    const err = new HttpError(503, 'drive_throttled', `${name} asked Bee Flow to slow down. Try again in ${seconds} seconds.`, { retryAfterSeconds: seconds });
    err.retryAfterSeconds = seconds;
    return err;
}

// ─── The viewer's own drive client ──────────────────────────────────────

/** The source the linker gate takes for a folder of this viewer. */
export function linkerSource(viewer: Viewer, provider: DriveProvider, folder: { path?: string; itemId?: string }, ncInstanceId: string | null): LinkerSource {
    return {
        provider: LAYER_PROVIDER[provider],
        file: provider === 'nextcloud' ? { path: folder.path || '/' } : { id: folder.itemId || '' },
        linkedByUserId: viewer.userId,
        ...(provider === 'nextcloud' && ncInstanceId ? { ncInstanceId } : {}),
    };
}

/** The viewer's drive client for one folder, in the provider layer's all-files mode. */
export async function viewerApi(deps: DriveDeps, viewer: Viewer, provider: DriveProvider, folder: { path?: string; itemId?: string }, ncInstanceId: string | null): Promise<ResolvedApi> {
    return onDrive(viewer, provider, () => deps.resolveApi(linkerSource(viewer, provider, folder, ncInstanceId), { orgId: viewer.orgId, accept: 'all' }));
}

// ─── Nextcloud: levels and paths ────────────────────────────────────────

/** Mount kinds that are the person's own storage or a share with them; group folders and external storage are not. */
const OWN_MOUNTS = new Set(['', 'local', 'shared', 'home']);

export function isOwnMount(ref: { mountType?: string } | null | undefined): boolean {
    return OWN_MOUNTS.has(String(ref?.mountType ?? ''));
}

/** Join a connection's root and a path relative to it (both normalised). */
export function ncJoin(root: string, rel: string): string {
    if (rel === '/') return root;
    return root === '/' ? rel : `${root}${rel}`;
}

/** A path below `root` as a reference relative to it (`/` for the root itself). */
export function ncRelative(root: string, full: string): string | null {
    if (!ncPathInside(root, full)) return null;
    if (root === '/') return full;
    return full === root ? '/' : full.slice(root.length);
}

/**
 * Check one Nextcloud folder level before anything below it is listed or opened: it must be a folder, never an
 * end-to-end encrypted one, and for an own folder never a group folder or external storage (those are shared
 * locations an administrator allow-lists) unless it lies inside a shared location visible to the viewer.
 */
export async function checkNcLevel(api: FileApi, path: string, kind: 'own' | 'location', locations: DriveLocation[]): Promise<FileRef> {
    if (!api.statFolder) throw new HttpError(503, 'drive_unavailable', 'Nextcloud could not be reached. Try again in a moment.');
    const ref = await api.statFolder(path);
    if (!ref || !ref.isFolder) throw new HttpError(404, 'drive_no_access', 'Nextcloud does not let you open this, or it no longer exists.');
    if (ref.encrypted) throw new HttpError(409, 'drive_folder_encrypted', 'This folder is end-to-end encrypted in Nextcloud and cannot be opened in Bee Flow.');
    if (kind === 'own' && !isOwnMount(ref) && !locations.some((l) => l.target.path && ncPathInside(l.target.path, path))) {
        throw new HttpError(403, 'drive_shared_location_only', 'This is a shared folder of your organisation. It can only be used when your administrator lists it as a shared location.');
    }
    return ref;
}

// ─── OneDrive: tracing an item up to the connected folder ───────────────

const MAX_WALK_DEPTH = 64;
const INSIDE_TTL_MS = 60_000;
const insideMemo = new Map<string, number>();

/**
 * Is OneDrive item `itemId` the folder `rootId` or below it, for this viewer? Walks parentReference ids up with the
 * viewer's token (each step is the drive's own answer for them); an item that cannot be traced is outside. Positive
 * answers are remembered for a minute per viewer, so paging and browsing do not walk again.
 */
export async function oneDriveInside(api: FileApi, viewer: Viewer, driveId: string, rootId: string, itemId: string): Promise<FileRef | null> {
    const first = (await api.probe({ fileId: itemId, driveId })).file;
    if (!first || (first.driveId && first.driveId !== driveId)) return null;
    if (itemId === rootId || first.fileId === rootId) return first;
    const trail = [itemId];
    let current = first;
    for (let depth = 0; depth < MAX_WALK_DEPTH; depth += 1) {
        const parent = current.parentId;
        if (!parent) return null;
        if (parent === rootId || isRemembered(viewer, driveId, rootId, parent)) {
            rememberInside(viewer, driveId, rootId, trail);
            return first;
        }
        // Above a folder shared with the viewer the drive may refuse: that is "not inside", not an error.
        const next = await api.probe({ fileId: parent, driveId }).then((p) => p.file, () => null);
        if (!next || (next.driveId && next.driveId !== driveId)) return null;
        trail.push(parent);
        current = next;
    }
    return null;
}

function isRemembered(viewer: Viewer, driveId: string, rootId: string, id: string): boolean {
    const until = insideMemo.get(`${viewer.userId}|${driveId}|${rootId}|${id}`);
    return until !== undefined && until > Date.now();
}

function rememberInside(viewer: Viewer, driveId: string, rootId: string, ids: string[]): void {
    const until = Date.now() + INSIDE_TTL_MS;
    if (insideMemo.size > 10_000) insideMemo.clear();
    for (const id of ids) insideMemo.set(`${viewer.userId}|${driveId}|${rootId}|${id}`, until);
}

/** Test hook. */
export function _resetInsideMemoForTests(): void {
    insideMemo.clear();
}

/** A refusal for an item outside the connected folder (the same 404 as an item the drive refuses). */
export function outside(): Error {
    return new HttpError(404, 'drive_no_access', 'That is not inside this connected folder.');
}
