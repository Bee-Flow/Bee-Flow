// @typecheck
/**
 * Document Parser — Central module for extracting text from uploaded documents.
 * 
 * Supports: PDF (via Mistral OCR / pdf-parse), DOCX (mammoth), PPTX (pptxExtractor —
 * slide text + speaker notes, one section per slide), CSV/XLSX/ODS (xlsx).
 * All binary formats are converted to readable text/markdown for LLM consumption.
 */

const mammoth = require('mammoth');
const XLSX = require('@e965/xlsx');
const log = require('../../telemetry/log');
const { bestEffort } = require('../../utils/bestEffort');

const PARSED_TYPE_MARKERS = ['officedocument', 'ms-excel', 'ms-word', 'msword', 'ms-powerpoint', 'opendocument', 'csv', 'pdf'];
const PARSED_EXTENSIONS = ['.docx', '.docm', '.dotx', '.dotm', '.pptx', '.pptm', '.ppsx', '.potx', '.xlsx', '.xlsm', '.xltx', '.xlsb', '.xls', '.ods',
    '.odt', '.odp', '.doc', '.ppt', '.csv', '.pdf'];

/**
 * Which parser reads a file, by its exact MIME type first and then its name ending; null for
 * text. The macro-enabled and template kinds of an Office format go to that format's parser.
 * @type {Array<{ parser: 'docx' | 'pptx' | 'sheet' | 'pdf' | 'odf', types: string[], ends: string[] }>}
 */
const PARSERS = [
    {
        parser: 'docx',
        types: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
            'application/vnd.ms-word.document.macroenabled.12', 'application/vnd.ms-word.template.macroenabled.12'],
        ends: ['.docx', '.docm', '.dotx', '.dotm'],
    },
    {
        parser: 'pptx',
        types: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
            'application/vnd.openxmlformats-officedocument.presentationml.template', 'application/vnd.ms-powerpoint.presentation.macroenabled.12',
            'application/vnd.ms-powerpoint.slideshow.macroenabled.12'],
        ends: ['.pptx', '.pptm', '.ppsx', '.potx'],
    },
    {
        parser: 'sheet',
        types: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
            'application/vnd.ms-excel', 'application/vnd.ms-excel.sheet.macroenabled.12', 'application/vnd.ms-excel.sheet.binary.macroenabled.12',
            'application/vnd.oasis.opendocument.spreadsheet', 'text/csv', 'application/csv'],
        ends: ['.xlsx', '.xlsm', '.xltx', '.xlsb', '.xls', '.ods', '.csv'],
    },
    { parser: 'odf', types: ['application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.presentation'], ends: ['.odt', '.odp'] },
    { parser: 'pdf', types: ['application/pdf'], ends: ['.pdf'] },
];

/**
 * @param {string} type  lower-cased MIME type
 * @param {string | undefined} filename
 */
function parserFor(type, filename) {
    const name = (filename || '').toLowerCase();
    const byType = PARSERS.find((p) => p.types.includes(type));
    if (byType) return byType.parser;
    const byName = PARSERS.find((p) => p.ends.some((e) => name.endsWith(e)));
    return byName ? byName.parser : null;
}

/** A zip package or an OLE compound file: bytes, never text. @param {Buffer} buffer */
function isContainer(buffer) {
    return buffer.length >= 4 && ((buffer[0] === 0x50 && buffer[1] === 0x4b) || (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0));
}

/** Does this document go through a parser (as opposed to being read as text)? */
function needsParser(mimeType, filename) {
    const type = (mimeType || '').toLowerCase();
    const name = (filename || '').toLowerCase();
    return PARSED_TYPE_MARKERS.some((m) => type.includes(m)) || PARSED_EXTENSIONS.some((ext) => name.endsWith(ext));
}

/**
 * Parse a document buffer into plain text based on its MIME type.
 *
 * The parsers run in a worker thread under a deadline and a memory ceiling
 * (./documentParsePool.js): an upload is untrusted, and a crafted file must
 * not keep the server's thread busy or grow its heap. A parse that is cut
 * off comes back as a parse failure for that file, in the same bracketed
 * form the parsers use for a file they cannot read.
 *
 * @param {Buffer} buffer - Raw file content
 * @param {string} mimeType - File MIME type
 * @param {string} filename - Original filename (for logging / headers)
 * @param {{ returnHtml?: boolean }} [options] - Parsing options
 * @returns {Promise<string>} Extracted text content
 */
