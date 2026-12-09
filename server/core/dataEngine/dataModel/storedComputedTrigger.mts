/**
 * App Studio data model: how a stored computed field is kept on Postgres.
 *
 * SQLite keeps a stored computed field as a generated column, and a generated
 * column there may read another one. Postgres refuses that, and refuses every
 * function it does not call immutable (text joined to a number, to_char, a date
 * read as text). So on Postgres a stored computed field is a PLAIN column of its
 * result type, and one row trigger per table assigns all of them before every
 * INSERT and UPDATE:
 *
 *   CREATE OR REPLACE FUNCTION "_sc_<table id>"() RETURNS trigger LANGUAGE plpgsql SET … AS $sc$BEGIN
 *   NEW."a" := CAST((<expression of a, every column as NEW."col">) AS <type of a>);
 *   NEW."b" := CAST((<expression of b>) AS <type of b>);     -- b may read NEW."a"
 *   RETURN NEW;
 *   END$sc$
 *   CREATE OR REPLACE TRIGGER "_sc_<table id>" BEFORE INSERT OR UPDATE ON "<table>" FOR EACH ROW EXECUTE FUNCTION "_sc_<table id>"()
 *
 * The fields are assigned in dependency order (computedDeps.mts topoOrder), one
 * assignment per statement, so a field reads the value the row gets for the
 * fields before it and a failing assignment names its field by its line.
 *
 * What the function pins:
 *   - search_path, so a name in an expression is a built-in function and nothing
 *     in the app's schema can stand in for it;
 *   - the time zone, the date and interval styles and the number and time
 *     locales, so a value never depends on the session that happened to write it.
 *
 * Postgres checks only the syntax of a function body when it is created, and an
 * explicit cast converts what the expression gives row by row (text to a number
 * through its digits). So each field has a check (probeSql): an UPDATE of the
 * field's column to its expression that matches no row. An unknown function or
 * column, types that do not combine, and a result the column does not take by
 * assignment (text into a number) fail there, as they would for a generated
 * column, on a statement that belongs to one field. The cast in the function
 * then only ever does what the check accepted.
 *
 * Postgres does not know which columns the function reads. The planner therefore
 * makes the function again in every plan that changes a column of the table
 * (migrationTriggerSteps.mts), and takes the trigger off the table for as long
 * as the plan runs.
 *
 * Names come from the table's stable id, never its key: a renamed table keeps
 * its function and trigger.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { columnRefs, hasOwnColumn, isStoredComputedField, topoOrder } from './computedDeps.mts';
import type { DepField, DepTable } from './computedDeps.mts';

const nodeRequire = createRequire(import.meta.url);
const { translateComputedExpr, pgComputedType } = nodeRequire('../computedDialect.js') as {
    translateComputedExpr: (expr: string) => string;
    pgComputedType: (type: unknown) => string;
};
const { SYSTEM_COLUMNS } = nodeRequire('./vocabulary.js') as { SYSTEM_COLUMNS: readonly string[] };
const { HttpError } = nodeRequire('../../http/errors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error;
};
const { tokenize } = nodeRequire('./computedExprGuard.js') as { tokenize: (expr: string) => Lexed };

const PREFIX = '_sc_';
/** Postgres cuts an identifier at 63 bytes. */
const MAX_IDENT = 63;

/** What the function sets for itself, whatever the session that fires it has. */
const FUNCTION_SETTINGS: ReadonlyArray<readonly [string, string]> = [
    ['search_path', 'pg_catalog, pg_temp'],
    ['TimeZone', "'UTC'"],
    ['DateStyle', "'ISO, YMD'"],
    ['IntervalStyle', "'postgres'"],
    ['extra_float_digits', '1'],
    ['lc_numeric', "'C'"],
    ['lc_time', "'C'"],
    ['lc_monetary', "'C'"],
];

