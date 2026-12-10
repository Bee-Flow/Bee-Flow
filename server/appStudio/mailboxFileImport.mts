/**
 * A mailbox connector's FILE IMPORT, the parts with no I/O: what the setting looks
 * like, which attachments of a sync it takes, and how the rows of a parsed file
 * land on the columns of an app table.
 *
 *   connector.fileImport = {
 *     tableId,                 the app table the rows go into
 *     fileTypes?,              xlsx | xls | csv | tsv | json (default: all of them)
 *     nameContains?,           only files whose name contains this text (any case)
 *     sheet?,                  a worksheet name, or its position from 1 (default: the first)
 *     headerRow?,              the row that holds the column names, from 1 (default 1)
 *     columns?,                { fieldKey: 'Header in the file' } (default: by name)
 *     fileNameField?,          a text field that gets the attachment's file name
 *     matchOn?,                field keys whose values identify a row (default: none, every row is added)
 *     removeMissing?,          rows earlier imports added that the new file lacks are removed (default false)
 *     rowFilter?,              a formula that decides per row of the file whether it is imported
 *                              (mailboxFileImportFilter.mts; default: every row)
 *   }
 *
 * The rules, decided once here so the validator, the sync, the preview and the AI
 * builder agree:
 *   - Which sheet: the named one, else the given position, else the first.
 *   - Header row: one row of column names; rows above it are ignored, blank rows dropped.
 *   - Columns: a field takes the header the setting names for it, else the header whose
 *     name matches the field's name or key (case, spaces and punctuation ignored).
 *     A column no field takes is IGNORED and reported; a field no column fills stays empty.
 *     A file where no column matches any field is refused rather than written as empty rows.
 *   - A cell that does not fit its field (text in a number field, a non-address in an e-mail
 *     field) is left empty and counted, so one odd cell never refuses the whole file.
 *
 * Text from the file is compared with string operations only, never with a regular expression.
 */

import { createRequire } from 'node:module';
import { valueShapeProblem } from '../core/dataEngine/fieldFormats.mts';
import { rowFilterProblem } from './mailboxFileImportFilter.mts';

const nodeRequire = createRequire(import.meta.url);
const { readCell } = nodeRequire('../core/dataEngine/sources/spreadsheetFile/cells') as {
    readCell: (raw: unknown, entry: { type?: string }) => string | number | boolean | null;
};

export const IMPORT_FORMATS = ['xlsx', 'xls', 'csv', 'tsv', 'json'] as const;
export type ImportFormat = typeof IMPORT_FORMATS[number];

/** The field types a column of a file can fill. */
export const IMPORTABLE_FIELD_TYPES: readonly string[] = Object.freeze(['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select']);

export const MAX_NAME_FILTER_LEN = 100;
export const MAX_HEADER_LEN = 200;
export const MAX_SHEET_NAME_LEN = 100;
export const MAX_SHEET_POSITION = 100;
export const MAX_HEADER_ROW = 50;
/** Fields one key may span. */
export const MAX_KEY_FIELDS = 5;

/** A provider's content type, for a file whose name carries no extension. */
const FORMAT_BY_MIME: Readonly<Record<string, ImportFormat>> = Object.freeze({
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel': 'xls',
    'text/csv': 'csv',
    'application/csv': 'csv',
    'text/tab-separated-values': 'tsv',
    'application/json': 'json',
});

export type FileImportConfig = {
    tableId: string;
    fileTypes?: ImportFormat[];
    nameContains?: string;
    sheet?: string | number;
    headerRow?: number;
    columns?: Record<string, string>;
    fileNameField?: string;
    matchOn?: string[];
    removeMissing?: boolean;
    rowFilter?: string;
};

type Obj = Record<string, unknown>;
export type ImportField = { key: string; name?: string; type?: string; required?: boolean; format?: string };
export type ImportTable = { id: string; key: string; name?: string; fields?: ImportField[]; source?: { kind?: string; mode?: string } | null };

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasControlChar = (s: string): boolean => [...s].some((ch) => (ch.codePointAt(0) ?? 0) < 32);

/** The file's format, by its extension first and the provider's content type second; null when it is none of ours. */
export function formatOfFile(name: unknown, mime: unknown): ImportFormat | null {
    const n = String(name ?? '').trim().toLowerCase();
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 ? n.slice(dot + 1) : '';
    if ((IMPORT_FORMATS as readonly string[]).includes(ext)) return ext as ImportFormat;
    if (ext) return null;
    const m = String(mime ?? '').toLowerCase().split(';')[0].trim();
    return FORMAT_BY_MIME[m] || null;
}

