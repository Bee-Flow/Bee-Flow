/**
 * Which statements of a migration plan an older release keeps working on
 * (the additive part of a data model change, stores/studioAppData/dataModel.js
 * additiveModel).
 */

/**
 * The statements that build the word-search objects of a field on SQLite
 * (core/dataEngine/dataModel/fulltext.mts): the FTS table, its three triggers
 * and the two statements that fill it. All of them name `_fts_<16 hex>`, a name
 * no table of the model can have, and none changes a row of the app's tables.
 */
const FTS_BUILD_STATEMENTS: readonly RegExp[] = [
    /^CREATE VIRTUAL TABLE IF NOT EXISTS "_fts_[0-9a-f]{16}" USING fts5\(/,
    /^CREATE TRIGGER IF NOT EXISTS "_fts_[0-9a-f]{16}_a[iud]" AFTER (?:INSERT|UPDATE OF "(?:[^"]|"")*"|DELETE) ON /,
    /^DELETE FROM "_fts_[0-9a-f]{16}"$/,
    /^INSERT INTO "_fts_[0-9a-f]{16}"\(rowid, id, body\) SELECT /,
];

/**
 * One plan entry an older release keeps working on: a new table, a nullable column,
 * a plain index (a declared one, or the word-search index of a field on Postgres),
 * the word-search objects of a field on SQLite.
 */
export function isAdditiveStatement(stmt: unknown): boolean {
    const s = String(stmt).trim();
    if (/^CREATE TABLE IF NOT EXISTS\s/i.test(s)) return true;
    if (/^CREATE INDEX IF NOT EXISTS\s/i.test(s)) return true;
    if (FTS_BUILD_STATEMENTS.some((re) => re.test(s))) return true;
    if (/^ALTER TABLE\s+"(?:[^"]|"")*"\s+ADD COLUMN\s/i.test(s)) return !/\bNOT NULL\b/i.test(s);
    return false;
}
