/**
 * A formula found from examples: a person types the wanted result for a few rows and this module
 * looks for the expression, by code, in the closed set of functions of the recipe dialect
 * (recipeDialect.mts). No model is asked and no row leaves this process.
 *
 * HOW. Expressions are built from the bottom up by size: the columns the rows have, a few texts
 * and numbers the formula may name, then each function over what was already built. Every
 * expression is run on the example rows, with the semantics Postgres gives the same function, and
 * two expressions that give the same answers on all examples count as one (the smaller stays). An
 * expression that gives the wanted result on every example is a match; the search stops after the
 * size where the first match was found, so the shortest formulas win. Only a formula that reads at
 * least one column is a result. The caller checks the winner on the whole column in SQL
 * (appStudio/warehouse/recipeExprPropose.mts), which is the real judge: this module only
 * suggests text, and a text only ever reaches SQL by the parser and the compiler of the recipe.
 *
 * Bounded: at most `limit` expressions are built (the caller's STUDIO_QUERY_SUGGEST_CANDIDATES) and
 * none longer than MAX_SIZE parts; the answer says when the search was cut short.
 *
 * LAYER: core/, pure.
 */

import type { ColumnType } from './recipeSteps/types.mts';

export type SearchColumn = { key: string; type: ColumnType };
export type ExampleRow = { values: Readonly<Record<string, unknown>>; output: string };
export type Found = { expr: string; matched: number; of: number; size: number };
export type SearchAnswer = { found: Found[]; built: number; cut: boolean };

type Value = string | number | null;
type Kind = 'text' | 'num' | 'date';
type Term = { text: string; kind: Kind; size: number; vals: Value[]; reads: boolean };

/** The longest formula, in parts (a name, a text, a number or a function each count one). */
export const MAX_SIZE = 9;
const KEEP = 5;
const SEPARATOR_MAX = 12;
const SMALL_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 100, 1000];
const WORD_POSITIONS = [1, 2, 3, 4];
const DATE_PARTS: readonly string[] = ['year', 'quarter', 'month', 'day', 'week', 'weekday'];

const isTextLike = (t: ColumnType): boolean => t === 'text' || t === 'richtext' || t === 'select';
const quote = (s: string): string => `'${s.split('\'').join('\'\'')}'`;
const isLetterOrDigit = (c: string): boolean => c.toLowerCase() !== c.toUpperCase() || (c >= '0' && c <= '9');

function chars(s: string): string[] { return [...s]; }

// ── Postgres semantics of each function, on a value that is not null ─────────

function splitPart(s: string, sep: string, n: number): string {
    if (sep === '') return n === 1 ? s : '';
    const parts = s.split(sep);
    return parts[n - 1] ?? '';
}

function leftOf(s: string, n: number): string {
    const c = chars(s);
    return (n >= 0 ? c.slice(0, n) : c.slice(0, Math.max(0, c.length + n))).join('');
}

function rightOf(s: string, n: number): string {
    const c = chars(s);
    if (n >= 0) return n === 0 ? '' : c.slice(-n).join('');
    return c.slice(-n).join('');
}

function lpadOf(s: string, n: number, fill: string): string {
    if (n <= 0) return '';
    const c = chars(s);
    if (c.length >= n) return c.slice(0, n).join('');
    if (fill === '') return s;
    const need = n - c.length;
    const f = chars(fill);
    let pad = '';
    for (let i = 0; i < need; i += 1) pad += f[i % f.length];
    return pad + s;
}

function initcapOf(s: string): string {
    let out = '';
    let start = true;
    for (const c of s.toLowerCase()) {
        out += start && isLetterOrDigit(c) ? c.toUpperCase() : c;
        start = !isLetterOrDigit(c);
    }
    return out;
}

function trimOf(s: string): string {
    let a = 0;
    let b = s.length;
    while (a < b && s[a] === ' ') a += 1;
    while (b > a && s[b - 1] === ' ') b -= 1;
    return s.slice(a, b);
}

const whole = (n: number): number => Math.round(n);

