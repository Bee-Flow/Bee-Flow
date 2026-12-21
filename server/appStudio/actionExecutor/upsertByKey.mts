/**
 * UPSERT BY KEY: write a set of rows into an app table (its own storage) so that every key ends
 * up exactly once. The contract, for any writer that brings rows with a natural key (the mailbox
 * file import, appStudio/mailboxFileImportWrite.mts, is the first):
 *
 *   upsertRowsByKey(app, model, table, rows, { keyFields, viewer, dryRun? })
 *     → { inserted: ids, updated, unchanged, matchedIds, emptyKeys, folded }
 *
 *   - The key is one or more fields of the table (`keyFields`). Key values are compared as TEXT,
 *     exactly as stored: trimmed, case-sensitive, "00000010" is not "10" (a number field holds
 *     10, and compares as "10" on both sides).
 *   - A row whose key is empty (any key field) is skipped and counted (`emptyKeys`), never
 *     inserted as a keyless duplicate.
 *   - The same key twice in `rows`: the last one wins; `folded` counts the earlier ones.
 *   - A key the table does not hold yet is INSERTED through writeRecordBatch (the create choke
 *     point: field rules, quota, bookkeeping).
 *   - A key the table holds: only the fields the row carries are compared and, when one differs,
 *     UPDATED. An unchanged row is not written at all: no `updated_at` change, no version bump.
 *     Each update also carries a distinctness guard in SQL, so a value that only looked different
 *     after normalisation changes nothing either. Other fields of the row stay as they are.
 *   - When the table holds the same key on several rows already (rows from before a key was set),
 *     the oldest of them is the one kept up to date.
 *
 * Set-based per call: one indexed lookup per LOOKUP_CHUNK keys, the inserts as one batch (one
 * transaction), the changed rows' updates through guardedUpdates.mts (set-based on Postgres, split
 * to the engine's batch limit). With business rules the whole upsert is one transaction or refused
 * before its first write. `ensureKeyIndex` lays the index the lookup needs.
 *
 * No record trigger fires: like the rest of a bulk import it writes without an origin
 * (recordWriteExec.mts), so a weekly list of 300,000 rows never becomes 300,000 trigger runs.
 *
 * DERIVED VALUES. The table's derive rules (appStudio/derive/deriveSync.mts) run over the rows
 * before they are compared: a new row and a stored row the batch touches a source field of get
 * their derived fields (a stored row's other fields are read with the lookup), so a row whose
 * derived values come out the same is unchanged. The details rows follow the write. `derive:
 * false` writes the rows as given; `'details'` runs only the details tables' rules (the mailbox
 * file import derives the rows itself). A dry run derives nothing.
 */

import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { compileGuardedUpdate, planGuardedUpdates, runGuardedUpdates, type GuardedFailure } from './guardedUpdates.mts';
import { asWriter } from '../../stores/lib/businessRules/actor.mts';
import { settingsOf } from '../../stores/lib/businessRules/schema.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Field = { key: string; type?: string; name?: string };
export type UpsertTable = { id: string; key: string; fields?: Field[] } & Obj;
type Statement = { sql: string; params: unknown[] };
type Viewer = { id: string; role: string };
type Prefix = { before: Statement[]; onBeforeResults: (results: unknown) => void };

export type UpsertDeps = {
    dialect: () => string;
    query: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    batch: (ownerId: string, appId: string, statements: Statement[]) => Promise<Array<{ changes?: number }> | unknown>;
    exec: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<unknown>;
    /** Insert rows that already hold their derived values (writeRecordBatch with `derive: false`). */
    insertRows: (app: App, model: unknown, table: UpsertTable, rows: Obj[], viewer: Viewer & { prefix?: Prefix }) => Promise<string[]>;
    bumpVersion: (app: App, tableKey: string) => Promise<void>;
    /** The table's derive rules for one write (appStudio/derive/deriveSync.mts openWriteDerive). */
    openDerive?: (ctx: { app: App; model: unknown; table: UpsertTable }, opts: { detailsOnly?: boolean }) => WriteDerive;
};

/** The part of deriveSync.mts openWriteDerive an upsert uses. */
type WriteDerive = {
    active: boolean;
    columns: Array<{ key: string }>;
    run: (entries: Array<{ values: Obj; stored?: Obj | null }>) => Promise<{ values: Obj[]; after: (ids: Array<string | null | undefined>) => Promise<void> }>;
    close: () => void;
};

