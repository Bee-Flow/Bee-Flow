// @typecheck strict
'use strict';

const { randomUUID } = require('node:crypto');
const { getAll, withTransaction } = require('../../db');
const { lockAttachmentBlob } = require('./attachments');
const { initDB } = require('./schema');
const { ASSET_FIELD_KEY } = require('../lib/retentionAttachmentOutbox.mts');

/**
 * Retire only attachment ledger entries from this app's outbox. The same SQL
 * statement preserves each trusted SHA until its blob has been handled.
 * @param {string} appId
 * @param {string} ownerId
 * @param {string[]} ids
 * @param {() => Promise<Set<string>>} readReferences Check app records after taking the ledger snapshot.
 * @returns {Promise<string[]>} IDs to leave queued because a record writer reserved them.
 */
async function stageRetentionAttachments(appId, ownerId, ids, readReferences) {
    if (!ids.length) return [];
    await initDB();
    const snapshot = await getAll(
        `SELECT id, bind_revision, active_binds FROM studio_app_attachments
         WHERE app_id = $1 AND owner_user_id = $2 AND id = ANY($3::text[])
           AND (field_key IS DISTINCT FROM $4 OR NULLIF(record_id, '') IS NOT NULL)`,
        [appId, ownerId, ids, ASSET_FIELD_KEY],
    );
    // A save can start and finish while the separate app database is scanned.
    // Its revision change must win even if the reservation is already released.
    const held = await readReferences();
    const free = snapshot.filter(row => !held.has(row.id));
    const candidates = free.filter(row => row.active_binds === 0);
    if (!candidates.length) return free.map(row => row.id);
    const removed = await getAll(
        `WITH retired AS (
            DELETE FROM studio_app_attachments AS a
            USING unnest($3::text[], $4::integer[]) AS expected(id, rev)
            WHERE a.app_id = $1 AND a.owner_user_id = $2 AND a.id = expected.id
              AND a.active_binds = 0 AND a.bind_revision = expected.rev
              AND (a.field_key IS DISTINCT FROM $6 OR NULLIF(a.record_id, '') IS NOT NULL)
            RETURNING a.id, a.sha256
         ), staged AS (
            INSERT INTO studio_app_retention_blobs (app_id, owner_user_id, sha256, revision)
            SELECT DISTINCT $1, $2, sha256, $5 FROM retired WHERE sha256 ~ '^[0-9a-f]{64}$'
            ON CONFLICT (app_id, owner_user_id, sha256) DO UPDATE SET revision = EXCLUDED.revision
         )
         SELECT id FROM retired`,
        [appId, ownerId, candidates.map(row => row.id), candidates.map(row => row.bind_revision), randomUUID(), ASSET_FIELD_KEY],
    );
    const retired = new Set(removed.map(row => row.id));
    return free.map(row => row.id).filter(id => !retired.has(id));
}

/**
 * List cleanup candidates. Object deletion rechecks each candidate under the
 * same SHA lock used to publish new attachment bytes.
 * @param {string} appId
 * @param {string} ownerId
 * @param {number} limit
 * @param {string} [after]
 * @returns {Promise<Array<{sha: string, revision: string}>>}
 */
async function listRetentionBlobShas(appId, ownerId, limit, after = '') {
    await initDB();
    return getAll(
        `SELECT sha256 AS sha, revision FROM studio_app_retention_blobs
         WHERE app_id = $1 AND owner_user_id = $2 AND sha256 > $3
         ORDER BY sha256 LIMIT $4`,
        [appId, ownerId, after, limit],
    );
}

/**
 * @param {string} appId @param {string} ownerId @param {string} sha @param {string} revision
 * @param {() => Promise<unknown>} deleteBlob
 */
async function finalizeRetentionBlob(appId, ownerId, sha, revision, deleteBlob) {
    await withTransaction(async (client) => {
        await lockAttachmentBlob(client, appId, ownerId, sha);
        const params = [appId, ownerId, sha, revision];
        const marker = `app_id = $1 AND owner_user_id = $2 AND sha256 = $3 AND revision = $4`;
        const { rows } = await client.query(
            `SELECT EXISTS (
                SELECT 1 FROM studio_app_attachments
                WHERE app_id = $1 AND owner_user_id = $2 AND sha256 = $3
             ) AS referenced FROM studio_app_retention_blobs WHERE ${marker} FOR UPDATE`,
            params,
        );
        if (!rows.length) return;
        if (!rows[0].referenced) await deleteBlob();
        await client.query(`DELETE FROM studio_app_retention_blobs WHERE ${marker}`, params);
    });
}

module.exports = { stageRetentionAttachments, listRetentionBlobShas, finalizeRetentionBlob };