/** The parts of a date written as YYYY-MM-DD (with or without a time after it); null when it is none. */
function dateParts(v: string): { y: number; m: number; d: number; weekday: number; week: number } | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const at = new Date(Date.UTC(y, mo - 1, d));
    if (at.getUTCFullYear() !== y || at.getUTCMonth() !== mo - 1) return null;
    const weekday = ((at.getUTCDay() + 6) % 7) + 1;
    // The ISO week: the week of the Thursday of this one.
    const thursday = new Date(at.getTime() + (4 - weekday) * 86_400_000);
    const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
    return { y, m: mo, d, weekday, week: Math.floor((thursday.getTime() - jan1) / 86_400_000 / 7) + 1 };
}

function datePart(part: string, v: string): number | null {
    const p = dateParts(v);
    if (!p) return null;
    switch (part) {
        case 'year': return p.y;
        case 'quarter': return Math.floor((p.m - 1) / 3) + 1;
        case 'month': return p.m;
        case 'day': return p.d;
        case 'week': return p.week;
        default: return p.weekday;
    }
}

// ── The terms ───────────────────────────────────────────────────────────────

const textOf = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const numberOf = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

function columnTerms(columns: readonly SearchColumn[], rows: readonly ExampleRow[]): Term[] {
    const out: Term[] = [];
    for (const c of columns) {
        const raw = rows.map((r) => r.values[c.key]);
        if (raw.every((v) => v === null || v === undefined)) continue;
        if (isTextLike(c.type) || c.type === 'any') out.push({ text: c.key, kind: 'text', size: 1, vals: raw.map(textOf), reads: true });
        if (c.type === 'number') {
            out.push({ text: c.key, kind: 'num', size: 1, vals: raw.map(numberOf), reads: true });
            // A number read as its text, for the text functions: a code padded with zeros.
            out.push({ text: c.key, kind: 'text', size: 1, vals: raw.map((v) => { const n = numberOf(v); return n === null ? null : String(n); }), reads: true });
        }
        if (c.type === 'date' || c.type === 'datetime') out.push({ text: c.key, kind: 'date', size: 1, vals: raw.map(textOf), reads: true });
    }
    return out;
}

/** The separators the formula may name: the characters that are no letter or digit in the example texts, and a space. */
function separatorsOf(rows: readonly ExampleRow[], terms: readonly Term[]): string[] {
    const found = new Map<string, number>();
    const add = (s: string): void => { for (const c of chars(s)) if (!isLetterOrDigit(c)) found.set(c, (found.get(c) ?? 0) + 1); };
    for (const t of terms) if (t.kind === 'text') for (const v of t.vals) if (typeof v === 'string') add(v);
    for (const r of rows) add(r.output);
    return [...found.entries()].sort((a, b) => b[1] - a[1]).slice(0, SEPARATOR_MAX).map(([c]) => c);
}

const signature = (t: Term): string => `${t.kind}:${JSON.stringify(t.vals)}`;

/** A number written with leading zeros ("0042") is a text: only a padding function gives it. */
const hasLeadingZeros = (s: string): boolean => s.length > 1 && s[0] === '0' && s[1] >= '0' && s[1] <= '9';

/** The wanted outputs, once as text and once as a number (null: left empty; NaN: no number, so no number matches). */
function wanted(rows: readonly ExampleRow[]): { text: string[]; num: number[] | Array<number | null> } {
    const num = rows.map((r) => {
        if (r.output.trim() === '') return null;
        const n = numberOf(r.output);
        return n === null || hasLeadingZeros(r.output.trim()) ? Number.NaN : n;
    });
    return { text: rows.map((r) => r.output), num };
}

function matches(t: Term, want: ReturnType<typeof wanted>): number {
    let n = 0;
    for (let i = 0; i < t.vals.length; i += 1) {
        const v = t.vals[i];
        if (t.kind === 'text') { if ((v ?? '') === want.text[i]) n += 1; }
        else if (t.kind === 'num') {
            const w = want.num[i];
            if (v === null || w === null ? v === w : Math.abs((v as number) - w) < 1e-9) n += 1;
        }
    }
    return n;
}

type Make = (text: string, kind: Kind, size: number, vals: Value[], reads: boolean) => void;

