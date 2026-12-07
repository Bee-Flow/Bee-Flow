/**
 * "Edit" on a file of a connected folder: Bee Flow's working copy of it. The copy is a library file of the person's own
 * (stores/document/libraryFiles.mts, origin `drive`), kept out of the Documents list and found again by the connected
 * folder and the drive's own id of the file. From then on it is changed the way every library file is changed (the chat
 * with the file beside it, each change the next version), and its versions show where the file is opened.
 *
 *   - Taking it in (`workingCopy` with `create`): the drive's bytes, read with the person's own credential
 *     (driveOpen.mts openFile), as version 1.
 *   - Opening it again: when the file at the drive changed since the copy last agreed with it, those bytes come in as
 *     the copy's next version; nothing else ever reads the drive for it.
 *   - A new version in Bee Flow (`pushWorkingCopy`, called wherever a library version is written) goes back to the
 *     drive only while the connected folder may be written (its access `read_write`, within the administrator's ceiling,
 *     both re-read each time), with If-Match on the drive's marker of the bytes they last agreed on: a file changed at
 *     the drive since is never overwritten (`conflict`; opening it again brings the drive's version in on top). In a
 *     folder that may only be read the versions stay in Bee Flow (`kept`) and the file at the drive stays as it is.
 *
 * Kept per copy (libraryDriveCopies.mts): the connection, the drive's marker and the copy's version they agree on. The
 * file's reference inside the folder sits in the copy's sealed origin. Audit rows name the connection and the document,
 * never a file name.
 */

import { createRequire } from 'node:module';
import type { DriveConnection } from '../../../stores/driveConnections.mts';
import type { DriveCopyState } from '../../../stores/document/libraryDriveCopies.mts';
import type { AddFileInput, DocView, FileOrigin } from '../../../stores/document/libraryFiles.mts';
import type { OriginRef } from '../../../stores/document/libraryFileCrypto.mts';
import type { FileBytes } from '../../../stores/document/libraryFileReads.mts';
import type { VersionInput, WriteOutcome } from '../../../stores/document/libraryFileWrites.mts';
import { libraryFormatOf } from '../../../stores/document/libraryFileFormats.mts';
import { assertUsable, ncJoin, onDrive, oneDriveInside, outside, viewerApi, type Viewer } from './driveAccess.mts';
import type { DriveDeps } from './driveDeps.mts';
import { defaultDriveDeps } from './driveDeps.mts';
import { openFile } from './driveOpen.mts';
import { clampAccess, maxAccessOf, ncPathInside, type DriveAccess } from './drivePolicy.mts';
import { ncRef, ncRootOf, odRef, ownConnection } from './driveListing.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

/** The library calls a working copy needs (stores/documentStore.js libraryFiles). */
export interface CopyFiles {
    findByOrigin(userId: string, ref: OriginRef): Promise<string | null>;
    addFile(input: AddFileInput): Promise<DocView>;
    markCopy(documentId: string, ownerId: string, copyOf: string, opts?: { hidden?: boolean }): Promise<void>;
    addVersion(documentId: string, actor: string, input: VersionInput): Promise<WriteOutcome>;
    getFileDocument(documentId: string, actor: string): Promise<DocView | null>;
    readVersion(documentId: string, actor: string, version?: number | null, maxBytes?: number): Promise<FileBytes | null>;
    driveCopyOf(documentId: string): Promise<DriveCopyState | null>;
    saveDriveCopy(state: DriveCopyState): Promise<void>;
}

export interface WorkingCopyDeps {
    drive: DriveDeps;
    files: () => CopyFiles;
    /** The organisation the person belongs to (a write back runs outside a folder request too). */
    homeOrgOf: (userId: string) => Promise<string | null>;
    /** The cap on a file's versions (OFFICE_EDIT_MAX_VERSIONS). */
    maxVersions: () => number;
}

