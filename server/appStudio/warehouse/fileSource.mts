/**
 * A FILE SOURCE: a CSV, spreadsheet or JSON file among the app's attachments, loaded into a raw
 * table like any other source (kind "file", `file: { attachmentId, format, sheet?, headerRow,
 * skipRows }`).
 *
 *   skipRows   rows above the table that are not part of it (a title, an export note)
 *   headerRow  1: the first row of the table names the columns; 0: it does not, and the columns
 *              are called col_1, col_2, … (the first row is then data)
 *
 * Column names become keys the way a raw table's fields are named (sourceKeys.mts: lower_snake_case,
 * accents dropped, col_<n> for an empty or numeric name, _2 for a second column of the same name),
 * so the proposal of an inspection and the load agree. Every row carries its position among the file's
 * data rows (FILE_ROW_NUMBER), which a load writes to `_bf_row`.
 *
 * SIZE. The file is an attachment of the app, so it is at most DATA_LIMITS.MAX_ATTACHMENT_BYTES
 * (25 MiB) when it is uploaded. Its BYTES are read once and held while the reader lives
 * (fileBytes); its ROWS are not: they are parsed and handed out one batch at a time.
 *
 * PAGES. The page token is the number of data rows read before it. The first page is read on its
 * own (an inspection or a trial reads nothing more); the pages after it come from one read of the
 * file that waits for the load to take each batch (the bulk reader keeps a single slot, so the
 * parsed rows of a large file never sit in memory all at once). A load that stops taking pages lets
 * the read go after FILE_IDLE_MS, and a resumed load reads up to its page again.
 *
 * DELETES. `deletes: "tombstoneField"` with `tombstone: { field, values? }`: a row whose field holds
 * one of `values` (or, without values, a yes: true, 1, "yes", "y", "x", "deleted") marks the row of
 * that key as deleted instead of writing it (tombstoneTest; the load counts it as deleted).
 */

import { createRequire } from 'node:module';

import { FILE_ROW_NUMBER, fileConfigOf, type FileConfig } from './fileSourceRules.mts';
import type { SourceReader } from './loadRun.mts';
import { renamedOf, uniqueKeys, type Renamed } from './sourceKeys.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Cell = string | number | boolean | Date | null;
type Batch = { rows: Cell[][]; header: Cell[] };
type ReadFile = (onBatch: ((rows: Cell[][], header: Cell[]) => Promise<void>) | null, maxRows: number) => Promise<unknown>;

const PAGE_ROWS = 5000;
const FILE_IDLE_MS = 120_000;

// The block's rules, the row number and the tombstone test (pure, so the validator asks them there).
export { FILE_FORMATS, FILE_ROW_NUMBER, fileConfigOf, fileSourceErrors, tombstoneTest, type FileConfig } from './fileSourceRules.mts';

const headerNames = (header: readonly Cell[], named: boolean): string[] => header.map((cell) => (named && cell !== null ? String(cell instanceof Date ? cell.toISOString() : cell) : ''));

/** Column names as raw table keys (sourceKeys.mts: the same rule as a REST source's properties). */
export function columnKeys(header: readonly Cell[], named: boolean): string[] {
    return uniqueKeys(headerNames(header, named));
}

/** The columns whose name the table keeps for itself ("id"), with the key they got. */
function renamedColumns(header: readonly Cell[], named: boolean, keys: readonly string[]): { renamed?: Renamed[] } {
    const renamed = renamedOf(headerNames(header, named), keys);
    return renamed.length ? { renamed } : {};
}

const cellValue = (c: Cell): unknown => (c instanceof Date ? c.toISOString() : c);

/** Rows of cells as source rows, numbered from `first`. */
function asRows(cells: readonly Cell[][], keys: readonly string[], first: number): Obj[] {
    return cells.map((cs, i) => {
        const row: Obj = { [FILE_ROW_NUMBER]: first + i };
        keys.forEach((k, j) => { row[k] = cellValue(cs[j] ?? null); });
        return row;
    });
}

class StopRead extends Error {}