/**
 * `seen`: the keys earlier calls of the same run wrote (a file handed over in batches). A key met
 * again is still written (the last one wins) but counted as `folded`, not as updated or unchanged,
 * so the counts of a run add up to its rows. The keys of this call are added to it.
 * `beforeWrite`: called with the number of rows the call is about to insert, after the lookup and
 * before anything is written; it may refuse (a caller holding a row cap exactly).
 */
export type UpsertOpts = {
    keyFields: string[]; viewer: Viewer; dryRun?: boolean; seen?: Set<string>; deps?: Partial<UpsertDeps>;
    beforeWrite?: (newRows: number) => Promise<void>;
    /** false: write the rows as given; 'details': only the details tables' rules (see the header). */
    derive?: boolean | 'details';
};
/** `keyIds` (not in a dry run): the row id of every key written, by its key text (keyText; a composite key as JSON of its parts). */
export type UpsertResult = { inserted: string[]; updated: number; unchanged: number; matchedIds: string[]; emptyKeys: number; folded: number; wouldInsert: number; keyIds?: Map<string, string> };

/** Key values per lookup query. */
export const LOOKUP_CHUNK = 500;

const base = nodeRequire('../../core/dataEngine/queryCompilerBase') as {
    qi: (n: string) => string;
    coerceValue: (v: unknown, f: Field, dialect: string) => unknown;
    fieldMap: (t: UpsertTable) => Map<string, Field>;
};

function defaultDeps(): UpsertDeps {
    const db = () => nodeRequire('../../stores/studioAppDbStore') as Pick<UpsertDeps, 'query' | 'batch' | 'exec'>;
    return {
        dialect: () => (nodeRequire('../../utils/engineFlag') as { getDialect: () => string }).getDialect(),
        query: (...a) => db().query(...a),
        batch: (...a) => db().batch(...a),
        exec: (...a) => db().exec(...a),
        insertRows: (app, model, table, rows, { prefix, ...viewer }) => (nodeRequire('./records') as { writeRecordBatch: (a: App, m: unknown, t: UpsertTable, r: Obj[], o: Obj) => Promise<string[]> })
            .writeRecordBatch(app, model, table, rows, { viewer, multiRow: true, derive: false, ...prefix }),
        bumpVersion: (app, key) => (nodeRequire('./bookkeeping.mts') as { bumpVersion: (a: App, k: string) => Promise<void> }).bumpVersion(app, key),
    };
}

// ── Keys ────────────────────────────────────────────────────────────────────

/** A key value as the text it is compared by: trimmed, case kept, a number as its digits. */
export function keyText(v: unknown): string {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return String(v).trim();
}

/** A list of choices as one text: JSON of its values, in order; null for none. */
function listText(v: unknown): string | null {
    let list: unknown = v;
    if (typeof v === 'string') { try { list = JSON.parse(v); } catch { list = [v]; } }
    const items = (Array.isArray(list) ? list : [list]).filter((x) => x !== null && x !== undefined && x !== '').map(String);
    return items.length ? JSON.stringify(items) : null;
}

const compositeOf = (parts: string[]): string => (parts.length === 1 ? parts[0] : JSON.stringify(parts));

/** The rows with one entry per key (the last one wins), and what was left out. */
export function foldByKey(rows: Obj[], keyFields: string[]): { byKey: Map<string, Obj>; emptyKeys: number; folded: number } {
    const byKey = new Map<string, Obj>();
    let emptyKeys = 0;
    let kept = 0;
    for (const row of rows) {
        const parts = keyFields.map((k) => keyText(row[k]));
        if (parts.some((p) => p === '')) { emptyKeys += 1; continue; }
        kept += 1;
        const key = compositeOf(parts);
        byKey.delete(key);                       // the last one wins, in file order
        const trimmed: Obj = { ...row };
        keyFields.forEach((k, i) => { if (typeof row[k] === 'string') trimmed[k] = parts[i]; });
        byKey.set(key, trimmed);
    }
    return { byKey, emptyKeys, folded: kept - byKey.size };
}

// ── Comparing a stored value with an incoming one ───────────────────────────

/** A value as the text two sides are compared by; null for empty. */
const TRUE_VALUES: readonly unknown[] = [true, 1, '1', 't', 'true'];

