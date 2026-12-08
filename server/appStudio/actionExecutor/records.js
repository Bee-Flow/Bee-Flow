// @typecheck
/**
 * App Studio action executor: RECORD WRITES (extracted verbatim from
 * actionExecutor.js). The writeRecord / writeRecordBatch choke point, the create_record /
 * update_record / delete_record steps, and the best-effort data-version + row-count
 * bookkeeping that follows every write.
 *
 * ── TWO TABLE KINDS, TWO STORAGES ────────────────────────────────────
 *
 * A model table WITHOUT a `source` owns its own storage: that is `writeRecord` below, with
 * `studioAppDbStore` (the owner-scoped per-app engine) and the per-app quota. A model table
 * WITH `source = {kind:'datatable', datatableId, mode}` takes its rows from a Studio
 * datatable outside the app: then it goes to the datatable path at the bottom of this file,
 * `datatableDbStore` on the scope key and the datatable quota.
 *
 * THE SPLIT SITS ON THE NODE ITSELF, not only in the three step handlers. Were it only
 * there, the node would be the second write path that the header below
 * precisely excludes: `writeRecord` and `writeRecordBatch` would write a linked table
 * unconditionally to the app's own storage. Everything that does NOT come in via
 * create_record/update_record/delete_record goes through there: the record API
 * (POST/PATCH/DELETE /:id/data/tables/:tableId/records), ai_extract writeTo, file_intake,
 * dataset_query, the send_email log row, the approval hook, connectorSync and
 * templateInstall. With three consequences at once: a `mode:'read'` link would be writable, the
 * viewer's grade would never be looked up, and the row would land in a shadow table that the READ path
 * (dataReadRunner.readPlan → the datatable) never queries. `success:true`, and the row
 * afterwards visible nowhere.
 *
 * Hence `writeRecord`, `writeRecordBatch` and `eraseRecord` branch themselves, and the step
 * handlers are nothing more than the bindings around them. One branch per node, no single
 * caller with its own copy.
 *
 * WHO MAY WRITE is not decided here. That question lives in `appStudio/datatableSource.js`,
 * together with the answer for the READ path (dataReadRunner): one body, two entries. Two
 * implementations of "which grade applies through this door" drift apart, and the copy that
 * drifts is always the one nobody looks at. What remains here is compiling and executing.
 *
 * The two storages share nothing and must therefore never fall into each other's path: a
 * `source` that cannot be read is an ERROR, not a fallback to the app's own storage.

 */
'use strict';

const queryCompiler = require('../queryCompiler');
const rlsGateway = require('../rlsGateway');
const studioAppDbStore = require('../../stores/studioAppDbStore');
const { assertRowQuota, assertDbByteQuota } = require('../studioAppQuota');
// De rechtenbeslissing voor de tweede tabelsoort — gedeeld met dataReadRunner.
const datatableSource = require('../datatableSource');
const {
    findTable, buildServerScope, resolveBinding, resolveValues, coerceRecordId, writeViewer,
} = require('./shared');
// Best-effort bookkeeping after a committed write (bookkeeping.mts).
const { bumpVersion, bumpCount, bumpDatatable } = require('./bookkeeping.mts');
const { applyFieldRules, applyFieldRulesToRows } = require('../../core/dataEngine/fieldRules.mts');
const { writeRow, insertsWithLinks, hasDeleteRules, eraseWithRules, refusingLinks } = require('./linkWrites.mts'); // many relations, onDelete rules
const { execWrite, execCreates } = require('./recordWriteExec.mts');
const { featureModule } = require('../../core/featureModules');

// ── Derived values (the table's derive rules) ───────────────────────

/**
 * True when the table has derive rules (`derive`, or rule sets for a details table): only then is
 * the rules' module asked for. It is looked up by its feature name (boot/featureModules.js): the
 * rules write rows through this module (a link rule, a details table), so it never requires them.
 * @param {unknown} table
 */
function hasDeriveRules(table) {
    const t = /** @type {{ derive?: unknown, deriveDetails?: unknown }} */ (table && typeof table === 'object' ? table : {});
    return (Array.isArray(t.derive) && t.derive.length > 0) || (Array.isArray(t.deriveDetails) && t.deriveDetails.length > 0);
}