/** One read of the file that hands its batches out one at a time, as they are taken (the header says why). */
class PullRead {
    private queue: Array<Batch | null | { error: unknown }> = [];
    private wake: (() => void) | null = null;
    private resume: ((stop: boolean) => void) | null = null;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private closed = false;
    private idleMs: number;

    constructor(read: ReadFile, idleMs: number) {
        this.idleMs = idleMs;
        read(async (rows, header) => {
            if (this.closed) throw new StopRead();
            this.push({ rows, header });
            const stop = await new Promise<boolean>((r) => { this.resume = r; this.arm(); });
            if (stop) throw new StopRead();
        }, 0).then(() => this.push(null), (error) => this.push(error instanceof StopRead ? null : { error }));
    }

    private push(item: Batch | null | { error: unknown }): void {
        this.queue.push(item);
        const w = this.wake; this.wake = null; w?.();
    }

    private arm(): void {
        this.disarm();
        this.timer = setTimeout(() => this.close(), this.idleMs);
        this.timer.unref?.();
    }

    private disarm(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }

    /** The next batch, or null at the end of the file. */
    async next(): Promise<Batch | null> {
        if (this.closed) return null;
        this.disarm();
        const r = this.resume; this.resume = null; r?.(false);
        while (!this.queue.length) await new Promise<void>((w) => { this.wake = w; });
        const item = this.queue.shift() ?? null;
        if (item && 'error' in item) throw item.error;
        return item;
    }

    close(): void {
        this.closed = true;
        this.disarm();
        const r = this.resume; this.resume = null; r?.(true);
    }
}

/** A file's problem as a load's failure (status and code: the run fails with its sentence). */
function fileProblem(e: unknown): Error {
    const err = e as { status?: number; code?: string; message?: string };
    const code = err && typeof err.code === 'string' && /^[a-z_]+$/.test(err.code) ? err.code : 'file_unreadable';
    return Object.assign(new Error(code === 'header_missing' ? 'The file has no header row there: check the rows to skip.' : 'The file could not be read.'), { status: 422, code });
}

/**
 * The reader of a file source over a read of its cells (`read(onBatch, maxRows)`: the data rows
 * below the line the bulk reader takes as header). Exported for the tests, which give it a CSV.
 */
export function fileReader(read: ReadFile, cfg: Pick<FileConfig, 'headerRow'>, o: { pageRows?: number; idleMs?: number } = {}): SourceReader {
    const pageRows = o.pageRows ?? PAGE_ROWS;
    const named = cfg.headerRow !== 0;
    let stream: { at: number; pull: PullRead; carry: Cell[][]; header: Cell[] | null } | null = null;

    /** The first `n` rows, read on their own (the header row is data when it names nothing). */
    async function firstRows(n: number): Promise<{ cells: Cell[][]; header: Cell[]; more: boolean }> {
        const cells: Cell[][] = [];
        let header: Cell[] = [];
        const out = await read(async (rows, h) => { header = h; cells.push(...rows); }, named ? n : Math.max(1, n - 1)) as { truncated?: boolean; header?: Cell[] };
        if (!header.length && Array.isArray(out?.header)) header = out.header;
        return { cells: named ? cells : [header, ...cells], header, more: out?.truncated === true };
    }

    /** Pull rows from the one read until `n` are in or the file ends, from data row `at`. */
    async function pullRows(at: number, n: number): Promise<{ cells: Cell[][]; header: Cell[]; end: boolean }> {
        if (!stream || stream.at !== at) {
            stream?.pull.close();
            stream = { at: 0, pull: new PullRead(read, o.idleMs ?? FILE_IDLE_MS), carry: [], header: null };
            if (!named) stream.carry.push([]); // the header line, filled in below
        }
        const s = stream;
        while (s.at + s.carry.length < at + n) {
            const b = await s.pull.next();
            if (!b) break;
            if (!s.header) { s.header = b.header; if (!named) s.carry[0] = b.header; }
            s.carry.push(...b.rows);
            // Rows before `at` (a resumed load) are dropped as they come.
            if (s.at < at) { const drop = Math.min(at - s.at, s.carry.length); s.carry.splice(0, drop); s.at += drop; }
        }
        const cells = s.carry.splice(0, n);
        s.at += cells.length;
        const end = cells.length < n;
        if (end) { s.pull.close(); stream = null; }
        return { cells, header: s.header ?? [], end };
    }

    return async (page) => {
        const at = page ? Math.max(0, Number(page) || 0) : 0;
        try {
            if (at === 0) {
                const first = await firstRows(pageRows);
                const keys = columnKeys(first.header, named);
                return { rows: asRows(first.cells, keys, 1), next: first.more ? String(first.cells.length) : null, ...renamedColumns(first.header, named, keys) };
            }
            const got = await pullRows(at, pageRows);
            const keys = columnKeys(got.header, named);
            return { rows: asRows(got.cells, keys, at + 1), next: got.end ? null : String(at + got.cells.length) };
        } catch (e) {
            throw fileProblem(e);
        }
    };
}

