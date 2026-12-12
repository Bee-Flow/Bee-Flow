/**
 * The recipe dialect: what an expression in a recipe step (`derive`, and the aggregates of `group`)
 * may call, on Postgres only. One parser (exprTree.mts) with this list of functions:
 *
 *   coalesce, abs, round, greatest, least       as in a measure (exprTree.mts NUMERIC_FUNCTIONS)
 *   year(d), quarter(d), month(d), day(d),       a part of a date or a time, a whole number
 *   week(d), weekday(d), hour(d)                 (week: the ISO week; weekday: 1 Monday … 7 Sunday)
 *   date_trunc('<unit>', d)                      the start of its year, quarter, month, week, day or hour;
 *                                                the unit is a fixed word, never a column
 *   make_date(y, m, d)                           a date from three whole numbers
 *   split_part(t, 'sep', n)                      the n-th piece (from 1) of a text cut at a separator
 *   strpos(t, 'part')                            where a part starts in a text (from 1; 0 when it is not there)
 *   left(t, n), right(t, n)                      the first or the last n characters of a text
 *   lpad(t, n [, 'fill'])                        a text made n characters long by filling it on the left;
 *                                                n is a whole number written in the formula, at most
 *                                                STUDIO_QUERY_MAX_TEXT (default 10000; 0: no limit)
 *   initcap(t), lower(t), upper(t), trim(t)      capitals and spaces
 *   length(t), concat(a, b, …)                   how long a text is; texts joined (an empty value counts as no text),
 *                                                cut at STUDIO_QUERY_MAX_TEXT characters, so derived columns that join
 *                                                each other step after step cannot grow without end
 *
 * A refresh runs in the app's own time zone (withAppTx sets it for every transaction), so the month
 * of a moment is the app's local month. A text function takes any column: a number or a date is
 * read as its text.
 *
 * TYPES. `typeOfExpr` gives the coarse type of a tree from the types of the columns it reads, and
 * the sentences of what cannot work (a date part of a number, arithmetic on text). The SQL casts
 * every argument where Postgres would otherwise guess, so a refresh never fails on a type it was
 * told about here.
 *
 * LAYER: core/, pure.
 */

import { createRequire } from 'node:module';

import { NUMERIC_FUNCTIONS, exprToSql, parseExpr, type ExprNode, type FunctionSpec, type SqlPart } from './exprTree.mts';
import type { ColumnType } from './recipeSteps/types.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

/** The longest text lpad or concat makes (STUDIO_QUERY_MAX_TEXT, default 10000; 0: no limit). */
export function maxRecipeText(): number {
    return envInt('STUDIO_QUERY_MAX_TEXT', 10_000, { min: 0 });
}

/** The units of date_trunc. */
export const DATE_TRUNC_UNITS: readonly string[] = Object.freeze(['year', 'quarter', 'month', 'week', 'day', 'hour']);

const DATE_PARTS: Readonly<Record<string, string>> = Object.freeze({
    year: 'YEAR', quarter: 'QUARTER', month: 'MONTH', day: 'DAY', week: 'WEEK', weekday: 'ISODOW', hour: 'HOUR',
});

/** The text functions, with how many arguments each takes. */
const TEXT_FUNCTIONS: Readonly<Record<string, FunctionSpec>> = Object.freeze({
    split_part: Object.freeze({ min: 3, max: 3 }),
    strpos: Object.freeze({ min: 2, max: 2 }),
    left: Object.freeze({ min: 2, max: 2 }),
    right: Object.freeze({ min: 2, max: 2 }),
    lpad: Object.freeze({ min: 2, max: 3 }),
    initcap: Object.freeze({ min: 1, max: 1 }),
    lower: Object.freeze({ min: 1, max: 1 }),
    upper: Object.freeze({ min: 1, max: 1 }),
    trim: Object.freeze({ min: 1, max: 1 }),
    length: Object.freeze({ min: 1, max: 1 }),
    concat: Object.freeze({ min: 1, max: 8 }),
});

/** Every function a recipe expression may call, with how many arguments it takes. */
export const RECIPE_FUNCTIONS: Readonly<Record<string, FunctionSpec>> = Object.freeze({
    ...NUMERIC_FUNCTIONS,
    ...Object.fromEntries(Object.keys(DATE_PARTS).map((fn) => [fn, Object.freeze({ min: 1, max: 1 })])),
    date_trunc: Object.freeze({ min: 2, max: 2 }),
    make_date: Object.freeze({ min: 3, max: 3 }),
    ...TEXT_FUNCTIONS,
});

/** Parse a recipe expression: one name per column (no paths), text literals allowed. */
export function parseRecipeExpr(text: unknown): ReturnType<typeof parseExpr> {
    return parseExpr(text, { functions: RECIPE_FUNCTIONS, strings: true, paths: false });
}

