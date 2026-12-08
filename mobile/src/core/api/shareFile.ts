/**
 * Handing a file to the rest of the phone.
 *
 * Two rules behind everything in this file:
 *
 * 1. NEVER hand an api path to Linking. Every document endpoint on this server
 *    is behind the session cookie, and an external browser (or a PDF viewer
 *    opening a https:// url) has a different cookie jar — it would be sent to
 *    the login page and the person would conclude the file was gone. So the
 *    bytes are fetched on the app's own session by downloadFile.ts, written
 *    to the session's exports folder, shared from disk and then deleted.
 *
 * 2. Do not pretend to render a PDF. This app has no WebView and no PDF
 *    engine, and a blank grey box with the word "preview" on it is worse than
 *    an honest "Open with…" that hands the file to something that can.
 */

import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { downloadToCache, safeFileName } from './downloadFile';
import { sessionExportFile, shareThenDelete } from './sessionCache';

/**
 * Download a server file and open the Android share sheet on it, which is
 * where "open with", "save to Drive" and "send" all live.
 *
 * `method: 'POST'` is for a file the server renders on request (a webpage's
 * PDF export) rather than one it already has; such a route takes no body.
 *
 * The download goes to the session's exports folder and is deleted once the
 * share sheet is done with it (sessionCache.ts); the uri it was shared from is
 * returned. The rendered-document routes answer 404 with a real explanation
 * ("It may have expired"), which the thrown error carries verbatim.
 */
export async function shareServerFile(
    path: string,
    fileName: string,
    mimeType = 'application/octet-stream',
    options: { method?: 'GET' | 'POST' } = {},
): Promise<string> {
    const { uri } = await downloadToCache(path, fileName, { method: options.method, asExport: true });
    await shareThenDelete(new File(uri), async (shared) => {
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(shared, { mimeType, dialogTitle: fileName, UTI: mimeType });
    });
    return uri;
}

/**
 * Share text the app already has — a source's extracted content, a document's
 * reassembled chunks — as a real file rather than as a clipboard blob, so it
 * can land in Drive or an email like anything else. The file is deleted once
 * shared.
 */
export async function shareText(text: string, fileName: string): Promise<void> {
    const name = /\.[a-z0-9]{1,5}$/i.test(fileName) ? fileName : `${fileName}.txt`;
    const file = sessionExportFile(safeFileName(name, 'document'));
    file.write(text);
    await shareThenDelete(file, async (uri) => {
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'text/plain', dialogTitle: name });
    });
}

/** Hand a file that is already on the phone (a rendition made by the server, say) to the Android share sheet. */
export async function shareLocalFile(uri: string, fileName: string, mimeType: string): Promise<void> {
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType, dialogTitle: fileName, UTI: mimeType });
}
