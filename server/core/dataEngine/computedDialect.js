// @typecheck
/**
 * Author-written SQL is the least portable surface in the product.
 *
 * A stored computed field carries a raw expression that goes straight into
 * `GENERATED ALWAYS AS (<expr>) STORED`. Everything else in the data model is
 * generated from typed metadata and can simply be emitted per dialect — this
 * one string cannot, so the known SQLite idioms are translated on the way to
 * Postgres and anything else is passed through untouched.
 *
 * WHY THIS MODULE EXISTS AT ALL: the translation must not live only inside
 * scripts/migrateStudioAppsToPg.js. Migrated apps would be correct while
 * a FRESH INSTALL of the same template on the Postgres engine emitted
 * `char(59)` into PG DDL and failed at CREATE TABLE. One function, two callers
 * (dataModel's DDL emission and the migrator), so the paths cannot drift.
 *
 * Templates keep authoring the SQLite/portable form: it is the dialect the
 * expression guard, the docs and every existing definition already speak, and
 * translating one way is testable in a way "author per dialect" never is.
 */

'use strict';

const { rewriteSqliteCalls, sqliteOnlyFunctions } = require('./computedDialectCalls.mts');
const { columnRefs } = require('./dataModel/computedDeps.mts');
const { HttpError } = require('../http/errors');

/**
 * Rewrite the SQLite-flavoured idioms in a computed expression to Postgres.
 * Portable SQL (COALESCE, CASE, ||, arithmetic, length, lower, …) is returned
 * unchanged, which is the overwhelmingly common case.
 * @param {string} expr
 */
function translateComputedExpr(expr) {
    if (typeof expr !== 'string' || !expr) return expr;
    let out = expr;

    // char(59) → chr(59): SQLite's char() is Postgres's chr(). The lookbehind
    // keeps `CAST(x AS char(10))` — where char is a TYPE, not a function —
    // out of it; rewriting that to chr(10) would be a silent corruption.
    out = out.replace(/(?<!\bAS\s{1,20})\bchar\s*\(\s*(\d+)\s*\)/gi, (_m, code) => `chr(${code})`);

    // The REAL-trimming idiom rtrim(rtrim(CAST(x AS TEXT),'0'),'.') exists
    // because SQLite renders 20 as '20.0'. Postgres NUMERIC renders '20', and
    // that same rtrim would turn it into '2' — so it must become trim_scale().
    out = out.replace(
        /rtrim\s*\(\s*rtrim\s*\(\s*CAST\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s+AS\s+TEXT\s*\)\s*,\s*'0'\s*\)\s*,\s*'\.'\s*\)/gi,
        (_m, col) => `trim_scale("${col}")::text`,
    );

    // The idioms that are calls or keywords (ifnull, iif, instr, min/max of
    // several values, LIKE): read as tokens, see computedDialectCalls.mts.
    return rewriteSqliteCalls(out);
}

/**
 * The Postgres column type a stored computed field of result type `type` gets
 * (ddl.js pgType reads it from here, so the two cannot differ).
 * @param {unknown} type  computed.type
 */
function pgComputedType(type) {
    if (type === 'number') return 'NUMERIC';
    if (type === 'integer') return 'BIGINT';
    return 'TEXT';
}

/**
 * Is this field a stored computed field with an expression?
 * @param {ComputedField | null | undefined} field
 */
function isStoredExpr(field) {
    return !!field && field.type === 'computed' && !!field.computed && field.computed.stored === true
        && typeof field.computed.expr === 'string';
}

/**
 * The longest a stored computed field's expression may get once the stored
 * computed fields it reads are written out for Postgres (expandForPg). A chain
 * in which each field reads the one before it more than once grows
 * exponentially; real chains stay far below this.
 */
const MAX_EXPANDED_COMPUTED_EXPR = 20000;

/** Marks a field whose written-out form is over the ceiling, in the memo. */
const TOO_LONG = Symbol('too long');

/**
 * @param {string | null} key  the field being written out
 */
function tooLongError(key) {
    const name = key ? `"${key}"` : 'a stored computed field';
    return new HttpError(400, 'computed_expr_too_long',
        `The stored computed field ${name} reads other stored computed fields whose rules, written out in full for Postgres, `
        + `come to more than ${MAX_EXPANDED_COMPUTED_EXPR} characters. Read fewer of them, or fewer times.`);
}

/**
 * The written-out form of one stored computed field, computed once per call of
 * computedExprFor (the memo), or TOO_LONG.
 * @param {ExpandCtx} ctx
 * @param {string} name  lower-case key
 * @param {ComputedField} target
 * @param {string[]} stack
 * @returns {string | typeof TOO_LONG}
 */
function expandedField(ctx, name, target, stack) {
    const known = ctx.memo.get(name);
    if (known !== undefined) return known;
    let value;
    try {
        value = expandWith(ctx, /** @type {string} */ (target.computed?.expr), [...stack, name]);
    } catch (err) {
        if (!(err instanceof ExpandTooLong)) throw err;
        value = TOO_LONG;
    }
    ctx.memo.set(name, value);
    return value;
}

