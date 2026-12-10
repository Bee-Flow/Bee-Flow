/**
 * What a mailbox connector brings in, shown before anything is written: the newest messages as
 * the rows they would become ("Test it"), and the newest attached file that matches the import,
 * with the table it proposes ("Create a table from this file").
 *
 * Nothing is written. The mailbox is read with the identity a sync uses (the app owner), so the
 * routes that call this are owner-only (routes/studioAppMailImport.mts). A file passes the same
 * guard ladder as on import before it is parsed (mailboxFileImportRun.mts fetchChecked: format by
 * name, size before and after the download, a byte sniff, the malware scan). No file content and
 * no mail content goes into a log line.
 *
 * Limits (whole numbers; 0 means the default ceiling of the reader):
 *   STUDIO_MAIL_SAMPLE_MESSAGES      messages "Test it" shows (default 10)
 *   STUDIO_MAIL_IMPORT_SAMPLE_ROWS   rows of a file the type detection reads (default 500)
 *   STUDIO_MAIL_IMPORT_PREVIEW_ROWS  rows of a file the preview shows (default 20)
 *   STUDIO_MAIL_IMPORT_FILTER_SCAN   with a row filter, rows of a file read to find the rows it keeps
 *                                    (mailboxSampleFilter.mts; default 5000)
 *
 * With a row filter (`rowFilter`, mailboxFileImportFilter.mts) the file shows the rows the filter
 * keeps, and the type detection, the key proposal and the fit look at those rows only: they are the
 * rows the table gets. `filter` says how many of the rows read passed.
 */

import { createRequire } from 'node:module';
import { envCap } from '../utils/envNumber.mts';
import { valueShapeProblem } from '../core/dataEngine/fieldFormats.mts';
import {
    DEFAULT_SAMPLE_ROWS, detectColumns, fieldKinds, findHeaderRow, proposeTable, tableNameFrom, type DetectedColumn,
} from './columnTypeDetect.mts';
import { attachmentGrainOf, formatOfFile, importCandidates, planColumns, type Candidate, type FileImportConfig, type ImportField } from './mailboxFileImport.mts';
import { fetchChecked, importCaps, type ImportDeps } from './mailboxFileImportRun.mts';
import { readJson } from './mailboxFileImportRead.mts';
import { fileImportKey } from '../stores/studioAppData/mailFileImports.mts';
import { filterSampleRows, filterScanRows, filterText } from './mailboxSampleFilter.mts';

const nodeRequire = createRequire(import.meta.url);
const cells = nodeRequire('../core/dataEngine/sources/spreadsheetFile/cells') as {
    isBlank: (v: unknown) => boolean; hasTime: (d: Date) => boolean; isoDate: (d: Date) => string; isoDateTime: (d: Date) => string;
    readCell: (raw: unknown, entry: { type?: string }) => unknown;
};

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Identity = { provider: string; tokens: unknown; onRefresh: unknown; mailbox: { address?: string } };
type Grain = { rows?: unknown[] };
type RunResult = { grains?: Grain[]; meta?: Obj };

export type SampleDeps = Pick<ImportDeps, 'getAttachmentBytes' | 'scanBuffer' | 'env' | 'importedKeys'> & {
    runConnector?: (connector: Obj, ctx: Obj) => Promise<RunResult>;
    resolveMailboxIdentity?: (connector: Obj, opts: { app: App; viewerId: string }) => Promise<Identity>;
    listSheets?: (buffer: Buffer, format: string) => Promise<Array<{ name: string | null; hidden?: boolean }>>;
    readSheet?: (buffer: Buffer, opts: Obj) => Promise<SheetRead>;
};

type SheetRead = { header: unknown[]; rows: unknown[][]; sheet?: string | null; dateCols?: Set<number>; numFmts?: Map<number, string>; truncated?: boolean };