export function canonical(v: unknown, type: string | undefined): string | null {
    if (v === null || v === undefined || v === '') return null;
    // A list of choices is stored as JSON text and handed over as a list.
    if (type === 'multiselect') return listText(v);
    if (type === 'bool') return TRUE_VALUES.includes(v) ? '1' : '0';
    if (type === 'number') { const n = Number(v); return Number.isFinite(n) ? String(n) : String(v); }
    const text = v instanceof Date ? v.toISOString() : String(v);
    if (type === 'date') return text.slice(0, 10);
    if (type === 'datetime') { const t = Date.parse(text); return Number.isNaN(t) ? text : new Date(t).toISOString(); }
    return text;
}

export function sameRow(stored: Obj, incoming: Obj, fields: Map<string, Field>, keyFields: string[]): boolean {
    for (const [k, v] of Object.entries(incoming)) {
        if (keyFields.includes(k)) continue;
        const f = fields.get(k);
        if (!f) continue;
        if (canonical(stored[k], f.type) !== canonical(v, f.type)) return false;
    }
    return true;
}

// ── SQL ─────────────────────────────────────────────────────────────────────

const rowsOf = (result: unknown): Obj[] => (Array.isArray(result) ? result : ((result as { rows?: Obj[] } | null)?.rows || [])) as Obj[];

/** The stored rows whose key is among `keys` (a superset for a composite key; matched exactly after). */
async function lookup(app: App, table: UpsertTable, { keyFields, wanted, columns }: { keyFields: string[]; wanted: Map<string, Obj>; columns: string[] }, deps: UpsertDeps): Promise<Map<string, Obj>> {
    const fields = base.fieldMap(table);
    const dialect = deps.dialect();
    const found = new Map<string, Obj>();
    const keys = [...wanted.keys()];
    for (let i = 0; i < keys.length; i += LOOKUP_CHUNK) {
        const chunk = keys.slice(i, i + LOOKUP_CHUNK).map((k) => wanted.get(k) as Obj);
        const where: string[] = [];
        const params: unknown[] = [];
        for (const k of keyFields) {
            const values = [...new Set(chunk.map((row) => base.coerceValue(row[k], fields.get(k) as Field, dialect)))];
            where.push(`${base.qi(k)} IN (${values.map(() => '?').join(', ')})`);
            params.push(...values);
        }
        const cols = [...new Set(['id', 'created_at', ...keyFields, ...columns])].map(base.qi).join(', ');
        const sql = `SELECT ${cols} FROM ${base.qi(table.key)} WHERE ${where.join(' AND ')} ORDER BY ${base.qi('created_at')}, ${base.qi('id')}`;
        for (const row of rowsOf(await deps.query(app.userId, app.id, sql, params))) {
            const key = compositeOf(keyFields.map((k) => keyText(row[k])));
            if (wanted.has(key) && !found.has(key)) found.set(key, row);
        }
    }
    return found;
}

/** UPDATE one row's carried fields, only when one of them is distinct from what is stored (guardedUpdates.mts). */
export { compileGuardedUpdate };

/** The name of the lookup index for these key fields: stable, short, and recognisable as ours. */
export function keyIndexName(table: UpsertTable, keyFields: string[]): string {
    const hash = createHash('sha256').update(`${table.id}\u0000${keyFields.join('\u0000')}`).digest('hex').slice(0, 12);
    return `bfkey_${table.key.slice(0, 30)}_${hash}`;
}

/**
 * The index the key lookup uses: created when it is missing (CREATE INDEX IF NOT EXISTS, a plain
 * non-unique index, so rows from before the key was set never make it fail). Other indexes this
 * module made on the table, for keys no longer configured, are dropped.
 */
export async function ensureKeyIndex(app: App, table: UpsertTable, keyFields: string[] | null, deps: Partial<UpsertDeps> = {}): Promise<{ created: string | null; dropped: string[] }> {
    const d = { ...defaultDeps(), ...deps };
    const dialect = d.dialect();
    const want = keyFields && keyFields.length ? keyIndexName(table, keyFields) : null;
    const prefix = `bfkey_${table.key.slice(0, 30)}_`;
    const listSql = dialect === 'pg'
        ? 'SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND tablename = ?'
        : "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?";
    const existing = rowsOf(await d.query(app.userId, app.id, listSql, [table.key])).map((r) => String(r.name)).filter((n) => n.startsWith(prefix));
    const dropped = existing.filter((n) => n !== want);
    for (const name of dropped) await d.exec(app.userId, app.id, `DROP INDEX IF EXISTS ${base.qi(name)}`, []);
    if (!want || existing.includes(want)) return { created: null, dropped };
    await d.exec(app.userId, app.id, `CREATE INDEX IF NOT EXISTS ${base.qi(want)} ON ${base.qi(table.key)} (${(keyFields as string[]).map(base.qi).join(', ')})`, []);
    return { created: want, dropped };
}

