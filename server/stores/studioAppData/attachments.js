// @typecheck
/**
 * The attachment ledger (owner-scoped), with scan/quarantine state and the
 * content-address reference count.
 */

const { run, getOne, getAll, withTransaction } = require('../../db');
const { buildUpdate } = require('../lib/sqlBuilder');
const { initDB } = require('./schema');
const { mapAttachmentRow } = require('./rowMappers');
const { newAttachmentId, attachmentObjectName } = require('../../utils/studioAttachmentObject.mts');

/** @param {import('pg').PoolClient} client @param {string} appId @param {string} ownerId @param {string} sha */
async function lockAttachmentBlob(client, appId, ownerId, sha) {
    // Object storage has its own timeouts. Its retries can outlast the
    // normal idle transaction limit, so keep the lock until I/O settles.
    await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [JSON.stringify(['studio-attachment', ownerId, appId, sha])]);
}

// ── Attachments ─────────────────────────────────────────────────────

/**
 * @param appId
 * @param ownerId
 * @param {{ recordId?: string | null, fieldKey?: string | null, mimeType?: string, sha256?: string, size?: number, scanned?: boolean, uploadedByVisitor?: string, uploadedByUser?: string | null, isolatedObject?: boolean }} [opts]
 * @param {() => Promise<unknown>} [publishBlob] Publishes clean bytes while holding the same SHA lock as retention.
 */
async function addAttachment(appId, ownerId, { recordId, fieldKey, mimeType, sha256, size, scanned = false, uploadedByVisitor, uploadedByUser, isolatedObject } = {}, publishBlob) {
    await initDB();
    if (!appId || !ownerId) throw new Error('appId and ownerId required');
    const id = newAttachmentId(isolatedObject);
    const sql = `INSERT INTO studio_app_attachments (id, app_id, owner_user_id, record_id, field_key, mime_type, sha256, size, scanned, uploaded_by_visitor, uploaded_by_user)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`;
    const params = [id, appId, ownerId, recordId || null, fieldKey || null,
        mimeType || 'application/octet-stream', sha256 || '', Number.isFinite(size) ? size : 0, scanned, uploadedByVisitor || null, uploadedByVisitor ? null : uploadedByUser || null];
    if (!sha256) {
        if (publishBlob) throw new Error('sha256 required when publishing attachment bytes');
        return mapAttachmentRow(await getOne(sql, params));
    }
    return withTransaction(async (client) => {
        await lockAttachmentBlob(client, appId, ownerId, attachmentObjectName(sha256, id));
        const { rows } = await client.query(sql, params);
        await publishBlob?.();
        return mapAttachmentRow(rows[0]);
    });
}

/**
 * @param appId
 * @param ownerId
 * @param {{ recordId?: string }} [opts]
 */
async function listAttachments(appId, ownerId, { recordId } = {}) {
    await initDB();
    if (recordId !== undefined) {
        const rows = await getAll(
            `SELECT * FROM studio_app_attachments WHERE app_id = $1 AND owner_user_id = $2 AND record_id = $3 ORDER BY created_at DESC`,
            [appId, ownerId, recordId]
        );
        return rows.map(mapAttachmentRow);
    }
    const rows = await getAll(
        `SELECT * FROM studio_app_attachments WHERE app_id = $1 AND owner_user_id = $2 ORDER BY created_at DESC`,
        [appId, ownerId]
    );
    return rows.map(mapAttachmentRow);
}

/**
 * @param {string} id
 * @param {string} appId
 * @param {string} ownerId
 * @param {string} [visitorId] A verified public viewer. The ledger identity stays private.
 * @param {string} [userId] The authenticated uploader, separate from a public visitor.
 */
async function getAttachment(id, appId, ownerId, visitorId, userId) {
    await initDB();
    const r = await getOne(
        `SELECT * FROM studio_app_attachments WHERE id = $1 AND app_id = $2 AND owner_user_id = $3`,
        [id, appId, ownerId]
    );
    if (!r) return null;
    const attachment = mapAttachmentRow(r);
    const pending = !attachment.recordId;
    return {
        ...attachment,
        ...(userId || visitorId ? { uploadRevision: r.bind_revision } : {}),
        ...(visitorId ? { isVisitorUpload: pending && r.uploaded_by_visitor === visitorId } : {}),
        ...(userId ? { isOwnUpload: pending && r.uploaded_by_user === userId } : {}),
    };
}

/**
 * Record data and the upload ledger can be in separate databases. Take a short
 * reservation before saving references. The counter covers overlapping writers.
 * The revision also detects a writer that starts AND finishes during a discard
 * check. Neither the app database nor a blob write runs under a core DB lock.
 * @param {string[]} ids
 * @param {string} appId
 * @param {string} ownerId
 */
