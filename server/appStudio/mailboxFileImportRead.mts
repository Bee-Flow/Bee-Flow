/**
 * A mailbox connector's file import, READING one checked file: a JSON list of records, or a
 * spreadsheet through the bulk reader (formats/bulkRead.mts), as a reader the writer can run twice
 * (mailboxFileImportWrite.mts counts the rows first, then writes them). mailboxFileImportRun.mts
 * fetches and checks the bytes before anything here parses them.
 *
 * THE HEADER ROW. Without one in the settings, the column names are looked for the way the file
 * sample finds them (columnTypeDetect.mts findHeaderRow: a title line above the table is skipped),
 * so a file is imported with the header its sample showed when the table was made from it.
 */

import { createRequire } from 'node:module';
import type { FileImportConfig, ImportFormat } from './mailboxFileImport.mts';
import type { SheetReader } from './mailboxFileImportWrite.mts';
import { findHeaderRow } from './columnTypeDetect.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Cell = string | number | boolean | Date | null;
type ImportError = Error & { status?: number; code?: string; limit?: unknown; total?: unknown };

/** A file's problem: status 422 with a code (and the limit its sentence names, when there is one). */
export function problemError(code: string, message: string, numbers: { limit?: number } = {}): ImportError {
    return Object.assign(new Error(message), { code, status: 422, ...numbers });
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A JSON file as header + rows: a list of objects, or the first list of objects inside one. */
export function readJson(buffer: Buffer, maxRows: number): { header: string[]; rows: unknown[][]; sheet: null; truncated: boolean } {
    let data: unknown;
    const text = buffer.toString('utf8');
    try {
        data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch {
        throw problemError('unreadable', 'The file is not valid JSON.');
    }
    const list = Array.isArray(data) ? data : (isObject(data) ? Object.values(data).find(Array.isArray) : null);
    const objects = Array.isArray(list) ? list.filter(isObject) : [];
    if (!objects.length) throw problemError('header_missing', 'The file holds no list of records.');
    const header: string[] = [];
    for (const o of objects.slice(0, 100)) for (const k of Object.keys(o)) if (!header.includes(k)) header.push(k);
    const cell = (v: unknown) => (v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : v));
    const cut = maxRows > 0 ? objects.slice(0, maxRows) : objects;
    return { header, rows: cut.map((o) => header.map((k) => cell(o[k]))), sheet: null, truncated: maxRows > 0 && objects.length > maxRows };
}

/** A reader's refusal as the file's problem. */
function readProblem(e: unknown): ImportError {
    const err = e as ImportError;
    if (err.status === 422 && typeof err.code === 'string' && !err.code.startsWith('spreadsheet_')) return err;
    const code = err.code === 'header_missing' || err.code === 'sheet_missing' || err.code === 'spreadsheet_too_large' ? err.code : 'unreadable';
    return problemError(code, code === 'unreadable' ? 'The file could not be read as a spreadsheet.' : String(err.message).slice(0, 200));
}

/**
 * The file as a reader the writer can run twice: in batches, or (with `limit`) its first rows only.
 * Without a header row in the settings, the header row is found once per reader (see the header).
 */
export function readerFor(buffer: Buffer, format: ImportFormat, fi: FileImportConfig, caps: { maxInflated: number }, limit = 0): SheetReader {
    if (format === 'json') {
        return async (onBatch) => {
            const sheet = readJson(buffer, limit);
            for (let i = 0; onBatch && i < sheet.rows.length; i += 1000) await onBatch(sheet.rows.slice(i, i + 1000) as Cell[][], sheet.header);
            return { header: sheet.header, rows: sheet.rows.length, sheet: null };
        };
    }
    const bulk = nodeRequire('../core/dataEngine/sources/spreadsheetFile/formats/bulkRead.mts') as typeof import('../core/dataEngine/sources/spreadsheetFile/formats/bulkRead.mts');
    const sheet = typeof fi.sheet === 'number' ? fi.sheet - 1 : (fi.sheet ?? null);
    const base = { format: format === 'tsv' ? 'csv' as const : format, sheet, maxUncompressedBytes: caps.maxInflated };
    let headerRow: Promise<number> | null = null;
    const headerRowOf = () => (headerRow ??= fi.headerRow
        ? Promise.resolve(fi.headerRow)
        : findHeaderRow(async (h) => (await bulk.readRowsInBatches(buffer, { ...base, headerRow: h, maxRows: 1 }, null)).header));
    return async (onBatch) => {
        // A failure of the caller's own batch work (a write) is passed on as it is, never read as an unreadable file.
        let own: { error: unknown } | null = null;
        const relay = onBatch && (async (rows: Cell[][], header: Cell[]) => {
            try { await onBatch(rows, header); } catch (e) { own = { error: e }; throw e; }
        });
        try {
            return await bulk.readRowsInBatches(buffer, { ...base, headerRow: await headerRowOf(), maxRows: limit }, relay);
        } catch (e) {
            if (own) throw (own as { error: unknown }).error;
            throw readProblem(e);
        }
    };
}
