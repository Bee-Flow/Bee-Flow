// @typecheck strict
/**
 * Crypto contexts for a set of transcription rows (split out of stores/transcriptCrypto.js): one per organisation
 * in the set, so a list that spans organisations opens each row with its own organisation's key.
 */

'use strict';

const { resolveTranscriptCrypto, PLAINTEXT_CONTEXT } = require('../transcriptCrypto');

/**
 * One context per DISTINCT organisation in a result set.
 *
 * A super-admin list spans orgs, and each org has its own key. Resolving per
 * row would ask the escrow once per meeting; resolving once for the whole list
 * would decrypt every org's rows with the first org's key. So: once per org,
 * and rows carry their own answer.
 *
 * @typedef {import('../transcriptCrypto').TranscriptCryptoContext} Ctx
 * @param {Array<{organization_id?: string|null}>} rows
 * @param {{ resolveTranscriptCrypto?: (orgId: string, deps?: object) => Promise<Ctx> }} [deps]
 * @returns {Promise<Map<string, Ctx>>} keyed by the org id as stored ('' for none)
 */
async function resolveForRows(rows, deps = {}) {
    const byOrg = new Map();
    if (!Array.isArray(rows)) return byOrg;
    const resolve = deps.resolveTranscriptCrypto || resolveTranscriptCrypto;
    const orgIds = new Set(rows.map(r => (r && r.organization_id) || ''));
    for (const orgId of orgIds) {
        byOrg.set(orgId, orgId ? await resolve(orgId, deps) : PLAINTEXT_CONTEXT);
    }
    return byOrg;
}

/**
 * The context for one row out of a resolveForRows() map.
 * @param {Map<string, Ctx> | null | undefined} byOrg
 * @param {{ organization_id?: string | null } | null | undefined} row
 * @returns {Ctx}
 */
function ctxForRow(byOrg, row) {
    if (!byOrg || !row) return PLAINTEXT_CONTEXT;
    return byOrg.get((row && row.organization_id) || '') || PLAINTEXT_CONTEXT;
}

module.exports = { resolveForRows, ctxForRow };