async function reserveUploads(ids, appId, ownerId) {
    await initDB();
    if (!ids.length) return false;
    const rows = await getAll(
        `WITH matches AS (
            SELECT id FROM studio_app_attachments
            WHERE app_id = $1 AND owner_user_id = $2 AND id = ANY($3::text[])
              AND scanned AND NOT quarantined
            ORDER BY id FOR UPDATE
         )
         UPDATE studio_app_attachments SET active_binds = active_binds + 1, bind_revision = bind_revision + 1
         WHERE id IN (SELECT id FROM matches) AND app_id = $1 AND owner_user_id = $2
           AND (SELECT COUNT(*) FROM matches) = $4
         RETURNING id`,
        [appId, ownerId, ids, ids.length],
    );
    return rows.length === ids.length;
}

/**
 * @param {string[]} ids
 * @param {string} appId
 * @param {string} ownerId
 */
async function releaseUploads(ids, appId, ownerId) {
    await run(`UPDATE studio_app_attachments SET active_binds = active_binds - 1, bind_revision = bind_revision + 1
               WHERE app_id = $1 AND owner_user_id = $2 AND id = ANY($3::text[]) AND active_binds > 0`,
        [appId, ownerId, ids]);
}

/** Compare with the revision from BEFORE checking the app tables. A competing
 * writer either has to reserve a file which is gone, or makes this discard fail.
 * @param {string} id
 * @param {string} appId
 * @param {string} ownerId
 * @param {number} revision
 * @param {{userId?: string, visitorId?: string}} actor
 */
async function discardPendingUpload(id, appId, ownerId, revision, { userId, visitorId }) {
    if (!Number.isInteger(revision) || (!userId && !visitorId)) return false;
    await initDB();
    const removed = await getOne(
        `DELETE FROM studio_app_attachments
         WHERE id = $1 AND app_id = $2 AND owner_user_id = $3 AND bind_revision = $4
           AND record_id IS NULL AND active_binds = 0
           AND (uploaded_by_user = $5 OR uploaded_by_visitor = $6 OR owner_user_id = $5)
         RETURNING id`, [id, appId, ownerId, revision, userId || null, visitorId || null]);
    return !!removed;
}

const ATTACHMENT_SCAN_COLUMNS = {
    scanned: { col: 'scanned', transform: (v) => !!v },
    quarantined: { col: 'quarantined', transform: (v) => !!v },
};

/**
 * Record scan/quarantine outcome for an attachment (owner-scoped).
 * @param id
 * @param appId
 * @param ownerId
 * @param {{ scanned?: boolean, quarantined?: boolean }} [opts]
 */
async function setAttachmentScan(id, appId, ownerId, { scanned, quarantined } = {}) {
    await initDB();
    const built = buildUpdate({
        table: 'studio_app_attachments',
        updates: { scanned, quarantined },
        columnMap: ATTACHMENT_SCAN_COLUMNS,
        extraSet: ['updated_at = NOW()'],
        where: [{ col: 'id', value: id }, { col: 'app_id', value: appId }, { col: 'owner_user_id', value: ownerId }],
        returning: '*',
    });
    if (!built) return getAttachment(id, appId, ownerId);
    const row = await getOne(built.sql, built.params);
    return row ? mapAttachmentRow(row) : null;
}

async function deleteAttachment(id, appId, ownerId) {
    await initDB();
    const r = await getOne(
        `SELECT id FROM studio_app_attachments WHERE id = $1 AND app_id = $2 AND owner_user_id = $3`,
        [id, appId, ownerId]
    );
    if (!r) return false;
    await run(`DELETE FROM studio_app_attachments WHERE id = $1 AND app_id = $2 AND owner_user_id = $3`, [id, appId, ownerId]);
    return true;
}

/**
 * How many attachment rows still point at these bytes (owner-scoped).
 *
 * Ordinary blobs are content-addressed on sha256, so two ledger rows for identical bytes
 * share ONE object in the store. Deleting a row must therefore only delete the
 * object when it was the last row referencing it — otherwise removing a
 * duplicate pick silently breaks the record that kept its copy.
 * @param {string} appId
 * @param {string} ownerId
 * @param {string} sha256
 * @param {string} [fileId] The ledger id for a transaction-specific object.
 */
async function countAttachmentsBySha(appId, ownerId, sha256, fileId) {
    await initDB();
    if (!sha256) return 0;
    const rows = await getAll(
        `SELECT id FROM studio_app_attachments WHERE app_id = $1 AND owner_user_id = $2 AND sha256 = $3`,
        [appId, ownerId, sha256]
    );
    const objectName = attachmentObjectName(sha256, fileId);
    return rows.filter(r => attachmentObjectName(sha256, r.id) === objectName).length;
}

/** Count attachments for an app (owner-scoped) — enforces the per-app cap. */
async function countAttachments(appId, ownerId) {
    await initDB();
    const rows = await getAll(
        `SELECT id FROM studio_app_attachments WHERE app_id = $1 AND owner_user_id = $2`, [appId, ownerId]
    );
    return rows.length;
}

module.exports = {
    lockAttachmentBlob,
    addAttachment,
    listAttachments,
    getAttachment,
    setAttachmentScan,
    deleteAttachment,
    discardPendingUpload,
    reserveUploads,
    releaseUploads,
    countAttachments,
    countAttachmentsBySha,
};
