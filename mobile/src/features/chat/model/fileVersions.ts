/**
 * The versions of a person's file in a chat, as its messages carry them: the web's own rules (mirror/fileVersions.ts).
 * What the phone adds is where a version downloads from.
 */

import { libraryVersionOfKey, storageFileUrl, type FileVersion } from '../mirror/fileVersions';

export {
    attachmentKey, cardVersion, fileVersionsOf, isPreviewableName, isRestorable, libraryVersionOfKey, storageFileUrl, storageKeyOfUrl, type FileVersion,
} from '../mirror/fileVersions';

/**
 * Where one version downloads from: a Documents file's version by its document's own route (never the storage proxy),
 * any other by its stored-file address under the name it is saved as.
 */
export function versionDownloadPath({ key }: Pick<FileVersion, 'key'>, saveAs: string): string {
    const library = libraryVersionOfKey(key);
    if (library) return `/api/studio-documents/${encodeURIComponent(library.documentId)}/file/download?${new URLSearchParams({ version: String(library.version) }).toString()}`;
    return `${storageFileUrl(key)}?${new URLSearchParams({ name: saveAs }).toString()}`;
}