export function realWorkingCopyDeps(): WorkingCopyDeps {
    return {
        drive: defaultDriveDeps(),
        files: () => (nodeRequire('../../../stores/documentStore.js') as { libraryFiles: CopyFiles }).libraryFiles,
        homeOrgOf: async (userId) => {
            const user = await (nodeRequire('../../../stores/userStore.js') as { getUser: (id: string) => Promise<{ organizationId?: string | null } | null> }).getUser(userId);
            return user?.organizationId || null;
        },
        maxVersions: () => (nodeRequire('../ooxml/limits.mts') as typeof import('../ooxml/limits.mts')).officeEditLimits().maxVersions,
    };
}

export interface WorkingCopyView {
    documentId: string;
    /** The copy's newest version. */
    version: number;
    /** What the connected folder allows now: `read_write` writes each new version back to the drive. */
    access: DriveAccess;
    /** The copy's newest version is the file at the drive (false: newer versions are kept in Bee Flow only). */
    inSync: boolean;
}

/** The key a copy is found again by: one person, one connected folder, one file of the drive. */
const originRefOf = (connectionId: string, providerId: string): OriginRef => ({ conversationId: `drive:${connectionId}`, line: providerId });

async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const c of chunks) parts.push(Buffer.from(c));
    return Buffer.concat(parts);
}

/** The access the connected folder has now: its own, within the administrator's ceiling. */
async function accessNow(deps: DriveDeps, viewer: Viewer, conn: DriveConnection): Promise<DriveAccess> {
    const vp = await assertUsable(deps, viewer, conn);
    return clampAccess(conn.access, maxAccessOf(conn, vp.pp));
}

async function viewOf(files: CopyFiles, userId: string, documentId: string, access: DriveAccess): Promise<WorkingCopyView> {
    const doc = await files.getFileDocument(documentId, userId);
    const state = await files.driveCopyOf(documentId);
    const version = Number((doc?.file as { version?: number } | undefined)?.version) || 1;
    return { documentId, version, access, inSync: !!state && state.syncedVersion === version };
}

/** Take the drive's file in as a new working copy (version 1), out of the Documents list. */
async function takeIn(deps: WorkingCopyDeps, viewer: Viewer, conn: DriveConnection, item: string, opened: Awaited<ReturnType<typeof openFile>>): Promise<string> {
    const files = deps.files();
    const format = libraryFormatOf(opened.name, opened.contentType);
    if (!format) {
        opened.abort();
        throw new HttpError(415, 'drive_copy_unsupported', 'Bee Flow keeps versions of PDF, Word, Excel, PowerPoint files and pictures only.');
    }
    const bytes = await collect(opened.chunks);
    const origin: FileOrigin = { kind: 'drive', connectionId: conn.id, item };
    let doc: DocView;
    try {
        doc = await files.addFile({ userId: viewer.userId, title: opened.name, versions: [{ bytes, format, meta: { by: 'import' } }], origin, originRef: originRefOf(conn.id, opened.providerId) });
    } catch (err) {
        // Two "Edit"s at once: the second finds the first's copy.
        const again = (err as { errorClass?: string }).errorClass === 'already_in_documents' ? await files.findByOrigin(viewer.userId, originRefOf(conn.id, opened.providerId)) : null;
        if (again) return again;
        throw err;
    }
    await files.markCopy(doc.id, viewer.userId, `drive:${conn.id}`, { hidden: true });
    await files.saveDriveCopy({ documentId: doc.id, connectionId: conn.id, syncedMarker: opened.match, syncedVersion: 1 });
    await deps.drive.audit('drive.file.copy', conn.id, viewer.userId, { documentId: doc.id }, viewer.orgId);
    return doc.id;
}

/**
 * The drive's marker moved since the copy last agreed with it: when its bytes changed, they are the copy's next version.
 * A marker can move without the bytes (OneDrive's eTag moves on a rename or a move): then only the marker is kept, for
 * the next write's If-Match, and the copy's newer versions stay on top.
 */
