import { optionPairs } from './rowValues';
import type { OptionPair, RowField } from './rowValues';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';
import { isWholeNumberField, numberProblemText } from './numberInput';
import { readNumber } from '@/utils/localeNumber';

/** A model field a paste can fill. */
export interface ImportField extends RowField {
    key: string;
    name?: string;
    required?: boolean;
}

/** The table a paste fills: its identity and the fields a paste can name. */
export interface ImportTable {
    id?: string;
    key?: string;
    name?: string;
    fields?: ImportField[];
}

/** A pasted block split into its header and data rows. */
export interface ParsedPaste {
    header: string[];
    rows: string[][];
    delimiter?: string;
    /** Each kept row's number in the sheet (the header is 1): blank rows drop, their numbers do not. */
    lines?: number[];
}

/** One cell that would not convert, named for the preview. */
interface ImportProblem {
    column: string;
    fieldKey: string;
    message: string;
}

/** One data row, converted. */
export interface ImportRow {
    line: number;
    values: Record<string, unknown>;
    problems: ImportProblem[];
}

export interface CoerceResult {
    value: unknown;
    error: string | null;
}

/**
 * How a paste in the rows view reads its cells: numbers the way the person's language writes them
 * (@/utils/localeNumber; without a locale, the spreadsheet guess of parseNumberish), and a relation by
 * the name of the row it points at, as the rows view shows it (per field key: the rows to choose).
 */
export interface CoerceOptions {
    locale?: string | null;
    relations?: Record<string, OptionPair[]> | null;
}

/** t() when the caller has one, the English default otherwise (tests, non-React callers). */
const tr = (t: TranslateFn | null | undefined, key: string, en: string, params?: TranslateParams) => (t
    ? t(key, en, params)
    : en.replace(/\{(\w+)\}/g, (m: string, name: string) => (params && name in params ? String(params[name]) : m)));

/**
 * App Studio — turning a block pasted out of Excel / Google Sheets into rows
 * the record endpoints accept.
 *
 * Excel and Sheets put TAB-separated text on the clipboard, a saved .csv is
 * comma-separated, and a .csv saved on a European machine is semicolon-
 * separated — so the separator is sniffed rather than assumed. Parsing follows
 * the quoting rules those tools write: a field may be wrapped in double quotes,
 * a wrapped field may contain the separator or line breaks, and a doubled quote
 * inside one means a literal quote. (No library here does this: agent-hub has
 * no CSV dependency, and the server's xlsx one never reaches the browser.)
 *
 * Nothing in this module talks to the network — it produces { values, problems }
 * per row and the caller decides what to send.
 */

// Sniffed in this order, so a tab-containing paste is never read as a CSV.
const DELIMITERS = ['\t', ';', ','];
const SNIFF_BYTES = 4096;

const YES = new Set(['yes', 'y', 'true', '1', 'x', 'ja', 'waar', 'on']);
const NO = new Set(['no', 'n', 'false', '0', '', 'nee', 'onwaar', 'off']);

/** The characters a multi-select cell may separate its choices with. */
const LIST_SPLIT = /[,;|]/;

function parseRows(text: string, delimiter: string) {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (quoted) {
            if (ch !== '"') { field += ch; continue; }
            if (text[i + 1] === '"') { field += '"'; i += 1; continue; }
            quoted = false;
            continue;
        }
        if (ch === '"' && field === '') { quoted = true; continue; }
        if (ch === delimiter) { row.push(field); field = ''; continue; }
        if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
        field += ch;
    }
    row.push(field);
    rows.push(row);
    return rows;
}

/** The separator that splits the first line into the most columns. */
function sniffDelimiter(text: string) {
    const sample = text.slice(0, SNIFF_BYTES);
    let best = DELIMITERS[0];
    let width = 0;
    for (const d of DELIMITERS) {
        const first = parseRows(sample, d)[0] || [];
        if (first.length > width) { best = d; width = first.length; }
    }
    return best;
}

/**
 * Split pasted text into a header row plus data rows. Fully blank lines are
 * dropped — a spreadsheet selection almost always carries a trailing one.
 */
export function parsePasted(text: unknown): ParsedPaste {
    const raw = String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!raw.trim()) return { header: [], rows: [], delimiter: DELIMITERS[0] };
    const delimiter = sniffDelimiter(raw);
    const all = parseRows(raw, delimiter);
    const header = (all[0] || []).map((h: string) => h.trim());
    // Blank rows drop, so a kept row's place in `rows` is not its row in the
    // sheet: `lines` remembers that (the header is row 1).
    const kept = all.slice(1).map((cells: string[], i: number) => ({ cells, line: i + 2 }))
        .filter(({ cells }) => cells.some((c: string) => c.trim() !== ''));
    return { header, rows: kept.map(k => k.cells), delimiter, lines: kept.map(k => k.line) };
}

