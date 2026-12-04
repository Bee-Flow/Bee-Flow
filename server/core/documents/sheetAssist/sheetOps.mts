/**
 * Spreadsheet operations the chat runs SERVER-SIDE over a whole tab, so a large
 * sheet never has to pass through the model cell by cell: find (a count and the
 * first cells), a replace plan (what each matched cell becomes), rows read a
 * page at a time with an optional filter, and formulas computed without
 * writing them. PURE: the typed cells and what they show
 * (shared/expr/sheet.mjs evaluateSheet) in, answers out; the caller reads and
 * writes the cells (integrations/sheetChatTools.mts).
 *
 * Bounds are this product's sheet (./sheetRefs.js): columns A–Z, rows 1–2000.
 * Row 1 is the header row: a column is named by its letter or its header, and
 * then means the rows under that header.
 *
 * Patterns are the formula engine's own (shared/expr/regex.mjs): RE2 on the
 * server, refused when they could backtrack, so a pattern from the model can
 * never stall the process.
 */
import { createRequire } from 'node:module';
import { regexMatchOf, regexReplaceOf } from '../../../shared/expr/lists.mjs';
import { regexProblem } from '../../../shared/expr/regex.mjs';

const nodeRequire = createRequire(import.meta.url);
const refs = nodeRequire('./sheetRefs') as {
    parseRange(range: string | null | undefined): Area | null;
    colName(c: number): string;
    MAX_ROWS: number;
    MAX_COLS: number;
};

export type Cells = Record<string, string>;
export interface ShownCell { value?: unknown; display?: unknown; error?: string | null }
export type Shown = Record<string, ShownCell | undefined>;
/** A rectangle, 0-based and inclusive. */
export interface Area { c0: number; r0: number; c1: number; r1: number }
export type Problem = { error: string };

export type MatchKind = 'equals' | 'contains' | 'regex' | 'condition';
export type ReplaceKind = 'whole' | 'substring' | 'regex';

export interface Where { range?: unknown; column?: unknown }
export interface FindArgs extends Where { match?: unknown; value?: unknown; caseSensitive?: unknown }
export interface ReplaceArgs extends Where { match?: unknown; find?: unknown; replace?: unknown; caseSensitive?: unknown }
export interface QueryArgs {
    columns?: unknown;
    where?: FindArgs | null;
    offset?: unknown;
    limit?: unknown;
}

const MATCH_KINDS: readonly MatchKind[] = ['equals', 'contains', 'regex', 'condition'];
const REPLACE_KINDS: readonly ReplaceKind[] = ['whole', 'substring', 'regex'];
/** Rows one query page holds by default, and at most. */
export const QUERY_PAGE = 50;
export const QUERY_PAGE_MAX = 200;
/** Formulas one evaluate call computes. */
export const MAX_EVALUATE = 20;

const textOf = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** 'B12' → [1, 11], or null for anything that is not one cell of A1:Z2000. */
function cellAt(name: string): [number, number] | null {
    const r = refs.parseRange(name);
    return r && r.c0 === r.c1 && r.r0 === r.r1 ? [r.c0, r.r0] : null;
}

/** The headers of row 1, by column index. */
function headers(cells: Cells, shown: Shown): Map<number, string> {
    const out = new Map<number, string>();
    for (let c = 0; c < refs.MAX_COLS; c++) {
        const name = `${refs.colName(c)}1`;
        const text = textOf(shown[name]?.display ?? cells[name]).trim();
        if (text) out.set(c, text);
    }
    return out;
}

/** A column by its letter ("B", any case) or its header in row 1 (any case); -1 when neither. */
function columnIndex(cells: Cells, shown: Shown, column: string): number {
    const key = column.trim();
    if (key.length === 1) {
        const c = key.toUpperCase().charCodeAt(0) - 65;
        if (c >= 0 && c < refs.MAX_COLS) return c;
    }
    for (const [c, header] of headers(cells, shown)) if (header.toLowerCase() === key.toLowerCase()) return c;
    return -1;
}

/**
 * The part of the tab a call works on: `range` ("A2:C40"), or `column` (the
 * rows under its header), or null for the whole tab.
 */
export function areaOf(cells: Cells, shown: Shown, where: Where): Area | Problem | null {
    if (typeof where.range === 'string' && where.range.trim()) {
        const r = refs.parseRange(where.range);
        return r || { error: `"${where.range}" is not a range of this sheet: write it like "A2:C40" (columns A–Z, rows 1–${refs.MAX_ROWS}).` };
    }
    if (typeof where.column === 'string' && where.column.trim()) {
        const c = columnIndex(cells, shown, where.column);
        if (c === -1) {
            const known = [...headers(cells, shown).values()];
            return { error: `This tab has no column "${where.column}". Name one by its letter (A–Z) or its header in row 1${known.length ? `: ${known.join(', ')}` : ''}.` };
        }
        return { c0: c, c1: c, r0: 1, r1: refs.MAX_ROWS - 1 };
    }
    return null;
}

