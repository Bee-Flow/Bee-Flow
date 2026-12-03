/**
 * How a PDF of the conversation is changed beyond its properties, stated as the way to do it: office_edit changes a
 * PDF's properties only, and every other change (its look, text, pictures, where things stand) is a rebuild. A PDF
 * this chat made from a designed document is changed in that document and rendered again, which is its next version;
 * another PDF is rebuilt with create_document from it. Used by the files list (./chatFilesPrompt.mts) and the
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
    if (documentId) return `${what}: it was made from document ${documentId} in this chat; document_read it, document_edit, then document_download "pdf": that is its next version. ${WHEN}`;
    return `${what}: rebuild it with create_document {basedOn: "${name}"}, then document_download "pdf". ${WHEN}`;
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