/** True when the table has derive rules (the rules' module is only asked for then). */
const hasDeriveRules = (table: UpsertTable): boolean => (Array.isArray(table.derive) && table.derive.length > 0) || (Array.isArray(table.deriveDetails) && table.deriveDetails.length > 0);

/** The table's derive rules for this upsert, or null (none, `derive: false`, a dry run). */
function deriveFor(app: App, model: unknown, table: UpsertTable, opts: UpsertOpts, d: UpsertDeps): WriteDerive | null {
    if (opts.derive === false || opts.dryRun || !hasDeriveRules(table)) return null;
    // By feature name: the rules write rows through this module (a details table), so it never requires them.
    const open = d.openDerive || ((ctx, o) => (nodeRequire('../../core/featureModules') as { featureModule: (n: string) => { openWriteDerive: (c: unknown, deps: unknown) => WriteDerive } })
        .featureModule('appStudio/derive/deriveSync').openWriteDerive(ctx, o));
    const handle = open({ app, model, table }, { detailsOnly: opts.derive === 'details' });
    if (handle.active) return handle;
    handle.close();
    return null;
}

/** Run the rules over every row of the batch (with its stored row), in place; answers what follows the write. */
async function deriveBatch(handle: WriteDerive, byKey: Map<string, Obj>, found: Map<string, Obj>): Promise<(ids: Map<string, string>) => Promise<void>> {
    const keys = [...byKey.keys()];
    const out = await handle.run(keys.map((k) => ({ values: byKey.get(k) as Obj, stored: found.get(k) || null })));
    keys.forEach((k, i) => byKey.set(k, out.values[i]));
    return (ids) => out.after(keys.map((k) => ids.get(k) ?? null));
}

/** Upsert `rows` into `table` by `keyFields` (see the header for the contract). */
export async function upsertRowsByKey(app: App, model: unknown, table: UpsertTable, rows: Obj[], opts: UpsertOpts): Promise<UpsertResult> {
    // This indexed lookup sees every row. Interactive writes use the RLS-aware path in writeToRows.
    if (opts.viewer.role !== 'owner') throw Object.assign(Error('Only the app owner may run a keyed table import.'), { status: 403, code: 'forbidden' });
    const d = { ...defaultDeps(), ...(opts.deps || {}) };
    const fields = base.fieldMap(table);
    const keyFields = opts.keyFields.filter((k) => fields.has(k));
    if (!keyFields.length) throw Object.assign(new Error('upsertRowsByKey needs at least one key field of the table'), { status: 422, code: 'key_missing' });
    const folding = foldByKey(rows, keyFields);
    const derive = deriveFor(app, model, table, opts, d);
    try {
        const carried = [...folding.byKey.values()].flatMap((r) => Object.keys(r));
        const columns = [...new Set([...carried, ...(derive ? derive.columns.map((f) => f.key) : [])])].filter((k) => fields.has(k));
        const found = await lookup(app, table, { keyFields, wanted: folding.byKey, columns }, d);
        const after = derive ? await deriveBatch(derive, folding.byKey, found) : null;
        const plan = sortRows(folding.byKey, found, fields, keyFields, opts.seen);
        const result: UpsertResult = {
            inserted: [], updated: plan.changes.filter((c) => !c.repeat).length, unchanged: plan.unchanged, matchedIds: plan.matchedIds,
            emptyKeys: folding.emptyKeys, folded: folding.folded + plan.repeats, wouldInsert: plan.news.length,
        };
        if (opts.dryRun) return result;
        if (opts.beforeWrite) await opts.beforeWrite(plan.news.length);
        const written = await commitUpsert({ app, model, table, viewer: opts.viewer, d }, plan);
        result.updated = written.updated;
        result.unchanged = plan.unchanged + written.unchanged;
        result.inserted = written.inserted;
        result.keyIds = idsByKey(folding.byKey, found, plan.news, result.inserted);
        if (after) await after(result.keyIds);
        return result;
    } finally {
        derive?.close();
    }
}

