/**
 * Copy one Postgres schema, with its rows, from one database to another: how the data of an App
 * Studio app moves from the core database to the app database (stores/lib/appDataMove.mts).
 *
 * Both sides run inside a transaction the caller owns; nothing here begins or commits. The order
 * is the one a dump restores in: functions (with check_function_bodies off), sequences, tables
 * with their columns, the rows, then constraints, indexes, triggers and the sequence values. So
 * no trigger fires while the rows go in, and every value arrives as it was stored, a stored
 * computed column included.
 *
 * The rows travel as JSON (`row_to_json` on the source, `json_populate_recordset` on the target),
 * in pages of `chunkRows` read through a cursor: every type keeps its text form (numeric digits,
 * microseconds, bytea, arrays, jsonb), and no page holds more than one page of rows in memory.
 * Every table's rows are counted on both sides before the copy is accepted.
 *
 * A partitioned table (a model table stored per month, appStudio/warehouse/monthParts.mts) arrives as
 * ONE plain table with the rows of all its parts, and its indexes as plain indexes on it; its parts
 * are not tables of their own there. The next whole refresh stores it per month again.
 *
 * What an app schema never holds is refused, before anything is written: views, foreign tables, a
 * partitioned table inside another, inheritance outside partitions, row level security, and own
 * types. A refused schema stays where it was, with the reason in the error (`schema_copy_unsupported`).
 */

export type Queryable = { query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }> };
export type CopyReport = { tables: Array<{ name: string; rows: number }> };

export class SchemaCopyRefused extends Error {
    code = 'schema_copy_unsupported';
}

const quoteIdent = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;
const str = (v: unknown): string => String(v ?? '');

/** The oid of the schema, or null when it does not exist. */
async function schemaOid(c: Queryable, schema: string): Promise<number | null> {
    const { rows } = await c.query('SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = $1', [schema]);
    return rows.length ? Number(rows[0].oid) : null;
}

const UNSUPPORTED_SQL = `
  SELECT 'relation ' || c.relname::text || ' of kind ' || c.relkind::text AS what FROM pg_catalog.pg_class c
   WHERE c.relnamespace = $1 AND (c.relkind NOT IN ('r', 'i', 'S', 'p', 'I') OR (c.relkind = 'p' AND c.relispartition))
  UNION ALL
  SELECT 'type ' || t.typname::text FROM pg_catalog.pg_type t LEFT JOIN pg_catalog.pg_class c ON c.oid = t.typrelid
   WHERE t.typnamespace = $1 AND (t.typtype IN ('e', 'd', 'r', 'm') OR (t.typtype = 'c' AND c.relkind = 'c'))
  UNION ALL
  SELECT 'inheritance of ' || c.relname::text FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
   WHERE c.relnamespace = $1 AND NOT c.relispartition
  UNION ALL
  SELECT 'row level security on ' || c.relname::text FROM pg_catalog.pg_class c
   WHERE c.relnamespace = $1 AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  UNION ALL
  SELECT 'routine ' || p.proname::text || ' of kind ' || p.prokind::text FROM pg_catalog.pg_proc p
   WHERE p.pronamespace = $1 AND p.prokind NOT IN ('f', 'p')`;

async function refuseUnsupported(source: Queryable, oid: number, schema: string): Promise<void> {
    const { rows } = await source.query(UNSUPPORTED_SQL, [oid]);
    if (rows.length) {
        throw new SchemaCopyRefused(`schema ${schema} holds what the move does not copy: ${rows.slice(0, 5).map((r) => str(r.what)).join(', ')}`);
    }
}

type Column = { name: string; type: string; notNull: boolean; generated: string; identity: string; expr: string | null; collation: string | null };
type Table = { oid: number; name: string; unlogged: boolean; columns: Column[] };

const TABLES_SQL = `SELECT c.oid, c.relname, c.relpersistence FROM pg_catalog.pg_class c
     WHERE c.relnamespace = $1 AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY c.oid`;
const COLUMNS_SQL = `SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull,
       a.attgenerated, a.attidentity, pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS expr,
       CASE WHEN a.attcollation <> t.typcollation THEN
         (SELECT quote_ident(n.nspname) || '.' || quote_ident(co.collname) FROM pg_catalog.pg_collation co
            JOIN pg_catalog.pg_namespace n ON n.oid = co.collnamespace WHERE co.oid = a.attcollation) END AS collation
  FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`;

async function readTables(source: Queryable, oid: number): Promise<Table[]> {
    const tables: Table[] = [];
    for (const t of (await source.query(TABLES_SQL, [oid])).rows) {
        const cols = (await source.query(COLUMNS_SQL, [t.oid])).rows.map((a): Column => ({
            name: str(a.attname), type: str(a.type), notNull: a.attnotnull === true,
            generated: str(a.attgenerated), identity: str(a.attidentity),
            expr: a.expr == null ? null : str(a.expr), collation: a.collation == null ? null : str(a.collation),
        }));
        tables.push({ oid: Number(t.oid), name: str(t.relname), unlogged: t.relpersistence === 'u', columns: cols });
    }
    return tables;
}

