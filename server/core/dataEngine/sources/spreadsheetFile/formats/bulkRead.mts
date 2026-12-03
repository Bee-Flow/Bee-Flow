/**
 * READING A WHOLE SHEET IN BATCHES, for a caller that writes the rows into a table (the mailbox
 * file import, appStudio/mailboxFileImportRun.mts). The live spreadsheet mirror keeps using
 * ./index.js `readSheet`, with its own 10,000-row cap; nothing here changes that path.
 *
 * Memory stays bounded by the batch, not by the file:
 *   csv        the text is decoded once and scanned record by record (csv.scanRecords);
 *   xlsx/xlsm  exceljs's streaming workbook reader: the sheet XML is inflated and parsed as it
 *              streams, shared strings are cached, nothing else of the workbook is kept;
 *   xls/ods    no streaming reader exists in the libraries the server ships: SheetJS parses the
 *              whole sheet (under ./index.js's parse limiter), then the rows go out in batches.
 *              An .xls sheet holds at most 65,536 rows, so this stays small for .xls.
 *
 * Measured on a generated 300,000 × 7 .xlsx (28.5 MB packed, 103 MB sheet XML), Node 22:
 *   SheetJS full parse        8.2 s, 836 MB RSS, event loop blocked for the whole parse
 *   SheetJS dense parse       6.1 s, 638 MB RSS, blocked likewise
 *   exceljs streaming reader  4.2 s, 205 MB peak RSS, longest event-loop stall 17 ms
 * which is why .xlsx goes through the streaming reader here.
 *
 * The rows are the reader's contract (./index.js): the header row at `headerRow`, rows above
 * it ignored, columns up to the last non-empty header cell (at most `maxCols`), blank rows
 * dropped, cells string | number | boolean | Date (UTC wall clock) | null.
 *
 * Bulk reads have a concurrency limiter of their own (SPREADSHEET_BULK_READ_CONCURRENCY,
 * default 1, 0 = no limit), so a long import never holds a slot of the mirror's parse limiter,
 * and two large workbooks never hold their shared-string tables in memory at the same time
 * (appStudio/mailboxFileImportRun.mts derives its file-size default from one at a time).
 */

import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { envInt } from '../../../../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { SpreadsheetSourceError } = nodeRequire('../errors') as { SpreadsheetSourceError: new (status: number, code: string, message: string, extra?: Record<string, unknown>) => Error };
const { headerText } = nodeRequire('../columns') as { headerText: (cell: unknown) => string };

export type Cell = string | number | boolean | Date | null;
export type BulkFormat = 'xlsx' | 'xlsm' | 'xls' | 'ods' | 'csv';
export type BulkReadOpts = {
    format: BulkFormat;
    /** A worksheet name, its 0-based position, or null for the first. */
    sheet?: string | number | null;
    headerRow?: number;
    /** Stop after this many data rows (`truncated` then says there were more); 0 reads them all. */
    maxRows?: number;
    maxCols?: number;
    batchSize?: number;
    /** The zip guard's cap on the inflated size of an .xlsx; 0 = the guard's own default. */
    maxUncompressedBytes?: number;
};
export type BulkReadResult = { sheet: string | null; header: Cell[]; rows: number; truncated: boolean };
/** Called with each batch of data rows, in file order; the read waits for it. */
export type OnBatch = (rows: Cell[][], header: Cell[]) => Promise<void> | void;

type SourceRow = { n: number; cells: unknown[] };

export const DEFAULT_BATCH = 1000;
const MAX_COLS_DEFAULT = 100;

// ── The limiter ─────────────────────────────────────────────────────────────

let inFlight = 0;
const waiting: Array<() => void> = [];

function concurrency(): number {
    return envInt('SPREADSHEET_BULK_READ_CONCURRENCY', 1, { min: 0 });
}

