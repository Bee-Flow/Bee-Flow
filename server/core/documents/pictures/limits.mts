/**
 * How large a designed document and its pictures may be. Read from the environment on every call (cheap), so a test
 * or an operator's change applies without a restart of this module.
 *
 *   DOCUMENT_MAX_BODY_KB      markup of the body (pictures are stored apart and do not count); 0 = unlimited
 *   DOCUMENT_MAX_PICTURES     different pictures one document places; 0 = unlimited
 *   DOCUMENT_PICTURE_MAX_KB   one picture after it is fitted for print; 0 = unlimited
 *   DOCUMENT_PICTURE_DPI      print resolution a picture is fitted to (72-1200)
 */

import { envInt } from '../../../utils/envNumber.mts';

export interface PictureLimits {
    /** Bytes of body markup; Infinity when unlimited. */
    bodyBytes: number;
    /** Different pictures one document places; Infinity when unlimited. */
    pictures: number;
    /** Bytes of one fitted picture; Infinity when unlimited. */
    pictureBytes: number;
    /** Pixels per inch a picture is fitted to at its printed width. */
    dpi: number;
}

export const DEFAULT_BODY_KB = 512;
export const DEFAULT_MAX_PICTURES = 40;
export const DEFAULT_PICTURE_KB = 4096;
export const DEFAULT_DPI = 300;

/** Width of the text column of the base page (A4, 16 mm side margins: services/documentCompose.js). */
export const CONTENT_WIDTH_MM = 178;

const unlimitedWhenZero = (n: number): number => (n === 0 ? Infinity : n);

export function documentPictureLimits(): PictureLimits {
    return {
        bodyBytes: unlimitedWhenZero(envInt('DOCUMENT_MAX_BODY_KB', DEFAULT_BODY_KB, { min: 0 }) * 1024),
        pictures: unlimitedWhenZero(envInt('DOCUMENT_MAX_PICTURES', DEFAULT_MAX_PICTURES, { min: 0 })),
        pictureBytes: unlimitedWhenZero(envInt('DOCUMENT_PICTURE_MAX_KB', DEFAULT_PICTURE_KB, { min: 0 }) * 1024),
        dpi: envInt('DOCUMENT_PICTURE_DPI', DEFAULT_DPI, { min: 72, max: 1200 }),
    };
}

/** Pixels a picture needs to print `mm` wide at `dpi`. */
export function pixelsFor(mm: number, dpi: number): number {
    return Math.max(1, Math.round((mm / 25.4) * dpi));
}

/** A byte count for a person or the model: "512 KB", "3.2 MB". */
export function sizeText(bytes: number): string {
    if (!Number.isFinite(bytes)) return 'unlimited';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
