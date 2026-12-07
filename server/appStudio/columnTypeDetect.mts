/**
 * What kind of data a column of a file holds, and the app-table field that fits it.
 *
 * One place for the mailbox file import's "create a table from this file" (the editor, the AI
 * builder and the Studio MCP all read this module), built on the spreadsheet link's own inference
 * (core/dataEngine/sources/spreadsheetFile/infer.js): the first SAMPLE rows decide, a class that
 * 95 % of the filled cells share wins, and a stray value lands empty and is counted. On top of
 * that this module tells apart:
 *
 *   whole        whole numbers only                       number, no decimals
 *   decimal      numbers with a fraction                  number
 *   amount       a currency sign or a currency format     number with display.currency
 *   percent      "12%" or a percent format                number (stored as the fraction 0.12)
 *   date         ISO, dd-mm-yyyy, dd/mm/yyyy, a date cell, or an Excel serial under a date header
 *   datetime     the same with a time                     datetime
 *   yesno        yes/no, ja/nee, true/false               bool
 *   email        every filled cell an e-mail address      text with format email
 *   url          every filled cell a web address          text with format url
 *   longtext     a value over LONG_TEXT characters or a line break      richtext
 *   text         anything else, and an empty column       text
 *   choice       OFFERED (never chosen) for a column of a few repeating short values: select
 *
 * Numbers are read the way the import reads them (cells.parseNumberish): "1.234,56" and
 * "1,234.56" are the same amount. File text is compared with string operations only.
 *
 * PURE: no database, no network.
 */

import { createRequire } from 'node:module';
import { valueShapeProblem } from '../core/dataEngine/fieldFormats.mts';

const nodeRequire = createRequire(import.meta.url);
const cells = nodeRequire('../core/dataEngine/sources/spreadsheetFile/cells') as {
    isBlank: (v: unknown) => boolean;
    parseNumberish: (v: unknown) => number;
    serialToDate: (v: unknown) => Date | null;
    readCell: (raw: unknown, entry: { type?: string; dateFormat?: string | null }) => string | number | boolean | null;
};
const { inferColumns } = nodeRequire('../core/dataEngine/sources/spreadsheetFile/infer') as {
    inferColumns: (header: unknown[], rows: unknown[][], opts?: Record<string, unknown>) => { columns: InferredColumn[] };
};

type InferredColumn = {
    col: number; header: unknown; name: string; key: string; type: string; samples: string[];
    nonEmpty: number; empties: number; distinct: number; format?: string; dateFormat?: string;
};

export const COLUMN_KINDS = ['whole', 'decimal', 'amount', 'percent', 'date', 'datetime', 'yesno', 'email', 'url', 'longtext', 'text', 'choice'] as const;
export type ColumnKind = typeof COLUMN_KINDS[number];

export type FieldSpec = {
    type: string;
    format?: 'email' | 'url';
    display?: { decimals?: number; currency?: string };
    options?: string[];
};

export type DetectedColumn = {
    index: number;
    header: string;
    name: string;
    key: string;
    kind: ColumnKind;
    field: FieldSpec;
    /** A few values as the file spells them. */
    samples: string[];
    filled: number;
    empty: number;
    /** Sampled values that do not fit the kind and would land empty. */
    strays: number;
    dateFormat?: string;
    /** Present when the column looks like a choice: the values it takes. */
    choiceOptions?: string[];
};

/** Rows the detection looks at by default. */
export const DEFAULT_SAMPLE_ROWS = 500;
/** A text longer than this (or with a line break) is long text. */
export const LONG_TEXT = 255;
const MAX_CHOICES = 12;
const MAX_CHOICE_LEN = 40;
const MIN_CHOICE_FILLED = 6;
const SERIAL_MIN = 18_264; // 1950-01-01
const SERIAL_MAX = 73_051; // 2099-12-31
const CURRENCY_SIGNS: Readonly<Record<string, string>> = Object.freeze({ '€': 'EUR', $: 'USD', '£': 'GBP' });
const CURRENCY_WORDS = ['bedrag', 'amount', 'prijs', 'price', 'totaal', 'total', 'kosten', 'cost', 'omzet', 'revenue', 'salaris', 'salary', 'btw', 'vat'];
const DATE_WORDS = ['datum', 'date', 'dag', 'day', 'geboren', 'born', 'vervaldatum', 'due'];

