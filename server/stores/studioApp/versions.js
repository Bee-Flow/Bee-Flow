// @typecheck
/**
 * stores/studioApp/versions.js — the publish-version history: the single
 * writer of snapshot rows (with its prune), the listing, one snapshot, and
 * restoring one over the working definition.
 */

const crypto = require('crypto');
const { dep } = require('./deps');
const { initDB } = require('./schema');
const { guardOf } = require('./shared');
const { syncVisualFiles } = require('../studioAppCode/visualRevision.mts');
const { mapAppRow, mapVersionMetaRow, mapVersionRow } = require('./rowMappers');

const { getOne, getAll, withTransaction } = dep('db');
const { rollback } = require('../../utils/txRollback');
const { classifyVersionSummary, PUBLISHED_SUMMARY, BEFORE_RESTORE_PREFIX, RESTORED_PREFIX } = require('./versionKinds.mts');

// Checkpoints kept per app by default (STUDIO_APP_MAX_VERSIONS; the oldest pruned beyond it).
// Publications have their own lane and their own cap.
const MAX_VERSIONS_PER_APP = 200;
// Publications kept per app (STUDIO_APP_PUBLISHED_VERSIONS, 0 = every one); the newest always stays.
const PUBLISHED_VERSIONS_DEFAULT = 100;

/** The publications an app keeps: STUDIO_APP_PUBLISHED_VERSIONS (default 100, 0 = every one). */
function publishedVersionsMax() {
    const { envInt } = require('../../utils/envNumber.mts');
    return envInt('STUDIO_APP_PUBLISHED_VERSIONS', PUBLISHED_VERSIONS_DEFAULT, { min: 0 });
}

/** The checkpoints an app keeps: STUDIO_APP_MAX_VERSIONS (default 200, 0 = every one). Read on every write. */
function checkpointVersionsMax() {
    const { envInt } = require('../../utils/envNumber.mts');
    return envInt('STUDIO_APP_MAX_VERSIONS', MAX_VERSIONS_PER_APP, { min: 0 });
}

// ── Publish-version history ─────────────────────────────────────────

/**
 * Insert one immutable definition snapshot into studio_app_versions and prune
 * its lane back to the lane's cap (checkpoints: STUDIO_APP_MAX_VERSIONS,
 * publications: STUDIO_APP_PUBLISHED_VERSIONS). THE single writer of version
 * rows: the publish path (summary 'Published') and the AI builder's plan/phase
 * checkpoints ('AI checkpoint — …') both go through here, so the prune rule
 * lives in exactly one place.
 *
 * Runs on the caller's `client` when supplied (the publish path passes its own
 * so the snapshot is atomic with the freeze); otherwise opens a short private
 * transaction. Returns the new version id.
 *
 * `skipIfSameAsNewest`: when the app's newest row already holds this exact
 * definition (jsonb equality, so key order does not matter), write nothing and
 * return null. The AI builder's end-of-turn row uses it, so a turn never adds
 * a row identical to the one before it.
 *
 * @param {object|string} definition Definition object (JSON-stringified here)
 *   or an already-serialized JSON string (the publish path's frozen payload).
 * @param {string} [summary]
 */
async function createVersionSnapshot(appId, ownerId, definition, summary = 'Checkpoint', { client = null, skipIfSameAsNewest = false } = {}) {
    // A publication goes in the published lane, everything else in the checkpoint lane.
    /** @type {'published'|'checkpoint'} */
    const lane = summary === PUBLISHED_SUMMARY ? 'published' : 'checkpoint';
    const row = { appId, ownerId, definition, summary, skipIfSameAsNewest, lane };
    if (client) return writeVersionSnapshot(client, row);
    await initDB();
    return withTransaction(async own => {
        // An assistant checkpoint must retain its sources before cleanup
        // computes the next set of unreferenced revisions.
        await own.query('SELECT id FROM studio_apps WHERE id = $1 FOR UPDATE', [appId]);
        return writeVersionSnapshot(own, row);
    });
}

/**
 * @param {{ query: (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }} client
 * @param {{ appId: string, ownerId: string, definition: object|string, summary: string, skipIfSameAsNewest: boolean, lane: 'published'|'checkpoint' }} row
 */
async function writeVersionSnapshot(client, { appId, ownerId, definition, summary, skipIfSameAsNewest, lane }) {
    const versionId = crypto.randomUUID();
    const defPayload = typeof definition === 'string' ? definition : JSON.stringify(definition ?? {});
    if (skipIfSameAsNewest) {
        // Against the newest row of the same person: the history lists only their rows
        // (listVersions), so a row someone else wrote cannot stand in for this one.
        const newest = await client.query(
            `SELECT $2::jsonb = definition AS same FROM studio_app_versions
             WHERE app_id = $1 AND user_id = $3 ORDER BY created_at DESC, id LIMIT 1`,
            [appId, defPayload, ownerId]
        );
        if (newest.rows.length > 0 && newest.rows[0].same === true) return null;
    }
    // The stamp is written here, not left to the column default: NOW() is the transaction's start,
    // so the two rows of a restore would tie and the random id would pick which one shows on top.
    // Strictly after the app's newest row, so the history and skipIfSameAsNewest see the write order.
    await client.query(
        `INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, lane, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, GREATEST(clock_timestamp(),
             (SELECT max(created_at) + interval '1 millisecond' FROM studio_app_versions WHERE app_id = $2)))`,
        [versionId, appId, ownerId, defPayload, summary, lane]
    );
    // Prune the oldest snapshots of this row's lane beyond its cap; the other lane is not touched.
    const all = await client.query(
        `SELECT id FROM studio_app_versions WHERE app_id = $1 AND lane = $2 ORDER BY created_at DESC, id`,
        [appId, lane]
    );
    const pruned = prunedVersionIds(all.rows, lane === 'published' ? publishedVersionsMax() : checkpointVersionsMax());
    if (pruned.length > 0) {
        await client.query(
            `DELETE FROM studio_app_versions WHERE id = ANY($1::text[])`,
            [pruned]
        );
    }
    return versionId;
}

