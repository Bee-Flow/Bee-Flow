/**
 * What an export of a visual holds, and how it is written (CSV or a spreadsheet). The answer of the
 * read the screen itself makes is turned into a plain table; nothing here reads data.
 *
 *   tableOf(kind, answer, opts)      the table of a measure read, a matrix, the rows behind a number, or a list of rows
 *   toCsv(table)                     UTF-8 with a byte order mark; fields in quotes; ";" where the language writes a decimal comma
 *   toXlsx(table)                    one sheet; numbers stay numbers
 *
 * THE FILE IS WHAT THE SCREEN SHOWS: the table is made from the answer of the read the viewer's
 * own screen makes (role, row rules, the screen's filters, hidden columns), and a column that read
 * does not carry is not in the file. Numbers, dates, periods and percentages are written in the
 * language the person reads Bee Flow in (`locale`), as the screen writes them.
 *
 * A SPREADSHEET RUNS TEXT THAT STARTS WITH `=`, `+`, `-`, `@`, a tab or a carriage return as a
 * formula. A cell of text that data holds therefore starts with an apostrophe when it does
 * (`guardFormula`), in both formats. A number the server formats itself ("-5,00") is not text from
 * data and stays as it is; so does a real number in the spreadsheet.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** One cell: the text a person reads, and for a number its value (a spreadsheet keeps it a number). */
export type Cell = { text: string; number?: number; numFmt?: string; data?: boolean };
export type ExportTable = { headers: string[]; rows: Cell[][] };
export type ExportLabels = { total: string; subtotal: string; yes: string; no: string };
/** `app`: the app's own number format (definition.format), which a measure without a currency or decimals of its own falls back on, as on the screen. */
export type ExportOpts = { locale: string; labels?: Partial<ExportLabels>; app?: { currency?: unknown; currencyDecimals?: unknown } };

export const DEFAULT_LABELS: ExportLabels = Object.freeze({ total: 'Total', subtotal: 'Subtotal', yes: 'yes', no: 'no' });

const FORMULA_START = new Set(['=', '+', '-', '@', '\t', '\r']);

/** Text from data that a spreadsheet could run as a formula, written as plain text. */
export function guardFormula(text: string): string {
    return text.length > 0 && FORMULA_START.has(text[0]) ? `'${text}` : text;
}

/** A BCP 47 tag this runtime knows, else English. */
export function safeLocale(raw: unknown): string {
    if (typeof raw !== 'string' || !raw || raw.length > 35) return 'en';
    try { return Intl.getCanonicalLocales(raw)[0] ?? 'en'; } catch { return 'en'; }
}

// ── Values ───────────────────────────────────────────────────────────────

type ColumnInfo = { key: string; label: string; kind?: string; level?: string; type?: string; format?: unknown; show?: string };

const wholeDigits = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 20 ? v : undefined);
const fmtOf = (d: number | undefined): string => (d ? `.${'0'.repeat(d)}` : '');

const FRACTION = (d: number | undefined): Intl.NumberFormatOptions => (d === undefined ? {} : { minimumFractionDigits: d, maximumFractionDigits: d });

/** The currency of a column: its own, else the app's, else euro. */
const currencyOf = (format: Obj, opts: ExportOpts): string => {
    if (typeof format.currency === 'string') return format.currency;
    const app = opts.app?.currency;
    return typeof app === 'string' && /^[A-Z]{3}$/.test(app) ? app : 'EUR';
};

/** One number as the screen writes it: a currency without decimals unless the measure or the app says so, a share with at most one, anything else as it is. */
function numberCell(value: number, info: ColumnInfo, opts: ExportOpts): Cell {
    const { locale } = opts;
    const format = isObject(info.format) ? info.format : {};
    const style = info.show ? 'percent' : typeof format.style === 'string' ? format.style : 'number';
    const decimals = wholeDigits(format.decimals);
    try {
        if (style === 'currency') {
            const d = decimals ?? wholeDigits(opts.app?.currencyDecimals) ?? 0;
            return { text: new Intl.NumberFormat(locale, { style: 'currency', currency: currencyOf(format, opts), ...FRACTION(d) }).format(value), number: value, numFmt: `#,##0${fmtOf(d)}` };
        }
        if (style === 'percent') {
            const text = new Intl.NumberFormat(locale, { style: 'percent', ...(decimals === undefined ? { maximumFractionDigits: 1 } : FRACTION(decimals)) }).format(value);
            return { text, number: value, numFmt: `0${fmtOf(decimals ?? 1)}%` };
        }
        return { text: new Intl.NumberFormat(locale, FRACTION(decimals)).format(value), number: value, numFmt: decimals ? `#,##0${fmtOf(decimals)}` : '#,##0.###' };
    } catch {
        return { text: String(value), number: value };
    }
}

