// @typecheck
/**
 * stores/studioApp/deleteApp.js — deleting an app together with the data it
 * holds (per-app database, attachments, app-scoped rows).
 */

const { dep } = require('./deps');
const { guardOf, inTx } = require('./shared');
const { mapAppRow } = require('./rowMappers');
const { storeError } = require('../lib/storeError');
const { attachmentObjectName } = require('../../utils/studioAttachmentObject.mts');

const log = dep('log');

/** The app's Postgres schema, quoted (stores/studioAppDbStore.js names it 'app_' + id). */
const appSchemaIdent = (/** @type {string} */ id) => '"' + ('app_' + id).replace(/"/g, '""') + '"';

/** Drop what the engine cached about a deleted app (ownership, size); a failure is only logged. */
async function forgetCachedState(/** @type {string} */ id) {
    try {
        const dbStore = dep('studioAppDbStore')();
        if (typeof dbStore.invalidate === 'function') await dbStore.invalidate(id);
    } catch (e) {
        log.warn(`[StudioAppStore] delete ${id}: cached engine state not dropped: ${/** @type {Error} */ (e).message}`);
    }
}

/** Is this app's data in the separate app database (studio_apps.data_database, stores/appDataDb.mts)? */
const inAppDatabase = (/** @type {{ engine?: string, data_database?: string } | null | undefined} */ row) =>
    Boolean(row && row.engine === 'pg' && row.data_database === 'app');

const appDatabaseUnavailable = () => storeError(503, 'app_database_unavailable',
    'The data of this app is in the separate app database, which this server cannot reach now. Nothing was deleted; try again later.');

/**
 * Refuse, before anything is deleted, the delete of an app whose data is in the app database while
 * this server has none (STUDIO_APP_DATABASE_URL not set) or it does not answer: the row is the only
 * way to find that data, so it may not go first.
 * @param {{ engine?: string, data_database?: string }} row
 */
async function assertAppDatabaseReachable(row) {
    if (!inAppDatabase(row)) return;
    const appData = dep('appDataDb')();
    if (!appData.appDataPool() || !(await appData.appDatabaseReachable())) throw appDatabaseUnavailable();
}

/**
 * Step 3, for an app whose data is in the app database: its schema goes there, inside the core
 * transaction that holds the row and before the row goes. A failure throws (503), the core
 * transaction rolls back, and the row stays, so the delete can be tried again; a schema without a
 * row would never be found again.
 * @param {string} id
 */
async function dropInAppDatabase(id) {
    const appData = dep('appDataDb')();
    if (!appData.appDataPool()) throw appDatabaseUnavailable();
    try {
        await appData.runAppData(`DROP SCHEMA IF EXISTS ${appSchemaIdent(id)} CASCADE`);
    } catch (e) {
        log.error(`[StudioAppStore] delete ${id}: purge in the app database FAILED, the app stays: ${/** @type {Error} */ (e).message}`);
        throw appDatabaseUnavailable();
    }
}

/**
 * The test twin of app `id`, deleted the way an app is (its owner is 'twin:<id>'). A failure is
 * logged: the twin's row still goes with the app, and only its schema would stay behind.
 * @param {Parameters<typeof deleteStudioApp>[0]} io
 * @param {string} id
 */
async function deleteTwinOf(io, id) {
    try {
        // Every one: before the unique index, two first runs at once could make two.
        const twins = await io.db.getAll(`SELECT id FROM studio_apps WHERE twin_of = $1`, [id]);
        for (const twin of twins || []) await deleteStudioApp(io, twin.id, `twin:${id}`);
    } catch (e) {
        log.error(`[StudioAppStore] delete ${id}: its test copy was not deleted: ${/** @type {Error} */ (e).message}`);
    }
}

/**
 * Delete an app AND the data it holds.
 *
 * The Postgres rows were never the whole app: its records live in a per-app
 * database (a RustFS blob under the sqlite engine, a Postgres schema under the
 * pg one, plus the blob an app that moved from the one to the other left
 * behind) and every uploaded file is an object in RustFS with a ledger row.
 * Deleting only the studio_apps row left all of that behind — customer e-mail
 * bodies, invoice PDFs and ID scans surviving a deletion the owner was told had
 * happened, unreachable and unforgettable. That is a GDPR erasure failure, not
 * a storage-cost footnote.
 *
 * The purge runs BEFORE the row goes (the row is how we find the data) and is
 * best-effort per artifact: a RustFS hiccup must not leave an app that cannot
 * be deleted at all, so failures are logged loudly and the deletion proceeds.
 * The one exception is an app whose data is in the separate app database
 * (stores/appDataDb.mts): there the row goes only after the schema did, and a
 * delete the app database cannot take is refused with 503 (nothing deleted when
 * that is known up front, the row kept when the drop itself fails).
 */
/**
 * The app's report records in the config store (stores/studioReportState.mts): who opted out of its
 * mailed reports, the state of its threshold triggers, when a report last went out. A failure is
 * logged: the app is gone either way.
 * @param {string} id
 */
async function forgetReports(id) {
    try {
        await dep('reportState')().forgetAppReports(id);
    } catch (e) {
        log.warn(`[StudioAppStore] delete ${id}: its report records were not removed: ${/** @type {Error} */ (e).message}`);
    }
}

async function deleteStudioApp(io, id, ownerId, { managedWrite = null } = {}) {
    await io.ready();
    const r = await io.db.getOne(`SELECT * FROM studio_apps WHERE id = $1 AND user_id = $2`, [id, ownerId]);
    if (!r) return null;
    // An app of a Solution stage is retired by a deploy, never deleted by hand.
    await guardOf(io).assertManagedWrite({ kind: 'app', projectId: r.project_id ?? null, changedKeys: ['delete'], managedWrite });
    await assertAppDatabaseReachable(r);

    // 0. The app's test twin (appStudio/goLive/twin.mts) goes first, as an app of its own: its
    //    schema, its files and its rows. The row would go with the app (twin_of ON DELETE CASCADE),
    //    its schema would not.
    await deleteTwinOf(io, id);

    // 1. The per-app database, through the engine facade (sqlite: local handle
    //    + RustFS blob + metadata; pg: DROP SCHEMA CASCADE).
    try {
        await dep('studioAppDbStore')().reset(ownerId, id);
    } catch (e) {
        log.error(`[StudioAppStore] delete ${id}: per-app database purge FAILED: ${/** @type {Error} */ (e).message}`);
    }

    // 1b. The app's SQLite file. The sqlite engine's reset removed it already; the Postgres
    //     engine drops a schema and knows nothing of the file an app left behind when the
    //     server moved it (kept then as a backup). Deleting a key that is not there is not an error.
    try {
        const storageStore = dep('storageStore')();
        if (storageStore.isAvailable()) await storageStore.deleteFile(storageStore.buildStudioAppKey(ownerId, id));
    } catch (e) {
        log.error(`[StudioAppStore] delete ${id}: purge of the app's SQLite file FAILED: ${/** @type {Error} */ (e).message}`);
    }

    // 2. Attachment objects, including files already staged for retention cleanup.
    try {
        const storageStore = dep('storageStore')();
        const rows = await io.db.getAll(
            `SELECT id, sha256 FROM studio_app_attachments WHERE app_id = $1 AND owner_user_id = $2
             UNION ALL
             SELECT NULL AS id, sha256 FROM studio_app_retention_blobs WHERE app_id = $1 AND owner_user_id = $2`,
            [id, ownerId],
        );
        if (storageStore.isAvailable()) {
            // Delete each shared or transaction-specific object exactly once.
            for (const sha of new Set((rows || []).map((r) => attachmentObjectName(r.sha256, r.id)).filter(Boolean))) {
                try {
                    await storageStore.deleteFile(storageStore.buildStudioAppAttachmentKey(ownerId, id, sha));
                } catch (e) {
                    log.error(`[StudioAppStore] delete ${id}: attachment ${sha} purge failed: ${/** @type {Error} */ (e).message}`);
                }
            }
        }
        await io.db.run(`DELETE FROM studio_app_attachments WHERE app_id = $1`, [id]);
    } catch (e) {
        log.error(`[StudioAppStore] delete ${id}: attachment purge FAILED: ${/** @type {Error} */ (e).message}`);
    }

    // 3. The app's own Postgres rows. studio_app_data_meta / _datasets /
    //    _members / _connector_sync are app-scoped too.
    //    The guard runs again on the locked row: a filing into a stage or a
    //    deploy that landed during the purge refuses the row delete itself.
    //    The lock also waits for a move to Postgres that held the row during
    //    step 1 (the engine refused the purge then, the app was still on
    //    SQLite); the schema that move committed goes here, with the row.
    //    `SELECT *`: an older table has no `engine` column.
    //    An app whose data is in the separate app database: its schema goes
    //    there first (dropInAppDatabase), and the row only when that worked.
    await inTx(io, async (client) => {
        const cur = (await client.query(
            `SELECT * FROM studio_apps WHERE id = $1 AND user_id = $2 FOR UPDATE`, [id, ownerId],
        )).rows[0];
        if (!cur) return;
        await guardOf(io).assertManagedWrite({
            kind: 'app', projectId: cur.project_id ?? null, changedKeys: ['delete'], managedWrite, client,
        });
        if (inAppDatabase(cur)) await dropInAppDatabase(id);
        else if (cur.engine === 'pg') await client.query(`DROP SCHEMA IF EXISTS ${appSchemaIdent(id)} CASCADE`);
        await client.query(`DELETE FROM studio_apps WHERE id = $1 AND user_id = $2`, [id, ownerId]);
    });
    await forgetCachedState(id);
    // No FK on studio_app_versions — remove snapshots explicitly.
    await io.db.run(`DELETE FROM studio_app_versions WHERE app_id = $1`, [id]);
    // studio_app_dataset_cache is NOT app-scoped — it keys on dataset_id and
    // cascades from studio_app_datasets, which is deleted below. It was in this
    // list anyway, so every single app delete logged
    // `cleanup of studio_app_dataset_cache skipped: column "app_id" does not
    // exist` — a warning that was permanent, harmless and therefore training
    // everyone reading these logs to skim past the line that would one day say
    // something real.
    for (const table of ['studio_app_data_meta', 'studio_app_datasets',
        'studio_app_members', 'studio_app_connector_sync', 'studio_app_mail_file_imports', 'studio_app_mail_import_rows', 'studio_app_action_runs', 'studio_app_triggers', 'studio_app_record_events']) {
        try { await io.db.run(`DELETE FROM ${table} WHERE app_id = $1`, [id]); } catch (e) {
            // A table this deployment doesn't have yet is not a reason to fail
            // the delete; anything else is worth seeing.
            log.warn(`[StudioAppStore] delete ${id}: cleanup of ${table} skipped: ${/** @type {Error} */ (e).message}`);
        }
    }
    // 4. The app's report records in the config store.
    await forgetReports(id);
    return mapAppRow(r);
}

module.exports = { deleteStudioApp };