/**
 * The rows of one lane past its cap, newest first in `rows`; a cap of 0 keeps every row. The
 * newest row of a lane is always kept, so the newest publication stays: the check before
 * publication compares the next one with the data model and report stamped on it
 * (stores/studioApp/goLiveReports.mts). Checkpoints sit in their own lane and never push a
 * publication out.
 * @param {Array<Record<string, unknown>>} rows
 * @param {number} cap
 * @returns {string[]}
 */
function prunedVersionIds(rows, cap) {
    if (!cap) return [];
    return rows.slice(Math.max(1, cap)).map((r) => String(r.id));
}

/**
 * Version history for an app — meta only, no definition payloads. Each entry also says what
 * kind it is and who made it (./versionKinds.mts), so the editor can name it in the person's
 * language instead of showing the stored summary or the row id.
 */
async function listVersions(appId, ownerId) {
    await initDB();
    return listVersionsOn({ getAll }, appId, ownerId);
}

/**
 * The listing itself, on the database `db` it is given (a test runs it without the schema init).
 * @param {{ getAll: (sql: string, params: unknown[]) => Promise<Array<Record<string, unknown>>> }} db
 * @param {string} appId
 * @param {string} ownerId
 */
async function listVersionsOn(db, appId, ownerId) {
    const rows = await db.getAll(
        `SELECT id, app_id, summary, lane, created_at FROM studio_app_versions
         WHERE app_id = $1 AND user_id = $2
         ORDER BY created_at DESC, id`,
        [appId, ownerId]
    );
    return rows.map((r) => {
        const meta = mapVersionMetaRow(r);
        return { ...meta, ...classifyVersionSummary(meta.summary, meta.lane) };
    });
}

/** One snapshot with its full definition, scoped to the app AND its owner. */
async function getVersion(appId, versionId, ownerId) {
    await initDB();
    const r = await getOne(
        `SELECT * FROM studio_app_versions WHERE id = $1 AND app_id = $2 AND user_id = $3`,
        [versionId, appId, ownerId]
    );
    return r ? mapVersionRow(r) : null;
}

/**
 * Copy a snapshot's definition back over the working definition (bumping
 * definition_version so open editors' CAS saves conflict instead of silently
 * clobbering the restore). Returns the updated app row, or null when the
 * version/app doesn't exist or isn't owned by ownerId.
 *
 * The history says "restoring creates a new version, nothing is lost", so in the same
 * transaction it writes two checkpoint rows: the draft as it stood (`Before restoring <id>`,
 * skipped when the newest row already holds it) and the result (`Restored from <id>`), which
 * the history lists at the top straight away.
 */
async function restoreVersion(io, appId, versionId, ownerId, { managedWrite = null, expectedVersion = undefined } = {}) {
    await io.ready();
    return io.db.withTransaction(async (client) => {
        const app = await client.query(
            `SELECT project_id, definition, definition_version FROM studio_apps WHERE id = $1 AND user_id = $2 FOR UPDATE`,
            [appId, ownerId]
        );
        if (app.rows.length === 0) {
            return rollback(null);
        }
        if (expectedVersion !== undefined && expectedVersion !== Number(app.rows[0].definition_version)) {
            return rollback({ refused: 'definition_changed' });
        }
        const v = await client.query(
            `SELECT definition FROM studio_app_versions WHERE id = $1 AND app_id = $2 AND user_id = $3 FOR SHARE`,
            [versionId, appId, ownerId]
        );
        if (v.rows.length === 0) return rollback(null);
        await guardOf(io).assertManagedWrite({
            kind: 'app', projectId: app.rows[0].project_id ?? null, changedKeys: ['definition'], managedWrite, client,
        });
        const payload = jsonPayload(v.rows[0].definition);
        const previous = jsonPayload(app.rows[0].definition);
        const revision = { appId, userId: ownerId, origin: /** @type {const} */ ('person'), restore: true };
        if (!await syncVisualFiles(client, revision, JSON.parse(previous), JSON.parse(payload))) {
            return rollback({ refused: 'project_changed' });
        }
        const lane = 'checkpoint';
        await writeVersionSnapshot(client, {
            appId, ownerId, definition: previous, summary: `${BEFORE_RESTORE_PREFIX}${versionId}`, skipIfSameAsNewest: true, lane,
        });
        const upd = await client.query(
            `UPDATE studio_apps SET definition = $1::jsonb, definition_version = definition_version + 1, updated_at = NOW()
             WHERE id = $2 AND user_id = $3 RETURNING *`,
            [payload, appId, ownerId]
        );
        if (upd.rows.length === 0) {
            return rollback(null);
        }
        await writeVersionSnapshot(client, {
            appId, ownerId, definition: payload, summary: `${RESTORED_PREFIX}${versionId}`, skipIfSameAsNewest: false, lane,
        });
        return mapAppRow(upd.rows[0]);
    });
}

/** A jsonb value as the JSON text a snapshot stores (the driver may hand it back parsed or as text). */
function jsonPayload(value) {
    return typeof value === 'string' ? value : JSON.stringify(value ?? {});
}

module.exports = { MAX_VERSIONS_PER_APP, checkpointVersionsMax, publishedVersionsMax, prunedVersionIds, createVersionSnapshot, listVersions, listVersionsOn, getVersion, restoreVersion };