async function withBulkSlot<T>(fn: () => Promise<T>): Promise<T> {
    const limit = concurrency();
    if (limit > 0 && inFlight >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    inFlight += 1;
    try {
        return await fn();
    } finally {
        inFlight -= 1;
        waiting.shift()?.();
    }
}

// ── Cells ───────────────────────────────────────────────────────────────────

/** One exceljs cell value as a reader cell. */
export function excelCell(v: unknown): Cell {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string' || typeof v === 'boolean') return v;
    return typeof v === 'object' ? objectCell(v as Record<string, unknown>) : null;
}

/** A rich-text, formula, hyperlink or error cell: its text or cached result; an error reads as empty. */
function objectCell(o: Record<string, unknown>): Cell {
    if ('error' in o) return null;
    if (Array.isArray(o.richText)) return o.richText.map((r) => String((r as { text?: unknown })?.text ?? '')).join('');
    if ('result' in o) return excelCell(o.result);
    if ('formula' in o || 'sharedFormula' in o) return null;
    return typeof o.text === 'string' ? o.text : null;
}

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

// ── Sources: every row of the chosen sheet, in order ─────────────────────────

async function* csvRows(buffer: Buffer): AsyncGenerator<SourceRow> {
    const csv = nodeRequire('./csv') as {
        decode: (b: Buffer) => { text: string };
        sniffDelimiter: (t: string) => string;
        scanRecords: (t: string, d: string) => Iterable<{ fields: string[] }>;
        unprefixField: (f: string) => string;
    };
    const { text } = csv.decode(buffer);
    let n = 0;
    for (const rec of csv.scanRecords(text, csv.sniffDelimiter(text))) {
        n += 1;
        yield { n, cells: rec.fields.map((f) => (f === '' ? null : csv.unprefixField(f))) };
        if (n % DEFAULT_BATCH === 0) await yieldToLoop();
    }
}

function sheetMissing(message: string): Error {
    return new SpreadsheetSourceError(404, 'sheet_missing', message);
}

/** Is the worksheet at `position` the one asked for (a name, a 0-based position, or the first)? */
function isWanted(sheet: string | number | null | undefined, position: number, name: string): boolean {
    if (sheet === null || sheet === undefined || sheet === '') return position === 0;
    return typeof sheet === 'number' ? position === sheet : name === String(sheet);
}

function missingSheet(sheet: string | number | null | undefined, names: string[]): Error {
    return sheetMissing(typeof sheet === 'string'
        ? `The workbook has no worksheet called "${sheet}" (it has: ${names.slice(0, 10).join(', ')}).`
        : (names.length ? `The workbook has no worksheet #${Number(sheet) + 1}.` : 'The workbook has no worksheets.'));
}

async function assertWorkbookPackage(buffer: Buffer, maxUncompressedBytes: number): Promise<void> {
    const sheetjs = nodeRequire('./sheetjs') as {
        isZipPackage: (b: Buffer) => boolean;
        assertSafeWorkbookPackage: (b: Buffer, o?: { maxUncompressedBytes?: number }) => Promise<void>;
    };
    if (!sheetjs.isZipPackage(buffer)) {
        throw new SpreadsheetSourceError(415, 'format_unsupported', 'This file is not a valid .xlsx (it is not a ZIP package) — was it saved under the wrong extension?');
    }
    await sheetjs.assertSafeWorkbookPackage(buffer, maxUncompressedBytes > 0 ? { maxUncompressedBytes } : {});
}

type StreamSheet = AsyncIterable<{ number: number; values: unknown }> & { name: unknown };

/** The rows of the wanted worksheet as exceljs streams them; the other worksheets are read past. */
async function* wantedRows(reader: AsyncIterable<StreamSheet>, sheet: string | number | null | undefined, picked: { name: string | null }, names: string[]): AsyncGenerator<SourceRow> {
    let position = -1;
    for await (const ws of reader) {
        position += 1;
        names.push(String(ws.name));
        const wanted = isWanted(sheet, position, String(ws.name));
        if (wanted) picked.name = String(ws.name);
        for await (const row of ws) {
            if (wanted) yield { n: Number(row.number), cells: (Array.isArray(row.values) ? row.values.slice(1) : []) as unknown[] };
        }
        if (wanted) return;
    }
    throw missingSheet(sheet, names);
}

async function* xlsxRows(buffer: Buffer, sheet: string | number | null | undefined, maxUncompressedBytes: number, picked: { name: string | null }): AsyncGenerator<SourceRow> {
    await assertWorkbookPackage(buffer, maxUncompressedBytes);
    const ExcelJS = nodeRequire('exceljs');
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buffer]), {
        sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'cache', worksheets: 'emit', entries: 'emit',
    });
    try {
        yield* wantedRows(reader, sheet, picked, []);
    } catch (e) {
        const err = e as { code?: unknown; message?: unknown };
        if (typeof err?.code === 'string' && (err.code.startsWith('spreadsheet_') || err.code === 'sheet_missing')) throw e;
        throw new SpreadsheetSourceError(422, 'spreadsheet_rejected', `The .xlsx file could not be read: ${String(err?.message ?? e).slice(0, 120)}`);
    }
}

/**
 * True when the package stores a worksheet before xl/workbook.xml. Excel writes the workbook
 * part first; some generators do not, and exceljs's streaming reader then meets a sheet it
 * cannot name yet (and fails on it). Such a file is read whole by SheetJS instead.
 */
async function sheetsBeforeWorkbook(buffer: Buffer): Promise<boolean> {
    const JSZip = nodeRequire('jszip') as { loadAsync: (b: Buffer) => Promise<{ files: Record<string, unknown> }> };
    let names: string[];
    try {
        names = Object.keys((await JSZip.loadAsync(buffer)).files);
    } catch {
        return false;                       // the streaming reader reports the broken package
    }
    const workbook = names.indexOf('xl/workbook.xml');
    const firstSheet = names.findIndex((n) => n.startsWith('xl/worksheets/sheet'));
    return firstSheet >= 0 && (workbook < 0 || firstSheet < workbook);
}