/** The row id of every key of the batch: the stored row's, or the one its insert made. */
function idsByKey(byKey: Map<string, Obj>, found: Map<string, Obj>, news: Obj[], inserted: string[]): Map<string, string> {
    const made = new Map(news.map((row, i) => [row, inserted[i]]));
    const ids = new Map<string, string>();
    for (const [key, row] of byKey) {
        const id = found.get(key)?.id ?? made.get(row);
        if (id !== undefined && id !== null) ids.set(key, String(id));
    }
    return ids;
}

type Change = { id: string; values: Obj; repeat: boolean };
type Target = { app: App; model: unknown; table: UpsertTable; viewer: Viewer; d: UpsertDeps };

/** Which rows are new, which changed and which are as stored; a key an earlier call wrote is a repeat. */
function sortRows(byKey: Map<string, Obj>, found: Map<string, Obj>, fields: Map<string, Field>, keyFields: string[], seen?: Set<string>) {
    const news: Obj[] = [];
    const changes: Change[] = [];
    const matchedIds: string[] = [];
    let unchanged = 0;
    let repeats = 0;
    for (const [key, row] of byKey) {
        const repeat = seen?.has(key) === true;
        if (repeat) repeats += 1;
        seen?.add(key);
        const stored = found.get(key);
        // A repeat that is not stored only happens in a dry run (nothing was inserted): already counted.
        if (!stored) { if (!repeat) news.push(row); continue; }
        matchedIds.push(String(stored.id));
        if (!sameRow(stored, row, fields, keyFields)) changes.push({ id: String(stored.id), values: row, repeat });
        else if (!repeat) unchanged += 1;
    }
    return { news, changes, matchedIds, unchanged, repeats };
}

function updateSets(table: UpsertTable, changes: Change[], viewer: Viewer) {
    const { applyFieldRulesToRows } = nodeRequire('../../core/dataEngine/fieldRules.mts') as { applyFieldRulesToRows: (t: unknown, r: Obj[], o: Obj) => Obj[] };
    const ruled = applyFieldRulesToRows(table, changes.map((c) => c.values), { op: 'update', viewerId: viewer.id, role: viewer.role });
    const rows = changes.map((change, i) => ({ id: change.id, values: ruled[i], repeat: change.repeat }));
    return [rows.filter(r => !r.repeat), rows.filter(r => r.repeat)];
}

/** Prefix the insert batch with the same guarded updates. Both engines cap the number of
 * statements before execution. A late refusal cannot leave the updates behind. */
async function commitUpsert(target: Target, { changes, news }: ReturnType<typeof sortRows>) {
    const { app, model, table, viewer, d } = target;
    const sets = updateSets(table, changes, viewer);
    if (!changes.length || !settingsOf(model)?.active.length) {
        const updated = await writeChanges(target, sets);
        const inserted = news.length ? await d.insertRows(app, model, table, news, viewer) : [];
        return { ...updated, inserted };
    }
    const plan = planGuardedUpdates(table, sets, d.dialect());
    const before = plan.map(p => p.statement);
    let updated = 0;
    const onBeforeResults = (results: unknown) => {
        if (!Array.isArray(results)) return;
        plan.forEach((p, index) => {
            if (!p.set) updated += Number(results[index]?.changes) || 0;
        });
    };
    const inserted = news.length ? await d.insertRows(app, model, table, news, { ...viewer, prefix: { before, onBeforeResults } }) : [];
    if (!news.length && before.length) {
        onBeforeResults(await asWriter(app.id, viewer, [], () => d.batch(app.userId, app.id, before)));
        await d.bumpVersion(app, table.key);
    }
    return { inserted, updated, unchanged: sets[0].length - updated };
}

/** Without business rules large imports may split into several engine batches. */
async function writeChanges({ app, table, d }: Target, sets: ReturnType<typeof updateSets>) {
    if (!sets[0].length && !sets[1].length) return { updated: 0, unchanged: 0 };
    let changed = [0, 0];
    try {
        changed = await runGuardedUpdates(table, sets, { dialect: d.dialect(), batch: (statements) => d.batch(app.userId, app.id, statements) });
    } catch (e) {
        changed = (e as GuardedFailure).changed ?? changed;
        throw e;
    } finally {
        // A batch that committed before a later one failed changed the table all the same.
        if (changed[0] + changed[1] > 0) await d.bumpVersion(app, table.key);
    }
    return { updated: changed[0], unchanged: sets[0].length - changed[0] };
}