async function parseDocument(buffer, mimeType, filename, options = {}) {
    const { parseTimeoutMs, parseInWorker } = require('./documentParsePool');
    if (parseTimeoutMs() === 0 || !needsParser(mimeType, filename)) {
        return parseInProcess(buffer, mimeType, filename, options);
    }
    try {
        return await parseInWorker({ buffer, mimeType, filename, options });
    } catch (err) {
        log.error(`[DocumentParser] Could not parse "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[Document: ${filename} — failed to parse: ${/** @type {Error} */ (err).message}]`;
    }
}

/**
 * A Word or PDF file as the body of a page (./filePage.mts), read and measured
 * in a worker like any other parse: what comes back is within `maxBytes` and
 * safe to hand to an HTML parser. A parse that is cut off is an unreadable file.
 *
 * @param {Buffer} buffer
 * @param {string} mimeType
 * @param {string} filename
 * @param {{ maxBytes: number }} limits
 * @returns {Promise<import('./filePage.mts').FilePage>}
 */
async function parseAsPage(buffer, mimeType, filename, { maxBytes }) {
    const { parseTimeoutMs, parseInWorker } = require('./documentParsePool');
    const options = { page: { maxBytes } };
    try {
        return JSON.parse(await (parseTimeoutMs() === 0 ? parseInProcess(buffer, mimeType, filename, options) : parseInWorker({ buffer, mimeType, filename, options })));
    } catch (err) {
        log.error(`[DocumentParser] Could not read "${log.nameForLog(filename)}" as a page:`, /** @type {Error} */ (err).message);
        return { problem: 'unreadable' };
    }
}

/**
 * The parsers themselves, on the calling thread. parseDocument runs this in a
 * worker; the worker (./documentParseWorker.js) calls it directly.
 * @param {Buffer} buffer
 * @param {string} mimeType
 * @param {string} filename
 * @param {{ returnHtml?: boolean, page?: { maxBytes: number } }} [options]
 * @returns {Promise<string>}
 */
async function parseInProcess(buffer, mimeType, filename, options = {}) {
    const type = (mimeType || '').toLowerCase();
    if (options.page) {
        const word = type !== 'application/pdf';
        return JSON.stringify(await require('./filePage.mts').fileAsPage(buffer, filename, word, options.page.maxBytes));
    }

    switch (parserFor(type, filename)) {
        case 'docx': return parseDocx(buffer, filename, options);
        case 'pptx': return parsePptx(buffer, filename);
        case 'sheet': return parseSpreadsheet(buffer, filename);
        case 'pdf': return parsePdf(buffer, filename);
        case 'odf': return parseOdf(buffer, filename);
        default: break;
    }
    // An Office container no parser here reads (a drawing, an old binary .doc or .ppt): a note, never its bytes.
    if (isContainer(buffer) && needsParser(mimeType, filename)) {
        return `[Document: ${filename} — this kind of file cannot be read as text here]`;
    }

    // ── Text-based (txt, md, json, code, etc.) ──
    return buffer.toString('utf-8');
}

// ── DOCX Parser ─────────────────────────────────────────────────
/**
 * @param {Buffer<ArrayBufferLike>} buffer
 * @param {string} filename
 * @param {{ returnHtml?: boolean; }} [options]
 */
async function parseDocx(buffer, filename, options = {}) {
    try {
        const result = options.returnHtml 
            ? await mammoth.convertToHtml({ buffer }) 
            : await mammoth.extractRawText({ buffer });
        const text = result.value || '';
        if (!text.trim()) {
            log.info(`[DocumentParser] DOCX file "${log.nameForLog(filename)}" is empty or contains only images`);
            return `[Document: ${filename} — no extractable text content]`;
        }
        log.info(`[DocumentParser] Extracted ${text.length} chars from DOCX: ${log.nameForLog(filename)}`);
        return text;
    } catch (err) {
        log.error(`[DocumentParser] Failed to parse DOCX "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[Document: ${filename} — failed to parse DOCX: ${/** @type {Error} */ (err).message}]`;
    }
}

// ── PPTX Parser ─────────────────────────────────────────────────
/**
 * @param {Buffer<ArrayBufferLike>} buffer
 * @param {string} filename
 */
async function parsePptx(buffer, filename) {
    try {
        const { extractPptxText } = require('./pptxExtractor');
        const { text, slideCount, notesCount } = await extractPptxText(buffer);
        if (!text.trim()) {
            log.info(`[DocumentParser] PPTX file "${log.nameForLog(filename)}" has no extractable text`);
            return `[Presentation: ${filename} — no extractable text content]`;
        }
        log.info(`[DocumentParser] Extracted ${text.length} chars from PPTX: ${log.nameForLog(filename)} (${slideCount} slides, ${notesCount} with notes)`);
        return text;
    } catch (err) {
        log.error(`[DocumentParser] Failed to parse PPTX "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[Presentation: ${filename} — failed to parse PPTX: ${/** @type {Error} */ (err).message}]`;
    }
}

// ── OpenDocument text and presentations ────────────────────────
/**
 * @param {Buffer<ArrayBufferLike>} buffer
 * @param {string} filename
 */
async function parseOdf(buffer, filename) {
    try {
        const { extractOdfText } = require('./odfExtractor.mts');
        const { text } = await extractOdfText(Buffer.from(buffer));
        if (!text.trim()) return `[Document: ${filename} — no extractable text content]`;
        log.info(`[DocumentParser] Extracted ${text.length} chars from OpenDocument: ${log.nameForLog(filename)}`);
        return text;
    } catch (err) {
        log.error(`[DocumentParser] Failed to parse OpenDocument "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[Document: ${filename} — failed to parse: ${/** @type {Error} */ (err).message}]`;
    }
}

// ── Spreadsheet Parser (XLSX / XLS / CSV) ───────────────────────
/**
 * SheetJS reads a CSV buffer as codepage 1252, so "é" arrives as "Ã©". Delimited
 * text that is valid UTF-8 is read as a string instead (BOM stripped); one
 * that is not valid UTF-8 keeps the old behaviour (legacy Windows exports).
 * @param {Buffer<ArrayBufferLike>} buffer
 */
function readWorkbook(buffer) {
    // XLSX/ODS are zip ("PK"), legacy XLS is a compound file (D0 CF 11 E0):
    // anything else is delimited text.
    // Also dBASE (.dbf: 0x03, 0x83, 0x8B), which SheetJS reads from a buffer.
    const binary = (buffer[0] === 0x50 && buffer[1] === 0x4b) || (buffer[0] === 0xd0 && buffer[1] === 0xcf)
        || buffer[0] === 0x03 || buffer[0] === 0x83 || buffer[0] === 0x8b;
    if (!binary) {
        try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
            return XLSX.read(text, { type: 'string' });
        } catch (e) {
            bestEffort('core/documents/documentParser:readWorkbook', e); // [DocumentParser] CSV is not valid UTF-8, reading it as a legacy encoding:
        }
    }
    // cellStyles: the row and column properties, which say which rows and columns are hidden.
    return XLSX.read(buffer, { type: 'buffer', cellStyles: true });
}

/**
 * "Name", or "Name (hidden)" / "Name (very hidden)" for a sheet the workbook hides.
 * @param {import('@e965/xlsx').WorkBook} workbook
 * @param {number} index
 * @param {string} name
 */
function sheetLabel(workbook, index, name) {
    const hidden = workbook.Workbook?.Sheets?.[index]?.Hidden;
    if (hidden === 2) return `${name} (very hidden)`;
    return hidden === 1 ? `${name} (hidden)` : name;
}

/**
 * The line that names a sheet's hidden rows and columns, by their sheet numbers and letters; '' when none.
 * @param {import('@e965/xlsx').WorkSheet} sheet
 */
function hiddenNote(sheet) {
    const rows = (sheet['!rows'] || []).flatMap((r, i) => (r && r.hidden ? [String(i + 1)] : []));
    const cols = (sheet['!cols'] || []).flatMap((c, i) => (c && c.hidden ? [XLSX.utils.encode_col(i)] : []));
    const lines = [];
    if (rows.length) lines.push(`Hidden rows in this sheet: ${rows.join(', ')}.`);
    if (cols.length) lines.push(`Hidden columns in this sheet: ${cols.join(', ')}.`);
    return lines.length ? `\n${lines.join(' ')}` : '';
}

/**
 * @param {Buffer<ArrayBufferLike>} buffer
 * @param {string} filename
 */
function parseSpreadsheet(buffer, filename) {
    try {
        const workbook = readWorkbook(buffer);
        const sheets = workbook.SheetNames;

        if (sheets.length === 0) {
            return `[Spreadsheet: ${filename} — no sheets found]`;
        }

        /** @type {string[]} */
        const parts = [];

        for (const [index, sheetName] of sheets.entries()) {
            const sheet = workbook.Sheets[sheetName];
            const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
            const label = sheetLabel(workbook, index, sheetName);

            if (jsonData.length === 0) {
                parts.push(`### Sheet: ${label}\n(empty)`);
                continue;
            }

            // Convert to Markdown table
            const headers = jsonData[0].map(h => String(h || '').trim() || '—');
            const divider = headers.map(() => '---');
            const rows = jsonData.slice(1);

            let table = `| ${headers.join(' | ')} |\n| ${divider.join(' | ')} |\n`;

            for (let i = 0; i < rows.length; i++) {
                const cells = rows[i].map(c => String(c ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '));
                while (cells.length < headers.length) cells.push('');
                table += `| ${cells.join(' | ')} |\n`;
            }

            const LARGE_SHEET_WARN = 5000;
            if (rows.length > LARGE_SHEET_WARN) {
                log.warn(`[DocumentParser] Large sheet "${sheetName}" in "${log.nameForLog(filename)}": ${rows.length} rows — token usage will be high`);
            }

            table += hiddenNote(sheet);
            if (sheets.length > 1) {
                parts.push(`### Sheet: ${label}\n${table}`);
            } else {
                parts.push(table);
            }
        }

        const result = parts.join('\n\n');
        log.info(`[DocumentParser] Parsed spreadsheet "${log.nameForLog(filename)}": ${sheets.length} sheet(s), ${result.length} chars`);
        return result;
    } catch (err) {
        log.error(`[DocumentParser] Failed to parse spreadsheet "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[Spreadsheet: ${filename} — failed to parse: ${/** @type {Error} */ (err).message}]`;
    }
}

// ── PDF Fallback Parser (when Mistral OCR is unavailable) ───────
/**
 * @param {Buffer<ArrayBufferLike>} buffer
 * @param {string} filename
 */
async function parsePdf(buffer, filename) {
    try {
        const { PDFParse } = require('pdf-parse');
        // pdf-parse 2: the data goes to the constructor, getText() returns
        // { pages, text, total }, and destroy() releases the pdf.js document.
        // The page texts are joined here rather than taken from `text`, which
        // carries "-- 1 of 1 --" separators even for a page with no words.
        const parser = new PDFParse({ data: new Uint8Array(buffer), verbosity: 0 });
        /** @type {string} */
        let text;
        try {
            const { pages } = await parser.getText();
            text = pages.map((p) => p.text).filter((t) => t && t.trim()).join('\n\n');
        } finally {
            await parser.destroy();
        }
        if (!text || !text.trim()) {
            return `[PDF: ${filename} — no extractable text (may be image-based)]`;
        }
        log.info(`[DocumentParser] Extracted ${text.length} chars from PDF: ${log.nameForLog(filename)}`);
        return text;
    } catch (err) {
        log.error(`[DocumentParser] Failed to parse PDF "${log.nameForLog(filename)}":`, /** @type {Error} */ (err).message);
        return `[PDF: ${filename} — failed to parse: ${/** @type {Error} */ (err).message}]`;
    }
}

/**
 * Check if a MIME type / filename represents a document we can parse.
 * Useful for UI hints and validation.
 */
function isSupportedDocument(mimeType, filename) {
    const type = (mimeType || '').toLowerCase();
    const name = (filename || '').toLowerCase();

    return (
        type === 'application/pdf' ||
        type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
        type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
        type === 'application/vnd.ms-excel' ||
        type === 'application/vnd.oasis.opendocument.spreadsheet' ||
        type === 'text/csv' ||
        type === 'application/csv' ||
        type.startsWith('text/') ||
        name.endsWith('.pdf') ||
        name.endsWith('.docx') ||
        name.endsWith('.pptx') ||
        name.endsWith('.xlsx') ||
        name.endsWith('.xls') ||
        name.endsWith('.ods') ||
        name.endsWith('.csv')
    );
}

module.exports = {
    parseDocument,
    parseAsPage,
    parseInProcess,
    isSupportedDocument,
};
