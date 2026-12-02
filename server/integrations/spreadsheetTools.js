// @typecheck
/**
 * Spreadsheet Tools — the chat's way to hand the user a real .xlsx.
 *
 * One tool, `create_spreadsheet`, the sibling of create_word_document (.docx)
 * and create_presentation (.pptx): a first-party artefact tool, injected for
 * every signed-in user by core/integrations/integrationTools.js and dispatched
 * by core/tools/toolDispatcher.js. Not a catalog integration, and it does not
 * need Nextcloud (nextcloud_create_spreadsheet does).
 *
 * CONTENT. `sheets` is a list of tabs, each { name?, rows, columns? }, where
 * `rows` are row objects or arrays of cells, exactly as
 * nextcloud_create_spreadsheet takes them (rowsToMatrix in
 * core/documents/office/officegen.js). Numbers stay numbers; a formula is a
 * cell object { formula: "=SUM(B2:B10)" }, and text is always written as text.
 *
 * FORMATTING. The header row is bold, filled and frozen, and columns get a
 * width that fits. Per sheet, `formats` (number formats), `conditionalFormats`
 * and `charts` (which may read another sheet, so a sheet can hold only a
 * chart) are read and checked by spreadsheetSheetInput.mts; the result's
 * message lists what the file holds, so the reply claims nothing else.
 *
 * EDITING AN UPLOADED WORKBOOK. The model cannot patch a file; it reads the
 * attachment's content from the conversation and rebuilds the whole workbook
 * with the changes, which this tool then hands back as a new download.
 *
 * WHERE THE FILE GOES. This module only builds the .xlsx; a download link,
 * OneDrive (`oneDrivePath`) or Nextcloud (`nextcloudPath`) is
 * integrations/officeFileDelivery.js, shared with create_word_document.
 */

const { NUMBER_FORMAT_TYPES } = require('../core/documents/office/xlsxStyles.mts');
const { CHART_KINDS, RULE_KINDS } = require('./spreadsheetSheetInput.mts');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_SHEETS = 20;
const MAX_CELLS = 50000;