/** Apply `f` to the non-null values of the arguments, null when one is null (the strict functions). */
function lift<T>(args: ReadonlyArray<readonly Value[]>, f: (...a: never[]) => T | null): Array<T | null> {
    const n = args[0]?.length ?? 0;
    const out: Array<T | null> = [];
    for (let i = 0; i < n; i += 1) {
        const row = args.map((a) => a[i]);
        out.push(row.some((v) => v === null) ? null : (f as (...a: Value[]) => T | null)(...row));
    }
    return out;
}

type Pools = { text: Term[][]; num: Term[][]; date: Term[][] };
const at = (pool: Term[][], size: number): Term[] => pool[size] ?? [];

function unaryTexts(size: number, pools: Pools, make: Make): void {
    for (const t of at(pools.text, size - 1)) {
        if (!t.reads) continue;
        make(`initcap(${t.text})`, 'text', size, lift([t.vals], initcapOf as never), true);
        make(`lower(${t.text})`, 'text', size, lift([t.vals], ((s: string) => s.toLowerCase()) as never), true);
        make(`upper(${t.text})`, 'text', size, lift([t.vals], ((s: string) => s.toUpperCase()) as never), true);
        make(`trim(${t.text})`, 'text', size, lift([t.vals], trimOf as never), true);
        make(`length(${t.text})`, 'num', size, lift([t.vals], ((s: string) => chars(s).length) as never), true);
    }
}

function separatorTexts(size: number, pools: Pools, seps: readonly string[], make: Make): void {
    for (const t of at(pools.text, size - 3)) {
        if (!t.reads) continue;
        for (const sep of seps) {
            for (const n of WORD_POSITIONS) {
                make(`split_part(${t.text}, ${quote(sep)}, ${n})`, 'text', size, lift([t.vals], ((s: string) => splitPart(s, sep, n)) as never), true);
            }
        }
    }
    for (const t of at(pools.text, size - 2)) {
        if (!t.reads) continue;
        for (const sep of seps) make(`strpos(${t.text}, ${quote(sep)})`, 'num', size, lift([t.vals], ((s: string) => (s.indexOf(sep) + 1)) as never), true);
    }
}

function cutTexts(size: number, pools: Pools, make: Make): void {
    for (let a = 1; a <= size - 2; a += 1) {
        for (const t of at(pools.text, a)) {
            if (!t.reads) continue;
            for (const n of at(pools.num, size - 1 - a)) {
                make(`left(${t.text}, ${n.text})`, 'text', size, lift([t.vals, n.vals], ((s: string, k: number) => leftOf(s, whole(k))) as never), true);
                make(`right(${t.text}, ${n.text})`, 'text', size, lift([t.vals, n.vals], ((s: string, k: number) => rightOf(s, whole(k))) as never), true);
            }
        }
    }
}

function padTexts(size: number, pools: Pools, lengths: readonly number[], make: Make): void {
    for (const t of at(pools.text, size - 3)) {
        if (!t.reads) continue;
        for (const n of lengths) {
            for (const fill of ['0', ' ']) make(`lpad(${t.text}, ${n}, ${quote(fill)})`, 'text', size, lift([t.vals], ((s: string) => lpadOf(s, n, fill)) as never), true);
        }
    }
}

function joinedTexts(size: number, pools: Pools, make: Make): void {
    for (let a = 1; a <= size - 2; a += 1) {
        for (const x of at(pools.text, a)) {
            for (const y of at(pools.text, size - 1 - a)) {
                if (!x.reads && !y.reads) continue;
                const vals = x.vals.map((v, i) => `${v ?? ''}${y.vals[i] ?? ''}`);
                make(`concat(${x.text}, ${y.text})`, 'text', size, vals, true);
            }
        }
    }
}

const ARITHMETIC: ReadonlyArray<[string, (a: number, b: number) => number | null]> = [
    ['+', (a, b) => a + b], ['-', (a, b) => a - b], ['*', (a, b) => a * b], ['/', (a, b) => (b === 0 ? null : a / b)],
];

