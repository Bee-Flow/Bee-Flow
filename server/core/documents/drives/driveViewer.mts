/**
 * What the file viewer may be handed from a connected drive, and how the bytes are checked on the way.
 *
 *   VIEWER_FORMATS     the extensions the Documents file panel shows, each with the ONE content type it is served as.
 *                      The type comes from this table, never from the drive: a file that claims to be a PDF is served
 *                      as a PDF or not at all.
 *   bytesMatch()       the first bytes of the file must fit its extension (PDF, the OOXML zip, the OLE container of a
 *                      legacy .xls, PNG, JPEG, GIF, WebP; plain text has no NUL byte), so a renamed executable or HTML
 *                      page is refused before a byte reaches the browser.
 *   cappedChunks()     reads a stream and stops with a 413 the moment it passes the size cap, so a drive that reports a
 *                      small size and sends a large body cannot fill memory or the connection.
 *   sealPageToken()    the opaque page token of a listing: the drive's own continuation (a Graph nextLink or a
 *                      Nextcloud offset) sealed with the server's key and bound to one connection and one folder, so a
 *                      token can neither be read, altered nor replayed against another folder.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { createSecretBox } = nodeRequire('../../../utils/secretBox.js') as {
    createSecretBox: (secret: string, salt: string) => { encrypt: (obj: unknown) => string; decrypt: (blob: string) => unknown };
};

export interface ViewerFormat { contentType: string; kind: 'pdf' | 'ooxml' | 'ole' | 'png' | 'jpeg' | 'gif' | 'webp' | 'text' }

export const VIEWER_FORMATS: Readonly<Record<string, ViewerFormat>> = Object.freeze({
    pdf: { contentType: 'application/pdf', kind: 'pdf' },
    docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'ooxml' },
    xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'ooxml' },
    pptx: { contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'ooxml' },
    xls: { contentType: 'application/vnd.ms-excel', kind: 'ole' },
    csv: { contentType: 'text/csv; charset=utf-8', kind: 'text' },
    txt: { contentType: 'text/plain; charset=utf-8', kind: 'text' },
    md: { contentType: 'text/markdown; charset=utf-8', kind: 'text' },
    png: { contentType: 'image/png', kind: 'png' },
    jpg: { contentType: 'image/jpeg', kind: 'jpeg' },
    jpeg: { contentType: 'image/jpeg', kind: 'jpeg' },
    gif: { contentType: 'image/gif', kind: 'gif' },
    webp: { contentType: 'image/webp', kind: 'webp' },
});

/** The lower-case extension of a file name, without the dot ('' for none). */
export function extensionOf(name: string | null | undefined): string {
    const s = String(name || '');
    const dot = s.lastIndexOf('.');
    if (dot <= 0 || dot === s.length - 1) return '';
    return s.slice(dot + 1).toLowerCase();
}

/** The viewer format of a file name, or null when the panel does not show it. */
export function viewerFormatOf(name: string | null | undefined): ViewerFormat | null {
    const ext = extensionOf(name);
    return Object.prototype.hasOwnProperty.call(VIEWER_FORMATS, ext) ? VIEWER_FORMATS[ext] : null;
}

/** How many leading bytes bytesMatch() needs to decide. */
export const SNIFF_BYTES = 4096;

function startsWith(head: Uint8Array, bytes: readonly number[], at = 0): boolean {
    if (head.length < at + bytes.length) return false;
    return bytes.every((b, i) => head[at + i] === b);
}

/** Do the first bytes of a file fit its format? An empty file fits every format. */
export function bytesMatch(format: ViewerFormat, head: Uint8Array): boolean {
    if (head.length === 0) return true;
    switch (format.kind) {
        case 'pdf': return startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]);
        case 'ooxml': return startsWith(head, [0x50, 0x4b, 0x03, 0x04]);
        case 'ole': return startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
        case 'png': return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        case 'jpeg': return startsWith(head, [0xff, 0xd8, 0xff]);
        case 'gif': return startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
        case 'webp': return startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8);
        case 'text': return !head.subarray(0, SNIFF_BYTES).includes(0);
        default: return false;
    }
}

export function tooLarge(maxBytes: number): Error {
    return new HttpError(413, 'drive_file_too_large', `This file is larger than ${Math.round(maxBytes / 1048576)} MB, the most the viewer opens.`);
}

/**
 * The chunks of `source`, stopping with a 413 as soon as more than `maxBytes` arrived (0 = no cap). `onStop` runs
 * when the cap is hit, so the caller can abort the upstream request.
 */
export async function* cappedChunks(source: AsyncIterable<Uint8Array>, maxBytes: number, onStop: () => void = () => {}): AsyncGenerator<Uint8Array> {
    let seen = 0;
    for await (const chunk of source) {
        seen += chunk.length;
        if (maxBytes > 0 && seen > maxBytes) {
            onStop();
            throw tooLarge(maxBytes);
        }
        yield chunk;
    }
}

// ─── Page tokens ─────────────────────────────────────────────────────────

let box: ReturnType<typeof createSecretBox> | null = null;
function pageBox(): ReturnType<typeof createSecretBox> {
    if (!box) {
        const secret = process.env.SESSION_SECRET;
        if (!secret) throw new HttpError(503, 'drive_unavailable', 'Folder listings are not available: the server has no session secret.');
        box = createSecretBox(secret, 'drive-page-token');
    }
    return box;
}

export interface PageState { scope: string; folder: string; next: string | number }

/** An opaque token for the next page of `folder` in `scope` (a connection id, or the picker of one person). */
export function sealPageToken(state: PageState): string {
    return pageBox().encrypt({ s: state.scope, f: state.folder, n: state.next });
}

/** The continuation inside a token, or a 400 when the token is not one of ours for this scope and folder. */
export function openPageToken(token: string, scope: string, folder: string): string | number {
    const opened = typeof token === 'string' && token.length <= 8192 ? pageBox().decrypt(token) as { s?: unknown; f?: unknown; n?: unknown } | null : null;
    if (!opened || opened.s !== scope || opened.f !== folder || (typeof opened.n !== 'string' && typeof opened.n !== 'number')) {
        throw new HttpError(400, 'drive_page_invalid', 'That page token does not belong to this folder. Start the listing again.');
    }
    return opened.n;
}

/** Test hook: forget the derived key (a test that changes SESSION_SECRET). */
export function _resetPageBoxForTests(): void {
    box = null;
}