/**
 * The comparable form of a column name: lower case, accents dropped, and only letters
 * and digits kept, so "Unit price (€)", "unit_price" and "UnitPrice" are the same.
 */
export function headerKey(text: unknown): string {
    const folded = String(text ?? '').normalize('NFKD').toLowerCase();
    let out = '';
    for (const ch of folded) {
        const c = ch.codePointAt(0) ?? 0;
        if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) out += ch;
        else if (c > 127 && !(c >= 0x300 && c <= 0x36f) && ch.toUpperCase() !== ch.toLowerCase()) out += ch;
    }
    return out;
}

// ── The setting ─────────────────────────────────────────────────────────────

/** The table a fileImport writes into, or the refusal. */
function targetTableErrors(fi: Obj, connector: Obj, tablesById: Map<string, ImportTable>, where: string): { table: ImportTable | null; errors: string[] } {
    const tableId = fi.tableId;
    if (typeof tableId !== 'string' || !tableId) return { table: null, errors: [`${where}.tableId must name the table the rows go into`] };
    const table = tablesById.get(tableId) || null;
    if (!table) return { table: null, errors: [`${where}.tableId "${tableId}" is not a table of this app`] };
    const sync = isObject(connector.sync) ? connector.sync : {};
    const own = [sync.tableId, ...(Array.isArray(sync.children) ? sync.children.map((c: unknown) => (isObject(c) ? c.tableId : null)) : [])];
    if (own.includes(tableId)) return { table, errors: [`${where}.tableId must be a table of its own, not the one the mail goes into`] };
    if (table.source && table.source.kind === 'datatable' && table.source.mode !== 'readwrite') {
        return { table, errors: [`${where}.tableId "${tableId}" is a linked table that cannot be written`] };
    }
    return { table, errors: [] };
}

function fileTypeErrors(v: unknown, where: string): string[] {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.length || !v.every((t) => (IMPORT_FORMATS as readonly string[]).includes(t))) {
        return [`${where}.fileTypes must list one or more of ${IMPORT_FORMATS.join(', ')}`];
    }
    return new Set(v).size === v.length ? [] : [`${where}.fileTypes lists a type twice`];
}

