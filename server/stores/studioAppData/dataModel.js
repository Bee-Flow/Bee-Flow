// @typecheck
/**
 * The data model of an App Studio app: optimistic (CAS) save with the schema
 * migration handed to the per-app engine, drift reconcile, and the additive
 * form a Solution stage takes. Data versions and row counts: rowCounts.js.
 */

const { getOne, getClient } = require('../../db');
const { deps } = require('./cycleDeps');
const { isPg } = require('../../utils/engineFlag');
const log = require('../../telemetry/log');
const { parseJSON } = require('../lib/json');
const { storeError } = require('../lib/managedParts');
const { initDB } = require('./schema');
const { mapMetaRow } = require('./rowMappers');
const { recountRows } = require('./rowCounts');
const { applyPlanned, previewAgainst } = require('./migrationPreview.mts');
const { additiveModel } = require('./additiveModel.mts');
const { restructuredTables, busyTables, tableBusyMessage } = require('./tableBusy.mts');
// db.withTransaction's runner over io.getClient, so a test hands in its own database.
const { prepareRuleSave } = require('../lib/businessRules/lifecycle.mts');
const { runTransaction, rollback } = require('../../utils/txRollback');
// The check before publication of a published app's model (modelSaveGate.js).
const { checkGoLive } = require('./modelSaveGate');
const { guardMigration, lockModelOwner } = require('./migrationGuard.mts');
const { afterCommit } = require('./dataModelAfterCommit.mts');
const { makeReconcile } = require('./reconcileModel.mts');

// The data-model contract (appStudio/dataModel) sits in the server's import
// cycle; the barrel hands it in through cycleDeps.
const planMigration = (...a) => deps.dataModel.planMigration(...a);
const validateDataModel = (...a) => deps.dataModel.validateDataModel(...a);
const emptyDataModel = (...a) => deps.dataModel.emptyDataModel(...a);
// A model a newer installation wrote (core/dataEngine/dataModel/modelVersion.mts).
const isDataModelNewer = (/** @type {unknown} */ m) => deps.dataModel.isDataModelNewer(m);
const dataModelNewerMessage = (/** @type {unknown} */ m) => deps.dataModel.dataModelNewerMessage(m);

// ── Data model (CAS + migration) ────────────────────────────────────

/**
 * The app's data model + versions/counts, scoped to the owner.
 * With { reconcile:true } a best-effort reconcileDataModel runs FIRST (drift
 * detection + row recount for the SQLite-ahead-of-Postgres window) — a
 * reconcile failure never breaks the read.
 */
async function getDataModel(appId, ownerId, { reconcile = false } = {}) {
    await initDB();
    if (reconcile) {
        try {
            await reconcileDataModel(appId, ownerId);
        } catch (e) {
            log.warn(`[StudioAppDataStore] reconcile failed for ${appId}: ${/** @type {Error} */ (e).message}`);
        }
    }
    // The data versions and row counts live in studio_app_table_stats (./rowCounts.js), one row
    // per table; the maps are put back together here so the returned shape stays the same.
    const r = await getOne(
        `SELECT m.app_id, m.owner_user_id, m.model, m.model_version, m.created_at, m.updated_at,
                COALESCE((SELECT jsonb_object_agg(s.table_key, s.data_version) FROM studio_app_table_stats s
                           WHERE s.app_id = m.app_id AND s.data_version > 0), '{}'::jsonb) AS data_versions,
                COALESCE((SELECT jsonb_object_agg(s.table_key, s.row_count) FROM studio_app_table_stats s
                           WHERE s.app_id = m.app_id AND s.row_count IS NOT NULL), '{}'::jsonb) AS row_counts
           FROM studio_app_data_meta m WHERE m.app_id = $1 AND m.owner_user_id = $2`,
        [appId, ownerId]
    );
    return r ? mapMetaRow(r) : null;
}

// The SQLite-ahead-of-Postgres window: detected, reported and recounted (./reconcileModel.mts).
const reconcileDataModel = makeReconcile((appId, ownerId) => getDataModel(appId, ownerId));