function sums(size: number, pools: Pools, make: Make): void {
    for (let a = 1; a <= size - 2; a += 1) {
        for (const x of at(pools.num, a)) {
            for (const y of at(pools.num, size - 1 - a)) {
                if (!x.reads && !y.reads) continue;
                for (const [op, f] of ARITHMETIC) make(`(${x.text} ${op} ${y.text})`, 'num', size, lift([x.vals, y.vals], f as never), true);
            }
        }
    }
}

function dateTerms(size: number, pools: Pools, make: Make): void {
    for (const d of at(pools.date, size - 1)) {
        for (const part of DATE_PARTS) make(`${part}(${d.text})`, 'num', size, lift([d.vals], ((s: string) => datePart(part, s)) as never), true);
    }
}

/** `(a + b)` as `a + b`: the brackets a sum was built with are not part of a whole formula. */
function withoutOuterParens(text: string): string {
    if (!text.startsWith('(') || !text.endsWith(')')) return text;
    let depth = 0;
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
        const c = text[i];
        if (c === '\'') quoted = !quoted;
        else if (!quoted && c === '(') depth += 1;
        else if (!quoted && c === ')') { depth -= 1; if (depth === 0 && i < text.length - 1) return text; }
    }
    return text.slice(1, -1);
}

/** The formulas that give the wanted result on the examples, shortest first (see the header). */
export function searchExpression(columns: readonly SearchColumn[], rows: readonly ExampleRow[], limit: number): SearchAnswer {
    const base = columnTerms(columns, rows);
    if (!rows.length || !base.length) return { found: [], built: 0, cut: false };
    const want = wanted(rows);
    const seps = separatorsOf(rows, base);
    const lengths = [...new Set(rows.map((r) => chars(r.output).length).filter((n) => n > 0 && n <= 40))].slice(0, 4);
    const pools: Pools = { text: [], num: [], date: [] };
    const seen = new Set<string>();
    const results: Array<Found> = [];
    let built = 0;
    let cut = false;
    const keep = (t: Term): void => {
        const sig = signature(t);
        if (seen.has(sig)) return;
        seen.add(sig);
        (pools[t.kind][t.size] ??= []).push(t);
    };
    const make: Make = (text, kind, size, vals, reads) => {
        if (cut) return;
        if (limit > 0 && built >= limit) { cut = true; return; }
        const t: Term = { text, kind, size, vals, reads };
        if (seen.has(signature(t))) return;
        built += 1;
        keep(t);
        if (kind === 'date') return;
        const matched = matches(t, want);
        if (matched > 0 && reads) results.push({ expr: text, matched, of: rows.length, size });
    };
    for (const t of base) { built += 1; keep(t); if (t.kind !== 'date') { const m = matches(t, want); if (m > 0) results.push({ expr: t.text, matched: m, of: rows.length, size: 1 }); } }
    // The texts and numbers a formula may name. They read nothing, so a result must also hold a column.
    const constant = (text: string, kind: Kind, vals: Value[]): void => keep({ text, kind, size: 1, vals, reads: false });
    for (const s of seps) constant(quote(s), 'text', rows.map(() => s));
    for (const n of SMALL_NUMBERS) constant(String(n), 'num', rows.map(() => n));
    for (let size = 2; size <= MAX_SIZE && !cut; size += 1) {
        unaryTexts(size, pools, make);
        separatorTexts(size, pools, seps, make);
        cutTexts(size, pools, make);
        padTexts(size, pools, lengths, make);
        joinedTexts(size, pools, make);
        sums(size, pools, make);
        dateTerms(size, pools, make);
        if (results.some((r) => r.matched === rows.length)) break;
    }
    const ranked = results
        .map((r) => ({ ...r, expr: withoutOuterParens(r.expr) }))
        .sort((a, b) => b.matched - a.matched || a.size - b.size || a.expr.localeCompare(b.expr))
        .filter((r, i, all) => all.findIndex((x) => x.expr === r.expr) === i)
        .slice(0, KEEP);
    return { found: ranked, built, cut };
}

/** Used by the tests: the value of a function on a text, as Postgres gives it. */
export const semantics = Object.freeze({ splitPart, leftOf, rightOf, lpadOf, initcapOf, trimOf, datePart });