/** appStudio/derive/deriveSync.mts. */
function writeDerive() {
    return featureModule('appStudio/derive/deriveSync');
}

const NOTHING_AFTER = async () => {};

/**
 * The rows of a create with their derived fields, and what follows the insert (the details rows).
 * `derive: false` (or a table without rules) gives the rows as they are; `'details'` runs only the
 * rule sets of details tables (the rows already hold what the table's own rules make of them).
 * @param {{ app: AppRef, model: import('./shared').DataModel, table: import('./shared').DataTable }} ctx
 * @param {Record<string, any>[]} rows
 * @param {boolean | 'details' | undefined} derive
 * @returns {Promise<{ rows: Record<string, any>[], after: (ids: Array<string | null | undefined>) => Promise<void> }>}
 */
async function deriveCreates(ctx, rows, derive) {
    if (derive === false || !hasDeriveRules(ctx.table)) return { rows, after: NOTHING_AFTER };
    const out = await writeDerive().deriveForCreate(/** @type {any} */ (ctx), rows, { detailsOnly: derive === 'details' });
    return { rows: out.values, after: out.after };
}

/**
 * The values of an update with the derived fields they change, and what follows it (the details row).
 * @param {{ app: AppRef, model: import('./shared').DataModel, table: import('./shared').DataTable }} ctx
 * @param {string} recordId
 * @param {Record<string, any>} values
 * @param {boolean | 'details' | undefined} derive
 * @returns {Promise<{ values: Record<string, any>, after: () => Promise<void> }>}
 */
async function deriveUpdate(ctx, recordId, values, derive) {
    if (derive === false || !hasDeriveRules(ctx.table)) return { values, after: NOTHING_AFTER };
    return writeDerive().deriveForUpdate(/** @type {any} */ (ctx), recordId, values, { detailsOnly: derive === 'details' });
}

// ── Record writes ───────────────────────────────────────────────────

/** Field rules and column rights before either storage (untouched without them); throws FieldValidationError (422) or FieldAccessError (403). @template V @param {unknown} table @param {V} values @param {unknown} viewer @param {unknown} recordId @returns {V} */
function withFieldRules(table, values, viewer, recordId) {
    const op = recordId === undefined || recordId === null ? 'create' : 'update';
    const v = /** @type {{ id?: unknown, role?: unknown }} */ (viewer && typeof viewer === 'object' ? viewer : {});
    return applyFieldRules(table, values, { op, viewerId: v.id, role: v.role ?? null });
}

/**
 * THE record-write choke point. Every server-side create/update of an app
 * record (the data route POST/PATCH records, the create_record /
 * update_record sequence steps, AI seeding, template install) funnels through
 * here so RLS and storage quotas can never be bypassed by a second write path.
 *
 *   writeRecord(app, model, table, values, { viewer, recordId })
 *     viewer   — { id, role, ... }: role drives RLS (assertCanWrite + access
 *                filter); the other attributes feed row-filter params.
 *     recordId — absent → CREATE (row + byte quotas asserted); present →
 *                UPDATE of that record (byte quota only; 0 changes means the
 *                row is missing OR outside the viewer's scope).
 *
 * `values` are RESOLVED column values ({ [col]: value }). The compiler drops
 * system columns, rejects unknown fields (422) and coerces per type. Quota
 * failures propagate as studioAppQuota errors { status:409,
 * code:'quota_exceeded', limit, used }. Deletes deliberately do NOT come
 * through here; they stay quota-free so a full app can shrink.
 *
 * Returns { id, created:true } or { id, updated, changes }.
 *
 * A LINKED TABLE DOES NOT GO THROUGH HERE. `table.source` is read FIRST: the rows of such a
 * table are in a Studio datatable, and the rights to it are not those of the app. The refusal
 * that then falls is a `readError` (status + `safe:true`) and is passed on literally by the
 * routers; it is never a fallback to `studioAppDbStore`.
 * @param {AppRef} app
 * @param {import('./shared').DataModel} model
 * @param {import('./shared').DataTable} table
 * @param {Record<string, any>} values
 * @param {{ viewer?: any, recordId?: string, expectedUpdatedAt?: any, source?: unknown, derive?: boolean | 'details' }} [opts]  `source`: where the write
 *   comes from; only a write that names one can start a record trigger (recordWriteExec.mts, triggers/recordTriggerRule.mts).
 *   `derive: false`: the values already hold what the table's derive rules make of them; `'details'`: so do the
 *   fields of the row, only the details tables are to be written (the mailbox file import)
 */