const qi = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;
const sqlText = (value: string): string => `'${String(value).replace(/'/g, "''")}'`;
const exprOf = (f: DepField): string => (f.computed && typeof f.computed.expr === 'string' ? f.computed.expr : '');
const fieldsOf = (table: DepTable | null | undefined): DepField[] => (table && Array.isArray(table.fields)
    ? table.fields.filter((f) => f && typeof f === 'object' && typeof f.id === 'string' && typeof f.key === 'string') : []);

/**
 * The name of a table's function and of its trigger: `_sc_<table id>`. An id
 * that is not a plain lower-case identifier, or too long, is hashed.
 */
export function triggerName(tableId: string): string {
    const id = String(tableId);
    const isPlain = /^[a-z0-9_]+$/.test(id) && PREFIX.length + id.length <= MAX_IDENT;
    return PREFIX + (isPlain ? id : crypto.createHash('sha256').update(id, 'utf8').digest('hex').slice(0, 40));
}

/** The Postgres column type of a stored computed field. */
export function storedColumnType(field: DepField): string {
    return pgComputedType(field.computed && field.computed.type);
}

/** The stored computed fields of a table, what is read before its readers. */
export function storedFieldsInOrder(table: DepTable | null | undefined): DepField[] {
    const stored = fieldsOf(table).filter((f) => isStoredComputedField(f) && exprOf(f));
    const byId = new Map(stored.map((f) => [f.id, f]));
    return topoOrder(table, stored.map((f) => f.id)).map((id) => byId.get(id) as DepField);
}

/** The columns an expression can read: the table's fields with a column and the system columns; `bools` the yes/no ones. */
interface Columns { names: Set<string>; bools: Set<string> }

function columnNames(table: DepTable): Columns {
    const names = new Set<string>(SYSTEM_COLUMNS);
    const bools = new Set<string>();
    for (const f of fieldsOf(table)) {
        if (!hasOwnColumn(f)) continue;
        names.add(f.key);
        if (f.type === 'bool') bools.add(f.key);
    }
    return { names, bools };
}

const CONDITION_BEFORE = new Set(['WHEN', 'AND', 'OR', 'NOT']);
const CONDITION_AFTER = new Set(['THEN', 'AND', 'OR', 'END', 'ELSE', 'IS']);
type Tok = { kind: string; text: string };
const upper = (t: Tok | undefined): string => (t && t.kind === 'word' ? t.text.toUpperCase() : '');
const isTokOp = (t: Tok | undefined, text: string): boolean => !!t && t.kind === 'op' && t.text === text;
const isBoolLiteral = (t: Tok | undefined): boolean => upper(t) === 'TRUE' || upper(t) === 'FALSE';

/**
 * Does the yes/no column at token `k` stand where Postgres wants a boolean: a
 * condition on its own (WHEN b THEN, a AND b, NOT b, (b)), before IS, or
 * compared with TRUE or FALSE? Everywhere else SQLite reads it as the number
 * 0 or 1 (COALESCE(b, 0), b = 1, b + c), and so must Postgres.
 */
function standsAsBoolean(tokens: Tok[], k: number): boolean {
    const prev = tokens[k - 1];
    const next = tokens[k + 1];
    const comparison = (t: Tok | undefined): boolean => !!t && t.kind === 'op' && ['=', '<>', '!='].includes(t.text);
    if ((comparison(next) && isBoolLiteral(tokens[k + 2])) || (comparison(prev) && isBoolLiteral(tokens[k - 2]))) return true;
    const plainParen = isTokOp(prev, '(') && (k < 2 || tokens[k - 2].kind !== 'word' || CONDITION_BEFORE.has(upper(tokens[k - 2])));
    const before = k === 0 || plainParen || CONDITION_BEFORE.has(upper(prev));
    const after = k + 1 >= tokens.length || isTokOp(next, ')') || CONDITION_AFTER.has(upper(next));
    return upper(next) === 'IS' || (before && after);
}

/**
 * The words a query starts with. A generated column cannot hold a query, a
 * trigger function can, so the function is never written for an expression
 * that has one of these as a bare word. (As the key of a column the word is
 * written quoted and is a column.) The model validator already refuses a name
 * that is no column; this holds for a model that did not pass it.
 */
const QUERY_WORDS = new Set(['select', 'table', 'values']);