export function sampleCaps(env: Record<string, string | undefined> = process.env) {
    const or = (n: number, fallback: number) => (n > 0 ? n : fallback);
    return {
        messages: or(envCap('STUDIO_MAIL_SAMPLE_MESSAGES', 10, env), 10),
        sampleRows: or(envCap('STUDIO_MAIL_IMPORT_SAMPLE_ROWS', DEFAULT_SAMPLE_ROWS, env), DEFAULT_SAMPLE_ROWS),
        previewRows: or(envCap('STUDIO_MAIL_IMPORT_PREVIEW_ROWS', 20, env), 20),
    };
}

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The connector as a flat read of messages and their attachment metadata, no bodies. */
async function readMail(app: App, connector: Obj, maxPerRun: number | undefined, deps: SampleDeps) {
    const run = deps.runConnector || nodeRequire('./connectors').runConnector;
    const flat = { ...connector, groupIntoThreads: false, includeBody: false, includeAttachmentMeta: true, ...(maxPerRun ? { maxPerRun } : {}) };
    const result: RunResult = await run(flat, { app, viewerId: app.userId, params: {}, systemArgs: {}, trace: true });
    const messages = (Array.isArray(result?.grains?.[0]?.rows) ? result.grains[0].rows : []).filter(isObject);
    const attachments = attachmentGrainOf(result?.grains, flat);
    return { messages, attachments, flat, mailbox: str(result?.meta?.mailbox) || null };
}

const newestFirst = (a: Obj, b: Obj) => str(b.received_at).localeCompare(str(a.received_at));

/** "Test it" for a mailbox: the newest messages as the rows they would become, each with its files. */
export async function mailSample(app: App, connector: Obj, deps: SampleDeps = {}) {
    const { messages: cap } = sampleCaps(deps.env);
    const { messages, attachments, mailbox } = await readMail(app, connector, cap, deps);
    const filesOf = new Map<string, Obj[]>();
    for (const a of attachments) {
        if (a.is_inline) continue;
        const id = str(a.provider_message_id);
        const format = formatOfFile(a.filename, a.mime_type);
        filesOf.set(id, [...(filesOf.get(id) || []), { name: str(a.filename), type: format || str(a.mime_type) || 'file', size: Number(a.size) || 0, importable: !!format }]);
    }
    return {
        mailbox,
        folder: str(connector.folder) || 'inbox',
        messages: [...messages].sort(newestFirst).slice(0, cap).map((m) => ({
            subject: str(m.subject), fromName: str(m.from_name), fromEmail: str(m.from_email), receivedAt: str(m.received_at) || null,
            hasAttachments: Boolean(m.has_attachments), attachments: filesOf.get(str(m.provider_message_id)) || [],
        })),
    };
}

// ── The newest matching file ────────────────────────────────────────────────

export type FileSampleSettings = Pick<FileImportConfig, 'fileTypes' | 'nameContains' | 'sheet' | 'headerRow' | 'columns' | 'fileNameField'> & {
    /** The fields of the table the rows would go into, for the fit; absent when there is none yet. */
    fields?: ImportField[];
    /** The row filter being edited: the sample shows the rows it keeps. */
    rowFilter?: string;
};