async function writeRecord(app, model, table, values, { viewer, recordId, expectedUpdatedAt = null, source, derive = true } = {}) {
    values = withFieldRules(table, values, viewer, recordId);
    if (datatableSource.isDatatableBacked(table)) {
        return writeDatatableRecord(app, table, values, { viewer, recordId, expectedUpdatedAt });
    }
    const v = (viewer && typeof viewer === 'object') ? viewer : {};
    const role = v.role ?? null;

    if (recordId === undefined || recordId === null) {
        // 403 if this role may not create in this table at all — before quotas
        // so a forbidden write never reads usage.
        rlsGateway.assertCanWrite(table, role, 'create');
        await assertRowQuota(app, table.key);  // 409 at per-table/app row caps
        await assertDbByteQuota(app);          // 409 at the DB byte ceiling
        // The table's derive rules fill their fields in the same insert; a details row follows it.
        const derived = await deriveCreates({ app, model, table }, [values], derive);
        const { id } = await writeRow(app, { model, table, viewer: v, source }, derived.rows[0], (vals) => queryCompiler.compileInsert(table, vals, { createdBy: v.id ?? null, orgId: app.organizationId || null }));
        await bumpVersion(app, table.key);
        await bumpCount(app, table.key, 1);
        await derived.after([id]);
        return { id, created: true };
    }

    // 403 if this role has no update scope; else 'own'/'all'.
    rlsGateway.assertCanWrite(table, role, 'update');
    await assertDbByteQuota(app); // updates only need headroom, not row budget
    const accessFilter = rlsGateway.compileAccessFilter(table, role, v, 'update');
    const derived = await deriveUpdate({ app, model, table }, String(recordId), values, derive);
    // expectedUpdatedAt (optional) makes this a compare-and-set: see
    // queryCompiler.compileUpdate. Only the record API passes it.
    const { changes } = await writeRow(app, { model, table, viewer: v, recordId, update: true, source }, derived.values, (vals) => queryCompiler.compileUpdate(table, recordId, vals, accessFilter, { expectedUpdatedAt }));
    if (changes > 0) {
        await bumpVersion(app, table.key);
        await derived.after();
    }
    return { id: recordId, updated: changes > 0, changes };
}

/**
 * The BATCH sibling of writeRecord: N creates in ONE store transaction, so a
 * failure part-way through leaves NOTHING behind (an ai_extract writes its whole
 * extraction or none of it). The same create-path gates apply (assertCanWrite,
 * then the row and byte quotas), asserted once for the batch before anything is
 * compiled. Returns the created ids.
 *
 * The same first question as in `writeRecord`: a linked table goes to the datatable or nowhere.
 * @param {AppRef} app
 * @param {import('./shared').DataModel} model
 * @param {import('./shared').DataTable} table
 * @param {Record<string, any>[]} rows
 * @param {{ viewer?: any, source?: unknown, multiRow?: boolean, derive?: boolean | 'details' }} [opts]  `source`: as in writeRecord (each created row is one change); `multiRow`: recordWriteExec.mts execCreates;
 *   `derive`: as in writeRecord
 */
