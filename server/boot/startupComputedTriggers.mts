/**
 * At start: the Postgres schemas of App Studio tables (an app's `app_<id>`, a datatable scope's
 * `dt_…`) whose stored computed fields are still generated columns get them as plain columns
 * that a row trigger assigns (core/dataEngine/storedComputedConvert.mts converts one schema).
 *
 * A server made such schemas until stored computed fields were kept by a trigger. They keep
 * working as they are, so nothing waits for this pass: it is no boot step and /api/ready does
 * not look at it. What it spares is the first data model change of an app doing the conversion
 * of its schema inside the save (convertUnlessMarked), or, for a datatable scope, a plan
 * converting the one table it changes.
 *
 * The usual start costs one query: no schema holds a generated column, so there is nothing to
 * do and no lock is asked for. A schema that no app and no datatable scope owns is left alone
 * and not spoken of. Otherwise, under a named advisory lock (one replica converts):
 * every schema in its own transaction, with the model row locked so a data model save waits
 * its turn, and a lock time-out so a table somebody is reading for a long time is left for the
 * next start instead of holding the others up. One line says what was done.
 */

import { createRequire } from 'node:module';

import { convertSchemaToTriggers, DEFAULT_LOCK_TIMEOUT_MS, LOCK_TIMEOUT_ENV } from '../core/dataEngine/storedComputedConvert.mts';
import type { ConvertOutcome } from '../core/dataEngine/storedComputedConvert.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Client = { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>; release(): void };
type Db = { getAll(sql: string, params?: unknown[]): Promise<Row[]>; getClient(): Promise<Client> };
type Log = { info(msg: string): void; warn(msg: string): void; error(msg: string): void };
type LockPool = { connect(): Promise<{ query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>; release(): void }> };
type LockOutcome<T> = { ran: true; value: T } | { ran: false };

/** The seams a test fills in; boot calls the phase without arguments. */
export type ComputedTriggerDeps = {
    db?: Db;
    pool?: LockPool;
    /** Resolves when the tables the pass reads exist. */
    ready?: () => Promise<unknown>;
    /** The schema names a datatable scope can have (the current one, and the one from before it was hashed). */
    scopeSchemas?: (kind: string, id: string) => string[];
    lockTimeoutMs?: number;
    log?: Log;
};

export const LOCK_NAME = 'beeflow:stored-computed-triggers';
export { LOCK_TIMEOUT_ENV };
const APP_PREFIX = 'app_';

/** Whose schema it is, and how its model row is read and locked. */
type Target = { schema: string; modelSql: string; params: unknown[] };

export type PassSummary = {
    /** Schemas of an app or a datatable scope that held a generated column. */
    found: number;
    schemas: number;
    tables: number;
    columns: number;
    /** Schemas left as they were, each with the SQLSTATE that stopped it (or the table that did). */
    failed: Array<{ schema: string; why: string }>;
};

const SCHEMAS_WITH_GENERATED = `SELECT DISTINCT n.nspname AS schema
       FROM pg_catalog.pg_attribute a
       JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE a.attgenerated = 's' AND a.attnum > 0 AND NOT a.attisdropped AND c.relkind = 'r'
        AND (left(n.nspname, 4) = 'app_' OR left(n.nspname, 3) = 'dt_' OR left(n.nspname, 6) = 'dtorg_')
      ORDER BY 1`;

const quoteIdent = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;

function defaultScopeSchemas(kind: string, id: string): string[] {
    const store = nodeRequire('../stores/datatableDbStore') as { schemaNameFor(kind: string, id: string): string; LEGACY_ORG_PREFIX: string };
    const names = [store.schemaNameFor(kind, id)];
    if (kind === 'org') names.push(store.LEGACY_ORG_PREFIX + id);
    return names;
}

async function storeSchemasReady(): Promise<void> {
    await (nodeRequire('../stores/studioAppDataStore') as { initDB(): Promise<unknown> }).initDB();
    await (nodeRequire('../stores/datatableStore') as { initDB(): Promise<unknown> }).initDB();
}

/** The app or datatable scope behind each schema; a schema nobody owns is left out. */
async function targetsOf(db: Db, schemas: string[], scopeSchemas: (kind: string, id: string) => string[]): Promise<Target[]> {
    const targets: Target[] = [];
    const scopeNames = schemas.filter((s) => !s.startsWith(APP_PREFIX));
    const scopeBySchema = new Map<string, { kind: string; id: string }>();
    if (scopeNames.length) {
        for (const row of await db.getAll('SELECT scope_kind, scope_id FROM datatable_models')) {
            const scope = { kind: String(row.scope_kind), id: String(row.scope_id) };
            for (const name of scopeSchemas(scope.kind, scope.id)) scopeBySchema.set(name, scope);
        }
    }
    for (const schema of schemas) {
        if (schema.startsWith(APP_PREFIX)) {
            targets.push({ schema, modelSql: 'SELECT model FROM studio_app_data_meta WHERE app_id = $1 FOR UPDATE', params: [schema.slice(APP_PREFIX.length)] });
            continue;
        }
        const scope = scopeBySchema.get(schema);
        if (scope) {
            targets.push({ schema, modelSql: 'SELECT model FROM datatable_models WHERE scope_kind = $1 AND scope_id = $2 FOR UPDATE', params: [scope.kind, scope.id] });
        }
    }
    return targets;
}

