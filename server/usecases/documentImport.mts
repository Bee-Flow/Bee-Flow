/**
 * A Word or PDF file as a new page: the conversion a notebook's "Import a file"
 * uses (core/documents/documentParser), stored as a page of the person's own.
 *
 * A Word file keeps its headings, lists, tables and pictures (HTML); a PDF
 * gives its text, as paragraphs. A page embeds its pictures and has a size cap:
 * when they do not fit, the text comes in without them and the answer says so.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_MIME = 'application/pdf';

type Doc = { id: string; name: string };
export interface DocumentImportDeps {
    parse: (buffer: Buffer, mimeType: string, filename: string, options: { returnHtml: boolean }) => Promise<string>;
    create: (input: Record<string, unknown>) => Promise<Doc>;
    maxBytes: number;
}

const realDeps = (): DocumentImportDeps => ({
    parse: nodeRequire('../core/documents/documentParser').parseDocument,
    create: nodeRequire('../stores/documentStore').createDocument,
    maxBytes: nodeRequire('../stores/documentStore').MAX_HTML_BYTES,
});

export class UnreadableFileError extends Error {}

const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The parser reports a file it could not read as text: "[PDF: name — …]". */
const isParserNotice = (text: string, filename: string): boolean =>
    ['Document', 'PDF'].some((kind) => text.startsWith(`[${kind}: ${filename}`)) && text.trimEnd().endsWith(']');

/** Plain text as paragraphs: a blank line starts a new one. */
function paragraphsOf(text: string): string {
    const blocks = text.split('\n').reduce<string[][]>((all, line) => {
        if (!line.trim()) all.push([]);
        else all[all.length - 1].push(line.trim());
        return all;
    }, [[]]);
    return blocks.filter((b) => b.length).map((b) => `<p>${b.map(escapeHtml).join('<br>')}</p>`).join('');
}

function withoutPictures(html: string): string {
    const $ = nodeRequire('cheerio').load(html, null, false);
    $('img').remove();
    return $.html();
}

/** The file's name without its extension, as the page is called. */
export function pageNameOf(filename: string): string {
    const dot = filename.lastIndexOf('.');
    return (dot > 0 ? filename.slice(0, dot) : filename).trim().slice(0, 200);
}

export async function importAsPage(
    { userId, folderId, name, file }: { userId: string; folderId?: string | null; name?: string; file: { buffer: Buffer; mimetype: string; originalname: string } },
    deps: DocumentImportDeps = realDeps(),
): Promise<{ document: Doc; picturesLeftOut: boolean }> {
    const text = await deps.parse(file.buffer, file.mimetype, file.originalname, { returnHtml: true });
    if (!text.trim() || isParserNotice(text, file.originalname)) throw new UnreadableFileError('This file has no text that could be read.');
    let bodyHtml = file.mimetype === DOCX_MIME ? text : paragraphsOf(text);
    let picturesLeftOut = false;
    if (Buffer.byteLength(bodyHtml, 'utf8') > deps.maxBytes && bodyHtml.includes('<img')) {
        bodyHtml = withoutPictures(bodyHtml);
        picturesLeftOut = true;
    }
    const document = await deps.create({
        userId, name: pageNameOf(name || file.originalname) || file.originalname, docType: 'page', kind: 'document', visibility: 'private', bodyHtml, ...(folderId ? { folderId } : {}),
    });
    return { document, picturesLeftOut };
}