async function writeRecordBatch(app, model, table, rows, { viewer, source, multiRow, derive = true } = {}) {
    rows = applyFieldRulesToRows(table, rows, { op: 'create', viewerId: viewer && typeof viewer === 'object' ? viewer.id : undefined, role: viewer && typeof viewer === 'object' ? viewer.role ?? null : null });
    if (datatableSource.isDatatableBacked(table)) {
        // The permission is ALSO asked for an empty batch, exactly like
        // the own-storage branch below: "you were not allowed to do this" and "there was
        // nothing" are different answers, and only the first is a refusal.
        const bound = await resolveWrite(app, table, viewer, 'create');
        return datatableInsert(bound, Array.isArray(rows) ? rows : []);
    }
    const v = (viewer && typeof viewer === 'object') ? viewer : {};
    const role = v.role ?? null;

    rlsGateway.assertCanWrite(table, role, 'create');
    if (rows.length === 0) return [];
    await assertRowQuota(app, table.key);
    await assertDbByteQuota(app);

    // The table's derive rules fill their fields in the same inserts; the details rows follow them.
    const derived = await deriveCreates({ app, model, table }, rows, derive);
    const { statements, ids } = await insertsWithLinks(app, { model, table, viewer: v }, derived.rows, (list) => compileInserts(table, list, { createdBy: v.id ?? null, orgId: app.organizationId || null }));
    await execCreates(studioAppDbStore, app, table, statements, ids, { source, viewer: v, multiRow });
    await bumpVersion(app, table.key);
    await bumpCount(app, table.key, ids.length);
    await derived.after(ids);
    return ids;
}

/**
 * N INSERT statements and their ids (the ids are chosen before anything runs).
 * @param {import('./shared').DataTable} tableMeta
 * @param {Record<string, any>[]} rows
 * @param {{ createdBy: any, orgId: any, dialect?: string }} opts
 */
function compileInserts(tableMeta, rows, opts) {
    /** @type {{ sql: string, params: any[] }[]} */
    const statements = [];
    /** @type {string[]} */
    const ids = [];
    for (const values of rows) {
        const compiled = queryCompiler.compileInsert(tableMeta, values, opts);
        statements.push({ sql: compiled.sql, params: compiled.params });
        ids.push(compiled.id);
    }
    return { statements, ids };
}

/**
 * THE record-DELETE choke point: the third entry next to writeRecord/Batch.
 *
 * Deleting did not go through writeRecord (deletes stay quota-free: that is how a full app
 * can shrink). As a result, the same compile-and-exec was written twice: once in the
 * delete_record step and once in the DELETE route. The route was the copy that did not know
 * the second table kind: `DELETE FROM "klanten"` on the app storage, a 404 on a row that does
 * exist in the datatable, and on a table that once WAS its own storage, the silent wipe of the
 * old shadow rows with only the app role as gate.
 *
 * Yields `{ id, deleted, changes }`. 0 rows means "gone OR outside the viewer's scope", and the
 * caller makes one uniform "not found" of that, so the existence of a row never leaks.
 * @param {AppRef} app
 * @param {import('./shared').DataModel} model
 * @param {import('./shared').DataTable} table
 * @param {string} recordId
 * @param {{ viewer?: any, source?: unknown }} [opts]  `source`: as in writeRecord
 */
async function eraseRecord(app, model, table, recordId, { viewer, source } = {}) {
    if (datatableSource.isDatatableBacked(table)) {
        const bound = await resolveWrite(app, table, viewer, 'delete');
        const changes = await datatableDelete(bound, recordId);
        return { id: recordId, deleted: changes > 0, changes };
    }
    const v = (viewer && typeof viewer === 'object') ? viewer : {};
    if (hasDeleteRules(model, table)) return refusingLinks(() => eraseWithRules(app, model, table, recordId, v, source)); // onDelete rules: one transaction
    const role = v.role ?? null;
    rlsGateway.assertCanWrite(table, role, 'delete'); // 403 if this role may not
    const accessFilter = rlsGateway.compileAccessFilter(table, role, v, 'delete');
    const { sql, params } = queryCompiler.compileDelete(table, recordId, accessFilter);
    // A relation without a delete rule: its foreign key refuses, answered as a `restrict` rule answers.
    const changes = await refusingLinks(() => execWrite(studioAppDbStore, app, table, { event: 'delete', recordId, sql, params }, { source, viewer: v }));
    if (changes > 0) {
        await bumpVersion(app, table.key);
        await bumpCount(app, table.key, 0 - changes);
    }
    return { id: recordId, deleted: changes > 0, changes };
}

