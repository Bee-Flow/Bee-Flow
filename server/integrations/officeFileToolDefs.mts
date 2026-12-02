/**
 * The definitions of office_inspect and office_edit as the model reads them
 * (integrations/officeFileTools.mts runs them). They name no files: the files
 * of a chat are listed in the turn's volatile prompt, so these definitions,
 * which sit in front of the cached prefix, stay the same when a file is added.
 */
import { OFFICE_EDIT_TOOL_NAME, OFFICE_INSPECT_TOOL_NAME } from '../core/documents/officeFileRef.mts';

const FILE_REF = {
    type: 'object',
    description: 'Which file of this conversation: its name as attached; leave out version for the latest version (1 is the upload itself). Leave the whole object out when the conversation has only one such file.',
    properties: {
        name: { type: 'string' },
        version: { type: 'integer', minimum: 1 },
    },
};

export const OFFICE_INSPECT_TOOL = {
    type: 'function',
    function: {
        name: OFFICE_INSPECT_TOOL_NAME,
        description: 'Look into a Word, Excel or PowerPoint file, PDF or picture the person gave this chat, before changing it or to answer about its structure or metadata. '
            + 'Views: "overview" (structure and facts: format, macros, signature, protection, hidden content, comments, tracked changes), '
            + '"outline" (Word: paragraphs with their ids, tables), "slides" (PowerPoint: shapes with ids and text, notes), '
            + '"cells" / "styles" (Excel), "metadata" (properties and the people named in them: authors, last modified by, comment authors; picture EXIF). '
            + 'Use "metadata" only when the person asks about the file\'s properties or authors. Use read_file for plain text questions.',
        parameters: {
            type: 'object',
            properties: {
                file: FILE_REF,
                view: { type: 'string', enum: ['overview', 'outline', 'slides', 'cells', 'styles', 'metadata'] },
                sheet: { type: 'string', description: 'Excel: the sheet.' },
                range: { type: 'string', description: 'Excel: a range such as "A1:H60".' },
                from: { type: 'string', description: 'Word: the paragraph id to start the outline at.' },
                slides: { type: 'string', description: 'PowerPoint: slides such as "1-5" or "2,4".' },
                cursor: { type: 'string', description: 'Where to continue, from an earlier result.' },
            },
            required: ['view'],
        },
    },
};

export const OFFICE_EDIT_TOOL = {
    type: 'function',
    function: {
        name: OFFICE_EDIT_TOOL_NAME,
        description: 'Change a Word, Excel or PowerPoint file (or a PDF\'s properties) the person gave this chat, in the file itself: everything not named in an operation stays exactly as it was. '
            + 'Use this, not create_word_document / create_spreadsheet / create_presentation, whenever the person wants a change to THEIR file. Call office_inspect first to get paragraph ids, shape ids or cells. '
            + 'The result is a new version shown as a card with Download; the original stays. All operations apply together or none do. '
            + 'Operations ("op"): Word replace_text {find, replace, matchCase?, wholeWord?, scope?}, set_paragraph_text {paragraphId, text}, insert_paragraph_after {paragraphId, text, style?}, delete_paragraph {paragraphId}, set_table_cell {table, row, column, text}, add_table_row {table, cells}; '
            + 'PowerPoint replace_text {find, replace, scope?: slides|notes|all}, set_shape_text {slide, shape, paragraphs}, set_notes {slide, text}; '
            + 'Excel set_cells {sheet, cells: {A1: value | {formula: "=B2*C2"} | {value, numberFormat} | {date}}}, format_range {sheet, range, bold?, italic?, fontColor?, fill?, numberFormat?, horizontal?, wrap?, border?}, '
            + 'set_column_width {sheet, columns, width}, set_row_height {sheet, rows, height}, append_rows {sheet, rows, table?}, append_column {sheet, header, values? | formula?, numberFormat?}, add_sheet {name, rows?}, rename_sheet {sheet, name}; '
            + 'every format set_properties {title?, subject?, keywords?, category?, description?, creator?, lastModifiedBy?, company?, manager?, custom?} (PDF: title, subject, keywords, author), remove_personal_info {keepCustom?}. '
            + 'A refusal says why: pass it on. Three refusals can be lifted with acknowledge, only after the person agreed: "signature_removed" (a signed file loses its signature), "untracked_edit" (Word with track changes on), "protected_sheet" (Excel locked cells).',
        parameters: {
            type: 'object',
            properties: {
                file: FILE_REF,
                operations: { type: 'array', minItems: 1, items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] } },
                saveAs: { type: 'string', description: 'Optional new file name for this version; by default the version keeps the file\'s name.' },
                acknowledge: {
                    type: 'array',
                    items: { type: 'string', enum: ['signature_removed', 'untracked_edit', 'protected_sheet'] },
                    description: 'Only after the person agreed to what an earlier refusal said.',
                },
            },
            required: ['operations'],
        },
    },
};

/** Both definitions, inspect first. */
export function officeToolDefinitions(): Array<typeof OFFICE_INSPECT_TOOL | typeof OFFICE_EDIT_TOOL> {
    return [OFFICE_INSPECT_TOOL, OFFICE_EDIT_TOOL];
}
