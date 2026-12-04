/**
 * The settings of files in the Documents library. Each is read when it is used, so a test or an operator change
 * takes effect without a restart; 0 means unlimited.
 *
 *   DOCUMENTS_FILE_MAX_MB          50     largest file that can be added to Documents (an upload, a file saved from a chat)
 *   DOCUMENTS_FILE_MAX_PER_USER    10000  library files one person may own
 *   DOCUMENTS_FILE_SEARCH_WINDOW   1000   under encryption the names of files are sealed: a name search opens the
 *                                         names of this many of the reader's newest files and matches those
 *
 * Versions per file follow the chat's own cap, OFFICE_EDIT_MAX_VERSIONS: a file is one version line wherever it is
 * changed, so the caller passes the chat's limit (core/documents/ooxml/limits.mts officeEditLimits) where a version is
 * written.
 */
import { envInt } from '../../utils/envNumber.mts';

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