async function createRecord(app, model, step, ctx) {
    const table = findTable(model, step.tableId);
    if (!table) return { ok: false, error: 'Table not found' };
    if (datatableSource.isDatatableBacked(table)) return createDatatableRecord(app, table, step, ctx);

    const scope = buildServerScope(ctx);
    const values = resolveValues(step.values, ctx, scope);
    const { id } = await writeRecord(app, model, table, values, { viewer: writeViewer(ctx), source: ctx.writeSource });
    return { ok: true, result: { id, created: true } };
}

async function updateRecord(app, model, step, ctx) {
    const table = findTable(model, step.tableId);
    if (!table) return { ok: false, error: 'Table not found' };
    if (datatableSource.isDatatableBacked(table)) return updateDatatableRecord(app, table, step, ctx);

    const scope = buildServerScope(ctx);
    const recordId = coerceRecordId(resolveBinding(step.recordId, ctx, scope));
    if (!recordId) return { ok: false, error: 'Record not found' };

    const values = resolveValues(step.values, ctx, scope);
    // Optional compare-and-set (see STEP_SPECS.update_record.expectedUpdatedAt).
    const expectedRaw = step.expectedUpdatedAt !== undefined
        ? resolveBinding(step.expectedUpdatedAt, ctx, scope)
        : null;
    const expectedUpdatedAt = typeof expectedRaw === 'string' && expectedRaw ? expectedRaw : null;

    const { changes } = await writeRecord(app, model, table, values, {
        viewer: writeViewer(ctx), recordId, expectedUpdatedAt, source: ctx.writeSource,
    });
    if (!changes) {
        // With a token, "no rows" most often means somebody else got there
        // first — say so, because "not found" would send the person looking
        // for a row that is right in front of them.
        if (expectedUpdatedAt) {
            return { ok: false, error: 'This record was changed by someone else — refresh and try again.', code: 'record_conflict' };
        }
        // 0 rows changed = the row is missing OR outside the viewer's scope; a
        // uniform "not found" so we never reveal which.
        return { ok: false, error: 'Record not found' };
    }
    return { ok: true, result: { id: recordId, updated: true, changes } };
}

async function deleteRecord(app, model, step, ctx) {
    const table = findTable(model, step.tableId);
    if (!table) return { ok: false, error: 'Table not found' };
    if (datatableSource.isDatatableBacked(table)) return deleteDatatableRecord(app, table, step, ctx);

    const scope = buildServerScope(ctx);
    const recordId = coerceRecordId(resolveBinding(step.recordId, ctx, scope));
    if (!recordId) return { ok: false, error: 'Record not found' };

    const { changes } = await eraseRecord(app, model, table, recordId, { viewer: writeViewer(ctx), source: ctx.writeSource });
    if (!changes) return { ok: false, error: 'Record not found' };
    return { ok: true, result: { id: recordId, deleted: true, changes } };
}

// ── Record writes on a DATATABLE-backed table ───────────────────────
//
// The same three steps as above, but on a different storage. What differs:
//
//   THE RIGHTS are already decided. `datatableSource.resolveDatatableWrite` supplies
//   the grade (MIN of the viewer, the app owner, the app role and the mode), has already
//   refused `mode:'read'`, and has already queried both `access` blocks for THIS
//   action. No permission decision falls here any more; that is precisely why it
//   stands there and not here.
//
//   THE STORAGE is `datatableDbStore` on the scope key, never `studioAppDbStore`: the
//   latter is per app and per owner and does not know these rows. The quotas are those of
//   the datatable TENANT (`assertDatatableQuota`), not the per-app quota. The rows count
//   towards the organisation in which they live, not towards the app that shows them.
//
//   THE DIALECT comes from the resolution (`pg`) and is used everywhere. The App Studio
//   engine flag may say 'sqlite' on the same server; a compile under the wrong dialect is
//   not a crash but silently different SQL.