/** Fields a paste can fill — a computed field is worked out, never written. */
export function importableFields(fields: ImportField[] | null | undefined) {
    return (Array.isArray(fields) ? fields : []).filter((f: ImportField) => f && f.key && f.type !== 'computed');
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Pre-match each pasted column to a field by its label or its column name,
 * ignoring case, spaces and punctuation. An unmatched column maps to '' —
 * "don't import this one" — and one field is never claimed twice.
 */
export function suggestMapping(header: string[] | null | undefined, fields: ImportField[] | null | undefined) {
    const usable = importableFields(fields);
    const taken = new Set<string>();
    return (Array.isArray(header) ? header : []).map((h: string) => {
        const n = norm(h);
        if (!n) return '';
        const hit = usable.find((f: ImportField) => !taken.has(f.key) && (norm(f.name) === n || norm(f.key) === n));
        if (!hit) return '';
        taken.add(hit.key);
        return hit.key;
    });
}

/**
 * Read a number the way a spreadsheet wrote it: currency signs and thousands
 * separators dropped, and both decimal conventions accepted. When a value holds
 * both separators the LAST one is the decimal point ("1.234,56" and "1,234.56"
 * are the same amount); a lone comma is a decimal point unless it groups three
 * digits at a time ("1,234" and "1,234,567" are whole numbers).
 */
export function parseNumberish(text: unknown) {
    let s = String(text ?? '').trim().replace(/[\s\u00a0]/g, '').replace(/^[€$£]|[€$£]$/g, '');
    if (!s) return NaN;
    const hasDot = s.includes('.');
    const hasComma = s.includes(',');
    if (hasDot && hasComma) {
        const decimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? ',' : '.';
        const grouping = decimal === ',' ? '.' : ',';
        s = s.split(grouping).join('').replace(decimal, '.');
    } else if (hasComma) {
        s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.split(',').join('') : s.replace(',', '.');
    } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
        s = s.split('.').join('');
    }
    return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}

const pad = (n: number) => String(n).padStart(2, '0');

function calendarDate(y: number, m: number, d: number) {
    if (m < 1 || m > 12 || d < 1) return null;
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Read a date the way a spreadsheet wrote it: ISO first, then the
 * day-before-month spellings used across Europe. A pair like 03/04 is
 * genuinely ambiguous — it is read day-first unless the first number can only
 * be a day-of-month reading the other way round.
 */
export function parseDateish(text: unknown) {
    const s = String(text ?? '').trim();
    if (!s) return null;
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) return calendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    const parts = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (parts) {
        const a = Number(parts[1]);
        const b = Number(parts[2]);
        const year = Number(parts[3]);
        if (a > 12 && b <= 12) return calendarDate(year, b, a);
        if (b > 12 && a <= 12) return calendarDate(year, a, b);
        return calendarDate(year, b, a);
    }
    return null;
}

/** Split a datetime cell into its date and its 'HH:mm' clock time, if any. */
function parseDatetimeish(text: unknown) {
    const s = String(text ?? '').trim();
    const m = s.match(/^(.*?)[T\s]+(\d{1,2}):(\d{2})(?::\d{2})?/);
    const date = parseDateish(m ? m[1] : s);
    if (!date) return null;
    if (!m) return `${date}T00:00`;
    const hh = Number(m[2]);
    const mm = Number(m[3]);
    if (hh > 23 || mm > 59) return null;
    return `${date}T${pad(hh)}:${pad(mm)}`;
}

function matchChoice(text: string, field: RowField | null | undefined) {
    const wanted = norm(text);
    const hit = optionPairs(field).find((o: OptionPair) => norm(o.value) === wanted || norm(o.label) === wanted);
    return hit ? hit.value : null;
}

function choiceList(field: RowField | null | undefined) {
    return optionPairs(field).map((o: OptionPair) => o.label).join(', ');
}

const fieldLabel = (field: ImportField | null | undefined, t: TranslateFn | null | undefined) => field?.name || field?.key || tr(t, 'studio_apps_tables.cell.this_column', 'This column');

/** The currency sign a spreadsheet copies with an amount ("€ 12,50"), as parseNumberish drops it. */
const CURRENCY = /^[€$£]|[€$£]$/g;

/**
 * A pasted number: by the person's locale when it is known, after the currency sign is dropped; a
 * text the locale's reading calls no number at all gets the spreadsheet guess of parseNumberish
 * (the other refusals, a text in another language's signs or too many digits, stand). A
 * whole-number field takes no decimals.
 */
function numberCell(text: string, field: ImportField | null | undefined, t: TranslateFn | null | undefined, opts: CoerceOptions): CoerceResult {
    const whole = isWholeNumberField(field);
    const name = fieldLabel(field, t);
    const read = opts.locale ? readNumber(text.replace(/[\s\u00a0]/g, '').replace(CURRENCY, ''), opts.locale, { integer: whole }) : null;
    if (read?.ok) return { value: read.value, error: null };
    if (read && opts.locale && read.problem !== 'not_number') {
        // Without a translator (a test, a caller outside React): the English, with its values.
        const say: TranslateFn = (key, en, params) => tr(t, key ?? '', typeof en === 'string' ? en : '', params ?? undefined);
        return { value: null, error: numberProblemText(say, read.problem, text, name, opts.locale) };
    }
    const n = parseNumberish(text);
    if (!Number.isFinite(n)) return { value: null, error: tr(t, 'studio_apps_tables.cell.not_number', '“{text}” is not a number', { text }) };
    if (whole && !Number.isInteger(n)) return { value: null, error: tr(t, 'studio_apps_tables.write.whole_only', '“{field}” takes whole numbers only, without decimals.', { field: name }) };
    return { value: n, error: null };
}