const MONTH = /^(\d{4})-(\d{2})$/;
const QUARTER = /^(\d{4})-Q([1-4])$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A period key in the reader's words ("januari 2026"); a key it does not know as it came. */
function periodText(value: string, level: string | undefined, locale: string): string {
    try {
        const month = MONTH.exec(value);
        if (month && level !== 'year') return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Number(month[1]), Number(month[2]) - 1, 1));
        const day = DAY.exec(value);
        if (day) return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
        const quarter = QUARTER.exec(value);
        if (quarter) return `${new Intl.DateTimeFormat(locale, { year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Number(quarter[1]), 0, 1))} Q${quarter[2]}`;
    } catch { /* the key as it came */ }
    return value;
}

const textOfValue = (value: unknown): string => (typeof value === 'string' ? value : isObject(value) || Array.isArray(value) ? JSON.stringify(value) : String(value));

/** A text value as a cell: a period in words, a date, a number the column holds as text, else the text itself (from data, so guarded). */
function textCell(text: string, info: ColumnInfo, opts: ExportOpts): Cell {
    if (info.kind === 'by' && info.level) return { text: periodText(text, info.level, opts.locale), data: true };
    if (info.type === 'date' && DAY.test(text)) return { text: periodText(text, 'day', opts.locale) };
    if (info.type === 'number' && text.trim() !== '' && Number.isFinite(Number(text))) return numberCell(Number(text), info, opts);
    return { text, data: true };
}

/** One value as a cell of the column `info`. */
export function cellOf(value: unknown, info: ColumnInfo, opts: ExportOpts): Cell {
    if (value === null || value === undefined || value === '') return { text: '' };
    if (typeof value === 'number') return numberCell(value, info, opts);
    if (typeof value === 'boolean') return { text: value ? (opts.labels?.yes ?? DEFAULT_LABELS.yes) : (opts.labels?.no ?? DEFAULT_LABELS.no) };
    return textCell(textOfValue(value), info, opts);
}

// ── The answers ──────────────────────────────────────────────────────────

const labelOf = (c: Obj): string => (typeof c.name === 'string' && c.name ? c.name : typeof c.label === 'string' && c.label ? c.label : String(c.key));
const infoOf = (c: Obj): ColumnInfo => ({
    key: String(c.key), label: labelOf(c),
    ...(typeof c.kind === 'string' ? { kind: c.kind } : {}), ...(typeof c.level === 'string' ? { level: c.level } : {}),
    ...(typeof c.type === 'string' ? { type: c.type } : {}), ...(c.format !== undefined ? { format: c.format } : {}), ...(typeof c.show === 'string' ? { show: c.show } : {}),
});

/** The answer of a measure read: a column per split and per measure the viewer may see, a row per group. */
function fromMeasures(answer: Obj, opts: ExportOpts): ExportTable {
    const columns = (Array.isArray(answer.columns) ? answer.columns : []).filter(isObject).map(infoOf);
    const rows = (Array.isArray(answer.rows) ? answer.rows : []).filter(isObject);
    return { headers: columns.map((c) => c.label), rows: rows.map((r) => columns.map((c) => cellOf(r[c.key], c, opts))) };
}

/** The rows behind a number, or any list of rows with columns of its own. */
function fromRows(answer: Obj, opts: ExportOpts): ExportTable {
    const rows = (Array.isArray(answer.rows) ? answer.rows : []).filter(isObject);
    const declared = Array.isArray(answer.columns) ? answer.columns.filter(isObject) : [];
    const columns = declared.length ? declared.map(infoOf) : Object.keys(rows[0] ?? {}).map((key): ColumnInfo => ({ key, label: key }));
    return { headers: columns.map((c) => c.label), rows: rows.map((r) => columns.map((c) => cellOf(r[c.key], c, opts))) };
}

type MatrixRow = { at: unknown[]; cells: Record<string, Obj>; total?: Obj };
type Subtotal = MatrixRow & { level: number };

/** After the last row of a group: the subtotals that close there, the innermost first. */
const closing = (subtotals: Subtotal[], at: unknown[], next: unknown[] | undefined): Subtotal[] =>
    subtotals.filter((s) => s.at.every((v, j) => v === at[j]) && !(next && s.at.every((v, j) => v === next[j]))).sort((a, b) => b.level - a.level);

