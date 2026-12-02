/**
 * Where the Download of a file card goes.
 *
 * A file the chat built (a Word document, a workbook, a deck) has a copy in Documents (`documentId`), and the person
 * changes that copy afterwards. Download then asks the server for the document as it currently stands, or for the file as built
 * while the document is unchanged (`builtVersion`, a fingerprint taken when the file was built): the server decides,
 * and falls back to the stored file when the document is gone. A card without a copy, and a card saved before copies
 * existed, keeps the address of the stored file.
 */
const STORAGE_FILE = '/api/storage/file/';

export interface DownloadableFile {
    url?: string;
    name?: string;
    documentId?: string;
    builtVersion?: string;
}

/** The storage key behind a stored-file address (`/api/storage/file/<encoded key>`), or '' for any other address. */
function storageKeyOf(url: string): string {
    if (!url.startsWith(STORAGE_FILE)) return '';
    try {
        return url.slice(STORAGE_FILE.length).split('?')[0].split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

/** The path (starting with /api/) a card's Download link points at, or undefined when the card has no file. */
export function chatFileDownloadPath(file: DownloadableFile): string | undefined {
    if (!file.url) return undefined;
    const key = file.documentId ? storageKeyOf(file.url) : '';
    if (!key) return file.url;
    const query = new URLSearchParams({ file: key });
    if (file.name) query.set('name', file.name);
    if (file.builtVersion) query.set('built', file.builtVersion);
    return `/api/studio-documents/${encodeURIComponent(file.documentId as string)}/chat-file?${query.toString()}`;
}