async function bringIn(deps: WorkingCopyDeps, viewer: Viewer, copy: { documentId: string; state: DriveCopyState | null }, conn: DriveConnection, opened: Awaited<ReturnType<typeof openFile>>): Promise<void> {
    const { documentId, state } = copy;
    const files = deps.files();
    const format = libraryFormatOf(opened.name, opened.contentType);
    const bytes = await collect(opened.chunks);
    if (!format) return;
    const agreed = state ? await files.readVersion(documentId, viewer.userId, state.syncedVersion) : null;
    if (state && agreed?.bytes.equals(bytes)) {
        await files.saveDriveCopy({ ...state, syncedMarker: opened.match });
        return;
    }
    const out = await files.addVersion(documentId, viewer.userId, { bytes, format, maxVersions: deps.maxVersions(), meta: { by: 'import', name: opened.name } });
    if (out.status === 'written' || out.status === 'unchanged' || out.status === 'replaced') {
        await files.saveDriveCopy({ documentId, connectionId: conn.id, syncedMarker: opened.match, syncedVersion: out.version });
    }
}

/**
 * The working copy of a file of a connected folder: found (and brought up to date with the drive), made when `create`
 * asks for it, else null.
 */
export async function workingCopy(deps: WorkingCopyDeps, viewer: Viewer, connectionId: string, query: { item: string; create?: boolean }): Promise<WorkingCopyView | null> {
    const conn = await ownConnection(deps.drive, viewer, connectionId);
    const access = await accessNow(deps.drive, viewer, conn);
    const opened = await openFile(deps.drive, viewer, connectionId, { item: query.item });
    const files = deps.files();
    const found = await files.findByOrigin(viewer.userId, originRefOf(conn.id, opened.providerId));
    if (!found) {
        if (!query.create) { opened.abort(); return null; }
        return viewOf(files, viewer.userId, await takeIn(deps, viewer, conn, query.item, opened), access);
    }
    const state = await files.driveCopyOf(found);
    if (state && opened.match && state.syncedMarker === opened.match) opened.abort();
    else await bringIn(deps, viewer, { documentId: found, state }, conn, opened);
    return viewOf(files, viewer.userId, found, access);
}

export type PushState = 'none' | 'saved' | 'kept' | 'conflict' | 'failed';

/** A drive's answer to a write, as what the person is told: a changed or locked file is a conflict, anything else a failure. */
function stateOfError(err: unknown): PushState {
    const code = String((err as { code?: string } | null)?.code ?? '');
    return code === 'spreadsheet_conflict' || code === 'spreadsheet_locked' || code === 'drive_conflict' ? 'conflict' : 'failed';
}

interface Upload { conn: DriveConnection; item: string; bytes: Buffer; marker: string | null }

async function uploadToNextcloud(deps: DriveDeps, viewer: Viewer, u: Upload): Promise<string | null> {
    const root = ncRootOf(u.conn);
    const full = ncJoin(root, ncRef(u.item));
    if (full === root || !ncPathInside(root, full)) throw outside();
    const { api } = await viewerApi(deps, viewer, 'nextcloud', { path: root }, u.conn.ncInstanceId);
    const upload = api.upload?.bind(api);
    if (!upload) throw new HttpError(503, 'drive_unavailable', 'Nextcloud could not be reached. Try again in a moment.');
    const out = await onDrive(viewer, 'nextcloud', () => upload({ path: full, name: full.slice(full.lastIndexOf('/') + 1) }, u.bytes, { ifMatch: u.marker ? { etag: u.marker } : null }));
    const etag = out?.marker?.etag;
    return typeof etag === 'string' ? etag : null;
}

