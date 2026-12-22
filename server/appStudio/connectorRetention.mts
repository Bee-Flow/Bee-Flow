/**
 * The retention purge of a connector, CHILD-FIRST and in one transaction.
 *
 * Why not parent-first: a relation column is created `REFERENCES "<parent>"(id)` with no ON
 * DELETE, and the app database runs with foreign keys on. Deleting a conversation that still has
 * messages (or a message that still has attachments) fails with "FOREIGN KEY constraint failed",
 * so in thread mode the old parent-first purge deleted nothing: a retention promise not kept.
 *
 * How it works (planRetention gives the steps, ordered parent-first by level):
 *   1. TOP-DOWN, each step gets its "doomed" predicate: a 'column' step is its own older-than
 *      test, a 'cascade' step is "my relation points at a doomed row of my parent, or my parent
 *      is gone" with the parent's predicate nested inside, however deep the plan is.
 *   2. BOTTOM-UP, each step deletes its doomed rows EXCEPT those something still points at: for
 *      every relation column in the whole model that targets the table, `id NOT IN (SELECT col
 *      ...)`. Children deleted earlier in the same transaction no longer block their parent;
 *      references that stay (an app-owned table pointing at a message) keep their target and
 *      so, in turn, its conversation. Such rows are counted and logged, never an error.
 *   3. Every SELECT (kept count) and DELETE of a page goes through one
 *      `batch`, including an outbox for its deleted attachment IDs. The outbox survives an
 *      interruption before the ledger rows and unreferenced blobs can be cleaned up.
 */

import { createRequire } from 'node:module';
import { engineRowCap } from '../stores/lib/appEngineLimits.mts';
import { isAppAssetRow } from './appAssets.mts';
import { attachmentObjectName } from '../utils/studioAttachmentObject.mts';
import { OUTBOX, CREATE_OUTBOX } from '../stores/lib/retentionAttachmentOutbox.mts';

const nodeRequire = createRequire(import.meta.url);

type Field = { key: string; type?: string; relation?: { table?: string } | null };
type Table = { id?: string; key: string; fields?: Field[] };
type Model = { tables?: Table[] };
type Where = { where: string; params: unknown[] };
type Step = { level: number; table: Table; mode: 'column' | 'cascade'; column?: string; relationField?: string; parentTable?: Table; sweepNull?: boolean };
type Referrer = { tableMeta: Table; field: string };
type Row = Record<string, unknown>;
type BatchResult = { rows?: Row[]; changes?: number };
type Stmt = { sql: string; params: unknown[]; returnDeleted?: boolean; retentionFileFields?: string[] };
type Access = { where: string; params: unknown[] };
type Deleted = { where: string; whereParams: unknown[] };
type RetentionDelete = Deleted & { sql: string; params: unknown[]; keptSql: string | null; keptParams: unknown[] };
type Log = { info: (m: string) => void; warn: (m: string) => void };

export type RetentionDeps = {
    compileDeleteOlderThan: (t: Table, a: Access, o: { field: string; cutoffIso: string }) => Deleted;
    compileDoomedUnderParent: (t: Table, a: Access, o: { relationField: string; parentTableMeta: Table; parentDoomed?: Where; sweepNull?: boolean }) => Where;
    compileRetentionDelete: (t: Table, a: Access, o: { doomed: Where; referrers: Referrer[] }) => RetentionDelete;
    batch: (ownerId: string, appId: string, statements: Stmt[]) => Promise<BatchResult[]>;
    /** Paged reads of the file columns (see keepReferencedFiles); needed with protectReferencedFiles. */
    query?: (ownerId: string, appId: string, sql: string, params: unknown[]) => Promise<{ rows?: Row[] }>;
};

type App = { id: string; userId: string };
type Planned = { step: Step; doomed: Where };
type Meta =
    | { kind: 'files' }
    | { kind: 'kept'; step: Step; referrers: Referrer[] }
    | { kind: 'delete'; step: Step };

const log = nodeRequire('../telemetry/log') as Log;
const { OWNER_FILTER } = nodeRequire('./connectorSyncKeys') as { OWNER_FILTER: Access };

const MAX_PASSES = 20;
const MAX_BATCH = 500;

import { fileIdsFromRows } from './fileValues.mts';
export { fileIdsFromRows };