/** A short single-line text: present, not blank, at most `max` characters, no control characters. */
const shortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max && !hasControlChar(v);
const wholeIn = (v: unknown, min: number, max: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

function textOptionErrors(fi: Obj, where: string): string[] {
    const out: string[] = [];
    if (fi.nameContains !== undefined && !shortText(fi.nameContains, MAX_NAME_FILTER_LEN)) {
        out.push(`${where}.nameContains must be a short piece of a file name (at most ${MAX_NAME_FILTER_LEN} characters)`);
    }
    if (fi.sheet !== undefined && !shortText(fi.sheet, MAX_SHEET_NAME_LEN) && !wholeIn(fi.sheet, 1, MAX_SHEET_POSITION)) {
        out.push(`${where}.sheet must be a worksheet name or its position (1 is the first)`);
    }
    if (fi.headerRow !== undefined && !wholeIn(fi.headerRow, 1, MAX_HEADER_ROW)) {
        out.push(`${where}.headerRow must be a whole number from 1 to ${MAX_HEADER_ROW}`);
    }
    return out;
}

/** What is wrong with one `columns` entry: the field it names, and the column name. */
function columnEntryErrors(key: string, header: unknown, fields: Map<string, ImportField>, known: boolean, where: string): string[] {
    const out: string[] = [];
    const field = fields.get(key);
    if (known && !field) out.push(`${where}.columns: "${key}" is not a field of the table`);
    else if (field && !IMPORTABLE_FIELD_TYPES.includes(String(field.type))) out.push(`${where}.columns: field "${key}" (${field.type}) cannot be filled from a file`);
    if (!shortText(header, MAX_HEADER_LEN)) out.push(`${where}.columns.${key} must be the name of a column in the file`);
    return out;
}

function columnErrors(fi: Obj, table: ImportTable | null, where: string): string[] {
    const fields = new Map((table?.fields || []).map((f) => [f.key, f]));
    if (fi.columns !== undefined && !isObject(fi.columns)) return [`${where}.columns must map field keys to column names in the file`];
    const out = Object.entries(isObject(fi.columns) ? fi.columns : {}).flatMap(([key, header]) => columnEntryErrors(key, header, fields, !!table, where));
    const nameField = fi.fileNameField;
    if (nameField === undefined) return out;
    const field = typeof nameField === 'string' ? fields.get(nameField) : undefined;
    if (typeof nameField !== 'string' || (table && field?.type !== 'text')) out.push(`${where}.fileNameField must be a text field of the table`);
    return out;
}

/** `matchOn`: fields of the table a file can fill, each once; `removeMissing`: a yes/no. Both need the app's own storage. */
function matchOnOk(keys: unknown, table: ImportTable | null): boolean {
    const fields = new Map((table?.fields || []).map((f) => [f.key, f]));
    const fillable = (k: unknown) => typeof k === 'string' && (!table || IMPORTABLE_FIELD_TYPES.includes(String(fields.get(k)?.type)));
    return Array.isArray(keys) && keys.length > 0 && keys.length <= MAX_KEY_FIELDS && new Set(keys).size === keys.length && keys.every(fillable);
}

function keyErrors(fi: Obj, table: ImportTable | null, where: string): string[] {
    const out: string[] = [];
    const keys = fi.matchOn;
    if (keys !== undefined && !matchOnOk(keys, table)) out.push(`${where}.matchOn must list 1 to ${MAX_KEY_FIELDS} different fields of the table that a file can fill`);
    if (fi.removeMissing !== undefined && typeof fi.removeMissing !== 'boolean') out.push(`${where}.removeMissing must be true or false`);
    if (table?.source?.kind === 'datatable' && (keys !== undefined || fi.removeMissing === true)) {
        out.push(`${where}.matchOn and removeMissing need a table of the app itself, not a linked table`);
    }
    return out;
}

/** `rowFilter`: a formula over row and fields that the parser reads (mailboxFileImportFilter.mts). */
function rowFilterErrors(fi: Obj, where: string): string[] {
    if (fi.rowFilter === undefined) return [];
    const problem = rowFilterProblem(fi.rowFilter);
    return problem ? [`${where}.rowFilter: ${problem}`] : [];
}

/**
 * Where the mail of this connector already sits must outlive the window the sync looks
 * back over: a message that is deleted by retention and then found again counts as new,
 * and its files would be imported a second time.
 */
function mailboxErrors(connector: Obj, where: string): string[] {
    const out: string[] = [];
    if (connector.includeAttachmentMeta === false) out.push(`${where} needs the connector to list attachments (includeAttachmentMeta)`);
    const sync = isObject(connector.sync) ? connector.sync : {};
    const lookback = Number.isInteger(connector.lookbackDays) ? Number(connector.lookbackDays) : 7;
    const retention = sync.retentionDays;
    if (typeof retention === 'number' && retention < lookback) {
        out.push(`${where} needs the mail kept at least as long as the connector looks back (${lookback} days), or a file is imported twice`);
    }
    return out;
}

/** Everything wrong with a connector's fileImport, as sentences. An absent one is fine. */
export function fileImportErrors(connector: Obj, where: string, tablesById: Map<string, ImportTable>): string[] {
    const fi = connector.fileImport;
    if (fi === undefined) return [];
    const at = `${where}.fileImport`;
    if (connector.kind !== 'mailbox') return [`${at} is only for a mailbox connector`];
    if (!isObject(fi)) return [`${at} must be an object`];
    const { table, errors } = targetTableErrors(fi, connector, tablesById, at);
    return [
        ...errors,
        ...fileTypeErrors(fi.fileTypes, at),
        ...textOptionErrors(fi, at),
        ...columnErrors(fi, table, at),
        ...keyErrors(fi, table, at),
        ...rowFilterErrors(fi, at),
        ...mailboxErrors(connector, at),
    ];
}

// ── Which attachments ───────────────────────────────────────────────────────

export type AttachmentRow = {
    provider_message_id?: string;
    provider_attachment_id?: string;
    filename?: string;
    mime_type?: string;
    size?: number;
    is_inline?: boolean;
    file?: { messageId?: string; attachmentId?: string; threadKey?: string; name?: string; mime?: string; size?: number; isInline?: boolean } | null;
};

export type Candidate = {
    /** Stable across syncs: message id, name and size. */
    key: string;
    messageId: string;
    attachmentId: string;
    threadKey: string | null;
    name: string;
    format: ImportFormat;
    size: number;
};

/** The attachment rows of a mailbox run: grain 1, or grain 2 when it groups conversations. */
export function attachmentGrainOf(grains: Array<{ rows?: unknown[] }> | null | undefined, connector: Obj): AttachmentRow[] {
    const grain = Array.isArray(grains) ? grains[connector.groupIntoThreads ? 2 : 1] : null;
    return Array.isArray(grain?.rows) ? grain.rows.filter(isObject) as AttachmentRow[] : [];
}

/** What an attachment row says about its file: the row's columns first, the pending descriptor second. */
function attachmentFacts(row: AttachmentRow) {
    const d = isObject(row.file) ? row.file : {};
    const name = String(row.filename ?? d.name ?? '');
    return {
        name,
        format: formatOfFile(name, row.mime_type ?? d.mime),
        messageId: String(row.provider_message_id ?? d.messageId ?? ''),
        attachmentId: String(d.attachmentId ?? ''),
        threadKey: typeof d.threadKey === 'string' ? d.threadKey : null,
        inline: Boolean(row.is_inline || d.isInline),
        size: Number(row.size ?? d.size) || 0,
    };
}

/** One attachment row as a candidate, or null when it is no file of ours (inline, no token, another type). */
function candidateOf(row: AttachmentRow, types: readonly string[]): Candidate | null {
    const { name, format, messageId, attachmentId, threadKey, inline, size } = attachmentFacts(row);
    if (!format || !types.includes(format) || inline || !messageId || !attachmentId) return null;
    return { key: String(row.provider_attachment_id || `${messageId}:${name}:${size}`), messageId, attachmentId, threadKey, name, format, size };
}

/** The attachments of a run that this import takes, in the order the provider listed them. */
export function importCandidates(rows: AttachmentRow[], fi: FileImportConfig): Candidate[] {
    const types: readonly string[] = Array.isArray(fi.fileTypes) && fi.fileTypes.length ? fi.fileTypes : IMPORT_FORMATS;
    const needle = typeof fi.nameContains === 'string' ? fi.nameContains.trim().toLowerCase() : '';
    return rows
        .map((row) => candidateOf(row, types))
        .filter((c): c is Candidate => c !== null && (!needle || c.name.toLowerCase().includes(needle)));
}

// ── Columns onto fields ─────────────────────────────────────────────────────

export type ColumnPlan = {
    /** field key → index of the column in the file */
    byField: Map<string, number>;
    mapping: Array<{ field: string; column: string }>;
    /** columns of the file no field takes */
    ignoredColumns: string[];
    /** fields the setting names a column for that the file does not have */
    missingColumns: string[];
};

/** Which column of the file fills which field. */
export function planColumns(header: unknown[], table: ImportTable, columns: Record<string, string> | undefined): ColumnPlan {
    const names = header.map((h) => (h === null || h === undefined ? '' : String(h).trim()));
    const byKey = new Map<string, number>();
    names.forEach((n, i) => { const k = headerKey(n); if (k && !byKey.has(k)) byKey.set(k, i); });
    const explicit = isObject(columns) ? columns : {};
    const byField = new Map<string, number>();
    const missingColumns: string[] = [];
    for (const field of table.fields || []) {
        if (!IMPORTABLE_FIELD_TYPES.includes(String(field.type))) continue;
        const wanted = Object.hasOwn(explicit, field.key) ? explicit[field.key] : null;
        const index = wanted !== null
            ? byKey.get(headerKey(wanted))
            : (byKey.get(headerKey(field.name)) ?? byKey.get(headerKey(field.key)));
        if (index === undefined) { if (wanted !== null) missingColumns.push(String(wanted)); continue; }
        byField.set(field.key, index);
    }
    const used = new Set(byField.values());
    return {
        byField,
        mapping: [...byField.entries()].map(([field, i]) => ({ field, column: names[i] })),
        ignoredColumns: names.filter((n, i) => n && !used.has(i)),
        missingColumns,
    };
}

/** The rows of a file as field values; a cell that does not fit its field is left empty and counted. */
export function mapRows(rows: unknown[][], table: ImportTable, plan: ColumnPlan, extra: Obj = {}): { values: Obj[]; unreadableCells: number } {
    const fieldsByKey = new Map((table.fields || []).map((f) => [f.key, f]));
    let unreadableCells = 0;
    const values = rows.map((cells) => {
        const out: Obj = { ...extra };
        for (const [key, index] of plan.byField) {
            const raw = cells[index];
            if (raw === null || raw === undefined || raw === '') continue;
            const field = fieldsByKey.get(key);
            const value = readCell(raw, { type: textType(field?.type) });
            if (value === null || (field?.format && valueShapeProblem(field, value, key) !== null)) { unreadableCells += 1; continue; }
            out[key] = value;
        }
        return out;
    });
    return { values, unreadableCells };
}

/** The cell codec's type for a field: the text-shaped ones read as text. */
function textType(type: string | undefined): string {
    return type === 'number' || type === 'date' || type === 'datetime' || type === 'bool' ? type : 'text';
}