type Lexed = { tokens: Array<{ kind: string; text: string }> } | { error: string };

/** Does every `)` close a `(` of the text itself, and is none left open? */
function isBalanced(tokens: Array<{ kind: string; text: string }>): boolean {
    let depth = 0;
    for (const t of tokens) {
        if (t.kind !== 'op') continue;
        if (t.text === '(') depth += 1;
        if (t.text === ')' && (depth -= 1) < 0) return false;
    }
    return depth === 0;
}

/** Why the text cannot be written into a function, or null. `sql` has its columns written quoted. */
function notRowLocal(sql: string): string | null {
    const lexed = tokenize(sql);
    // Not the tokens of an expression (a `;`, a comment, a name with a dot): its columns cannot be found either.
    if ('error' in lexed) return `it is not an expression (${lexed.error})`;
    // Written inside parentheses, the text must end where they end.
    if (!isBalanced(lexed.tokens)) return 'it is not an expression (unbalanced parentheses)';
    return lexed.tokens.some((t) => t.kind === 'word' && QUERY_WORDS.has(t.text.toLowerCase())) ? 'it holds a query' : null;
}

/**
 * The expression with every name in `columns` written as `<prefix>"column"`. A
 * yes/no column that SQLite reads as 0 or 1 is read as that number,
 * `(<prefix>"column")::int`: SQLite has no boolean and keeps 0 and 1.
 */
function quoteColumns(translated: string, columns: Columns, prefix: string): string {
    const lexed = columns.bools.size ? tokenize(translated) : null;
    const tokens = lexed && !('error' in lexed) ? lexed.tokens as Array<Tok & { at: number }> : [];
    const parts: string[] = [];
    let pos = 0;
    for (const ref of columnRefs(translated)) {
        const name = ref.quoted ? translated.slice(ref.at + 1, ref.end - 1) : ref.name;
        if (!columns.names.has(name)) continue;
        const k = columns.bools.has(name) ? tokens.findIndex((t) => t.at === ref.at) : -1;
        const asNumber = k >= 0 && !standsAsBoolean(tokens, k);
        parts.push(translated.slice(pos, ref.at), asNumber ? `(${prefix}${qi(name)})::int` : `${prefix}${qi(name)}`);
        pos = ref.end;
    }
    parts.push(translated.slice(pos));
    return parts.join('');
}

/**
 * The Postgres form of a field's expression with every column of the table it
 * names written as `<prefix>"column"`. Read as tokens: a name inside a string
 * literal, a function and a type are never touched. A bare name is lower case to
 * Postgres, so it becomes the quoted lower-case name (which also keeps a column
 * keyed like a keyword, `user`, a column); a quoted name stays as it is written.
 *
 * Throws a 400 that names the field for a text that is not an expression or
 * that holds a query.
 */
function withColumns(field: DepField, columns: Columns, prefix: string): string {
    const translated = translateComputedExpr(exprOf(field));
    const plain = quoteColumns(translated, columns, '');
    const why = notRowLocal(plain);
    if (why) {
        throw new HttpError(400, 'computed_expr_not_row_local',
            `The stored computed field "${field.key}" reads the columns of its own row only: ${why}.`);
    }
    const sql = prefix ? quoteColumns(translated, columns, prefix) : plain;
    // SQLite answers a condition with 0 or 1, Postgres with a boolean that no number or text column takes.
    return isCondition(plain) ? `((${sql}))::int` : sql;
}

const CONDITION_OPS = new Set(['=', '==', '<>', '!=', '<', '<=', '>', '>=']);
const CONDITION_WORDS = new Set(['AND', 'OR', 'NOT', 'IS', 'IN', 'LIKE', 'ILIKE', 'GLOB', 'BETWEEN', 'EXISTS']);

