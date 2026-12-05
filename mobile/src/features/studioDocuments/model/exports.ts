/**
 * What a library row downloads as (the web overview's rowMenu exportOf): a
 * text as Word, a sheet as Excel, a presentation as PowerPoint, a designed
 * document as PDF. A template, a reusable section and a notebook have no
 * download; a file downloads as itself (fileDownload).
 */

import type { StudioDocumentRow } from './types';
import type { ExportFormat } from '../api/endpoints';

export function exportOf(row: Pick<StudioDocumentRow, 'kind' | 'docType'>): ExportFormat | null {
    if (row.kind === 'template' || row.kind === 'section') return null;
    switch (row.docType) {
        case 'notebook':
        case 'file':
            return null;
        case 'page':
            return 'docx';
        case 'spreadsheet':
            return 'xlsx';
        case 'presentation':
            return 'pptx';
        default:
            return 'pdf';
    }
}

/** stores/document/libraryFileFormats.mts FORMATS: the type each kept format is served with. */
const MIME: Record<string, string> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    docm: 'application/vnd.ms-word.document.macroEnabled.12',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
    pdf: 'application/pdf',
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
};

/** The name and type a file's bytes are handed on with: its own name, with its format's ending. */
export function fileDownload(name: string, format: string): { fileName: string; mimeType: string } {
    const ending = format === 'jpeg' ? ['.jpeg', '.jpg'] : [`.${format}`];
    const lower = name.toLowerCase();
    const base = name.trim() || 'file';
    const fileName = !format || ending.some((e) => lower.endsWith(e)) ? base : `${base}.${format}`;
    return { fileName, mimeType: Object.hasOwn(MIME, format) ? MIME[format]! : 'application/octet-stream' };
}

/** A Word or PDF file can be made into a page to type in (the file stays as it is). */
export const canConvert = (format: string): boolean => ['docx', 'docm', 'pdf'].includes(format);
