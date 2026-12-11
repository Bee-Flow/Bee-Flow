// @typecheck strict
/**
 * document_download: the chat hands the user a document as a FILE.
 *
 *   - format "pdf": a designed document or a page as a real PDF card in the chat, with a check of the facts against
 *     the file it was made from and the layout warnings (integrations/documentPdfDelivery.mts);
 *   - xlsx / csv: a SPREADSHEET, built here from the stored cells, so the model never retypes the data (which also
 *     keeps personal data out of it), and kept under the caller's own storage prefix like the create_* Office tools
 *     (integrations/officeFileDelivery.js).
 *
 * The result's `file` makes the chat show a card (usecases/ai/directChat/toolResultEvents.js). The scope check ("did
 * the person point the AI at this document") and the lookup are done by documentBuilderTools.executeDocumentTool;
 * a read-only viewer may download, as they may read.
 */

'use strict';

const crypto = require('crypto');
const { sheetTabsOf, sheetLocaleOf } = require('../stores/lib/sheetDocument');

const DOCUMENT_DOWNLOAD_TOOL = {
    type: 'function',
    function: {
        name: 'document_download',
        description: 'Hand the user a document as a FILE in the chat; the chat shows a card with Open and Download, so write no link and never send them elsewhere for it.\n'
            + 'PDF (format "pdf", the default for anything but a spreadsheet): a designed document or a page. Call it whenever the user asks for a PDF or a file to send. The card pages through the PDF. The result has `check` (did every amount, name and sentence of the file it was made from survive: create_document basedOn) and `layoutWarnings` (too wide, cut off, text over text, a row split over pages, a soft logo, a nearly empty last page): fix those with document_edit and call it again; the card is replaced. A remake worse than the PDF already delivered is not delivered (`delivered: false`, `kept`, `regression`): that version stays.\n'
            + 'SPREADSHEET: xlsx (every tab, formulas kept) or one tab as csv, built from the stored cells: never retype the data or rebuild it with create_spreadsheet.',
        parameters: {
            type: 'object',
            properties: {
                documentId: { type: 'string', description: 'The document to download.' },
                format: { type: 'string', enum: ['pdf', 'xlsx', 'csv'], description: 'pdf: a designed document or page. xlsx (default for a spreadsheet): all tabs. csv: one tab, the computed values.' },
                fileName: { type: 'string', description: 'pdf only: the file name. Default: the document name.' },
                tab: { type: 'string', description: 'csv only: the tab, by id or name (any case). Default: the first tab.' },
            },
            required: ['documentId'],
        },
    },
};

const CSV_MIME = 'text/csv; charset=utf-8';

/**
 * The tab a csv download asks for (id or name, any case), the first by default.
 * @param {{ id: string; name: string; datatableId: string; }[]} tabs
 * @param {string | undefined} wanted
 */
function csvTab(tabs, wanted) {
    const key = typeof wanted === 'string' ? wanted.trim() : '';
    if (!key) return tabs[0];
    return tabs.find((t) => t.id === key) || tabs.find((t) => String(t.name).toLowerCase() === key.toLowerCase()) || null;
}

/**
 * @param {{ id?: string, userId: string, name?: string, docType?: string,
 *   settings?: { sheet?: import('./sheetDocumentTools').SheetSettings } }} doc   the document, already looked up and scope-checked
 * @param {{ format?: string, tab?: string }} args
 * @param {{ userId: string, incognito?: boolean, send?: (event: string, data: Record<string, unknown>) => void }} ctx
 * @param {{ cells?: any, storage?: any, evaluate?: (cells: Record<string, string>, options?: { locale?: string }) => Record<string, { display: string }> }} [deps]
 */
