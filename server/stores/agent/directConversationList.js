// @typecheck strict
'use strict';

const { getAll } = require('../../db');
const { initDB } = require('./initSchema');
const convMessages = require('./conversationMessages');
const { DIRECT_HAS_MESSAGES_SQL } = require('./hasMessagesSql');

/**
 * The person's direct conversations that have a message, newest first (see ./hasMessagesSql).
 * @param {string} userId
 * @returns {Promise<any[]>}
 */
async function listDirectRows(userId) {
    await initDB();
    await convMessages.initMessagesTable();
    return getAll(
        `SELECT id, title, model_tier, project_id, shared_scope, pinned, labels_json, created_at, updated_at FROM direct_conversations WHERE user_id = $1 AND ${DIRECT_HAS_MESSAGES_SQL} ORDER BY updated_at DESC`,
        [userId],
    );
}

module.exports = { listDirectRows };
