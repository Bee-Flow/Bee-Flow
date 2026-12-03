/**
 * A picked file becomes an ATTACHMENT here, and nowhere else.
 *
 * Three call sites hand this module a list of `File`s — the hidden file input,
 * a drop on the composer, and a paste — and all three want the same record
 * back: name, mime type, byte size, and the content as a data URL the send can
 * carry. Images go through `resizeImageForUpload` first, so a phone photo does
 * not arrive as eight megabytes of JPEG; a resize that fails falls back to the
 * original rather than dropping the file.
 *
 * The size cap is enforced here for the same reason: it is a property of "what
 * may be attached", not of the button that happened to be clicked.
 */
import { resizeImageForUpload, readAsDataUrl } from '@/utils/imageResize';

export interface Attachment {
    name: string;
    type: string;
    size: number;
    content: string;
}

/**
 * Raw size cap per file. The file travels as base64 (4/3 of its size) inside
 * the JSON turn body, which the server accepts up to 20 MB: 14.5 MB raw is
 * about 19.3 MB on the wire, with room for the message and history.
 */
export const MAX_ATTACHMENT_BYTES = Math.floor(14.5 * 1024 * 1024);

/** The cap as the number a person reads in a notice ("14.5 MB"). */
export const MAX_ATTACHMENT_MB = '14.5';

/**
 * What ALL files of one message may weigh on the wire together: the server
 * takes a turn of up to 20 MB, and the message and history need some room.
 * Each file under its own cap could still add up to a refused turn, which the
 * person only learnt after sending, with every file gone from the composer.
 */
export const MAX_TURN_ATTACHMENT_CHARS = 19 * 1024 * 1024;

/** The total as raw megabytes a person reads in a notice (base64 is 4/3 of the file). */
export const MAX_TURN_ATTACHMENT_MB = '14';

/** What an attachment weighs on the wire. */
export const encodedSize = (a: { content?: string }): number => a.content?.length ?? 0;

const READABLE_MIME_PREFIXES = ['image/', 'text/'];
const READABLE_MIMES = new Set([
    'application/pdf', 'application/json', 'application/xml', 'application/csv',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel', 'application/vnd.oasis.opendocument.spreadsheet',
]);
const READABLE_EXTENSIONS = new Set([
    'pdf', 'docx', 'docm', 'dotx', 'dotm', 'odt', 'pptx', 'pptm', 'ppsx', 'potx', 'odp', 'xlsx', 'xlsm', 'xltx', 'xltm', 'xlsb', 'xls', 'ods', 'csv', 'tsv', 'txt', 'md', 'markdown', 'json', 'log', 'yml', 'yaml',
    'xml', 'html', 'htm', 'rtf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic', 'heif',
    'step', 'stp', 'p21', 'dxf', 'iges', 'igs',
]);

/**
 * Whether the chat can read what is in this file (the server's readers:
 * documents, spreadsheets, text, images, drawings). Anything else is still
 * attached, but the person is told the AI will not see inside it.
 */
export function chatCanRead(file: { name: string; type?: string }): boolean {
    const type = (file.type || '').toLowerCase();
    if (READABLE_MIME_PREFIXES.some(p => type.startsWith(p)) || READABLE_MIMES.has(type)) return true;
    const dot = file.name.lastIndexOf('.');
    return dot !== -1 && READABLE_EXTENSIONS.has(file.name.slice(dot + 1).toLowerCase());
}

/** What the caller is told about files it did not get (or got with a caveat). */
export interface BuildAttachmentsOptions {
    /** Characters the composer's files already weigh (encodedSize summed). */
    alreadyUsed?: number;
    /** A file that would push the message over MAX_TURN_ATTACHMENT_CHARS; it is skipped. */
    onOverTotal?: (file: File) => void;
    /** A file the chat cannot read; it is still attached. */
    onUnreadable?: (file: File) => void;
}

/**
 * Turn a list of File objects into attachment records, skipping anything over
 * the size cap. Returns a (possibly empty) array; `onTooLarge` is told about
 * every skipped file so the caller can say so, instead of the file vanishing.
 */
export async function buildAttachments(files: Iterable<File>, onTooLarge?: (file: File) => void, options: BuildAttachmentsOptions = {}): Promise<Attachment[]> {
    const newAttachments: Attachment[] = [];
    let used = options.alreadyUsed ?? 0;

    for (const file of files) {
        if (file.size > MAX_ATTACHMENT_BYTES) {
            onTooLarge?.(file);
            continue;
        }

        let content: string;
        let finalType = file.type || 'application/octet-stream';
        let finalSize = file.size;

        if (file.type && file.type.startsWith('image/')) {
            try {
                const resized = await resizeImageForUpload(file);
                content = resized.dataUrl;
                finalType = resized.mimeType;
                finalSize = resized.resizedSize;
            } catch (err) {
                console.warn(`Image resize failed for ${file.name}, using original:`, err);
                content = await readAsDataUrl(file);
            }
        } else {
            content = await readAsDataUrl(file);
        }

        if (used + content.length > MAX_TURN_ATTACHMENT_CHARS) {
            options.onOverTotal?.(file);
            continue;
        }
        used += content.length;
        if (!chatCanRead({ name: file.name, type: finalType })) options.onUnreadable?.(file);

        newAttachments.push({
            name: file.name,
            type: finalType,
            size: finalSize,
            content,
        });
    }

    return newAttachments;
}

/** Bytes as something a person reads without counting zeroes. */
export function formatFileSize(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}
