/**
 * Where the bytes of a library file live in object storage, and how a key is read back.
 *
 *   users/<owner>/library/<documentId>/v<version>-<random>.<ext>
 *
 * Under the owner's own prefix, so an account erasure (projects/accountContentErasure.js) takes them along with the
 * rest of the person's objects. The key names no file: the file's name is sealed with the document
 * (./libraryFiles.mts), and a key travels in chat cards and preview requests. The extension stays: the preview route
 * and the Office tools tell a format by it. The storage proxy does not serve this part of a prefix
 * (routes/storageProxy.js); the one door is the document's own route, behind the document's access check.
 */
import { randomUUID } from 'node:crypto';

const LIBRARY = 'library';

/** A segment that is safe inside a key: letters, digits, `-`, `_` and `.`, at most 128 characters, never `.` or `..`. */
function isPlainSegment(s: string | undefined): s is string {
    if (!s || s.length > 128 || s === '.' || s === '..') return false;
    for (const c of s) {
        const ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '-' || c === '_' || c === '.';
        if (!ok) return false;
    }
    return true;
}

/** A file extension as it may end a key ("docx", "png"); `bin` for anything else. */
export function keyExtension(format: string): string {
    const lower = String(format || '').toLowerCase();
    return lower.length > 0 && lower.length <= 8 && [...lower].every((c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) ? lower : 'bin';
}

/** A new key for version `version` of a library file. */
export function libraryFileKey(ownerId: string, documentId: string, version: number, format: string): string {
    if (!isPlainSegment(ownerId) || !isPlainSegment(documentId)) throw new Error('library file: owner and document ids must be plain segments');
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('library file: the version is a whole number from 1');
    return `users/${ownerId}/${LIBRARY}/${documentId}/v${version}-${randomUUID()}.${keyExtension(format)}`;
}

/** The prefix under which every version of one library file is kept. */
export function libraryFilePrefix(ownerId: string, documentId: string): string {
    if (!isPlainSegment(ownerId) || !isPlainSegment(documentId)) throw new Error('library file: owner and document ids must be plain segments');
    return `users/${ownerId}/${LIBRARY}/${documentId}/`;
}

export interface LibraryFileKey { ownerId: string; documentId: string; version: number; extension: string }

/** `v<version>-<random>.<ext>`, the last part of a key: its version and extension, or null. */
function lastPart(last: string | undefined): { version: number; extension: string } | null {
    if (!last || !last.startsWith('v')) return null;
    const dot = last.lastIndexOf('.');
    const dash = last.indexOf('-');
    if (dot < 0 || dash < 2 || dash > dot) return null;
    const version = Number(last.slice(1, dash));
    const random = last.slice(dash + 1, dot);
    const extension = last.slice(dot + 1);
    const ok = Number.isSafeInteger(version) && version >= 1 && isPlainSegment(random) && !random.includes('.') && keyExtension(extension) === extension;
    return ok ? { version, extension } : null;
}

/** The parts of a library file key, or null for any other key (or one of another shape). */
export function parseLibraryFileKey(key: unknown): LibraryFileKey | null {
    if (typeof key !== 'string' || key.length > 1024) return null;
    const parts = key.split('/');
    if (parts.length !== 5 || parts[0] !== 'users' || parts[2] !== LIBRARY) return null;
    const [, ownerId, , documentId, last] = parts;
    const tail = lastPart(last);
    if (!isPlainSegment(ownerId) || !isPlainSegment(documentId) || !tail) return null;
    return { ownerId, documentId, ...tail };
}

/** Whether a storage key is a version of a library file (whoever owns it: access is the document's, checked on read). */
export const isLibraryFileKey = (key: unknown): key is string => parseLibraryFileKey(key) !== null;

/** Whether a key sits in the library part of someone's prefix, whatever its shape (the storage proxy refuses those). */
export function inLibraryPrefix(key: unknown): boolean {
    if (typeof key !== 'string') return false;
    const parts = key.split('/');
    return parts[0] === 'users' && parts[2] === LIBRARY;
}

/** The address a library file version is downloaded from (the document's own route). */
export function libraryFileUrl(documentId: string, version: number): string {
    return `/api/studio-documents/${encodeURIComponent(documentId)}/file/download?version=${version}`;
}