/** A matrix: the row fields, then a column per (column, measure), then a Total per measure; subtotal rows after their group, a total row at the end. */
function fromMatrix(answer: Obj, opts: ExportOpts): ExportTable {
    const labels = { ...DEFAULT_LABELS, ...(opts.labels ?? {}) };
    const rowFields = (Array.isArray(answer.rowFields) ? answer.rowFields : []).filter(isObject).map(infoOf);
    const columnFields = (Array.isArray(answer.columnFields) ? answer.columnFields : []).filter(isObject).map(infoOf);
    const measures = (Array.isArray(answer.measures) ? answer.measures : []).filter(isObject).map(infoOf);
    const columns = (Array.isArray(answer.columns) ? answer.columns : []).filter(isObject) as Array<{ key: string; at: unknown[] }>;
    const rows = (Array.isArray(answer.rows) ? answer.rows : []) as MatrixRow[];
    const subtotals = (Array.isArray(answer.subtotals) ? answer.subtotals : []) as Subtotal[];
    const columnTotals = isObject(answer.columnTotals) ? answer.columnTotals as Record<string, Obj> : null;
    const hasTotal = rows.some((r) => r.total !== undefined);
    const withColumns = columnFields.length > 0;

    const columnHead = (c: { at: unknown[] }, m: ColumnInfo): string => {
        const parts = c.at.map((v, i) => cellOf(v, columnFields[i] ?? { key: '', label: '' }, opts).text).filter(Boolean);
        return [...(withColumns ? [parts.join(' / ')] : []), ...(measures.length > 1 || !withColumns ? [m.label] : [])].join(' · ');
    };
    const headers = [
        ...rowFields.map((f) => f.label),
        ...columns.flatMap((c) => measures.map((m) => columnHead(c, m))),
        ...(hasTotal ? measures.map((m) => `${labels.total}${measures.length > 1 ? ` · ${m.label}` : ''}`) : []),
    ];
    const line = (lead: Cell[], cells: Record<string, Obj> | undefined, total: Obj | undefined): Cell[] => [
        ...lead,
        ...columns.flatMap((c) => measures.map((m) => cellOf(cells?.[c.key]?.[m.key], m, opts))),
        ...(hasTotal ? measures.map((m) => cellOf(total?.[m.key], m, opts)) : []),
    ];
    const lead = (at: unknown[], first?: string): Cell[] => rowFields.map((f, i) => (first !== undefined && i === 0 ? { text: first } : cellOf(at[i], f, opts)));

    const out: Cell[][] = [];
    const sorted = [...rows];
    for (let i = 0; i < sorted.length; i += 1) {
        const row = sorted[i];
        out.push(line(lead(row.at), row.cells, row.total));
        for (const sub of closing(subtotals, row.at, sorted[i + 1]?.at)) {
            out.push(line(lead(sub.at, `${sub.at.map((v, j) => cellOf(v, rowFields[j] ?? { key: '', label: '' }, opts).text).join(' / ')} · ${labels.subtotal}`), sub.cells, sub.total));
        }
    }
    if (columnTotals && isObject(answer.grand)) {
        out.push(line(rowFields.map((_, i) => ({ text: i === 0 ? labels.total : '' })), columnTotals, answer.grand as Obj));
    }
    return { headers, rows: out };
}

/** The table of the answer to a read of `kind`. */
export function tableOf(kind: string, answer: unknown, opts: ExportOpts): ExportTable {
    const a = isObject(answer) ? answer : {};
    if (kind === 'measureMatrix') return fromMatrix(a, opts);
    if (kind === 'measures') return fromMeasures(a, opts);
    return fromRows(a, opts);
}

// ── Files ────────────────────────────────────────────────────────────────

const csvField = (text: string): string => `"${text.replace(/"/g, '""')}"`;

/** The delimiter of a language: ";" where numbers are written with a decimal comma. */
export function delimiterFor(locale: string): string {
    try { return new Intl.NumberFormat(locale).format(1.5).includes(',') ? ';' : ','; } catch { return ','; }
}

const textOf = (c: Cell): string => (c.data ? guardFormula(c.text) : c.text);

/** The table as CSV: UTF-8 with a byte order mark, every field in quotes, CRLF between lines. */
export function toCsv(table: ExportTable, locale: string): Buffer {
    const sep = delimiterFor(locale);
    const lines = [table.headers.map((h) => csvField(guardFormula(h))).join(sep), ...table.rows.map((r) => r.map((c) => csvField(textOf(c))).join(sep))];
    return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');
}

/** The table as a spreadsheet file (xlsx): one sheet, numbers as numbers, text from data guarded. */
export async function toXlsx(table: ExportTable, sheetName: string): Promise<Buffer> {
    const ExcelJS = nodeRequire('exceljs') as { Workbook: new () => { addWorksheet: (n: string) => { addRow: (v: unknown[]) => { font: unknown; getCell: (i: number) => { numFmt?: string } }; columns: Array<{ width: number }> | undefined; getColumn: (i: number) => { width: number } }; xlsx: { writeBuffer: () => Promise<ArrayBuffer> } } };
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Report');
    sheet.addRow(table.headers.map(guardFormula)).font = { bold: true };
    for (const row of table.rows) {
        const added = sheet.addRow(row.map((c) => (c.number !== undefined ? c.number : textOf(c))));
        row.forEach((c, i) => { if (c.number !== undefined && c.numFmt) added.getCell(i + 1).numFmt = c.numFmt; });
    }
    table.headers.forEach((h, i) => { sheet.getColumn(i + 1).width = Math.min(60, Math.max(12, h.length + 2)); });
    return Buffer.from(await book.xlsx.writeBuffer());
}
