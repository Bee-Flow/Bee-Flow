/**
 * The seed copies of a test twin: after its test data is in, every table of the twin's schema is
 * copied to `_bf_seed_<table>`, and after a test that wrote (or was given rows of its own) every
 * table is put back from its copy, in ONE transaction: all tables emptied at once (so a delete that
 * cascaded, a link row and a row another table points at come back together), then filled again
 * parents first along the foreign keys of the schema. A computed column the database keeps is
 * not written: it is computed again from the restored row, as it was when the seed was made; a
 * stored value the server computed is a plain column and comes back as it was.
 *
 * The tables of the schema are every table except the engine's own `_meta` and the hidden
 * `_bf_*` tables. Postgres only (a twin is), on the runner of one app transaction
 * (stores/studioAppDbStore transaction: `?` placeholders, the app's schema first on the path).
 *
 * The copies are in the erase register (warehouse/erase.mts): they can hold what a person typed
 * as test data, and a raw table's copy keeps its source keys, so an erase by key reaches them.
 */

import { createHash } from 'node:crypto';
import { registerCopy } from '../warehouse/erase.mts';
import type { TxRun } from '../warehouse/erase.mts';

export const SEED_PREFIX = '_bf_seed_';
const MAX_IDENT = 63;

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** The seed copy of a table: `_bf_seed_<table>`, or a hashed name when that would be too long for Postgres. */
export function seedName(table: string): string {
    const plain = SEED_PREFIX + table;
    return plain.length <= MAX_IDENT ? plain : `${SEED_PREFIX}h${createHash('sha256').update(table).digest('hex').slice(0, 40)}`;
}

export const isSeedTable = (name: string): boolean => name.startsWith(SEED_PREFIX);

/** A table of the twin's own data: not the engine's `_meta`, not a hidden `_bf_*` table. */
export const isDataTable = (name: string): boolean => name !== '_meta' && !name.startsWith('_bf_');

const SCHEMA_OID = "(SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = current_schema())";

/** Every table of the schema of the transaction. */
export async function schemaTables(run: TxRun): Promise<string[]> {
    const { rows } = await run(`SELECT c.relname AS name FROM pg_catalog.pg_class c WHERE c.relkind IN ('r', 'p') AND c.relnamespace = ${SCHEMA_OID} ORDER BY c.relname`);
    return rows.map((r) => String(r.name));
}

type ForeignKey = { child: string; parent: string; column: string };

/** The foreign keys between tables of the schema, as child -> parent, with the child's column. */
async function foreignKeys(run: TxRun): Promise<ForeignKey[]> {
    const { rows } = await run(
        `SELECT c.relname AS child, p.relname AS parent, a.attname AS col FROM pg_catalog.pg_constraint k
           JOIN pg_catalog.pg_class c ON c.oid = k.conrelid JOIN pg_catalog.pg_class p ON p.oid = k.confrelid
           JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
          WHERE k.contype = 'f' AND c.relnamespace = ${SCHEMA_OID}`,
    );
    return rows.map((r) => ({ child: String(r.child), parent: String(r.parent), column: String(r.col) }));
}

/**
 * `tables` with every table after the tables it points at. A table that points at itself is
 * filled in one statement (Postgres checks such a key at the end of the statement). Tables in a
 * cycle keep name order at the end; the restore fills their keys to a table not in yet afterwards.
 */
export function parentsFirst(tables: readonly string[], edges: ReadonlyArray<{ child: string; parent: string }>): string[] {
    const set = new Set(tables);
    const parents = new Map<string, Set<string>>(tables.map((t) => [t, new Set<string>()]));
    for (const e of edges) if (e.child !== e.parent && set.has(e.child) && set.has(e.parent)) parents.get(e.child)?.add(e.parent);
    const out: string[] = [];
    const placed = new Set<string>();
    let progress = true;
    while (progress && out.length < tables.length) {
        progress = false;
        for (const t of [...tables].sort()) {
            if (placed.has(t) || [...(parents.get(t) ?? [])].some((p) => !placed.has(p))) continue;
            out.push(t);
            placed.add(t);
            progress = true;
        }
    }
    for (const t of [...tables].sort()) if (!placed.has(t)) out.push(t);
    return out;
}