const num = (a: string): string => `CAST(${a} AS double precision)`;
const txt = (a: string): string => `CAST(${a} AS text)`;
const whole = (a: string): string => `CAST(${a} AS integer)`;

/** The SQL of every recipe function over its compiled arguments. */
const RECIPE_SQL: Readonly<Record<string, (args: string[]) => string>> = Object.freeze({
    coalesce: (a) => `COALESCE(${a.join(', ')})`,
    abs: (a) => `ABS(${num(a[0])})`,
    round: (a) => (a.length > 1 ? `CAST(ROUND(CAST(${a[0]} AS numeric), ${whole(a[1])}) AS double precision)` : `ROUND(${num(a[0])})`),
    greatest: (a) => `GREATEST(${a.join(', ')})`,
    least: (a) => `LEAST(${a.join(', ')})`,
    ...Object.fromEntries(Object.entries(DATE_PARTS).map(([fn, part]) => [fn, (a: string[]) => `CAST(EXTRACT(${part} FROM CAST(${a[0]} AS timestamptz)) AS integer)`])),
    // The unit is a bound text the type check held to DATE_TRUNC_UNITS.
    date_trunc: (a) => `date_trunc(${a[0]}, CAST(${a[1]} AS timestamptz))`,
    make_date: (a) => `make_date(${whole(a[0])}, ${whole(a[1])}, ${whole(a[2])})`,
    // The separator and the fill are bound texts; the positions are whole numbers the type check held to a number in the text.
    split_part: (a) => `split_part(${txt(a[0])}, ${txt(a[1])}, ${whole(a[2])})`,
    strpos: (a) => `strpos(${txt(a[0])}, ${txt(a[1])})`,
    left: (a) => `left(${txt(a[0])}, ${whole(a[1])})`,
    right: (a) => `right(${txt(a[0])}, ${whole(a[1])})`,
    // The length is a whole number written in the formula, held to maxRecipeText by the type check.
    lpad: (a) => `lpad(${txt(a[0])}, ${whole(a[1])}${a.length > 2 ? `, ${txt(a[2])}` : ''})`,
    initcap: (a) => `initcap(${txt(a[0])})`,
    lower: (a) => `lower(${txt(a[0])})`,
    upper: (a) => `upper(${txt(a[0])})`,
    trim: (a) => `btrim(${txt(a[0])})`,
    length: (a) => `length(${txt(a[0])})`,
    concat: (a) => {
        const max = maxRecipeText();
        const joined = `concat(${a.map(txt).join(', ')})`;
        return max > 0 ? `left(${joined}, ${Math.trunc(max)})` : joined;
    },
});

/** The SQL of a checked tree; `column` answers the SQL of a column name (or null for none). */
export function recipeExprSql(node: ExprNode, column: (name: string) => string | null): SqlPart {
    return exprToSql(node, (path) => {
        const sql = path.length === 1 ? column(path[0]) : null;
        return sql === null ? null : { sql, params: [] };
    }, RECIPE_SQL);
}

const isNumber = (t: ColumnType): boolean => t === 'number' || t === 'any';
const isMoment = (t: ColumnType): boolean => t === 'date' || t === 'datetime' || t === 'any';
const isTextLike = (t: ColumnType): boolean => t === 'text' || t === 'richtext' || t === 'select' || t === 'any';

type Typing = { type: ColumnType; errors: string[] };

/** Where a text function takes a number (a length or a position), by function. */
const COUNT_ARGS: Readonly<Record<string, number>> = Object.freeze({ left: 1, right: 1, lpad: 1 });

/** What is wrong with the length of lpad: a length read from a column could make every row as long as Postgres allows, so it is written in the formula. */
function padErrors(size: ExprNode): string[] {
    const max = maxRecipeText();
    if (size.k === 'num' && !size.v.includes('.') && !(max > 0 && Number(size.v) > max)) return [];
    return [`lpad() takes a whole number${max > 0 ? ` from 0 to ${max}` : ''} as its length, written in the formula (STUDIO_QUERY_MAX_TEXT)`];
}

function textCallType(n: Extract<ExprNode, { k: 'call' }>, args: ColumnType[], errors: string[]): ColumnType {
    if (n.fn === 'split_part') {
        const place = n.args[2];
        // Piece 0 fails a refresh in Postgres, so the piece is a whole number from 1 written in the formula.
        if (place.k !== 'num' || place.v.includes('.') || Number(place.v) < 1) errors.push('split_part() takes a whole number from 1 as its third part, written in the formula');
    }
    if (n.fn === 'lpad') errors.push(...padErrors(n.args[1]));
    if (Object.hasOwn(COUNT_ARGS, n.fn) && !isNumber(args[COUNT_ARGS[n.fn]])) errors.push(`${n.fn}() takes a number as its length`);
    if (args.some((t) => t === 'json' || t === 'multiselect')) errors.push(`${n.fn}() takes text, a number or a date`);
    return n.fn === 'strpos' || n.fn === 'length' ? 'number' : 'text';
}