/**
 * Persist a new data model with optimistic concurrency, applying the schema
 * diff to the per-app SQLite database.
 *
 * Flow (SQLite-first, atomic): under a Postgres row lock we compute
 * migrationPlan(current, new) and apply it via studioAppDbStore.applyMigration
 * — one all-or-nothing SQLite transaction that ALSO stamps
 * PRAGMA user_version = the next model_version — BEFORE bumping the persisted
 * model + model_version. If the migration throws, nothing is persisted and the
 * SQLite schema (incl. the stamp) is unchanged (its txn rolled back), so old
 * model ↔ old schema stays consistent. The residual window — a Postgres COMMIT
 * failing AFTER a successful SQLite migration (schema ahead of model) — is
 * self-healing:
 *   • it is detectable as user_version > model_version;
 *     reconcileDataModel() reports it and recounts rows, and runs lazily via
 *     getDataModel(appId, ownerId, { reconcile:true }) on the read path;
 *   • retrying the save replays a plan whose statements are already applied —
 *     applyMigration executes it tolerantly (dataModel.applyPlanTolerantly
 *     skips exact already-applied signatures) and re-stamps user_version,
 *     which clears the drift.
 *
 * On an app of a Solution stage (stores/lib/managedParts.js) the model is
 * changed by a deploy only: without `opts.managedWrite` (an active
 * deployment of that stage) the save throws 409 managed_part. A stage's model
 * is ADDITIVE ONLY, whether or not the caller asks for it (`additiveOnly`,
 * see additiveModel below): the deploy applies it in its prepare phase,
 * outside the atomic commit, so the older release must keep working on it.
 *
 * `opts.convertTypes` (default false) converts a field whose type changed in
 * place when the pair is safe (core/dataEngine/dataModel/fieldConversion.mts);
 * `opts.onUnconvertible` 'refuse' (default) refuses the save when a value
 * cannot convert, 'clear' empties those values. Never on a stage: an additive
 * save or a capability lock converts nothing (a type change stays model-only).
 *
 * A model change the definition refers to rewrites it in the same commit (`io.rewriteDefinition`,
 * definitionRewrite.mts); the answer then adds `definitionVersion` and `definition` as stored.
 * Every save goes into the history in the same commit (`io.recordHistory`, `opts.history`: who, restored from).
 *
 * Returns:
 *   { ok:true, version, report }                           on success (report:
 *                                                          migrationPreview.buildMigrationReport)
 *   { ok:false, conversionRefused:true, conversions }      values cannot convert (refuse mode)
 *   { ok:false, conversionUnsupported:true, conversions }  convertTypes: a type change outside the
 *                                                          safe pairs (nothing saved)
 *   { ok:false, migrationFailed:true, failure }            a recompute/convert statement failed
 *                                                          (fixed reason, never the DB's text)
 *   { ok:false, invalid:true, errors }                     model failed validation
 *   { ok:false, invalid:true, code:'data_model_newer', errors }  a newer installation wrote the
 *                                                          model (nothing read or written)
 *   { ok:false, conflict:true, currentVersion, model }     expectedVersion mismatch
 *   { ok:false, notFound:true }                            app not owned / missing
 * `opts.goLive` is what a person gives the check before publication with the save (acknowledged
 * keys and reasons); `false` skips the check (see appStudio/goLive/modelGate.mts).
 *
 * @param {Parameters<typeof makeDataModelSaver>[0] & { ready: () => Promise<unknown>, withAppData: NonNullable<DataModelIo['withAppData']> }} io
 * @param {string} appId
 * @param {string} ownerId
 * @param {DataModel} model
 * @param {{ expectedVersion?: number|null, activateBusinessRules?: boolean, managedWrite?: unknown, additiveOnly?: boolean, convertTypes?: boolean, onUnconvertible?: string, goLive?: unknown, history?: unknown, restore?: Array<{ pointId: string, tableId: string, fieldId?: string }>|null, modelAccess?: string|null }} [opts]
 * @returns {Promise<SaveDataModelResult>}
 */
