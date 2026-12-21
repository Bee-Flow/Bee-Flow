// @typecheck strict
'use strict';

const { randomUUID } = require('node:crypto');
const { run, getAll, withTransaction } = require('../../db');
const { lockAttachmentBlob } = require('./attachments');
const { initDB } = require('./schema');
const { ASSET_FIELD_KEY } = require('../lib/retentionAttachmentOutbox.mts');

/**
 * Retire only attachment ledger entries from this app's outbox. The same SQL
 * statement preserves each trusted SHA until its blob has been handled.
 * @param {string} appId
 * @param {string} ownerId
 * @param {string[]} ids
 */
async function stageRetentionAttachments(appId, ownerId, ids) {
    if (!ids.length) return;
    await initDB();
    await run(
        `WITH retired AS (
            DELETE FROM studio_app_attachments
            WHERE app_id = $1 AND owner_user_id = $2 AND id = ANY($3::text[])
              AND (field_key IS DISTINCT FROM $4 OR NULLIF(record_id, '') IS NOT NULL)
            RETURNING sha256
         )
         INSERT INTO studio_app_retention_blobs (app_id, owner_user_id, sha256, revision)
         SELECT DISTINCT $1, $2, sha256, $5 FROM retired WHERE sha256 ~ '^[0-9a-f]{64}$'
         ON CONFLICT (app_id, owner_user_id, sha256) DO UPDATE SET revision = EXCLUDED.revision`,
        [appId, ownerId, ids, ASSET_FIELD_KEY, randomUUID()],
    );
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