/** A pasted relation: the id of a row it can point at, or that row's name as the rows view shows it. */
function relationCell(text: string, field: ImportField | null | undefined, t: TranslateFn | null | undefined, opts: CoerceOptions): CoerceResult {
    const choices = field?.key ? opts.relations?.[field.key] : null;
    if (!choices) return { value: text, error: null };
    const wanted = norm(text);
    const hits = choices.filter((o) => o.value === text || norm(o.label) === wanted);
    if (hits.length === 1) return { value: hits[0].value, error: null };
    const name = fieldLabel(field, t);
    return hits.length > 1
        ? { value: null, error: tr(t, 'studio_apps_tables.cell.relation_many', 'More than one row is called “{text}”, so “{field}” cannot tell which one is meant.', { text, field: name }) }
        : { value: null, error: tr(t, 'studio_apps_tables.cell.relation_none', '“{text}” is not a row that “{field}” can point at.', { text, field: name }) };
}

/**
 * Convert one pasted cell for one field. Returns { value, error }: `error` is
 * the sentence shown next to the cell in the preview and in the skipped list,
 * so it always names the value that would not convert.
 */
export function coerceCell(raw: unknown, field: ImportField | null | undefined, t?: TranslateFn | null, opts: CoerceOptions = {}): CoerceResult {
    const text = String(raw ?? '').trim();
    const type = field?.type || 'text';
    if (text === '') {
        if (field?.required && type !== 'bool') return { value: null, error: tr(t, 'studio_apps_tables.cell.empty', '{name} can’t be empty', { name: fieldLabel(field, t) }) };
        return { value: type === 'bool' ? false : null, error: null };
    }
    switch (type) {
        case 'number': return numberCell(text, field, t, opts);
        case 'relation': return relationCell(text, field, t, opts);
        case 'bool': {
            const lowered = text.toLowerCase();
            if (YES.has(lowered)) return { value: true, error: null };
            if (NO.has(lowered)) return { value: false, error: null };
            return { value: null, error: tr(t, 'studio_apps_tables.cell.not_yes_no', '“{text}” is not a yes or a no', { text }) };
        }
        case 'date': {
            const d = parseDateish(text);
            return d ? { value: d, error: null } : { value: null, error: tr(t, 'studio_apps_tables.cell.not_date', '“{text}” is not a date (try 2026-03-14 or 14-03-2026)', { text }) };
        }
        case 'datetime': {
            const d = parseDatetimeish(text);
            return d ? { value: d, error: null } : { value: null, error: tr(t, 'studio_apps_tables.cell.not_datetime', '“{text}” is not a date and time (try 2026-03-14 09:30)', { text }) };
        }
        case 'select': {
            const v = matchChoice(text, field);
            if (v !== null) return { value: v, error: null };
            return { value: null, error: tr(t, 'studio_apps_tables.cell.not_choice', '“{text}” is not one of the choices ({choices})', { text, choices: choiceList(field) }) };
        }
        case 'multiselect': {
            const wanted = text.split(LIST_SPLIT).map((p: string) => p.trim()).filter(Boolean);
            const picked: string[] = [];
            for (const part of wanted) {
                const v = matchChoice(part, field);
                if (v === null) return { value: null, error: tr(t, 'studio_apps_tables.cell.not_choice', '“{text}” is not one of the choices ({choices})', { text: part, choices: choiceList(field) }) };
                picked.push(v);
            }
            return { value: picked, error: null };
        }
        default:
            return { value: text, error: null };
    }
}

/**
 * Apply a mapping to the parsed rows. Each result carries `line` — the row's
 * number in the spreadsheet, counting the header as line 1 — so a skipped row
 * can be pointed at. A field left empty is omitted rather than sent as null,
 * which lets the column's own default apply.
 */
export function buildImportRows({ header = [], rows = [], lines }: Partial<ParsedPaste> = {}, mapping: string[] = [], fields: ImportField[] = [], t?: TranslateFn | null, opts: CoerceOptions = {}): ImportRow[] {
    const byKey = new Map(importableFields(fields).map((f: ImportField): [string, ImportField] => [f.key, f]));
    return rows.map((cells: string[], index: number) => {
        const values: Record<string, unknown> = {};
        const problems: ImportProblem[] = [];
        mapping.forEach((key: string, col: number) => {
            const field = key ? byKey.get(key) : null;
            if (!field) return;
            const { value, error } = coerceCell(cells[col], field, t, opts);
            if (error) {
                problems.push({ column: header[col] || tr(t, 'studio_apps_tables.paste.column_n', 'Column {n}', { n: col + 1 }), fieldKey: key, message: error });
                return;
            }
            if (value !== null) values[key] = value;
        });
        return { line: lines?.[index] ?? index + 2, values, problems };
    });
}
