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
 * A file the chat built (create_word_document, create_spreadsheet, create_presentation) is a file of the conversation
 * like an upload (integrations/builtFileGuard.mts): a change is a new version of that file, made with office_edit,
 * which keeps its number formats, conditional formatting and charts that the editor's copy cannot hold.
 */
const BUILT_FILE_TOOLS: ReadonlySet<string> = new Set(['create_word_document', 'create_spreadsheet', 'create_presentation']);
const CHANGE_BUILT_FILE = 'its file is a file of this chat: change it with office_edit on its name (a new version of the same file); document_read reads this copy';
/** office_edit makes no charts (core/documents/ooxml/xlsx/operations.mts): a built workbook gets one from its builder, under the same name. */
const NEW_CHART_IN_BUILT_WORKBOOK = '; only a new chart, which office_edit cannot make, is create_spreadsheet again under the same name, with everything the workbook holds now and the chart';

/** How to change a document of this kind, in one clause. */
function howToChange(kind: string, tool?: string): string {
    if (tool && BUILT_FILE_TOOLS.has(tool)) return CHANGE_BUILT_FILE + (tool === 'create_spreadsheet' ? NEW_CHART_IN_BUILT_WORKBOOK : '');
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