/**
 * Every refusal of the rights layer carries `safe:true`, the same flag the read path
 * uses (`appStudio/readError.js`), and comes back as a step error WITH the message in it.
 * Without that translation the dispatcher would collapse a 422 or a 503 into "Step failed",
 * and then it would say "something went wrong" where "this table is linked read-only" belongs.
 *
 * Everything without the flag passes UNTOUCHED to the dispatcher, which already knows
 * AccessError (403), CompileError (422) and the quota form (409).
 */
function sourceRefusal(e) {
    if (!e || e.safe !== true) return null;
    return { ok: false, error: e.message, code: 'datatable_source' };
}

/**
 * A row write to a Solution stage's reference table (queryCompiler
 * RowsLockedError): the rows are the release's. Answered as a step failure
 * that keeps its code, so the app can say "change it in Dev and deploy"
 * instead of the dispatcher's generic "Step failed". The record API and the
 * other choke-point callers get the error itself (status 409, code
 * `managed_part`) and answer it as their own 409.
 */
function managedRefusal(e) {
    if (!(e instanceof queryCompiler.RowsLockedError)) return null;
    return { ok: false, error: e.message, code: 'managed_part' };
}

/**
 * The context in which `datatableSource` expects a viewer: the same shape that
 * dataReadRunner passes along, so that reading and writing share one decision.
 * `writeViewer` fills in the role when the route only sent `{id}`.
 */
function sourceCtx(app, ctx) {
    return { app, viewerId: ctx.viewerId ?? null, role: ctx.role ?? null, viewer: writeViewer(ctx) };
}

/** De datatabel-store, lui gerequired zoals overal op dit pad (pg-pool). */
function dtStore() {
    return require('../../stores/datatableDbStore');
}

/**
 * The rights decision, from a `viewer` alone: the shape the nodes receive. `sourceCtx` above
 * does the same from a step ctx; both end in the same `resolveDatatableWrite`, so that the route
 * and the step cannot each come up with their own answer.
 * @param {'delete' | 'create' | 'update'} action
 */
function resolveWrite(app, table, viewer, action) {
    const v = (viewer && typeof viewer === 'object') ? viewer : {};
    return datatableSource.resolveDatatableWrite(
        { app, viewerId: v.id ?? null, role: v.role ?? null, viewer: v }, table, action,
    );
}

/**
 * Put N rows into the datatable. One row goes through `exec`, more through `batch`:
 * the same all-or-nothing promise as `writeRecordBatch` on the own storage.
 *
 * The quota is that of the TENANT (`assertDatatableQuota`), not the per-app quota:
 * the rows count towards the organisation in which they live. That is the same check that
 * routes/datatables.js and the automation runner run, so that an app is not the one path
 * along which a full organisation nevertheless keeps growing.
 */
async function datatableInsert(bound, rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return [];
    // A locked reference table refuses before the quota is read: "the rows
    // are the release's" is the answer, not "the table is full".
    queryCompiler.assertRowsWritable(bound.tableMeta);
    const { assertDatatableQuota } = require('../../core/dataEngine/datatableLimits');
    await assertDatatableQuota(bound.scope, { table: bound.datatable, addRows: list.length });

    // A datatable that mirrors an EXTERNAL SOURCE (core/dataEngine/sources):
    // every row goes FIRST to the source, and the copy follows from the answer. In one write
    // action where the source knows a batch (a file rewritten once), row by row where it does
    // not. A refusal is `safe`, so sourceRefusal passes status/code/sentence through as with
    // any other source refusal.
    if (isSourceMirror(bound)) {
        const out = await mirrorWrites(bound).insertRows(mirrorCtx(bound), list);
        return out.inserted.map(r => r.id);
    }

    const { statements, ids } = compileInserts(bound.tableMeta, list, {
        // The one who made the row is the VIEWER, not the app owner: that is the
        // honest audit field, and it is the column that `row_scope:'own'`
        // filters on. If we stamped the owner, a member would immediately no longer
        // see their own row.
        createdBy: bound.viewer.id ?? null,
        // The org of the TABLE, never that of the app: a personal table
        // has none, and stamping the app's org onto its rows is a lie the access filter
        // has to live with.
        orgId: bound.datatable.organizationId || null,
        dialect: bound.dialect,
    });
    if (statements.length === 1) {
        await dtStore().exec(bound.scopeKey, bound.scopeKey, statements[0].sql, statements[0].params);
    } else {
        await dtStore().batch(bound.scopeKey, bound.scopeKey, statements);
    }
    await bumpDatatable(bound, ids.length);
    return ids;
}

