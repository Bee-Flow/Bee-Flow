/**
 * How a PDF of the conversation is changed beyond its properties, stated as the way to do it. A PDF made from a
 * designed document (by this chat, or by the chat it was saved to Documents from) is changed in that document and
 * rendered again, which is its next version. Another PDF:
 * a number, date, name or line first with office_edit replace_text, in place (core/documents/pdfText.mts); when that
 * is refused, or for more, some of its pages are made again as a designed document and office_edit replace_pages puts
 * them in, as the PDF's next version with its other pages untouched (core/documents/pdfPages.mts); a new look for all
 * of it is a rebuild with create_document from it. Used by the files list (./chatFilesPrompt.mts) and the
 * selection block (usecases/ai/directChat/fileSelection.mts); the office_edit description points to the files list.
 *
 *   pdfChangePath(name, documentId?)   one sentence for one PDF
 *   documentOfPdf(files, name)         the designed document a PDF of the chat was made from
 */
import type { ChatFile } from './chatFiles.mts';

const WHEN = 'Do it when asked, without asking for confirmation first.';

/** The sentence for one PDF; `documentId` when this chat made it from that designed document. */
export function pdfChangePath(name: string, documentId?: string | null): string {
    const what = `To change "${name}" (its look, text, pictures, where things stand)`;
    // Its text is drawn glyph by glyph, so replace_text cannot change it, and a rebuild would be a second PDF.
    if (documentId) return `${what}: it was made from document ${documentId}; document_read it, document_edit, then document_download "pdf": that is its next version (not office_edit, not a new document). ${WHEN}`;
    const text = `To change a number, date, name or line of "${name}": office_edit replace_text {find, replace} first, find exactly as the page shows it (page, or all:true, when it is there more than once): `
        + 'it changes that text in place as the next version, logos, fonts and layout untouched.';
    const pages = `${text} When replace_text is refused, or to change more of some pages (what they say, how they look): make only those pages as a designed document (create_document useHouseStyle:false, document_write), `
        + `then office_edit replace_pages {pages:[n], source:{documentId}}: the next version of "${name}", its other pages untouched, no separate PDF (no document_download of that document). `
        + 'Those pages look as they did (their logos via extract_file_images, colours, fonts, layout); only what was asked changes.';
    return `${pages} A new look for all of it: create_document {basedOn: "${name}"}, then document_download "pdf". ${WHEN}`;
}

/** The designed document a PDF of the conversation was made from (its newest version that says so), or null. */
export function documentOfPdf(files: readonly ChatFile[], name: string): string | null {
    const wanted = name.toLowerCase();
    for (let i = files.length - 1; i >= 0; i -= 1) {
        const f = files[i] as ChatFile;
        if (f.name.toLowerCase() === wanted && f.built?.documentId) return f.built.documentId;
    }
    return null;
}
