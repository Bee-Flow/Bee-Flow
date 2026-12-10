// @typecheck
/**
 * Author-written SQL is the least portable surface in the product.
 *
 * A stored computed field carries a raw expression that goes straight into
 * the database: `GENERATED ALWAYS AS (<expr>) STORED` on SQLite, an assignment
 * in the table's row trigger on Postgres. Everything else in the data model is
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
        // A bare name folds to lower case, so the quoted form is the lower-case one.
        (_m, col) => `trim_scale("${col.toLowerCase()}")::text`,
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
 * Translate for the named dialect; 'sqlite' is the identity.
 *
 * On Postgres a stored computed field is a plain column that a row trigger
 * assigns (dataModel/storedComputedTrigger.mts): the trigger reads the columns of
 * the row, the stored computed fields before it included, so an expression is
 * never written out into the expressions that read it and has no length limit
 * beyond its own (DATA_LIMITS.MAX_COMPUTED_EXPR).
 * @param {string} expr
 * @param {string} dialect
 */
function computedExprFor(expr, dialect) {
    return dialect === 'pg' ? translateComputedExpr(expr) : expr;
}

module.exports = { translateComputedExpr, computedExprFor, pgComputedType, sqliteOnlyFunctions };