async function saveDataModelIn(io, appId, ownerId, model, { expectedVersion = null, activateBusinessRules, managedWrite = null, additiveOnly = false, convertTypes = false, onUnconvertible = 'refuse', goLive, history = null, restore, modelAccess } = {}) {
    await io.ready();
    // A model a newer installation wrote is refused before anything is read or written, whichever
    // path it came in by (save, import, template, Solution): core/dataEngine/dataModel/modelVersion.mts.
    if (isDataModelNewer(model)) return { ok: false, invalid: true, code: deps.dataModel.DATA_MODEL_NEWER, errors: [dataModelNewerMessage(model)] };
    // Every save stores index references by field id and without the ones whose field is gone
    // (core/dataEngine/dataModel/indexRefs.mts), whichever path the model came in by.
    model = deps.dataModel.canonicalizeIndexRefs(model).model;
    model = deps.dataModel.withNeededVersion?.(model) ?? model; // the version its words need
    const { errors } = validateDataModel(model);
    if (errors.length) return { ok: false, invalid: true, errors };

    let saved;
    try {
        // App data in a database of its own: the migration runs in a transaction there that commits just ahead
        // of this one (appDataDb.mts withAppDataTransaction), which lifts the idle limit of both clients.
        saved = await runTransaction(await io.getClient(), (client) => io.withAppData((appClient) => saveDataModelTx(client, {
            io, appId, ownerId, model, expectedVersion, activateBusinessRules, managedWrite, additiveOnly, convertTypes, onUnconvertible, goLive, history, restore, appClient, modelAccess,
        }), client));
    } catch (e) {
        const refusal = /** @type {{ saveResult?: import('./migrationPreview.mts').SaveRefusal }} */ (e).saveResult;
        if (refusal) return refusal;
        throw e;
    }
    if (!('nextVersion' in saved)) return saved;
    return afterCommit(io, appId, ownerId, saved);
}

/**
 * The parts of a saved model only the server writes: a new model table starts with the owner,
 * whatever access it came with (warehouse/modelAccess.mts), and each database source names the
 * host its saved connection points at, never one a client sent (warehouse/databasePin.mts).
 */
async function warehouseOwnParts(ownerId, currentModel, model) {
    const locked = deps.dataModel.warehouseLockNew?.(currentModel, model) ?? model;
    return (await deps.dataModel.warehousePinHosts?.(ownerId, locked)) ?? locked;
}

/** The model and version this save competes against, locked until commit. */
async function lockedModel(client, appId, ownerId) {
    const cur = await client.query(
        `SELECT owner_user_id, model, model_version FROM studio_app_data_meta WHERE app_id = $1 FOR UPDATE`,
        [appId]
    );

    let currentModel;
    /** @type {number} */
    let currentVersion;
    /** @type {boolean} */
    let metaExists;
    if (cur.rows.length > 0) {
        if (cur.rows[0].owner_user_id !== ownerId) return null;
        currentModel = parseJSON(cur.rows[0].model, emptyDataModel());
        currentVersion = parseInt(cur.rows[0].model_version) || 0;
        metaExists = true;
    } else {
        // No meta yet — the app itself must be owned before we create one.
        const owns = await client.query(
            `SELECT 1 FROM studio_apps WHERE id = $1 AND user_id = $2`, [appId, ownerId]
        );
        if (owns.rows.length === 0) return null;
        currentModel = emptyDataModel();
        currentVersion = 0;
        metaExists = false;
    }

    return { currentModel, currentVersion, metaExists };
}

/**
 * saveDataModelIn's transaction on `client`: a refusal that wrote nothing is
 * answered through `rollback(...)`, a refusal after the migration ran is
 * thrown (with `saveResult`), and a save answers what the post-commit steps need.
 */
