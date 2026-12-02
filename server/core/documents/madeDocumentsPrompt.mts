/**
 * What a turn's prompt says about the documents this conversation made (a page, a deck, a designed document, or
 * the Documents copy of a Word file or workbook the chat built): their names, kinds and ids, and the tools that
 * change them. Without it a follow-up ("add a second sheet with a chart") ends in a search for the file or in a new
 * file under another name: the tool results of earlier turns are not replayed to the model.
 *
 * Built from the conversation's own tool history (aiDocumentScope.js `made()`), so the text is the same every turn
 * until a document is added: it belongs in the turn's volatile system block. The newest documents are listed
 * (`CHAT_MADE_DOCUMENTS_LISTED`, 0 = all).
 */
import { envInt } from '../../utils/envNumber.mts';

export interface MadeDocument { id: string; name: string; kind: string; tool?: string }

export const MADE_DOCUMENTS_TITLE = 'Documents this conversation made';

const MAX_LISTED = envInt('CHAT_MADE_DOCUMENTS_LISTED', 20, { min: 0 });

/**
 * A workbook the chat built with create_spreadsheet: its file has number formats, conditional formatting and chart
 * sheets that the editor's copy cannot hold, so a change that is not a plain value is a rebuild of the whole file.
 */
const REBUILD_WORKBOOK = 'read it with document_read; to change it (a new tab, a chart, a number format, formatting, a column) build the WHOLE workbook'
    + ' again with create_spreadsheet under the SAME title with every sheet and the change (document_write on the copy would lose the formatting of the file);'
    + ' document_write is only for a small value change the user asks for in an open sheet. When two entries have this title, the later one is the current workbook';

/** How to change a document of this kind, in one clause. */
function howToChange(kind: string, tool?: string): string {
    if (kind === 'spreadsheet' && tool === 'create_spreadsheet') return REBUILD_WORKBOOK;
    if (kind === 'spreadsheet') {
        return 'read it with document_read (mode "outline", or a tab and range), change it with document_write { documentId, tab, cells, charts }; a NEW tab is tab: "<name>" with createTab: true';
    }
    if (kind === 'presentation') return 'read its slide outline with document_read, change it with document_edit { slot: "body" }';
    if (kind === 'page') {
        return 'read it with document_read, change it with document_edit { slot: "body" } (a page has no stylesheet: colour text by wrapping it in <span style="color: #1F3864">…</span>)';
    }
    return 'read it with document_read, change it with document_edit { slot: "body" } for text or { slot: "css" } for the look';
}

const quoted = (name: string): string => `"${name.replace(/"/g, "'")}"`;

/**
 * The block for the volatile system message, or '' when this conversation made no document.
 * @param made  oldest first, as the scope lists them
 */
export function madeDocumentsNote(made: MadeDocument[], maxListed: number = MAX_LISTED): string {
    if (!Array.isArray(made) || made.length === 0) return '';
    const listed = maxListed > 0 ? made.slice(-maxListed) : made;
    const lines = listed.map((d) => `- ${quoted(d.name)} (${d.kind}, documentId ${d.id}): ${howToChange(d.kind, d.tool)}.`);
    return `\n\n${MADE_DOCUMENTS_TITLE} (you may read them; when the user asks to change one of them, do what its`
        + ' line says, on its documentId, instead of searching for it or building a file under another name):\n'
        + lines.join('\n');
}