const SPREADSHEET_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'create_spreadsheet',
            description: 'Build a REAL Excel workbook (.xlsx) that opens in Excel, LibreOffice and Nextcloud Office. Use it whenever the user asks for an Excel file, an .xlsx, a spreadsheet to download, or wants an UPLOADED spreadsheet changed and given back (the attachment\'s content is in the conversation: apply the changes and rebuild the WHOLE workbook, every sheet and row, with this tool). Never tell the user you cannot make or edit Excel files. `sheets` is a list of tabs; each has `rows` (objects keyed by column, or arrays of cells; numbers stay numbers; a FORMULA is a cell object {"formula": "=SUM(B2:B10)"}, while plain text, even one starting with "=", is written as text) and optional `columns` (header names) and `name`. The first row is the header: bold, frozen, and every column gets a fitting width. FORMATTING per sheet, use it whenever the user asks for currency, percentages, dates, colours or a chart: `formats` (number formats), `conditionalFormats` (colour cells by their value) and `charts` (native charts; a sheet with only `name` and `charts` is a chart sheet that reads another sheet). Example sheet: {"name": "Hours", "rows": [...], "formats": [{"range": "G", "type": "currency"}], "conditionalFormats": [{"range": "F2:F6", "when": "lessThan", "value": 100, "fill": "red"}]}, chart sheet: {"name": "Chart", "charts": [{"type": "bar", "title": "Revenue per employee", "dataRange": "Hours!G2:G6", "categoriesRange": "Hours!A2:A6"}]}. To add a sheet or chart to a workbook you built before, call this tool again with ALL its sheets. The result lists what the file holds: describe only that. WHERE IT GOES: a download by default, the result has { downloadUrl, filename }; a chat shows the file as a card with Open and Download by itself. `nextcloudPath` saves it into Nextcloud (the result has `webUrl`: "Open in Nextcloud Office"), `oneDrivePath` into the user\'s own OneDrive (`webUrl`: "Open in OneDrive"); parent folders are created, never create them yourself. If the user did not say where they want it, never ask first: build the download, and say in one short sentence that you can also save it to OneDrive or Nextcloud when you have those tools. In a chat the result also has a `documentId`: the workbook\'s copy in Documents, which you may read with document_read. To change a workbook this chat built (a new tab, a chart, a number format, formatting, a column), build the WHOLE workbook again with this tool under the SAME title, with every sheet and the change: that keeps the formatting, and its card is the workbook from then on. document_write on the copy is only for a small value change the user asks for in an open sheet; never build it under another name.',
            parameters: {
                type: 'object',
                properties: {
                    title: { type: 'string', description: 'The workbook title, used for the file name.' },
                    sheets: {
                        type: 'array',
                        description: `The tabs of the workbook (1 to ${MAX_SHEETS}).`,
                        items: {
                            type: 'object',
                            properties: {
                                name: { type: 'string', description: 'Tab name (max 31 characters). Defaults to "Sheet1", "Sheet2", ...' },
                                rows: {
                                    type: 'array',
                                    description: 'The rows: objects (column name -> value) or arrays of cell values. With arrays, put the header row first or give `columns`. May be left out on a sheet that holds only charts.',
                                    items: { anyOf: [{ type: 'object' }, { type: 'array', items: {} }] },
                                },
                                columns: { type: 'array', items: { type: 'string' }, description: 'Header names / column order. Optional.' },
                                formats: {
                                    type: 'array',
                                    description: 'Number formats. `range`: a column letter ("G" = its data rows), columns ("B:E") or cells ("G2:G7").',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            range: { type: 'string' },
                                            type: { type: 'string', enum: [...NUMBER_FORMAT_TYPES] },
                                            currency: { type: 'string', description: 'currency only: ISO code, default EUR.' },
                                            decimals: { type: 'integer', description: 'Digits after the decimal point (currency and decimal default 2, percent 0).' },
                                        },
                                        required: ['range', 'type'],
                                    },
                                },
                                conditionalFormats: {
                                    type: 'array',
                                    description: 'Colour cells by their value. `fill` / `fontColor`: a colour name (red, green, yellow, orange, blue, grey) or "#RRGGBB"; default a light red fill with dark red text.',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            range: { type: 'string' },
                                            when: { type: 'string', enum: [...RULE_KINDS], description: 'Compare each cell with `value` (between: `value` to `value2`), or `formula`: a formula written for the range\'s first cell, true = coloured, like "=$F2<100".' },
                                            value: { type: 'number' },
                                            value2: { type: 'number' },
                                            formula: { type: 'string' },
                                            fill: { type: 'string' },
                                            fontColor: { type: 'string' },
                                        },
                                        required: ['range', 'when'],
                                    },
                                },
                                charts: {
                                    type: 'array',
                                    description: 'Native charts. Ranges are cells, prefixed with "SheetName!" when the data is on another sheet. Several columns in dataRange = several series.',
                                    items: {
                                        type: 'object',
                                        properties: {
                                            type: { type: 'string', enum: [...CHART_KINDS] },
                                            title: { type: 'string' },
                                            dataRange: { type: 'string', description: 'The numbers, like "Hours!G2:G6".' },
                                            categoriesRange: { type: 'string', description: 'The labels, like "Hours!A2:A6" (scatter: the numeric x values).' },
                                        },
                                        required: ['type', 'dataRange'],
                                    },
                                },
                            },
                        },
                    },
                    fileName: { type: 'string', description: 'Optional file name, e.g. "budget-2026.xlsx". Derived from the title when omitted.' },
                    nextcloudPath: { type: 'string', description: 'Save into the user\'s Nextcloud at this path — a folder ("/Documents") or a file path ("/Documents/budget.xlsx"). Only when the user asked for Nextcloud.' },
                    oneDrivePath: { type: 'string', description: 'Save into the user\'s own OneDrive at this path — a folder ("/Documents") or a file path. Only when the user asked for OneDrive.' },
                },
                required: ['title', 'sheets'],
            },
        },
    },
];

const SPREADSHEET_TOOL_NAMES = new Set(SPREADSHEET_TOOLS.map((t) => t.function.name));

