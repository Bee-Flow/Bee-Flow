// @typecheck strict
/**
 * Direct Chat — a spreadsheet the user attaches is also imported as a Bee Flow
 * spreadsheet document (core/documents/sheetImport.js), when the person has
 * spreadsheets at all. The attachment's text extraction in attachmentIntake.js
 * stays as it was: the model still sees the content this turn.
 *
 * One route per file (opensInFilePanel):
 *   - a workbook whose original was kept and that the file panel shows (xlsx,
 *     xlsm) opens as ITSELF beside the chat, from its chip or when a version
 *     arrives, and is changed with office_edit (versions, restore; a chart in
 *     it with add_chart). The import is only an analysis copy for
 *     calculations, pivots and dashboards: the upload neither opens nor links
 *     it, and the model is told never to change the person's data there. Once
 *     the AI adds a tab or charts to it, the chat opens it beside the chat
 *     (usecases/ai/directChat/analysisCopyBeside.mts). The upload's sidecar
 *     names it (`analysisCopy`), so later turns may still use it;
 *   - any other spreadsheet (csv, xls, ods, or a workbook whose original could
 *     not be kept) has no file to change: the imported document is the file
 *     the chat works on, it opens beside the chat and the chip links it.
 *
 * Never fails the turn: any problem is logged and the caller carries on with
 * the old, text-only behaviour. A refusal by a storage limit is also passed
 * to the model as a note, so it can tell the person what to do.
 */

'use strict';

const log = require('../../../telemetry/log');

const NOTHING = Object.freeze({ base: Object.freeze({}), note: '' });

/**
 * The import opened beside the chat: it is the file the chat works on.
 * @param {{ name: string, documentId: string, tabs: Array<{ name: string }> }} result
 */
function openedNote(result) {
    return `[Spreadsheet "${result.name}" imported as document ${result.documentId} and opened in the side panel: `
        + 'see what it holds with document_read({ documentId, mode: "outline" }) (columns and types, no rows), read rows with document_read({ documentId, tab, range }), '
        + 'change cells or add charts with document_write({ documentId, tab, cells, charts }). '
        + `Tabs: ${result.tabs.map((t) => t.name).join(', ')}. `
        + 'The upload itself cannot be changed in place here, so this document is the file to change; '
        + 'document_download gives it back, built from the cells, without the original\'s formatting.]';
}

/**
 * The import kept as an analysis copy beside the person's own workbook, which the file panel shows.
 * @param {{ name: string, documentId: string, tabs: Array<{ name: string }> }} result
 * @param {string} fileName
 */
function analysisCopyNote(result, fileName) {
    return `[An analysis copy of "${fileName}" is kept as document ${result.documentId} (tabs: ${result.tabs.map((t) => t.name).join(', ')}); it opens beside the chat once you add a tab or charts to it. `
        + 'Use it only for calculations, pivot tables or a dashboard the person asks for: document_read({ documentId, mode: "outline" }), '
        + 'and document_write on a NEW tab ({ documentId, tab, createTab: true, cells, charts }). '
        + `Never change the person's data in this copy: when they ask to change their file (values, formulas, formatting, rows, columns, sheets), use office_edit on "${fileName}"; `
        + 'that makes a new version they see beside the chat and can restore; a chart in their file is office_edit add_chart.]';
}

/**
 * What the model is told about the import, one line plus the caveats.
 * @param {Awaited<ReturnType<typeof import('../../../core/documents/sheetImport').importWorkbook>>} result
 * @param {string} [fileName] the upload's name
 * @param {boolean} [beside] the import opens beside the chat (no file panel route for this file)
 */
function importNote(result, fileName = '', beside = true) {
    const lines = [beside ? openedNote(result) : analysisCopyNote(result, fileName)];
    for (const t of result.truncated) {
        /** @type {string[]} */
        const parts = [];
        if (t.droppedRows) parts.push(`${t.droppedRows} row(s) past row 2000`);
        if (t.droppedCols) parts.push(`${t.droppedCols} column(s) past column Z`);
        lines.push(`[Tab "${t.tab}" was cut: ${parts.join(' and ')} did not fit in the sheet.]`);
    }
    if (result.skippedSheets.length) lines.push(`[Not imported (too many sheets or cells): ${result.skippedSheets.join(', ')}.]`);
    for (const c of result.convertedCharts ?? []) lines.push(`[The chart of chart sheet "${c.sheet}" is now a chart on tab "${c.tab}", beside its data.]`);
    for (const c of result.chartsNotConverted ?? []) lines.push(`[The chart of "${c.sheet}" stays in the original file: ${c.reason}.]`);
    if (result.emptySheets?.length) lines.push(`[Not imported (no cells: a chart sheet, a sheet with only a chart, or an empty sheet; its charts stay in the original file): ${result.emptySheets.join(', ')}.]`);
    if (result.unsupportedFunctions.length) {
        lines.push(`[Formulas using ${result.unsupportedFunctions.join(', ')} were kept as typed but the sheet cannot compute them.]`);
    }
    return lines.join('\n');
}

