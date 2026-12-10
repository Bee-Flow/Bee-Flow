import { createRequire } from 'node:module';
import { writeFileVersion } from '../core/documents/fileVersionWriter.mts';
import { parseLibraryFileKey } from '../core/documents/libraryFileSource.mts';
import { lineOf, officeFilesOf } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, OfficeFileUnavailable, versionCard, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import type { BuilderCtx } from './builtFileGuard.mts';
import { keepTurnVersion, replaceTurnFile, turnVersionOf } from './officeTurnVersion.mts';

const nodeRequire = createRequire(import.meta.url);
interface Built { buffer: Buffer; filename: string; summary?: string; warnings?: string[] }
export type BlankDelivery = (built: Built) => Promise<Record<string, unknown>>;

/** When the chat starts on a new file, its first generated content is a version of that file. */
export function blankDelivery(
    format: string, args: Record<string, unknown>, ctx: BuilderCtx & { conversationId?: string | null; incognito?: boolean },
    storage?: OfficeStorage,
): BlankDelivery | undefined {
    const { userId, officeFiles } = ctx;
    if (!userId || !officeFiles?.isBlankKey || ctx.incognito || args.newFile === true || args.nextcloudPath || args.oneDrivePath) return undefined;
    const known = filesOfTurn(ctx.chatFiles, officeFiles, userId);
    const candidates = officeFilesOf(known, userId).filter((file) => {
        const key = parseLibraryFileKey(file.storageKey);
        return key?.extension === format && officeFiles.isBlankKey?.(key.documentId, file.storageKey);
    });
    const [file] = candidates;
    if (!file || candidates.length !== 1) return undefined;
    const line = lineOf(file);
    return (built) => officeFiles.serialise(line, async () => {
        if (turnVersionOf(officeFiles, line)) {
            return { error: 'This file already has content. Use office_edit on the latest version to keep its changes.' };
        }
        try {
            const written = await writeFileVersion({
                userId, name: built.filename, bytes: built.buffer, format, sourceKey: file.storageKey,
                conversationId: ctx.conversationId ?? null, by: 'edit', maxVersions: 0, libraryOnly: true,
            }, storage ?? nodeRequire('../stores/storageStore'));
            if (!written.library) return { error: 'The file could not be saved in Documents.' };
            const name = written.name || file.name;
            const { version } = written.library;
            const derivedFrom = { name: file.name, version: file.version };
            const card = versionCard({ name, version, derivedFrom, key: written.key, url: written.url, format, bytes: built.buffer, line, library: written.library });
            keepTurnVersion(officeFiles, { line, name, version, derivedFrom, changed: [], summary: '', url: written.url, library: written.library });
            replaceTurnFile(officeFiles, card, line, known, userId);
            return { success: true, filename: name, version, file: card, warnings: built.warnings ?? [],
                message: `Filled "${name}" in Documents as version ${version}.${built.summary ? ` Contains: ${built.summary}.` : ''} Refer to the file card. Apply subsequent changes with office_edit.` };
        } catch (error) {
            if (error instanceof OfficeFileUnavailable) return { error: error.message };
            throw error;
        }
    });
}