function columnDdl(c: Column): string {
    const parts = [quoteIdent(c.name), c.type];
    if (c.collation) parts.push(`COLLATE ${c.collation}`);
    if (c.generated === 's' && c.expr) parts.push(`GENERATED ALWAYS AS (${c.expr}) STORED`);
    else if (c.identity === 'a') parts.push('GENERATED ALWAYS AS IDENTITY');
    else if (c.identity === 'd') parts.push('GENERATED BY DEFAULT AS IDENTITY');
    else if (c.expr) parts.push(`DEFAULT ${c.expr}`);
    if (c.notNull) parts.push('NOT NULL');
    return parts.join(' ');
}

function tableDdl(t: Table): string {
    return `CREATE ${t.unlogged ? 'UNLOGGED ' : ''}TABLE ${quoteIdent(t.name)} (${t.columns.map(columnDdl).join(', ')})`;
}

type Sequence = { name: string; ddl: string };

const SEQUENCES_SQL = `SELECT c.relname, pg_catalog.format_type(s.seqtypid, NULL) AS type, s.seqincrement, s.seqmin, s.seqmax,
       s.seqstart, s.seqcache, s.seqcycle,
       EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'i') AS identity
  FROM pg_catalog.pg_sequence s JOIN pg_catalog.pg_class c ON c.oid = s.seqrelid
 WHERE c.relnamespace = $1 ORDER BY c.oid`;

/** The plain sequences to create, and the names of every sequence (identity ones too) whose value moves. */
async function readSequences(source: Queryable, oid: number): Promise<{ create: Sequence[]; names: string[] }> {
    const create: Sequence[] = [];
    const names: string[] = [];
    for (const s of (await source.query(SEQUENCES_SQL, [oid])).rows) {
        const name = str(s.relname);
        names.push(name);
        if (s.identity === true) continue;
        create.push({
            name,
            ddl: `CREATE SEQUENCE ${quoteIdent(name)} AS ${str(s.type)} INCREMENT BY ${str(s.seqincrement)} MINVALUE ${str(s.seqmin)}`
                + ` MAXVALUE ${str(s.seqmax)} START WITH ${str(s.seqstart)} CACHE ${str(s.seqcache)} ${s.seqcycle === true ? 'CYCLE' : 'NO CYCLE'}`,
        });
    }
    return { create, names };
}

const OWNED_SEQUENCES_SQL = `SELECT s.relname AS seq, t.relname AS tbl, a.attname AS col FROM pg_catalog.pg_depend d
  JOIN pg_catalog.pg_class s ON s.oid = d.objid AND s.relkind = 'S'
  JOIN pg_catalog.pg_class t ON t.oid = d.refobjid
  JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
 WHERE s.relnamespace = $1 AND d.deptype = 'a'`;

const FUNCTIONS_SQL = `SELECT pg_catalog.pg_get_functiondef(p.oid) AS def FROM pg_catalog.pg_proc p
 WHERE p.pronamespace = $1 AND p.prokind IN ('f', 'p') ORDER BY p.oid`;
const CONSTRAINTS_SQL = `SELECT c.conname, t.relname, pg_catalog.pg_get_constraintdef(c.oid) AS def
  FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
 WHERE t.relnamespace = $1 AND NOT t.relispartition AND c.contype IN ('p', 'u', 'x', 'c', 'f')
 ORDER BY CASE c.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'x' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, c.oid`;
const INDEXES_SQL = `SELECT pg_catalog.pg_get_indexdef(i.indexrelid) AS def FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
 WHERE t.relnamespace = $1 AND NOT t.relispartition AND NOT EXISTS (
   SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conindid = i.indexrelid AND c.conrelid = i.indrelid AND c.contype IN ('p', 'u', 'x'))
 ORDER BY i.indexrelid`;
const TRIGGERS_SQL = `SELECT pg_catalog.pg_get_triggerdef(g.oid) AS def, g.tgname, g.tgenabled, c.relname FROM pg_catalog.pg_trigger g
  JOIN pg_catalog.pg_class c ON c.oid = g.tgrelid WHERE c.relnamespace = $1 AND NOT c.relispartition AND NOT g.tgisinternal ORDER BY g.oid`;

const TRIGGER_STATE: Record<string, string> = { D: 'DISABLE', R: 'ENABLE REPLICA', A: 'ENABLE ALWAYS' };

/** Run every `def` the source answers for `sql` on the target. */
async function replay(source: Queryable, target: Queryable, sql: string, oid: number, toDdl: (r: Record<string, unknown>) => string[]): Promise<void> {
    for (const row of (await source.query(sql, [oid])).rows) {
        for (const ddl of toDdl(row)) await target.query(ddl);
    }
}