async function downloadSheetDocument(doc, args, ctx, deps = {}) {
    if (doc.docType !== 'spreadsheet') {
        return { error: 'xlsx and csv are for spreadsheets. Download this document with format "pdf".' };
    }
    const format = args.format === 'csv' ? 'csv' : 'xlsx';
    const tabs = sheetTabsOf(doc);
    if (!tabs.length) return { error: 'This spreadsheet has no table for its cells.' };
    const exporter = require('../core/documents/sheetExport');
    const sheetCells = deps.cells || require('../core/documents/sheetCells');

    /** @type {{ buffer: Buffer; contentType: string; filename: string; } | { buffer: Buffer<ArrayBuffer>; contentType: string; filename: string; }} */
    let file;
    if (format === 'csv') {
        const tab = csvTab(tabs, args.tab);
        if (!tab) return { error: `This spreadsheet has no tab "${args.tab}". Its tabs: ${tabs.map((t) => t.name).join(', ')}.` };
        const { cells } = await sheetCells.readSheet(doc.userId, tab.datatableId);
        const evaluate = deps.evaluate || require('../shared/expr/sheet.mjs').evaluateSheet;
        file = {
            buffer: Buffer.from('﻿' + exporter.sheetCsv(cells, (c) => evaluate(c, { locale: sheetLocaleOf(doc) })), 'utf8'),
            contentType: CSV_MIME,
            filename: exporter.xlsxFileName(doc.name).replace(/\.xlsx$/, '.csv'),
        };
    } else {
        file = await exporter.buildSheetWorkbook(doc, { cells: sheetCells });
    }

    // Incognito: the file goes to the browser on its card, never into storage (core/conversation/incognitoFile.mts).
    if (ctx.incognito === true) {
        const { sendIncognitoFile, incognitoFileMessage } = require('../core/conversation/incognitoFile.mts');
        const sent = sendIncognitoFile(ctx.send, { kind: 'spreadsheet', name: file.filename, documentId: doc.id, source: 'document_download' }, file.buffer, file.contentType);
        return { success: sent, filename: file.filename, size: file.buffer.length, message: incognitoFileMessage('The download', file.filename, sent) };
    }
    const storage = deps.storage || require('../stores/storageStore');
    if (typeof storage.isAvailable === 'function' && !storage.isAvailable()) {
        return { error: 'File storage is not available on this server, so the download cannot be prepared. Ask an administrator to configure storage.' };
    }
    const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const key = storage.buildKey(ctx.userId, 'documents', `${stamp}_${file.filename}`);
    await storage.uploadSealedFile(key, file.buffer, file.contentType, { type: 'ud', id: ctx.userId });
    const downloadUrl = storage.buildProxyUrl(key);
    return {
        success: true,
        downloadUrl,
        filename: file.filename,
        size: file.buffer.length,
        file: {
            kind: 'spreadsheet', name: file.filename, mimeType: file.contentType, size: file.buffer.length,
            url: downloadUrl, documentId: doc.id, source: 'document_download',
        },
        message: `A chat shows the file as a card with Open and Download, so write no link there; elsewhere the download link is [${file.filename}](${downloadUrl}).`,
    };
}

/**
 * The tool's entry: a PDF for a designed document or page (the default for anything but a spreadsheet), a workbook or
 * csv for a spreadsheet.
 * @param {Parameters<typeof downloadSheetDocument>[0] & { id: string }} doc   the document, already looked up and scope-checked
 * @param {{ format?: string, tab?: string, fileName?: string }} args
 * @param {import('./documentPdfDelivery.mts').PdfDeliveryCtx} ctx
 */
function downloadDocumentFile(doc, args, ctx) {
    const format = args.format || (doc.docType === 'spreadsheet' ? 'xlsx' : 'pdf');
    if (format !== 'pdf') return downloadSheetDocument(doc, { ...args, format }, ctx);
    return require('./documentPdfDelivery.mts').deliverDocumentPdf(doc, args, ctx);
}

module.exports = { DOCUMENT_DOWNLOAD_TOOL, downloadSheetDocument, downloadDocumentFile };
