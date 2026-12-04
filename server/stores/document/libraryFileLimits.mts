/**
 * The settings of files in the Documents library. Each is read when it is used, so a test or an operator change
 * takes effect without a restart; 0 means unlimited.
 *
 *   DOCUMENTS_FILE_MAX_MB          50     largest file that can be added to Documents (an upload, a file saved from a chat),
 *                                         and largest version stored of one (a change in a chat, a restore)
 *   DOCUMENTS_FILE_MAX_PER_USER    10000  library files one person may own
 *   DOCUMENTS_FILE_SEARCH_WINDOW   1000   under encryption the names of files are sealed: a name search opens the
 *                                         names of this many of the reader's newest files and matches those; a
 *                                         list sorted by name opens this many of its newest files to sort them
 *
 * Versions per file follow the chat's own cap, OFFICE_EDIT_MAX_VERSIONS: a file is one version line wherever it is
 * changed, so the caller passes the chat's limit (core/documents/ooxml/limits.mts officeEditLimits) where a version is
 * written.
 */
import { envInt } from '../../utils/envNumber.mts';
import { LIBRARY_FILE_FORMATS, MACRO_FORMATS, MACRO_REFUSAL } from './libraryFileFormats.mts';

const MIB = 1024 * 1024;

export const LIBRARY_FILE_DEFAULTS = Object.freeze({ maxMb: 50, maxPerUser: 10_000, searchWindow: 1000 });

export interface LibraryFileLimits {
    /** Bytes of one file (0 = unlimited). */
    maxBytes: number;
    /** Files one person owns (0 = unlimited). */
    maxPerUser: number;
    /** Sealed names opened for one name search (0 = every one). */
    searchWindow: number;
}

export function libraryFileLimits(): LibraryFileLimits {
    const d = LIBRARY_FILE_DEFAULTS;
    const atLeastZero = { min: 0 };
    return {
        maxBytes: envInt('DOCUMENTS_FILE_MAX_MB', d.maxMb, atLeastZero) * MIB,
        maxPerUser: envInt('DOCUMENTS_FILE_MAX_PER_USER', d.maxPerUser, atLeastZero),
        searchWindow: envInt('DOCUMENTS_FILE_SEARCH_WINDOW', d.searchWindow, atLeastZero),
    };
}

type Failure = (message: string, status?: number, errorClass?: string) => Error;

/**
 * One version's bytes as Documents keeps them, whichever way they come in (a file added, a new version, a restore):
 * a format the library keeps and without macros, not empty, and no larger than DOCUMENTS_FILE_MAX_MB.
 */
export function checkLibraryVersion(failure: Failure, version: { bytes: Buffer; format: string }): void {
    if (MACRO_FORMATS.includes(version.format)) throw failure(MACRO_REFUSAL.message, MACRO_REFUSAL.status, MACRO_REFUSAL.code);
    if (!LIBRARY_FILE_FORMATS.includes(version.format)) throw failure('Documents keeps Word, Excel, PowerPoint and PDF files and pictures.', 415, 'file_type_unsupported');
    if (!version.bytes.length) throw failure('This file is empty.', 422, 'file_empty');
    const { maxBytes } = libraryFileLimits();
    if (maxBytes > 0 && version.bytes.length > maxBytes) throw failure('This file is larger than Documents keeps.', 413, 'file_too_large');
}