/** The rows of one table, page by page through a cursor; answers how many went across. */
async function copyRows(source: Queryable, target: Queryable, t: Table, chunkRows: number): Promise<number> {
    const cols = t.columns.filter((c) => c.generated !== 's').map((c) => quoteIdent(c.name));
    if (!cols.length) return 0;
    const ident = quoteIdent(t.name);
    const overriding = t.columns.some((c) => c.identity === 'a') ? ' OVERRIDING SYSTEM VALUE' : '';
    const insert = `INSERT INTO ${ident} (${cols.join(', ')})${overriding} SELECT ${cols.join(', ')} FROM json_populate_recordset(NULL::${ident}, $1::json)`;
    // The row is named by an alias no field key can be (keys start with a letter), and qualified with
    // `.*`: a bare alias would resolve to a column of the same name.
    await source.query(`DECLARE bf_schema_copy NO SCROLL CURSOR FOR SELECT row_to_json("_bf_row".*)::text AS j FROM ${ident} AS "_bf_row"`);
    let read = 0;
    let written = 0;
    try {
        for (;;) {
            const { rows } = await source.query(`FETCH ${chunkRows} FROM bf_schema_copy`);
            if (!rows.length) break;
            read += rows.length;
            const res = await target.query(insert, [`[${rows.map((r) => str(r.j)).join(',')}]`]);
            written += Number(res.rowCount ?? rows.length);
        }
    } finally {
        await source.query('CLOSE bf_schema_copy');
    }
    if (read !== written) throw new Error(`table ${t.name}: ${read} rows read, ${written} written`);
    return read;
}

async function countRows(c: Queryable, table: string): Promise<number> {
    const { rows } = await c.query(`SELECT count(*)::bigint AS n FROM ${quoteIdent(table)}`);
    return Number(rows[0]?.n) || 0;
}

/** Lock every table of the schema against writers (readers go on) until the source transaction ends. */
async function lockSource(source: Queryable, tables: Table[]): Promise<void> {
    if (tables.length) await source.query(`LOCK TABLE ${tables.map((t) => quoteIdent(t.name)).join(', ')} IN SHARE MODE`);
}

/**
 * Copy `schema` from `source` to `target` (each in the caller's transaction). The target must not
 * have the schema yet. Answers null when the source has no such schema (nothing to copy).
 */
export async function copySchema(source: Queryable, target: Queryable, schema: string, { chunkRows = 2000 }: { chunkRows?: number } = {}): Promise<CopyReport | null> {
    const oid = await schemaOid(source, schema);
    if (oid === null) return null;
    await refuseUnsupported(source, oid, schema);
    const path = `SET LOCAL search_path = ${quoteIdent(schema)}, pg_catalog`;
    await source.query(path);
    const tables = await readTables(source, oid);
    await lockSource(source, tables);
    const sequences = await readSequences(source, oid);

    await target.query(`CREATE SCHEMA ${quoteIdent(schema)}`);
    await target.query(path);
    await target.query('SET LOCAL check_function_bodies = off');
    await replay(source, target, FUNCTIONS_SQL, oid, (r) => [str(r.def)]);
    for (const s of sequences.create) await target.query(s.ddl);
    for (const t of tables) await target.query(tableDdl(t));
    await replay(source, target, OWNED_SEQUENCES_SQL, oid, (r) => [`ALTER SEQUENCE ${quoteIdent(str(r.seq))} OWNED BY ${quoteIdent(str(r.tbl))}.${quoteIdent(str(r.col))}`]);

    const report: CopyReport = { tables: [] };
    for (const t of tables) report.tables.push({ name: t.name, rows: await copyRows(source, target, t, Math.max(1, Math.floor(chunkRows))) });

    await replay(source, target, CONSTRAINTS_SQL, oid, (r) => [`ALTER TABLE ${quoteIdent(str(r.relname))} ADD CONSTRAINT ${quoteIdent(str(r.conname))} ${str(r.def)}`]);
    // An index of a partitioned table reads `ON ONLY <table>`; the table arrives plain.
    await replay(source, target, INDEXES_SQL, oid, (r) => [str(r.def).replace(' ON ONLY ', ' ON ')]);
    await replay(source, target, TRIGGERS_SQL, oid, (r) => {
        const state = TRIGGER_STATE[str(r.tgenabled)];
        return state ? [str(r.def), `ALTER TABLE ${quoteIdent(str(r.relname))} ${state} TRIGGER ${quoteIdent(str(r.tgname))}`] : [str(r.def)];
    });
    for (const name of sequences.names) {
        const { rows } = await source.query(`SELECT last_value, is_called FROM ${quoteIdent(name)}`);
        await target.query('SELECT pg_catalog.setval($1, $2, $3)', [`${quoteIdent(schema)}.${quoteIdent(name)}`, rows[0]?.last_value, rows[0]?.is_called === true]);
    }
    for (const t of report.tables) {
        const there = await countRows(target, t.name);
        if (there !== t.rows) throw new Error(`table ${t.name}: ${t.rows} rows copied, ${there} found after the copy`);
    }
    return report;
}