/** Is the expression as a whole a condition: a comparison or logic outside every parenthesis and CASE … END? */
function isCondition(sql: string): boolean {
    const lexed = tokenize(sql);
    if ('error' in lexed) return false;
    let depth = 0;
    for (const t of lexed.tokens) {
        const word = upper(t);
        if (isTokOp(t, '(') || word === 'CASE') depth += 1;
        else if (isTokOp(t, ')') || word === 'END') depth -= 1;
        else if (depth === 0 && ((t.kind === 'op' && CONDITION_OPS.has(t.text)) || CONDITION_WORDS.has(word))) return true;
    }
    return false;
}

/** The value a field gets: its expression cast to the type of its column. */
function valueSql(field: DepField, columns: Columns, prefix: string): string {
    return `CAST((${withColumns(field, columns, prefix)}) AS ${storedColumnType(field)})`;
}

/**
 * The statement that checks one field's expression against its table without
 * touching a row: an UPDATE of the field's column that matches none. Unknown
 * names and types that do not combine fail here, and so does an expression
 * whose result the column does not take by assignment (SQLSTATE 42804), which
 * the cast in the function would only refuse per row. The table has the
 * field's column, as a plain column, when this runs.
 */
export function probeSql(table: DepTable, field: DepField): string {
    return `UPDATE ${qi(String(table.key))} SET ${qi(field.key)} = (${withColumns(field, columnNames(table), '')}) WHERE false`;
}

export interface TriggerLine { fieldId: string; fieldKey: string; line: number }

export interface TriggerFunction {
    name: string;
    /** CREATE OR REPLACE FUNCTION … */
    sql: string;
    /** The line of the function body each field is assigned on (Postgres names it when the assignment fails). */
    lines: TriggerLine[];
}

/** A dollar-quote tag the body does not contain (a string literal may hold any text). */
function dollarTag(body: string): string {
    let tag = 'sc';
    for (let n = 1; body.includes(`$${tag}$`); n += 1) tag = `sc${n}`;
    return `$${tag}$`;
}

/** The function that assigns every stored computed field of the table, or null for a table without one. */
export function triggerFunction(table: DepTable): TriggerFunction | null {
    const stored = storedFieldsInOrder(table);
    if (!stored.length) return null;
    const columns = columnNames(table);
    const lines: TriggerLine[] = [];
    const body: string[] = ['BEGIN'];
    // The body starts on line 1 with BEGIN; an expression may hold line breaks of its own.
    let line = 2;
    for (const field of stored) {
        const statement = `NEW.${qi(field.key)} := ${valueSql(field, columns, 'NEW.')};`;
        lines.push({ fieldId: field.id, fieldKey: field.key, line });
        body.push(statement);
        line += statement.split('\n').length;
    }
    body.push('RETURN NEW;', 'END');
    const text = body.join('\n');
    const tag = dollarTag(text);
    const name = triggerName(String(table.id));
    const settings = FUNCTION_SETTINGS.map(([key, value]) => `SET ${key} = ${value}`).join(' ');
    return {
        name, lines,
        sql: `CREATE OR REPLACE FUNCTION ${qi(name)}() RETURNS trigger LANGUAGE plpgsql ${settings} AS ${tag}${text}${tag}`,
    };
}

/** CREATE OR REPLACE TRIGGER for a table (by its current key). */
export function createTriggerSql(table: DepTable): string {
    const name = qi(triggerName(String(table.id)));
    return `CREATE OR REPLACE TRIGGER ${name} BEFORE INSERT OR UPDATE ON ${qi(String(table.key))} FOR EACH ROW EXECUTE FUNCTION ${name}()`;
}

/**
 * Take the trigger off a table. A table that is not there is no error: Postgres
 * skips the statement with a notice.
 */
export function dropTriggerSql(tableId: string, tableKey: string): string {
    return `DROP TRIGGER IF EXISTS ${qi(triggerName(tableId))} ON ${qi(tableKey)}`;
}

/** Remove a table's function (after its trigger). */
export function dropFunctionSql(tableId: string): string {
    return `DROP FUNCTION IF EXISTS ${qi(triggerName(tableId))}()`;
}

/**
 * The function and the trigger of a table: two statements, none for a table
 * without stored computed fields. Idempotent.
 */