const filePage = () => Math.min(5000, engineRowCap());
const qi = (name: string) => '"' + String(name).replace(/"/g, '""') + '"';

/** Every studio-attachment id in the file columns of these tables, read in id-ordered pages. */
export async function collectFileIds(
    app: App, tables: Table[], query: NonNullable<RetentionDeps['query']>,
): Promise<string[]> {
    const page = filePage();
    const ids: string[] = [];
    for (const table of tables) {
        const fileFields = (table.fields || []).filter((f) => f && f.type === 'file');
        if (!fileFields.length) continue;
        const cols = fileFields.map((f) => qi(f.key)).join(', ');
        const some = fileFields.map((f) => `${qi(f.key)} IS NOT NULL`).join(' OR ');
        let after = '';
        for (;;) {
            const { rows = [] } = await query(app.userId, app.id,
                `SELECT "id", ${cols} FROM ${qi(table.key)} WHERE (${some}) AND "id" > ? ORDER BY "id" LIMIT ${page}`, [after]);
            ids.push(...fileIdsFromRows(fileFields, rows));
            if (rows.length < page) break;
            after = String(rows[rows.length - 1].id);
        }
    }
    return ids;
}

/** Every relation column in the model that targets this table, whichever table holds it. */
export function referrersOf(model: Model, table: Table): Referrer[] {
    const out: Referrer[] = [];
    for (const t of model?.tables || []) {
        for (const f of t?.fields || []) {
            if (f && f.type === 'relation' && f.relation && f.relation.table === table.id) out.push({ tableMeta: t, field: f.key });
        }
    }
    return out;
}

/** Top-down: the doomed predicate of every step. A step that cannot be compiled is warned about and left out. */
function planDoomed(steps: Step[], cutoffIso: string, deps: RetentionDeps, where: string): Planned[] {
    const doomedByTable = new Map<string | undefined, Where>();
    const planned: Planned[] = [];
    for (const step of steps) {
        try {
            let doomed: Where;
            if (step.mode === 'cascade') {
                doomed = deps.compileDoomedUnderParent(step.table, OWNER_FILTER, {
                    relationField: step.relationField as string,
                    parentTableMeta: step.parentTable as Table,
                    parentDoomed: doomedByTable.get(step.parentTable?.id),
                    sweepNull: step.sweepNull,
                });
            } else {
                const del = deps.compileDeleteOlderThan(step.table, OWNER_FILTER, { field: step.column as string, cutoffIso });
                doomed = { where: del.where, params: del.whereParams };
            }
            doomedByTable.set(step.table.id, doomed);
            planned.push({ step, doomed });
        } catch (e) {
            log.warn(`[ConnectorSync] retention purge failed on ${where} (${step.table.key}): ${(e as Error).message}`);
        }
    }
    return planned;
}

/** Bottom-up statements: per step [kept-count SELECT], DELETE with the actual deleted files. */
function buildStatements(planned: Planned[], model: Model, deps: RetentionDeps, where: string, page: number): { stmts: Stmt[]; meta: Meta[] } {
    const stmts: Stmt[] = [];
    const meta: Meta[] = [];
    for (const { step, doomed } of [...planned].reverse()) {
        try {
            const referrers = referrersOf(model, step.table);
            const rd = deps.compileRetentionDelete(step.table, OWNER_FILTER, { doomed, referrers });
            const fileFields = (step.table.fields || []).filter((f) => f && f.type === 'file');
            if (rd.keptSql) {
                stmts.push({ sql: rd.keptSql, params: rd.keptParams });
                meta.push({ kind: 'kept', step, referrers });
            }
            if (fileFields.length) {
                // Capture exactly the rows removed, even under concurrent edits.
                // Bound the write itself so neither engine has to truncate the receipt.
                const table = qi(step.table.key);
                const cols = fileFields.map(f => qi(f.key)).join(', ');
                const sql = `DELETE FROM ${table} WHERE "id" IN (SELECT "id" FROM ${table} WHERE ${rd.where} ORDER BY "id" LIMIT ${page}) RETURNING ${cols}`;
                stmts.push({ sql, params: rd.whereParams, returnDeleted: true, retentionFileFields: fileFields.map(f => f.key) });
                meta.push({ kind: 'files' });
            } else {
                stmts.push({ sql: rd.sql, params: rd.params });
                meta.push({ kind: 'delete', step });
            }
        } catch (e) {
            log.warn(`[ConnectorSync] retention purge failed on ${where} (${step.table.key}): ${(e as Error).message}`);
        }
    }
    return { stmts, meta };
}

function logKept(counts: Map<string, { n: number; by: string[] }>, where: string) {
    for (const [table, { n, by }] of counts) {
        log.warn(`[ConnectorSync] retention on ${where}: kept ${n} row(s) of ${table} past the window: still referenced by ${by.join(', ')}`);
    }
}

/**
 * Run the retention plan child-first. Returns how many rows it deleted; never throws (the sync that
 * just succeeded must not fail because the purge did).
 */
export async function runRetention(opts: {
    app: App; model: Model; connectorId: string; steps: Step[]; cutoffIso: string; deps: RetentionDeps;
    cleanup: Cleanup;
}): Promise<number> {
    const { app, model, steps, cutoffIso, deps } = opts;
    const where = `${app.id}/${opts.connectorId}`;
    const page = filePage();
    const { stmts, meta } = buildStatements(planDoomed(steps, cutoffIso, deps, where), model, deps, where, page);
    const hasFiles = meta.some(m => m.kind === 'files');
    if (stmts.length + Number(hasFiles) > MAX_BATCH) {
        log.warn(`[ConnectorSync] retention purge failed on ${where}: ${stmts.length} statements, more than one transaction takes`);
        return 0;
    }

    let total = 0;
    // The outbox must exist before any DELETE RETURNING can add to it.
    if (hasFiles) stmts.unshift({ sql: CREATE_OUTBOX, params: [] });
    for (let pass = 0; stmts.length && pass < MAX_PASSES; pass++) {
        const result = await purgePage(opts, where, { stmts, meta, page, hasFiles });
        total += result.purged;
        if (!result.more) break;
    }
    await drainCleanup(opts, page, where);
    return total;
}

async function purgePage(opts: Parameters<typeof runRetention>[0], where: string,
    { stmts, meta, page, hasFiles }: { stmts: Stmt[]; meta: Meta[]; page: number; hasFiles: boolean }) {
    const { app, deps } = opts;
    let results: BatchResult[];
    try {
        results = await deps.batch(app.userId, app.id, stmts);
    } catch (e) {
        // A background hygiene pass: the transaction rolled back whole, the sync stays successful.
        log.warn(`[ConnectorSync] retention purge failed on ${where}: ${(e as Error).message}`);
        return { purged: 0, more: false };
    }

    let more = false;
    let purged = 0;
    const kept = new Map<string, { n: number; by: string[] }>();
    meta.forEach((m, i) => {
        const res = results?.[i + Number(hasFiles)] || {};
        if (m.kind === 'delete') purged += res.changes || 0;
        else if (m.kind === 'files') {
            purged += res.changes || 0;
            if (res.changes === page) more = true;
        } else {
            const row = res.rows?.[0] || {};
            const n = Number(row.kept) || 0;
            if (n > 0) {
                const by = m.referrers.filter((_, j) => Number(row[`r${j}`]) > 0).map((r) => `${r.tableMeta.key}.${r.field}`);
                kept.set(m.step.table.key, { n, by });
            }
        }
    });
    logKept(kept, where);

    if (purged) log.info(`[ConnectorSync] purged ${purged} row(s) past retention on ${where}`);
    return { purged, more };
}

type Cleanup = {
    flush: (ownerId: string, appId: string) => Promise<void>;
    stage: (appId: string, ownerId: string, ids: string[], readReferences: () => Promise<Set<string>>) => Promise<string[]>;
    listShas: (appId: string, ownerId: string, limit: number, after?: string) =>
        Promise<Array<{ sha: string; revision: string }>>;
    finalizeSha: (appId: string, ownerId: string, sha: string, revision: string, deleteBlob: () => Promise<unknown>) => Promise<void>;
    deleteFile: (key: string) => Promise<unknown>;
    buildAttachmentKey: (ownerId: string, appId: string, sha: string) => string;
};

async function drainOutbox(opts: Parameters<typeof runRetention>[0], page: number, where: string) {
    const { app, model, deps, cleanup } = opts;
    if (!deps.query) return;
    const query = deps.query;
    const { id, userId } = app;

    // Retention can be retried after the schema or the retention plan changes.
    // Create the outbox lazily when the first row with a file column expires.
    let first: Row[];
    try {
        ({ rows: first = [] } = await query(userId, id, `SELECT id FROM ${OUTBOX} ORDER BY id LIMIT ${page}`, []));
    } catch (e) {
        const err = e as Error & { code?: string };
        if (err.code === '42P01' || /no such table: _retention_attachment_outbox/.test(err.message)) return;
        throw e;
    }
    if (!first.length) return;

    // SQLite schedules a debounced upload after writes. The row deletions and
    // outbox must reach durable storage before retiring the ledger.
    await cleanup.flush(userId, id);
    let rows = first;
    for (let pass = 0; pass < MAX_PASSES && rows.length; pass++) {
        const ids = rows.map(r => String(r.id));
        const retry = new Set(await cleanup.stage(id, userId, ids, async () => {
            const held = await collectFileIds(app, model.tables || [], query).catch((error: Error) => {
                throw new Error(`could not check which files app records still use: ${error.message}`, { cause: error });
            });
            const referenced = new Set(held);
            const kept = ids.filter(fileId => referenced.has(fileId)).length;
            if (kept) log.warn(`[ConnectorSync] retention on ${where}: kept ${kept} file(s) of expired mail: still used by an app record`);
            return referenced;
        }));
        const done = ids.filter(fileId => !retry.has(fileId));
        if (done.length) await deps.batch(userId, id, [{
            sql: `DELETE FROM ${OUTBOX} WHERE id IN (${done.map(() => '?').join(', ')})`, params: done,
        }]);
        if (rows.length < page || pass + 1 === MAX_PASSES) break;
        // A contested ID stays queued for a later sync, without blocking the next page.
        ({ rows = [] } = await query(userId, id, `SELECT id FROM ${OUTBOX} WHERE id > ? ORDER BY id LIMIT ${page}`, [ids[ids.length - 1]]));
    }
}

async function drainCleanup(opts: Parameters<typeof runRetention>[0], page: number, where: string) {
    const { app: { id, userId }, cleanup } = opts;
    try {
        await drainOutbox(opts, page, where);
    } catch (e) {
        log.warn(`[ConnectorSync] retention purge failed on ${where}: ${(e as Error).message}`);
    }

    try {
        let after = '';
        for (let pass = 0; pass < MAX_PASSES; pass++) {
            const shas = await cleanup.listShas(id, userId, page, after);
            for (const { sha, revision } of shas) {
                try {
                    await cleanup.finalizeSha(id, userId, sha, revision, () =>
                        cleanup.deleteFile(cleanup.buildAttachmentKey(userId, id, sha)));
                } catch (e) {
                    log.warn(`[ConnectorSync] retention purge failed on ${where}: ${(e as Error).message}`);
                }
            }
            if (shas.length < page) break;
            after = shas[shas.length - 1].sha;
        }
    } catch (e) {
        log.warn(`[ConnectorSync] retention purge failed on ${where}: ${(e as Error).message}`);
    }
}

type AttachmentDeps = {
    listAttachments: (appId: string, ownerId: string) => Promise<Array<{ id: string; sha256: string; fieldKey?: string | null }> | null | undefined>;
    deleteAttachment: (id: string, appId: string, ownerId: string) => Promise<unknown>;
    deleteFile: (key: string) => Promise<unknown>;
    buildAttachmentKey: (ownerId: string, appId: string, sha: string) => string;
};

/**
 * Delete the ledger rows, and the blobs that no longer have a ledger row.
 *
 * Keys are content-addressed by sha256, so two records attaching the identical
 * file share one blob. Deleting it because ONE of them expired would silently
 * break the other — hence the refcount over the remaining ledger.
 */
export async function purgeAttachments(app: App, fileIds: string[], deps: AttachmentDeps): Promise<void> {
    const before = await deps.listAttachments(app.id, app.userId);
    const byId = new Map((before || []).map((a) => [a.id, a]));

    const shas = new Set<string>();
    for (const id of fileIds) {
        const row = byId.get(id);
        // An app asset (appAssets.mts) is no record's file, whatever a row's file column names.
        if (!row || isAppAssetRow(row)) continue;
        shas.add(attachmentObjectName(row.sha256, row.id));
        await deps.deleteAttachment(id, app.id, app.userId);
    }
    if (!shas.size) return;

    const after = await deps.listAttachments(app.id, app.userId); // a failure leaves the blob rather than orphans a live row
    const stillUsed = new Set((after || []).map((a) => attachmentObjectName(a.sha256, a.id)));
    for (const sha of shas) {
        if (stillUsed.has(sha)) continue;
        await deps.deleteFile(deps.buildAttachmentKey(app.userId, app.id, sha));
    }
}