/** The cells of a file through the bulk reader (or the JSON reader), below `skipRows` rows. */
export function bulkCells(buffer: Buffer, cfg: FileConfig): ReadFile {
    if (cfg.format === 'json') {
        const { readJson } = nodeRequire('../mailboxFileImportRead.mts') as typeof import('../mailboxFileImportRead.mts');
        return async (onBatch, maxRows) => {
            const sheet = readJson(buffer, maxRows);
            for (let i = 0; onBatch && i < sheet.rows.length; i += 1000) await onBatch(sheet.rows.slice(i, i + 1000) as Cell[][], sheet.header);
            return { header: sheet.header, rows: sheet.rows.length, truncated: sheet.truncated };
        };
    }
    const bulk = nodeRequire('../../core/dataEngine/sources/spreadsheetFile/formats/bulkRead.mts') as typeof import('../../core/dataEngine/sources/spreadsheetFile/formats/bulkRead.mts');
    const sheet = typeof cfg.sheet === 'number' ? cfg.sheet - 1 : (cfg.sheet ?? null);
    const format = cfg.format as 'csv' | 'xlsx' | 'xls' | 'ods';
    return (onBatch, maxRows) => bulk.readRowsInBatches(buffer, { format, sheet, headerRow: cfg.skipRows + 1, maxRows }, onBatch);
}

/**
 * The bytes of the file of a source: an attachment of the app that passed the malware scan, read
 * whole (the bulk reader parses a buffer; the attachment cap bounds it, see the header).
 */
async function fileBytes(app: { id: string; userId: string }, attachmentId: string): Promise<Buffer> {
    const store = nodeRequire('../../stores/studioAppDataStore') as { getAttachment: (id: string, a: string, o: string) => Promise<{ sha256?: string; scanned?: boolean; quarantined?: boolean } | null> };
    const att = await store.getAttachment(attachmentId, app.id, app.userId);
    if (!att || !att.sha256 || !att.scanned || att.quarantined) {
        throw Object.assign(new Error('The file of this source is not among the app\'s files, or has not passed the malware scan.'), { status: 409, code: 'file_missing' });
    }
    const storage = nodeRequire('../../stores/storageStore') as { buildStudioAppAttachmentKey: (o: string, a: string, s: string, id: string) => string; streamFile: (k: string) => Promise<{ stream: AsyncIterable<Buffer> }> };
    const { stream } = await storage.streamFile(storage.buildStudioAppAttachmentKey(app.userId, app.id, att.sha256, attachmentId));
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

/** The reader of a file source: its bytes once, then fileReader over them. */
export function fileSourceReader(connector: Obj, app: { id: string; userId: string }): SourceReader {
    const cfg = fileConfigOf(connector);
    if (!cfg) return async () => { throw Object.assign(new Error('This file source names no file.'), { status: 409, code: 'file_missing' }); };
    let reader: SourceReader | null = null;
    return async (page, since) => {
        reader ??= fileReader(bulkCells(await fileBytes(app, cfg.attachmentId), cfg), cfg);
        return reader(page, since);
    };
}