/** One schema in its own transaction. Null when there is no model row to convert it from. */
async function convertOne(db: Db, target: Target, lockTimeoutMs: number): Promise<ConvertOutcome | null> {
    const client = await db.getClient();
    try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL lock_timeout = ${Math.max(0, Math.floor(lockTimeoutMs))}`);
        const { rows } = await client.query(target.modelSql, target.params);
        if (!rows[0]) {
            await client.query('ROLLBACK');
            return null;
        }
        await client.query(`SET LOCAL search_path = ${quoteIdent(target.schema)}, pg_temp`);
        const stored = rows[0].model;
        const outcome = await convertSchemaToTriggers(client, typeof stored === 'string' ? JSON.parse(stored) : stored);
        // Stopped at a busy table: roll back at once so the tables converted before it are released (the next start tries again).
        await client.query(outcome.aborted ? 'ROLLBACK' : 'COMMIT');
        return outcome;
    } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
    } finally {
        client.release();
    }
}

const sqlStateOf = (e: unknown): string => (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string'
    ? (e as { code: string }).code : 'error');

async function convertAll(db: Db, targets: Target[], lockTimeoutMs: number): Promise<PassSummary> {
    const summary: PassSummary = { found: targets.length, schemas: 0, tables: 0, columns: 0, failed: [] };
    for (const target of targets) {
        try {
            const outcome = await convertOne(db, target, lockTimeoutMs);
            if (!outcome) continue;
            summary.tables += outcome.tables;
            summary.columns += outcome.columns;
            if (outcome.failed.length) summary.failed.push({ schema: target.schema, why: outcome.failed.map((f) => `${f.table} ${f.code || 'error'}`).join(', ') });
            else summary.schemas += 1;
        } catch (e) {
            // The SQLSTATE only: a message can quote a value.
            summary.failed.push({ schema: target.schema, why: sqlStateOf(e) });
        }
    }
    return summary;
}

function report(log: Log, s: PassSummary): void {
    const done = `[StudioEngine] the stored computed fields of ${s.schemas} of ${s.found} schemas are now kept by a trigger `
        + `(${s.tables} tables, ${s.columns} generated columns became plain columns)`;
    if (!s.failed.length) {
        log.info(done);
        return;
    }
    log.error(`${done}; ${s.failed.length} could not be converted, keep working as they are and are tried again at the next start: `
        + s.failed.map((f) => `${f.schema} (${f.why})`).join('; '));
}

/**
 * The pass. `ran: false` when no schema holds a generated column, or another replica holds the
 * lock (it is doing the same work).
 */
export async function convertGeneratedColumns(deps: ComputedTriggerDeps = {}): Promise<{ ran: boolean; summary: PassSummary | null }> {
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    const db = deps.db || (nodeRequire('../db') as Db);
    await (deps.ready || storeSchemasReady)();
    const listed = async (): Promise<string[]> => (await db.getAll(SCHEMAS_WITH_GENERATED)).map((r) => String(r.schema));
    if ((await listed()).length === 0) return { ran: false, summary: null };

    const pool = deps.pool || (nodeRequire('../db') as { pool: LockPool }).pool;
    const { withNamedLock } = nodeRequire('../core/scheduling/namedLock') as {
        withNamedLock<T>(pool: LockPool, name: string, fn: () => Promise<T>): Promise<LockOutcome<T>>;
    };
    const lockTimeoutMs = deps.lockTimeoutMs ?? envInt(LOCK_TIMEOUT_ENV, DEFAULT_LOCK_TIMEOUT_MS, { min: 0 });
    const out = await withNamedLock(pool, LOCK_NAME, async () => {
        // Listed again under the lock: the replica that held it before may have done them all.
        const targets = await targetsOf(db, await listed(), deps.scopeSchemas || defaultScopeSchemas);
        return convertAll(db, targets, lockTimeoutMs);
    });
    if (!out.ran) return { ran: false, summary: null };
    if (out.value.found > 0) report(log, out.value);
    return { ran: true, summary: out.value };
}

/** The boot phase: starts the pass after the current tick and does not wait for it. */
export function startComputedTriggerConversion(deps: ComputedTriggerDeps = {}): void {
    const log = deps.log || (nodeRequire('../telemetry/log') as Log);
    void new Promise<void>((resolve) => { setImmediate(resolve); })
        .then(() => convertGeneratedColumns({ ...deps, log }))
        .catch((e: unknown) => {
            log.error(`[StudioEngine] the conversion of stored computed fields to triggers did not run: ${e instanceof Error ? e.message : String(e)}`);
        });
}
