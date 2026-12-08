// @typecheck strict
'use strict';

/**
 * The `config` table's pass of scripts/rotateMasterKey.js, kept apart so that
 * script stays within the file-size budget. Every config-v1 envelope is opened
 * with the OLD master under its own key context (the envelope's keyContext,
 * else the org the key name carries, else the default) and sealed again under
 * the NEW one; a row already under NEW is left alone, a plaintext row is
 * sealed, and a row neither master opens is reported and counted.
 */

const { inferOrgIdFromKey, deriveKey, tryDecrypt, encrypt } = require('./masterKeyEnvelopes');

/**
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ key: string, value: string | null }> }> }} client
 * @param {string} oldMaster
 * @param {string} newMaster
 * @returns {Promise<{ rotated: number, alreadyNew: number, plaintext: number, unreadable: number }>}
 */
async function rotateConfigTable(client, oldMaster, newMaster) {
const { rows } = await client.query('SELECT key, value FROM config');
let rotated = 0;
let alreadyNew = 0;
let plaintext = 0;
let unreadable = 0;
for (const row of rows) {
    if (!row.value) continue;
    let envelope;
    try { envelope = JSON.parse(row.value); } catch (_) { envelope = null; }

    // Pick the right HKDF context for both decrypt and the re-seal.
    // envelope.keyContext is authoritative when present (set by post-M3
    // writes); fall back to inferring from the key name for legacy rows
    // that pre-date the field.
    const envCtx = envelope && typeof envelope.keyContext === 'string' ? envelope.keyContext : null;
    const inferredCtx = inferOrgIdFromKey(row.key);
    const targetCtx = envCtx || inferredCtx || null;

    const oldKeyDerived = deriveKey(oldMaster, targetCtx);
    const newKeyDerived = deriveKey(newMaster, targetCtx);

    if (envelope && envelope._encrypted === 'config-v1') {
        const oldPt = tryDecrypt(envelope, oldKeyDerived);
        if (oldPt !== null) {
            const reSealed = encrypt(oldPt, newKeyDerived, targetCtx);
            await client.query('UPDATE config SET value = $1, updated_at = NOW() WHERE key = $2', [reSealed, row.key]);
            rotated++;
            continue;
        }
        // OLD key didn't work — maybe already rotated to NEW.
        const newPt = tryDecrypt(envelope, newKeyDerived);
        if (newPt !== null) {
            alreadyNew++;
            continue;
        }
        // Last resort: try the legacy single-tenant key (older rows that
        // weren't yet migrated under the per-org context).
        const oldKeyLegacy = deriveKey(oldMaster, null);
        const legacyPt = tryDecrypt(envelope, oldKeyLegacy);
        if (legacyPt !== null) {
            const reSealed = encrypt(legacyPt, newKeyDerived, targetCtx);
            await client.query('UPDATE config SET value = $1, updated_at = NOW() WHERE key = $2', [reSealed, row.key]);
            rotated++;
            continue;
        }
        console.error(`[rotate] UNREADABLE key="${row.key}" — neither OLD nor NEW master can decrypt it.`);
        unreadable++;
    } else {
        // Plaintext (legacy) row. Seal with NEW key + the right context.
        const reSealed = encrypt(String(row.value), newKeyDerived, targetCtx);
        await client.query('UPDATE config SET value = $1, updated_at = NOW() WHERE key = $2', [reSealed, row.key]);
        plaintext++;
    }
}
console.log(`[rotate] config done — rotated=${rotated} already_new=${alreadyNew} plaintext_sealed=${plaintext} unreadable=${unreadable}`);
    return { rotated, alreadyNew, plaintext, unreadable };
}

module.exports = { rotateConfigTable };