async function uploadToOneDrive(deps: DriveDeps, viewer: Viewer, u: Upload): Promise<string | null> {
    const driveId = String(u.conn.target.driveId);
    const rootId = String(u.conn.target.itemId);
    const itemId = odRef(u.item, '');
    const { api } = await viewerApi(deps, viewer, 'onedrive', { itemId: rootId }, null);
    const inside = await onDrive(viewer, 'onedrive', () => oneDriveInside(api, viewer, driveId, rootId, itemId));
    if (!inside || inside.isFolder) throw outside();
    const upload = api.upload?.bind(api);
    if (!upload) throw new HttpError(503, 'drive_unavailable', 'OneDrive could not be reached. Try again in a moment.');
    const out = await onDrive(viewer, 'onedrive', () => upload({ fileId: itemId, driveId }, u.bytes, { ifMatch: u.marker ? { eTag: u.marker } : null }));
    const eTag = out?.marker?.eTag;
    return typeof eTag === 'string' ? eTag : null;
}

interface PushTarget { state: DriveCopyState; item: string; conn: DriveConnection; viewer: Viewer }

/** The copy's drive file and connection, when the copy is this person's own working copy of one; else what to answer. */
async function targetOf(deps: WorkingCopyDeps, documentId: string, userId: string): Promise<PushTarget | PushState> {
    const files = deps.files();
    const state = await files.driveCopyOf(documentId);
    if (!state) return 'none';
    const doc = await files.getFileDocument(documentId, userId);
    const origin = (doc?.file as { origin?: FileOrigin | null } | undefined)?.origin;
    if (!doc || doc.userId !== userId || origin?.kind !== 'drive' || !origin.item) return 'none';
    const orgId = await deps.homeOrgOf(userId);
    const conn = orgId ? await deps.drive.store.getForUser(state.connectionId, userId, orgId) : null;
    if (!orgId || !conn) return 'kept';
    return { state, item: origin.item, conn, viewer: { userId, orgId } };
}

/**
 * After a version of a library file was written: when the file is the working copy of a file of a connected folder
 * that may be written, its newest version goes back to the drive (see the header). Never throws: the version stays in
 * Bee Flow whatever the drive says. `replaced`: the newest version was stored again under its own number (a later change
 * in the same turn), so the number the drive agrees on no longer says the bytes are the same.
 */
export async function pushWorkingCopy(documentId: string, userId: string, deps: WorkingCopyDeps = realWorkingCopyDeps(), opts: { replaced?: boolean } = {}): Promise<PushState> {
    try {
        const target = await targetOf(deps, documentId, userId);
        if (typeof target === 'string') return target;
        const { state, conn, viewer } = target;
        const access = await accessNow(deps.drive, viewer, conn).catch((): DriveAccess => 'read');
        if (access !== 'read_write') return 'kept';
        const files = deps.files();
        const newest = await files.readVersion(documentId, userId);
        if (!newest) return 'failed';
        if (newest.version === state.syncedVersion) {
            if (!opts.replaced) return 'saved';
            // Until the upload lands, the drive holds the version's earlier bytes: a refused upload leaves it out of sync.
            await files.saveDriveCopy({ ...state, syncedVersion: newest.version - 1 });
        }
        const upload = { conn, item: target.item, bytes: newest.bytes, marker: state.syncedMarker };
        const marker = conn.provider === 'nextcloud' ? await uploadToNextcloud(deps.drive, viewer, upload) : await uploadToOneDrive(deps.drive, viewer, upload);
        await files.saveDriveCopy({ ...state, syncedMarker: marker, syncedVersion: newest.version });
        await deps.drive.audit('drive.file.write', conn.id, userId, { documentId, size: newest.bytes.length }, viewer.orgId);
        return 'saved';
    } catch (err) {
        const state = stateOfError(err);
        if (state === 'failed') (nodeRequire('../../../utils/bestEffort.js') as { bestEffort: (label: string, e: unknown) => void }).bestEffort('drives/pushWorkingCopy', err);
        return state;
    }
}