/** Thrown inside the expansion when it passes the ceiling. */
class ExpandTooLong extends Error {}

/**
 * @param {ExpandCtx} ctx
 * @param {string} expr
 * @param {string[]} stack  lower-case keys being written out (a circle stops there; the validator refuses one)
 * @returns {string}
 */
function expandWith(ctx, expr, stack) {
    const translated = translateComputedExpr(expr);
    /** @type {string[]} */
    const parts = [];
    let pos = 0;
    let length = 0;
    for (const ref of columnRefs(translated)) {
        const target = ctx.byKey.get(ref.name);
        if (!target || stack.includes(ref.name)) continue;
        const inner = expandedField(ctx, ref.name, target, stack);
        if (inner === TOO_LONG) throw new ExpandTooLong();
        const piece = `((${inner})::${pgComputedType(target.computed?.type)})`;
        parts.push(translated.slice(pos, ref.at), piece);
        length += ref.at - pos + piece.length;
        pos = ref.end;
        if (length > MAX_EXPANDED_COMPUTED_EXPR) throw new ExpandTooLong();
    }
    if (!parts.length) return translated;
    parts.push(translated.slice(pos));
    return parts.join('');
}

/**
 * The Postgres form of an expression with every stored computed field it reads
 * written out in full.
 *
 * Postgres refuses a generated column that reads another generated column
 * (42P17), SQLite allows it. So that a chain of stored computed fields means
 * the same on both, each name of another stored computed field of the table is
 * replaced by that field's own expression, in parentheses and cast to the type
 * its column has: the value the column would have held. The planner rebuilds a
 * field whenever a field it reads changes (dataModel/computedDeps.mts), so the
 * written-out copy never goes stale.
 *
 * Each field is written out once (a memo) and the result is refused with an
 * HttpError 400 once it passes MAX_EXPANDED_COMPUTED_EXPR, so a chain that
 * doubles at every step costs at most the ceiling, never gigabytes.
 *
 * @param {string} expr
 * @param {ComputedField[]} fields  the fields of the table
 * @param {string | null} key  lower-case key of the field the expression belongs to
 * @returns {string}
 */
function expandForPg(expr, fields, key) {
    const byKey = new Map(fields.filter(isStoredExpr).map((field) => [String(field.key).toLowerCase(), field]));
    if (!byKey.size) return translateComputedExpr(expr);
    try {
        return expandWith({ byKey, memo: new Map() }, expr, key ? [key] : []);
    } catch (err) {
        if (err instanceof ExpandTooLong) throw tooLongError(key);
        throw err;
    }
}

/**
 * Translate for the named dialect; 'sqlite' is the identity. With the table's
 * fields (`ctx.fields`, and `ctx.key`: the key of the field the expression
 * belongs to) the Postgres form also writes out the stored computed fields the
 * expression reads (expandForPg), and throws an HttpError 400
 * `computed_expr_too_long` past MAX_EXPANDED_COMPUTED_EXPR.
 * @param {string} expr
 * @param {string} dialect
 * @param {{ fields?: ComputedField[] | null, key?: string | null }} [ctx]
 */
function computedExprFor(expr, dialect, ctx = {}) {
    if (dialect !== 'pg') return expr;
    if (typeof expr !== 'string' || !Array.isArray(ctx.fields)) return translateComputedExpr(expr);
    return expandForPg(expr, ctx.fields, typeof ctx.key === 'string' ? ctx.key.toLowerCase() : null);
}

/**
 * The keys of the stored computed fields of a table whose Postgres form, with
 * the stored computed fields they read written out, would pass
 * MAX_EXPANDED_COMPUTED_EXPR. One memo for the whole table, so the check costs
 * at most the ceiling per field.
 * @param {ComputedField[]} fields
 * @returns {string[]}
 */
function overlongPgExpansions(fields) {
    const stored = fields.filter(isStoredExpr);
    if (!stored.length) return [];
    const ctx = { byKey: new Map(stored.map((field) => [String(field.key).toLowerCase(), field])), memo: new Map() };
    return stored
        .filter((field) => expandedField(ctx, String(field.key).toLowerCase(), field, []) === TOO_LONG)
        .map((field) => String(field.key));
}

module.exports = {
    translateComputedExpr, computedExprFor, pgComputedType, sqliteOnlyFunctions,
    overlongPgExpansions, MAX_EXPANDED_COMPUTED_EXPR,
};

/**
 * A model field as this module reads it.
 * @typedef {{ key?: string, type?: string, computed?: { expr?: unknown, stored?: unknown, type?: unknown } | null }} ComputedField
 */

/**
 * One written-out expression: the stored computed fields by lower-case key, and
 * the written-out form of each that was needed.
 * @typedef {{ byKey: Map<string, ComputedField>, memo: Map<string, string | typeof TOO_LONG> }} ExpandCtx
 */