const SPREADSHEET_ENDINGS = ['.xlsx', '.xlsm', '.xls', '.ods', '.csv'];

/**
 * An attachment that is a spreadsheet file (by type or by name).
 * @param {{ type?: string, name?: string }} att
 */
function isSpreadsheetUpload(att) {
    const type = att.type || '';
    const name = String(att.name || '').toLowerCase();
    return type.includes('spreadsheetml') || type.includes('ms-excel') || type.includes('opendocument.spreadsheet')
        || type === 'text/csv' || type === 'application/csv' || SPREADSHEET_ENDINGS.some((e) => name.endsWith(e));
}

/** The workbook formats the file panel shows and office_edit changes. */
const FILE_PANEL_FORMATS = new Set(['xlsx', 'xlsm']);

/**
 * Whether an upload's own file is the one the chat shows and changes: its original was kept
 * (attachmentFormats.js officeOriginal) as a workbook the file panel can show.
 * @param {{ storageKey?: unknown, format?: unknown } | null | undefined} kept
 */
function opensInFilePanel(kept) {
    return !!kept && typeof kept.storageKey === 'string' && !!kept.storageKey && typeof kept.format === 'string' && FILE_PANEL_FORMATS.has(kept.format);
}

/**
 * @param {{ req: import('express').Request,
 *   send: (event: string, data: any) => void,
 *   userId: string,
 *   buffer: Buffer,
 *   att: { name: string, type?: string },
 *   documentScope: { markCreated(id: unknown): void } | undefined,
 *   beside?: boolean,
 *   deps?: { sheetsAllowedFor?: Function, importWorkbook?: Function, markCopy?: (documentId: string, ownerId: string) => Promise<void> } }} p
 *   `beside`: the import opens beside the chat and the upload's chip links it (false: an analysis copy only)
 * @returns {Promise<{ base: { documentId?: string, analysisCopy?: { documentId: string } }, note: string }>}  empty when nothing was imported
 */
async function importUploadedSpreadsheet({ req, send, userId, buffer, att, documentScope, beside = true, deps = {} }) {
    try {
        const allowed = deps.sheetsAllowedFor || require('../../studioDocuments/sheetGate').sheetsAllowedFor;
        if (!(await allowed(req))) return NOTHING;
        const importWorkbook = deps.importWorkbook || require('../../../core/documents/sheetImport').importWorkbook;
        const result = await importWorkbook({ userId, buffer, fileName: att.name, mimeType: att.type });
        documentScope?.markCreated(result.documentId);
        log.info(`[DirectChat] Imported spreadsheet ${log.nameForLog(att.name)} as document ${result.documentId} (${result.tabs.length} tab(s))`);
        const note = `\n${importNote(result, att.name, beside)}`;
        // The analysis copy is the chat's own working copy of the person's workbook: kept out of the Documents list.
        if (!beside) {
            const markCopy = deps.markCopy || ((id, owner) => require('../../../stores/documentStore').libraryFiles.markCopy(id, owner, require('../../../stores/document/libraryFileList.mts').CHAT_COPY, { hidden: true }));
            // The import itself succeeded: a copy that could not be hidden stays usable, and the model still hears of it.
            await markCopy(result.documentId, userId).catch((/** @type {unknown} */ e) => {
                log.warn(`[DirectChat] The analysis copy ${result.documentId} could not be kept out of the Documents list: ${/** @type {Error} */ (e).message}`);
            });
            // Not `documentId` (the chip would link the copy): the upload's own field, so a later turn of the
            // conversation, told this id in the file's text, may still use the copy (core/documents/aiDocumentScope.js rule (e)).
            return { base: { analysisCopy: { documentId: result.documentId } }, note };
        }
        // filename: the upload's own name, so the client can put the Open button on its chip right away
        send('document_open', { documentId: result.documentId, name: result.name, docType: 'spreadsheet', filename: att.name });
        return { base: { documentId: result.documentId }, note };
    } catch (e) {
        log.warn(`[DirectChat] Spreadsheet import failed for ${log.nameForLog(att.name)}, using the text only: ${/** @type {Error} */ (e).message}`);
        // A limit is something the person can act on, so the model is told
        // (in the refusal's own words, which say what to do); any other
        // failure stays the quiet text-only fallback.
        const err = /** @type {{ code?: unknown, message?: unknown }} */ (e);
        if (err && err.code === 'quota_exceeded' && typeof err.message === 'string') {
            return { base: {}, note: `\n[Spreadsheet "${att.name}" could not be opened as a document, only its text is available: ${err.message}]` };
        }
        return NOTHING;
    }
}

module.exports = { importUploadedSpreadsheet, importNote, isSpreadsheetUpload, opensInFilePanel };