/** The field a kind becomes (`choice` takes its options from the column). */
export function fieldOfKind(kind: ColumnKind, opts: { currency?: string; options?: string[] } = {}): FieldSpec {
    switch (kind) {
        case 'whole': return { type: 'number', display: { decimals: 0 } };
        case 'decimal': return { type: 'number' };
        case 'amount': return { type: 'number', display: { currency: opts.currency || 'EUR' } };
        case 'percent': return { type: 'number' };
        case 'date': return { type: 'date' };
        case 'datetime': return { type: 'datetime' };
        case 'yesno': return { type: 'bool' };
        case 'email': return { type: 'text', format: 'email' };
        case 'url': return { type: 'text', format: 'url' };
        case 'longtext': return { type: 'richtext' };
        case 'choice': return { type: 'select', options: [...(opts.options || [])] };
        default: return { type: 'text' };
    }
}

/** Every kind with the field it becomes: what the editor and the builder offer per column. */
export function fieldKinds(): Array<{ kind: ColumnKind; field: FieldSpec }> {
    return COLUMN_KINDS.map((kind) => ({ kind, field: fieldOfKind(kind) }));
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).trim();
const lowerHas = (haystack: string, words: readonly string[]): boolean => {
    const h = haystack.toLowerCase();
    return words.some((w) => h.includes(w));
};

/** The filled sampled cells of one column. */
function filledCells(rows: unknown[][], index: number): unknown[] {
    return rows.map((r) => (Array.isArray(r) ? r[index] : undefined)).filter((v) => !cells.isBlank(v) && text(v) !== '');
}

