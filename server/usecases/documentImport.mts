/**
 * A Word or PDF file as a new page of the person's own: the explicit "turn into a text" of a library file
 * (usecases/files/libraryFileActs.mts convertToPage); an upload keeps the file instead. The file is read and
 * measured in the document parse worker (core/documents/filePage.mts): a Word
 * file keeps its headings, lists, tables and pictures; a PDF gives its text as
 * headings, paragraphs and lists. When the pictures do not fit, the text comes
 * in without them and the answer says so.
 */

import { createRequire } from 'node:module';
import type { FilePage } from '../core/documents/filePage.mts';

const nodeRequire = createRequire(import.meta.url);

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_MIME = 'application/pdf';

type Doc = { id: string; name: string };
export interface DocumentImportDeps {
    parse: (buffer: Buffer, mimeType: string, filename: string, limits: { maxBytes: number }) => Promise<FilePage>;
    create: (input: Record<string, unknown>) => Promise<Doc>;
    maxBytes: number;
}

const realDeps = (): DocumentImportDeps => ({
    parse: nodeRequire('../core/documents/documentParser').parseAsPage,
    create: nodeRequire('../stores/documentStore').createDocument,
    maxBytes: nodeRequire('../stores/documentStore').MAX_HTML_BYTES,
});

export class UnreadableFileError extends Error {}

/** The file's name without its extension, as the page is called. */
export function pageNameOf(filename: string): string {
    const dot = filename.lastIndexOf('.');
    return (dot > 0 ? filename.slice(0, dot) : filename).trim().slice(0, 200);
}

export async function importAsPage(
    { userId, folderId, name, file, settings }: { userId: string; folderId?: string | null; name?: string; file: { buffer: Buffer; mimetype: string; originalname: string }; settings?: Record<string, unknown> },
    deps: DocumentImportDeps = realDeps(),
): Promise<{ document: Doc; picturesLeftOut: boolean }> {
    const page = await deps.parse(file.buffer, file.mimetype, file.originalname, { maxBytes: deps.maxBytes });
    if ('problem' in page) {
        if (page.problem === 'unreadable') throw new UnreadableFileError('This file has no text that could be read.');
        throw Object.assign(new Error('This file is too long to be one page. Split it and bring the parts in separately.'), { status: 413, errorClass: 'document_too_large' });
    }
    const document = await deps.create({
        userId, name: pageNameOf(name || file.originalname) || file.originalname, docType: 'page', kind: 'document', visibility: 'private', bodyHtml: page.html, ...(folderId ? { folderId } : {}),
        ...(settings ? { settings } : {}),
    });
    return { document, picturesLeftOut: page.picturesLeftOut };
}