/**
 * @param {string} toolName
 */
function isSpreadsheetTool(toolName) {
    return SPREADSHEET_TOOL_NAMES.has(toolName);
}

/**
 * A file name that is safe on disk, in a storage key and in a
 * Content-Disposition header. ASCII only, like safeWordFileName.
 * @param {string} [fallback]
 */
function safeSpreadsheetFileName(raw, fallback = 'spreadsheet') {
    const base = String(raw || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\.xlsx$/i, '')
        .replace(/[^A-Za-z0-9._ -]+/g, ' ')
        .replace(/\.{2,}/g, '.')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/ /g, '-')
        .replace(/^[-.]+/, '')
        .replace(/[-.]+$/, '')
        .slice(0, 80);
    return `${base || fallback}.xlsx`;
}

/** A sheet that holds only charts may leave out `rows`. */
const chartsOnly = (sh) => Array.isArray(sh.charts) && sh.charts.length > 0 && (!Array.isArray(sh.rows) || sh.rows.length === 0);

/**
 * Each sheet's cells as a matrix (header row first), or { error } the model can fix.
 * @param {any[]} raw
 */
function sheetMatrices(raw) {
    const { rowsToMatrix } = require('../core/documents/office/officegen');
    const matrices = [];
    let cells = 0;
    for (let i = 0; i < raw.length; i++) {
        const sh = raw[i];
        if (sh && typeof sh === 'object' && chartsOnly(sh)) { matrices.push([]); continue; }
        if (!sh || typeof sh !== 'object' || !Array.isArray(sh.rows) || sh.rows.length === 0) {
            return { error: `Sheet ${i + 1} has no \`rows\`. Every sheet needs a non-empty list of rows (objects or arrays of cells), or \`charts\` for a chart sheet.` };
        }
        if (!sh.rows.every((r) => r && typeof r === 'object')) {
            return { error: `Sheet ${i + 1}: every row must be an object or an array of cell values.` };
        }
        const matrix = rowsToMatrix(sh.rows, sh.columns, { keepFormulas: true });
        cells += matrix.reduce((n, r) => n + r.length, 0);
        if (cells > MAX_CELLS) {
            return { error: `The workbook is too large (more than ${MAX_CELLS} cells). Reduce the rows or columns.` };
        }
        matrices.push(matrix);
    }
    return { matrices };
}

/**
 * Build the .xlsx. Returns { buffer, contentType, filename, title, note, summary, extra }
 * or { error } for anything the model can fix. `summary` says what the file
 * holds (sheets, formulas, number formats, conditional rules, charts).
 */
async function buildSpreadsheetFile(args = {}) {
    const { buildXlsxWorkbook } = require('../core/documents/office/xlsxWorkbook');
    const { prepareSheets } = require('./spreadsheetSheetInput.mts');
    const raw = args.sheets;
    if (!Array.isArray(raw) || raw.length === 0) {
        return { error: 'Give `sheets`: a list of tabs, each { name, rows, columns? } with at least one row.' };
    }
    if (raw.length > MAX_SHEETS) {
        return { error: `Too many sheets (${raw.length}); the maximum is ${MAX_SHEETS}. Merge or drop tabs.` };
    }
    const shaped = sheetMatrices(raw);
    if (shaped.error !== undefined) return { error: shaped.error };
    const prepared = prepareSheets(raw, shaped.matrices);
    if ('error' in prepared) return { error: prepared.error };
    const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : '';
    const buffer = await buildXlsxWorkbook(prepared.sheets, { formulas: true });
    return {
        buffer,
        contentType: XLSX_MIME,
        filename: safeSpreadsheetFileName(args.fileName || title),
        title,
        note: raw.length > 1 ? ` with ${raw.length} sheets` : '',
        summary: prepared.summary,
        extra: { sheets: raw.length, ...prepared.counts },
    };
}

module.exports = {
    SPREADSHEET_TOOLS,
    isSpreadsheetTool,
    safeSpreadsheetFileName,
    buildSpreadsheetFile,
};