export function storedComputedTriggerDdl(table: DepTable): string[] {
    const fn = triggerFunction(table);
    return fn ? [fn.sql, createTriggerSql(table)] : [];
}

/** Recompute every stored computed field of every row: the trigger fires, nothing else changes. */
export function backfillSql(tableKey: string): string {
    return `UPDATE ${qi(tableKey)} SET "id" = "id"`;
}

/**
 * Make the columns of a table what the trigger expects, from the catalogue and
 * only where something differs (a table that is already right takes no lock):
 *
 *   - a column that is still a generated column (a table made before stored
 *     computed fields were kept by a trigger) loses its expression and keeps its
 *     values. Postgres ignores what a trigger assigns to a generated column, and
 *     will not convert or drop a column a generated column reads;
 *   - a stored computed field in `kept` whose column is missing gets one: the
 *     function assigns every field, and a missing column would fail every write.
 *
 * `kept`: the stored computed fields the plan neither drops nor adds itself.
 */
export function prepareColumnsSql(tableKey: string, kept: DepField[]): string {
    const regclass = `to_regclass(${sqlText(qi(tableKey))})`;
    const live = 'a.attnum > 0 AND NOT a.attisdropped';
    const body = [
        `FOR r IN SELECT a.attname FROM pg_catalog.pg_attribute a WHERE a.attrelid = ${regclass} AND a.attgenerated = 's' AND ${live} LOOP `
        + `EXECUTE format('ALTER TABLE %I ALTER COLUMN %I DROP EXPRESSION', ${sqlText(tableKey)}, r.attname); END LOOP;`,
    ];
    if (kept.length) {
        const wanted = kept.map((f) => `(${sqlText(f.key)}, ${sqlText(storedColumnType(f))})`).join(', ');
        body.push(
            `FOR r IN SELECT w.name, w.type FROM (VALUES ${wanted}) AS w(name, type) WHERE ${regclass} IS NOT NULL AND NOT EXISTS `
            + `(SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = ${regclass} AND a.attname = w.name AND ${live}) LOOP `
            + `EXECUTE format('ALTER TABLE %I ADD COLUMN %I %s', ${sqlText(tableKey)}, r.name, r.type); END LOOP;`,
        );
    }
    return `DO $prep$ DECLARE r record; BEGIN ${body.join(' ')} END $prep$`;
}

type MaybeTable = DepTable | null | undefined;

/**
 * The function text of a table as it was. A table whose function cannot be
 * written (an expression from before expressions were checked) has no text the
 * new one could equal, so the save that repairs it is planned like any other.
 */
function textBefore(table: MaybeTable): string | null {
    try {
        return table ? triggerFunction(table)?.sql || '' : '';
    } catch {
        return null;
    }
}

/**
 * Does a table that goes from `before` to `after` need its function made again?
 * Yes when the function text differs, and when a column the table had is gone,
 * renamed or of another type: Postgres does not follow a rename into the
 * function body, and a session keeps the plan it compiled for the old column
 * types. A column that is only added changes nothing the function reads.
 */
export function needsNewFunction(before: MaybeTable, after: MaybeTable, columnType: (f: DepField) => string): boolean {
    const columns = (t: MaybeTable): string[] => (t ? fieldsOf(t).filter(hasOwnColumn).map((f) => `${f.id}:${f.key}:${columnType(f)}`) : []);
    // The same columns in the same order with the same rules: the same function, without writing it.
    const rules = (t: MaybeTable): string => JSON.stringify(t ? fieldsOf(t).filter(hasOwnColumn).map((f) => [f.id, f.key, columnType(f), isStoredComputedField(f) ? exprOf(f) : null]) : []);
    if (rules(before) === rules(after)) return false;
    const text = (t: MaybeTable): string => (t ? triggerFunction(t)?.sql || '' : '');
    if (textBefore(before) !== text(after)) return true;
    const now = new Set(columns(after));
    return columns(before).some((c) => !now.has(c));
}

/** Does the table have a stored computed field? */
export function hasStoredComputed(table: DepTable | null | undefined): boolean {
    return storedFieldsInOrder(table).length > 0;
}