/** The columns of a table that an INSERT may write: not dropped, not computed by the database. */
async function writableColumns(run: TxRun, table: string): Promise<string[]> {
    const { rows } = await run(
        `SELECT a.attname AS name FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
          WHERE c.relname = ? AND c.relnamespace = ${SCHEMA_OID} AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
          ORDER BY a.attnum`,
        [table],
    );
    return rows.map((r) => String(r.name));
}

/** A new test starts with fresh submission references. Keep the active rules
 * and every other internal table intact, including the seed copies. */
async function clearTestRows(run: TxRun, all: string[]) {
    const data = all.filter(isDataTable);
    const clear = all.includes('_bf_submissions') ? [...data, '_bf_submissions'] : data;
    if (clear.length) await run(`TRUNCATE ${clear.map(quoteIdent).join(', ')}`);
    return data;
}

/** Empty every data table of the schema at once. */
export async function emptyDataTables(run: TxRun): Promise<string[]> {
    return clearTestRows(run, await schemaTables(run));
}

/**
 * The seed copies made again from the data tables as they are now, and the copies of tables that
 * are gone dropped. Answers the tables copied.
 */
export async function makeSeedCopies(run: TxRun): Promise<string[]> {
    const all = await schemaTables(run);
    const data = all.filter(isDataTable);
    const wanted = new Set(data.map(seedName));
    for (const name of all.filter(isSeedTable)) await run(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
    for (const t of data) await run(`CREATE TABLE ${quoteIdent(seedName(t))} AS TABLE ${quoteIdent(t)}`);
    return data.filter((t) => wanted.has(seedName(t)));
}

/**
 * Every data table back as its seed copy holds it, in the caller's one transaction: all emptied
 * at once, then filled parents first. A data table without a copy stays empty. Answers the rows
 * put back.
 */
export async function restoreFromSeed(run: TxRun): Promise<{ tables: number; rows: number }> {
    const all = await schemaTables(run);
    const seeds = new Set(all.filter(isSeedTable));
    const data = await clearTestRows(run, all);
    if (!data.length) return { tables: 0, rows: 0 };
    const keys = await foreignKeys(run);
    const placed = new Set<string>();
    const later: Array<{ table: string; columns: string[] }> = [];
    let rows = 0;
    for (const t of parentsFirst(data, keys)) {
        const seed = seedName(t);
        if (!seeds.has(seed)) continue;
        const cols = await writableColumns(run, t);
        if (!cols.length) continue;
        // A key to a table that is not in yet (a cycle) is filled in after every table is.
        const wait = keys.filter((k) => k.child === t && k.parent !== t && !placed.has(k.parent)).map((k) => k.column).filter((c) => cols.includes(c));
        const select = cols.map((c) => (wait.includes(c) ? 'NULL' : quoteIdent(c))).join(', ');
        rows += (await run(`INSERT INTO ${quoteIdent(t)} (${cols.map(quoteIdent).join(', ')}) SELECT ${select} FROM ${quoteIdent(seed)}`)).changes;
        placed.add(t);
        if (wait.length) later.push({ table: t, columns: wait });
    }
    for (const l of later) {
        const sets = l.columns.map((c) => `${quoteIdent(c)} = s.${quoteIdent(c)}`).join(', ');
        await run(`UPDATE ${quoteIdent(l.table)} t SET ${sets} FROM ${quoteIdent(seedName(l.table))} s WHERE t.id = s.id`);
    }
    return { tables: data.length, rows };
}

// The copies hold test data: a person may have typed a real value, and a raw table's copy keeps
// its source keys. An erase by key (warehouse/erase.mts eraseKeysIn) reaches the copy of a raw
// table in the schema it runs in; the twin's own copies go with the twin (./fixtures.mts).
registerCopy({
    name: 'seed_copies', owner: 'app tests (test twin)', where: 'app_schema', personal: true,
    matches: (name) => isSeedTable(name),
    eraseKeys: async (run, { tableKey, keys }) => {
        const seed = seedName(tableKey);
        const { rows } = await run('SELECT to_regclass(?) IS NOT NULL AS here', [quoteIdent(seed)]);
        if (!rows[0]?.here) return 0;
        const cols = await writableColumns(run, seed);
        if (!cols.includes('_bf_key')) return 0;
        return (await run(`DELETE FROM ${quoteIdent(seed)} WHERE "_bf_key" IN (SELECT jsonb_array_elements_text(?::jsonb))`, [keys])).changes;
    },
    retention: { env: 'STUDIO_APP_TWIN_IDLE_DAYS', defaultDays: 30 },
});
