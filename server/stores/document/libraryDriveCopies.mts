/**
 * Where Bee Flow's working copy of a file of a connected folder stands against the file at the drive
 * (core/documents/drives/driveWorkingCopy.mts). The copy itself is a library file (./libraryFiles.mts, origin `drive`,
 * out of the list); this table holds, per copy, the connected folder it came from, the drive's marker of the bytes both
 * last agreed on, and the copy's version holding them. No name, no path, no person: the file's place sits in the
 * file's sealed origin, and the row goes with its document.
 */
import type { LibraryFileDeps } from './libraryFiles.mts';

export const DRIVE_COPIES_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS studio_document_drive_copies (
        document_id TEXT PRIMARY KEY REFERENCES studio_documents(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL,
        synced_marker TEXT,
        synced_version INTEGER NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
]);

export interface DriveCopyState {
    documentId: string;
    connectionId: string;
    /** The drive's marker (Nextcloud etag, OneDrive eTag) of the bytes the copy and the drive last agreed on. */
    syncedMarker: string | null;
    /** The copy's version that holds those bytes. */
    syncedVersion: number;
}

export function makeDriveCopies(deps: Pick<LibraryFileDeps, 'initDB' | 'rawGetAll'>) {
    async function driveCopyOf(documentId: string): Promise<DriveCopyState | null> {
        await deps.initDB();
        const [row] = await deps.rawGetAll('SELECT document_id, connection_id, synced_marker, synced_version FROM studio_document_drive_copies WHERE document_id = $1', [documentId]);
        if (!row) return null;
        return { documentId: String(row.document_id), connectionId: String(row.connection_id), syncedMarker: (row.synced_marker as string | null) ?? null, syncedVersion: Number(row.synced_version) || 1 };
    }

    /** Record where the copy and the drive agree now. */
    async function saveDriveCopy(state: DriveCopyState): Promise<void> {
        await deps.initDB();
        await deps.rawGetAll(`INSERT INTO studio_document_drive_copies (document_id, connection_id, synced_marker, synced_version) VALUES ($1, $2, $3, $4)
            ON CONFLICT (document_id) DO UPDATE SET connection_id = EXCLUDED.connection_id, synced_marker = EXCLUDED.synced_marker,
                synced_version = EXCLUDED.synced_version, updated_at = NOW() RETURNING document_id`,
        [state.documentId, state.connectionId, state.syncedMarker, state.syncedVersion]);
    }

    return { driveCopyOf, saveDriveCopy };
}
