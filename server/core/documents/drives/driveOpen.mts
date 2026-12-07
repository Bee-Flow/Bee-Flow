/**
 * Opening one file of a connected folder for the viewer panel, read-only, to the person whose connection it is.
 *
 * The file is fetched from the drive with that person's own credential at the moment they open it and streamed
 * through: nothing is written to Bee Flow's storage (the preview cache plugs in at drivePreviewSeam.mts later). Before
 * a byte leaves the server the file must be inside the connected folder, a format the viewer shows
 * (driveViewer.mts VIEWER_FORMATS, served with that table's content type), within DRIVE_OPEN_MAX_MB, and its first
 * bytes must fit its extension.
 *
 * Nextcloud streams with the byte cap enforced while reading (the upstream request is aborted past the cap). OneDrive
 * goes through the provider layer's download (spreadsheetFile/providers/oneDrive.js): it checks the size from the
 * probe first, accepts the pre-signed link only on a drive content host through the SSRF-guarded fetch, and reads the
 * body under the same cap (oneDriveTransfer.js).
 */

import { createRequire } from 'node:module';
import type { DriveConnection } from '../../../stores/driveConnections.mts';
import { ncPathInside } from './drivePolicy.mts';
import { assertUsable, checkNcLevel, ncJoin, onDrive, oneDriveInside, outside, viewerApi, type Viewer, type ViewerPolicy } from './driveAccess.mts';
import type { DriveDeps, FileRef } from './driveDeps.mts';
import { openMaxBytes } from './driveLimits.mts';
import { markerOf, ncRef, ncRootOf, odRef, ownConnection } from './driveListing.mts';
import { afterOpen, cachedPreview } from './drivePreviewSeam.mts';
import { bytesMatch, cappedChunks, SNIFF_BYTES, tooLarge, viewerFormatOf, type ViewerFormat } from './driveViewer.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

const DOWNLOAD_TIMEOUT_MS = 60_000;

export interface OpenedFile {
    name: string;
    contentType: string;
    /** The size the drive reported, when it did. */
    size: number | null;
    /** The bytes, already checked against the format (the first chunk is only released once it fits). */
    chunks: AsyncIterable<Uint8Array>;
    /** Stop reading from the drive (a client that went away). */
    abort: () => void;
    /** The drive's own id of the file (Nextcloud file id, OneDrive item id). */
    providerId: string;
    /** The drive's marker of the file as read, the one a write is guarded by (Nextcloud etag, OneDrive eTag, which also moves on a rename or a move), or null. */
    match: string | null;
}

/** The marker a write over a file is guarded by: Nextcloud's etag, OneDrive's eTag (its cTag says nothing to If-Match). */
export function writeMarkerOf(provider: 'nextcloud' | 'onedrive', ref: FileRef): string | null {
    const m = ref.marker || {};
    const pick = provider === 'nextcloud' ? (m.etag ?? ref.etag) : m.eTag;
    return typeof pick === 'string' && pick ? pick : null;
}

/** The first bytes must fit the format before any chunk is handed on. */
export async function* sniffed(source: AsyncIterable<Uint8Array>, format: ViewerFormat): AsyncGenerator<Uint8Array> {
    const held: Uint8Array[] = [];
    let heldBytes = 0;
    let checked = false;
    const check = () => {
        const head = Buffer.concat(held.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
        if (!bytesMatch(format, head)) throw new HttpError(415, 'drive_content_mismatch', 'This file\'s content does not match its type, so the viewer does not open it.');
        checked = true;
    };
    for await (const chunk of source) {
        if (checked) { yield chunk; continue; }
        held.push(chunk);
        heldBytes += chunk.length;
        if (heldBytes >= SNIFF_BYTES) {
            check();
            for (const c of held.splice(0)) yield c;
        }
    }
    if (!checked) {
        check();
        for (const c of held) yield c;
    }
}

function formatFor(name: string | null | undefined): ViewerFormat {
    const format = viewerFormatOf(name);
    if (!format) throw new HttpError(415, 'drive_format_unsupported', 'The viewer does not open this kind of file. Open it in the drive instead.');
    return format;
}

function checkSize(size: number | null | undefined, maxBytes: number): void {
    if (maxBytes > 0 && typeof size === 'number' && size > maxBytes) throw tooLarge(maxBytes);
}

/** Open one file of a connected folder (see the header). */
export async function openFile(deps: DriveDeps, viewer: Viewer, id: string, query: { item?: string }): Promise<OpenedFile> {
    const conn = await ownConnection(deps, viewer, id);
    const vp = await assertUsable(deps, viewer, conn);
    return conn.provider === 'nextcloud' ? openNextcloud(deps, viewer, conn, vp, query.item) : openOneDrive(deps, viewer, conn, query.item);
}

function parentOf(path: string): string {
    const cut = path.lastIndexOf('/');
    return cut <= 0 ? '/' : path.slice(0, cut);
}

async function fetchNc(fetchFn: (url: string, init?: RequestInit) => Promise<Response>, url: string, signal: AbortSignal): Promise<Response> {
    const res = await fetchFn(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]) });
    if (res.ok) return res;
    const retryAfter = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
    const { fromHttp } = nodeRequire('../../dataEngine/sources/spreadsheetFile/errors.js') as {
        fromHttp: (provider: string, status: number, text: string, what: string, opts: { retryAfter: string | null }) => Error;
    };
    throw fromHttp('nextcloud_files', res.status, '', 'file', { retryAfter });
}

