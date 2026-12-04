/**
 * A file attached in a chat that is a file the person already keeps in Documents: the same bytes as one of the
 * versions of one of their own library files. Its kept attachment names that file (`library: { documentId }`), so the
 * Documents overview folds the chat's copy under it instead of counting another copy of the same file.
 *
 *   markLibraryTwins({ userId, incoming, persisted }, deps?)
 *
 * Only an attachment whose original was kept (a storage key) and whose kind Documents keeps is looked up; the bytes
 * are those the person sent in this turn. The comparison is the library's own (stores/document/libraryFileReads.mts
 * sameFileOf): nothing about the bytes is stored. A lookup that fails leaves the attachment as it is.
 */
import { createRequire } from 'node:module';
import { libraryFormatOf } from '../../stores/document/libraryFileFormats.mts';

const nodeRequire = createRequire(import.meta.url);

export interface TwinDeps { sameFileOf(userId: string, bytes: Buffer, format: string): Promise<string | null> }

interface Incoming { name?: unknown; type?: unknown; content?: unknown }
type Persisted = Record<string, unknown>;

const realDeps = (): TwinDeps => (nodeRequire('../../stores/documentStore.js') as { libraryFiles: TwinDeps }).libraryFiles;

/** The bytes of a data: URL (or bare base64) the client sent. */
function bytesOf(content: unknown): Buffer | null {
    if (typeof content !== 'string' || !content) return null;
    const comma = content.indexOf(',');
    const bytes = Buffer.from(content.startsWith('data:') ? content.slice(comma + 1) : content, 'base64');
    return bytes.length ? bytes : null;
}

async function twinOf(userId: string, kept: Persisted, incoming: readonly Incoming[], deps: TwinDeps): Promise<string | null> {
    if (typeof kept.storageKey !== 'string' || !kept.storageKey) return null;
    const format = libraryFormatOf(kept.name, kept.type);
    const sent = incoming.find((a) => a.name === kept.name);
    const bytes = sent ? bytesOf(sent.content) : null;
    return format && bytes ? deps.sameFileOf(userId, bytes, format) : null;
}

export async function markLibraryTwins(
    input: { userId: string; incoming: readonly Incoming[]; persisted: Persisted[] },
    deps: TwinDeps = realDeps(),
): Promise<void> {
    for (const kept of input.persisted) {
        try {
            const documentId = await twinOf(input.userId, kept, input.incoming, deps);
            if (documentId) kept.library = { documentId };
        } catch (err) {
            (nodeRequire('../../utils/bestEffort.js') as { bestEffort: (label: string, e: unknown) => void }).bestEffort('usecases/files/attachmentLibraryTwin', err);
        }
    }
}