async function saveDataModelTx(client, { io, appId, ownerId, model, expectedVersion, activateBusinessRules, managedWrite, additiveOnly, convertTypes, onUnconvertible, goLive, history, restore, appClient = null, modelAccess }) {
    const app = await lockModelOwner(client, appId, ownerId, io.isPg());
    const locked = await lockedModel(client, appId, ownerId);
    if (!locked) return rollback({ ok: false, notFound: true });
    const { currentModel, currentVersion, metaExists } = locked;

    // The app's stage, if any: only a deploy changes a stage's model.
    const lock = await (io.managedParts || require('../managedPartsDefault')).assertManagedWrite({
        kind: 'app', projectId: app.rows[0] ? app.rows[0].project_id ?? null : null,
        changedKeys: ['dataModel'], managedWrite, client,
    });

    if (expectedVersion != null && currentVersion !== expectedVersion) {
        return rollback({ ok: false, conflict: true, currentVersion, model: currentModel });
    }

    const prepared = prepareRuleSave(currentModel, model, {
        ownerId, twin: io.twin, actorId: goLive?.actorId, activate: activateBusinessRules, currentVersion, expectedVersion,
    });
    if ('error' in prepared) return rollback({ ok: false, invalid: true, code: 'business_rule_invalid', errors: [prepared.error] });
    model = await warehouseOwnParts(ownerId, currentModel, model);
    // A stage's model never loses a table or a column, whoever asks.
    const stage = additiveOnly || (lock.managed && lock.via === 'capability');
    if (stage) {
        const additive = additiveModel(currentModel, model);
        if (additive.invalid) return rollback({ ok: false, invalid: true, errors: additive.invalid });
        if (additive.refused.length) {
            throw storeError(409, 'app.data_model_not_additive',
                'This data model change is not additive: a stage only takes new tables, new optional columns and new indexes.',
                { statements: additive.refused.slice(0, 20) });
        }
        model = additive.model;
    }
    // Sign the target and revision before adding the activation time and actor.
    if (prepared.settings) {
        const { active, activeVersion } = prepared.settings;
        model = { ...model, businessRules: { active, activeVersion } };
    }
    // What the check keeps of an acknowledged save (reasons, audit) runs after the commit.
    // `restore`: the points a "Restore" save fills from; the check looks them up itself (modelGate.mts).
    const goLiveAfter = await checkGoLive({ appId, ownerId, currentModel, model, additiveOnly: stage, managed: !!lock.managed, goLive, restore: restore ?? null });

    if (prepared.settings) model = { ...model, businessRules: prepared.settings };

    // Apply the physical schema first. Under SQLITE the two stores are separate systems, so the DDL lands
    // first and targetVersion stamps PRAGMA user_version in the same SQLite
    // txn — the reconcile anchor for a PG COMMIT failing after this
    // succeeded (the documented split-brain window).
    //
    // Under POSTGRES the app's tables live in a schema inside THIS
    // database, and PG's DDL is transactional: passing our own client makes
    // the schema change and the model row ONE commit. Either both land or
    // neither does, so the drift window — and everything built to detect
    // and repair it — simply does not exist.
    //
    // With app data in a database of its own (STUDIO_APP_DATABASE_URL) the
    // schema change runs on `appClient`, whose transaction commits just
    // ahead of this one: only a failed COMMIT here leaves the schema one step
    // ahead, which the tolerant replay of the next save absorbs.
    const nextVersion = currentVersion + 1;
    const planned = planMigration(currentModel, model, stage ? {} : { convertTypes, onUnconvertible });
    // A table a running job or sync writes into is not restructured under it (tableBusy.mts).
    const busy = await busyTables(client, appId, currentModel, restructuredTables(planned.statements, currentModel));
    if (busy.length) throw storeError(409, 'table_busy', tableBusyMessage(busy), { tables: busy });
    // New warehouse words need the warehouse and Postgres; no table changes its layer (warehouse/saveGate.mts).
    // `modelAccess`: the one model table whose access the owner confirmed in its panel (warehouse/modelAccess.mts).
    const warehouse = await deps.dataModel.warehouseSaveRefusal?.({ appId, previous: currentModel, next: model, client, modelAccess });
    if (warehouse) throw storeError(warehouse.status, warehouse.code, warehouse.message, warehouse.details);
    // Row counts and restore points around the plan, in the transaction that runs it (migrationGuard.mts);
    // the points' records go into the core database on `client`.
    const migrator = appClient || client;
    // `clears`: the plan empties the values a type change cannot hold, so a restore point keeps them first.
    const guard = await guardMigration({
        client: migrator, core: client, appId, ownerId, currentModel, model, statements: planned.statements, nextVersion, isPg: io.isPg(), restore,
        clears: !stage && convertTypes && onUnconvertible === 'clear',
    }, io.guardMigration);
    const applied = await applyPlanned(io, { ownerId, appId, client: migrator, planned, nextVersion, refuseUnsupported: convertTypes && !stage, current: currentModel, next: model });
    // A refusal is thrown so the transaction rolls back what the migration already ran.
    if ('result' in applied) throw Object.assign(new Error('data model change refused'), { saveResult: applied.result });
    const guarded = guard ? await guard.after() : null;
    const payload = JSON.stringify(model ?? {});
    if (metaExists) {
        await client.query(
            `UPDATE studio_app_data_meta SET model = $1::jsonb, model_version = $2, updated_at = NOW()
             WHERE app_id = $3 AND owner_user_id = $4`,
            [payload, nextVersion, appId, ownerId]
        );
    } else {
        await client.query(
            `INSERT INTO studio_app_data_meta (app_id, owner_user_id, model, model_version)
             VALUES ($1, $2, $3::jsonb, $4)`,
            [appId, ownerId, payload, nextVersion]
        );
    }
    // Mirror the version onto studio_apps so an app-list read can tell an app has a data model without a join.
    await client.query(
        `UPDATE studio_apps SET data_model_version = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
        [nextVersion, appId, ownerId]
    );
    await deps.dataModel.warehouseAfterSave?.({ appId, previous: currentModel, next: model, client }); // sources' schedules, same commit
    if (io.recordHistory) await io.recordHistory(client, { appId, version: nextVersion, model, previousModel: currentModel, previousVersion: currentVersion, history }); // dataModelVersions.mts
    // A model change the definition refers to rewrites it in this same commit (definitionRewrite.mts).
    const rewritten = io.rewriteDefinition ? await io.rewriteDefinition(client, { appId, ownerId, previousModel: currentModel, model }) : null;
    return { planned, applied, nextVersion, model, rewritten, goLiveAfter, guarded, activateBusinessRules };
}

/**
 * The dry run of saveDataModel with the type conversions on: what it would do
 * to the rows (migrationPreview.previewAgainst), nothing written.
 * @param {string} appId
 * @param {string} ownerId
 * @param {Record<string, unknown>} model
 * @param {{ onUnconvertible?: 'refuse'|'clear' }} [opts]
 */
async function previewDataModelChange(appId, ownerId, model, opts = {}) {
    const meta = await getDataModel(appId, ownerId);
    return previewAgainst(appId, ownerId, model, meta, opts);
}

/**
 * saveDataModel over its collaborators: the store's own (db.js, the per-app
 * engine) for the app, a test's own for a pglite test of the lock.
 *
 * @param {{ getClient: () => Promise<any>, ready?: () => Promise<unknown>,
 *           twin?: boolean, applyMigration: Function, isPg: () => boolean, recountRows: import('./dataModelAfterCommit.mts').AfterCommitIo['recountRows'],
 *           bumpDataVersion?: (appId: string, tableKey: string, ownerId: string) => Promise<unknown>,
 *           managedParts?: { assertManagedWrite: Function }|null, forgetTimeZone?: (appId: string) => void,
 *           rewriteDefinition?: DataModelIo['rewriteDefinition'], recordHistory?: DataModelIo['recordHistory'],
 *           withAppData?: DataModelIo['withAppData'], guardMigration?: DataModelIo['guardMigration'] }} io
 */
function makeDataModelSaver(io) {
    const ctx = { ready: async () => {}, managedParts: null, ...io, withAppData: io.withAppData || ((fn) => fn(null)) };
    return {
        saveDataModel: (appId, ownerId, model, opts) => saveDataModelIn(ctx, appId, ownerId, model, opts),
    };
}

// The app's: wrapped rather than bound, so a test that replaces '../db' or
// './studioAppDbStore' before requiring this store is still honoured.
const { saveDataModel } = makeDataModelSaver({
    getClient: () => getClient(),
    ready: () => initDB(),
    applyMigration: (...a) => deps.studioAppDbStore.applyMigration(...a),
    withAppData: (fn, core) => (deps.studioAppDbStore.withAppDataTransaction ? deps.studioAppDbStore.withAppDataTransaction(fn, core) : fn(null)),
    isPg: () => isPg(),
    recountRows: (...a) => recountRows(...a),
    forgetTimeZone: (appId) => deps.studioAppDbStore.forgetTimeZone?.(appId),
    rewriteDefinition: require('./definitionRewrite.mts').makeDefinitionRewriter(
        (client, appId, ownerId, rewrite) => deps.studioAppStore.rewriteDefinitionWith(client, appId, ownerId, rewrite)),
    recordHistory: (client, entry) => require('./dataModelVersions.mts').recordModelVersion(client, entry),
});

module.exports = {
    getDataModel,
    saveDataModel,
    previewDataModelChange,
    makeDataModelSaver,
    additiveModel,
    reconcileDataModel,
};

/**
 * @typedef {{ id?: string, [key: string]: unknown }} DataModelField
 * @typedef {{ id?: string, key?: string, fields?: DataModelField[], [key: string]: unknown }} DataModelTable
 * @typedef {{ tables?: DataModelTable[], [key: string]: unknown }} DataModel
 */

/**
 * What saveDataModel answers (see saveDataModelIn).
 * @typedef {{ ok: boolean, version?: number, report?: import('./migrationPreview.mts').MigrationReport,
 *   invalid?: boolean, code?: string, errors?: string[], conflict?: boolean, currentVersion?: number, model?: DataModel,
 *   definitionVersion?: number, definition?: Record<string, unknown>,
 *   notFound?: boolean, conversionRefused?: boolean, conversionUnsupported?: boolean,
 *   conversions?: Array<import('./migrationPreview.mts').ConvertEntry | import('./migrationPreview.mts').UnsupportedEntry>,
 *   migrationFailed?: boolean, failure?: import('./migrationPreview.mts').MigrationFailure }} SaveDataModelResult
 */

/**
 * The collaborators saveDataModelIn works over.
 * @typedef {{
 *   getClient: () => Promise<import('pg').PoolClient>,
 *   twin?: boolean, ready?: () => Promise<unknown>,
 *   applyMigration: (ownerId: string, appId: string, plan: string[], opts: { targetVersion: number, client?: import('pg').PoolClient }) => Promise<unknown>,
 *   isPg: () => boolean,
 *   recountRows: typeof recountRows,
 *   managedParts?: ReturnType<typeof import('../lib/managedParts').makeManagedParts> | null, forgetTimeZone?: (appId: string) => void,
 *   rewriteDefinition?: (client: import('pg').PoolClient, saved: import('./definitionRewrite.mts').ModelSaved) => Promise<{ version: number, definition: Record<string, unknown> } | null>,
 *   recordHistory?: (client: import('pg').PoolClient, entry: import('./dataModelVersions.mts').RecordEntry) => Promise<void>,
 *   withAppData?: <T>(fn: (appClient: any) => Promise<T>, core?: { query: (sql: string) => Promise<unknown> }) => Promise<T>,
 *   guardMigration?: import('./migrationGuard.mts').GuardFn|null,
 * }} DataModelIo
 */