async function* bodyChunks(res: Response): AsyncGenerator<Uint8Array> {
    if (res.body) {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) yield chunk;
        return;
    }
    yield new Uint8Array(await res.arrayBuffer());
}

async function openNextcloud(deps: DriveDeps, viewer: Viewer, conn: DriveConnection, vp: ViewerPolicy, item: string | undefined): Promise<OpenedFile> {
    const root = ncRootOf(conn);
    const rel = ncRef(item);
    if (rel === '/') throw new HttpError(400, 'drive_not_a_file', 'Choose a file to open, not the folder itself.');
    const full = ncJoin(root, rel);
    if (!ncPathInside(root, full)) throw outside();
    const { api, cred } = await viewerApi(deps, viewer, 'nextcloud', { path: root }, conn.ncInstanceId);
    await onDrive(viewer, 'nextcloud', () => checkNcLevel(api, parentOf(full), conn.kind, vp.locations));
    const probe = await onDrive(viewer, 'nextcloud', () => api.probe({ path: full }));
    const format = formatFor(probe.file.name);
    const maxBytes = openMaxBytes();
    checkSize(probe.size ?? probe.file.size, maxBytes);
    const key = { viewerId: viewer.userId, connectionId: conn.id, providerId: String(probe.file.fileId ?? ''), marker: markerOf('nextcloud', probe.file) };
    await cachedPreview(key);
    if (!cred || typeof cred.fetch !== 'function' || !api.root) throw new HttpError(503, 'drive_unavailable', 'Nextcloud could not be reached. Try again in a moment.');
    const fetchFn = cred.fetch;
    const ac = new AbortController();
    const res = await onDrive(viewer, 'nextcloud', () => fetchNc(fetchFn, deps.joinDavPath(String(api.root), full), ac.signal));
    await afterOpen(key);
    return {
        name: String(probe.file.name || 'file'),
        contentType: format.contentType,
        size: typeof probe.size === 'number' ? probe.size : null,
        chunks: sniffed(cappedChunks(bodyChunks(res), maxBytes, () => ac.abort()), format),
        abort: () => ac.abort(),
        providerId: key.providerId,
        match: writeMarkerOf('nextcloud', probe.file),
    };
}

async function openOneDrive(deps: DriveDeps, viewer: Viewer, conn: DriveConnection, item: string | undefined): Promise<OpenedFile> {
    const driveId = String(conn.target.driveId);
    const rootId = String(conn.target.itemId);
    const itemId = odRef(item, '');
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId: rootId }, null);
    const file = await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, rootId, itemId));
    if (!file) throw outside();
    if (file.isFolder) throw new HttpError(400, 'drive_not_a_file', 'Choose a file to open, not a folder.');
    const format = formatFor(file.name);
    const maxBytes = openMaxBytes();
    checkSize(file.size, maxBytes);
    const key = { viewerId: viewer.userId, connectionId: conn.id, providerId: itemId, marker: markerOf('onedrive', file) };
    await cachedPreview(key);
    const { buffer } = await onDrive(viewer, 'onedrive', () => api.download({ fileId: itemId, driveId }, { maxBytes: maxBytes || null }));
    await afterOpen(key);
    async function* one(): AsyncGenerator<Uint8Array> { yield buffer; }
    return {
        name: String(file.name || 'file'),
        contentType: format.contentType,
        size: buffer.length,
        chunks: sniffed(cappedChunks(one(), maxBytes), format),
        abort: () => {},
        providerId: itemId,
        match: writeMarkerOf('onedrive', file),
    };
}