function isSourceMirror(bound) {
    return require('../../core/dataEngine/sources').isSourceMirror(bound?.datatable);
}

/** De write-through van de bron-soort van deze tabel. */
function mirrorWrites(bound) {
    return require('../../core/dataEngine/sources').writeThrough(bound.datatable);
}

function mirrorCtx(bound) {
    return mirrorWrites(bound).contextOf({
        table: bound.datatable, scope: bound.scope, scopeKey: bound.scopeKey,
        tableMeta: bound.tableMeta, grade: bound.grade, viewerId: bound.viewer?.id ?? null,
    });
}

/**
 * Eén rij in de datatabel wijzigen → het aantal geraakte rijen.
 * @param {string} recordId
 * @param {string | null} [expectedUpdatedAt]
 */
async function datatableUpdate(bound, recordId, values, expectedUpdatedAt = null) {
    if (isSourceMirror(bound)) {
        const r = await mirrorWrites(bound).updateRow(mirrorCtx(bound), String(recordId), values, { expectedUpdatedAt });
        return r.changes;
    }
    const accessFilter = rlsGateway.compileAccessFilter(
        bound.tableMeta, bound.grade, bound.viewer, 'update', { dialect: bound.dialect });
    const { sql, params } = queryCompiler.compileUpdate(bound.tableMeta, recordId, values, accessFilter, {
        expectedUpdatedAt, dialect: bound.dialect,
    });
    const res = await dtStore().exec(bound.scopeKey, bound.scopeKey, sql, params);
    const changes = Number(res && res.changes) || 0;
    // Delta 0: an update does not change the row count, but it does change the data version
    // that the cache and a live knowledge source watch.
    if (changes) await bumpDatatable(bound, 0);
    return changes;
}

/**
 * Eén rij uit de datatabel verwijderen → het aantal geraakte rijen.
 * @param {string} recordId
 */
async function datatableDelete(bound, recordId) {
    if (isSourceMirror(bound)) {
        const r = await mirrorWrites(bound).deleteRow(mirrorCtx(bound), String(recordId));
        return r.changes;
    }
    const accessFilter = rlsGateway.compileAccessFilter(
        bound.tableMeta, bound.grade, bound.viewer, 'delete', { dialect: bound.dialect });
    const { sql, params } = queryCompiler.compileDelete(
        bound.tableMeta, recordId, accessFilter, { dialect: bound.dialect });
    const res = await dtStore().exec(bound.scopeKey, bound.scopeKey, sql, params);
    const changes = Number(res && res.changes) || 0;
    // `0 - changes`, niet `-changes`: met changes === 0 levert de unaire vorm
    // -0 op, en dat haalt de store als negatieve nul binnen.
    if (changes) await bumpDatatable(bound, 0 - changes);
    return changes;
}

/**
 * The datatable branch of `writeRecord`: create when recordId is empty, otherwise an
 * update. Answers in exactly the same shape as the own-storage branch, so that no single
 * caller knows which of the two it hit.
 * @param {AppRef} app
 * @param {import('./shared').DataTable} table
 * @param {Record<string, any>} values
 * @param {{ viewer?: any, recordId?: string | null, expectedUpdatedAt?: string | null }} [opts]
 */
async function writeDatatableRecord(app, table, values, { viewer, recordId, expectedUpdatedAt = null } = {}) {
    const creating = recordId === undefined || recordId === null;
    const bound = await resolveWrite(app, table, viewer, creating ? 'create' : 'update');
    if (creating) {
        const [id] = await datatableInsert(bound, [values]);
        return { id, created: true };
    }
    const changes = await datatableUpdate(bound, recordId, values, expectedUpdatedAt);
    return { id: recordId, updated: changes > 0, changes };
}