/** Among the numeric cells: the share written as a percentage, and the currency sign used most. */
function numberSpelling(values: unknown[]): { percent: number; currency: string | null; fractions: number } {
    let percent = 0;
    let fractions = 0;
    const signs = new Map<string, number>();
    for (const v of values) {
        const n = typeof v === 'number' ? v : cells.parseNumberish(v);
        if (!Number.isFinite(n)) continue;
        if (!Number.isInteger(n)) fractions += 1;
        if (typeof v !== 'string') continue;
        const s = v.trim();
        if (s.endsWith('%')) percent += 1;
        for (const [sign, code] of Object.entries(CURRENCY_SIGNS)) if (s.includes(sign)) signs.set(code, (signs.get(code) || 0) + 1);
    }
    const currency = [...signs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return { percent: values.length ? percent / values.length : 0, currency, fractions };
}

/** A number column: whole, decimal, amount, percent, or a date written as an Excel serial. */
function numberKind(col: InferredColumn, values: unknown[]): { kind: ColumnKind; currency?: string } {
    const spelled = numberSpelling(values);
    if (col.format === 'percent' || spelled.percent >= 0.95) return { kind: 'percent' };
    if (spelled.currency) return { kind: 'amount', currency: spelled.currency };
    if (col.format === 'currency') return { kind: 'amount', currency: 'EUR' };
    const serials = values.every((v) => {
        const n = typeof v === 'number' ? v : cells.parseNumberish(v);
        return Number.isInteger(n) && n >= SERIAL_MIN && n <= SERIAL_MAX;
    });
    if (serials && values.length > 0 && lowerHas(col.name, DATE_WORDS)) return { kind: 'date' };
    if (spelled.fractions > 0 && lowerHas(col.name, CURRENCY_WORDS)) return { kind: 'amount', currency: 'EUR' };
    return { kind: spelled.fractions > 0 ? 'decimal' : 'whole' };
}

/** A text column: e-mail, web address, long text, or plain text (with choice options when it looks like one). */
function textKind(values: unknown[]): { kind: ColumnKind; options?: string[] } {
    const strings = values.map(text);
    if (!strings.length) return { kind: 'text' };
    const all = (format: 'email' | 'url') => strings.every((s) => valueShapeProblem({ type: 'text', format }, s, 'x') === null);
    if (all('email')) return { kind: 'email' };
    if (all('url')) return { kind: 'url' };
    if (strings.some((s) => s.length > LONG_TEXT || s.includes('\n'))) return { kind: 'longtext' };
    const distinct = [...new Set(strings)];
    const looksLikeChoice = strings.length >= MIN_CHOICE_FILLED && distinct.length <= MAX_CHOICES
        && distinct.length * 2 <= strings.length && distinct.every((s) => s.length <= MAX_CHOICE_LEN);
    return looksLikeChoice ? { kind: 'text', options: distinct.sort((a, b) => a.localeCompare(b)) } : { kind: 'text' };
}

/** Sampled cells that would land empty under the kind's field. */
function strayCount(values: unknown[], field: FieldSpec, dateFormat: string | null): number {
    let n = 0;
    for (const v of values) {
        const read = cells.readCell(v, { type: field.type === 'richtext' || field.type === 'select' ? 'text' : field.type, dateFormat });
        if (read === null || (field.format && valueShapeProblem({ type: 'text', format: field.format }, read, 'x') !== null)) n += 1;
    }
    return n;
}

/**
 * The columns of a file: kind, field, key and name, from the first `sampleRows` rows.
 * `dateCols` / `numFmts`: what the spreadsheet reader saw (date-formatted columns, number formats).
 */
export function detectColumns(header: unknown[], rows: unknown[][], opts: { dateCols?: Set<number>; numFmts?: Map<number, string>; sampleRows?: number } = {}): DetectedColumn[] {
    const sample = (Array.isArray(rows) ? rows : []).slice(0, opts.sampleRows || DEFAULT_SAMPLE_ROWS);
    const { columns } = inferColumns(header, sample, { dateCols: opts.dateCols || new Set(), numFmts: opts.numFmts || new Map(), sampleRows: sample.length || 1 });
    return columns.map((col) => {
        const values = filledCells(sample, col.col);
        let kind: ColumnKind = 'text';
        let currency: string | undefined;
        let options: string[] | undefined;
        if (col.type === 'number') ({ kind, currency } = numberKind(col, values));
        else if (col.type === 'date' || col.type === 'datetime') kind = col.type;
        else if (col.type === 'bool') kind = 'yesno';
        else ({ kind, options } = textKind(values));
        const field = fieldOfKind(kind, { currency });
        const dateFormat = col.dateFormat || null;
        return {
            index: col.col, header: text(col.header), name: col.name, key: col.key, kind, field,
            samples: col.samples.slice(0, 3), filled: values.length, empty: col.empties, strays: strayCount(values, field, dateFormat),
            ...(dateFormat ? { dateFormat } : {}),
            ...(options ? { choiceOptions: options } : {}),
        };
    });
}

/** Rows the header-row detection tries. */
export const HEADER_SCAN_ROWS = 10;

/**
 * Does this row look like the column names of a table? At least two filled cells, all of them text
 * that is not a number, and filled for at least 60 % of its width. A title line above the table
 * ("Orders week 12") does not, so the reader tries the next row.
 */
export function looksLikeHeader(row: unknown[]): boolean {
    const list = Array.isArray(row) ? row : [];
    const filledAt = list.map((v) => !cells.isBlank(v) && text(v) !== '');
    const filled = list.filter((_, i) => filledAt[i]);
    const width = filledAt.lastIndexOf(true) + 1;
    return filled.length >= 2 && filled.length >= width * 0.6
        && filled.every((v) => typeof v === 'string' && !Number.isFinite(cells.parseNumberish(v)));
}

/**
 * The header row when none is set: the first of the first HEADER_SCAN_ROWS rows that looks like
 * column names (a title line above the table is skipped), else 1. `headerAt` reads one row as the
 * header; a row it cannot read (a blank one) is passed over. The file sample and the import both
 * use it, so a file is imported with the column names its sample showed.
 */
export async function findHeaderRow(headerAt: (row: number) => Promise<unknown[]>): Promise<number> {
    for (let h = 1; h <= HEADER_SCAN_ROWS; h += 1) {
        try {
            if (looksLikeHeader(await headerAt(h))) return h;
        } catch {
            // A blank row there: try the next one.
        }
    }
    return 1;
}

export type ProposedTable = {
    name: string;
    fields: Array<{ key: string; name: string } & FieldSpec>;
    /** field key → the column of the file it reads (fileImport.columns). */
    columns: Record<string, string>;
};

/** A table name from a file or sheet name: the extension and separators dropped, first letter up. */
export function tableNameFrom(fileName: string, sheet?: string | null): string {
    const base = sheet && sheet.trim() && !sheet.trim().toLowerCase().startsWith('sheet') && !sheet.trim().toLowerCase().startsWith('blad')
        ? sheet.trim()
        : String(fileName || '').trim();
    const dot = base.lastIndexOf('.');
    let name = '';
    for (const ch of (dot > 0 ? base.slice(0, dot) : base)) name += ch === '_' || ch === '-' ? ' ' : ch;
    name = name.split(' ').filter(Boolean).join(' ').slice(0, 60);
    return name ? name[0].toUpperCase() + name.slice(1) : 'Imported rows';
}

/** The table the columns propose: one field per named column, mapped by its header. */
export function proposeTable(name: string, columns: DetectedColumn[]): ProposedTable {
    const fields: ProposedTable['fields'] = [];
    const mapping: Record<string, string> = {};
    for (const c of columns) {
        if (!c.header) continue;
        fields.push({ key: c.key, name: c.name, ...c.field });
        mapping[c.key] = c.header;
    }
    return { name, fields, columns: mapping };
}