// ── The driver ──────────────────────────────────────────────────────────────

type DriveOpts = { headerRow: number; maxRows: number; maxCols: number; batchSize: number };

/** The header and the data rows of a row source, in batches. */
async function drive(source: AsyncIterable<SourceRow>, picked: { name: string | null }, o: DriveOpts, onBatch: OnBatch | null): Promise<BulkReadResult> {
    let header: Cell[] | null = null;
    let span = 0;
    let rows = 0;
    let batch: Cell[][] = [];
    const flush = async () => { if (batch.length && onBatch && header) await onBatch(batch, header); batch = []; };
    for await (const { n, cells } of source) {
        if (n < o.headerRow) continue;
        if (!header) {
            if (n > o.headerRow) break;
            span = Math.min(o.maxCols, cells.reduce<number>((last, c, i) => (headerText(cellOf(c)) !== '' ? i + 1 : last), 0));
            if (!span) break;
            header = Array.from({ length: span }, (_, i) => cellOf(cells[i]));
            continue;
        }
        const row = Array.from({ length: span }, (_, i) => cellOf(cells[i]));
        if (row.every((c) => c === null || (typeof c === 'string' && c.trim() === ''))) continue;
        if (o.maxRows > 0 && rows >= o.maxRows) { await flush(); return { sheet: picked.name, header, rows, truncated: true }; }
        rows += 1;
        batch.push(row);
        if (batch.length >= o.batchSize) await flush();
    }
    if (!header) {
        throw new SpreadsheetSourceError(422, 'header_missing', 'The file has no header row there — pick the row that holds the column names.');
    }
    await flush();
    return { sheet: picked.name, header, rows, truncated: false };
}

function cellOf(v: unknown): Cell {
    return excelCell(v);
}

/** .xls / .ods: SheetJS reads the sheet whole (under the parse limiter), the rows then go out in batches. */
async function readWhole(buffer: Buffer, opts: Required<Pick<BulkReadOpts, 'format'>> & BulkReadOpts, o: DriveOpts, onBatch: OnBatch | null): Promise<BulkReadResult> {
    const formats = nodeRequire('./index') as { withSlot: <T>(fn: () => Promise<T>) => Promise<T> };
    const sheetjs = nodeRequire('./sheetjs') as { readSheet: (b: Buffer, o: Record<string, unknown>) => Promise<{ sheet: string; header: Cell[]; rows: Cell[][]; truncated: boolean }> };
    const cap = o.maxRows > 0 ? o.maxRows : Number.MAX_SAFE_INTEGER;
    const read = await formats.withSlot(() => sheetjs.readSheet(buffer, { format: opts.format, sheet: opts.sheet ?? null, headerRow: o.headerRow, maxRows: cap, maxCols: o.maxCols }));
    for (let i = 0; onBatch && i < read.rows.length; i += o.batchSize) await onBatch(read.rows.slice(i, i + o.batchSize), read.header);
    return { sheet: read.sheet, header: read.header, rows: read.rows.length, truncated: read.truncated };
}

/**
 * Read one worksheet whole and hand its data rows to `onBatch` in batches of `batchSize`.
 * With `onBatch` null the rows are only counted (a first pass that checks the whole file
 * reads before anything is written).
 */
export async function readRowsInBatches(buffer: Buffer, opts: BulkReadOpts, onBatch: OnBatch | null): Promise<BulkReadResult> {
    if (!Buffer.isBuffer(buffer)) throw new TypeError('bulkRead: a Buffer is required');
    const o: DriveOpts = {
        headerRow: Math.max(1, Math.floor(Number(opts.headerRow) || 1)),
        maxRows: Math.max(0, Math.floor(Number(opts.maxRows) || 0)),
        maxCols: Math.max(1, Math.floor(Number(opts.maxCols) || MAX_COLS_DEFAULT)),
        batchSize: Math.max(1, Math.floor(Number(opts.batchSize) || DEFAULT_BATCH)),
    };
    return withBulkSlot(async () => {
        if (opts.format === 'csv') return drive(csvRows(buffer), { name: null }, o, onBatch);
        if (opts.format === 'xlsx' || opts.format === 'xlsm') {
            if (await sheetsBeforeWorkbook(buffer)) return readWhole(buffer, opts, o, onBatch);
            const picked = { name: null as string | null };
            return drive(xlsxRows(buffer, opts.sheet ?? null, opts.maxUncompressedBytes || 0, picked), picked, o, onBatch);
        }
        if (opts.format === 'xls' || opts.format === 'ods') return readWhole(buffer, opts, o, onBatch);
        throw new SpreadsheetSourceError(415, 'format_unsupported', `Files of type "${String(opts.format)}" cannot be read as a spreadsheet.`);
    });
}

/** For tests: how busy the bulk reader is. */
export function bulkLimiterState(): { inFlight: number; waiting: number; limit: number } {
    return { inFlight, waiting: waiting.length, limit: concurrency() };
}