async function createDatatableRecord(app, table, step, ctx) {
    let bound;
    try {
        bound = await datatableSource.resolveDatatableWrite(sourceCtx(app, ctx), table, 'create');
    } catch (e) { const r = sourceRefusal(e); if (r) return r; throw e; }

    const scope = buildServerScope(ctx);
    const values = withFieldRules(table, resolveValues(step.values, ctx, scope), writeViewer(ctx), null);
    let id;
    try {
        [id] = await datatableInsert(bound, [values]);
    } catch (e) { const r = managedRefusal(e); if (r) return r; throw e; }
    return { ok: true, result: { id, created: true } };
}

async function updateDatatableRecord(app, table, step, ctx) {
    const scope = buildServerScope(ctx);
    const recordId = coerceRecordId(resolveBinding(step.recordId, ctx, scope));
    if (!recordId) return { ok: false, error: 'Record not found' };

    let bound;
    try {
        bound = await datatableSource.resolveDatatableWrite(sourceCtx(app, ctx), table, 'update');
    } catch (e) { const r = sourceRefusal(e); if (r) return r; throw e; }

    const values = withFieldRules(table, resolveValues(step.values, ctx, scope), writeViewer(ctx), recordId);
    // Optioneel compare-and-set, identiek aan de eigen-opslag-tak.
    const expectedRaw = step.expectedUpdatedAt !== undefined
        ? resolveBinding(step.expectedUpdatedAt, ctx, scope)
        : null;
    const expectedUpdatedAt = typeof expectedRaw === 'string' && expectedRaw ? expectedRaw : null;

    let changes;
    try {
        changes = await datatableUpdate(bound, recordId, values, expectedUpdatedAt);
    } catch (e) { const r = managedRefusal(e); if (r) return r; throw e; }
    if (!changes) {
        if (expectedUpdatedAt) {
            return { ok: false, error: 'This record was changed by someone else — refresh and try again.', code: 'record_conflict' };
        }
        // 0 rows = the row does not exist OR falls outside the viewer's scope;
        // one uniform answer, so the existence of a row never leaks.
        return { ok: false, error: 'Record not found' };
    }
    return { ok: true, result: { id: recordId, updated: true, changes } };
}

async function deleteDatatableRecord(app, table, step, ctx) {
    const scope = buildServerScope(ctx);
    const recordId = coerceRecordId(resolveBinding(step.recordId, ctx, scope));
    if (!recordId) return { ok: false, error: 'Record not found' };

    let bound;
    try {
        bound = await datatableSource.resolveDatatableWrite(sourceCtx(app, ctx), table, 'delete');
    } catch (e) { const r = sourceRefusal(e); if (r) return r; throw e; }

    let changes;
    try {
        changes = await datatableDelete(bound, recordId);
    } catch (e) { const r = managedRefusal(e); if (r) return r; throw e; }
    if (!changes) return { ok: false, error: 'Record not found' };
    return { ok: true, result: { id: recordId, deleted: true, changes } };
}

module.exports = {
    writeRecord,
    writeRecordBatch,
    eraseRecord,
    createRecord,
    updateRecord,
    deleteRecord,
    // For the filter-scoped writes (bulkRecords.mts, writeTarget.mts, writeToRows.mts,
    // replaceRecords.mts), which require this module and never the other way round.
    compileInserts,
    deriveCreates,
    resolveWrite,
    dtStore,
    bumpVersion,
    bumpCount,
    bumpDatatable,
    isSourceMirror,
    mirrorWrites,
    mirrorCtx,
    sourceRefusal,
    managedRefusal,
};

/**
 * @typedef {{ id: string, userId: string, organizationId?: string | null }} AppRef
 * @typedef {{ kind?: string, tableId?: string, values?: Record<string, import('./shared').Binding>, recordId?: import('./shared').Binding,
 *   expectedUpdatedAt?: import('./shared').Binding }} RecordStep
 * @typedef {Awaited<ReturnType<typeof datatableSource.resolveDatatableWrite>>} Bound  a resolved datatable write
 */