/** coalesce, greatest and least take values of one type and answer that type. */
function sameTypeCall(fn: string, args: ColumnType[], errors: string[]): ColumnType {
    const known = args.filter((t) => t !== 'any');
    if (new Set(known.map((t) => (isTextLike(t) ? 'text' : t))).size > 1) errors.push(`${fn}() takes values of one type`);
    return known[0] ?? 'any';
}

function callType(n: Extract<ExprNode, { k: 'call' }>, args: ColumnType[], errors: string[]): ColumnType {
    if (Object.hasOwn(DATE_PARTS, n.fn)) {
        if (!isMoment(args[0])) errors.push(`${n.fn}() needs a date or a date and time`);
        return 'number';
    }
    if (n.fn === 'date_trunc') {
        const unit = n.args[0];
        if (unit.k !== 'str' || !DATE_TRUNC_UNITS.includes(unit.v)) errors.push(`date_trunc() takes a unit first: one of ${DATE_TRUNC_UNITS.map((u) => `'${u}'`).join(', ')}`);
        if (!isMoment(args[1])) errors.push('date_trunc() needs a date or a date and time');
        return 'datetime';
    }
    if (n.fn === 'make_date') {
        if (!args.every(isNumber)) errors.push('make_date() takes three whole numbers: year, month, day');
        return 'date';
    }
    if (Object.hasOwn(TEXT_FUNCTIONS, n.fn)) return textCallType(n, args, errors);
    if (n.fn === 'coalesce' || n.fn === 'greatest' || n.fn === 'least') return sameTypeCall(n.fn, args, errors);
    if (!args.every(isNumber)) errors.push(`${n.fn}() takes numbers`);
    return 'number';
}

type Go = (n: ExprNode) => ColumnType;
type Typer = (n: ExprNode, go: Go, errors: string[], columnType: (name: string) => ColumnType | null) => ColumnType;
type NodeOf<K extends ExprNode['k']> = Extract<ExprNode, { k: K }>;

const sameKind = (t: ColumnType): string => (isTextLike(t) ? 'text' : t === 'datetime' ? 'date' : t);

/** The type of each kind of node, and what cannot work in it. */
const TYPER_TABLE: Record<ExprNode['k'], Typer> = {
    num: () => 'number',
    str: () => 'text',
    bool: () => 'bool',
    null: () => 'any',
    ref: (n, _go, errors, columnType) => {
        const { path } = n as NodeOf<'ref'>;
        const t = path.length === 1 ? columnType(path[0]) : null;
        if (t === null) errors.push(`"${path.join('.')}" is not a column at this step`);
        return t ?? 'any';
    },
    neg: (n, go, errors) => { if (!isNumber(go((n as NodeOf<'neg'>).a))) errors.push('a minus sign needs a number'); return 'number'; },
    not: (n, go) => { go((n as NodeOf<'not'>).a); return 'bool'; },
    bin: (n, go, errors) => {
        const b = n as NodeOf<'bin'>;
        const [left, right] = [go(b.a), go(b.b)];
        if (!isNumber(left) || !isNumber(right)) errors.push(`${b.op} needs numbers on both sides`);
        return 'number';
    },
    cmp: (n, go, errors) => {
        const c = n as NodeOf<'cmp'>;
        const [a, b] = [go(c.a), go(c.b)];
        if (a !== 'any' && b !== 'any' && sameKind(a) !== sameKind(b)) errors.push(`${c.op} compares values of two types`);
        return 'bool';
    },
    logic: (n, go) => { go((n as NodeOf<'logic'>).a); go((n as NodeOf<'logic'>).b); return 'bool'; },
    case: (n, go) => {
        const c = n as NodeOf<'case'>;
        for (const w of c.whens) go(w.when);
        const types = [...c.whens.map((w) => go(w.then)), ...(c.else ? [go(c.else)] : [])].filter((t) => t !== 'any');
        return new Set(types).size === 1 ? types[0] : 'any';
    },
    call: (n, go, errors) => callType(n as NodeOf<'call'>, (n as NodeOf<'call'>).args.map(go), errors),
};
const TYPERS: Readonly<Record<ExprNode['k'], Typer>> = Object.freeze(TYPER_TABLE);

/** The coarse type of a tree and what cannot work in it; `columnType` gives the type of a column name (null: no such column). */
export function typeOfExpr(node: ExprNode, columnType: (name: string) => ColumnType | null): Typing {
    const errors: string[] = [];
    const go = (n: ExprNode): ColumnType => (TYPERS[n.k] as Typer)(n, go, errors, columnType);
    const type = go(node);
    return { type, errors: [...new Set(errors)] };
}