/** The filled cells inside an area (the whole tab for null), in reading order: row by row, left to right. */
function cellsInArea(cells: Cells, area: Area | null): string[] {
    const hits: Array<[number, number, string]> = [];
    for (const name of Object.keys(cells)) {
        const at = cellAt(name);
        if (!at || cells[name] === '') continue;
        const [c, r] = at;
        if (area && (c < area.c0 || c > area.c1 || r < area.r0 || r > area.r1)) continue;
        hits.push([r, c, name]);
    }
    return hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((h) => h[2]);
}

/** A comparison like ">=100", "<>Sem", "=0": the operator and what it compares with. */
function parseCondition(text: string): { op: string; rhs: string } | null {
    for (const op of ['>=', '<=', '<>', '>', '<', '=']) {
        if (text.startsWith(op)) return { op, rhs: text.slice(op.length).trim() };
    }
    return null;
}

function compare(op: string, cmp: number): boolean {
    if (op === '>') return cmp > 0;
    if (op === '<') return cmp < 0;
    if (op === '>=') return cmp >= 0;
    if (op === '<=') return cmp <= 0;
    if (op === '<>') return cmp !== 0;
    return cmp === 0;
}

type CellTest = (typed: string, shown: ShownCell | undefined) => boolean;

/** How a cell is tested, or why the arguments cannot test anything. */
export function matcherOf(args: FindArgs): CellTest | Problem {
    const kind = (typeof args.match === 'string' && args.match ? args.match : 'contains') as MatchKind;
    if (!MATCH_KINDS.includes(kind)) return { error: `match must be one of ${MATCH_KINDS.join(', ')}.` };
    const value = textOf(args.value);
    if (!value) return { error: 'Give the value to look for in `value`.' };
    const exact = args.caseSensitive === true;
    const fold = (s: string) => (exact ? s : s.toLowerCase());
    const both = (typed: string, shown: ShownCell | undefined) => [typed, textOf(shown?.display ?? typed)];
    if (kind === 'equals') return (typed, shown) => both(typed, shown).some((s) => fold(s.trim()) === fold(value.trim()));
    if (kind === 'contains') return (typed, shown) => both(typed, shown).some((s) => fold(s).includes(fold(value)));
    if (kind === 'regex') {
        const problem = regexProblem(value, exact ? '' : 'i');
        if (problem) return { error: `The pattern cannot be used: ${problem}.` };
        return (typed, shown) => both(typed, shown).some((s) => regexMatchOf(s, value, exact ? '' : 'i'));
    }
    const cond = parseCondition(value.trim());
    if (!cond) return { error: 'A condition starts with >, <, >=, <=, = or <>, e.g. ">=100" or "<>Paid".' };
    const n = Number(cond.rhs);
    const numeric = cond.rhs !== '' && Number.isFinite(n);
    return (typed, shown) => {
        if (numeric) {
            const v = shown?.value;
            return typeof v === 'number' && compare(cond.op, v - n);
        }
        const text = textOf(shown?.display ?? typed).trim().toLowerCase();
        const rhs = cond.rhs.toLowerCase();
        return compare(cond.op, text === rhs ? 0 : (text < rhs ? -1 : 1));
    };
}

/** Every cell that matches, in reading order. */
export function findCells(cells: Cells, shown: Shown, args: FindArgs): { cells: string[] } | Problem {
    const area = areaOf(cells, shown, args);
    if (area && 'error' in area) return area;
    const test = matcherOf(args);
    if (typeof test !== 'function') return test;
    return { cells: cellsInArea(cells, area).filter((n) => test(cells[n], shown[n])) };
}

/**
 * What a replace would write: per matched cell its new typed value. Only typed
 * values change; a formula is never rewritten as text (it is counted in
 * `skippedFormulas`, so the answer can say so).
 */
export function replacePlan(cells: Cells, shown: Shown, args: ReplaceArgs): { writes: Cells; skippedFormulas: number } | Problem {
    const kind = (typeof args.match === 'string' && args.match ? args.match : 'whole') as ReplaceKind;
    if (!REPLACE_KINDS.includes(kind)) return { error: `match must be one of ${REPLACE_KINDS.join(', ')}.` };
    const find = textOf(args.find);
    if (!find) return { error: 'Give the text to replace in `find`.' };
    const replace = textOf(args.replace);
    const exact = args.caseSensitive === true;
    if (kind === 'regex') {
        const problem = regexProblem(find, exact ? '' : 'i');
        if (problem) return { error: `The pattern cannot be used: ${problem}.` };
    }
    const area = areaOf(cells, shown, args);
    if (area && 'error' in area) return area;
    const writes: Cells = {};
    let skippedFormulas = 0;
    for (const name of cellsInArea(cells, area)) {
        const typed = cells[name];
        const next = replaced(typed, kind, find, replace, exact);
        if (next === typed) continue;
        if (typed.startsWith('=')) { skippedFormulas++; continue; }
        writes[name] = next;
    }
    return { writes, skippedFormulas };
}

