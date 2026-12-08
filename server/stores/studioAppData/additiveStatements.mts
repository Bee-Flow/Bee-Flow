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
 * The statements around the row trigger that assigns a table's stored computed
 * fields on Postgres (core/dataEngine/dataModel/storedComputedTrigger.mts and
 * migrationTriggerSteps.mts). None of them takes a column or a value away: the
 * trigger comes off while the plan runs and is made again, a generated column
 * keeps its values when it becomes a plain one, the check is one UPDATE that
 * matches no row (no `;` outside a string literal, and it ends in WHERE false)
 * and the recompute assigns the stored computed fields only. `_sc_…` is a name
 * no field or table of the model can have.
 */
const TRIGGER_STATEMENTS: readonly RegExp[] = [
    /^DROP TRIGGER IF EXISTS "_sc_[a-z0-9_]+" ON "(?:[^"]|"")*"$/,
    /^DO \$prep\$ DECLARE r record; BEGIN FOR r IN SELECT a\.attname FROM pg_catalog\.pg_attribute /,
    /^UPDATE "(?:[^"]|"")*" SET "(?:[^"]|"")*" = \((?:[^;']|'[^']*')*\) WHERE false$/,
    /^CREATE OR REPLACE FUNCTION "_sc_[a-z0-9_]+"\(\) RETURNS trigger LANGUAGE plpgsql /,
    /^CREATE OR REPLACE TRIGGER "_sc_[a-z0-9_]+" BEFORE INSERT OR UPDATE ON "(?:[^"]|"")*" FOR EACH ROW EXECUTE FUNCTION "_sc_[a-z0-9_]+"\(\)$/,
    /^UPDATE "(?:[^"]|"")*" SET "id" = "id"$/,
];

/**
 * One plan entry an older release keeps working on: a new table, a nullable column,
 * a plain index (a declared one, or the word-search index of a field on Postgres),
 * the word-search objects of a field on SQLite, the trigger of a table's stored
 * computed fields on Postgres.
 */
export function isAdditiveStatement(stmt: unknown): boolean {
    const s = String(stmt).trim();
    if (TRIGGER_STATEMENTS.some((re) => re.test(s))) return true;
    if (/^CREATE TABLE IF NOT EXISTS\s/i.test(s)) return true;
    if (/^CREATE INDEX IF NOT EXISTS\s/i.test(s)) return true;
    if (FTS_BUILD_STATEMENTS.some((re) => re.test(s))) return true;
    if (/^ALTER TABLE\s+"(?:[^"]|"")*"\s+ADD COLUMN\s/i.test(s)) return !/\bNOT NULL\b/i.test(s);
    return false;
}

interface PlannedOp { kind: string; reason?: string; first: number; last: number }

/**
 * The statements of a planned change that are about a stored computed field the
 * app already had (its rule changed, or the fields it reads did). On SQLite the
 * column is dropped and added, which the statements show. On Postgres the column
 * stays and only the table's trigger function and the values change, with the
 * same statements a NEW stored computed field takes, so there the plan's report
 * decides: a recompute of a field that is not new.
 */
export function changedRuleStatements(planned: { statements: string[]; ops: PlannedOp[] }): string[] {
    return planned.ops
        .filter((op) => op.kind === 'recompute' && op.reason !== 'new' && op.first >= 0)
        .flatMap((op) => planned.statements.slice(op.first, op.last + 1));
}
