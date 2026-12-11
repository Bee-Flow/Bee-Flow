/**
 * The cache folder for files that belong to one signed-in session: a meeting's
 * recording, for one. Such a file was fetched under that session's access
 * check, and a reused copy never asks the server again, so it must not
 * outlive the session: signing out, losing the session to a 401, and
 * switching or forgetting the server all wipe the folder.
 *
 * An export the person shares (a transcript, meeting notes, an automation, a
 * file from the server) is written here too, and deleted as soon as the share
 * sheet is done with it (shareThenDelete).
 */

import { Directory, File, Paths } from 'expo-file-system';

const SESSION_CACHE = 'session';
const EXPORTS = 'exports';

/** The folder, created on first use. */
export function sessionCacheDir(): Directory {
    const dir = new Directory(Paths.cache, SESSION_CACHE);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    return dir;
}

/** Delete every session file. Never throws: a sign-out must not fail on a cache. */
export function clearSessionCache(): void {
    try {
        const dir = new Directory(Paths.cache, SESSION_CACHE);
        if (dir.exists) dir.delete();
    } catch {
        // Nothing more to do: the OS reclaims the cache in the end.
    }
}

/** The session folder's exports folder, created on first use. */
export function sessionExportDir(): Directory {
    const dir = new Directory(sessionCacheDir(), EXPORTS);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    return dir;
}

/** A new, empty file for an export about to be shared, in the session folder. */
export function sessionExportFile(fileName: string): File {
    const file = new File(sessionExportDir(), fileName);
    if (file.exists) file.delete();
    file.create({ intermediates: true, overwrite: true });
    return file;
}

/** A file that can be deleted: an export, or a download shared from the session folder. */
export interface DeletableFile {
    uri: string;
    readonly exists: boolean;
    delete(): void;
}

/**
 * Hand `file` to `share` (the share sheet) and delete it when that is done,
 * also when the share fails; the failure still reaches the caller.
 */
export async function shareThenDelete(file: DeletableFile, share: (uri: string) => Promise<unknown>): Promise<void> {
    try {
        await share(file.uri);
    } finally {
        try {
            if (file.exists) file.delete();
        } catch {
            // Left in the session folder, which the next sign-out wipes.
        }
    }
}