function replaced(typed: string, kind: ReplaceKind, find: string, replace: string, exact: boolean): string {
    if (kind === 'whole') return (exact ? typed.trim() === find.trim() : typed.trim().toLowerCase() === find.trim().toLowerCase()) ? replace : typed;
    if (kind === 'regex') return regexReplaceOf(typed, find, replace, exact ? '' : 'i');
    if (exact) return typed.split(find).join(replace);
    const lower = typed.toLowerCase();
    const needle = find.toLowerCase();
    let out = '';
    let at = 0;
    for (let i = lower.indexOf(needle); i !== -1; i = lower.indexOf(needle, at)) {
        out += typed.slice(at, i) + replace;
        at = i + find.length;
    }
    return out + typed.slice(at);
}

/** What a cell reads as in a row: the shown value (a formula's result). */
const shownText = (cells: Cells, shown: Shown, name: string) => textOf(shown[name]?.display ?? cells[name]);

function columnsOf(cells: Cells, shown: Shown, wanted: unknown): number[] | Problem {
    if (!Array.isArray(wanted) || !wanted.length) {
        const used = new Set<number>();
        for (const name of Object.keys(cells)) { const at = cellAt(name); if (at && cells[name] !== '') used.add(at[0]); }
        return [...used].sort((a, b) => a - b);
    }
    const out: number[] = [];
    for (const w of wanted) {
        const c = columnIndex(cells, shown, textOf(w));
        if (c === -1) return { error: `This tab has no column "${textOf(w)}". Name one by its letter (A–Z) or its header in row 1.` };
        if (!out.includes(c)) out.push(c);
    }
    return out;
}

/**
 * Rows under the header, a page at a time: the header (row 1), and per row its
 * number and the shown value of each asked column (a formula also names its
 * formula). `where` keeps the rows whose cell in `where.column` matches.
 */
export function queryRows(cells: Cells, shown: Shown, args: QueryArgs) {
    const cols = columnsOf(cells, shown, args.columns);
    if ('error' in cols) return cols;
    let rowsWanted: number[];
    if (args.where && typeof args.where === 'object') {
        if (typeof args.where.column !== 'string' || !args.where.column.trim()) return { error: '`where` needs the column to test, e.g. { column: "Voornaam", match: "equals", value: "Sem" }.' };
        const found = findCells(cells, shown, args.where);
        if ('error' in found) return found;
        rowsWanted = [...new Set(found.cells.map((n) => (cellAt(n) as [number, number])[1]))];
    } else {
        rowsWanted = [...new Set(cellsInArea(cells, null).map((n) => (cellAt(n) as [number, number])[1]))].filter((r) => r > 0);
    }
    const limit = Math.min(Math.max(Math.trunc(Number(args.limit)) || QUERY_PAGE, 1), QUERY_PAGE_MAX);
    const offset = Math.max(Math.trunc(Number(args.offset)) || 0, 0);
    const page = rowsWanted.slice(offset, offset + limit);
    const head = headers(cells, shown);
    const header: Record<string, string> = {};
    for (const c of cols) header[refs.colName(c)] = head.get(c) ?? '';
    const rows = page.map((r) => {
        const rowCells: Record<string, string> = {};
        const formulas: Record<string, string> = {};
        for (const c of cols) {
            const name = `${refs.colName(c)}${r + 1}`;
            const raw = cells[name];
            if (raw === undefined || raw === '') continue;
            rowCells[refs.colName(c)] = shownText(cells, shown, name);
            if (raw.startsWith('=')) formulas[refs.colName(c)] = raw;
        }
        return { row: r + 1, cells: rowCells, ...(Object.keys(formulas).length ? { formulas } : {}) };
    });
    const next = offset + page.length;
    return { header, rows, total: rowsWanted.length, offset, nextOffset: next < rowsWanted.length ? next : null };
}

type Evaluate = (cells: Cells, options: Record<string, unknown>) => Shown;

/**
 * Formulas computed over the tab without writing them: each goes in a scratch
 * cell outside the sheet's columns (the engine reaches past Z).
 */
export function evaluateFormulas(cells: Cells, formulas: unknown[], evaluate: Evaluate, options: { workbook?: Record<string, Cells>; activeSheet?: string; locale?: string }) {
    const list = formulas.slice(0, MAX_EVALUATE).map((f) => textOf(f).trim()).filter(Boolean);
    const scratch: Cells = { ...cells };
    const names = list.map((f, i) => {
        const cell = `ZZ${i + 1}`;
        scratch[cell] = f.startsWith('=') ? f : `=${f}`;
        return cell;
    });
    const workbook = options.workbook && options.activeSheet ? { ...options.workbook, [options.activeSheet]: scratch } : undefined;
    const out = evaluate(scratch, { ...options, ...(workbook ? { workbook } : {}) });
    return names.map((cell) => ({ formula: scratch[cell], value: textOf(out[cell]?.display) }));
}

/** The cells that show an error after a write and did not before, as `D9 #DIV/0!`. */
export function newErrors(before: Shown, after: Shown, max = 20): string[] {
    const out: string[] = [];
    for (const [name, s] of Object.entries(after)) {
        if (!s?.error || before[name]?.error) continue;
        out.push(`${name} ${s.error}`);
        if (out.length >= max) break;
    }
    return out;
}
