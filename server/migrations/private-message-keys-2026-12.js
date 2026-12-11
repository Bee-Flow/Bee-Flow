#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: private chat messages of the people whose rows can be on an older key move to the key their tier
 * asks for (2026-12), through stores/privateContentConversion.mts:
 *
 *   - a member who belongs to an organisation only through a group: their messages were written in clear;
 *   - a member linked to a Nextcloud account: rows written in the embed are under the key the server derived.
 *
 * Only `managed` organisations are done here: the target is the escrowed key, which the server opens on its own. On
 * `zk` the target key is in the member's session, so their next sign-in does it. A row sealed under a session key
 * (from a zero-knowledge period) waits for its owner's sign-in as well.
 *
 * Batched by user id (keyset) and per person by message id; resumable and idempotent (the person's mark remembers how
 * far it got and that it is done). Rows a write failed for make this entry fail, so the ladder runs it again at the
 * next start; the others keep what they got. Reports the rows still to go (security/conversionProgress.mts).
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/private-message-keys-2026-12.js
 */

const BATCH = 200;

/**
 * @typedef {import('../stores/privateContentConversion.mts').ConversionResult} ConversionResult
 * @typedef {{
 *   getAll: (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>,
 *   getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>,
 *   convert: (userId: string) => Promise<ConversionResult>,
 *   report: () => Promise<unknown>,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    const db = require('../db');
    const conversion = require('../stores/privateContentConversion.mts');
    return {
        getAll: db.getAll,
        getOne: db.getOne,
        convert: (userId) => conversion.convertPrivateMessages(userId),
        report: () => conversion.reportPrivateMessagesRemaining({ force: true }),
    };
}

/**
 * @param {Partial<Deps>} [given] test seam
 * @returns {Promise<{ people: number, converted: number, sealed: number, waiting: number, failed: number }>}
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const out = { people: 0, converted: 0, sealed: 0, waiting: 0, failed: 0 };
    const present = await deps.getOne(`SELECT to_regclass('conversation_messages') IS NOT NULL AS present`);
    if (present?.present !== true) return out;
    let after = '';
    for (;;) {
        const rows = await deps.getAll(`
            SELECT id FROM users
             WHERE id > $1
               AND ((COALESCE("organizationId", '') = '' AND groups IS NOT NULL AND groups NOT IN ('', '[]'))
                    OR COALESCE(nc_uid, '') <> '')
             ORDER BY id LIMIT ${BATCH}`, [after]);
        for (const { id } of rows) {
            const result = await deps.convert(String(id));
            out.people += 1;
            out.converted += result.converted;
            out.sealed += result.sealed;
            out.waiting += result.waiting;
            out.failed += result.failed;
        }
        if (rows.length < BATCH) break;
        after = String(rows[rows.length - 1]?.id);
    }
    await deps.report();
    if (out.failed > 0) throw new Error(`${out.failed} message(s) could not be converted (${out.people} people); this runs again at the next start`);
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[private-message-keys-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
