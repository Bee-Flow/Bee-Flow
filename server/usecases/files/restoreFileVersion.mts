/**
 * "Restore this version" in the file panel beside the chat: an older version of a person's file,
 * stored again as the newest version of that file in the same conversation. No AI call.
 *
 *   restoreFileVersion({ key, conversationId, userId }, deps)
 *     -> { card, row }   the new version's card (core/documents/officeFileVersions.mts versionCard)
 *                        and the assistant row that carries it into the conversation
 *
 * The key must be a version of a file of that conversation (an upload whose original was kept, or
 * a copy office_edit stored), under the caller's own storage prefix; anything else is a 404, the
 * same answer as for a file that does not exist. The bytes are copied as they are: a new key under
 * the person's prefix, version = the latest version of the file's line + 1 under the name the line
 * goes by now (a copy saved under another name continues the line of the upload it came from, so
 * restoring that upload makes a new version of the renamed file), `derivedFrom` = the restored
 * version. The row is placed after the last stored message, so the next turn finds the restored copy as the
 * latest version (core/documents/chatFiles.mts reads the stored cards). OFFICE_EDIT_MAX_VERSIONS
 * caps it like an edit.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { collectChatFiles } from '../../core/documents/chatFiles.mts';
import { latestVersionOfLine, lineOf, newestOfLine, officeFilesOf, type ResolvedOfficeFile } from '../../core/documents/officeFileRef.mts';
import { OfficeFileUnavailable, readOwnFile, versionCard, type OfficeStorage } from '../../core/documents/officeFileVersions.mts';
import { LibraryVersionRefused, writeFileVersion } from '../../core/documents/fileVersionWriter.mts';
import { exceeds } from '../../core/documents/ooxml/limits.mts';
import { previewFormatOf } from '../../core/documents/preview/previewSource.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

export interface StoredRow { id?: unknown; [key: string]: unknown }

export interface RestoreDeps {
    /** The conversation's stored rows as the model reads them (tokens kept), or null when the caller may not read it. */
    readMessages(conversationId: string, userId: string): Promise<StoredRow[] | null>;
    /** Put `row` into the conversation after `anchorId` (the last stored message). */
    appendRow(conversationId: string, userId: string, row: StoredRow, context: { anchorId: string | null; messages: StoredRow[] }): Promise<void>;
    storage: OfficeStorage;
    limits: { maxFileBytes: number; maxVersions: number };
}

export interface RestoreResult {
    card: Record<string, unknown>;
    row: StoredRow;
}

const NOT_FOUND = (): Error => new HttpError(404, 'file_not_found', 'File not found');

function anchorOf(messages: readonly StoredRow[]): string | null {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const id = messages[i]?.id;
        if (typeof id === 'string' && id) return id;
    }
    return null;
}

/** The format the copy is stored as: the version's own, else its name's, else the key's. */
function formatOf(file: ResolvedOfficeFile, key: string): string {
    return file.format || previewFormatOf(file.name) || previewFormatOf(key) || 'bin';
}

export async function restoreFileVersion(
    input: { key: string; conversationId: string; userId: string },
    deps: RestoreDeps,
): Promise<RestoreResult> {
    const { key, conversationId, userId } = input;
    const messages = await deps.readMessages(conversationId, userId);
    if (!messages) throw NOT_FOUND();
    const files = officeFilesOf(collectChatFiles(messages, userId, { trusted: true }), userId);
    const source = [...files].reverse().find((f) => f.storageKey === key);
    if (!source) throw NOT_FOUND();
    // The restored copy is the newest version of the source's line, under the name the line goes by now.
    const line = lineOf(source);
    const name = newestOfLine(files, line)?.name ?? source.name;
    const latest = latestVersionOfLine(files, line);
    if (exceeds(latest, deps.limits.maxVersions)) {
        throw new HttpError(409, 'too_many_versions', `"${name}" already has the most versions that are kept for one file in a conversation.`);
    }
    let bytes: Buffer;
    try {
        bytes = await readOwnFile(key, userId, deps.storage, deps.limits.maxFileBytes);
    } catch (err) {
        if (err instanceof OfficeFileUnavailable) throw NOT_FOUND();
        throw err;
    }
    const format = formatOf(source, key);
    // A library file the person may edit gets the restore as its next version in Documents (core/documents/fileVersionWriter.mts);
    // a version Documents refuses (too large, a format it does not keep) is the caller's answer with its own code.
    const stored = await writeFileVersion({
        userId, name, bytes, format, sourceKey: newestOfLine(files, line)?.storageKey ?? key, conversationId, by: 'restore', from: source.version, maxVersions: deps.limits.maxVersions,
    }, deps.storage).catch((err: unknown) => {
        throw err instanceof LibraryVersionRefused ? new HttpError(err.status, err.errorClass, err.message) : err;
    });
    const version = stored.library?.version ?? latest + 1;
    const card = versionCard({ name, version, derivedFrom: { name: source.name, version: source.version }, key: stored.key, url: stored.url, format, bytes, line, library: stored.library });
    const as = name === source.name ? `version ${version}` : `version ${version} of "${name}"`;
    const row: StoredRow = {
        id: randomUUID(),
        role: 'assistant',
        // What the model reads back on a later turn; the chat shows its own words for it (fileRestore).
        content: `Version ${source.version} of "${source.name}" was restored as ${as}.`,
        files: [card],
        fileRestore: { name, from: source.version, version },
        timestamp: new Date().toISOString(),
    };
    await deps.appendRow(conversationId, userId, row, { anchorId: anchorOf(messages), messages });
    return { card, row };
}