/** A cell as the preview grid shows it. */
function cellText(v: unknown): string {
    if (v instanceof Date) return cells.hasTime(v) ? cells.isoDateTime(v) : cells.isoDate(v);
    if (v === null || v === undefined) return '';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** The newest candidate and the message it came with. */
function newestCandidate(messages: Obj[], attachments: ReturnType<typeof attachmentGrainOf>, settings: FileSampleSettings) {
    const byId = new Map(messages.map((m) => [str(m.provider_message_id), m]));
    const candidates = importCandidates(attachments, { tableId: '', ...settings } as FileImportConfig);
    const sorted = [...candidates].sort((a, b) => newestFirst(byId.get(a.messageId) || {}, byId.get(b.messageId) || {}));
    const pick = sorted[0] || null;
    return { pick, found: candidates.length, message: pick ? byId.get(pick.messageId) || {} : {} };
}

function sheetIndex(sheet: unknown): string | number | null {
    return typeof sheet === 'number' ? sheet - 1 : (typeof sheet === 'string' && sheet ? sheet : null);
}

/** A workbook or CSV read for the sample: the header row as given, else found. */
async function readSpreadsheet(buffer: Buffer, candidate: Candidate, settings: FileSampleSettings, maxRows: number, deps: SampleDeps) {
    const formats = nodeRequire('../core/dataEngine/sources/spreadsheetFile/formats');
    const read = deps.readSheet || ((b: Buffer, o: Obj) => formats.readSheet(b, o));
    const list = deps.listSheets || ((b: Buffer, f: string) => formats.listSheets(b, f));
    const format = candidate.format === 'tsv' ? 'csv' : candidate.format;
    const sheets = format === 'csv' ? [] : (await list(buffer, format)).filter((s: { hidden?: unknown; name?: unknown }) => !s.hidden && s.name).map((s: { name?: unknown }) => String(s.name));
    const sheet = sheetIndex(settings.sheet);
    // Each try reads a handful of rows only.
    const headerRow = settings.headerRow || await findHeaderRow(async (h) => (await read(buffer, { format, sheet, headerRow: h, maxRows: 1 })).header);
    const sheetRead = await read(buffer, { format, sheet, headerRow, maxRows });
    return { ...sheetRead, sheets, headerRow, detectedHeaderRow: !settings.headerRow };
}

/** Which column of the file lands in which field, and how many sampled values would not fit. */
export function fitToTable(header: unknown[], rows: unknown[][], fields: ImportField[], columns: Record<string, string> | undefined) {
    const plan = planColumns(header, { id: 'target', key: 'target', fields }, columns);
    const fieldOf = new Map([...plan.byField.entries()].map(([key, index]) => [index, key]));
    const byKey = new Map(fields.map((f) => [f.key, f]));
    return header.map((h, index) => {
        const key = fieldOf.get(index) || null;
        const field = key ? byKey.get(key) : undefined;
        let misfits = 0;
        if (field) {
            const type = ['number', 'date', 'datetime', 'bool'].includes(String(field.type)) ? field.type : 'text';
            for (const r of rows) {
                if (cells.isBlank(r[index])) continue;
                const value = cells.readCell(r[index], { type });
                if (value === null || (field.format && valueShapeProblem(field, value, String(key)) !== null)) misfits += 1;
            }
        }
        return { column: cellText(h), field: key, fieldName: field?.name || key, misfits };
    });
}

type ReadFile = { header: unknown[]; rows: unknown[][]; sheet: string | null; sheets: string[]; headerRow: number | null; detectedHeaderRow: boolean; dateCols?: Set<number>; numFmts?: Map<number, string> };

async function readSampleFile(buffer: Buffer, candidate: Candidate, settings: FileSampleSettings, maxRows: number, deps: SampleDeps): Promise<ReadFile> {
    if (candidate.format === 'json') {
        const j = readJson(buffer, maxRows);
        return { header: j.header, rows: j.rows, sheet: null, sheets: [], headerRow: null, detectedHeaderRow: false };
    }
    const s = await readSpreadsheet(buffer, candidate, settings, maxRows, deps);
    return { header: s.header, rows: s.rows, sheet: s.sheet ?? null, sheets: s.sheets, headerRow: s.headerRow, detectedHeaderRow: s.detectedHeaderRow, dateCols: s.dateCols, numFmts: s.numFmts };
}

/** A reader's refusal as a problem the screen shows. */
function readProblem(err: unknown): { code: string; message: string } {
    const e = err as { status?: number; code?: string; message?: string };
    if (e?.status === 422 && typeof e.code === 'string') return { code: e.code, message: String(e.message).slice(0, 200) };
    if (e?.code === 'sheet_missing' || e?.code === 'header_missing') return { code: e.code, message: String(e.message).slice(0, 200) };
    return { code: 'unreadable', message: 'The file could not be read as a spreadsheet.' };
}

/** Column kinds a row key is usually made of (an article number, a code); never an amount or a date. */
const KEY_KINDS: readonly string[] = ['text', 'whole'];

/**
 * A proposal for the column rows are matched on: the first text or whole-number column that is
 * filled and different on every sampled row. Only a proposal: the sample is the first rows.
 */
export function proposedKeyOf(rows: unknown[][], columns: DetectedColumn[]): { proposedKey?: { field: string; column: string } } {
    if (rows.length < 2) return {};
    for (const [index, c] of columns.entries()) {
        if (!c.header || !KEY_KINDS.includes(String(c.kind))) continue;
        const values = rows.map((r) => cellText(r[index]).trim());
        if (values.every((v) => v !== '') && new Set(values).size === values.length) return { proposedKey: { field: c.key, column: c.header } };
    }
    return {};
}

/**
 * Whether the connector's import log has this file as imported (`alreadyImported`), so the screen
 * can say a file is in already before anyone imports it. A log that cannot be read leaves it out:
 * the sample never fails on it.
 */
async function importedFlag(app: App, connector: Obj, pick: Candidate, deps: SampleDeps): Promise<{ alreadyImported?: boolean }> {
    const lookup = deps.importedKeys
        || ((a: App, c: string, ids: string[]) => nodeRequire('../stores/studioAppData/mailFileImports.mts').mailFileImportStore().importedKeys(a.id, c, ids));
    try {
        const keys: Set<string> = await lookup(app, String(connector.id), [pick.messageId]);
        return { alreadyImported: keys.has(fileImportKey(pick.messageId, pick.name, pick.size)) };
    } catch {
        return {};
    }
}

/**
 * The newest attached file that matches the import settings: its mail, its sheets, the header row,
 * the first rows, the proposed table, (with `settings.fields`) how it fits an existing table, and
 * whether the import log has it as imported.
 */
export async function fileSample(app: App, connector: Obj, settings: FileSampleSettings, deps: SampleDeps = {}) {
    const caps = sampleCaps(deps.env);
    const { messages, attachments, flat } = await readMail(app, connector, undefined, deps);
    const { pick, found, message } = newestCandidate(messages, attachments, settings);
    if (!pick) return { filesFound: 0, file: null };
    const mail = { subject: str(message.subject), from: str(message.from_name) || str(message.from_email), receivedAt: str(message.received_at) || null };
    const file = { name: pick.name, format: pick.format, size: pick.size };
    const imported = await importedFlag(app, connector, pick, deps);
    const resolve = deps.resolveMailboxIdentity || nodeRequire('./mailboxIdentity').resolveMailboxIdentity;
    const identity = await resolve(flat, { app, viewerId: app.userId });
    let read: ReadFile;
    try {
        const buffer = await fetchChecked(pick, identity, importCaps(deps.env).maxBytes, deps as ImportDeps);
        const maxRows = filterText(settings) ? Math.max(caps.sampleRows, filterScanRows(deps.env)) : caps.sampleRows;
        read = await readSampleFile(buffer, pick, settings, maxRows, deps);
    } catch (e) {
        return { filesFound: found, file, ...imported, message: mail, problem: readProblem(e) };
    }
    return { filesFound: found, file, ...imported, message: mail, ...sampleOfRead(read, pick.name, settings, caps) };
}

/** What the sample shows of a file that was read: with a row filter, of the rows it keeps. */
function sampleOfRead(read: ReadFile, fileName: string, settings: FileSampleSettings, caps: ReturnType<typeof sampleCaps>) {
    const fields = Array.isArray(settings.fields) && settings.fields.length ? settings.fields : undefined;
    const extra = settings.fileNameField ? { [settings.fileNameField]: fileName } : {};
    const { rows: kept, filter } = filterSampleRows(read, settings, fields, extra);
    // The kinds are judged on the rows the table gets; on every row read when the filter keeps none.
    const rows = (kept.length ? kept : read.rows).slice(0, caps.sampleRows);
    const columns = detectColumns(read.header, rows, { dateCols: read.dateCols, numFmts: read.numFmts, sampleRows: caps.sampleRows });
    return {
        sheets: read.sheets, sheet: read.sheet, headerRow: read.headerRow, detectedHeaderRow: read.detectedHeaderRow,
        header: read.header.map(cellText),
        rows: kept.slice(0, caps.previewRows).map((r) => read.header.map((_, i) => cellText(r[i]))),
        rowsRead: read.rows.length,
        ...(filter ? { filter } : {}),
        columns,
        proposal: proposeTable(tableNameFrom(fileName, read.sheet), columns),
        ...proposedKeyOf(rows, columns),
        kinds: fieldKinds(),
        ...(fields ? { fit: fitToTable(read.header, rows, fields, settings.columns) } : {}),
    };
}
